"""并行工具调用与终态降级的测试。

两项改动都针对实测到的真实问题：
1. 6 次串行 `decide_next`（每次 20~30 秒模型往返）让一次只读调查耗时约 115 秒，
   而其中多数查询彼此独立，本可以一步并发完成；
2. 最后一步 `propose_solutions` 一旦失败（模型多写字段/JSON 含裸换行），
   会把前面全部工具调用与证据一起作废——11 次线上运行里 2 次因此整单失败。
"""

from __future__ import annotations

import threading
import time
from datetime import datetime
from typing import Any

import pytest

from maixu_agent.agent.graph import InvestigationGraph
from maixu_agent.agent.providers import FixtureModelProvider
from maixu_agent.agent.service import AgentService
from maixu_agent.domain.agent import (
    AgentPlan,
    AgentPlanStep,
    GoalSpec,
    NextActionDecision,
    NextActionType,
    PlanStepType,
    QuestionType,
    SolutionRequirement,
)
from maixu_agent.domain.missions import MissionRead


class RecordingRepository:
    def __init__(self) -> None:
        self.version = 0
        self.runtime_steps: list[AgentPlanStep] = []
        self.completed: list[tuple[int, bool]] = []
        self.finished: list[dict[str, Any]] = []
        self.failed: list[str] = []
        self.decision_packages: list[tuple[Any, Any]] = []

    def save_plan(self, mission_id: int, plan: AgentPlan):
        self.version += 1
        return 100 + self.version, self.version, {plan.steps[0].step_key: 200}

    def complete_plan(self, plan_id: int, succeeded: bool) -> None:
        self.completed.append((plan_id, succeeded))

    def append_plan_step(self, plan_id: int, step: AgentPlanStep) -> int:
        self.runtime_steps.append(step)
        return 300 + len(self.runtime_steps)

    def start_run(self, **kwargs: Any) -> int:
        return 1

    def finish_run(self, **kwargs: Any) -> None:
        self.finished.append(kwargs)

    def fail_run(self, agent_run_id: int, error: Exception, usage: Any = None) -> None:
        self.failed.append(str(error))

    def save_decision_package(self, mission_id: int, portfolio: Any, assessments: Any) -> None:
        self.decision_packages.append((portfolio, assessments))


class ConcurrentToolRegistry:
    """记录并发峰值，用来证明多个查询确实是同时执行的。"""

    def __init__(self, delay: float = 0.12) -> None:
        self.delay = delay
        self.active = 0
        self.peak = 0
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.lock = threading.Lock()

    def supports(self, tool_name: str) -> bool:
        return tool_name.startswith("get_")

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        with self.lock:
            self.active += 1
            self.peak = max(self.peak, self.active)
            self.calls.append((tool_name, tool_input))
        try:
            time.sleep(self.delay)
            return {
                "invocation_no": f"INV-{tool_name}",
                "records": [{"domain": "ORDER", "severity": "HIGH", "description": tool_name}],
                "evidence": [{"evidence_no": f"EVD-{tool_name}"}],
            }
        finally:
            with self.lock:
                self.active -= 1


class FinalToolRegistry(ConcurrentToolRegistry):
    """所有查询跑完后返回 FINISH，避免依赖预算上限来终止。"""

    def __init__(self, expected_calls: int) -> None:
        super().__init__(delay=0.05)
        self.expected_calls = expected_calls

    def execute(self, tool_name, mission_id, plan_step_id, tool_input):
        result = super().execute(tool_name, mission_id, plan_step_id, tool_input)
        return result


