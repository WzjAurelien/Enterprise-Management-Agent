import hashlib
import json
from collections.abc import Callable
from typing import Any

from apscheduler.schedulers.background import BackgroundScheduler

from maixu_agent.domain.decisioning import (
    MonitoringJobConfig,
    MonitoringRunResult,
    MonitoringRunStatus,
)
from maixu_agent.infrastructure.monitoring_repository import MonitoringRepository


class MonitoringScheduler:
    def __init__(
        self,
        repository: MonitoringRepository,
        runner: Callable[[MonitoringJobConfig], MonitoringRunResult],
    ) -> None:
        self.repository = repository
        self.runner = runner
        self.scheduler = BackgroundScheduler(timezone="Asia/Shanghai")

    def start(self, config: MonitoringJobConfig) -> None:
        self.scheduler.start()
        self.configure(config)

    def shutdown(self) -> None:
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)

    def configure(self, config: MonitoringJobConfig) -> None:
        self.scheduler.remove_all_jobs()
        if not config.enabled:
            self.repository.mark_scheduled(None)
            return
        job = self.scheduler.add_job(
            self._run_once,
            trigger="interval",
            minutes=config.interval_minutes,
            id=config.job_key,
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.repository.mark_scheduled(job.next_run_time)

    def run_now(self) -> MonitoringRunResult:
        return self._run_once()

    def _run_once(self) -> MonitoringRunResult:
        config = self.repository.get()
        monitoring_run_id = self.repository.mark_running()
        try:
            outcome = self.runner(config)
            self.repository.mark_completed(monitoring_run_id, outcome)
            job = self.scheduler.get_job(config.job_key)
            self.repository.mark_scheduled(
                job.next_run_time if job is not None else None
            )
            return outcome
        except Exception as exc:
            # 失败原因已经通过 mark_failed 落库（monitoring_runs.error_message）。
            # 这里不再向上抛：巡查是"附加动作"，它失败不应该抹掉调用方已经完成的工作。
            # 真实现象：演示沙盒推进日期成功、随后自动巡查时模型账户余额不足（402），
            # 异常一路冒到接口层变成 500，客户看到"推进失败"，其实日期已经推进了。
            self.repository.mark_failed(monitoring_run_id, exc)
            return MonitoringRunResult(
                status=MonitoringRunStatus.FAILED,
                mission_no=None,
                anomaly_count=0,
                agent_triggered=False,
                anomaly_fingerprint=config.last_anomaly_fingerprint or "",
                error_message=f"{type(exc).__name__}: {exc}"[:900],
            )


def anomaly_fingerprint(records: list[Any]) -> str:
    normalized = []
    for record in records:
        if hasattr(record, "model_dump"):
            payload = record.model_dump(mode="json")
        elif isinstance(record, dict):
            payload = record
        else:
            raise TypeError("Monitoring anomalies must be mappings or Pydantic models")
        normalized.append(payload)
    normalized.sort(key=lambda item: str(item.get("anomaly_key", "")))
    serialized = json.dumps(
        normalized,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()
