from dataclasses import dataclass
from decimal import Decimal

from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ProposedActionType,
    ReviewDecision,
    RiskLevel,
    SolutionRiskAssessment,
)


@dataclass(frozen=True)
class ActionRiskProfile:
    financial: Decimal
    irreversibility: Decimal
    permission: Decimal
    rule: str


ACTION_RISK_PROFILES = {
    ProposedActionType.REVIEW_ONLY: ActionRiskProfile(
        Decimal("0.05"), Decimal("0.00"), Decimal("0.05"), "只读复核"
    ),
    ProposedActionType.CONTACT_CUSTOMER: ActionRiskProfile(
        Decimal("0.10"), Decimal("0.05"), Decimal("0.10"), "客户沟通建议"
    ),
    ProposedActionType.REQUEST_PAYMENT: ActionRiskProfile(
        Decimal("0.25"), Decimal("0.10"), Decimal("0.20"), "催收建议"
    ),
    ProposedActionType.PRIORITIZE_EXPIRING_STOCK: ActionRiskProfile(
        Decimal("0.25"), Decimal("0.20"), Decimal("0.25"), "临期库存优先建议"
    ),
    ProposedActionType.CUSTOMER_NOTIFICATION_DRAFT: ActionRiskProfile(
        Decimal("0.15"), Decimal("0.10"), Decimal("0.20"), "客户通知草稿"
    ),
    ProposedActionType.QUALITY_REINSPECTION_DRAFT: ActionRiskProfile(
        Decimal("0.45"), Decimal("0.45"), Decimal("0.65"), "质量复检草案"
    ),
    ProposedActionType.PRODUCTION_PLAN_DRAFT: ActionRiskProfile(
        Decimal("0.45"), Decimal("0.30"), Decimal("0.40"), "生产计划草案"
    ),
    ProposedActionType.PARTIAL_FULFILLMENT_DRAFT: ActionRiskProfile(
        Decimal("0.55"), Decimal("0.45"), Decimal("0.55"), "部分交付草案"
    ),
    ProposedActionType.WAREHOUSE_TRANSFER_DRAFT: ActionRiskProfile(
        Decimal("0.55"), Decimal("0.55"), Decimal("0.65"), "跨仓调拨草案"
    ),
    ProposedActionType.INVENTORY_HOLD_DRAFT: ActionRiskProfile(
        Decimal("0.85"), Decimal("0.80"), Decimal("0.95"), "库存冻结草案"
    ),
}


class DeterministicRiskEvaluator:
    def evaluate(
        self, candidate: CandidateSolution, data_confidence: Decimal
    ) -> SolutionRiskAssessment:
        profiles = [ACTION_RISK_PROFILES[action.action_type] for action in candidate.actions]
        financial = max(profile.financial for profile in profiles)
        irreversibility = max(profile.irreversibility for profile in profiles)
        permission = max(profile.permission for profile in profiles)
        risk_score = (
            financial * Decimal("0.35")
            + irreversibility * Decimal("0.30")
            + permission * Decimal("0.25")
            + (Decimal("1") - data_confidence) * Decimal("0.10")
        ).quantize(Decimal("0.00001"))
        if risk_score < Decimal("0.20"):
            level = RiskLevel.L0
            decision = ReviewDecision.DRAFT_ONLY
        elif risk_score < Decimal("0.45"):
            level = RiskLevel.L1
            decision = ReviewDecision.DRAFT_ONLY
        elif risk_score < Decimal("0.70"):
            level = RiskLevel.L2
            decision = ReviewDecision.REQUIRE_APPROVAL
        else:
            level = RiskLevel.L3
            decision = ReviewDecision.REQUIRE_DUAL_APPROVAL
        rules = sorted({profile.rule for profile in profiles})
        return SolutionRiskAssessment(
            solution_key=candidate.solution_key,
            risk_level=level,
            risk_score=risk_score,
            financial_impact_score=financial,
            irreversibility_score=irreversibility,
            permission_sensitivity_score=permission,
            data_confidence=data_confidence,
            decision=decision,
            matched_rules=rules,
            decision_reason=(
                f"按财务影响、不可逆性、权限敏感度和数据置信度确定为{level.value}；"
                "真实企业连接只形成草案；演示沙盒也必须完成对应审批后才能执行。"
            ),
        )
