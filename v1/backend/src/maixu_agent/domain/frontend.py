from datetime import datetime
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, Field

from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.domain.decisioning import ModelUsageSummary, MonitoringJobConfig
from maixu_agent.domain.missions import MissionRead


class MissionListResponse(BaseModel):
    items: list[MissionRead]
    next_cursor: int | None = None


class AgentRunView(BaseModel):
    agent_run_id: int
    run_status: str
    provider_name: str
    model_name: str
    model_call_count: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    model_latency_ms: int = Field(ge=0)
    estimated_cost: Decimal | None = None
    error_message: str | None = None
    started_at: datetime
    completed_at: datetime | None = None
    result: AgentInvestigationResult | None = None


class MissionResultResponse(BaseModel):
    mission: MissionRead
    latest_run: AgentRunView | None = None


class TimelineEvent(BaseModel):
    event_id: str
    event_type: str
    title: str
    status: str | None = None
    occurred_at: datetime
    details: dict[str, Any] = Field(default_factory=dict)


class MissionTimelineResponse(BaseModel):
    mission_no: str
    events: list[TimelineEvent]


class EvidenceView(BaseModel):
    evidence_no: str
    evidence_type: str
    tool_name: str
    source_system: str
    source_reference: str
    observed_at: datetime
    confidence: Decimal
    evidence_payload: dict[str, Any]
    evidence_hash: str


class MissionEvidenceResponse(BaseModel):
    mission_no: str
    items: list[EvidenceView]


class AsyncMissionAccepted(BaseModel):
    mission_no: str
    mission_status: str
    status_url: str
    result_url: str
    timeline_url: str


class AsyncAssistantAccepted(AsyncMissionAccepted):
    session_id: str
    turn_no: int


class ApiErrorResponse(BaseModel):
    error_code: str
    message: str
    retryable: bool = False
    mission_no: str | None = None
    details: Any | None = None


class DashboardSummary(BaseModel):
    total_missions: int = Field(ge=0)
    mission_status_counts: dict[str, int]
    active_conversations: int = Field(ge=0)
    open_anomalies: int = Field(ge=0)
    latest_mission: MissionRead | None = None
    monitoring: MonitoringJobConfig
    model_usage: ModelUsageSummary


class ToolCapability(BaseModel):
    name: str
    purpose: str
    input_schema: dict[str, str]


class SystemCapabilities(BaseModel):
    api_version: str
    agent_mode: str
    provider_name: str
    model_name: str
    tools: list[ToolCapability]
