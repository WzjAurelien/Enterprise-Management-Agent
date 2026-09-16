from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from maixu_agent.domain.missions import BusinessConstraint, SuccessCriterion
from maixu_agent.domain.decisioning import SolutionPortfolio, SolutionRiskAssessment


class PlanStepType(str, Enum):
    QUERY = "QUERY"
    CALCULATE = "CALCULATE"
    DECIDE = "DECIDE"
    APPROVE = "APPROVE"
    EXECUTE = "EXECUTE"
    VERIFY = "VERIFY"
    REPORT = "REPORT"


class NextActionType(str, Enum):
    CALL_TOOL = "CALL_TOOL"
    FINISH = "FINISH"
    REPLAN = "REPLAN"


class GoalSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    objective: str = Field(min_length=1, max_length=1000)
    constraints: list[BusinessConstraint]
    success_criteria: list[SuccessCriterion] = Field(min_length=1)
    related_entities: list[str] = Field(default_factory=list)
    ambiguities: list[str] = Field(default_factory=list)


class AgentPlanStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    step_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    step_type: PlanStepType
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=1000)
    depends_on: list[str] = Field(default_factory=list)
    tool_name: str | None = Field(default=None, max_length=100)
    tool_input: dict[str, Any] | None = None
    expected_output: dict[str, Any] = Field(default_factory=dict)


class AgentPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=2000)
    change_reason: str | None = Field(default=None, max_length=500)
    steps: list[AgentPlanStep] = Field(min_length=1, max_length=12)


class NextActionDecision(BaseModel):
    # Some OpenAI-compatible providers append harmless metadata fields even
    # when given a strict JSON schema. The executable fields remain validated.
    model_config = ConfigDict(extra="ignore")

    action: NextActionType
    rationale: str = Field(min_length=1, max_length=1000)
    tool_name: str | None = Field(default=None, max_length=100)
    tool_input: dict[str, Any] | None = None

    @model_validator(mode="after")
    def validate_action_payload(self) -> "NextActionDecision":
        if self.action == NextActionType.CALL_TOOL:
            if not self.tool_name or self.tool_input is None:
                raise ValueError("CALL_TOOL requires tool_name and tool_input")
        elif self.tool_name is not None or self.tool_input is not None:
            raise ValueError("FINISH and REPLAN cannot include a tool call")
        return self


class ToolObservation(BaseModel):
    step_key: str
    tool_name: str
    invocation_no: str
    output: dict[str, Any]


class EvidenceValidation(BaseModel):
    passed: bool
    evidence_coverage: float = Field(ge=0, le=1)
    supported_claims: int = Field(ge=0)
    total_claims: int = Field(ge=0)
    missing_items: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)


class GroundedFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    domain: str = Field(min_length=1, max_length=40)
    severity: str = Field(pattern=r"^(INFO|LOW|MEDIUM|HIGH|CRITICAL)$")
    statement: str = Field(min_length=1, max_length=1000)
    evidence_numbers: list[str] = Field(min_length=1)
    recommended_action: str = Field(min_length=1, max_length=1000)


class GroundedAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=2000)
    findings: list[GroundedFinding] = Field(default_factory=list, max_length=20)
    data_gaps: list[str] = Field(default_factory=list, max_length=20)
    next_questions: list[str] = Field(default_factory=list, max_length=10)


class AgentInvestigationResult(BaseModel):
    mission_no: str
    run_status: str
    agent_mode: str
    provider_name: str
    model_name: str
    plan_version: int
    goal_spec: GoalSpec
    plan: AgentPlan
    observations: list[ToolObservation]
    validation: EvidenceValidation
    answer: GroundedAnswer
    solution_portfolio: SolutionPortfolio | None = None
    risk_assessments: list[SolutionRiskAssessment] = Field(default_factory=list)
