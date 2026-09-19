import json
from datetime import datetime
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from maixu_agent.agent.graph import InvestigationGraph
from maixu_agent.agent.providers import FixtureModelProvider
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
    ToolObservation,
)
from maixu_agent.domain.missions import MissionRead


class FakeRepository:
    def __init__(self) -> None:
        self.version = 0
        self.completed: list[tuple[int, bool]] = []
        self.runtime_steps: list[tuple[int, AgentPlanStep]] = []

    def save_plan(self, mission_id: int, plan: AgentPlan):
        self.version += 1
        return 100 + self.version, self.version, {plan.steps[0].step_key: 200}

    def complete_plan(self, plan_id: int, succeeded: bool) -> None:
        self.completed.append((plan_id, succeeded))

    def append_plan_step(self, plan_id: int, step: AgentPlanStep) -> int:
        self.runtime_steps.append((plan_id, step))
        return 300 + len(self.runtime_steps)


class FakeToolRegistry:
    def supports(self, tool_name: str) -> bool:
        return tool_name == "get_order_fulfillment_risk"

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        return {
            "invocation_no": "INV-TEST",
            "order_no": tool_input["order_no"],
            "lines": [
                {
                    "item_code": "FG-CROISSANT-60",
                    "shortage_qty": "140.000",
                }
            ],
            "evidence": [{"evidence_no": "EVD-TEST"}],
        }


class EmptyToolRegistry(FakeToolRegistry):
    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        return {
            "invocation_no": f"INV-EMPTY-{plan_step_id}",
            "order_no": tool_input["order_no"],
            "lines": [],
            "evidence": [],
        }


class FlakyToolRegistry(FakeToolRegistry):
    def __init__(self) -> None:
        self.attempts = 0

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        self.attempts += 1
        if self.attempts == 1:
            raise ConnectionError("temporary database connection failure")
        return super().execute(tool_name, mission_id, plan_step_id, tool_input)


class DependentStepProvider:
    provider_name = "test"
    model_name = "test-dependent-steps"
    agent_mode = "TEST"

    def understand(self, mission: MissionRead) -> GoalSpec:
        return GoalSpec(
            objective="调查订单和客户信用风险",
            constraints=mission.constraints,
            success_criteria=mission.success_criteria,
            related_entities=["SO-20260916-001"],
            ambiguities=[],
        )

    def create_plan(
        self,
        mission: MissionRead,
        goal: GoalSpec,
        feedback: list[str] | None = None,
    ) -> AgentPlan:
        return AgentPlan(
            summary="先查询订单，再用订单结果中的客户编码查询信用风险。",
            steps=[
                AgentPlanStep(
                    step_key="query_order",
                    step_type=PlanStepType.QUERY,
                    title="查询订单",
                    description="取得订单和客户编码。",
                    tool_name="get_order_fulfillment_risk",
                    tool_input={"order_no": "SO-20260916-001"},
                ),
                AgentPlanStep(
                    step_key="query_credit",
                    step_type=PlanStepType.QUERY,
                    title="查询信用风险",
                    description="使用订单结果中的客户编码查询信用暴露。",
                    depends_on=["query_order"],
                    tool_name="get_customer_credit_exposure",
                    tool_input={
                        "customer_code": "{{steps.query_order.customer_code}}"
                    },
                ),
            ],
        )

    def synthesize(self, mission, goal, plan, observations, validation):
        return FixtureModelProvider().synthesize(
            mission, goal, plan, observations, validation
        )

    def decide_next(
        self,
        mission,
        goal,
        plan,
        observations,
        remaining_calls,
        feedback=None,
    ):
        if not observations:
            return NextActionDecision(
                action=NextActionType.CALL_TOOL,
                rationale="先读取订单履约记录。",
                tool_name="get_order_fulfillment_risk",
                tool_input={"order_no": "SO-20260916-001"},
            )
        if len(observations) == 1:
            customer_codes = {
                str(line["customer_code"])
                for line in observations[0].output["lines"]
            }
            assert len(customer_codes) == 1
            return NextActionDecision(
                action=NextActionType.CALL_TOOL,
                rationale="订单记录给出了唯一客户，继续核验其信用暴露。",
                tool_name="get_customer_credit_exposure",
                tool_input={"customer_code": customer_codes.pop()},
            )
        return NextActionDecision(
            action=NextActionType.FINISH,
            rationale="订单和客户信用证据均已取得。",
        )


