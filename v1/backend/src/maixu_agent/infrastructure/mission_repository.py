import json
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.missions import MissionCreate, MissionRead


def _decode_json(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


class MissionRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, mission: MissionCreate) -> MissionRead:
        now = datetime.now(timezone.utc)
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
        payload = dict(row)
        payload["objective"] = _decode_json(payload["objective"])
        payload["constraints"] = _decode_json(payload.pop("constraints_json"))
        payload["success_criteria"] = _decode_json(payload["success_criteria"])
        return MissionRead.model_validate(payload)
