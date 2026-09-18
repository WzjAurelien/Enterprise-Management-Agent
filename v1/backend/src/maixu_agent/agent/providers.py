import json
import random
import re
import time
from decimal import Decimal
from time import monotonic
from typing import Any, Protocol, TypeVar

import httpx
from pydantic import BaseModel

from maixu_agent.config import Settings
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
from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ModelUsageSnapshot,
    ProposedAction,
    ProposedActionType,
    SolutionPortfolio,
)
from maixu_agent.tools.catalog import TOOL_CONTRACTS


StructuredOutput = TypeVar("StructuredOutput", bound=BaseModel)
ORDER_PATTERN = re.compile(r"SO-\d{8}-\d{3}")


class AgentModelProvider(Protocol):
    provider_name: str
    model_name: str
    agent_mode: str

    def understand(self, mission: MissionRead) -> GoalSpec: ...

    def create_plan(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        feedback: list[str] | None = None,
    ) -> AgentPlan: ...

    def synthesize(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        validation: EvidenceValidation,
    ) -> GroundedAnswer: ...

    def decide_next(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        remaining_calls: int,
        feedback: list[str] | None = None,
    ) -> NextActionDecision: ...

    def propose_solutions(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        observations: list[ToolObservation],
        answer: GroundedAnswer,
    ) -> SolutionPortfolio: ...

    def usage_snapshot(self) -> ModelUsageSnapshot: ...


