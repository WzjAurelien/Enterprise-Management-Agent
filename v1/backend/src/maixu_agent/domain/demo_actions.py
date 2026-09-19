from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from maixu_agent.domain.decisioning import ProposedActionType, ReviewDecision, RiskLevel


class DemoActionStatus(str, Enum):
    PENDING_APPROVAL = "PENDING_APPROVAL"
    APPROVED = "APPROVED"
    EXECUTED = "EXECUTED"
    VERIFIED = "VERIFIED"
    VERIFICATION_FAILED = "VERIFICATION_FAILED"
    REJECTED = "REJECTED"


class DemoApprovalDecision(str, Enum):
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class DemoActionCreateRequest(BaseModel):
    """Select one Agent-proposed action and bind it to a concrete demo target."""

    model_config = ConfigDict(extra="forbid")

    solution_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    action_index: int = Field(ge=0, le=7)
    production_batch_no: str = Field(min_length=3, max_length=50)


class DemoActionApprovalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approver_employee_code: str = Field(min_length=2, max_length=32)
    decision: DemoApprovalDecision
    comments: str | None = Field(default=None, max_length=500)


class DemoActionApproval(BaseModel):
    approval_id: int
    approver_employee_code: str
    approver_name: str
    approver_role: str
    approver_department: str
    decision: DemoApprovalDecision
    comments: str | None = None
    decided_at: datetime


class DemoActionRun(BaseModel):
    action_id: int
    action_no: str
    mission_no: str
    action_type: ProposedActionType
    action_title: str
    target_type: str
    target_reference: str
    evidence_numbers: list[str]
    risk_level: RiskLevel
    review_decision: ReviewDecision
    required_approvals: int = Field(ge=0, le=2)
    approval_count: int = Field(ge=0)
    action_status: DemoActionStatus
    before_snapshot: dict[str, Any] | None = None
    after_snapshot: dict[str, Any] | None = None
    verification_snapshot: dict[str, Any] | None = None
    execute_idempotency_key: str | None = None
    created_at: datetime
    updated_at: datetime
    executed_at: datetime | None = None
    verified_at: datetime | None = None
    approvals: list[DemoActionApproval] = Field(default_factory=list)


class DemoActionListResponse(BaseModel):
    mission_no: str
    items: list[DemoActionRun]