class DependentStepToolRegistry:
    def __init__(self) -> None:
        self.credit_input: dict[str, Any] | None = None

    def supports(self, tool_name: str) -> bool:
        return tool_name in {
            "get_order_fulfillment_risk",
            "get_customer_credit_exposure",
        }

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        if tool_name == "get_order_fulfillment_risk":
            return {
                "invocation_no": "INV-ORDER",
                "lines": [
                    {"customer_code": "CUS-XINGANG", "shortage_qty": "140"},
                    {"customer_code": "CUS-XINGANG", "shortage_qty": "0"},
                ],
                "evidence": [{"evidence_no": "E1"}, {"evidence_no": "E2"}],
            }
        self.credit_input = tool_input
        return {
            "invocation_no": "INV-CREDIT",
            "records": [{"customer_code": tool_input["customer_code"]}],
            "evidence": [{"evidence_no": "E3"}],
        }


class InvalidCitationProvider(DependentStepProvider):
    def synthesize(self, mission, goal, plan, observations, validation):
        return GroundedAnswer(
            summary="包含无法追溯的结论。",
            findings=[
                GroundedFinding(
                    domain="ORDER",
                    severity="HIGH",
                    statement="这条结论没有真实证据。",
                    evidence_numbers=["EVD-MADE-UP"],
                    recommended_action="不应执行。",
                )
            ],
            data_gaps=[],
            next_questions=[],
        )


class RepeatingToolProvider(DependentStepProvider):
    def decide_next(
        self,
        mission,
        goal,
        plan,
        observations,
        remaining_calls,
        feedback=None,
    ):
        return NextActionDecision(
            action=NextActionType.CALL_TOOL,
            rationale="重复读取同一订单。",
            tool_name="get_order_fulfillment_risk",
            tool_input={"order_no": "SO-20260916-001"},
        )


class CountingProvider(DependentStepProvider):
    def __init__(self) -> None:
        self.decide_calls = 0

    def decide_next(
        self,
        mission,
        goal,
        plan,
        observations,
        remaining_calls,
        feedback=None,
    ):
        self.decide_calls += 1
        return super().decide_next(
            mission,
            goal,
            plan,
            observations,
            remaining_calls,
            feedback,
        )


class BrokenSynthesisProvider(DependentStepProvider):
    """模拟真实模型输出无法通过结构化校验的情况。

    真实案例：deepseek-flash 在 GroundedFinding.severity 上输出字符串 "None"，
    pydantic 的枚举正则校验失败，整次调查连同已完成的工具调用一起失败。
    该 Provider 只用于验证降级分支，实际异常由测试用真实校验产生。
    """

    def synthesize(self, mission, goal, plan, observations, validation):
        raise AssertionError("该 Provider 的 synthesize 由测试覆盖，不应直接调用")


def make_mission(mission_id: int, mission_no: str) -> MissionRead:
    return MissionRead(
        mission_id=mission_id,
        mission_no=mission_no,
        source_type="USER",
        source_text="调查销售订单 SO-20260916-001 的履约和客户信用风险。",
        title="订单与信用风险",
        objective={"goal": "识别履约和信用风险"},
        constraints=[],
        success_criteria=[
            {
                "key": "evidenced",
                "description": "风险有证据",
                "metric": "evidence_coverage",
                "operator": "EQ",
                "target": 1,
            }
        ],
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )


def test_fixture_provider_can_plan_proactive_operating_scan() -> None:
    mission = make_mission(2, "MSN-MONITOR")
    mission = mission.model_copy(
        update={
            "source_type": "MONITOR",
            "source_text": "对公司最近1天经营数据进行主动体检。",
            "objective": {
                "goal": "主动发现跨领域经营异常",
                "required_tool": "scan_operating_anomalies",
                "as_of_date": None,
                "lookback_days": 1,
            },
        }
    )
    provider = FixtureModelProvider()

    goal = provider.understand(mission)
    plan = provider.create_plan(mission, goal)
    decision = provider.decide_next(mission, goal, plan, [], 6)

    assert goal.ambiguities == []
    assert plan.steps[0].tool_name == "scan_operating_anomalies"
    assert decision.tool_name == "scan_operating_anomalies"
    assert decision.tool_input == {"as_of_date": None, "lookback_days": 1}


