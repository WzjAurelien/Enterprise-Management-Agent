import argparse
import socket
import threading
import time
from uuid import uuid4

from maixu_agent.api.main import (
    finish_conversation_turn,
    investigate_mission,
)
from maixu_agent.config import get_settings
from maixu_agent.infrastructure.database import get_engine
from maixu_agent.infrastructure.mission_repository import MissionRepository
from maixu_agent.infrastructure.runtime_repository import MissionCancelled, RuntimeRepository


def _heartbeat(
    stop: threading.Event,
    repository: RuntimeRepository,
    job_id: int,
    worker_id: str,
    lease_seconds: int,
) -> None:
    while not stop.wait(max(lease_seconds // 3, 10)):
        repository.heartbeat(job_id, worker_id, lease_seconds)


def run_once(worker_id: str) -> bool:
    settings = get_settings()
    runtime = RuntimeRepository(get_engine())
    job = runtime.claim_next(worker_id, settings.agent_job_lease_seconds)
    if job is None:
        return False
    stop = threading.Event()
    heartbeat = threading.Thread(
        target=_heartbeat,
        args=(
            stop,
            runtime,
            int(job["job_id"]),
            worker_id,
            settings.agent_job_lease_seconds,
        ),
        daemon=True,
    )
    heartbeat.start()
    try:
        mission = MissionRepository(get_engine()).get_by_id(int(job["mission_id"]))
        if mission is None:
            raise RuntimeError("Queued mission no longer exists")
        result = investigate_mission(mission)
        payload = job.get("job_payload") or {}
        if payload.get("session_id") and payload.get("turn_no"):
            finish_conversation_turn(
                str(payload["session_id"]), int(payload["turn_no"]), mission, result
            )
        runtime.finish_job(int(job["job_id"]), "SUCCEEDED")
    except MissionCancelled:
        runtime.finish_job(int(job["job_id"]), "CANCELLED")
    except Exception as exc:  # noqa: BLE001 - worker owns retry policy
        runtime.fail_or_retry(int(job["job_id"]), exc)
    finally:
        stop.set()
        heartbeat.join(timeout=1)
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Maixu Agent MySQL queue worker")
    parser.add_argument("--once", action="store_true", help="process at most one job")
    parser.add_argument("--poll-seconds", type=float, default=2.0)
    args = parser.parse_args()
    worker_id = f"{socket.gethostname()}-{uuid4().hex[:8]}"
    while True:
        worked = run_once(worker_id)
        if args.once:
            return
        if not worked:
            time.sleep(max(args.poll_seconds, 0.2))


if __name__ == "__main__":
    main()
