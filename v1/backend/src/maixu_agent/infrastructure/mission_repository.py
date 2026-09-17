import json
from datetime import datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.frontend import MissionListResponse
from maixu_agent.domain.missions import (
    MissionCreate,
    MissionRead,
    MissionSource,
    MissionStatus,
)


def _decode_json(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


class MissionRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, mission: MissionCreate) -> MissionRead:
        now = datetime.now()
        mission_no = f"MSN-{now:%Y%m%d}-{uuid4().hex[:10].upper()}"
        values = {
            "mission_no": mission_no,
            "source_type": mission.source_type.value,
            "source_text": mission.source_text,
            "title": mission.title,
            "objective": json.dumps(mission.objective, ensure_ascii=False),
            "constraints_json": json.dumps(
                [item.model_dump(mode="json") for item in mission.constraints],
                ensure_ascii=False,
            ),
            "success_criteria": json.dumps(
                [item.model_dump(mode="json") for item in mission.success_criteria],
                ensure_ascii=False,
            ),
            "priority": mission.priority.value,
        }
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO missions (
                        mission_no, source_type, source_text, title, objective,
                        constraints_json, success_criteria, priority
                    ) VALUES (
                        :mission_no, :source_type, :source_text, :title, :objective,
                        :constraints_json, :success_criteria, :priority
                    )
                    """
                ),
                values,
            )
        created = self.get_by_no(mission_no)
        if created is None:
            raise RuntimeError("Mission was inserted but could not be read back")
        return created

    def get_by_no(self, mission_no: str) -> MissionRead | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT mission_id, mission_no, source_type, source_text, title,
                           objective, constraints_json, success_criteria, priority,
                           mission_status, current_plan_version, created_at, updated_at
                    FROM missions
                    WHERE mission_no = :mission_no
                    """
                ),
                {"mission_no": mission_no},
            ).mappings().one_or_none()
        if row is None:
            return None
        return self._to_mission(row)

    def get_by_id(self, mission_id: int) -> MissionRead | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT mission_id, mission_no, source_type, source_text, title,
                           objective, constraints_json, success_criteria, priority,
                           mission_status, current_plan_version, created_at, updated_at
                    FROM missions WHERE mission_id = :mission_id
                    """
                ),
                {"mission_id": mission_id},
            ).mappings().one_or_none()
        return self._to_mission(row) if row is not None else None

    def list_missions(
        self,
        *,
        mission_status: MissionStatus | None,
        source_type: MissionSource | None,
        limit: int,
        cursor: int | None,
    ) -> MissionListResponse:
        with self.engine.connect() as connection:
            rows = connection.execute(
                text(
                    """
                    SELECT mission_id, mission_no, source_type, source_text, title,
                           objective, constraints_json, success_criteria, priority,
                           mission_status, current_plan_version, created_at, updated_at
                    FROM missions
                    WHERE (:mission_status IS NULL
                           OR mission_status = :mission_status)
                      AND (:source_type IS NULL OR source_type = :source_type)
                      AND (:cursor IS NULL OR mission_id < :cursor)
                    ORDER BY mission_id DESC
                    LIMIT :limit
                    """
                ),
                {
                    "mission_status": mission_status.value
                    if mission_status is not None
                    else None,
                    "source_type": source_type.value
                    if source_type is not None
                    else None,
                    "cursor": cursor,
                    "limit": limit,
                },
            ).mappings().all()
        items = [self._to_mission(row) for row in rows]
        next_cursor = items[-1].mission_id if len(items) == limit else None
        return MissionListResponse(items=items, next_cursor=next_cursor)

    def mark_failed(self, mission_id: int, error: Exception) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE missions
                    SET mission_status = 'FAILED', completed_at = :completed_at
                    WHERE mission_id = :mission_id
                    """
                ),
                {
                    "mission_id": mission_id,
                    "completed_at": datetime.now(),
                },
            )

    def get_dashboard_data(self) -> dict[str, Any]:
        with self.engine.connect() as connection:
            status_rows = connection.execute(
                text(
                    "SELECT mission_status, COUNT(*) AS mission_count "
                    "FROM missions GROUP BY mission_status"
                )
            ).mappings().all()
            active_conversations = int(
                connection.execute(
                    text(
                        "SELECT COUNT(*) FROM conversation_sessions "
                        "WHERE session_status = 'ACTIVE'"
                    )
                ).scalar_one()
            )
            open_anomalies = int(
                connection.execute(
                    text(
                        "SELECT COUNT(*) FROM anomaly_events "
                        "WHERE event_status = 'OPEN'"
                    )
                ).scalar_one()
            )
            latest_row = connection.execute(
                text(
                    """
                    SELECT mission_id, mission_no, source_type, source_text, title,
                           objective, constraints_json, success_criteria, priority,
                           mission_status, current_plan_version, created_at, updated_at
                    FROM missions ORDER BY mission_id DESC LIMIT 1
                    """
                )
            ).mappings().one_or_none()
        counts = {
            str(row["mission_status"]): int(row["mission_count"])
            for row in status_rows
        }
        return {
            "total_missions": sum(counts.values()),
            "mission_status_counts": counts,
            "active_conversations": active_conversations,
            "open_anomalies": open_anomalies,
            "latest_mission": self._to_mission(latest_row)
            if latest_row is not None
            else None,
        }

    @staticmethod
    def _to_mission(row: Any) -> MissionRead:
        payload = dict(row)
        payload["objective"] = _decode_json(payload["objective"])
        payload["constraints"] = _decode_json(payload.pop("constraints_json"))
        payload["success_criteria"] = _decode_json(payload["success_criteria"])
        return MissionRead.model_validate(payload)
