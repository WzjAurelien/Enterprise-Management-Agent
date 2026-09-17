from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class MissionRuntimeView(BaseModel):
    job_id: int
    mission_no: str
    job_type: str
    job_status: str
    claimed_by: str | None = None
    lease_expires_at: datetime | None = None
    heartbeat_at: datetime | None = None
    cancel_requested_at: datetime | None = None
    attempt_count: int = 0
    max_attempts: int = 3
    last_error: str | None = None
    latest_checkpoint_node: str | None = None
    latest_checkpoint_at: datetime | None = None


class AgentQualitySummary(BaseModel):
    evaluated_runs: int = 0
    task_success_rate: float = Field(ge=0, le=1)
    evidence_coverage_rate: float = Field(ge=0, le=1)
    plan_alignment_rate: float = Field(ge=0, le=1)
    fallback_rate: float = Field(ge=0, le=1)
    average_latency_ms: int = Field(ge=0)
    average_token_count: int = Field(ge=0)


class MemoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    memory_id: int
    key: str = Field(min_length=1, max_length=120)
    memory_type: Literal["POLICY", "DEFINITION", "PREFERENCE", "CASE"]
    scope_key: str = Field(default="company", min_length=1, max_length=120)
    domain_name: str | None = Field(default=None, max_length=60)
    entity_type: str | None = Field(default=None, max_length=60)
    entity_id: str | None = Field(default=None, max_length=120)
    content: dict[str, Any]
    source_type: Literal["FILE"] = "FILE"
    source_reference: str | None = Field(default=None, max_length=160)
    approval_status: Literal["APPROVED"] = "APPROVED"
    valid_from: datetime
    valid_until: datetime | None = None
    created_at: datetime


class CaseMemoryItem(BaseModel):
    case_id: str
    mission_no: str
    question: str
    domains: list[str] = Field(default_factory=list)
    entities: list[str] = Field(default_factory=list)
    summary: str
    findings: list[str] = Field(default_factory=list)
    recommended_solution: str | None = None
    evidence_numbers: list[str] = Field(default_factory=list)
    outcome_status: Literal[
        "UNVERIFIED", "VERIFIED_SUCCESS", "VERIFIED_FAILED", "PARTIAL"
    ] = "UNVERIFIED"
    created_at: datetime
    last_used_at: datetime | None = None
    use_count: int = 0


class CaseMemoryMatch(BaseModel):
    case: CaseMemoryItem
    similarity: float = Field(ge=0, le=1)
    match_reasons: list[str] = Field(default_factory=list)


class DemoSandboxState(BaseModel):
    sandbox_key: str
    enabled: bool
    simulation_date: date
    baseline_date: date
    scenario_seed: int
    last_advanced_at: datetime | None = None


class DemoAdvanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: Literal[1, 7, 30] = 1
    run_monitoring: bool = True


class DemoAdvanceResult(BaseModel):
    advance_run_id: int
    from_date: date
    to_date: date
    days_advanced: int
    generated_counts: dict[str, int]
    anomaly_fingerprint_before: str | None = None
    anomaly_fingerprint_after: str | None = None
    monitoring_triggered: bool = False
    monitoring_status: str | None = None
    mission_no: str | None = None
    # 巡查失败不影响日期推进的结果；这里带出原因，界面据此提示而不是报"推进失败"
    monitoring_error: str | None = None


class DemoResetResult(BaseModel):
    simulation_date: date
    deleted_records: dict[str, int]