def test_investigation_graph_reaches_evidence_ready() -> None:
    mission = MissionRead(
        mission_id=1,
        mission_no="MSN-TEST",
        source_type="USER",
        source_text="调查销售订单 SO-20260916-001 的履约风险并提供证据。",
        title="订单履约风险",
        objective={"goal": "识别订单缺口"},
        constraints=[],
        success_criteria=[
            {
                "key": "shortage",
                "description": "缺口有证据",
                "metric": "shortage_qty",
                "operator": "GTE",
                "target": 0,
            }
        ],
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )
    repository = FakeRepository()
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=repository,  # type: ignore[arg-type]
    )

    state = graph.run(mission)

    assert state["run_status"] == "EVIDENCE_READY"
    assert state["validation"].evidence_coverage == 1
    assert len(state["answer"].findings) == 1
    assert state["plan_version"] == 1
    assert repository.completed == [(101, True)]
    assert state["tool_call_count"] == 1
    # 动态决策与初始计划的工具和输入完全一致，直接执行计划步骤，
    # 不再创建一个重复的 runtime_* 步骤。
    assert len(repository.runtime_steps) == 0


def test_investigation_graph_replans_then_blocks_without_evidence() -> None:
    mission = MissionRead(
        mission_id=2,
        mission_no="MSN-EMPTY",
        source_type="USER",
        source_text="调查销售订单 SO-20260916-999 的履约风险并提供证据。",
        title="不存在订单的风险调查",
        objective={"goal": "识别订单缺口"},
        constraints=[],
        success_criteria=[
            {
                "key": "shortage",
                "description": "缺口有证据",
                "metric": "shortage_qty",
                "operator": "GTE",
                "target": 0,
            }
        ],
        priority="MEDIUM",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )
    repository = FakeRepository()
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=EmptyToolRegistry(),
        repository=repository,  # type: ignore[arg-type]
        max_replans=1,
    )

    state = graph.run(mission)

    assert state["run_status"] == "BLOCKED"
    assert state["replan_count"] == 1
    assert state["plan_version"] == 2
    assert state["validation"].evidence_coverage == 0
    assert state["answer"].findings == []
    assert state["answer"].data_gaps
    assert repository.completed == [(102, False)]


def test_investigation_graph_resolves_unique_value_from_dependent_step() -> None:
    mission = MissionRead(
        mission_id=3,
        mission_no="MSN-DEPENDENT",
        source_type="USER",
        source_text="调查销售订单 SO-20260916-001 的履约和客户信用风险。",
        title="订单与信用风险",
        objective={"goal": "识别履约和信用风险"},
        constraints=[],
        success_criteria=[
            {
                "key": "evidenced",
                "description": "风险有证据",
                "metric": "evidence_coverage",
                "operator": "EQ",
                "target": 1,
            }
        ],
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )
    repository = FakeRepository()
    tools = DependentStepToolRegistry()
    graph = InvestigationGraph(
        provider=DependentStepProvider(),  # type: ignore[arg-type]
        tools=tools,
        repository=repository,  # type: ignore[arg-type]
    )

    state = graph.run(mission)

    assert state["run_status"] == "EVIDENCE_READY"
    assert tools.credit_input == {"customer_code": "CUS-XINGANG"}
    assert len(state["observations"]) == 2
    assert len(state["answer"].findings) == 3
    assert state["tool_call_count"] == 2
    # 首次订单查询复用初始计划；由该结果发现的客户信用查询属于计划外步骤。
    assert [step.tool_input for _, step in repository.runtime_steps] == [
        {"customer_code": "CUS-XINGANG"},
    ]


def test_investigation_graph_rejects_invented_evidence_citation() -> None:
    mission = MissionRead(
        mission_id=4,
        mission_no="MSN-GROUNDING",
        source_type="USER",
        source_text="调查销售订单 SO-20260916-001 并且只能使用数据库证据。",
        title="证据约束测试",
        objective={"goal": "验证证据约束"},
        constraints=[],
        success_criteria=[
            {
                "key": "grounded",
                "description": "结论均有证据",
                "metric": "evidence_coverage",
                "operator": "EQ",
                "target": 1,
            }
        ],
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )
    graph = InvestigationGraph(
        provider=InvalidCitationProvider(),  # type: ignore[arg-type]
        tools=DependentStepToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )

    with pytest.raises(ValueError, match="unknown evidence"):
        graph.run(mission)


