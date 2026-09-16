from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from maixu_agent.domain.agent import EvidenceValidation, GroundedAnswer
from maixu_agent.domain.decisioning import SolutionPortfolio, SolutionRiskAssessment


class AssistantAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=5000)
    session_id: str | None = Field(default=None, max_length=50)


class ConversationMessage(BaseModel):
    message_id: int
    turn_no: int
    role: str
    content: str
    mission_no: str | None = None
    evidence_refs: list[str] = Field(default_factory=list)
    created_at: datetime


class ConversationSession(BaseModel):
    session_id: str
    title: str
    status: str
    turn_count: int
    created_at: datetime
    updated_at: datetime
    messages: list[ConversationMessage] = Field(default_factory=list)


class ConversationSessionSummary(BaseModel):
    session_id: str
    title: str
    status: str
    turn_count: int
    created_at: datetime
    updated_at: datetime


class ConversationListResponse(BaseModel):
    items: list[ConversationSessionSummary]
    next_cursor: int | None = None


class AssistantAskResponse(BaseModel):
    session_id: str
    turn_no: int
    mission_no: str
    run_status: str
    provider_name: str
    model_name: str
    validation: EvidenceValidation
    answer: GroundedAnswer
    solution_portfolio: SolutionPortfolio | None = None
    risk_assessments: list[SolutionRiskAssessment] = Field(default_factory=list)
