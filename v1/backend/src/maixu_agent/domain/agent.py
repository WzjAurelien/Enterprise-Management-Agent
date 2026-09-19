from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from maixu_agent.domain.missions import BusinessConstraint, SuccessCriterion
from maixu_agent.domain.decisioning import SolutionPortfolio, SolutionRiskAssessment
import json


SEVERITY_LEVELS = ("INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL")
# OpenAI 兼容模型经常用这些写法表达"没有严重程度"，它们都不是合法的严重度枚举值。
_SEVERITY_ALIASES = {
    "NONE": "INFO",
    "NULL": "INFO",
    "N/A": "INFO",
    "NA": "INFO",
    "UNKNOWN": "INFO",
    "MODERATE": "MEDIUM",
    "NORMAL": "LOW",
    "SEVERE": "CRITICAL",
    "URGENT": "CRITICAL",
}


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


class QuestionType(str, Enum):
    """问题的主要表达类型，用于路由、预算和回答组织。

    这是粗粒度主标签。一个问题可以同时包含查证、诊断和决策诉求，因此不能用
    question_type 单独决定是否生成候选方案；方案需求由 SolutionRequirement 表达。
    """

    # 查证：问事实与影响范围（哪些客户、多少库存、是否够用）
    LOOKUP = "LOOKUP"
    # 诊断：问原因、风险程度、趋势
    DIAGNOSIS = "DIAGNOSIS"
    # 决策：问该怎么办，需要方案与取舍
    DECISION = "DECISION"
    # 巡检：主动体检，没有具体提问对象
    MONITORING = "MONITORING"


class SolutionRequirement(str, Enum):
    """本次交付是否需要完整的多候选方案与风险审查。"""

    NOT_NEEDED = "NOT_NEEDED"
    OPTIONAL = "OPTIONAL"
    REQUIRED = "REQUIRED"


class FindingRole(str, Enum):
    """证据在最终交付中的业务角色。"""

    RESOLUTION = "RESOLUTION"
    FACT = "FACT"
    RISK = "RISK"
    SUPPORTING = "SUPPORTING"


class GoalSpec(BaseModel):
    # 契约规则：这些模型由大模型直接产出，只校验并消费我们声明的字段。
    # 模型偶尔多写一个字段（真实现象：SolutionPortfolio 收到
    # recommendation_reason_note 就整次调查失败）不应该作废已完成的工作，
    # 因此这里用 ignore。extra="forbid" 只用于【我们自己构造或对外接收】的对象，
    # 见 domain/missions.py 的 MissionCreate。
    model_config = ConfigDict(extra="ignore")

    objective: str = Field(min_length=1, max_length=1000)
    # 问题类型。给默认值而不是必填：旧数据与 fixture 没有这个字段时，
    # 按最通用的 DECISION 处理（仍然给出建议），不会因为缺字段而整次失败。
    question_type: QuestionType = QuestionType.DECISION
    # 与 question_type 分开：例如“风险有多大，应该怎么办”可以是 DIAGNOSIS +
    # REQUIRED；“最近有哪些经营异常”可以是 MONITORING + OPTIONAL。
    solution_requirement: SolutionRequirement = SolutionRequirement.REQUIRED
    solution_reason: str = Field(
        default="根据用户对本次交付内容的要求确定方案范围。",
        min_length=1,
        max_length=500,
    )
    constraints: list[BusinessConstraint]
    # 查证类问题不需要"成功标准"：问的是事实，不是待完成的任务。
    # 以前这里是 min_length=1，逼着把每个提问都当成任务来表述。
    success_criteria: list[SuccessCriterion] = Field(default_factory=list)
    related_entities: list[str] = Field(default_factory=list)
    ambiguities: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def infer_legacy_solution_requirement(cls, value: Any) -> Any:
        """兼容尚未保存独立方案需求字段的历史任务与测试 fixture。"""
        if not isinstance(value, dict):
            return value
        payload = dict(value)
        if "solution_requirement" not in payload:
            question_type = payload.get("question_type", QuestionType.DECISION)
            normalized = (
                question_type.value
                if isinstance(question_type, QuestionType)
                else str(question_type)
            )
            payload["solution_requirement"] = (
                SolutionRequirement.NOT_NEEDED.value
                if normalized
                in {QuestionType.LOOKUP.value, QuestionType.DIAGNOSIS.value}
                else SolutionRequirement.REQUIRED.value
            )
        requirement = payload["solution_requirement"]
        normalized_requirement = (
            requirement.value
            if isinstance(requirement, SolutionRequirement)
            else str(requirement)
        )
        if not payload.get("solution_reason"):
            payload["solution_reason"] = {
                SolutionRequirement.NOT_NEEDED.value: (
                    "本次只需回答事实、影响范围或风险程度，不需要比较处理方案。"
                ),
                SolutionRequirement.OPTIONAL.value: (
                    "本次需要给出优先级或下一步方向，但未要求形成多套候选方案。"
                ),
                SolutionRequirement.REQUIRED.value: (
                    "用户明确要求形成可比较的处理路径或执行计划。"
                ),
            }.get(
                normalized_requirement,
                "根据用户对本次交付内容的要求确定方案范围。",
            )
        return payload

    @property
    def needs_solution(self) -> bool:
        """只有明确要求完整方案时才进入昂贵的方案生成与风险门控。"""
        return self.solution_requirement == SolutionRequirement.REQUIRED


