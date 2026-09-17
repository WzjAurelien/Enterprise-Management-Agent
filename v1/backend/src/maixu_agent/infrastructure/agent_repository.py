import json
import hashlib
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.agent import AgentPlan, AgentPlanStep
from maixu_agent.domain.decisioning import (
    ModelUsageRun,
    ModelUsageSnapshot,
    ModelUsageSummary,
    SolutionPortfolio,
    SolutionRiskAssessment,
)
from maixu_agent.domain.frontend import (
    AgentRunView,
    EvidenceView,
    MissionEvidenceResponse,
    MissionResultResponse,
    MissionTimelineResponse,
    TimelineEvent,
)
from maixu_agent.domain.missions import MissionRead
from maixu_agent.infrastructure.runtime_repository import RuntimeRepository


class AgentRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def raise_if_cancelled(self, mission_id: int) -> None:
        RuntimeRepository(self.engine).raise_if_cancelled(mission_id)

    def save_checkpoint(
        self,
        mission_id: int,
        agent_run_id: int | None,
        node_name: str,
        state: dict[str, Any],
    ) -> None:
        RuntimeRepository(self.engine).save_checkpoint(
            mission_id, agent_run_id, node_name, state
        )

    def latest_checkpoint(self, mission_id: int) -> dict[str, Any] | None:
        return RuntimeRepository(self.engine).latest_checkpoint(mission_id)

    def save_eval(self, **metrics: Any) -> None:
        mission_id = int(metrics.pop("mission_id"))
        agent_run_id = int(metrics.pop("agent_run_id"))
        RuntimeRepository(self.engine).save_eval(
            mission_id, agent_run_id, metrics
        )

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
                    "started_at": datetime.now(),
                },
            )
            return int(result.lastrowid)

    def record_progress(
        self,
        mission_id: int,
        *,
        phase: str,
        title: str,
        status: str,
        summary: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        """Persist a public, auditable progress summary rather than private CoT."""
        occurred_at = datetime.now()
        payload = {
            "phase": phase,
            "title": title,
            "status": status,
            "summary": summary,
            **(details or {}),
        }
        with self.engine.begin() as connection:
            previous_hash = connection.execute(
                text(
                    "SELECT event_hash FROM agent_audit_events "
                    "WHERE mission_id = :mission_id "
                    "ORDER BY audit_event_id DESC LIMIT 1 FOR UPDATE"
                ),
                {"mission_id": mission_id},
            ).scalar_one_or_none()
            canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True)
            digest = hashlib.sha256(
                (
                    f"{previous_hash or ''}|{occurred_at.isoformat()}|"
                    f"{canonical}|{uuid4().hex}"
                ).encode("utf-8")
            ).hexdigest()
            connection.execute(
                text(
                    """
                    INSERT INTO agent_audit_events (
                        mission_id, event_type, actor_type, actor_reference,
                        event_payload, previous_event_hash, event_hash, occurred_at
                    ) VALUES (
                        :mission_id, 'PROGRESS', 'AGENT', 'operations-agent',
                        :payload, :previous_hash, :event_hash, :occurred_at
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "payload": canonical,
                    "previous_hash": previous_hash,
                    "event_hash": digest,
                    "occurred_at": occurred_at,
                },
            )

    def set_mission_phase(self, mission_id: int, status: str) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE missions SET mission_status = :status "
                    "WHERE mission_id = :mission_id"
                ),
                {"status": status, "mission_id": mission_id},
            )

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
                    "started_at": datetime.now(),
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

    def update_plan_step_status(
        self,
        plan_step_id: int,
        status: str,
        actual_output: dict[str, Any] | None = None,
    ) -> None:
        now = datetime.now()
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE mission_plan_steps
                    SET step_status = :status,
                        started_at = CASE
                            WHEN :status = 'RUNNING' THEN COALESCE(started_at, :now)
                            ELSE started_at
                        END,
                        completed_at = CASE
                            WHEN :status IN ('SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED')
                            THEN :now ELSE completed_at
                        END,
                        actual_output = COALESCE(:actual_output, actual_output)
                    WHERE plan_step_id = :plan_step_id
                    """
                ),
                {
                    "status": status,
                    "now": now,
                    "actual_output": (
                        json.dumps(actual_output, ensure_ascii=False)
                        if actual_output is not None
                        else None
                    ),
                    "plan_step_id": plan_step_id,
                },
            )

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
                    UPDATE mission_plan_steps
                    SET step_status = CASE
                            WHEN :succeeded = 1 THEN 'SKIPPED' ELSE 'BLOCKED'
                        END,
                        completed_at = :completed_at
                    WHERE plan_id = :plan_id AND step_status = 'READY'
                    """
                ),
                {
                    "succeeded": 1 if succeeded else 0,
                    "completed_at": datetime.now(),
                    "plan_id": plan_id,
                },
            )

    def finish_run(
        self,
        agent_run_id: int,
        plan_id: int | None,
        output_payload: dict[str, Any],
        usage: ModelUsageSnapshot,
        mission_status: str = "ACTION_PENDING",
    ) -> None:
        completed_at = datetime.now()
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
                    "completed_at": completed_at,
                    "agent_run_id": agent_run_id,
                },
            )
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET mission_status = :mission_status, completed_at = :completed_at
                    WHERE mission_id = (
                        SELECT mission_id FROM agent_runs
                        WHERE agent_run_id = :agent_run_id
                    )
                    """
                ),
                {
                    "mission_status": mission_status,
                    "completed_at": completed_at,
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
                    "completed_at": datetime.now(),
                    "agent_run_id": agent_run_id,
                },
            )
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET mission_status = 'FAILED', completed_at = :completed_at
                    WHERE mission_id = (
                        SELECT mission_id FROM agent_runs
                        WHERE agent_run_id = :agent_run_id
                    )
                    """
                ),
                {
                    "completed_at": datetime.now(),
                    "agent_run_id": agent_run_id,
                },
            )

    def cancel_run(self, agent_run_id: int) -> None:
        now = datetime.now()
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE agent_runs SET run_status = 'CANCELLED', completed_at = :now "
                    "WHERE agent_run_id = :agent_run_id"
                ),
                {"now": now, "agent_run_id": agent_run_id},
            )
            connection.execute(
                text(
                    """
                    UPDATE missions SET mission_status = 'CANCELLED', completed_at = :now
                    WHERE mission_id = (
                        SELECT mission_id FROM agent_runs WHERE agent_run_id = :agent_run_id
                    )
                    """
                ),
                {"now": now, "agent_run_id": agent_run_id},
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

    def has_running_run(self, mission_id: int) -> bool:
        with self.engine.connect() as connection:
            count = connection.execute(
                text(
                    "SELECT COUNT(*) FROM agent_runs "
                    "WHERE mission_id = :mission_id AND run_status = 'RUNNING'"
                ),
                {"mission_id": mission_id},
            ).scalar_one()
        return int(count) > 0

    def get_mission_result(self, mission: MissionRead) -> MissionResultResponse:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT agent_run_id, run_status, model_provider, model_name,
                           COALESCE(model_call_count, 0) AS model_call_count,
                           COALESCE(input_tokens, 0) AS input_tokens,
                           COALESCE(output_tokens, 0) AS output_tokens,
                           COALESCE(model_latency_ms, 0) AS model_latency_ms,
                           estimated_cost, error_message, output_payload,
                           started_at, completed_at
                    FROM agent_runs
                    WHERE mission_id = :mission_id
                    ORDER BY agent_run_id DESC
                    LIMIT 1
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().one_or_none()
        if row is None:
            return MissionResultResponse(mission=mission, latest_run=None)
        output = row["output_payload"]
        if isinstance(output, str):
            output = json.loads(output)
        return MissionResultResponse(
            mission=mission,
            latest_run=AgentRunView(
                agent_run_id=row["agent_run_id"],
                run_status=row["run_status"],
                provider_name=row["model_provider"],
                model_name=row["model_name"],
                model_call_count=row["model_call_count"],
                input_tokens=row["input_tokens"],
                output_tokens=row["output_tokens"],
                model_latency_ms=row["model_latency_ms"],
                estimated_cost=row["estimated_cost"],
                error_message=row["error_message"],
                started_at=row["started_at"],
                completed_at=row["completed_at"],
                result=output,
            ),
        )

    def get_mission_evidence(
        self, mission: MissionRead, limit: int
    ) -> MissionEvidenceResponse:
        with self.engine.connect() as connection:
            rows = connection.execute(
                text(
                    """
                    SELECT e.evidence_no, e.evidence_type, i.tool_name,
                           e.source_system, e.source_reference, e.observed_at,
                           e.confidence, e.evidence_payload, e.evidence_hash
                    FROM tool_evidence e
                    JOIN tool_invocations i
                      ON i.tool_invocation_id = e.tool_invocation_id
                    WHERE i.mission_id = :mission_id
                    ORDER BY e.tool_evidence_id
                    LIMIT :limit
                    """
                ),
                {"mission_id": mission.mission_id, "limit": limit},
            ).mappings().all()
        items = []
        for row in rows:
            payload = row["evidence_payload"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            items.append(EvidenceView(**{**dict(row), "evidence_payload": payload}))
        return MissionEvidenceResponse(mission_no=mission.mission_no, items=items)

    def get_mission_timeline(self, mission: MissionRead) -> MissionTimelineResponse:
        events = [
            TimelineEvent(
                event_id=f"mission:{mission.mission_id}",
                event_type="MISSION_CREATED",
                title="创建经营任务",
                status=mission.mission_status.value,
                occurred_at=mission.created_at,
                details={"source_type": mission.source_type.value},
            )
        ]
        with self.engine.connect() as connection:
            runs = connection.execute(
                text(
                    """
                    SELECT agent_run_id, run_status, model_provider, model_name,
                           model_call_count, input_tokens, output_tokens,
                           model_latency_ms, error_message, started_at, completed_at
                    FROM agent_runs WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            plans = connection.execute(
                text(
                    """
                    SELECT plan_id, plan_version, plan_status, plan_summary,
                           change_reason, created_at
                    FROM mission_plans WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            steps = connection.execute(
                text(
                    """
                    SELECT s.plan_step_id, p.plan_version, s.step_key, s.step_type,
                           s.title, s.tool_name, s.step_status, s.created_at
                    FROM mission_plan_steps s
                    JOIN mission_plans p ON p.plan_id = s.plan_id
                    WHERE p.mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            tools = connection.execute(
                text(
                    """
                    SELECT tool_invocation_id, invocation_no, tool_name,
                           invocation_status, duration_ms, error_code,
                           error_message, started_at, completed_at
                    FROM tool_invocations WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            decisions = connection.execute(
                text(
                    """
                    SELECT policy_decision_id, action_type, risk_level, decision,
                           risk_score, decision_reason, created_at
                    FROM policy_decisions WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            artifacts = connection.execute(
                text(
                    """
                    SELECT artifact_id, artifact_type, title, created_at
                    FROM mission_artifacts WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()
            progress = connection.execute(
                text(
                    """
                    SELECT audit_event_id, event_payload, occurred_at
                    FROM agent_audit_events
                    WHERE mission_id = :mission_id AND event_type = 'PROGRESS'
                    ORDER BY audit_event_id
                    """
                ),
                {"mission_id": mission.mission_id},
            ).mappings().all()

        for row in runs:
            events.append(
                TimelineEvent(
                    event_id=f"run:{row['agent_run_id']}",
                    event_type="AGENT_RUN",
                    title=f"Agent调查 · {row['model_provider']}",
                    status=row["run_status"],
                    occurred_at=row["started_at"],
                    details={
                        "model_name": row["model_name"],
                        "model_call_count": row["model_call_count"] or 0,
                        "input_tokens": row["input_tokens"] or 0,
                        "output_tokens": row["output_tokens"] or 0,
                        "model_latency_ms": row["model_latency_ms"] or 0,
                        "error_message": row["error_message"],
                        "completed_at": row["completed_at"],
                    },
                )
            )
        for row in plans:
            events.append(
                TimelineEvent(
                    event_id=f"plan:{row['plan_id']}",
                    event_type="PLAN_CREATED",
                    title=f"生成调查计划 v{row['plan_version']}",
                    status=row["plan_status"],
                    occurred_at=row["created_at"],
                    details={
                        "summary": row["plan_summary"],
                        "change_reason": row["change_reason"],
                    },
                )
            )
        for row in steps:
            events.append(
                TimelineEvent(
                    event_id=f"step:{row['plan_step_id']}",
                    event_type="PLAN_STEP",
                    title=row["title"],
                    status=row["step_status"],
                    occurred_at=row["created_at"],
                    details={
                        "plan_version": row["plan_version"],
                        "step_key": row["step_key"],
                        "step_type": row["step_type"],
                        "tool_name": row["tool_name"],
                    },
                )
            )
        for row in tools:
            events.append(
                TimelineEvent(
                    event_id=f"tool:{row['tool_invocation_id']}",
                    event_type="TOOL_INVOCATION",
                    title=f"调用工具 · {row['tool_name']}",
                    status=row["invocation_status"],
                    occurred_at=row["started_at"],
                    details={
                        "invocation_no": row["invocation_no"],
                        "duration_ms": row["duration_ms"],
                        "error_code": row["error_code"],
                        "error_message": row["error_message"],
                        "completed_at": row["completed_at"],
                    },
                )
            )
        for row in decisions:
            events.append(
                TimelineEvent(
                    event_id=f"policy:{row['policy_decision_id']}",
                    event_type="POLICY_DECISION",
                    title=f"风险审查 · {row['action_type']}",
                    status=row["decision"],
                    occurred_at=row["created_at"],
                    details={
                        "risk_level": row["risk_level"],
                        "risk_score": row["risk_score"],
                        "decision_reason": row["decision_reason"],
                    },
                )
            )
        for row in artifacts:
            events.append(
                TimelineEvent(
                    event_id=f"artifact:{row['artifact_id']}",
                    event_type="ARTIFACT_CREATED",
                    title=row["title"],
                    status=row["artifact_type"],
                    occurred_at=row["created_at"],
                )
            )
        for row in progress:
            payload = row["event_payload"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            events.append(
                TimelineEvent(
                    event_id=f"progress:{row['audit_event_id']}",
                    event_type="PROGRESS",
                    title=str(payload.get("title", "Agent进度")),
                    status=str(payload.get("status", "RUNNING")),
                    occurred_at=row["occurred_at"],
                    details=payload,
                )
            )
        events.sort(key=lambda item: (item.occurred_at, item.event_id))
        return MissionTimelineResponse(mission_no=mission.mission_no, events=events)