class BatchingProvider:
    """一次返回多个互相独立的查询（模拟模型学会批量）。"""

    provider_name = "test"
    model_name = "test-batching"
    agent_mode = "TEST"

    def __init__(self, batches: list[list[tuple[str, dict[str, Any]]]]) -> None:
        self.batches = batches
        self.decide_calls = 0
        self.remaining_seen: list[int] = []

    def understand(self, mission: MissionRead) -> GoalSpec:
        return FixtureModelProvider().understand(mission)

    def create_plan(self, mission, goal, feedback=None) -> AgentPlan:
        return FixtureModelProvider().create_plan(mission, goal, feedback)

    def synthesize(self, mission, goal, plan, observations, validation):
        return FixtureModelProvider().synthesize(
            mission, goal, plan, observations, validation
        )

    def decide_next(self, mission, goal, plan, observations, remaining_calls, feedback=None):
        self.remaining_seen.append(remaining_calls)
        if self.decide_calls >= len(self.batches):
            return NextActionDecision(
                action=NextActionType.FINISH, rationale="证据已足够。"
            )
        batch = self.batches[self.decide_calls]
        self.decide_calls += 1
        return NextActionDecision(
            action=NextActionType.CALL_TOOL,
            rationale=f"第 {self.decide_calls} 批并行查询。",
            tool_calls=[
                {"tool_name": name, "tool_input": payload} for name, payload in batch
            ],
        )

    def propose_solutions(self, mission, goal, observations, answer):
        raise AssertionError("本测试不涉及方案生成")

    def usage_snapshot(self):
        from maixu_agent.domain.decisioning import ModelUsageSnapshot

        return ModelUsageSnapshot(
            model_call_count=self.decide_calls + 3,
            input_tokens=0,
            output_tokens=0,
            model_latency_ms=0,
            estimated_cost=None,
        )


class FailingPortfolioProvider(BatchingProvider):
    """方案生成抛异常，用于验证降级而不是整单失败。"""

    def propose_solutions(self, mission, goal, observations, answer):
        raise ValueError("1 validation error for SolutionPortfolio: extra_forbidden")


class DiagnosisOnlyProvider(BatchingProvider):
    """诊断问题只交付结论与证据，不应进入方案生成。"""

    def understand(self, mission: MissionRead) -> GoalSpec:
        goal = super().understand(mission)
        return goal.model_copy(
            update={
                "question_type": QuestionType.DIAGNOSIS,
                "solution_requirement": SolutionRequirement.NOT_NEEDED,
                "solution_reason": "用户只询问风险程度，没有要求形成处理方案。",
            }
        )

    def propose_solutions(self, mission, goal, observations, answer):
        raise AssertionError("不需要方案的问题不得调用 propose_solutions")


class PortfolioProvider(BatchingProvider):
    """返回一份合法方案，用于验证正常路径不受降级影响。"""

    def propose_solutions(self, mission, goal, observations, answer):
        from maixu_agent.domain.decisioning import (
            CandidateSolution,
            ProposedAction,
            ProposedActionType,
            SolutionPortfolio,
        )

        evidence = [
            str(item["evidence_no"])
            for observation in observations
            for item in observation.output.get("evidence", [])
        ]
        candidates = [
            CandidateSolution(
                solution_key="review_and_coordinate",
                title="只读复核并协调业务负责人",
                summary="先确认关键数据与责任人，不执行任何业务写操作。",
                actions=[
                    ProposedAction(
                        action_type=ProposedActionType.REVIEW_ONLY,
                        title="复核证据",
                        description="由业务负责人复核本次数据库证据。",
                        expected_effect="降低错误处置风险。",
                        evidence_numbers=evidence,
                    )
                ],
                advantages=["风险低"],
                tradeoffs=["不立即改善指标"],
            ),
            CandidateSolution(
                solution_key="prepare_operating_draft",
                title="形成业务处理草案",
                summary="根据证据形成后续处理草案，等待负责人确认。",
                actions=[
                    ProposedAction(
                        action_type=ProposedActionType.PARTIAL_FULFILLMENT_DRAFT,
                        title="准备部分交付草案",
                        description="根据已有库存与订单缺口准备部分交付建议。",
                        expected_effect="缩短决策时间。",
                        evidence_numbers=evidence,
                    )
                ],
                advantages=["更接近可执行处理"],
                tradeoffs=["需要业务审批"],
            ),
        ]
        return SolutionPortfolio(
            candidates=candidates,
            recommended_solution_key="review_and_coordinate",
            recommendation_reason="先做只读复核，避免在证据未复核前产生业务承诺。",
        )


