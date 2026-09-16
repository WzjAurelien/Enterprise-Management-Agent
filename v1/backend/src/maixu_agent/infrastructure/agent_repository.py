import json
import hashlib
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text

from maixu_agent.domain.agent import AgentPlan, AgentPlanStep
from maixu_agent.domain.decisioning import (
    ModelUsageRun,
    ModelUsageSnapshot,
    ModelUsageSummary,
    SolutionPortfolio,
    SolutionRiskAssessment,
)


class AgentRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def start_run(
        self,
        mission_id: int,
        provider_name: str,
        model_name: str,
        input_payload: dict[str, Any],
    ) -> int:
        with self.engine.begin() as connection:
            result = connection.execute(
                text(
                    """
                    INSERT INTO agent_runs (
                        mission_id, run_type, model_provider, model_name,
                        prompt_version, input_payload, run_status, started_at
                    ) VALUES (
                        :mission_id, 'INVESTIGATE', :provider_name, :model_name,
                        'investigation-v1', :input_payload, 'RUNNING', :started_at
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "provider_name": provider_name,
                    "model_name": model_name,
                    "input_payload": json.dumps(input_payload, ensure_ascii=False),
                    "started_at": datetime.now(timezone.utc),
                },
            )
            return int(result.lastrowid)

    def save_plan(self, mission_id: int, plan: AgentPlan) -> tuple[int, int, dict[str, int]]:
        with self.engine.begin() as connection:
            version = int(
                connection.execute(
                    text(
                        "SELECT COALESCE(MAX(plan_version), 0) + 1 "
                        "FROM mission_plans WHERE mission_id = :mission_id"
                    ),
                    {"mission_id": mission_id},
                ).scalar_one()
            )
            connection.execute(
                text(
                    "UPDATE mission_plans SET plan_status = 'SUPERSEDED' "
                    "WHERE mission_id = :mission_id AND plan_status = 'ACTIVE'"
                ),
                {"mission_id": mission_id},
            )
            result = connection.execute(
                text(
                    """
                    INSERT INTO mission_plans (
                        mission_id, plan_version, plan_status, change_reason,
                        plan_summary, created_by
                    ) VALUES (
                        :mission_id, :plan_version, 'ACTIVE', :change_reason,
                        :plan_summary, 'AGENT'
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "plan_version": version,
                    "change_reason": plan.change_reason,
                    "plan_summary": plan.summary,
                },
            )
            plan_id = int(result.lastrowid)
            step_ids: dict[str, int] = {}
            for step in plan.steps:
                step_result = connection.execute(
                    text(
                        """
                        INSERT INTO mission_plan_steps (
                            plan_id, step_key, step_type, title, description,
                            tool_name, tool_input, depends_on, expected_output,
                            step_status
                        ) VALUES (
                            :plan_id, :step_key, :step_type, :title, :description,
                            :tool_name, :tool_input, :depends_on, :expected_output,
                            'READY'
                        )
                        """
                    ),
                    {
                        "plan_id": plan_id,
                        "step_key": step.step_key,
                        "step_type": step.step_type.value,
                        "title": step.title,
                        "description": step.description,
                        "tool_name": step.tool_name,
                        "tool_input": json.dumps(step.tool_input, ensure_ascii=False)
                        if step.tool_input is not None
                        else None,
                        "depends_on": json.dumps(step.depends_on, ensure_ascii=False),
                        "expected_output": json.dumps(
                            step.expected_output, ensure_ascii=False
                        ),
                    },
                )
                step_ids[step.step_key] = int(step_result.lastrowid)
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET current_plan_version = :version,
                        mission_status = 'INVESTIGATING',
                        started_at = COALESCE(started_at, :started_at)
                    WHERE mission_id = :mission_id
                    """
                ),
                {
                    "version": version,
                    "started_at": datetime.now(timezone.utc),
                    "mission_id": mission_id,
                },
            )
        return plan_id, version, step_ids

    def append_plan_step(self, plan_id: int, step: AgentPlanStep) -> int:
        with self.engine.begin() as connection:
            result = connection.execute(
                text(
                    """
                    INSERT INTO mission_plan_steps (
                        plan_id, step_key, step_type, title, description,
                        tool_name, tool_input, depends_on, expected_output,
                        step_status
                    ) VALUES (
                        :plan_id, :step_key, :step_type, :title, :description,
                        :tool_name, :tool_input, :depends_on, :expected_output,
                        'READY'
                    )
                    """
                ),
                {
                    "plan_id": plan_id,
                    "step_key": step.step_key,
                    "step_type": step.step_type.value,
                    "title": step.title,
                    "description": step.description,
                    "tool_name": step.tool_name,
                    "tool_input": json.dumps(step.tool_input, ensure_ascii=False)
                    if step.tool_input is not None
                    else None,
                    "depends_on": json.dumps(step.depends_on, ensure_ascii=False),
                    "expected_output": json.dumps(
                        step.expected_output, ensure_ascii=False
                    ),
                },
            )
            return int(result.lastrowid)

    def complete_plan(self, plan_id: int, succeeded: bool) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE mission_plans SET plan_status = :status "
                    "WHERE plan_id = :plan_id"
                ),
                {"status": "COMPLETED" if succeeded else "FAILED", "plan_id": plan_id},
            )
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET mission_status = :mission_status
                    WHERE mission_id = (
                        SELECT mission_id FROM mission_plans WHERE plan_id = :plan_id
                    )
                    """
                ),
                {
                    "mission_status": "ACTION_PENDING" if succeeded else "PARTIAL",
                    "plan_id": plan_id,
                },
            )

    def finish_run(
        self,
        agent_run_id: int,
        plan_id: int | None,
        output_payload: dict[str, Any],
        usage: ModelUsageSnapshot,
    ) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE agent_runs
                    SET plan_id = :plan_id, output_payload = :output_payload,
                        run_status = 'SUCCEEDED', input_tokens = :input_tokens,
                        output_tokens = :output_tokens,
                        model_call_count = :model_call_count,
                        model_latency_ms = :model_latency_ms,
                        estimated_cost = :estimated_cost,
                        completed_at = :completed_at
                    WHERE agent_run_id = :agent_run_id
                    """
                ),
                {
                    "plan_id": plan_id,
                    "output_payload": json.dumps(output_payload, ensure_ascii=False),
                    "input_tokens": usage.input_tokens,
                    "output_tokens": usage.output_tokens,
                    "model_call_count": usage.model_call_count,
                    "model_latency_ms": usage.model_latency_ms,
                    "estimated_cost": usage.estimated_cost,
                    "completed_at": datetime.now(timezone.utc),
                    "agent_run_id": agent_run_id,
                },
            )

    def fail_run(
        self,
        agent_run_id: int,
        error: Exception,
        usage: ModelUsageSnapshot | None = None,
    ) -> None:
        usage = usage or ModelUsageSnapshot(
            model_call_count=0,
            input_tokens=0,
            output_tokens=0,
            model_latency_ms=0,
            estimated_cost=None,
        )
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE agent_runs
                    SET run_status = 'FAILED', error_message = :error_message,
                        input_tokens = :input_tokens, output_tokens = :output_tokens,
                        model_call_count = :model_call_count,
                        model_latency_ms = :model_latency_ms,
                        estimated_cost = :estimated_cost,
                        completed_at = :completed_at
                    WHERE agent_run_id = :agent_run_id
                    """
                ),
                {
                    "error_message": str(error)[:1000],
                    "input_tokens": usage.input_tokens,
                    "output_tokens": usage.output_tokens,
                    "model_call_count": usage.model_call_count,
                    "model_latency_ms": usage.model_latency_ms,
                    "estimated_cost": usage.estimated_cost,
                    "completed_at": datetime.now(timezone.utc),
                    "agent_run_id": agent_run_id,
                },
            )

    def save_decision_package(
        self,
        mission_id: int,
        portfolio: SolutionPortfolio,
        assessments: list[SolutionRiskAssessment],
    ) -> None:
        payload = {
            "portfolio": portfolio.model_dump(mode="json"),
            "risk_assessments": [item.model_dump(mode="json") for item in assessments],
        }
        canonical = json.dumps(
            payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO mission_artifacts (
                        mission_id, artifact_type, title, content_type,
                        artifact_payload, content_hash
                    ) VALUES (
                        :mission_id, 'DECISION_PACKAGE', :title,
                        'application/json', :artifact_payload, :content_hash
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "title": "经营问题候选解决方案与风险评估",
                    "artifact_payload": canonical,
                    "content_hash": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
                },
            )
            for assessment in assessments:
                connection.execute(
                    text(
                        """
                        INSERT INTO policy_decisions (
                            mission_id, plan_step_id, action_type, risk_level,
                            risk_score, financial_impact_score,
                            irreversibility_score, permission_sensitivity_score,
                            data_confidence, matched_rules, decision, decision_reason
                        ) VALUES (
                            :mission_id, NULL, :action_type, :risk_level,
                            :risk_score, :financial_impact_score,
                            :irreversibility_score, :permission_sensitivity_score,
                            :data_confidence, :matched_rules, :decision, :decision_reason
                        )
                        """
                    ),
                    {
                        "mission_id": mission_id,
                        "action_type": f"SOLUTION:{assessment.solution_key}"[:60],
                        "risk_level": assessment.risk_level.value,
                        "risk_score": assessment.risk_score,
                        "financial_impact_score": assessment.financial_impact_score,
                        "irreversibility_score": assessment.irreversibility_score,
                        "permission_sensitivity_score": (
                            assessment.permission_sensitivity_score
                        ),
                        "data_confidence": assessment.data_confidence,
                        "matched_rules": json.dumps(
                            assessment.matched_rules, ensure_ascii=False
                        ),
                        "decision": assessment.decision.value,
                        "decision_reason": assessment.decision_reason,
                    },
                )

    def get_model_usage_summary(self, limit: int = 20) -> ModelUsageSummary:
        with self.engine.connect() as connection:
            totals = connection.execute(
                text(
                    """
                    SELECT COUNT(*) AS total_runs,
                           SUM(run_status = 'SUCCEEDED') AS succeeded_runs,
                           COALESCE(SUM(model_call_count), 0) AS total_model_calls,
                           COALESCE(SUM(input_tokens), 0) AS total_input_tokens,
                           COALESCE(SUM(output_tokens), 0) AS total_output_tokens,
                           COALESCE(SUM(model_latency_ms), 0) AS total_model_latency_ms,
                           CASE WHEN SUM(model_call_count) > 0
                                THEN SUM(model_latency_ms) / SUM(model_call_count)
                                ELSE 0 END AS average_model_latency_ms,
                           CASE WHEN COUNT(estimated_cost) > 0
                                THEN SUM(estimated_cost) ELSE NULL END
                                AS total_estimated_cost
                    FROM agent_runs
                    """
                )
            ).mappings().one()
            rows = connection.execute(
                text(
                    """
                    SELECT ar.agent_run_id, m.mission_no, ar.model_provider,
                           ar.model_name, ar.run_status,
                           COALESCE(ar.model_call_count, 0) AS model_call_count,
                           COALESCE(ar.input_tokens, 0) AS input_tokens,
                           COALESCE(ar.output_tokens, 0) AS output_tokens,
                           COALESCE(ar.model_latency_ms, 0) AS model_latency_ms,
                           ar.estimated_cost, ar.started_at, ar.completed_at
                    FROM agent_runs ar
                    JOIN missions m ON m.mission_id = ar.mission_id
                    ORDER BY ar.agent_run_id DESC
                    LIMIT :limit
                    """
                ),
                {"limit": limit},
            ).mappings().all()
        return ModelUsageSummary(
            total_runs=int(totals["total_runs"] or 0),
            succeeded_runs=int(totals["succeeded_runs"] or 0),
            total_model_calls=int(totals["total_model_calls"] or 0),
            total_input_tokens=int(totals["total_input_tokens"] or 0),
            total_output_tokens=int(totals["total_output_tokens"] or 0),
            total_model_latency_ms=int(totals["total_model_latency_ms"] or 0),
            average_model_latency_ms=Decimal(
                str(totals["average_model_latency_ms"] or 0)
            ),
            total_estimated_cost=(
                Decimal(str(totals["total_estimated_cost"]))
                if totals["total_estimated_cost"] is not None
                else None
            ),
            recent_runs=[ModelUsageRun.model_validate(dict(row)) for row in rows],
        )
