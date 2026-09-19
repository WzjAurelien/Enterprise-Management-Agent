"""模型输出契约的容错测试。

契约规则：由大模型产出的对象用 `extra="ignore"` + 归一化校验，
只忽略多余字段、修正近似写法；`extra="forbid"` 只用于我们自己构造或对外接收的对象。

真实事故（11 次线上运行里 2 次因此整单失败，丢掉全部工具证据）：
- SolutionPortfolio 收到模型多写的一个字段 `recommendation_reason_note`；
- ProposedAction.action_type 写成 "INVENTORY_HOLD" / 小写等非法枚举值。
"""

from decimal import Decimal

import pytest
from pydantic import ValidationError

from maixu_agent.domain.agent import (
    GoalSpec,
    NextActionDecision,
    QuestionType,
    SolutionRequirement,
    ToolCall,
)
from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ProposedAction,
    ProposedActionType,
    SolutionPortfolio,
)
from maixu_agent.domain.missions import MissionCreate

GOAL_SPEC_MINIMAL = {
    "objective": "识别订单履约风险",
    "constraints": [],
    "success_criteria": [
        {
            "key": "coverage",
            "description": "有证据",
            "metric": "evidence_coverage",
            "operator": "EQ",
            "target": 1,
        }
    ],
}


def make_action(**overrides) -> dict:
    payload = {
        "action_type": "REVIEW_ONLY",
        "title": "复核证据",
        "description": "由业务负责人复核本次数据库证据。",
        "expected_effect": "降低误判风险。",
        "evidence_numbers": ["EVD-1"],
    }
    payload.update(overrides)
    return payload


def make_candidate(key: str = "candidate_a", **overrides) -> dict:
    payload = {
        "solution_key": key,
        "title": "候选方案",
        "summary": "基于证据形成的只读处置草案。",
        "actions": [make_action()],
        "advantages": ["风险低"],
        "tradeoffs": ["不立即改善指标"],
    }
    payload.update(overrides)
    return payload


def test_model_output_ignores_extra_fields() -> None:
    """多余的字段只被忽略，不能让整次调查失败。"""
    finding = GoalSpec.model_validate(
        {**GOAL_SPEC_MINIMAL, "reasoning_note": "模型补充的说明"}
    )
    assert finding.objective == "识别订单履约风险"

    action = ProposedAction.model_validate(
        {**make_action(), "confidence_note": "high"}
    )
    assert action.action_type is ProposedActionType.REVIEW_ONLY

    candidate = CandidateSolution.model_validate(
        {**make_candidate(), "extra": 1}
    )
    assert candidate.solution_key == "candidate_a"


def test_solution_requirement_is_independent_from_question_type() -> None:
    """混合问题可以以诊断为主，同时明确要求形成处理方案。"""
    goal = GoalSpec.model_validate(
        {
            **GOAL_SPEC_MINIMAL,
            "question_type": "DIAGNOSIS",
            "solution_requirement": "REQUIRED",
            "solution_reason": "用户在询问风险程度后明确要求给出处置方案。",
        }
    )

    assert goal.question_type is QuestionType.DIAGNOSIS
    assert goal.solution_requirement is SolutionRequirement.REQUIRED
    assert goal.needs_solution is True


def test_legacy_lookup_infers_that_no_solution_is_needed() -> None:
    """历史结果只有四分类时仍能得到正确方案状态。"""
    goal = GoalSpec.model_validate(
        {**GOAL_SPEC_MINIMAL, "question_type": "LOOKUP"}
    )

    assert goal.solution_requirement is SolutionRequirement.NOT_NEEDED
    assert goal.needs_solution is False


def test_optional_solution_requirement_gets_a_matching_default_reason() -> None:
    goal = GoalSpec.model_validate(
        {
            **GOAL_SPEC_MINIMAL,
            "question_type": "MONITORING",
            "solution_requirement": "OPTIONAL",
        }
    )

    assert goal.solution_requirement is SolutionRequirement.OPTIONAL
    assert "未要求形成多套候选方案" in goal.solution_reason


def test_portfolio_accepts_the_field_that_broke_production() -> None:
    """线上真实失败：模型多写了 recommendation_reason_note。"""
    portfolio = SolutionPortfolio.model_validate(
        {
            "candidates": [make_candidate("cand_a"), make_candidate("cand_b")],
            "recommended_solution_key": "cand_a",
            "recommendation_reason": "先做只读复核。",
            "recommendation_reason_note": "no_risk_level_assigned_no_execution_claimed",
        }
    )

    assert portfolio.recommended_solution_key == "cand_a"
    assert len(portfolio.candidates) == 2


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("INVENTORY_HOLD_DRAFT", ProposedActionType.INVENTORY_HOLD_DRAFT),
        ("inventory_hold_draft", ProposedActionType.INVENTORY_HOLD_DRAFT),
        ("INVENTORY_HOLD", ProposedActionType.INVENTORY_HOLD_DRAFT),
        ("inventory-hold", ProposedActionType.INVENTORY_HOLD_DRAFT),
        ("WAREHOUSE_TRANSFER", ProposedActionType.WAREHOUSE_TRANSFER_DRAFT),
        ("INVENTORY_TRANSFER", ProposedActionType.WAREHOUSE_TRANSFER_DRAFT),
        ("production_plan", ProposedActionType.PRODUCTION_PLAN_DRAFT),
        ("REVIEW", ProposedActionType.REVIEW_ONLY),
        ("REVIEW_AND_COORDINATE", ProposedActionType.REVIEW_ONLY),
        ("!!!", ProposedActionType.REVIEW_ONLY),
        ("", ProposedActionType.REVIEW_ONLY),
    ],
)
def test_action_type_coercion(raw: str, expected: ProposedActionType) -> None:
    action = ProposedAction.model_validate(make_action(action_type=raw))
    assert action.action_type is expected