class AgentPlanStep(BaseModel):
    model_config = ConfigDict(extra="ignore")

    step_key: str = Field(pattern=r"^[a-z][a-z0-9_]{1,49}$")
    step_type: PlanStepType
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=1000)
    depends_on: list[str] = Field(default_factory=list)
    tool_name: str | None = Field(default=None, max_length=100)
    tool_input: dict[str, Any] | None = None
    expected_output: dict[str, Any] = Field(default_factory=dict)


class AgentPlan(BaseModel):
    model_config = ConfigDict(extra="ignore")

    summary: str = Field(min_length=1, max_length=2000)
    change_reason: str | None = Field(default=None, max_length=500)
    steps: list[AgentPlanStep] = Field(min_length=1, max_length=12)


class ToolCall(BaseModel):
    model_config = ConfigDict(extra="ignore")

    tool_name: str = Field(min_length=1, max_length=100)
    tool_input: dict[str, Any] = Field(default_factory=dict)


class NextActionDecision(BaseModel):
    # Some OpenAI-compatible providers append harmless metadata fields even
    # when given a strict JSON schema. The executable fields remain validated.
    model_config = ConfigDict(extra="ignore")

    action: NextActionType
    rationale: str = Field(min_length=1, max_length=1000)
    # 一步可以请求多个互相独立的只读查询：6 次串行决策会带来 6 次 20~30 秒的
    # 模型往返，合并成 2~3 次能显著压缩总耗时。单调用写法继续兼容。
    tool_calls: list[ToolCall] = Field(default_factory=list, max_length=6)
    tool_name: str | None = Field(default=None, max_length=100)
    tool_input: dict[str, Any] | None = None

    @model_validator(mode="before")
    @classmethod
    def normalize_tool_calls(cls, value: Any) -> Any:
        """把单调用写法与 tool_calls 写法统一成 tool_calls。"""
        if not isinstance(value, dict):
            return value
        payload = dict(value)
        calls = payload.get("tool_calls")
        if isinstance(calls, list) and calls:
            return payload
        single = payload.get("tool_call")
        if isinstance(single, dict):
            payload["tool_calls"] = [single]
            return payload
        tool_name = payload.get("tool_name")
        if tool_name:
            payload["tool_calls"] = [
                {"tool_name": tool_name, "tool_input": payload.get("tool_input") or {}}
            ]
        return payload

    @model_validator(mode="after")
    def validate_action_payload(self) -> "NextActionDecision":
        if self.action == NextActionType.CALL_TOOL:
            if not self.tool_calls:
                raise ValueError(
                    "CALL_TOOL requires at least one entry in tool_calls"
                )
            for call in self.tool_calls:
                if not call.tool_name:
                    raise ValueError("each tool call requires tool_name")
        elif self.tool_calls or self.tool_name is not None or self.tool_input is not None:
            raise ValueError("FINISH and REPLAN cannot include tool calls")
        return self

    @property
    def requested_calls(self) -> list[ToolCall]:
        """去重后的请求列表（同一工具+同一输入只保留一次）。"""
        seen: set[str] = set()
        unique: list[ToolCall] = []
        for call in self.tool_calls:
            signature = f"{call.tool_name}:{json.dumps(call.tool_input, sort_keys=True, default=str)}"
            if signature in seen:
                continue
            seen.add(signature)
            unique.append(call)
        return unique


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
    stop_reason: str | None = Field(default=None, max_length=120)


