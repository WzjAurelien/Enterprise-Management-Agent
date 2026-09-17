"""任务终态判定规则测试。

规则（AgentService._terminal_status）：只有**推荐方案确实需要人工审批**时才是
ACTION_PENDING，否则是 COMPLETED。

真实问题：只读巡检（定时巡查触发的经营体检）没有任何需要批准的业务动作，
却也被标成"待审批"，导致看板"等你批准"被灌水，客户点进去发现没有可批的东西。
审批信号必须来自风险门控，而不是"调查成功了"。
"""

from __future__ import annotations

from decimal import Decimal

from maixu_agent.agent.risk import DeterministicRiskEvaluator
from maixu_agent.agent.service import AgentService
from maixu_agent.domain.decisioning import (
    CandidateSolution,
    ProposedAction,
    ProposedActionType,
    SolutionPortfolio,
)

EVIDENCE_READY = {"run_status": "EVIDENCE_READY"}
PARTIAL_STATE = {"run_status": "BLOCKED"}


def make_portfolio(*action_types: ProposedActionType) -> SolutionPortfolio:
    """第一个动作类型给推荐方案；候选不足两个时补一个只读候选以满足契约。"""

    def candidate(key: str, action_type: ProposedActionType) -> CandidateSolution:
        return CandidateSolution(
            solution_key=key,
            title="候选方案",
            summary="基于证据形成的只读处置草案。",
            actions=[
                ProposedAction(
                    action_type=action_type,
                    title="拟议动作",
                    description="仅形成草案，不执行任何业务写操作。",
                    expected_effect="供业务负责人审查。",
                    evidence_numbers=["EVD-1"],
                )
            ],
            advantages=["有证据"],
            tradeoffs=["需要人工确认"],
        )

    types = list(action_types)
    if len(types) < 2:
        types.append(ProposedActionType.REVIEW_ONLY)
    candidates = [candidate(f"cand_{index}", item) for index, item in enumerate(types)]
    return SolutionPortfolio(
        candidates=candidates,
        recommended_solution_key=candidates[0].solution_key,
        recommendation_reason="先做只读复核。",
    )


def assess(portfolio: SolutionPortfolio):
    evaluator = DeterministicRiskEvaluator()
    return [evaluator.evaluate(item, Decimal("1")) for item in portfolio.candidates]


def terminal_status(portfolio: SolutionPortfolio | None, state=EVIDENCE_READY) -> str:
    service = AgentService.__new__(AgentService)  # 只测纯函数，不构造依赖
    return AgentService._terminal_status(
        service,
        state,
        portfolio,
        assess(portfolio) if portfolio else [],
    )


def test_read_only_recommendation_completes_instead_of_pending() -> None:
    """只读复核（DRAFT_ONLY）不进审批队列，直接算已完成。"""
    portfolio = make_portfolio(ProposedActionType.REVIEW_ONLY, ProposedActionType.CONTACT_CUSTOMER)
    risks = assess(portfolio)
    assert risks[0].decision.value == "DRAFT_ONLY", "前置条件：只读方案应为 DRAFT_ONLY"

    assert terminal_status(portfolio) == "COMPLETED"


def test_approval_recommendation_stays_pending() -> None:
    """推荐方案涉及跨仓调拨（L2 需审批）时，任务停在 ACTION_PENDING。"""
    portfolio = make_portfolio(
        ProposedActionType.WAREHOUSE_TRANSFER_DRAFT,
        ProposedActionType.REVIEW_ONLY,
    )
    risks = assess(portfolio)
    assert risks[0].decision.value == "REQUIRE_APPROVAL", "前置条件：调拨应为需审批"

    assert terminal_status(portfolio) == "ACTION_PENDING"


def test_dual_approval_recommendation_stays_pending() -> None:
    """库存冻结这类 L3 动作同样停在 ACTION_PENDING。"""
    portfolio = make_portfolio(ProposedActionType.INVENTORY_HOLD_DRAFT)
    assert terminal_status(portfolio) == "ACTION_PENDING"


def test_only_the_recommended_solution_decides_the_status() -> None:
    """备选方案需要审批、推荐方案不需要时，不应把任务挂进审批队列。"""
    portfolio = make_portfolio(ProposedActionType.REVIEW_ONLY, ProposedActionType.INVENTORY_HOLD_DRAFT)
    assert portfolio.recommended_solution_key == "cand_0"
    assert terminal_status(portfolio) == "COMPLETED"


def test_missing_portfolio_and_incomplete_runs() -> None:
    """方案生成降级时按已完成交付；未取得证据的任务是 PARTIAL。"""
    assert terminal_status(None) == "COMPLETED"
    portfolio = make_portfolio(ProposedActionType.WAREHOUSE_TRANSFER_DRAFT)
    assert terminal_status(portfolio, PARTIAL_STATE) == "PARTIAL"
