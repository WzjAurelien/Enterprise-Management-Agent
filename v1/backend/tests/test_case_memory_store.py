from pathlib import Path

from maixu_agent.domain.agent import (
    AgentInvestigationResult,
    AgentPlan,
    AgentPlanStep,
    EvidenceValidation,
    GoalSpec,
    GroundedAnswer,
    GroundedFinding,
    PlanStepType,
)
from maixu_agent.infrastructure.case_memory_store import CaseMemoryStore


def _result(mission_no: str = "MSN-MEMORY-001") -> AgentInvestigationResult:
    return AgentInvestigationResult(
        mission_no=mission_no,
        run_status="EVIDENCE_READY",
        agent_mode="FIXTURE",
        provider_name="fixture",
        model_name="fixture",
        plan_version=1,
        goal_spec=GoalSpec(
            objective="调查订单履约风险",
            constraints=[],
            success_criteria=[
                {
                    "key": "evidence",
                    "description": "当前结论有证据",
                    "metric": "coverage",
                    "operator": "EQ",
                    "target": 1,
                }
            ],
            related_entities=[
                "SO-20260916-001",
                "SKU-FG-001",
                "CONV-20260917-INTERNAL",
            ],
        ),
        plan=AgentPlan(
            summary="查询订单与库存",
            steps=[
                AgentPlanStep(
                    step_key="query_order",
                    step_type=PlanStepType.QUERY,
                    title="查询订单",
                    description="查询当前订单履约风险",
                    tool_name="get_order_fulfillment_risk",
                )
            ],
        ),
        observations=[],
        validation=EvidenceValidation(
            passed=True,
            evidence_coverage=1,
            supported_claims=1,
            total_claims=1,
        ),
        answer=GroundedAnswer(
            summary="订单存在库存缺口，需要优先处理。",
            findings=[
                GroundedFinding(
                    domain="ORDER",
                    severity="HIGH",
                    statement="订单 SO-20260916-001 存在履约风险。",
                    evidence_numbers=["EVD-001"],
                    recommended_action="复核库存并形成分批交付方案。",
                )
            ],
        ),
    )


def test_automatically_records_and_retrieves_similar_case(tmp_path: Path) -> None:
    store = CaseMemoryStore(tmp_path / "case_memory.sqlite3")
    stored = store.remember(
        "订单 SO-20260916-001 的库存缺口和履约风险是什么？",
        _result(),
    )

    matches = store.search("SO-20260916-001 订单现在还有履约风险吗？")

    assert stored.outcome_status == "UNVERIFIED"
    assert "CONV-20260917-INTERNAL" not in stored.entities
    assert len(matches) == 1
    assert matches[0].case.case_id == stored.case_id
    assert matches[0].similarity >= 0.22
    assert "包含相同业务实体" in matches[0].match_reasons


def test_unrelated_question_does_not_retrieve_case(tmp_path: Path) -> None:
    store = CaseMemoryStore(tmp_path / "case_memory.sqlite3")
    store.remember("订单 SO-20260916-001 的履约风险是什么？", _result())

    matches = store.search("最近员工培训计划安排如何？")

    assert matches == []


def test_same_mission_is_updated_idempotently(tmp_path: Path) -> None:
    store = CaseMemoryStore(tmp_path / "case_memory.sqlite3")
    first = store.remember("第一次提问", _result())
    second = store.remember("更新后的提问", _result())

    cases = store.list_cases()

    assert len(cases) == 1
    assert first.case_id == second.case_id
    assert cases[0].question == "更新后的提问"
