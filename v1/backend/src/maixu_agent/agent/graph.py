import json
import re
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from time import monotonic
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError

from maixu_agent.agent.providers import AgentModelProvider
from maixu_agent.domain.agent import (
    AgentPlan,
    AgentPlanStep,
    EvidenceValidation,
    FindingRole,
    GoalSpec,
    GroundedAnswer,
    GroundedFinding,
    NextActionDecision,
    NextActionType,
    PlanStepType,
    QuestionType,
    SEVERITY_LEVELS,
    ToolObservation,
)
from maixu_agent.domain.missions import MissionRead
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.tools.registry import ToolRegistry


class InvestigationState(TypedDict, total=False):
    mission: MissionRead
    agent_run_id: int
    goal_spec: GoalSpec
    plan: AgentPlan
    plan_id: int
    plan_version: int
    step_ids: dict[str, int]
    observations: list[ToolObservation]
    validation: EvidenceValidation
    answer: GroundedAnswer
    next_action: NextActionDecision
    feedback: list[str]
    selection_feedback: list[str]
    tool_call_signatures: list[str]
    tool_call_count: int
    replan_count: int
    effective_tool_budget: int
    empty_result_streak: int
    stop_reason: str
    started_monotonic: float
    run_status: str
    resume_after: str


class InvestigationGraph:
    STEP_REFERENCE = re.compile(
        r"^\{\{steps\.([a-z][a-z0-9_]{1,49})\.([a-zA-Z0-9_.]+)\}\}$"
    )

    def __init__(
        self,
        provider: AgentModelProvider,
        tools: ToolRegistry,
        repository: AgentRepository,
        max_replans: int = 1,
        max_tool_calls: int = 10,
        max_tool_retries: int = 1,
        max_parallel_tool_calls: int = 4,
        max_elapsed_seconds: float = 150,
        empty_result_limit: int = 2,
    ) -> None:
        self.provider = provider
        self.tools = tools
        self.repository = repository
        self.max_replans = max_replans
        self.max_tool_calls = max_tool_calls
        self.max_tool_retries = max_tool_retries
        self.max_elapsed_seconds = max_elapsed_seconds
        self.empty_result_limit = empty_result_limit
        # 一步内最多并行执行的只读查询数。工具层无共享可变状态，可安全并发；
        # 上限同时限制了单次工具调用总数，避免模型用它绕过 max_tool_calls。
        self.max_parallel_tool_calls = max_parallel_tool_calls
        self.compiled = self._build()

    def _build(self):
        graph = StateGraph(InvestigationState)
        graph.add_node("understand", self._checkpointed("understand", self._understand))
        graph.add_node("plan", self._checkpointed("plan", self._plan))
        graph.add_node("persist_plan", self._checkpointed("persist_plan", self._persist_plan))
        graph.add_node("select_next", self._checkpointed("select_next", self._select_next))
        graph.add_node("execute_selected", self._checkpointed("execute_selected", self._execute_selected))
        graph.add_node("validate_evidence", self._checkpointed("validate_evidence", self._validate_evidence))
        graph.add_node("synthesize", self._checkpointed("synthesize", self._synthesize))
        graph.add_node("replan", self._checkpointed("replan", self._replan))
        graph.add_node("evidence_ready", self._checkpointed("evidence_ready", self._evidence_ready))
        graph.add_node("blocked", self._checkpointed("blocked", self._blocked))

        graph.add_conditional_edges(
            START,
            self._route_start,
            {
                "understand": "understand",
                "plan": "plan",
                "persist_plan": "persist_plan",
                "select_next": "select_next",
                "execute_selected": "execute_selected",
                "validate_evidence": "validate_evidence",
                "synthesize": "synthesize",
                "replan": "replan",
                "evidence_ready": "evidence_ready",
                "blocked": "blocked",
            },
        )
        graph.add_edge("understand", "plan")
        graph.add_edge("plan", "persist_plan")
        graph.add_edge("persist_plan", "select_next")
        graph.add_conditional_edges(
            "select_next",
            self._route_next_action,
            {
                "call_tool": "execute_selected",
                "finish": "validate_evidence",
                "replan": "replan",
                "blocked": "blocked",
            },
        )
        graph.add_edge("execute_selected", "select_next")
        graph.add_conditional_edges(
            "validate_evidence",
            self._route_after_validation,
            {
                "ready": "synthesize",
                "replan": "replan",
                "blocked": "blocked",
            },
        )
        graph.add_edge("synthesize", "evidence_ready")
        graph.add_edge("replan", "persist_plan")
        graph.add_edge("evidence_ready", END)
        graph.add_edge("blocked", END)
        return graph.compile()

    def _checkpointed(self, node_name: str, handler):
        def run_node(state: InvestigationState) -> dict[str, Any]:
            cancel_check = getattr(self.repository, "raise_if_cancelled", None)
            if callable(cancel_check):
                cancel_check(state["mission"].mission_id)
            update = handler(state)
            merged = {**state, **update}
            save_checkpoint = getattr(self.repository, "save_checkpoint", None)
            if callable(save_checkpoint):
                save_checkpoint(
                    state["mission"].mission_id,
                    state.get("agent_run_id"),
                    node_name,
                    merged,
                )
            if callable(cancel_check):
                cancel_check(state["mission"].mission_id)
            return update

        return run_node

    def run(
        self, mission: MissionRead, agent_run_id: int | None = None
    ) -> InvestigationState:
        broad_question = any(
            marker in str(mission.objective.get("goal", mission.title))
            for marker in ("公司", "经营问题", "全面", "整体", "哪些问题", "巡查")
        )
        effective_budget = min(self.max_tool_calls, 10 if broad_question else 6)
        initial: InvestigationState = {
                "mission": mission,
                "agent_run_id": agent_run_id or 0,
                "observations": [],
                "feedback": [],
                "selection_feedback": [],
                "tool_call_signatures": [],
                "tool_call_count": 0,
                "replan_count": 0,
                "effective_tool_budget": effective_budget,
                "empty_result_streak": 0,
                "started_monotonic": monotonic(),
                "run_status": "RUNNING",
            }
        load_checkpoint = getattr(self.repository, "latest_checkpoint", None)
        if callable(load_checkpoint):
            checkpoint = load_checkpoint(mission.mission_id)
            if checkpoint and checkpoint["node_name"] not in {
                "evidence_ready",
                "blocked",
            }:
                initial = self._rehydrate_checkpoint(
                    checkpoint["state"], mission, agent_run_id or 0
                )
                initial["resume_after"] = checkpoint["node_name"]
                initial["started_monotonic"] = monotonic()
                self._progress(
                    mission,
                    phase="RECOVER",
                    title="正在从任务检查点恢复",
                    status="RUNNING",
                    summary=f"已恢复到 {checkpoint['node_name']} 之后继续执行。",
                )
        return self.compiled.invoke(initial)

    def _rehydrate_checkpoint(
        self, raw: dict[str, Any], mission: MissionRead, agent_run_id: int
    ) -> InvestigationState:
        state: InvestigationState = dict(raw)
        state["mission"] = mission
        state["agent_run_id"] = agent_run_id
        if raw.get("goal_spec"):
            state["goal_spec"] = GoalSpec.model_validate(raw["goal_spec"])
        if raw.get("plan"):
            state["plan"] = AgentPlan.model_validate(raw["plan"])
        if raw.get("observations"):
            state["observations"] = [
                ToolObservation.model_validate(item) for item in raw["observations"]
            ]
        if raw.get("validation"):
            state["validation"] = EvidenceValidation.model_validate(raw["validation"])
        if raw.get("answer"):
            state["answer"] = GroundedAnswer.model_validate(raw["answer"])
        if raw.get("next_action"):
            state["next_action"] = NextActionDecision.model_validate(raw["next_action"])
        return state

    def _route_start(self, state: InvestigationState) -> str:
        previous = state.get("resume_after")
        if not previous:
            return "understand"
        if previous == "understand":
            return "plan"
        if previous in {"plan", "replan"}:
            return "persist_plan"
        if previous in {"persist_plan", "execute_selected"}:
            return "select_next"
        if previous == "select_next":
            route = self._route_next_action(state)
            return {
                "call_tool": "execute_selected",
                "finish": "validate_evidence",
                "replan": "replan",
                "blocked": "blocked",
            }[route]
        if previous == "validate_evidence":
            route = self._route_after_validation(state)
            return {"ready": "synthesize", "replan": "replan", "blocked": "blocked"}[route]
        if previous == "synthesize":
            return "evidence_ready"
        return "understand"

    def _understand(self, state: InvestigationState) -> dict[str, Any]:
        mission = state["mission"]
        self._progress(
            mission,
            phase="UNDERSTAND",
            title="正在理解经营问题",
            status="RUNNING",
            summary="识别业务目标、范围、约束和待确认歧义。",
        )
        goal = self.provider.understand(mission)
        self._progress(
            mission,
            phase="UNDERSTAND",
            title="经营问题理解完成",
            status="COMPLETED",
            summary=f"已识别目标；发现 {len(goal.ambiguities)} 项需要谨慎处理的口径歧义。",
        )
        return {"goal_spec": goal}

    def _plan(self, state: InvestigationState) -> dict[str, Any]:
        self._progress(
            state["mission"],
            phase="PLAN",
            title="正在制定调查计划",
            status="RUNNING",
            summary="选择满足目标所需的最小工具集合。",
            details={"tool_budget": state.get("effective_tool_budget", self.max_tool_calls)},
        )
        plan, feedback = self._create_valid_plan(
            state["mission"], state["goal_spec"], feedback=[]
        )
        self._progress(
            state["mission"],
            phase="PLAN",
            title="调查计划已生成",
            status="COMPLETED",
            summary=plan.summary,
            details={"planned_steps": len(plan.steps)},
        )
        return {"plan": plan, "feedback": feedback}

    def _replan(self, state: InvestigationState) -> dict[str, Any]:
        feedback = list(state.get("feedback", []))
        validation = state.get("validation")
        if validation:
            feedback.extend(validation.missing_items + validation.conflicts)
        next_action = state.get("next_action")
        if next_action and next_action.action == NextActionType.REPLAN:
            feedback.append(f"动态调查请求重规划：{next_action.rationale}")
        plan, feedback = self._create_valid_plan(
            state["mission"], state["goal_spec"], feedback=feedback
        )
        return {
            "plan": plan,
            "feedback": feedback,
            "replan_count": state.get("replan_count", 0) + 1,
            # Empty query results are still observations. Keeping the full history
            # prevents a replan from retrying the same dead-end query or resetting
            # the investigation's effective tool-call budget.
            "observations": list(state.get("observations", [])),
            "selection_feedback": [],
        }

    def _create_valid_plan(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        feedback: list[str],
    ) -> tuple[AgentPlan, list[str]]:
        current_feedback = list(feedback)
        for attempt in range(2):
            plan = self.provider.create_plan(
                mission,
                goal,
                feedback=current_feedback or None,
            )
            try:
                self._validate_plan(plan)
                return plan, current_feedback
            except ValueError as exc:
                if attempt == 1:
                    raise
                current_feedback.append(
                    "计划不可执行，请重新生成："
                    f"{exc}。跨步骤变量只能引用更早的工具步骤输出，"
                    "不能引用 CALCULATE、DECIDE、VERIFY 或 REPORT 步骤。"
                )
        raise RuntimeError("Plan validation loop ended unexpectedly")

    def _validate_plan(self, plan: AgentPlan) -> None:
        known_steps: set[str] = set()
        earlier_tool_steps: set[str] = set()
        for step in plan.steps:
            if step.step_key in known_steps:
                raise ValueError(f"Plan contains duplicate step key: {step.step_key}")
            missing_dependencies = set(step.depends_on) - known_steps
            if missing_dependencies:
                raise ValueError(
                    f"Step {step.step_key} depends on unavailable steps: "
                    f"{', '.join(sorted(missing_dependencies))}"
                )
            if step.tool_name and not self.tools.supports(step.tool_name):
                raise ValueError(f"Plan selected an unregistered tool: {step.tool_name}")
            for reference in self._collect_step_references(step.tool_input):
                referenced_step, _ = reference
                if referenced_step not in earlier_tool_steps:
                    raise ValueError(
                        f"Step {step.step_key} references non-tool or unavailable "
                        f"step: {referenced_step}"
                    )
                if referenced_step not in step.depends_on:
                    raise ValueError(
                        f"Step {step.step_key} must declare {referenced_step} "
                        "in depends_on"
                    )
            known_steps.add(step.step_key)
            if step.tool_name:
                earlier_tool_steps.add(step.step_key)

    def _collect_step_references(
        self, value: Any
    ) -> list[tuple[str, str]]:
        references: list[tuple[str, str]] = []
        if isinstance(value, dict):
            for child in value.values():
                references.extend(self._collect_step_references(child))
        elif isinstance(value, list):
            for child in value:
                references.extend(self._collect_step_references(child))
        elif isinstance(value, str):
            match = self.STEP_REFERENCE.fullmatch(value)
            if match:
                references.append(match.groups())
            elif "{{steps." in value:
                raise ValueError(f"Invalid step reference syntax: {value}")
        return references

    def _persist_plan(self, state: InvestigationState) -> dict[str, Any]:
        plan_id, version, step_ids = self.repository.save_plan(
            state["mission"].mission_id,
            state["plan"],
        )
        return {
            "plan_id": plan_id,
            "plan_version": version,
            "step_ids": step_ids,
        }

    def _select_next(self, state: InvestigationState) -> dict[str, Any]:
        observations = state.get("observations", [])
        tool_call_count = state.get("tool_call_count", 0)
        budget = state.get("effective_tool_budget", self.max_tool_calls)
        elapsed = monotonic() - state.get("started_monotonic", monotonic())
        if elapsed >= self.max_elapsed_seconds:
            return {
                "stop_reason": "TIME_BUDGET_REACHED",
                "next_action": NextActionDecision(
                    action=NextActionType.FINISH,
                    rationale=(
                        f"调查已达到 {self.max_elapsed_seconds:.0f} 秒时间预算，"
                        "使用当前证据形成可交付结论，并明确剩余数据缺口。"
                    ),
                )
            }
        if state.get("empty_result_streak", 0) >= self.empty_result_limit:
            return {
                "stop_reason": "NO_NEW_EVIDENCE",
                "next_action": NextActionDecision(
                    action=NextActionType.FINISH,
                    rationale="连续查询没有取得新证据，触发停滞熔断并交付现有结论。",
                )
            }
        if tool_call_count >= budget:
            return {
                "stop_reason": "TOOL_BUDGET_REACHED",
                "next_action": NextActionDecision(
                    action=NextActionType.FINISH,
                    rationale=(
                        f"已使用本任务动态分配的 {budget} 次工具预算，"
                        "停止继续扩展调查并验证现有证据。"
                    ),
                )
            }

        if self._planned_evidence_complete(state):
            return {
                "stop_reason": "PLANNED_EVIDENCE_COMPLETE",
                "next_action": NextActionDecision(
                    action=NextActionType.FINISH,
                    rationale="调查计划要求的业务证据已经取得，直接进入确定性校验。",
                ),
            }

        feedback = list(state.get("selection_feedback", []))
        remaining_calls = budget - tool_call_count
        for attempt in range(2):
            try:
                decision = self.provider.decide_next(
                    state["mission"],
                    state["goal_spec"],
                    state["plan"],
                    observations,
                    remaining_calls,
                    feedback=feedback or None,
                )
                # 预算不足时截断而不是丢弃：保留能执行的部分，并把截断原因记入反馈
                requested = decision.requested_calls
                if len(requested) > remaining_calls:
                    decision = decision.model_copy(
                        update={"tool_calls": requested[:remaining_calls]}
                    )
                    feedback = [
                        *feedback,
                        f"剩余工具调用预算只有 {remaining_calls} 次，已截断多余的并行查询。",
                    ]
                self._validate_next_action(
                    decision, state.get("tool_call_signatures", [])
                )
                return {
                    "next_action": decision,
                    **(
                        {"stop_reason": "MODEL_DETERMINED_SUFFICIENT"}
                        if decision.action == NextActionType.FINISH
                        else {}
                    ),
                    "selection_feedback": feedback,
                }
            except ValueError as exc:
                if attempt == 1:
                    # Tool allow-list violations are a hard security boundary. They must
                    # never be converted into a successful-looking partial delivery.
                    if "not registered" in str(exc).lower():
                        raise
                    return {
                        "next_action": NextActionDecision(
                            action=NextActionType.FINISH,
                            rationale=(
                                "动态选择连续不可执行，触发循环熔断并使用已有证据交付："
                                f"{exc}"
                            ),
                        ),
                        "selection_feedback": feedback,
                    }
                feedback.append(f"上一个动态选择不可执行：{exc}")
        raise RuntimeError("Tool selection validation loop ended unexpectedly")

    @staticmethod
    def _planned_evidence_complete(state: InvestigationState) -> bool:
        """简单查证完成初始计划后直接校验，省去一次无信息增益的模型往返。"""
        goal = state.get("goal_spec")
        observations = state.get("observations", [])
        plan = state.get("plan")
        if (
            goal is None
            or plan is None
            or not observations
            or goal.needs_solution
            or goal.question_type not in {QuestionType.LOOKUP, QuestionType.DIAGNOSIS}
        ):
            return False
        required_tools = {step.tool_name for step in plan.steps if step.tool_name}
        executed_tools = {item.tool_name for item in observations}
        return bool(required_tools) and required_tools.issubset(executed_tools)

    def _validate_next_action(
        self,
        decision: NextActionDecision,
        existing_signatures: list[str],
    ) -> None:
        if decision.action != NextActionType.CALL_TOOL:
            return
        seen: list[str] = []
        for call in decision.requested_calls:
            if not self.tools.supports(call.tool_name):
                raise ValueError(f"Tool is not registered: {call.tool_name}")
            if self._collect_step_references(call.tool_input):
                raise ValueError("Dynamic tool input must contain concrete values")
            signature = self._tool_call_signature(call.tool_name, call.tool_input)
            if signature in existing_signatures or signature in seen:
                raise ValueError(
                    "The same tool and input have already been executed: "
                    f"{call.tool_name}"
                )
            seen.append(signature)

    def _route_next_action(self, state: InvestigationState) -> str:
        action = state["next_action"].action
        if action == NextActionType.CALL_TOOL:
            return "call_tool"
        if action == NextActionType.FINISH:
            return "finish"
        if state.get("replan_count", 0) < self.max_replans:
            return "replan"
        return "blocked"

    def _execute_selected(self, state: InvestigationState) -> dict[str, Any]:
        """执行一步内的全部工具调用。

        一步可以包含多个互相独立的只读查询。并行执行把它们压缩进同一次模型往返，
        显著缩短总耗时（6 次串行决策 → 2~3 次）。工具层是线程安全的：
        每次调用用 uuid4 生成 invocation_no、无实例可变状态、数据库连接由连接池分配。
        观测按请求顺序回填，保证同一份输入产生同样的轨迹，便于复现与审计。
        """
        decision = state["next_action"]
        calls = decision.requested_calls
        if not calls:
            raise RuntimeError("CALL_TOOL decision contained no executable call")

        self._progress(
            state["mission"],
            phase="INVESTIGATE",
            title="正在调用数据库工具",
            status="RUNNING",
            summary=decision.rationale,
            details={"tools": [call.tool_name for call in calls]},
        )

        base_count = state.get("tool_call_count", 0)
        selected = state.get("observations", [])[-1:]
        depends_on = [observation.step_key for observation in selected]
        step_ids = dict(state.get("step_ids", {}))
        signatures: list[str] = []
        prepared: list[tuple[str, dict[str, Any], str, int]] = []

        # 先完成计划步骤落库（串行、快），再并行执行查询
        used_plan_steps = {
            observation.step_key for observation in state.get("observations", [])
        }
        for offset, call in enumerate(calls):
            tool_name = call.tool_name
            tool_input = call.tool_input or {}
            call_number = base_count + offset + 1
            matched = next(
                (
                    step
                    for step in state["plan"].steps
                    if step.step_key not in used_plan_steps
                    and step.tool_name == tool_name
                    and (step.tool_input or {}) == tool_input
                ),
                None,
            )
            if matched is not None:
                step_key = matched.step_key
                plan_step_id = step_ids[step_key]
                used_plan_steps.add(step_key)
            else:
                normalized_name = re.sub(r"[^a-z0-9]+", "_", tool_name.lower()).strip("_")
                step_key = f"runtime_{call_number}_{normalized_name}"[:50]
                step = AgentPlanStep(
                    step_key=step_key,
                    step_type=PlanStepType.QUERY,
                    title=f"动态调用 {tool_name}",
                    description=decision.rationale,
                    depends_on=depends_on,
                    tool_name=tool_name,
                    tool_input=tool_input,
                    expected_output={},
                )
                plan_step_id = self.repository.append_plan_step(state["plan_id"], step)
                step_ids[step_key] = plan_step_id
            prepared.append((tool_name, tool_input, step_key, plan_step_id))
            signatures.append(self._tool_call_signature(tool_name, tool_input))

        def run_one(index: int) -> ToolObservation:
            tool_name, tool_input, step_key, plan_step_id = prepared[index]
            output = None
            self._mark_step(plan_step_id, "RUNNING")
            for attempt in range(self.max_tool_retries + 1):
                try:
                    output = self.tools.execute(
                        tool_name=tool_name,
                        mission_id=state["mission"].mission_id,
                        plan_step_id=plan_step_id,
                        tool_input=tool_input,
                    )
                    break
                except ValueError:
                    self._mark_step(plan_step_id, "FAILED")
                    raise
                except Exception:
                    if attempt >= self.max_tool_retries:
                        self._mark_step(plan_step_id, "FAILED")
                        raise
            if output is None:
                self._mark_step(plan_step_id, "FAILED")
                raise RuntimeError("Tool execution ended without a result")
            self._mark_step(
                plan_step_id,
                "SUCCEEDED",
                {
                    "invocation_no": str(output["invocation_no"]),
                    "record_count": len(
                        output.get("records", output.get("lines", []))
                    ),
                    "evidence_count": len(output.get("evidence", [])),
                },
            )
            return ToolObservation(
                step_key=step_key,
                tool_name=tool_name,
                invocation_no=str(output["invocation_no"]),
                output=output,
            )

        if len(prepared) == 1:
            observations = [run_one(0)]
        else:
            with ThreadPoolExecutor(
                max_workers=min(self.max_parallel_tool_calls, len(prepared)),
                thread_name_prefix="tool",
            ) as pool:
                futures = [pool.submit(run_one, index) for index in range(len(prepared))]
                observations = [future.result() for future in futures]

        new_evidence_count = sum(
            len(observation.output.get("evidence", [])) for observation in observations
        )
        empty_streak = 0 if new_evidence_count else state.get("empty_result_streak", 0) + 1
        self._progress(
            state["mission"],
            phase="INVESTIGATE",
            title="数据库工具调用完成",
            status="COMPLETED",
            summary=(
                f"完成 {len(observations)} 次只读查询，取得 {new_evidence_count} 条新证据。"
            ),
            details={
                "tools": [observation.tool_name for observation in observations],
                "evidence_count": new_evidence_count,
                "tool_call_count": base_count + len(prepared),
            },
        )
        return {
            "observations": [*state.get("observations", []), *observations],
            "tool_call_signatures": [
                *state.get("tool_call_signatures", []),
                *signatures,
            ],
            "tool_call_count": base_count + len(prepared),
            "step_ids": step_ids,
            "selection_feedback": [],
            "empty_result_streak": empty_streak,
        }

    def _tool_call_signature(
        self, tool_name: str, tool_input: dict[str, Any]
    ) -> str:
        return f"{tool_name}:{json.dumps(tool_input, sort_keys=True, default=str)}"

    def _validate_evidence(self, state: InvestigationState) -> dict[str, Any]:
        supported_claims = 0
        total_claims = 0
        missing_items: list[str] = []
        has_unsupported_records = False
        for observation in state["observations"]:
            records = observation.output.get(
                "lines", observation.output.get("records", [])
            )
            evidence = observation.output.get("evidence", [])
            claim_count = len(records)
            total_claims += claim_count
            supported_claims += min(len(evidence), claim_count)
            if not records:
                missing_items.append(
                    f"{observation.tool_name} 未返回可验证的业务记录"
                )
            elif len(evidence) < len(records):
                has_unsupported_records = True
                missing_items.append(
                    f"{observation.tool_name} 的证据数量少于业务记录数量"
                )

        if total_claims == 0:
            total_claims = 1
            missing_items.append("调查没有取得任何可验证的业务记录")
        coverage = supported_claims / total_claims if total_claims else 0.0
        validation = EvidenceValidation(
            passed=(
                supported_claims > 0
                and coverage == 1.0
                and not has_unsupported_records
            ),
            evidence_coverage=coverage,
            supported_claims=supported_claims,
            total_claims=total_claims,
            missing_items=missing_items,
            conflicts=[],
            stop_reason=state.get("stop_reason"),
        )
        mission = state.get("mission")
        if mission is not None:
            self._progress(
                mission,
                phase="VALIDATE",
                title="证据校验完成",
                status="COMPLETED" if validation.passed else "PARTIAL",
                summary=(
                    f"证据覆盖率 {validation.evidence_coverage:.0%}；"
                    f"{validation.supported_claims} 项记录具有可追溯证据。"
                ),
                details={
                    "evidence_coverage": validation.evidence_coverage,
                    "supported_claims": validation.supported_claims,
                    "missing_items": len(validation.missing_items),
                },
            )
        return {"validation": validation}

    def _route_after_validation(self, state: InvestigationState) -> str:
        if state["validation"].passed:
            return "ready"
        if state.get("replan_count", 0) < self.max_replans:
            return "replan"
        return "blocked"

    def _synthesize(self, state: InvestigationState) -> dict[str, Any]:
        self._progress(
            state["mission"],
            phase="SYNTHESIZE",
            title="正在整理经营结论",
            status="RUNNING",
            summary="对异常去重、按风险排序，并将事实与建议分开。",
        )
        # 模型草稿在这里的唯一作用是提供逐条建议与待确认问题：事实描述、领域和严重度
        # 都由执行器根据工具结果生成。因此草稿校验失败时不应让整次调查失败——
        # 那样会连同已经完成的工具调用和证据一起丢掉。此时退化为纯确定性交付物。
        try:
            model_draft = self.provider.synthesize(
                state["mission"],
                state["goal_spec"],
                state["plan"],
                state["observations"],
                state["validation"],
            )
        except (ValidationError, json.JSONDecodeError):
            # A malformed or token-truncated model draft must not discard verified
            # database evidence. Facts are rebuilt deterministically below; only the
            # optional model wording and recommendations are omitted.
            model_draft = None
        if model_draft is not None:
            evidence_numbers = {
                str(evidence["evidence_no"])
                for observation in state["observations"]
                for evidence in observation.output.get("evidence", [])
            }
            if not model_draft.findings:
                raise ValueError(
                    "Grounded answer must contain at least one evidence-backed finding"
                )
            for finding in model_draft.findings:
                unknown = set(finding.evidence_numbers) - evidence_numbers
                if unknown:
                    raise ValueError(
                        "Grounded answer cited unknown evidence: "
                        f"{', '.join(sorted(unknown))}"
                    )
        answer = self._build_deterministic_answer(
            state["observations"],
            model_draft,
            state["goal_spec"].question_type,
        )
        self._progress(
            state["mission"],
            phase="SYNTHESIZE",
            title="经营结论已整理",
            status="COMPLETED",
            summary=f"归并为 {len(answer.findings)} 项有证据的经营发现。",
            details={"finding_count": len(answer.findings)},
        )
        return {"answer": answer}

    def _build_deterministic_answer(
        self,
        observations: list[ToolObservation],
        model_draft: GroundedAnswer | None,
        question_type: QuestionType = QuestionType.DECISION,
    ) -> GroundedAnswer:
        draft_findings = model_draft.findings if model_draft else []
        # 针对用户的查证/诊断/决策问题，只交付模型明确选中且已通过
        # 证据编号校验的记录。底层经营扫描可能同时返回全公司异常，
        # 若全部重建为 findings，一个“某客户急单”问题就会被其他客户、
        # 库存和质量问题淹没。主动巡查则仍保留全部异常。
        relevant_evidence_numbers = {
            evidence_no
            for finding in draft_findings
            for evidence_no in finding.evidence_numbers
        }
        draft_evidence_order = {
            evidence_no: index
            for index, evidence_no in enumerate(
                dict.fromkeys(
                    evidence_no
                    for finding in draft_findings
                    for evidence_no in finding.evidence_numbers
                )
            )
        }
        filter_to_current_question = bool(
            model_draft
            and relevant_evidence_numbers
            and question_type != QuestionType.MONITORING
        )
        # 建议映射有两条通路：
        # 1) evidence_no 精确匹配 —— 模型直接引用了同一个证据编号；
        # 2) 业务实体名匹配 —— 模型引用的证据编号与扫描记录不同，但描述的是同一个
        #    企业/物料（例如"星港咖啡连锁"）。
        #
        # 只做 (1) 时大量条目会掉进占位文案。真实现象：28 条发现里只有 2 条拿到了
        # 模型建议，其余全是"请业务负责人基于该数据记录确认是否需要进一步调查或处置"，
        # 客户的观感就是"答得像数据库记录，不像建议"。
        recommendations = {
            evidence_no: finding.recommended_action
            for finding in draft_findings
            for evidence_no in finding.evidence_numbers
        }
        recommendations_by_entity = {
            self._entity_phrase(finding.statement): finding.recommended_action
            for finding in draft_findings
            if finding.recommended_action
        }
        findings_by_key: dict[str, GroundedFinding] = {}
        domains: set[str] = set()
        evidence_count = 0
        has_operating_scan = any(
            observation.tool_name == "scan_operating_anomalies"
            for observation in observations
        )
        for observation in observations:
            records = observation.output.get(
                "records", observation.output.get("lines", [])
            )
            evidence = observation.output.get("evidence", [])
            for record, evidence_record in zip(records, evidence, strict=False):
                evidence_no = str(evidence_record["evidence_no"])
                if (
                    filter_to_current_question
                    and evidence_no not in relevant_evidence_numbers
                ):
                    continue
                if (
                    has_operating_scan
                    and observation.tool_name != "scan_operating_anomalies"
                    and not filter_to_current_question
                ):
                    # Company-wide scan records are the primary anomaly findings. Detail
                    # queries enrich their evidence but should not create duplicate INFO rows.
                    continue
                domain = str(
                    record.get("domain")
                    or self._tool_domain(observation.tool_name)
                )
                domains.add(domain)
                evidence_count += 1
                explicit_anomaly_key = record.get("anomaly_key")
                if explicit_anomaly_key:
                    entity_key = str(explicit_anomaly_key)
                else:
                    # Keep findings from different tools separate, and do not collapse
                    # multiple order rows merely because they share one customer.
                    business_key = (
                        record.get("entity_id")
                        or record.get("production_batch_no")
                        or record.get("lot_no")
                        or (
                            f"{record.get('order_no', '')}:"
                            f"{record.get('item_code', '')}:"
                            f"{record.get('line_no', '')}"
                            if record.get("order_no") or record.get("item_code")
                            else None
                        )
                        or record.get("customer_code")
                        or evidence_no
                    )
                    # 去重按"业务身份"，而不是证据编号，也不是整条记录：
                    #
                    # 旧实现在键尾拼了 evidence_no。它每条记录都不同，于是键永远唯一、
                    # 去重彻底失效：同一生产批次的三条投诉本该合并成一条
                    # （证据累积到同一发现上），实际输出了三条几乎相同的发现。
                    #
                    # 但只按 tool_name 去重又会误合并：订单工具为同一客户的每一行各返回
                    # 一条记录（例如缺口 140 与缺口 0），它们信息不同、必须各自保留。
                    # 因此取"能区分明细行、又能合并同源记录"的字段组合。
                    identity = self._record_identity(record)
                    entity_key = (
                        f"{observation.tool_name}:{identity}"
                        if identity is not None
                        else f"{observation.tool_name}:{business_key}:{evidence_no}"
                    )
                role, severity = self._finding_metadata(observation.tool_name, record)
                finding = GroundedFinding(
                        domain=domain,
                        role=role,
                        severity=severity,
                        statement=self._record_statement(
                            observation.tool_name, record
                        ),
                        evidence_numbers=[evidence_no],
                        recommended_action=self._pick_recommendation(
                            record=record,
                            by_evidence=recommendations,
                            by_entity=recommendations_by_entity,
                            evidence_no=evidence_no,
                        ),
                    )
                existing = findings_by_key.get(entity_key)
                if existing is None:
                    findings_by_key[entity_key] = finding
                else:
                    merged_evidence = list(
                        dict.fromkeys(existing.evidence_numbers + finding.evidence_numbers)
                    )
                    findings_by_key[entity_key] = existing.model_copy(
                        update={"evidence_numbers": merged_evidence}
                    )
        severity_rank = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3, "INFO": 4}
        if filter_to_current_question:
            # 面向某个用户问题时，沿用模型已按子问题组织的证据顺序；
            # 否则“信用风险”因为等级更高会被强行移到“能否交付”之前。
            findings = sorted(
                findings_by_key.values(),
                key=lambda item: min(
                    draft_evidence_order.get(evidence_no, 10_000)
                    for evidence_no in item.evidence_numbers
                ),
            )
        else:
            findings = sorted(
                findings_by_key.values(),
                key=lambda item: (
                    severity_rank.get(item.severity, 5),
                    item.domain,
                    item.statement,
                ),
            )
        # 摘要优先用模型写的：它是给客户看的第一句话，写死的模板必然生硬
        # （旧版固定输出"本次调查发现 N 项有数据库证据支持的经营问题…"，
        #  客户看到的是汇报口径而不是回答）。只有在模型没写、或它的数字
        # 无法在证据里找到出处时，才退回确定性摘要，避免出现编造的数字。
        summary = self._grounded_summary(
            model_draft.summary if model_draft else None,
            observations,
            findings,
            domains,
        )
        return GroundedAnswer(
            summary=summary,
            findings=findings[:20],
            data_gaps=model_draft.data_gaps if model_draft else [],
            next_questions=model_draft.next_questions if model_draft else [],
        )

    def _grounded_summary(
        self,
        candidate: str | None,
        observations: list[ToolObservation],
        findings: list[GroundedFinding],
        domains: set[str],
    ) -> str:
        """采用模型写的摘要，但要求其中出现的数字都能在工具观测里找到。

        事实性由确定性渲染保证（findings 仍由执行器按记录生成），摘要只影响可读性，
        所以这里做一次轻量的数字溯源检查：摘要里任一数字在观测数据中找不到出处，
        就认定它不可信，退回确定性摘要。
        """
        text = (candidate or "").strip()
        if text and self._numbers_are_grounded(text, observations):
            return text
        return self._deterministic_summary(findings, domains)

    def _deterministic_summary(
        self,
        findings: list[GroundedFinding],
        domains: set[str],
    ) -> str:
        """模型摘要不可用时的兜底：直接说清楚最该先处理什么。

        刻意不写"本次调查发现 N 项…"这类汇报口径，也不加"总结一下"之类的标签，
        而是给出可以立刻执行的下一步。
        """
        if not findings:
            return "本次调查没有取得可支撑结论的异常记录，建议换个角度或扩大时间窗口再查一次。"

        risk_findings = [item for item in findings if item.role == FindingRole.RISK]
        top = risk_findings[0] if risk_findings else findings[0]
        critical = [
            item
            for item in risk_findings
            if item.severity in {"CRITICAL", "HIGH"}
        ]
        domain_labels = {
            "ORDER": "订单履约",
            "INVENTORY": "库存",
            "PRODUCTION": "生产",
            "SUPPLY_CHAIN": "采购供应",
            "FINANCE": "财务信用",
            "QUALITY": "质量",
            "SALES": "销售",
            "LOGISTICS": "物流",
            "OPERATIONS": "综合经营",
        }
        scope = "、".join(
            domain_labels.get(domain, domain) for domain in sorted(domains)
        ) or "经营"
        # 先回答问题本身，再交代范围：旧实现用"检查覆盖…"开头，等于把
        # 客户的问题推到第二位。这里改为第一句直接给出最关键的事实。
        # statement 本身常以句号结尾，直接再补句号会得到"。。"
        lead = top.statement.rstrip("。.；; ")
        if critical:
            return (
                f"结论：{lead}。\n"
                f"风险程度：这是本次{scope}核查中最需要优先处理的一项"
                f"（共 {len(critical)} 项需优先处理）。\n"
                f"下一步：{top.recommended_action}"
            )
        return f"结论：{lead}。\n风险程度：{scope}核查未发现其他高风险问题。"

    def _numbers_are_grounded(
        self,
        text: str,
        observations: list[ToolObservation],
    ) -> bool:
        """摘要里的数字必须能在工具观测中找到，否则视为无出处。"""
        # 先把标识符里的数字剔掉再检查。
        #
        # 真实现象：模型正确引用了上下文中的历史案例编号 CASE-E735A7AF4095，
        # 而案例编号只存在于 prompt 上下文、不在工具观测里，于是 4095 被判定为
        # "无出处的数字"，整段本来完全正确的回答被丢弃、退回模板摘要。
        # 标识符（CASE-xxx、单号、批次号、编码）不是业务指标，不参与数字溯源。
        cleaned = re.sub(
            r"[A-Za-z]{2,}-[A-Za-z0-9\-]*\d[A-Za-z0-9\-]*",  # CASE-xxx / SO-xxx / EVD-xxx
            " ",
            text,
        )
        numbers = set(re.findall(r"\d+(?:\.\d+)?", cleaned))
        if not numbers:
            return True
        haystack = json.dumps(
            [observation.output for observation in observations],
            ensure_ascii=False,
            default=str,
        )
        # 容忍极少量对不上的数字（例如模型做了单位换算或四舍五入），
        # 只有明显编造才判定为不可信。
        unmatched = 0
        for number in numbers:
            if number in haystack:
                continue
            normalized = number.rstrip("0").rstrip(".") if "." in number else number
            if normalized and normalized in haystack:
                continue
            unmatched += 1
        return unmatched <= max(1, len(numbers) // 5)

    def _tool_severity(self, fulfillment_status: Any) -> str:
        """没有显式 severity 的记录（如订单行）按履约状态推断严重度。"""
        status = str(fulfillment_status or "").strip().upper()
        if status == "SHORTAGE":
            return "HIGH"
        if status in {"PARTIAL", "AT_RISK"}:
            return "MEDIUM"
        return "INFO"

    @staticmethod
    def _decimal(record: dict[str, Any], key: str) -> Decimal:
        try:
            return Decimal(str(record.get(key) or 0))
        except (ArithmeticError, ValueError):
            return Decimal("0")

    def _finding_metadata(
        self, tool_name: str, record: dict[str, Any]
    ) -> tuple[FindingRole, str]:
        """用业务数值确定角色与等级，模型只负责解释。"""
        if tool_name == "find_customer_orders":
            return FindingRole.RESOLUTION, "INFO"
        if tool_name == "get_quality_batch_impact":
            return FindingRole.SUPPORTING, (
                "HIGH"
                if str(record.get("severity") or "").upper() in {"HIGH", "CRITICAL"}
                else "INFO"
            )
        if tool_name == "scan_operating_anomalies":
            severity = str(record.get("severity") or "MEDIUM").upper()
            return FindingRole.RISK, severity if severity in SEVERITY_LEVELS else "MEDIUM"
        if tool_name == "get_order_fulfillment_risk":
            shortage = self._decimal(record, "shortage_qty")
            open_qty = self._decimal(record, "open_qty")
            if shortage <= 0:
                return FindingRole.FACT, "INFO"
            if open_qty <= 0:
                return FindingRole.RISK, self._tool_severity(
                    record.get("fulfillment_status")
                )
            ratio = shortage / open_qty if open_qty > 0 else Decimal("1")
            return FindingRole.RISK, "CRITICAL" if ratio >= Decimal("0.5") else "HIGH"
        if tool_name == "get_customer_credit_exposure":
            over = self._decimal(record, "amount_over_limit")
            overdue = self._decimal(record, "overdue_receivable")
            limit = self._decimal(record, "credit_limit")
            if over <= 0 and overdue <= 0:
                return FindingRole.FACT, "INFO"
            ratio = over / limit if limit > 0 else Decimal("1")
            if over >= Decimal("50000") or ratio >= Decimal("0.1"):
                return FindingRole.RISK, "HIGH"
            return FindingRole.RISK, "MEDIUM"
        if tool_name == "get_purchase_arrival_risk":
            days = int(self._decimal(record, "days_after_required"))
            if days <= 0:
                return FindingRole.FACT, "INFO"
            return FindingRole.RISK, "HIGH" if days >= 7 else "MEDIUM" if days >= 3 else "LOW"
        if tool_name == "get_logistics_delay_risk":
            days = int(self._decimal(record, "days_overdue"))
            if days <= 0:
                return FindingRole.FACT, "INFO"
            return FindingRole.RISK, "HIGH" if days >= 7 else "MEDIUM"
        if tool_name == "calculate_production_requirements":
            shortage = self._decimal(record, "shortage_qty")
            required = self._decimal(record, "required_with_waste_qty")
            if shortage <= 0:
                return FindingRole.FACT, "INFO"
            ratio = shortage / required if required > 0 else Decimal("1")
            return FindingRole.RISK, "HIGH" if ratio >= Decimal("0.25") else "MEDIUM"
        if tool_name == "get_production_capacity_risk":
            shortage = self._decimal(record, "capacity_shortage_qty")
            required = self._decimal(record, "required_qty")
            if str(record.get("capacity_status")) == "NO_CAPACITY_CALENDAR":
                return FindingRole.FACT, "LOW"
            if shortage <= 0:
                return FindingRole.FACT, "INFO"
            ratio = shortage / required if required > 0 else Decimal("1")
            return FindingRole.RISK, "HIGH" if ratio >= Decimal("0.25") else "MEDIUM"
        if tool_name == "get_inventory_availability":
            available = self._decimal(record, "available_qty")
            safety = self._decimal(record, "safety_stock_qty")
            if available <= 0:
                return FindingRole.RISK, "HIGH"
            if available < safety:
                return FindingRole.RISK, "MEDIUM"
            return FindingRole.FACT, "INFO"
        if tool_name == "get_expiring_inventory":
            days = int(self._decimal(record, "days_to_expiry"))
            available = self._decimal(record, "available_qty")
            if available > 0 and days <= 7:
                return FindingRole.RISK, "HIGH"
            if available > 0 and days <= 30:
                return FindingRole.RISK, "MEDIUM"
            return FindingRole.FACT, "INFO"
        if tool_name == "get_quality_batch_risk":
            high = int(self._decimal(record, "high_severity_count"))
            count = int(self._decimal(record, "complaint_count"))
            if high > 0 or count >= 3:
                return FindingRole.RISK, "HIGH"
            if count > 0:
                return FindingRole.RISK, "MEDIUM"
            return FindingRole.FACT, "INFO"
        if tool_name == "get_sales_trend":
            return FindingRole.FACT, "INFO"
        return FindingRole.FACT, self._tool_severity(record.get("fulfillment_status"))

    def _record_statement(self, tool_name: str, record: dict[str, Any]) -> str:
        if record.get("title") and record.get("description"):
            description = str(record["description"])
            return self._humanize_numeric_text(
                f"{record['title']}：{description}"
                f"{self._metric_phrase(record, description)}"
            )
        statement = self._tool_record_statement(tool_name, record)
        if statement is not None:
            return self._humanize_numeric_text(statement)
        # 最后兜底也必须是可读句子。旧实现把整条记录 json.dumps 出来，
        # 真实现象：客户看到
        # 'get_quality_batch_impact 返回数据库记录：{"available_qty": null, ...}'，
        # 这是给机器看的，不是给人看的。改为抽取有意义的字段拼成一句话。
        parts = [
            f"{label}{record[key]}"
            for key, label in (
                ("production_batch_no", "批次 "),
                ("item_name", "物料 "),
                ("lot_no", "批号 "),
                ("warehouse_code", "仓库 "),
                ("quality_status", "质量状态 "),
                ("on_hand_qty", "在库 "),
                ("available_qty", "可用 "),
                ("customer_name", "客户 "),
                ("complaint_no", "投诉单 "),
                ("complaint_type", "类型 "),
                ("description", "描述 "),
                ("shipment_no", "发货单 "),
            )
            if record.get(key) not in (None, "", "null")
        ]
        if parts:
            return "，".join(parts) + "。"
        keys = "、".join(sorted(k for k in record if record.get(k) not in (None, "")))
        return f"{tool_name} 返回记录，包含字段：{keys}。" if keys else f"{tool_name} 返回一条空记录。"

    @staticmethod
    def _record_identity(record: dict[str, Any]) -> str | None:
        """给出记录的业务身份，用于判断两条记录是否属于同一件事。

        取值分两类：
        - 批次类：同一生产批次/批号的多条记录（例如同一批次的几条投诉）属于同一件事，
          应当合并并把证据累积到同一条发现上；
        - 单据明细类：按单据号 + 物料 + 明细序号区分，保证一张单里的多行各自保留。
        取不到时返回 None，调用方退回旧的唯一键，避免误合并。
        """
        # 顺序很关键：先用"最具体"的标识，批次号只能作为最后手段。
        #
        # 真实现象：曾把 production_batch_no 放在最前，于是同一批次的 5 条投诉
        # （分属 3 个客户）和 2 个仓库的库存全被合并成一条，答案里只剩 1 个客户。
        # 同一批次的不同投诉、不同库位是不同的事实，必须各自保留。
        for keys in (
            ("complaint_no",),
            ("shipment_no", "item_code"),
            ("lot_no",),
            ("order_no", "item_code", "line_no"),
            ("purchase_order_no", "item_code", "line_no"),
            ("order_no",),
            ("anomaly_key",),
            ("production_batch_no",),
        ):
            if all(record.get(key) not in (None, "") for key in keys):
                return "|".join(str(record[key]) for key in keys)
        return None

    @staticmethod
    def _entity_phrase(statement: str) -> str:
        """从陈述里取出业务实体名（企业名或物料名），用于跨证据编号匹配建议。

        模型对同一实体的称呼与扫描记录一致（例如都叫“星港咖啡连锁”），
        因此实体名比证据编号更适合做建议映射的键。
        """
        head = re.split(r"[：:，,、。；;（(]", statement.strip(), maxsplit=1)[0]
        return head.strip()

    def _pick_recommendation(
        self,
        *,
        record: dict[str, Any],
        by_evidence: dict[str, str],
        by_entity: dict[str, str],
        evidence_no: str,
    ) -> str:
        """为一条发现挑选可执行的建议。

        优先级：证据编号精确匹配 → 业务实体名匹配 → 该实体通用的下一步。
        最后的兜底刻意不写“请业务负责人确认是否需要进一步调查”这类空话，
        它不携带任何可执行信息，正是让整份结论读起来像数据库记录的原因。
        """
        hit = by_evidence.get(evidence_no)
        if hit:
            return hit
        statement = self._record_statement("", record)
        hit = by_entity.get(self._entity_phrase(statement))
        if hit:
            return hit
        # 兜底只提实体名，不要复述问题描述：record["title"] 往往已经含了
        # "橙麦烘焙门店 存在信用或逾期风险"这样的完整描述，再套进模板会得到
        # "核实橙麦烘焙门店 存在信用或逾期风险的当前状态…"这种重复啰嗦的句子。
        entity = self._entity_phrase(self._record_statement("", record)).split(" ")[0]
        if entity:
            return f"核实{entity}的当前状态，并确定责任人、时限与完成标准。"
        return "核实该记录的当前状态，并确定责任人、时限与完成标准。"

    @staticmethod
    def _metric_phrase(record: dict[str, Any], description: str) -> str:
        """把指标写成客户能读懂的一句，而不是暴露内部字段名。

        真实现象：旧实现直接拼接
        "；指标 amount_over_limit=136200 CNY，阈值=0"，
        把数据库字段名（amount_over_limit）与裸阈值甩给客户，读起来像日志。

        另一个真实现象：记录自带的 description 往往已经含了同一个数字
        （"逾期应收 230000，预计信用敞口 436200，超限 136200"），
        再追加一次会出现"超限 136200，超出上限 136200 CNY"这种重复。
        因此这里先判断该数字是否已在描述里出现，出现就不再重复。
        """
        name = record.get("metric_name")
        value = record.get("metric_value")
        if name is None or value is None:
            return ""

        value_text = str(value)
        # 描述里已经有这个数字，说明它已经表达过，不再追加
        if value_text and value_text in description:
            return ""

        unit = str(record.get("metric_unit") or "").strip()
        threshold = record.get("threshold_value")

        if threshold is not None and str(name).startswith("amount_over"):
            return f"，超出上限 {value_text} {unit}".rstrip()
        if name == "safety_stock_gap":
            return f"，比安全库存少 {value_text} {unit}".rstrip()
        if name == "shortage_qty":
            return f"，缺口 {value_text} {unit}".rstrip()

        labels = {
            "days_to_expiry": "距到期",
            "expiring_qty": "临期数量",
            "delay_days": "延误天数",
            "on_hand_qty": "在库数量",
            "available_qty": "可用数量",
            "open_qty": "未交付数量",
            "reserved_qty": "已占用数量",
            "sales_drop_rate": "销售下滑",
            "amount_over_limit": "超额金额",
        }
        label = labels.get(str(name), str(name).replace("_", " "))
        suffix = ""
        if threshold not in (None, 0, "0"):
            suffix = f"（阈值 {threshold}）"
        return f"，{label} {value_text} {unit}{suffix}".rstrip()

    @staticmethod
    def _tool_record_statement(
        tool_name: str, record: dict[str, Any]
    ) -> str | None:
        """Render common query records as deterministic business language.

        This is intentionally not model-generated: every value comes directly from
        the tool record, so API consumers receive readable facts without weakening
        the evidence boundary.
        """
        def value(key: str, fallback: str = "—") -> str:
            raw = record.get(key)
            return fallback if raw is None or raw == "" else str(raw)

        unit = value("base_unit", "")
        suffix = f" {unit}" if unit else " 个单位"
        if tool_name == "find_customer_orders":
            if record.get("order_no"):
                return (
                    f"已将客户名称或订单关键词定位到 {value('customer_name')}"
                    f"（{value('customer_code')}）的订单 {value('order_no')}：状态 "
                    f"{value('order_status')}，订单金额 {value('total_amount')} 元，"
                    f"要求交期 {value('requested_delivery_date')}。"
                )
            return (
                f"已将客户名称定位到 {value('customer_name')}"
                f"（{value('customer_code')}），当前没有匹配的非取消订单。"
            )
        if tool_name == "get_order_fulfillment_risk":
            return (
                f"订单 {value('order_no')} 履约情况：客户 {value('customer_name')}"
                f"待交付 {value('open_qty')}{suffix}，当前可用 "
                f"{value('available_qty')}{suffix}，缺口 {value('shortage_qty')}{suffix}，"
                f"要求交期 {value('requested_delivery_date')}。"
            )
        if tool_name == "get_inventory_availability":
            return (
                f"{value('item_name', value('item_code'))} 库存情况：在库 "
                f"{value('on_hand_qty')}{suffix}，已预留 {value('reserved_qty')}{suffix}，"
                f"可用 {value('available_qty')}{suffix}，安全库存 "
                f"{value('safety_stock_qty')}{suffix}，30 天内临期 "
                f"{value('expiring_30d_qty')}{suffix}。"
            )
        if tool_name == "get_logistics_delay_risk":
            return (
                f"订单 {value('order_no')} 物流状态：当前 {value('logistics_status')}，"
                f"仍有 {value('open_qty')}{suffix}未交付，要求交期 "
                f"{value('requested_delivery_date')}，逾期 {value('days_overdue')} 天。"
            )
        if tool_name == "get_customer_credit_exposure":
            return (
                f"{value('customer_name', value('customer_code'))} 信用敞口：信用额度 "
                f"{value('credit_limit')} 元，预计敞口 {value('projected_exposure')} 元，"
                f"逾期应收 {value('overdue_receivable')} 元，超限 "
                f"{value('amount_over_limit')} 元。"
            )
        if tool_name == "get_purchase_arrival_risk":
            return (
                f"采购单 {value('purchase_order_no')} 到货风险："
                f"{value('item_name', value('item_code'))} 预计 "
                f"{value('expected_delivery_date')} 到货，比要求日期晚 "
                f"{value('days_after_required')} 天。"
            )
        if tool_name == "get_expiring_inventory":
            return (
                f"库存批次 {value('lot_no')} 临期情况："
                f"{value('item_name', value('item_code'))} 可用 "
                f"{value('available_qty')}{suffix}，到期日 {value('expiry_date')}，"
                f"剩余 {value('days_to_expiry')} 天。"
            )
        if tool_name == "calculate_production_requirements":
            return (
                f"{value('component_item_name', value('component_item_code'))} 生产需求："
                f"含损耗需求 {value('required_with_waste_qty')}{suffix}，当前可用 "
                f"{value('available_qty')}{suffix}，缺口 {value('shortage_qty')}{suffix}。"
            )
        if tool_name == "get_production_capacity_risk":
            return (
                f"{value('product_item_name', value('product_item_code'))} 产能核对："
                f"截至 {value('required_by_date')} 需生产 {value('required_qty')}{suffix}，"
                f"已为该订单排产 {value('scheduled_for_order_qty')}{suffix}，"
                f"剩余可调配产能 {value('unallocated_capacity_qty')}{suffix}，"
                f"产能缺口 {value('capacity_shortage_qty')}{suffix}。"
            )
        if tool_name == "get_quality_batch_impact":
            # 该工具返回两类记录，必须分开渲染，否则会掉进兜底，
            # 客户看到的就是原始字段（真实现象：整条 JSON 被直接展示）。
            record_type = str(record.get("record_type") or "").upper()
            if record_type == "COMPLAINT":
                return (
                    f"客户 {value('customer_name', value('customer_code'))} 就批次 "
                    f"{value('production_batch_no')} 提交投诉 {value('complaint_no')}"
                    f"（{value('complaint_date')}，{value('complaint_type')}，严重度 "
                    f"{value('severity')}，状态 {value('complaint_status')}）："
                    f"{value('description')}。涉及物料 {value('item_name')}"
                    f"（{value('item_code')}），相关发货单 {value('shipment_no')}。"
                )
            if record_type == "INVENTORY_LOT":
                return (
                    f"批次 {value('production_batch_no')} 的库存：仓库 "
                    f"{value('warehouse_code')}，批号 {value('lot_no')}，物料 "
                    f"{value('item_name')}（{value('item_code')}），质量状态 "
                    f"{value('quality_status')}，在库 {value('on_hand_qty')}{suffix}，"
                    f"已预留 {value('reserved_qty')}{suffix}，可用 "
                    f"{value('available_qty')}{suffix}。"
                )
            return (
                f"批次影响记录（{value('record_type')}）：物料 {value('item_name')}，"
                f"客户 {value('customer_name')}，投诉 {value('complaint_no')}，"
                f"仓库 {value('warehouse_code')}。"
            )
        if tool_name == "get_quality_batch_risk":
            return (
                f"生产批次 {value('production_batch_no')} 质量风险：投诉 "
                f"{value('complaint_count')} 条，其中高严重度 "
                f"{value('high_severity_count')} 条。"
            )
        if tool_name == "get_sales_trend":
            return (
                f"{value('period_name')} 销售情况：销售额 {value('sales_amount')} 元，"
                f"已发货 {value('shipped_amount')} 元，未发货 {value('open_amount')} 元，"
                f"共 {value('order_count')} 个订单。"
            )
        return None

    @staticmethod
    def _humanize_numeric_text(value: str) -> str:
        """Trim database-scale zeroes without changing the underlying evidence."""
        def replace(match: re.Match[str]) -> str:
            whole, fraction = match.group(1), match.group(2).rstrip("0")
            return whole if not fraction else f"{whole}.{fraction}"

        return re.sub(r"(?<![\d.])(-?\d+)\.(\d+)(?![\d.])", replace, value)

    def _tool_domain(self, tool_name: str) -> str:
        mapping = {
            "find_customer_orders": "ORDER",
            "get_order_fulfillment_risk": "ORDER",
            "get_inventory_availability": "INVENTORY",
            "get_expiring_inventory": "INVENTORY",
            "calculate_production_requirements": "PRODUCTION",
            "get_production_capacity_risk": "PRODUCTION",
            "get_purchase_arrival_risk": "SUPPLY_CHAIN",
            "get_customer_credit_exposure": "FINANCE",
            "get_quality_batch_risk": "QUALITY",
            "get_quality_batch_impact": "QUALITY",
            "get_sales_trend": "SALES",
            "get_logistics_delay_risk": "LOGISTICS",
            "scan_operating_anomalies": "OPERATIONS",
        }
        return mapping.get(tool_name, "OPERATIONS")

    def _evidence_ready(self, state: InvestigationState) -> dict[str, Any]:
        self.repository.complete_plan(state["plan_id"], succeeded=True)
        self._set_phase(state["mission"], "VERIFYING")
        return {"run_status": "EVIDENCE_READY"}

    def _blocked(self, state: InvestigationState) -> dict[str, Any]:
        self.repository.complete_plan(state["plan_id"], succeeded=False)
        validation = state.get("validation") or EvidenceValidation(
            passed=False,
            evidence_coverage=0,
            supported_claims=0,
            total_claims=1,
            missing_items=["调查在形成可验证结论前终止"],
            conflicts=[],
        )
        data_gaps = list(dict.fromkeys(validation.missing_items + validation.conflicts))
        return {
            "run_status": "BLOCKED",
            "validation": validation,
            "answer": GroundedAnswer(
                summary="当前数据库证据不足，调查已按约束停止，未生成无依据结论。",
                findings=[],
                data_gaps=data_gaps,
                next_questions=["是否补充缺失数据或调整调查范围后重新运行？"],
            ),
        }

    def _progress(
        self,
        mission: MissionRead,
        *,
        phase: str,
        title: str,
        status: str,
        summary: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        recorder = getattr(self.repository, "record_progress", None)
        if callable(recorder):
            recorder(
                mission.mission_id,
                phase=phase,
                title=title,
                status=status,
                summary=summary,
                details=details,
            )

    def _set_phase(self, mission: MissionRead, status: str) -> None:
        setter = getattr(self.repository, "set_mission_phase", None)
        if callable(setter):
            setter(mission.mission_id, status)

    def _mark_step(
        self,
        plan_step_id: int,
        status: str,
        actual_output: dict[str, Any] | None = None,
    ) -> None:
        updater = getattr(self.repository, "update_plan_step_status", None)
        if callable(updater):
            updater(plan_step_id, status, actual_output)
