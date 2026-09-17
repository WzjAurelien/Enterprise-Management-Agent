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
    owner_role: str | None = Field(
        default=None,
        max_length=255,
        description="Functional business role responsible for this step, in Chinese.",
    )
    time_window: str | None = Field(
        default=None,
        max_length=255,
        description="Concrete completion deadline or time window, in Chinese.",
    )
    completion_criteria: str | None = Field(
        default=None,
        max_length=1000,
        description="Observable condition that proves the step is complete, in Chinese.",
    )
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

    @model_validator(mode="after")
    def fill_operating_accountability(self) -> "ProposedAction":
        """旧结果和偶发缺字段的模型输出也必须具备可执行责任边界。"""
        owner_by_type = {
            ProposedActionType.REVIEW_ONLY: "对应业务负责人",
            ProposedActionType.CONTACT_CUSTOMER: "客户经理",
            ProposedActionType.REQUEST_PAYMENT: "财务与客户经理",
            ProposedActionType.PRIORITIZE_EXPIRING_STOCK: "仓储负责人",
            ProposedActionType.CUSTOMER_NOTIFICATION_DRAFT: "客户经理",
            ProposedActionType.QUALITY_REINSPECTION_DRAFT: "质量负责人",
            ProposedActionType.PRODUCTION_PLAN_DRAFT: "生产计划负责人",
            ProposedActionType.PARTIAL_FULFILLMENT_DRAFT: "销售运营负责人",
            ProposedActionType.WAREHOUSE_TRANSFER_DRAFT: "仓储负责人",
            ProposedActionType.INVENTORY_HOLD_DRAFT: "质量与仓储负责人",
        }
        completion_by_type = {
            ProposedActionType.REVIEW_ONLY: "已形成包含确认结论、数据缺口和责任人的复核记录",
            ProposedActionType.CONTACT_CUSTOMER: "已记录联系对象、沟通结论、承诺事项和下一次跟进时间",
            ProposedActionType.REQUEST_PAYMENT: "已列明逾期金额、催收责任人、承诺回款日和信用控制建议",
            ProposedActionType.PRIORITIZE_EXPIRING_STOCK: "已形成批次、数量、到期日、处置顺序和审批状态清单",
            ProposedActionType.CUSTOMER_NOTIFICATION_DRAFT: "通知对象、事实说明、预计时间和待确认承诺均已列明",
            ProposedActionType.QUALITY_REINSPECTION_DRAFT: "复检范围、项目、责任人、结果和放行条件均已列明",
            ProposedActionType.PRODUCTION_PLAN_DRAFT: "需求量、物料缺口、排产日期和责任人均已列明",
            ProposedActionType.PARTIAL_FULFILLMENT_DRAFT: "可交数量、缺口、分批日期和客户确认状态均已列明",
            ProposedActionType.WAREHOUSE_TRANSFER_DRAFT: "调出批次、数量、调入地点、责任人和审批状态均已列明",
            ProposedActionType.INVENTORY_HOLD_DRAFT: "冻结批次、数量、原因、责任人和解除条件均已列明",
        }
        if not self.owner_role:
            self.owner_role = owner_by_type[self.action_type]
        if not self.time_window:
            self.time_window = "今日内"
        if not self.completion_criteria:
            self.completion_criteria = completion_by_type[self.action_type]
        return self


class CandidateSolution(BaseModel):
    model_config = ConfigDict(extra="ignore")

    solution_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1, max_length=1500)
    actions: list[ProposedAction] = Field(min_length=1, max_length=8)
    advantages: list[str] = Field(min_length=1, max_length=10)
    tradeoffs: list[str] = Field(min_length=1, max_length=10)

    @field_validator("actions", "advantages", "tradeoffs", mode="before")
    @classmethod
    def keep_candidate_concise(cls, value: Any, info: Any) -> Any:
        if not isinstance(value, list):
            return value
        limits = {"actions": 3, "advantages": 3, "tradeoffs": 3}
        return value[: limits.get(getattr(info, "field_name", ""), len(value))]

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
        return value[:3]

    @model_validator(mode="after")
    def validate_recommendation(self) -> "SolutionPortfolio":
        keys = [candidate.solution_key for candidate in self.candidates]
        if len(keys) != len(set(keys)):
            # Preserve the promised candidate count: rename duplicate identifiers instead
            # of silently collapsing a multi-option comparison into a single option.
            seen: dict[str, int] = {}
            renamed: list[CandidateSolution] = []
            for candidate in self.candidates:
                base = candidate.solution_key
                occurrence = seen.get(base, 0) + 1
                seen[base] = occurrence
                if occurrence > 1:
                    suffix = f"_{occurrence}"
                    candidate = candidate.model_copy(
                        update={"solution_key": f"{base[:50-len(suffix)]}{suffix}"}
                    )
                renamed.append(candidate)
            self.candidates = renamed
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
    # 巡查失败（例如模型余额不足）时带出可读原因，便于界面提示与排错
    error_message: str | None = None


class MonitoringRunRecord(MonitoringRunResult):
    anomaly_fingerprint: str | None = None
    monitoring_run_id: int
    job_key: str
    started_at: datetime
    completed_at: datetime | None = None
    error_message: str | None = None