def test_dynamic_loop_breaks_duplicate_tool_call_and_delivers_evidence() -> None:
    repository = FakeRepository()
    graph = InvestigationGraph(
        provider=RepeatingToolProvider(),  # type: ignore[arg-type]
        tools=DependentStepToolRegistry(),
        repository=repository,  # type: ignore[arg-type]
    )

    state = graph.run(make_mission(5, "MSN-DUPLICATE"))

    assert len(repository.runtime_steps) == 0
    assert state["run_status"] == "EVIDENCE_READY"
    assert state["tool_call_count"] == 1
    assert state["answer"].findings


def test_dynamic_loop_enforces_tool_call_budget() -> None:
    provider = CountingProvider()
    repository = FakeRepository()
    graph = InvestigationGraph(
        provider=provider,  # type: ignore[arg-type]
        tools=DependentStepToolRegistry(),
        repository=repository,  # type: ignore[arg-type]
        max_tool_calls=1,
    )

    state = graph.run(make_mission(6, "MSN-BUDGET"))

    assert state["run_status"] == "EVIDENCE_READY"
    assert state["tool_call_count"] == 1
    assert provider.decide_calls == 1
    assert len(repository.runtime_steps) == 0


def test_empty_tool_result_is_a_data_gap_not_an_unsupported_claim() -> None:
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    state = {
        "observations": [
            ToolObservation(
                step_key="runtime_1_empty",
                tool_name="get_purchase_arrival_risk",
                invocation_no="INV-EMPTY",
                output={"records": [], "evidence": []},
            ),
            ToolObservation(
                step_key="runtime_2_order",
                tool_name="get_order_fulfillment_risk",
                invocation_no="INV-ORDER",
                output={
                    "lines": [{"shortage_qty": "140"}],
                    "evidence": [{"evidence_no": "E1"}],
                },
            ),
        ]
    }

    result = graph._validate_evidence(state)  # type: ignore[arg-type]

    assert result["validation"].passed is True
    assert result["validation"].evidence_coverage == 1
    assert result["validation"].missing_items == [
        "get_purchase_arrival_risk 未返回可验证的业务记录"
    ]


def test_tool_execution_retries_once_after_transient_failure() -> None:
    tools = FlakyToolRegistry()
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=tools,
        repository=FakeRepository(),  # type: ignore[arg-type]
        max_tool_retries=1,
    )

    state = graph.run(make_mission(7, "MSN-RETRY"))

    assert state["run_status"] == "EVIDENCE_READY"
    assert tools.attempts == 2
    assert state["tool_call_count"] == 1


def test_finding_severity_tolerates_model_placeholders() -> None:
    """模型把枚举字段写成 "None"/"Moderate" 时应归一化，而不是让整次调查失败。"""
    cases = {
        "None": "INFO",
        "none": "INFO",
        "N/A": "INFO",
        "": "INFO",
        "Moderate": "MEDIUM",
        "high": "HIGH",
        "CRITICAL": "CRITICAL",
    }
    for raw, expected in cases.items():
        finding = GroundedFinding(
            domain="ORDER",
            severity=raw,
            statement="存在缺口。",
            evidence_numbers=["EVD-TEST"],
            recommended_action="复核。",
        )
        assert finding.severity == expected, raw

    missing_domain = GroundedFinding(
        domain="None",
        severity="None",
        statement="存在缺口。",
        evidence_numbers=["EVD-TEST"],
        recommended_action="复核。",
    )
    assert missing_domain.domain == "OPERATIONS"


class UnparseableModelOutput(BaseModel):
    """仅用于在测试中产生真实的 pydantic 校验异常。"""

    score: int


def make_validation_error() -> ValidationError:
    try:
        UnparseableModelOutput.model_validate({"score": "not-a-number"})
    except ValidationError as exc:
        return exc
    raise AssertionError("构造校验异常失败")