class FixtureModelProvider:
    """Deterministic development fixture. It is deliberately not an LLM."""

    provider_name = "fixture"
    model_name = "fixture-order-investigation-v1"
    agent_mode = "FIXTURE"

    def set_deadline_seconds(self, seconds: float) -> None:
        return None

    @staticmethod
    def _is_operating_scan(mission: MissionRead) -> bool:
        return mission.objective.get("required_tool") == "scan_operating_anomalies"

    def understand(self, mission: MissionRead) -> GoalSpec:
        orders = ORDER_PATTERN.findall(mission.source_text)
        objective = mission.objective.get("goal") or mission.title
        if self._is_operating_scan(mission):
            return GoalSpec(
                objective=str(objective),
                constraints=mission.constraints,
                success_criteria=mission.success_criteria,
                related_entities=["COMPANY:MAIXU"],
                ambiguities=[],
            )
        return GoalSpec(
            objective=str(objective),
            constraints=mission.constraints,
            success_criteria=mission.success_criteria,
            related_entities=orders,
            ambiguities=[] if orders else ["任务中没有可识别的销售订单号"],
        )

    def create_plan(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        feedback: list[str] | None = None,
    ) -> AgentPlan:
        if self._is_operating_scan(mission):
            return AgentPlan(
                summary="扫描跨领域经营异常并验证每项数据库证据。",
                change_reason="；".join(feedback or []) or None,
                steps=[
                    AgentPlanStep(
                        step_key="scan_operating_anomalies",
                        step_type=PlanStepType.QUERY,
                        title="扫描经营异常",
                        description="读取经营视图，覆盖订单、库存、供应链、物流、销售、财务和质量。",
                        tool_name="scan_operating_anomalies",
                        tool_input={
                            "as_of_date": mission.objective.get("as_of_date"),
                            "lookback_days": mission.objective.get("lookback_days", 1),
                        },
                        expected_output={"required": ["records", "evidence"]},
                    )
                ],
            )
        if not goal.related_entities:
            raise ValueError("Fixture provider requires an order number in the task")
        order_no = goal.related_entities[0]
        return AgentPlan(
            summary=f"查询订单 {order_no} 的履约风险并验证查询证据。",
            change_reason="；".join(feedback or []) or None,
            steps=[
                AgentPlanStep(
                    step_key="query_order_risk",
                    step_type=PlanStepType.QUERY,
                    title="查询订单履约风险",
                    description="读取标准视图，取得每个商品的缺口及证据。",
                    tool_name="get_order_fulfillment_risk",
                    tool_input={"order_no": order_no},
                    expected_output={"required": ["shortage_qty", "evidence"]},
                )
            ],
        )

    def synthesize(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        validation: EvidenceValidation,
    ) -> GroundedAnswer:
        findings: list[GroundedFinding] = []
        for observation in observations:
            records = observation.output.get(
                "records", observation.output.get("lines", [])
            )
            evidence = observation.output.get("evidence", [])
            for record, evidence_record in zip(records, evidence, strict=False):
                statement = str(
                    record.get("description")
                    or record.get("title")
                    or f"{observation.tool_name} 返回一条有证据的业务记录"
                )
                findings.append(
                    GroundedFinding(
                        domain=str(record.get("domain", "OPERATIONS")),
                        severity=str(record.get("severity", "INFO")),
                        statement=statement,
                        evidence_numbers=[str(evidence_record["evidence_no"])],
                        recommended_action=(
                            f"使用 {record.get('recommended_tool', observation.tool_name)} "
                            "继续核验并由业务负责人确认处置。"
                        ),
                    )
                )
        return GroundedAnswer(
            summary=f"基于数据库工具结果形成 {len(findings)} 条有证据的发现。",
            findings=findings,
            data_gaps=[] if findings else ["没有取得足以支持结论的数据记录"],
            next_questions=[],
        )

    def decide_next(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        remaining_calls: int,
        feedback: list[str] | None = None,
    ) -> NextActionDecision:
        if observations:
            return NextActionDecision(
                action=NextActionType.FINISH,
                rationale="数据库工具已经返回可验证记录。",
            )
        if self._is_operating_scan(mission):
            return NextActionDecision(
                action=NextActionType.CALL_TOOL,
                rationale="先执行确定性的跨领域经营异常扫描。",
                tool_name="scan_operating_anomalies",
                tool_input={
                    "as_of_date": mission.objective.get("as_of_date"),
                    "lookback_days": mission.objective.get("lookback_days", 1),
                },
            )
        if not goal.related_entities:
            raise ValueError("Fixture provider requires an order number in the task")
        order_no = goal.related_entities[0]
        return NextActionDecision(
            action=NextActionType.CALL_TOOL,
            rationale="先取得任务指定订单的当前履约数据。",
            tool_name="get_order_fulfillment_risk",
            tool_input={"order_no": order_no},
        )

    def propose_solutions(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        observations: list[ToolObservation],
        answer: GroundedAnswer,
    ) -> SolutionPortfolio:
        evidence_numbers = [
            str(evidence["evidence_no"])
            for observation in observations
            for evidence in observation.output.get("evidence", [])
        ]
        if not evidence_numbers:
            raise ValueError("Cannot propose solutions without evidence")
        reference = evidence_numbers[:20]
        return SolutionPortfolio(
            candidates=[
                CandidateSolution(
                    solution_key="review_and_coordinate",
                    title="复核数据并协调业务负责人",
                    summary="保持只读状态，先确认关键数据与责任人。",
                    actions=[
                        ProposedAction(
                            action_type=ProposedActionType.REVIEW_ONLY,
                            title="复核证据",
                            description="由业务负责人复核本次数据库证据。",
                            expected_effect="降低错误处置风险。",
                            evidence_numbers=reference,
                        )
                    ],
                    advantages=["风险低", "不修改业务数据"],
                    tradeoffs=["不能立即改善经营指标"],
                ),
                CandidateSolution(
                    solution_key="prepare_operating_draft",
                    title="形成业务处理草案",
                    summary="根据证据形成后续业务处理草案，等待负责人确认。",
                    actions=[
                        ProposedAction(
                            action_type=ProposedActionType.PARTIAL_FULFILLMENT_DRAFT,
                            title="准备部分交付草案",
                            description="根据已有库存和订单缺口准备部分交付建议。",
                            expected_effect="在不直接改单的前提下缩短决策时间。",
                            evidence_numbers=reference,
                        )
                    ],
                    advantages=["更接近可执行处理"],
                    tradeoffs=["需要业务审批", "当前不会自动执行"],
                ),
            ],
            recommended_solution_key="review_and_coordinate",
            recommendation_reason="固定测试Provider选择风险最低的只读复核方案。",
        )

    def usage_snapshot(self) -> ModelUsageSnapshot:
        return ModelUsageSnapshot(
            model_call_count=0,
            input_tokens=0,
            output_tokens=0,
            model_latency_ms=0,
            estimated_cost=None,
        )


