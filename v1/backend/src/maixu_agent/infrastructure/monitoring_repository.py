from datetime import datetime, timezone

from sqlalchemy import Engine, text

from maixu_agent.domain.decisioning import (
    MonitoringJobConfig,
    MonitoringJobUpdate,
    MonitoringRunRecord,
    MonitoringRunResult,
    MonitoringRunStatus,
)


OPERATING_SCAN_JOB_KEY = "operating_scan"


class MonitoringRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def ensure_default(
        self, enabled: bool, interval_minutes: int, lookback_days: int
    ) -> MonitoringJobConfig:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT IGNORE INTO monitoring_jobs (
                        job_key, enabled, interval_minutes, lookback_days
                    ) VALUES (
                        :job_key, :enabled, :interval_minutes, :lookback_days
                    )
                    """
                ),
                {
                    "job_key": OPERATING_SCAN_JOB_KEY,
                    "enabled": enabled,
                    "interval_minutes": interval_minutes,
                    "lookback_days": lookback_days,
                },
            )
        return self.get()

    def get(self) -> MonitoringJobConfig:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT job_key, enabled, interval_minutes, lookback_days,
                           last_run_at, next_run_at, last_status,
                           last_mission_no, last_anomaly_fingerprint,
                           last_anomaly_count, consecutive_skips, last_error
                    FROM monitoring_jobs
                    WHERE job_key = :job_key
                    """
                ),
                {"job_key": OPERATING_SCAN_JOB_KEY},
            ).mappings().one()
        return MonitoringJobConfig.model_validate(dict(row))

    def update(self, payload: MonitoringJobUpdate) -> MonitoringJobConfig:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE monitoring_jobs
                    SET enabled = :enabled,
                        interval_minutes = :interval_minutes,
                        lookback_days = :lookback_days,
                        next_run_at = NULL
                    WHERE job_key = :job_key
                    """
                ),
                {
                    "job_key": OPERATING_SCAN_JOB_KEY,
                    **payload.model_dump(),
                },
            )
        return self.get()

    def mark_scheduled(self, next_run_at: datetime | None) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE monitoring_jobs SET next_run_at = :next_run_at "
                    "WHERE job_key = :job_key"
                ),
                {"job_key": OPERATING_SCAN_JOB_KEY, "next_run_at": next_run_at},
            )

    def mark_running(self) -> int:
        started_at = datetime.now(timezone.utc)
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE monitoring_jobs
                    SET last_run_at = :last_run_at, last_status = 'RUNNING',
                        last_error = NULL
                    WHERE job_key = :job_key
                    """
                ),
                {
                    "job_key": OPERATING_SCAN_JOB_KEY,
                    "last_run_at": started_at,
                },
            )
            result = connection.execute(
                text(
                    """
                    INSERT INTO monitoring_runs (
                        job_key, run_status, started_at
                    ) VALUES (
                        :job_key, 'RUNNING', :started_at
                    )
                    """
                ),
                {"job_key": OPERATING_SCAN_JOB_KEY, "started_at": started_at},
            )
            return int(result.lastrowid)

    def mark_completed(
        self, monitoring_run_id: int, outcome: MonitoringRunResult
    ) -> None:
        completed_at = datetime.now(timezone.utc)
        skipped = outcome.status in {
            MonitoringRunStatus.SKIPPED_NO_ANOMALIES,
            MonitoringRunStatus.SKIPPED_UNCHANGED,
        }
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE monitoring_jobs
                    SET last_status = :last_status,
                        last_mission_no = :mission_no,
                        last_anomaly_fingerprint = :anomaly_fingerprint,
                        last_anomaly_count = :anomaly_count,
                        consecutive_skips = CASE
                            WHEN :skipped THEN consecutive_skips + 1 ELSE 0 END,
                        last_error = NULL
                    WHERE job_key = :job_key
                    """
                ),
                {
                    "job_key": OPERATING_SCAN_JOB_KEY,
                    "last_status": outcome.status.value,
                    "mission_no": outcome.mission_no,
                    "anomaly_fingerprint": outcome.anomaly_fingerprint,
                    "anomaly_count": outcome.anomaly_count,
                    "skipped": skipped,
                },
            )
            connection.execute(
                text(
                    """
                    UPDATE monitoring_runs
                    SET run_status = :run_status,
                        mission_no = :mission_no,
                        anomaly_count = :anomaly_count,
                        anomaly_fingerprint = :anomaly_fingerprint,
                        agent_triggered = :agent_triggered,
                        completed_at = :completed_at
                    WHERE monitoring_run_id = :monitoring_run_id
                    """
                ),
                {
                    "run_status": outcome.status.value,
                    "mission_no": outcome.mission_no,
                    "anomaly_count": outcome.anomaly_count,
                    "anomaly_fingerprint": outcome.anomaly_fingerprint,
                    "agent_triggered": outcome.agent_triggered,
                    "completed_at": completed_at,
                    "monitoring_run_id": monitoring_run_id,
                },
            )

    def mark_failed(self, monitoring_run_id: int, error: Exception) -> None:
        completed_at = datetime.now(timezone.utc)
        error_message = str(error)[:1000]
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE monitoring_jobs
                    SET last_status = 'FAILED', last_error = :last_error
                    WHERE job_key = :job_key
                    """
                ),
                {
                    "job_key": OPERATING_SCAN_JOB_KEY,
                    "last_error": error_message,
                },
            )
            connection.execute(
                text(
                    """
                    UPDATE monitoring_runs
                    SET run_status = 'FAILED', error_message = :error_message,
                        completed_at = :completed_at
                    WHERE monitoring_run_id = :monitoring_run_id
                    """
                ),
                {
                    "error_message": error_message,
                    "completed_at": completed_at,
                    "monitoring_run_id": monitoring_run_id,
                },
            )

    def list_runs(self, limit: int) -> list[MonitoringRunRecord]:
        with self.engine.connect() as connection:
            rows = connection.execute(
                text(
                    """
                    SELECT monitoring_run_id, job_key, run_status AS status,
                           mission_no, anomaly_count, agent_triggered,
                           anomaly_fingerprint, started_at, completed_at,
                           error_message
                    FROM monitoring_runs
                    WHERE job_key = :job_key
                    ORDER BY monitoring_run_id DESC
                    LIMIT :limit
                    """
                ),
                {"job_key": OPERATING_SCAN_JOB_KEY, "limit": limit},
            ).mappings().all()
        return [MonitoringRunRecord.model_validate(dict(row)) for row in rows]
