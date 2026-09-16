from datetime import datetime
from decimal import Decimal
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ProposedActionType(str, Enum):
    REVIEW_ONLY = "REVIEW_ONLY"
    CONTACT_CUSTOMER = "CONTACT_CUSTOMER"
    REQUEST_PAYMENT = "REQUEST_PAYMENT"
    PRIORITIZE_EXPIRING_STOCK = "PRIORITIZE_EXPIRING_STOCK"
    CUSTOMER_NOTIFICATION_DRAFT = "CUSTOMER_NOTIFICATION_DRAFT"
    QUALITY_REINSPECTION_DRAFT = "QUALITY_REINSPECTION_DRAFT"
    PRODUCTION_PLAN_DRAFT = "PRODUCTION_PLAN_DRAFT"
    PARTIAL_FULFILLMENT_DRAFT = "PARTIAL_FULFILLMENT_DRAFT"
    WAREHOUSE_TRANSFER_DRAFT = "WAREHOUSE_TRANSFER_DRAFT"
    INVENTORY_HOLD_DRAFT = "INVENTORY_HOLD_DRAFT"


class ProposedAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action_type: ProposedActionType
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=1000)
    expected_effect: str = Field(min_length=1, max_length=1000)
    evidence_numbers: list[str] = Field(min_length=1, max_length=20)


class CandidateSolution(BaseModel):
    model_config = ConfigDict(extra="forbid")

    solution_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1, max_length=1500)
    actions: list[ProposedAction] = Field(min_length=1, max_length=8)
    advantages: list[str] = Field(min_length=1, max_length=10)
    tradeoffs: list[str] = Field(min_length=1, max_length=10)


class SolutionPortfolio(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidates: list[CandidateSolution] = Field(min_length=2, max_length=5)
    recommended_solution_key: str
    recommendation_reason: str = Field(min_length=1, max_length=1500)

    @model_validator(mode="after")
    def validate_recommendation(self) -> "SolutionPortfolio":
        keys = [candidate.solution_key for candidate in self.candidates]
        if len(keys) != len(set(keys)):
            raise ValueError("candidate solution keys must be unique")
        if self.recommended_solution_key not in keys:
            raise ValueError("recommended_solution_key must reference a candidate")
        return self


class RiskLevel(str, Enum):
    L0 = "L0"
    L1 = "L1"
    L2 = "L2"
    L3 = "L3"


class ReviewDecision(str, Enum):
    DRAFT_ONLY = "DRAFT_ONLY"
    REQUIRE_APPROVAL = "REQUIRE_APPROVAL"
    REQUIRE_DUAL_APPROVAL = "REQUIRE_DUAL_APPROVAL"
    DENY = "DENY"


class SolutionRiskAssessment(BaseModel):
    solution_key: str
    risk_level: RiskLevel
    risk_score: Decimal = Field(ge=0, le=1)
    financial_impact_score: Decimal = Field(ge=0, le=1)
    irreversibility_score: Decimal = Field(ge=0, le=1)
    permission_sensitivity_score: Decimal = Field(ge=0, le=1)
    data_confidence: Decimal = Field(ge=0, le=1)
    decision: ReviewDecision
    matched_rules: list[str]
    decision_reason: str


class ModelUsageSnapshot(BaseModel):
    model_call_count: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    model_latency_ms: int = Field(ge=0)
    estimated_cost: Decimal | None = Field(default=None, ge=0)


class ModelUsageRun(BaseModel):
    agent_run_id: int
    mission_no: str
    model_provider: str
    model_name: str
    run_status: str
    model_call_count: int
    input_tokens: int
    output_tokens: int
    model_latency_ms: int
    estimated_cost: Decimal | None
    started_at: datetime
    completed_at: datetime | None


class ModelUsageSummary(BaseModel):
    total_runs: int
    succeeded_runs: int
    total_model_calls: int
    total_input_tokens: int
    total_output_tokens: int
    total_model_latency_ms: int
    average_model_latency_ms: Decimal
    total_estimated_cost: Decimal | None
    recent_runs: list[ModelUsageRun]


class MonitoringRunStatus(str, Enum):
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    SKIPPED_NO_ANOMALIES = "SKIPPED_NO_ANOMALIES"
    SKIPPED_UNCHANGED = "SKIPPED_UNCHANGED"
    FAILED = "FAILED"


class MonitoringJobConfig(BaseModel):
    job_key: str
    enabled: bool
    interval_minutes: int = Field(ge=5, le=1440)
    lookback_days: int = Field(ge=1, le=90)
    last_run_at: datetime | None = None
    next_run_at: datetime | None = None
    last_status: str | None = None
    last_mission_no: str | None = None
    last_anomaly_fingerprint: str | None = None
    last_anomaly_count: int = Field(default=0, ge=0)
    consecutive_skips: int = Field(default=0, ge=0)
    last_error: str | None = None


class MonitoringJobUpdate(BaseModel):
    enabled: bool
    interval_minutes: int = Field(ge=5, le=1440)
    lookback_days: int = Field(ge=1, le=90)


class MonitoringRunResult(BaseModel):
    status: MonitoringRunStatus
    mission_no: str | None = None
    anomaly_count: int = Field(ge=0)
    agent_triggered: bool
    anomaly_fingerprint: str


class MonitoringRunRecord(MonitoringRunResult):
    anomaly_fingerprint: str | None = None
    monitoring_run_id: int
    job_key: str
    started_at: datetime
    completed_at: datetime | None = None
    error_message: str | None = None