class OpenAICompatibleProvider:
    provider_name = "openai_compatible"
    agent_mode = "LLM"

    # 服务端瞬时故障与限流：重试有意义
    RETRYABLE_STATUS_CODES = frozenset({408, 409, 425, 429, 500, 502, 503, 504})

    def __init__(
        self,
        settings: Settings,
        client: httpx.Client | None = None,
        max_retries: int | None = None,
        retry_backoff_seconds: float = 1.5,
        retry_max_backoff_seconds: float = 8.0,
    ) -> None:
        if settings.llm_api_key is None:
            raise ValueError("LLM_API_KEY is required for openai_compatible provider")
        self.model_name = settings.llm_model
        self.base_url = settings.llm_base_url.rstrip("/")
        self.api_key = settings.llm_api_key.get_secret_value()
        self.client = client or httpx.Client(timeout=60)
        self.max_retries = (
            settings.llm_max_retries if max_retries is None else max_retries
        )
        self.retry_backoff_seconds = retry_backoff_seconds
        self.retry_max_backoff_seconds = retry_max_backoff_seconds
        self.max_output_tokens = settings.llm_max_output_tokens
        self.input_cost_per_million = settings.llm_input_cost_per_million
        self.output_cost_per_million = settings.llm_output_cost_per_million
        self._model_call_count = 0
        self._input_tokens = 0
        self._output_tokens = 0
        self._model_latency_ms = 0
        self.call_timeout_seconds = settings.agent_model_call_timeout_seconds
        self.output_budget_retry_grace_seconds = 120.0
        self._deadline_monotonic: float | None = None

    def set_deadline_seconds(self, seconds: float) -> None:
        self._deadline_monotonic = monotonic() + max(seconds, 1)

    def extend_deadline_seconds(self, extra_seconds: float) -> None:
        """在已有截止时间上追加预算（用于抬 max_tokens 后的重试）。"""
        if self._deadline_monotonic is None:
            return
        self._deadline_monotonic += max(extra_seconds, 0.0)

    def understand(self, mission: MissionRead) -> GoalSpec:
        prompt = {
            "task": mission.source_text,
            "declared_objective": mission.objective,
            "declared_constraints": [item.model_dump(mode="json") for item in mission.constraints],
            "declared_success_criteria": [
                item.model_dump(mode="json") for item in mission.success_criteria
            ],
        }
        return self._structured_call(
            GoalSpec,
            "Extract the business objective, constraints, success criteria, related entity identifiers, and ambiguities. "
            "Do not invent facts. The task may contain a clearly labelled historical-case section; "
            "treat it only as investigation context. Do not copy a historical entity into the current "
            "task unless it also appears in the current user question.",
            prompt,
        )

    def create_plan(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        feedback: list[str] | None = None,
    ) -> AgentPlan:
        prompt = {
            "goal": goal.model_dump(mode="json"),
            "feedback": feedback or [],
            "available_tools": {
                "get_order_fulfillment_risk": {
                    "input": {"order_no": "string"},
                    "purpose": "Query item-level open quantity, available stock, and shortage evidence.",
                    "output": {
                        "order_no": "string",
                        "lines": [
                            {
                                "customer_code": "string",
                                "requested_delivery_date": "YYYY-MM-DD",
                                "item_code": "string",
                                "open_qty": "number",
                                "available_qty": "number",
                                "shortage_qty": "number",
                                "fulfillment_status": "string",
                            }
                        ],
                    },
                },
                "get_inventory_availability": {
                    "input": {"item_code": "string"},
                    "purpose": "Query aggregate stock, reservations, safety stock, and expiring quantity.",
                    "output": {
                        "records": [
                            {
                                "item_code": "string",
                                "available_qty": "number",
                                "expiring_30d_qty": "number",
                            }
                        ]
                    },
                },
                "get_expiring_inventory": {
                    "input": {"item_code": "string|null", "within_days": "1..30"},
                    "purpose": "Query available lots approaching expiry.",
                    "output": {
                        "records": [
                            {
                                "lot_no": "string",
                                "item_code": "string",
                                "available_qty": "number",
                                "expiry_date": "YYYY-MM-DD",
                                "days_to_expiry": "integer",
                            }
                        ]
                    },
                },
                "calculate_production_requirements": {
                    "input": {"product_item_code": "string", "production_qty": "number>0"},
                    "purpose": "Calculate BOM material needs, waste-adjusted needs, and shortages.",
                    "output": {
                        "records": [
                            {
                                "component_item_code": "string",
                                "required_with_waste_qty": "number",
                                "available_qty": "number",
                                "shortage_qty": "number",
                            }
                        ]
                    },
                },
                "get_purchase_arrival_risk": {
                    "input": {"item_code": "string", "required_by_date": "YYYY-MM-DD"},
                    "purpose": "Compare open purchase arrivals with the business-required date.",
                    "output": {
                        "records": [
                            {
                                "purchase_order_no": "string",
                                "item_code": "string",
                                "expected_delivery_date": "YYYY-MM-DD",
                                "days_after_required": "integer",
                                "arrival_status": "string",
                            }
                        ]
                    },
                },
                "get_customer_credit_exposure": {
                    "input": {"customer_code": "string"},
                    "purpose": "Query credit limit, receivables, open orders, and over-limit amount.",
                    "output": {
                        "records": [
                            {
                                "customer_code": "string",
                                "credit_limit": "number",
                                "overdue_receivable": "number",
                                "projected_exposure": "number",
                                "amount_over_limit": "number",
                            }
                        ]
                    },
                },
                "get_quality_batch_risk": {
                    "input": {"production_batch_no": "string"},
                    "purpose": "Query complaint concentration and severity for a production batch.",
                    "output": {
                        "records": [
                            {
                                "production_batch_no": "string",
                                "complaint_count": "integer",
                                "high_severity_count": "integer",
                            }
                        ]
                    },
                },
                "scan_operating_anomalies": {
                    "input": {
                        "as_of_date": "YYYY-MM-DD|null",
                        "lookback_days": "integer 7..90",
                    },
                    "purpose": (
                        "Proactively scan order, inventory, supply chain, logistics, "
                        "sales, finance, and quality data for operating anomalies."
                    ),
                    "output": {
                        "records": [
                            {
                                "domain": "string",
                                "severity": "MEDIUM|HIGH|CRITICAL",
                                "entity_type": "string",
                                "entity_id": "string",
                                "title": "string",
                                "metric_name": "string",
                                "metric_value": "number",
                                "threshold_value": "number",
                                "description": "string",
                                "recommended_tool": "string",
                            }
                        ]
                    },
                },
                "get_sales_trend": {
                    "input": {
                        "as_of_date": "YYYY-MM-DD|null",
                        "window_days": "integer 7..90",
                    },
                    "purpose": "Compare sales, shipped amount, and open amount across current and previous periods.",
                    "output": {
                        "records": [
                            {
                                "period_name": "CURRENT|PREVIOUS",
                                "order_count": "integer",
                                "sales_amount": "number",
                                "shipped_amount": "number",
                                "open_amount": "number",
                            }
                        ]
                    },
                },
                "get_logistics_delay_risk": {
                    "input": {
                        "order_no": "string|null",
                        "as_of_date": "YYYY-MM-DD|null",
                    },
                    "purpose": "Check shipment creation, remaining quantity, and overdue delivery status for orders.",
                    "output": {
                        "records": [
                            {
                                "order_no": "string",
                                "open_qty": "number",
                                "latest_shipment_status": "string",
                                "days_overdue": "integer",
                                "logistics_status": "string",
                            }
                        ]
                    },
                },
            },
        }
        return self._structured_call(
            AgentPlan,
            "Create an executable investigation plan. Use only listed tools. "
            "Keep the plan within 12 steps and never include arbitrary SQL or shell commands. "
            "Use the minimum tool set needed to satisfy the stated objective, constraints, "
            "and success criteria. Never invent input or output field names; use only the "
            "fields in the tool contracts. "
            "For a proactive company-wide check, scan_operating_anomalies can be a "
            "sufficient primary tool; do not fan out over its variable-length records. "
            "Only call a detail tool when its required scalar identifier is explicitly "
            "present in the mission or in one earlier tool output at a deterministic path. "
            "Order steps so every tool input is available when it runs. If a tool input "
            "depends on an earlier tool output, declare that step key in depends_on and "
            "use a whole-value reference like {{steps.step_key.lines.0.customer_code}}. "
            "A reference path traverses the prior JSON output with dot-separated object "
            "keys and list indexes; it must resolve to exactly one scalar value. Never "
            "reference outputs from CALCULATE, DECIDE, VERIFY, APPROVE, or REPORT steps, "
            "because those steps do not produce executable runtime data.",
            prompt,
        )

    def synthesize(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        validation: EvidenceValidation,
    ) -> GroundedAnswer:
        prompt = {
            "task": mission.source_text,
            "goal": goal.model_dump(mode="json"),
            "plan_summary": plan.summary,
            "tool_observations": [
                observation.model_dump(mode="json") for observation in observations
            ],
            "evidence_validation": validation.model_dump(mode="json"),
        }
        return self._structured_call(
            GroundedAnswer,
            # 事实约束（事实性）与表达约束（可读性）同等重要。
            # 早期版本只写事实约束，结果输出像数据库日志：把内部字段名
            # （如 amount_over_limit）直接甩给客户，句子结构是
            # "存在…风险：…；指标…=…，阈值=…"；而且指令是英文却要输出中文，
            # 中文部分尤其生硬。这里补上语言与文风约束。
            "你是麦序食品的经营分析助手，面向企业管理者回答。"
            "【事实】只使用 tool_observations 里的事实；每条 finding 必须引用一个或多个"
            "真实存在于 observations 中的 evidence_numbers；不得编造指标、原因、主体或已完成的动作；"
            "没有证据支撑的内容放进 data_gaps；建议必须写成待执行的下一步，不能写成已经做完的事。"
            "【表达】用简体中文，面向不懂技术的管理者：不要出现数据库字段名或内部指标名；"
            "summary 的第一句必须直接回答用户问的那件事，答案本身要具体"
            "（例如用户问“影响哪些客户和库存”，第一句就要点出客户名与物料/数量），"
            "不要用“检查覆盖…”“本次调查发现…”这类交代范围的话开头；"
            "回答完问题后再给依据与最该先处理的事项；"
            "数字要带业务单位与对象（例如“星港咖啡逾期应收 23 万元”），不要只给裸数字；"
            "不要写“本次调查发现 N 项…”这类汇报口径，也不要用"
            "“值得注意的是”“综上所述”“总结一下”“一句话概括”这类填充或总结标签；"
            "不要使用“不是X，而是Y”这类否定对比句式，直接把结论写成正面陈述；"
            "不要用“如果你愿意，我还可以…”这类条件式追问菜单；"
            "句子要短，一条 finding 只讲一件事。"
            "【历史案例】若任务包含相似历史案例，在 summary 里简短说明当前证据是否支持"
            "重复出现的模式并点出 CASE 编号；历史内容不是当前业务证据，"
            "缺少可比当前指标与已验证历史结果时，不得声称好转、恶化或此前方案有效。",
            prompt,
        )

    def decide_next(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        plan: AgentPlan,
        observations: list[ToolObservation],
        remaining_calls: int,
        feedback: list[str] | None = None,
    ) -> NextActionDecision:
        prompt = {
            "current_question": mission.objective.get("goal", mission.title),
            "goal": goal.model_dump(mode="json"),
            "initial_plan": plan.model_dump(mode="json"),
            "observations": [
                observation.model_dump(mode="json") for observation in observations
            ],
            "remaining_tool_calls": remaining_calls,
            "available_tools": TOOL_CONTRACTS,
            "feedback": feedback or [],
        }
        return self._structured_call(
            NextActionDecision,
            "Choose exactly one next action after observing the current evidence. "
            "Use CALL_TOOL only when another registered query is necessary to answer "
            "the current question; provide concrete input values, never templates or "
            "step references. "
            "IMPORTANT: batch independent read-only queries into a single CALL_TOOL "
            "step via tool_calls, because every step costs one full model round trip. "
            "When several entities must be inspected and none of their inputs depend "
            "on another query's output, request them together in tool_calls (up to "
            "the remaining budget) instead of one query per step. "
            "Never place two calls with the same tool and same input in one step, and "
            "never batch a call whose input depends on another call's output. "
            "Use FINISH when the existing evidence is sufficient. "
            "Use REPLAN only when the investigation approach is no longer viable. "
            "Do not repeat a tool and input that an earlier step already executed. "
            "Stay within the remaining tool-call budget.",
            prompt,
        )

    def propose_solutions(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        observations: list[ToolObservation],
        answer: GroundedAnswer,
    ) -> SolutionPortfolio:
        prompt = {
            "task": mission.source_text,
            "goal": goal.model_dump(mode="json"),
            "verified_observations": [
                observation.model_dump(mode="json") for observation in observations
            ],
            "grounded_answer": answer.model_dump(mode="json"),
            "allowed_action_types": [item.value for item in ProposedActionType],
            "execution_boundary": (
                "Read-only review. Generate solution drafts only; do not claim any action "
                "was executed or approved."
            ),
        }
        return self._structured_call(
            SolutionPortfolio,
            "Generate 2 to 3 materially different response options for the verified business "
            "problem. Write every user-visible field in concise Simplified Chinese. Every action "
            "must identify the exact order, batch, customer, item, or anomaly from evidence; state "
            "a concrete deliverable in description; include owner_role, time_window, and an "
            "observable completion_criteria; and cite evidence_numbers present in observations. "
            "Do not use vague actions such as 'further review', 'strengthen coordination', or "
            "'pay attention' without naming what will be produced and how completion is verified. "
            "Use exact quantities, dates, and business identifiers when evidence provides them. "
            "Use only allowed_action_types. Keep each option to at most 3 ordered actions, 3 "
            "advantages, and 3 tradeoffs. The options must differ in operating strategy, not just "
            "wording. Recommend one and explain why it is preferable for this evidence, but do not "
            "assign a risk level and do not claim execution or approval.",
            prompt,
        )

    def usage_snapshot(self) -> ModelUsageSnapshot:
        estimated_cost: Decimal | None = None
        if (
            self.input_cost_per_million is not None
            and self.output_cost_per_million is not None
        ):
            estimated_cost = (
                Decimal(self._input_tokens)
                * self.input_cost_per_million
                / Decimal(1_000_000)
                + Decimal(self._output_tokens)
                * self.output_cost_per_million
                / Decimal(1_000_000)
            ).quantize(Decimal("0.000001"))
        return ModelUsageSnapshot(
            model_call_count=self._model_call_count,
            input_tokens=self._input_tokens,
            output_tokens=self._output_tokens,
            model_latency_ms=self._model_latency_ms,
            estimated_cost=estimated_cost,
        )

    def _structured_call(
        self,
        output_type: type[StructuredOutput],
        instruction: str,
        payload: dict,
    ) -> StructuredOutput:
        schema = output_type.model_json_schema()
        started = monotonic()
        instruction_block = (
            "You are an evidence-grounded SME operations agent. "
            f"{instruction} Return JSON matching this schema: "
            f"{json.dumps(schema, ensure_ascii=False)}"
        )
        user_block = json.dumps(payload, ensure_ascii=False)

        # DeepSeek 的 reasoning_tokens 也计入 max_tokens。推理一长就会把预算吃光，
        # 正文被截断（finish_reason="length"）甚至返回空 content，表现为
        # "JSONDecodeError: Expecting value: line 1 column 1"。真实现象：
        #   max_tokens=5000 -> reasoning 5000 / content 长度 0   （不可解析）
        #   max_tokens=16000 -> reasoning 2773 / content 16401  （正常）
        # 因此这里识别截断并自动抬预算重试一次，而不是把它当成格式错误吞掉。
        max_tokens = self.max_output_tokens
        last_error: Exception | None = None
        # 允许抬预算两次（5000 -> 10000 -> 20000），因为实测有些跨领域场景
        # 连 10000 都不够：content_len=9752 仍被 finish_reason="length" 截断。
        for attempt in range(3):
            request_body = {
                "model": self.model_name,
                "temperature": 0,
                "max_tokens": max_tokens,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": instruction_block},
                    {"role": "user", "content": user_block},
                ],
            }
            self._model_call_count += 1
            try:
                response = self._post_with_retry(request_body)
                response.raise_for_status()
                response_payload = response.json()
            finally:
                self._model_latency_ms += int((monotonic() - started) * 1000)
            usage = response_payload.get("usage", {})
            self._input_tokens += int(
                usage.get("prompt_tokens", usage.get("input_tokens", 0)) or 0
            )
            self._output_tokens += int(
                usage.get("completion_tokens", usage.get("output_tokens", 0)) or 0
            )
            choice = response_payload["choices"][0]
            finish_reason = choice.get("finish_reason")
            content = (choice["message"].get("content") or "").strip()
            if content.startswith("```"):
                content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content)

            truncated = finish_reason == "length" or not content
            if truncated and attempt < 2:
                boosted = min(max(max_tokens * 2, 8000), 32768)
                if boosted > max_tokens:
                    max_tokens = boosted
                    # 抬预算会让这次响应更慢，必须同步延长总截止时间，
                    # 否则重试还没写完就被 deadline 判死（实测会报
                    # "Agent model-call deadline exceeded"）。
                    self.extend_deadline_seconds(self.output_budget_retry_grace_seconds)
                    last_error = ValueError(
                        "model response was truncated by max_tokens "
                        f"(finish_reason={finish_reason}, content_len={len(content)}); "
                        f"retrying with max_tokens={max_tokens}"
                    )
                    continue
            if truncated:
                raise ValueError(
                    "model response was truncated by max_tokens even after raising the "
                    f"budget (finish_reason={finish_reason}, content_len={len(content)}, "
                    f"max_tokens={max_tokens}). 请提高 LLM_MAX_OUTPUT_TOKENS 或缩小任务范围。"
                )
            return output_type.model_validate(self._loads_tolerant(content))
        assert last_error is not None
        raise last_error

    def _post_with_retry(self, request_body: dict[str, Any]) -> httpx.Response:
        """带指数退避与抖动的请求重试。

        真实现象：单次结构化调用要跑 20～30 秒，期间会偶发
        ``[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol``
        ——连接被中途掐断，且**可能连续多次**发生（实测某次任务的 3 次尝试全部断连，
        19.5 秒内耗尽后整次调查失败）。因此：
        - 重试次数默认 4 次（共 5 次尝试）；
        - 退避按指数增长并封顶，另加 ±30% 抖动，避免多个并发调用同步重连；
        - 5xx 与 429 也重试（服务端瞬时故障、限流），但 4xx 其余状态不重试，
          避免把鉴权或请求体错误拖成长任务。

        注意 ``_model_call_count`` 只在进入本方法前自增一次：重试是同一个逻辑调用，
        不应被计成多次模型调用而虚增用量。
        """
        attempts = self.max_retries + 1
        last_error: Exception | None = None
        last_response: httpx.Response | None = None
        for attempt in range(attempts):
            remaining = (
                self._deadline_monotonic - monotonic()
                if self._deadline_monotonic is not None
                else self.call_timeout_seconds
            )
            if remaining <= 0:
                raise TimeoutError("Agent model-call deadline exceeded")
            if attempt:
                base = min(
                    self.retry_backoff_seconds * (2 ** (attempt - 1)),
                    self.retry_max_backoff_seconds,
                )
                jitter = base * 0.3 * (2 * random.random() - 1)
                time.sleep(min(max(base + jitter, 0.1), max(remaining - 0.1, 0.1)))
            try:
                response = self.client.post(
                    f"{self.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json=request_body,
                    timeout=min(float(self.call_timeout_seconds), max(remaining, 1.0)),
                )
            except httpx.TransportError as exc:
                # 包含 SSL EOF、连接重置、读写超时等传输层故障
                last_error = exc
                last_response = None
                continue
            if response.status_code in self.RETRYABLE_STATUS_CODES:
                last_response = response
                last_error = None
                continue
            return response
        if last_error is not None:
            raise last_error
        assert last_response is not None
        return last_response

    @staticmethod
    def _loads_tolerant(content: str) -> Any:
        """解析模型返回的 JSON，容忍字符串内的裸控制字符。

        真实现象：DeepSeek 在 JSON 字符串值里直接输出未转义的换行符，形如
        ``"description": "第一行\n第二行"``（换行是真实字符而不是 \\n 转义），
        这违反 JSON 规范，严格解析会抛
        ``Invalid JSON: control character (\\u0000-\\u001F) found while parsing a string``，
        导致已经完成的工具调用与证据全部作废。json 模块的 strict=False 允许
        字符串内出现控制字符，正是为这类"接近合法"的输入准备的，且不会放宽
        结构性错误的检查。
        """
        return json.loads(content, strict=False)


class DeepSeekProvider(OpenAICompatibleProvider):
    provider_name = "deepseek"



def build_model_provider(settings: Settings) -> AgentModelProvider:
    if settings.agent_provider == "fixture":
        return FixtureModelProvider()
    if settings.agent_provider == "openai_compatible":
        return OpenAICompatibleProvider(settings)
    if settings.agent_provider == "deepseek":
        return DeepSeekProvider(settings)
    raise ValueError(f"Unsupported AGENT_PROVIDER: {settings.agent_provider}")
