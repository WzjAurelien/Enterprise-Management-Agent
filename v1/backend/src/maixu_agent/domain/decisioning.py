from datetime import datetime
from decimal import Decimal
from enum import Enum
import re
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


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
    # 契约规则见 domain/agent.py：模型产出的对象只忽略多余字段，不用 forbid 卡住。
    # extra="forbid" 只用于我们自己构造或对外接收的对象（见 MonitoringJobUpdate）。
    model_config = ConfigDict(extra="ignore")

    action_type: ProposedActionType
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=1000)
    expected_effect: str = Field(min_length=1, max_length=1000)
    evidence_numbers: list[str] = Field(min_length=1, max_length=20)

    @field_validator("action_type", mode="before")
    @classmethod
    def coerce_action_type(cls, value: Any) -> Any:
        """把模型给出的近似动作类型归一化到合法枚举。

        真实现象：模型会写 "INVENTORY_HOLD"、"inventory_hold_draft"、
        "WAREHOUSE_TRANSFER" 这类变体。语义明确，但直接拒绝会让整次调查失败。
        处理方式：大小写折叠 + 常见别名映射 + 自动补 _DRAFT 后缀。

        注意：入参可能是枚举成员本身（我们自己的代码与降级路径会这样传）。
        Python 3.11+ 里 str(enum_member) 得到 "ProposedActionType.XXX" 而不是值，
        因此必须先取出底层 value，否则会把合法动作误判成无法识别。
        """
        raw = value.value if isinstance(value, ProposedActionType) else value
        normalized = str(raw).strip().upper().replace(" ", "_").replace("-", "_")
        if not normalized:
            return ProposedActionType.REVIEW_ONLY.value
        if normalized in ProposedActionType.__members__:
            return normalized
        aliases = {
            "REVIEW": "REVIEW_ONLY",
            "REVIEW_AND_COORDINATE": "REVIEW_ONLY",
            "CONTACT": "CONTACT_CUSTOMER",
            "CUSTOMER_CONTACT": "CONTACT_CUSTOMER",
            "COLLECTION_REQUEST": "REQUEST_PAYMENT",
            "PAYMENT_REQUEST": "REQUEST_PAYMENT",
            "PRIORITIZE_EXPIRING": "PRIORITIZE_EXPIRING_STOCK",
            "EXPIRING_STOCK_FIRST": "PRIORITIZE_EXPIRING_STOCK",
            "EXPIRY_DISPOSAL": "PRIORITIZE_EXPIRING_STOCK",
            "WAREHOUSE_TRANSFER": "WAREHOUSE_TRANSFER_DRAFT",
            "INVENTORY_TRANSFER": "WAREHOUSE_TRANSFER_DRAFT",
            "INVENTORY_HOLD": "INVENTORY_HOLD_DRAFT",
            "BATCH_HOLD": "INVENTORY_HOLD_DRAFT",
            "QUALITY_REINSPECTION": "QUALITY_REINSPECTION_DRAFT",
            "PRODUCTION_PLAN": "PRODUCTION_PLAN_DRAFT",
            "PARTIAL_FULFILLMENT": "PARTIAL_FULFILLMENT_DRAFT",
            "CUSTOMER_NOTIFICATION": "CUSTOMER_NOTIFICATION_DRAFT",
        }
        if normalized in aliases:
            return aliases[normalized]
        if f"{normalized}_DRAFT" in ProposedActionType.__members__:
            return f"{normalized}_DRAFT"
        # 无法识别时退化为只读复核：语义最保守，不会伪造业务承诺
        return ProposedActionType.REVIEW_ONLY.value


class CandidateSolution(BaseModel):
    model_config = ConfigDict(extra="ignore")

    solution_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1, max_length=1500)
    actions: list[ProposedAction] = Field(min_length=1, max_length=8)
    advantages: list[str] = Field(min_length=1, max_length=10)
    tradeoffs: list[str] = Field(min_length=1, max_length=10)

    @field_validator("solution_key", mode="before")
    @classmethod
    def normalize_solution_key(cls, value: Any) -> Any:
        """solution_key 只是标识符，模型写成大写、带空格或中文都很常见。"""
        normalized = re.sub(r"[^a-z0-9_]+", "_", str(value).strip().lower()).strip("_")
        if not normalized or not normalized[0].isalpha():
            normalized = f"plan_{normalized}" if normalized else "plan_default"
        return normalized[:50]


class SolutionPortfolio(BaseModel):
    model_config = ConfigDict(extra="ignore")

    candidates: list[CandidateSolution] = Field(min_length=2, max_length=5)
    recommended_solution_key: str
    recommendation_reason: str = Field(min_length=1, max_length=1500)

    @field_validator("candidates", mode="before")
    @classmethod
    def truncate_extra_candidates(cls, value: Any) -> Any:
        """多给候选方案时截断，而不是整次调查失败（模型常给 4~6 个）。"""
        if not isinstance(value, list):
            return value
        return value[:5]

    @model_validator(mode="after")
    def validate_recommendation(self) -> "SolutionPortfolio":
        keys = [candidate.solution_key for candidate in self.candidates]
        if len(keys) != len(set(keys)):
            # 键重复只影响展示，去重保留第一个即可，不必作废整次调查
            deduped: list[CandidateSolution] = []
            seen: set[str] = set()
            for candidate in self.candidates:
                if candidate.solution_key in seen:
                    continue
                seen.add(candidate.solution_key)
                deduped.append(candidate)
            self.candidates = deduped
            keys = [candidate.solution_key for candidate in self.candidates]
        if self.recommended_solution_key not in keys:
            # 推荐键指向不存在的候选时退化为第一个候选，保留其余内容
            self.recommended_solution_key = keys[0]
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