def make_mission(mission_id: int = 1) -> MissionRead:
    return MissionRead(
        mission_id=mission_id,
        mission_no=f"MSN-TEST-{mission_id}",
        source_type="USER",
        source_text="调查销售订单 SO-20260916-001 的履约与信用风险。",
        title="订单与信用风险",
        objective={"goal": "识别履约与信用风险"},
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
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )


def test_batched_calls_execute_concurrently_in_one_step() -> None:
    """一步三个查询应真正并发，而不是串行三次。"""
    tools = ConcurrentToolRegistry(delay=0.15)
    provider = BatchingProvider(
        [
            [
                ("get_inventory_availability", {"item_code": "FG-CROISSANT-60"}),
                ("get_customer_credit_exposure", {"customer_code": "CUS-001"}),
                ("get_sales_trend", {"window_days": 30}),
            ],
            [
                ("get_expiring_inventory", {"within_days": 30}),
                ("get_logistics_delay_risk", {"order_no": "SO-20260916-001"}),
            ],
        ]
    )
    graph = InvestigationGraph(
        provider=provider,
        tools=tools,
        repository=RecordingRepository(),  # type: ignore[arg-type]
        max_tool_calls=6,
        max_parallel_tool_calls=4,
    )

    started = time.monotonic()
    state = graph.run(make_mission())
    elapsed = time.monotonic() - started

    assert state["run_status"] == "EVIDENCE_READY"
    assert state["tool_call_count"] == 5
    assert len(state["observations"]) == 5
    # 两批决定 -> 2 次模型决策，而不是 5 次
    assert provider.decide_calls == 2
    assert tools.peak == 3, f"并发峰值应为 3，实际 {tools.peak}"
    # 串行需要 5*0.15=0.75s；并发后应明显更短（留足余量给 CI）
    assert elapsed < 0.6, f"并发执行没有生效：{elapsed:.2f}s"


def test_batch_is_truncated_to_remaining_budget() -> None:
    """请求超过剩余预算时截断执行，并把截断原因反馈给模型。"""
    tools = ConcurrentToolRegistry(delay=0.01)
    provider = BatchingProvider(
        [
            [
                ("get_inventory_availability", {"item_code": "A"}),
                ("get_customer_credit_exposure", {"customer_code": "B"}),
                ("get_sales_trend", {"window_days": 30}),
                ("get_expiring_inventory", {"within_days": 30}),
                ("get_logistics_delay_risk", {"order_no": "C"}),
            ]
        ]
    )
    graph = InvestigationGraph(
        provider=provider,
        tools=tools,
        repository=RecordingRepository(),  # type: ignore[arg-type]
        max_tool_calls=2,
    )

    state = graph.run(make_mission())

    assert state["tool_call_count"] == 2
    assert len(state["observations"]) == 2
    assert len(tools.calls) == 2


class AlwaysInvalidBatchProvider(BatchingProvider):
    """每次都请求同一个非法工具：验证白名单是硬拒绝，重试也不会放行。"""

    def decide_next(self, mission, goal, plan, observations, remaining_calls, feedback=None):
        self.decide_calls += 1
        return NextActionDecision(
            action=NextActionType.CALL_TOOL,
            rationale="请求一个不在白名单里的工具。",
            tool_calls=[
                {"tool_name": "get_sales_trend", "tool_input": {"window_days": 30}},
                {"tool_name": "drop_all_tables", "tool_input": {}},
            ],
        )


def test_unregistered_tool_inside_a_batch_is_rejected() -> None:
    """批内任一调用不合法，整批都要被拒绝，重试也不放行（不能静默跳过）。"""
    tools = ConcurrentToolRegistry(delay=0.01)
    provider = AlwaysInvalidBatchProvider([])
    graph = InvestigationGraph(
        provider=provider,
        tools=tools,
        repository=RecordingRepository(),  # type: ignore[arg-type]
    )

    with pytest.raises(ValueError, match="not registered"):
        graph.run(make_mission())

    assert tools.calls == []
    # 白名单拒绝发生在验证阶段，因此重试了一次仍被拦下
    assert provider.decide_calls == 2


