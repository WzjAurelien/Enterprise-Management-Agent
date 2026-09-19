from decimal import Decimal

from maixu_agent.agent.risk import DeterministicRiskEvaluator
from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ProposedAction,
    ProposedActionType,
    ReviewDecision,
    RiskLevel,
)
from maixu_agent.monitoring import anomaly_fingerprint


def make_candidate(action_type: ProposedActionType) -> CandidateSolution:
    return CandidateSolution(
        solution_key="candidate_one",
        title="候选方案",
        summary="基于证据形成的只读处置草案。",
        actions=[
            ProposedAction(
                action_type=action_type,
                title="拟议动作",
                description="仅形成草案，不执行业务写操作。",
                expected_effect="供业务负责人审查。",
                evidence_numbers=["EVD-1"],
            )
        ],
        advantages=["有证据"],
        tradeoffs=["需要人工确认"],
    )


def test_low_risk_review_stays_draft_only() -> None:
    result = DeterministicRiskEvaluator().evaluate(
        make_candidate(ProposedActionType.REVIEW_ONLY), Decimal("1")
    )

    assert result.risk_level == RiskLevel.L0
    assert result.decision == ReviewDecision.DRAFT_ONLY


def test_inventory_hold_requires_dual_approval() -> None:
    result = DeterministicRiskEvaluator().evaluate(
        make_candidate(ProposedActionType.INVENTORY_HOLD_DRAFT), Decimal("1")
    )

    assert result.risk_level == RiskLevel.L3
    assert result.decision == ReviewDecision.REQUIRE_DUAL_APPROVAL


def test_quality_reinspection_requires_single_approval() -> None:
    result = DeterministicRiskEvaluator().evaluate(
        make_candidate(ProposedActionType.QUALITY_REINSPECTION_DRAFT), Decimal("1")
    )

    assert result.risk_level == RiskLevel.L2
    assert result.decision == ReviewDecision.REQUIRE_APPROVAL


def test_anomaly_fingerprint_is_stable_across_record_order() -> None:
    first = [
        {"anomaly_key": "ORDER:2", "severity": "HIGH"},
        {"anomaly_key": "ORDER:1", "severity": "MEDIUM"},
    ]
    second = list(reversed(first))

    assert anomaly_fingerprint(first) == anomaly_fingerprint(second)


def test_anomaly_fingerprint_changes_with_business_fact() -> None:
    before = [{"anomaly_key": "ORDER:1", "metric_value": "10"}]
    after = [{"anomaly_key": "ORDER:1", "metric_value": "11"}]

    assert anomaly_fingerprint(before) != anomaly_fingerprint(after)
