import json
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError

from maixu_agent.agent.providers import AgentModelProvider
from maixu_agent.domain.agent import (
    AgentPlan,
    AgentPlanStep,
    EvidenceValidation,
    GoalSpec,
    GroundedAnswer,
    GroundedFinding,
    NextActionDecision,
    NextActionType,
    PlanStepType,
    ToolObservation,
)
from maixu_agent.domain.missions import MissionRead
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.tools.registry import ToolRegistry


class InvestigationState(TypedDict, total=False):
    mission: MissionRead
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
    run_status: str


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
        max_tool_calls: int = 6,
        max_tool_retries: int = 1,
        max_parallel_tool_calls: int = 4,
    ) -> None:
        self.provider = provider
        self.tools = tools
        self.repository = repository
        self.max_replans = max_replans
        self.max_tool_calls = max_tool_calls
        self.max_tool_retries = max_tool_retries
        # 一步内最多并行执行的只读查询数。工具层无共享可变状态，可安全并发；
        # 上限同时限制了单次工具调用总数，避免模型用它绕过 max_tool_calls。
        self.max_parallel_tool_calls = max_parallel_tool_calls
        self.compiled = self._build()

    def _build(self):
        graph = StateGraph(InvestigationState)
        graph.add_node("understand", self._understand)
        graph.add_node("plan", self._plan)
        graph.add_node("persist_plan", self._persist_plan)
        graph.add_node("select_next", self._select_next)
        graph.add_node("execute_selected", self._execute_selected)
        graph.add_node("validate_evidence", self._validate_evidence)
        graph.add_node("synthesize", self._synthesize)
        graph.add_node("replan", self._replan)
        graph.add_node("evidence_ready", self._evidence_ready)
        graph.add_node("blocked", self._blocked)

        graph.add_edge(START, "understand")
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

    def run(self, mission: MissionRead) -> InvestigationState:
        return self.compiled.invoke(
            {
                "mission": mission,
                "observations": [],
                "feedback": [],
                "selection_feedback": [],
                "tool_call_signatures": [],
                "tool_call_count": 0,
                "replan_count": 0,
                "run_status": "RUNNING",
            }
        )

    def _understand(self, state: InvestigationState) -> dict[str, Any]:
        return {"goal_spec": self.provider.understand(state["mission"])}

    def _plan(self, state: InvestigationState) -> dict[str, Any]:
        plan, feedback = self._create_valid_plan(
            state["mission"], state["goal_spec"], feedback=[]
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
        if tool_call_count >= self.max_tool_calls:
            return {
                "next_action": NextActionDecision(
                    action=NextActionType.FINISH,
                    rationale=(
                        f"已达到最多 {self.max_tool_calls} 次工具调用，"
                        "停止继续扩展调查并验证现有证据。"
                    ),
                )
            }

        feedback = list(state.get("selection_feedback", []))
        remaining_calls = self.max_tool_calls - tool_call_count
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
                    "selection_feedback": feedback,
                }
            except ValueError as exc:
                if attempt == 1:
                    raise
                feedback.append(f"上一个动态选择不可执行：{exc}")
        raise RuntimeError("Tool selection validation loop ended unexpectedly")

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

        base_count = state.get("tool_call_count", 0)
        selected = state.get("observations", [])[-1:]
        depends_on = [observation.step_key for observation in selected]
        step_ids = dict(state.get("step_ids", {}))
        signatures: list[str] = []
        prepared: list[tuple[str, dict[str, Any], str, int]] = []

        # 先完成计划步骤落库（串行、快），再并行执行查询
        for offset, call in enumerate(calls):
            tool_name = call.tool_name
            tool_input = call.tool_input or {}
            call_number = base_count + offset + 1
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
                    raise
                except Exception:
                    if attempt >= self.max_tool_retries:
                        raise
            if output is None:
                raise RuntimeError("Tool execution ended without a result")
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

        return {
            "observations": [*state.get("observations", []), *observations],
            "tool_call_signatures": [
                *state.get("tool_call_signatures", []),
                *signatures,
            ],
            "tool_call_count": base_count + len(prepared),
            "step_ids": step_ids,
            "selection_feedback": [],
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
        )
        return {"validation": validation}

    def _route_after_validation(self, state: InvestigationState) -> str:
        if state["validation"].passed:
            return "ready"
        if state.get("replan_count", 0) < self.max_replans:
            return "replan"
        return "blocked"

    def _synthesize(self, state: InvestigationState) -> dict[str, Any]:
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
        except ValidationError:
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
        return {
            "answer": self._build_deterministic_answer(
                state["observations"], model_draft
            )
        }

    def _build_deterministic_answer(
        self,
        observations: list[ToolObservation],
        model_draft: GroundedAnswer | None,
    ) -> GroundedAnswer:
        draft_findings = model_draft.findings if model_draft else []
        recommendations = {
            evidence_no: finding.recommended_action
            for finding in draft_findings
            for evidence_no in finding.evidence_numbers
        }
        findings: list[GroundedFinding] = []
        domains: set[str] = set()
        evidence_count = 0
        for observation in observations:
            records = observation.output.get(
                "records", observation.output.get("lines", [])
            )
            evidence = observation.output.get("evidence", [])
            for record, evidence_record in zip(records, evidence, strict=False):
                evidence_no = str(evidence_record["evidence_no"])
                domain = str(
                    record.get("domain")
                    or self._tool_domain(observation.tool_name)
                )
                domains.add(domain)
                evidence_count += 1
                findings.append(
                    GroundedFinding(
                        domain=domain,
                        severity=str(
                            record.get("severity")
                            or self._tool_severity(record.get("fulfillment_status"))
                        ),
                        statement=self._record_statement(
                            observation.tool_name, record
                        ),
                        evidence_numbers=[evidence_no],
                        recommended_action=recommendations.get(
                            evidence_no,
                            "请业务负责人基于该数据记录确认是否需要进一步调查或处置。",
                        ),
                    )
                )
        summary = (
            f"本次数据库工具共返回 {len(findings)} 条可验证记录，形成 "
            f"{evidence_count} 条逐记录证据；有数据记录的领域为："
            f"{', '.join(sorted(domains))}。事实描述由执行器直接根据工具结果生成，"
            "模型仅提供建议与待确认问题。"
        )
        return GroundedAnswer(
            summary=summary,
            findings=findings[:20],
            data_gaps=model_draft.data_gaps if model_draft else [],
            next_questions=model_draft.next_questions if model_draft else [],
        )

    def _tool_severity(self, fulfillment_status: Any) -> str:
        """没有显式 severity 的记录（如订单行）按履约状态推断严重度。"""
        status = str(fulfillment_status or "").strip().upper()
        if status == "SHORTAGE":
            return "HIGH"
        if status in {"PARTIAL", "AT_RISK"}:
            return "MEDIUM"
        return "INFO"

    def _record_statement(self, tool_name: str, record: dict[str, Any]) -> str:
        if record.get("title") and record.get("description"):
            metric = ""
            if record.get("metric_name") is not None:
                metric = (
                    f"；指标 {record['metric_name']}={record.get('metric_value')} "
                    f"{record.get('metric_unit', '')}，"
                    f"阈值={record.get('threshold_value')}"
                )
            return f"{record['title']}：{record['description']}{metric}"
        return (
            f"{tool_name} 返回数据库记录："
            f"{json.dumps(record, ensure_ascii=False, sort_keys=True)}"
        )[:1000]

    def _tool_domain(self, tool_name: str) -> str:
        mapping = {
            "get_order_fulfillment_risk": "ORDER",
            "get_inventory_availability": "INVENTORY",
            "get_expiring_inventory": "INVENTORY",
            "calculate_production_requirements": "PRODUCTION",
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