def test_duplicate_call_inside_a_batch_is_deduplicated() -> None:
    """一步内完全相同的调用只执行一次，避免浪费预算。"""
    tools = ConcurrentToolRegistry(delay=0.01)
    provider = BatchingProvider(
        [
            [
                ("get_sales_trend", {"window_days": 30}),
                ("get_sales_trend", {"window_days": 30}),
                ("get_sales_trend", {"window_days": 60}),
            ]
        ]
    )
    graph = InvestigationGraph(
        provider=provider,
        tools=tools,
        repository=RecordingRepository(),  # type: ignore[arg-type]
    )

    state = graph.run(make_mission())

    assert state["tool_call_count"] == 2
    assert sorted(payload["window_days"] for _, payload in tools.calls) == [30, 60]


def test_solution_failure_degrades_instead_of_failing_the_run() -> None:
    """方案生成失败时保留证据与发现，任务不应变成 FAILED。"""
    repository = RecordingRepository()
    provider = FailingPortfolioProvider(
        [[("get_sales_trend", {"window_days": 30})]]
    )
    service = AgentService(
        provider,
        ConcurrentToolRegistry(delay=0.01),  # type: ignore[arg-type]
        repository,  # type: ignore[arg-type]
    )

    result = service.investigate(make_mission(7))

    # 调查本身的成果全部保留
    assert result.run_status == "EVIDENCE_READY"
    assert result.validation.passed is True
    assert len(result.observations) == 1
    assert len(result.answer.findings) == 1
    # 模型方案不可用时仍形成两套只读备选，并保存降级原因与风险分级
    assert result.solution_portfolio is not None
    assert len(result.solution_portfolio.candidates) == 2
    recommended = result.solution_portfolio.candidates[0]
    assert recommended.solution_key == "priority_action_drafts"
    assert recommended.actions
    assert all(action.owner_role for action in recommended.actions)
    assert all(action.time_window for action in recommended.actions)
    assert all(action.completion_criteria for action in recommended.actions)
    assert len(result.risk_assessments) == 2
    assert result.solution_portfolio_error is not None
    assert "extra_forbidden" in result.solution_portfolio_error
    assert repository.decision_packages, "降级方案也应写入决策包"
    # 运行被记为成功，而不是失败
    assert repository.finished, "运行应当正常收尾"
    assert repository.failed == []


def test_solution_success_records_portfolio_and_risk() -> None:
    """正常路径不受降级影响，仍然记录方案与风险。"""
    repository = RecordingRepository()
    provider = PortfolioProvider([[("get_sales_trend", {"window_days": 30})]])
    service = AgentService(
        provider,
        ConcurrentToolRegistry(delay=0.01),  # type: ignore[arg-type]
        repository,  # type: ignore[arg-type]
    )

    result = service.investigate(make_mission(8))

    assert result.solution_portfolio_error is None
    assert result.solution_portfolio is not None
    assert result.solution_portfolio.recommended_solution_key == "review_and_coordinate"
    assert len(result.risk_assessments) == 2
    assert repository.decision_packages, "正常路径应当写入决策包"


def test_diagnosis_without_solution_requirement_skips_portfolio() -> None:
    repository = RecordingRepository()
    provider = DiagnosisOnlyProvider([[("get_sales_trend", {"window_days": 30})]])
    service = AgentService(
        provider,
        ConcurrentToolRegistry(delay=0.01),  # type: ignore[arg-type]
        repository,  # type: ignore[arg-type]
    )

    result = service.investigate(make_mission(9))

    assert result.goal_spec.question_type is QuestionType.DIAGNOSIS
    assert result.goal_spec.solution_requirement is SolutionRequirement.NOT_NEEDED
    assert result.solution_portfolio is None
    assert result.risk_assessments == []
    assert repository.decision_packages == []
    assert repository.finished[0]["mission_status"] == "COMPLETED"
