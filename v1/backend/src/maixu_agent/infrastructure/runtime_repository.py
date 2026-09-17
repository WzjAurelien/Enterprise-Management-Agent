import hashlib
import json
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Engine, text

from maixu_agent.domain.runtime import (
    AgentQualitySummary,
    MissionRuntimeView,
)


def _json_default(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, datetime):
        return value.isoformat()
    return str(value)


class MissionCancelled(RuntimeError):
    pass


class RuntimeRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def enqueue(
        self,
        mission_id: int,
        *,
        job_type: str = "INVESTIGATE",
        payload: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> int:
        with self.engine.begin() as connection:
            if idempotency_key:
                existing = connection.execute(
                    text("SELECT job_id FROM agent_jobs WHERE idempotency_key = :key"),
                    {"key": idempotency_key},
                ).scalar_one_or_none()
                if existing is not None:
                    return int(existing)
            result = connection.execute(
                text(
                    """
                    INSERT INTO agent_jobs (
                        mission_id, job_type, job_payload, job_status,
                        idempotency_key, available_at
                    ) VALUES (
                        :mission_id, :job_type, :payload, 'READY',
                        :idempotency_key, :available_at
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "job_type": job_type,
                    "payload": json.dumps(payload or {}, ensure_ascii=False),
                    "idempotency_key": idempotency_key,
                    "available_at": datetime.now(),
                },
            )
            return int(result.lastrowid)

    def get_by_idempotency(self, key: str) -> dict[str, Any] | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT j.job_id, j.job_status, j.job_payload, m.mission_no,
                           m.mission_id
                    FROM agent_jobs j
                    JOIN missions m ON m.mission_id = j.mission_id
                    WHERE j.idempotency_key = :key
                    """
                ),
                {"key": key},
            ).mappings().one_or_none()
        if row is None:
            return None
        result = dict(row)
        if isinstance(result["job_payload"], str):
            result["job_payload"] = json.loads(result["job_payload"])
        return result

    def mark_running(self, job_id: int, worker_id: str, lease_seconds: int = 180) -> None:
        now = datetime.now()
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE agent_jobs
                    SET job_status = 'RUNNING', claimed_by = :worker_id,
                        heartbeat_at = :now, lease_expires_at = :lease_expires,
                        attempt_count = attempt_count + 1
                    WHERE job_id = :job_id
                      AND job_status IN ('READY', 'RETRY', 'RUNNING')
                    """
                ),
                {
                    "job_id": job_id,
                    "worker_id": worker_id,
                    "now": now,
                    "lease_expires": now + timedelta(seconds=lease_seconds),
                },
            )

    def claim_next(self, worker_id: str, lease_seconds: int = 180) -> dict[str, Any] | None:
        now = datetime.now()
        with self.engine.begin() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT job_id, mission_id, job_type, job_payload
                    FROM agent_jobs
                    WHERE available_at <= :now
                      AND cancel_requested_at IS NULL
                      AND (
                        job_status IN ('READY', 'RETRY')
                        OR (job_status = 'RUNNING' AND lease_expires_at < :now)
                      )
                    ORDER BY job_id
                    LIMIT 1 FOR UPDATE SKIP LOCKED
                    """
                ),
                {"now": now},
            ).mappings().one_or_none()
            if row is None:
                return None
            connection.execute(
                text(
                    """
                    UPDATE agent_jobs
                    SET job_status = 'RUNNING', claimed_by = :worker_id,
                        heartbeat_at = :now, lease_expires_at = :lease_expires,
                        attempt_count = attempt_count + 1
                    WHERE job_id = :job_id
                    """
                ),
                {
                    "job_id": row["job_id"],
                    "worker_id": worker_id,
                    "now": now,
                    "lease_expires": now + timedelta(seconds=lease_seconds),
                },
            )
        result = dict(row)
        if isinstance(result["job_payload"], str):
            result["job_payload"] = json.loads(result["job_payload"])
        return result

    def heartbeat(self, job_id: int, worker_id: str, lease_seconds: int = 180) -> None:
        now = datetime.now()
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE agent_jobs
                    SET heartbeat_at = :now, lease_expires_at = :lease_expires
                    WHERE job_id = :job_id AND claimed_by = :worker_id
                      AND job_status = 'RUNNING'
                    """
                ),
                {
                    "job_id": job_id,
                    "worker_id": worker_id,
                    "now": now,
                    "lease_expires": now + timedelta(seconds=lease_seconds),
                },
            )

    def finish_job(self, job_id: int, status: str, error: str | None = None) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE agent_jobs
                    SET job_status = :status, last_error = :error,
                        lease_expires_at = NULL, heartbeat_at = :now
                    WHERE job_id = :job_id
                    """
                ),
                {"job_id": job_id, "status": status, "error": error, "now": datetime.now()},
            )

    def fail_or_retry(self, job_id: int, error: Exception) -> str:
        with self.engine.begin() as connection:
            row = connection.execute(
                text("SELECT attempt_count, max_attempts FROM agent_jobs WHERE job_id = :job_id FOR UPDATE"),
                {"job_id": job_id},
            ).mappings().one()
            retry = int(row["attempt_count"]) < int(row["max_attempts"])
            status = "RETRY" if retry else "FAILED"
            connection.execute(
                text(
                    """
                    UPDATE agent_jobs SET job_status = :status,
                        available_at = :available_at, last_error = :error,
                        claimed_by = NULL, lease_expires_at = NULL
                    WHERE job_id = :job_id
                    """
                ),
                {
                    "job_id": job_id,
                    "status": status,
                    "available_at": datetime.now() + timedelta(seconds=5),
                    "error": f"{type(error).__name__}: {error}"[:1000],
                },
            )
        return status

    def request_cancel(self, mission_id: int) -> bool:
        now = datetime.now()
        with self.engine.begin() as connection:
            result = connection.execute(
                text(
                    """
                    UPDATE agent_jobs SET cancel_requested_at = :now,
                        job_status = CASE WHEN job_status IN ('READY', 'RETRY')
                                          THEN 'CANCELLED' ELSE job_status END
                    WHERE mission_id = :mission_id
                      AND job_status IN ('READY', 'RETRY', 'RUNNING')
                    """
                ),
                {"mission_id": mission_id, "now": now},
            )
            connection.execute(
                text(
                    """
                    UPDATE missions SET mission_status = 'CANCELLED', completed_at = :now
                    WHERE mission_id = :mission_id
                      AND mission_status IN ('PLANNING', 'INVESTIGATING')
                    """
                ),
                {"mission_id": mission_id, "now": now},
            )
        return bool(result.rowcount)

    def raise_if_cancelled(self, mission_id: int) -> None:
        with self.engine.connect() as connection:
            cancelled = connection.execute(
                text(
                    "SELECT COUNT(*) FROM agent_jobs WHERE mission_id = :mission_id "
                    "AND cancel_requested_at IS NOT NULL"
                ),
                {"mission_id": mission_id},
            ).scalar_one()
        if cancelled:
            raise MissionCancelled("Mission cancellation was requested")

    def get_runtime(self, mission_no: str) -> MissionRuntimeView | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT j.job_id, m.mission_no, j.job_type, j.job_status,
                           j.claimed_by, j.lease_expires_at, j.heartbeat_at,
                           j.cancel_requested_at, j.attempt_count, j.max_attempts,
                           j.last_error,
                           (SELECT c.node_name FROM agent_checkpoints c
                            WHERE c.mission_id = m.mission_id
                            ORDER BY c.checkpoint_id DESC LIMIT 1) AS latest_checkpoint_node,
                           (SELECT c.created_at FROM agent_checkpoints c
                            WHERE c.mission_id = m.mission_id
                            ORDER BY c.checkpoint_id DESC LIMIT 1) AS latest_checkpoint_at
                    FROM agent_jobs j
                    JOIN missions m ON m.mission_id = j.mission_id
                    WHERE m.mission_no = :mission_no
                    ORDER BY j.job_id DESC LIMIT 1
                    """
                ),
                {"mission_no": mission_no},
            ).mappings().one_or_none()
        return MissionRuntimeView.model_validate(row) if row is not None else None

    def save_checkpoint(
        self,
        mission_id: int,
        agent_run_id: int | None,
        node_name: str,
        state: dict[str, Any],
    ) -> None:
        safe_state = {
            key: value
            for key, value in state.items()
            if key not in {"started_monotonic"}
        }
        payload = json.dumps(safe_state, ensure_ascii=False, sort_keys=True, default=_json_default)
        digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
        with self.engine.begin() as connection:
            sequence = int(
                connection.execute(
                    text(
                        "SELECT COALESCE(MAX(sequence_no), 0) + 1 FROM agent_checkpoints "
                        "WHERE mission_id = :mission_id AND agent_run_id <=> :agent_run_id"
                    ),
                    {"mission_id": mission_id, "agent_run_id": agent_run_id},
                ).scalar_one()
            )
            connection.execute(
                text(
                    """
                    INSERT INTO agent_checkpoints (
                        mission_id, agent_run_id, node_name, sequence_no,
                        state_payload, state_hash
                    ) VALUES (
                        :mission_id, :agent_run_id, :node_name, :sequence_no,
                        :payload, :digest
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "agent_run_id": agent_run_id,
                    "node_name": node_name,
                    "sequence_no": sequence,
                    "payload": payload,
                    "digest": digest,
                },
            )

    def latest_checkpoint(self, mission_id: int) -> dict[str, Any] | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT node_name, state_payload, created_at
                    FROM agent_checkpoints
                    WHERE mission_id = :mission_id
                    ORDER BY checkpoint_id DESC LIMIT 1
                    """
                ),
                {"mission_id": mission_id},
            ).mappings().one_or_none()
        if row is None:
            return None
        payload = row["state_payload"]
        return {
            "node_name": str(row["node_name"]),
            "state": json.loads(payload) if isinstance(payload, str) else payload,
            "created_at": row["created_at"],
        }

    def save_eval(self, mission_id: int, agent_run_id: int, metrics: dict[str, Any]) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO agent_eval_results (
                        mission_id, agent_run_id, task_success, evidence_coverage,
                        unsupported_claim_count, tool_repeat_rate, plan_alignment_rate,
                        fallback_used, model_call_count, total_latency_ms,
                        token_count, terminal_reason
                    ) VALUES (
                        :mission_id, :agent_run_id, :task_success, :evidence_coverage,
                        :unsupported_claim_count, :tool_repeat_rate, :plan_alignment_rate,
                        :fallback_used, :model_call_count, :total_latency_ms,
                        :token_count, :terminal_reason
                    ) ON DUPLICATE KEY UPDATE
                        task_success = VALUES(task_success),
                        evidence_coverage = VALUES(evidence_coverage),
                        unsupported_claim_count = VALUES(unsupported_claim_count),
                        tool_repeat_rate = VALUES(tool_repeat_rate),
                        plan_alignment_rate = VALUES(plan_alignment_rate),
                        fallback_used = VALUES(fallback_used),
                        model_call_count = VALUES(model_call_count),
                        total_latency_ms = VALUES(total_latency_ms),
                        token_count = VALUES(token_count),
                        terminal_reason = VALUES(terminal_reason)
                    """
                ),
                {"mission_id": mission_id, "agent_run_id": agent_run_id, **metrics},
            )

    def quality_summary(self, limit: int) -> AgentQualitySummary:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT COUNT(*) AS evaluated_runs,
                           COALESCE(AVG(task_success), 0) AS task_success_rate,
                           COALESCE(AVG(evidence_coverage), 0) AS evidence_coverage_rate,
                           COALESCE(AVG(plan_alignment_rate), 0) AS plan_alignment_rate,
                           COALESCE(AVG(fallback_used), 0) AS fallback_rate,
                           COALESCE(AVG(total_latency_ms), 0) AS average_latency_ms,
                           COALESCE(AVG(token_count), 0) AS average_token_count
                    FROM (
                        SELECT * FROM agent_eval_results
                        ORDER BY eval_result_id DESC LIMIT :limit
                    ) recent
                    """
                ),
                {"limit": limit},
            ).mappings().one()
        return AgentQualitySummary(
            evaluated_runs=int(row["evaluated_runs"]),
            task_success_rate=float(row["task_success_rate"]),
            evidence_coverage_rate=float(row["evidence_coverage_rate"]),
            plan_alignment_rate=float(row["plan_alignment_rate"]),
            fallback_rate=float(row["fallback_rate"]),
            average_latency_ms=int(row["average_latency_ms"]),
            average_token_count=int(row["average_token_count"]),
        )
