from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class MissionSource(str, Enum):
    USER = "USER"
    MONITOR = "MONITOR"
    API = "API"


class MissionPriority(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class MissionStatus(str, Enum):
    PLANNING = "PLANNING"
    INVESTIGATING = "INVESTIGATING"
    ACTION_PENDING = "ACTION_PENDING"
    EXECUTING = "EXECUTING"
    VERIFYING = "VERIFYING"
    COMPLETED = "COMPLETED"
    PARTIAL = "PARTIAL"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class BusinessConstraint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(min_length=1, max_length=60)
    description: str = Field(min_length=1, max_length=500)
    constraint_type: str = Field(min_length=1, max_length=40)
    value: Any | None = None


class SuccessCriterion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(min_length=1, max_length=60)
    description: str = Field(min_length=1, max_length=500)
    metric: str = Field(min_length=1, max_length=100)
    operator: str = Field(pattern=r"^(EQ|NE|GT|GTE|LT|LTE)$")
    target: Any


class MissionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_type: MissionSource = MissionSource.USER
    source_text: str = Field(min_length=10, max_length=5000)
    title: str = Field(min_length=3, max_length=255)
    objective: dict[str, Any]
    constraints: list[BusinessConstraint] = Field(default_factory=list)
    success_criteria: list[SuccessCriterion] = Field(min_length=1)
    priority: MissionPriority = MissionPriority.MEDIUM


class MissionRead(BaseModel):
    mission_id: int
    mission_no: str
    source_type: MissionSource
    source_text: str
    title: str
    objective: dict[str, Any]
    constraints: list[BusinessConstraint]
    success_criteria: list[SuccessCriterion]
    priority: MissionPriority
    mission_status: MissionStatus
    current_plan_version: int
    created_at: datetime
    updated_at: datetime