class GroundedFinding(BaseModel):
    model_config = ConfigDict(extra="ignore")

    domain: str = Field(min_length=1, max_length=40)
    role: FindingRole = FindingRole.RISK
    severity: str = Field(pattern=r"^(INFO|LOW|MEDIUM|HIGH|CRITICAL)$")
    statement: str = Field(min_length=1, max_length=1000)
    evidence_numbers: list[str] = Field(min_length=1)
    recommended_action: str = Field(min_length=1, max_length=1000)

    @field_validator("severity", mode="before")
    @classmethod
    def normalize_severity(cls, value: Any) -> Any:
        """把模型给出的近似严重度归一化到合法枚举值。

        模型偶尔会输出 "None"、"N/A"、"Moderate" 这类写法。它们并不承载额外信息，
        但如果直接拒绝，会让提供商的整次结构化输出校验失败，进而丢掉已经完成的
        调查与证据。这里统一归一化，无法识别的一律按 INFO 处理。
        """
        normalized = str(value).strip().upper().replace("_", " ")
        if normalized in SEVERITY_LEVELS:
            return normalized
        return _SEVERITY_ALIASES.get(normalized, "INFO")

    @field_validator("domain", mode="before")
    @classmethod
    def normalize_domain(cls, value: Any) -> Any:
        """同理：领域字段只用于展示，缺失或不可识别时回落到 OPERATIONS。"""
        normalized = str(value).strip().upper()
        if not normalized or normalized in {"NONE", "NULL", "N/A", "NA", "UNKNOWN"}:
            return "OPERATIONS"
        return normalized[:40]


class GroundedAnswer(BaseModel):
    model_config = ConfigDict(extra="ignore")

    summary: str = Field(min_length=1, max_length=2000)
    findings: list[GroundedFinding] = Field(default_factory=list, max_length=20)
    data_gaps: list[str] = Field(default_factory=list, max_length=20)
    next_questions: list[str] = Field(default_factory=list, max_length=10)

    @field_validator("findings", "data_gaps", "next_questions", mode="before")
    @classmethod
    def truncate_to_contract_limit(cls, value: Any, info: Any) -> Any:
        """超出上限时截断而不是报错。

        模型经常多给几条（真实现象：22 条 findings 触发 max_length=20 校验失败，
        导致已经完成的 5 次工具调用和全部证据一起丢失）。这些字段只是建议性内容，
        截断保留前若干条比让整次调查失败更有价值；上限本身仍由字段声明约束。
        """
        if not isinstance(value, list):
            return value
        limits = {"findings": 20, "data_gaps": 20, "next_questions": 10}
        limit = limits.get(getattr(info, "field_name", ""), None)
        if limit is None or len(value) <= limit:
            return value
        return value[:limit]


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
    # 方案生成降级时记录原始原因；系统仍可交付确定性的只读备选方案。
    # 前端据此明确标注方案来源，而不是显示成整次任务失败。
    solution_portfolio_error: str | None = None