def test_action_type_accepts_enum_members_unchanged() -> None:
    """我们自己的代码（含降级路径）会传枚举成员，不能被误判成无法识别。"""
    action = ProposedAction.model_validate(
        make_action(action_type=ProposedActionType.INVENTORY_HOLD_DRAFT)
    )
    assert action.action_type is ProposedActionType.INVENTORY_HOLD_DRAFT


def test_solution_key_is_normalized() -> None:
    candidate = CandidateSolution.model_validate(
        make_candidate("Credit Gate & Collection First!")
    )
    assert candidate.solution_key == "credit_gate_collection_first"

    numeric = CandidateSolution.model_validate(make_candidate("123"))
    assert numeric.solution_key == "plan_123"


def test_portfolio_truncates_and_repairs_instead_of_failing() -> None:
    """候选过多截断；重复键重命名；推荐键悬空时退化到第一个候选。"""
    portfolio = SolutionPortfolio.model_validate(
        {
            "candidates": [make_candidate(f"c{index}") for index in range(7)],
            "recommended_solution_key": "not_a_candidate",
            "recommendation_reason": "先做只读复核。",
        }
    )
    assert [c.solution_key for c in portfolio.candidates] == [f"c{i}" for i in range(3)]
    assert portfolio.recommended_solution_key == "c0"

    duplicated = SolutionPortfolio.model_validate(
        {
            "candidates": [make_candidate("same"), make_candidate("same")],
            "recommended_solution_key": "same",
            "recommendation_reason": "先做只读复核。",
        }
    )
    assert [c.solution_key for c in duplicated.candidates] == ["same", "same_2"]


def test_our_own_request_models_still_forbid_extra_fields() -> None:
    """对外接收的对象必须继续严格：多余字段仍然报错。"""
    with pytest.raises(ValidationError):
        MissionCreate(
            source_text="调查销售订单 SO-20260916-001 的履约风险。",
            title="订单风险",
            objective={"goal": "识别风险"},
            constraints=[],
            success_criteria=[
                {
                    "key": "coverage",
                    "description": "有证据",
                    "metric": "evidence_coverage",
                    "operator": "EQ",
                    "target": 1,
                }
            ],
            arbitrary_sql="SELECT * FROM sales_orders",
        )


def test_next_action_accepts_single_and_batched_tool_calls() -> None:
    """单调用与 tool_calls 两种写法都要能解析成同样的请求列表。"""
    single = NextActionDecision.model_validate(
        {
            "action": "CALL_TOOL",
            "rationale": "先查订单履约。",
            "tool_name": "get_order_fulfillment_risk",
            "tool_input": {"order_no": "SO-20260916-001"},
        }
    )
    assert [(c.tool_name, c.tool_input) for c in single.requested_calls] == [
        ("get_order_fulfillment_risk", {"order_no": "SO-20260916-001"})
    ]

    batched = NextActionDecision.model_validate(
        {
            "action": "CALL_TOOL",
            "rationale": "三个互相独立的查询一起做。",
            "tool_calls": [
                {"tool_name": "get_inventory_availability", "tool_input": {"item_code": "FG-CROISSANT-60"}},
                {"tool_name": "get_customer_credit_exposure", "tool_input": {"customer_code": "CUS-001"}},
            ],
        }
    )
    assert [c.tool_name for c in batched.requested_calls] == [
        "get_inventory_availability",
        "get_customer_credit_exposure",
    ]

    with pytest.raises(ValidationError):
        NextActionDecision.model_validate(
            {"action": "CALL_TOOL", "rationale": "没有给出调用。"}
        )


def test_next_action_deduplicates_identical_calls() -> None:
    decision = NextActionDecision.model_validate(
        {
            "action": "CALL_TOOL",
            "rationale": "重复请求同一查询。",
            "tool_calls": [
                {"tool_name": "get_sales_trend", "tool_input": {"window_days": 30}},
                {"tool_name": "get_sales_trend", "tool_input": {"window_days": 30}},
                {"tool_name": "get_sales_trend", "tool_input": {"window_days": 60}},
            ],
        }
    )
    assert len(decision.requested_calls) == 2


def test_next_action_finish_cannot_carry_tool_calls() -> None:
    with pytest.raises(ValidationError):
        NextActionDecision.model_validate(
            {
                "action": "FINISH",
                "rationale": "证据已足够。",
                "tool_calls": [{"tool_name": "get_sales_trend", "tool_input": {}}],
            }
        )


def test_tool_call_ignores_extra_fields() -> None:
    call = ToolCall.model_validate(
        {"tool_name": "get_sales_trend", "tool_input": {}, "why": "模型补充说明"}
    )
    assert call.tool_name == "get_sales_trend"


def test_risk_evaluator_still_sees_profiles_for_coerced_types() -> None:
    """归一化后必须能命中风险档位，否则会把高风险动作误判成 L0。"""
    from maixu_agent.agent.risk import ACTION_RISK_PROFILES

    action = ProposedAction.model_validate(make_action(action_type="INVENTORY_HOLD"))
    profile = ACTION_RISK_PROFILES[action.action_type]
    assert profile.financial > Decimal("0.5")