def test_unparseable_model_draft_degrades_to_deterministic_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """模型草稿无法解析时，保留已完成的证据并退化为纯确定性交付物。"""
    graph = InvestigationGraph(
        provider=BrokenSynthesisProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    mission = make_mission(8, "MSN-DEGRADE")
    observations = [
        ToolObservation(
            step_key="query_order_risk",
            tool_name="get_order_fulfillment_risk",
            invocation_no="INV-TEST",
            output={
                "lines": [{"item_code": "FG-CROISSANT-60", "shortage_qty": "140"}],
                "evidence": [{"evidence_no": "EVD-TEST"}],
            },
        )
    ]

    def fake_synthesize(*_args: Any, **_kwargs: Any) -> GroundedAnswer:
        raise make_validation_error()

    monkeypatch.setattr(graph.provider, "synthesize", fake_synthesize)

    state = graph._synthesize(  # noqa: SLF001 - 直接验证降级分支
        {
            "mission": mission,
            "goal_spec": graph.provider.understand(mission),
            "plan": graph.provider.create_plan(
                mission, graph.provider.understand(mission)
            ),
            "observations": observations,
            "validation": EvidenceValidation(
                passed=True,
                evidence_coverage=1.0,
                supported_claims=1,
                total_claims=1,
                missing_items=[],
                conflicts=[],
            ),
        }
    )

    answer = state["answer"]
    assert len(answer.findings) == 1
    assert answer.findings[0].evidence_numbers == ["EVD-TEST"]
    # 缺少模型建议时使用兜底建议，而不是伪造模型输出。
    # 兜底文案本身也要求可执行：早期版本是"请业务负责人基于该数据记录确认是否需要
    # 进一步调查或处置"，不含任何可执行信息，是结论读起来像数据库记录的主因之一。
    fallback = answer.findings[0].recommended_action
    assert fallback.strip()
    assert "请业务负责人" not in fallback
    assert any(word in fallback for word in ("责任人", "时限", "完成标准"))
    assert answer.data_gaps == []
    assert answer.next_questions == []


def test_truncated_model_draft_degrades_to_deterministic_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """模型 JSON 被输出上限截断时，已有数据库证据仍必须正常交付。"""
    graph = InvestigationGraph(
        provider=BrokenSynthesisProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    mission = make_mission(10, "MSN-TRUNCATED")
    observation = ToolObservation(
        step_key="query_order_risk",
        tool_name="get_order_fulfillment_risk",
        invocation_no="INV-TRUNCATED",
        output={
            "lines": [{"item_code": "FG-CROISSANT-60", "shortage_qty": "140"}],
            "evidence": [{"evidence_no": "EVD-TRUNCATED"}],
        },
    )

    def fake_synthesize(*_args: Any, **_kwargs: Any) -> GroundedAnswer:
        raise json.JSONDecodeError("Unterminated string", '{"summary":"cut', 11)

    monkeypatch.setattr(graph.provider, "synthesize", fake_synthesize)
    goal = graph.provider.understand(mission)
    state = graph._synthesize(  # noqa: SLF001 - 直接验证降级分支
        {
            "mission": mission,
            "goal_spec": goal,
            "plan": graph.provider.create_plan(mission, goal),
            "observations": [observation],
            "validation": EvidenceValidation(
                passed=True,
                evidence_coverage=1.0,
                supported_claims=1,
                total_claims=1,
                missing_items=[],
                conflicts=[],
            ),
        }
    )

    assert len(state["answer"].findings) == 1
    assert state["answer"].findings[0].evidence_numbers == ["EVD-TRUNCATED"]


def test_provider_validation_error_is_the_only_trigger_for_degradation() -> None:
    """引用未知证据仍然必须失败：降级只针对模型输出无法解析的情况。"""
    graph = InvestigationGraph(
        provider=InvalidCitationProvider(),
        tools=DependentStepToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )

    with pytest.raises(ValueError, match="unknown evidence"):
        graph.run(make_mission(9, "MSN-BAD-CITATION"))


def test_grounded_answer_truncates_overlong_model_output() -> None:
    """模型多给几条建议时截断，而不是让已经完成的调查失败。"""
    findings = [
        {
            "domain": "ORDER",
            "severity": "HIGH",
            "statement": f"第 {index} 条发现。",
            "evidence_numbers": ["EVD-TEST"],
            "recommended_action": "复核。",
        }
        for index in range(22)
    ]
    answer = GroundedAnswer.model_validate(
        {
            "summary": "模型返回了超过上限的建议条数。",
            "findings": findings,
            "data_gaps": [f"缺口 {index}" for index in range(25)],
            "next_questions": [f"问题 {index}" for index in range(14)],
        }
    )

    assert len(answer.findings) == 20
    assert len(answer.data_gaps) == 20
    assert len(answer.next_questions) == 10
    # 截断保留前若干条，顺序不变
    assert answer.findings[0].statement == "第 0 条发现。"


def test_deterministic_answer_derives_severity_from_record() -> None:
    """没有显式 severity 的记录按业务状态推断严重度。"""
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    observations = [
        ToolObservation(
            step_key="query_order_risk",
            tool_name="get_order_fulfillment_risk",
            invocation_no="INV-TEST",
            output={
                "lines": [
                    {
                        "item_code": "FG-CROISSANT-60",
                        "shortage_qty": "140",
                        "fulfillment_status": "SHORTAGE",
                    }
                ],
                "evidence": [{"evidence_no": "EVD-TEST"}],
            },
        )
    ]

    answer = graph._build_deterministic_answer(observations, None)

    assert answer.findings[0].severity == "HIGH"
    assert answer.findings[0].domain == "ORDER"


def test_targeted_answer_keeps_only_model_selected_evidence() -> None:
    """查证/诊断问题不应把全公司扫描中的无关异常塞进回答。"""
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    observations = [
        ToolObservation(
            step_key="scan_ops",
            tool_name="scan_operating_anomalies",
            invocation_no="INV-SCAN",
            output={
                "records": [
                    {
                        "title": "星港咖啡存在信用风险",
                        "description": "逾期应收 230000 元",
                        "domain": "FINANCE",
                        "severity": "HIGH",
                        "anomaly_key": "FINANCE:CUS-001",
                    },
                    {
                        "title": "其他客户库存不足",
                        "description": "缺口 80 箱",
                        "domain": "INVENTORY",
                        "severity": "HIGH",
                        "anomaly_key": "INVENTORY:OTHER",
                    },
                ],
                "evidence": [
                    {"evidence_no": "EVD-RELEVANT"},
                    {"evidence_no": "EVD-UNRELATED"},
                ],
            },
        )
    ]
    draft = GroundedAnswer(
        summary="信用风险：高，逾期应收 230000 元。",
        findings=[
            GroundedFinding(
                domain="FINANCE",
                severity="HIGH",
                statement="星港咖啡存在信用风险。",
                evidence_numbers=["EVD-RELEVANT"],
                recommended_action="核对回款时间。",
            )
        ],
    )

    answer = graph._build_deterministic_answer(
        observations,
        draft,
        QuestionType.DIAGNOSIS,
    )

    assert [finding.evidence_numbers for finding in answer.findings] == [
        ["EVD-RELEVANT"]
    ]


def test_resolution_evidence_is_not_promoted_to_business_risk() -> None:
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )

    role, severity = graph._finding_metadata(  # noqa: SLF001
        "find_customer_orders", {"order_no": "SO-1"}
    )

    assert role == FindingRole.RESOLUTION
    assert severity == "INFO"


def test_capacity_shortage_uses_deterministic_severity() -> None:
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )

    role, severity = graph._finding_metadata(  # noqa: SLF001
        "get_production_capacity_risk",
        {"capacity_shortage_qty": "80", "required_qty": "200"},
    )

    assert role == FindingRole.RISK
    assert severity == "HIGH"


def test_evidence_validation_exposes_stop_reason() -> None:
    graph = InvestigationGraph(
        provider=FixtureModelProvider(),
        tools=FakeToolRegistry(),
        repository=FakeRepository(),  # type: ignore[arg-type]
    )
    observation = ToolObservation(
        step_key="query_order_risk",
        tool_name="get_order_fulfillment_risk",
        invocation_no="INV-STOP",
        output={
            "lines": [{"order_no": "SO-1", "shortage_qty": "0"}],
            "evidence": [{"evidence_no": "EVD-STOP"}],
        },
    )

    output = graph._validate_evidence(  # noqa: SLF001
        {
            "observations": [observation],
            "stop_reason": "PLANNED_EVIDENCE_COMPLETE",
        }
    )

    assert output["validation"].passed
    assert output["validation"].stop_reason == "PLANNED_EVIDENCE_COMPLETE"
