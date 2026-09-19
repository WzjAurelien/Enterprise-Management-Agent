from contextlib import asynccontextmanager
import logging

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from maixu_agent.agent.providers import build_model_provider
from maixu_agent.adapters.validator import AdapterHealth, validate_adapter
from maixu_agent.agent.service import AgentService
from maixu_agent.config import get_settings
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.domain.dashboard_charts import DashboardCharts
from maixu_agent.domain.decisioning import (
    ModelUsageSummary,
    MonitoringJobConfig,
    MonitoringJobUpdate,
    MonitoringRunRecord,
    MonitoringRunResult,
    MonitoringRunStatus,
)
from maixu_agent.domain.demo_actions import (
    DemoActionApprovalRequest,
    DemoActionCreateRequest,
    DemoActionListResponse,
    DemoActionRun,
)
from maixu_agent.domain.business_tools import (
    CustomerOrderSearchInput,
    CustomerOrderSearchResult,
    CustomerCreditInput,
    CustomerCreditResult,
    ExpiringInventoryInput,
    ExpiringInventoryResult,
    InventoryAvailabilityInput,
    InventoryAvailabilityResult,
    LogisticsRiskInput,
    LogisticsRiskResult,
    OperatingScanInput,
    OperatingScanResult,
    ProductionRequirementInput,
    ProductionRequirementResult,
    ProductionCapacityRiskInput,
    ProductionCapacityRiskResult,
    PurchaseArrivalRiskInput,
    PurchaseArrivalRiskResult,
    QualityBatchRiskInput,
    QualityBatchImpactResult,
    QualityBatchRiskResult,
    SalesTrendInput,
    SalesTrendResult,
)
from maixu_agent.domain.missions import (
    MissionCreate,
    MissionRead,
    MissionSource,
    MissionStatus,
)
from maixu_agent.domain.conversations import (
    AssistantAskRequest,
    AssistantAskResponse,
    ConversationListResponse,
    ConversationSession,
)
from maixu_agent.domain.frontend import (
    ApiErrorResponse,
    AsyncAssistantAccepted,
    AsyncMissionAccepted,
    DashboardSummary,
    MissionEvidenceResponse,
    MissionListResponse,
    MissionResultResponse,
    MissionTimelineResponse,
    SystemCapabilities,
    ToolCapability,
)
from maixu_agent.domain.tools import OrderRiskInput, OrderRiskResult
from maixu_agent.domain.runtime import (
    AgentQualitySummary,
    CaseMemoryItem,
    CaseMemoryMatch,
    DemoAdvanceRequest,
    DemoAdvanceResult,
    DemoResetResult,
    DemoSandboxState,
    MemoryItem,
    MissionRuntimeView,
)
from maixu_agent.infrastructure.database import get_engine
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.infrastructure.conversation_repository import ConversationRepository
from maixu_agent.infrastructure.dashboard_chart_repository import DashboardChartRepository
from maixu_agent.infrastructure.mission_repository import MissionRepository
from maixu_agent.infrastructure.monitoring_repository import MonitoringRepository
from maixu_agent.infrastructure.demo_repository import DemoRepository
from maixu_agent.infrastructure.demo_action_repository import (
    DemoActionConflict,
    DemoActionNotFound,
    DemoActionRepository,
)
from maixu_agent.infrastructure.case_memory_store import CaseMemoryStore
from maixu_agent.infrastructure.file_memory_store import FileMemoryStore
from maixu_agent.infrastructure.runtime_repository import MissionCancelled, RuntimeRepository
from maixu_agent.monitoring import MonitoringScheduler, anomaly_fingerprint
from maixu_agent.tools.catalog import TOOL_CONTRACTS
from maixu_agent.tools.business_queries import BusinessQueryTools
from maixu_agent.tools.order_risk import OrderFulfillmentRiskTool
from maixu_agent.tools.registry import ProductionToolRegistry


settings = get_settings()
logger = logging.getLogger(__name__)
memory_store = FileMemoryStore(settings.agent_memory_file)
case_memory_store = CaseMemoryStore(settings.agent_case_memory_file)
monitoring_scheduler: MonitoringScheduler | None = None


def scheduled_operating_scan(config: MonitoringJobConfig) -> MonitoringRunResult:
    payload = OperatingScanInput(lookback_days=config.lookback_days)
    mission = create_operating_scan_mission(payload)
    scan = BusinessQueryTools(get_engine()).operating_scan(
        mission.mission_id, payload
    )
    fingerprint = anomaly_fingerprint(scan.records)
    anomaly_count = len(scan.records)
    if anomaly_count == 0:
        return MonitoringRunResult(
            status=MonitoringRunStatus.SKIPPED_NO_ANOMALIES,
            mission_no=mission.mission_no,
            anomaly_count=0,
            agent_triggered=False,
            anomaly_fingerprint=fingerprint,
        )
    if (
        config.last_anomaly_fingerprint == fingerprint
        and config.last_status in {"SUCCEEDED", "SKIPPED_UNCHANGED"}
    ):
        return MonitoringRunResult(
            status=MonitoringRunStatus.SKIPPED_UNCHANGED,
            mission_no=mission.mission_no,
            anomaly_count=anomaly_count,
            agent_triggered=False,
            anomaly_fingerprint=fingerprint,
        )
    investigate_mission(mission)
    return MonitoringRunResult(
        status=MonitoringRunStatus.SUCCEEDED,
        mission_no=mission.mission_no,
        anomaly_count=anomaly_count,
        agent_triggered=True,
        anomaly_fingerprint=fingerprint,
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    global monitoring_scheduler
    repository = MonitoringRepository(get_engine())
    config = repository.ensure_default(
        enabled=settings.monitor_scan_enabled,
        interval_minutes=settings.monitor_scan_interval_minutes,
        lookback_days=settings.monitor_scan_lookback_days,
    )
    monitoring_scheduler = MonitoringScheduler(repository, scheduled_operating_scan)
    monitoring_scheduler.start(config)
    try:
        yield
    finally:
        monitoring_scheduler.shutdown()
        monitoring_scheduler = None


app = FastAPI(title=settings.app_name, version="0.3.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail
    message = detail if isinstance(detail, str) else "Request failed"
    error_code = {
        404: "NOT_FOUND",
        409: "CONFLICT",
        422: "INVALID_REQUEST",
        503: "SERVICE_UNAVAILABLE",
    }.get(exc.status_code, "HTTP_ERROR")
    payload = ApiErrorResponse(
        error_code=error_code,
        message=message,
        retryable=exc.status_code >= 500,
        details=None if isinstance(detail, str) else detail,
    )
    return JSONResponse(status_code=exc.status_code, content=payload.model_dump(mode="json"))


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    _: Request, exc: RequestValidationError
) -> JSONResponse:
    payload = ApiErrorResponse(
        error_code="VALIDATION_ERROR",
        message="Request validation failed",
        retryable=False,
        details=exc.errors(),
    )
    return JSONResponse(status_code=422, content=payload.model_dump(mode="json"))


def get_mission_or_404(mission_no: str) -> MissionRead:
    mission = MissionRepository(get_engine()).get_by_no(mission_no)
    if mission is None:
        raise HTTPException(status_code=404, detail="Mission not found")
    return mission


def investigate_mission(mission: MissionRead) -> AgentInvestigationResult:
    provider = build_model_provider(settings)
    repository = AgentRepository(get_engine())
    tools = ProductionToolRegistry(
        OrderFulfillmentRiskTool(get_engine()),
        BusinessQueryTools(get_engine()),
    )
    return AgentService(
        provider,
        tools,
        repository,
        max_tool_retries=settings.tool_max_retries,
        investigation_timeout_seconds=settings.agent_investigation_timeout_seconds,
    ).investigate(mission)


def conversation_context(session: ConversationSession, question: str) -> str:
    history = session.messages[-8:]
    history_lines = [f"{message.role}: {message.content}" for message in history]
    while history_lines and len("\n".join(history_lines)) > 8000:
        history_lines.pop(0)
    history_text = "\n".join(history_lines) or "（这是本会话的第一轮）"
    memories = memory_store.list_memories(limit=8)
    memory_text = "\n".join(
        f"- [{item.memory_type}] {item.content['text']}" for item in memories
    ) or "- 无已审批的长期记忆"
    try:
        case_matches = case_memory_store.search(
            question,
            limit=settings.agent_case_memory_limit,
            min_similarity=settings.agent_case_memory_min_similarity,
        )
    except Exception:  # noqa: BLE001 - optional memory must not block a live investigation
        logger.exception("Failed to retrieve Agent case memory")
        case_matches = []
    case_text = "\n".join(
        (
            f"- [{match.case.case_id}] 相似度 {match.similarity:.0%}，"
            f"历史问题：{match.case.question}\n"
            f"  历史结论：{match.case.summary}\n"
            f"  历史方案：{match.case.recommended_solution or '未形成可复用方案'}\n"
            f"  结果状态：{match.case.outcome_status}；"
            f"匹配依据：{'、'.join(match.match_reasons)}"
        )
        for match in case_matches
    ) or "- 未找到达到相似度阈值的历史案例"
    return (
        f"当前用户问题：{question}\n\n"
        "近期对话上下文：\n"
        f"{history_text}\n\n"
        "对话历史只用于理解指代、延续任务和识别业务实体，不能作为当前经营事实。"
        "订单、库存、销售、物流、财务和质量结论必须重新调用受控数据库工具验证；"
        "没有当前证据时必须说明数据不足。"
        "\n\n已审批的企业规则与历史经验（仅作规则或调查参考，不是当前经营事实）：\n"
        f"{memory_text}\n"
        "\n相似历史案例（只用于形成调查假设）：\n"
        f"{case_text}\n"
        "若要判断问题重复、改善或恶化，必须同时引用历史案例编号和本轮数据库证据。"
        "历史结果为 UNVERIFIED 时不得声称历史方案有效；没有可比指标时必须说明无法比较。\n"
    )


def answer_context_text(result: AgentInvestigationResult) -> str:
    findings = result.answer.findings[:5]
    lines = [result.answer.summary, "", "优先处理事项："]
    for index, finding in enumerate(findings, start=1):
        lines.append(
            f"{index}. [{finding.severity}] {finding.statement}\n"
            f"   建议：{finding.recommended_action}\n"
            f"   证据：{','.join(finding.evidence_numbers)}"
        )
    if result.answer.data_gaps:
        lines.append(
            f"\n另有 {len(result.answer.data_gaps)} 项数据缺口，已记录在完整任务详情中。"
        )
    return "\n".join(lines)[:6000]


def prepare_assistant_turn(
    payload: AssistantAskRequest,
) -> tuple[ConversationSession, int, MissionRead]:
    conversation_repository = ConversationRepository(get_engine())
    if payload.session_id:
        session = conversation_repository.get(payload.session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Conversation session not found")
    else:
        session = conversation_repository.create(payload.question[:255])
    mission = MissionRepository(get_engine()).create(
        MissionCreate(
            source_type="USER",
            source_text=conversation_context(session, payload.question),
            title=(payload.question[:80] if len(payload.question) >= 3 else "经营问答"),
            objective={"goal": payload.question, "conversation": session.session_id},
            constraints=[
                {
                    "key": "data_grounding",
                    "description": "所有当前经营事实必须由本次数据库工具证据支持",
                    "constraint_type": "EVIDENCE",
                    "value": "REQUIRED",
                },
                {
                    "key": "conversation_context_only",
                    "description": "历史对话只用于理解指代，不能替代当前数据查询",
                    "constraint_type": "MEMORY",
                    "value": "REFERENCE_ONLY",
                },
                {
                    "key": "read_only",
                    "description": "问答过程只读，不执行任何业务写操作",
                    "constraint_type": "PERMISSION",
                    "value": "READ_ONLY",
                },
            ],
            success_criteria=[
                {
                    "key": "evidence_coverage",
                    "description": "回答中的当前经营事实均有数据库证据",
                    "metric": "evidence_coverage",
                    "operator": "EQ",
                    "target": 1,
                }
            ],
            priority="MEDIUM",
        )
    )
    # 任务先落库，再把 mission_id 一并写进本轮 USER 消息：
    # 这样即使调查失败、ASSISTANT 消息永远不会写入，会话仍能反查到任务并展示失败原因。
    turn_no = conversation_repository.start_turn(
        session.session_id, payload.question, mission_id=mission.mission_id
    )
    return session, turn_no, mission


def finish_conversation_turn(
    session_id: str,
    turn_no: int,
    mission: MissionRead,
    result: AgentInvestigationResult,
) -> None:
    evidence_refs = sorted(
        {
            evidence_no
            for finding in result.answer.findings
            for evidence_no in finding.evidence_numbers
        }
    )
    conversation_repository = ConversationRepository(get_engine())
    session = conversation_repository.get(session_id)
    question = mission.title
    if session is not None:
        question = next(
            (
                message.content
                for message in reversed(session.messages)
                if message.turn_no == turn_no and message.role == "USER"
            ),
            question,
        )
    conversation_repository.finish_turn(
        session_id,
        turn_no,
        answer_context_text(result),
        mission.mission_id,
        evidence_refs,
    )
    if result.validation.passed and result.answer.findings:
        try:
            case_memory_store.remember(question, result)
        except Exception:  # noqa: BLE001 - answer delivery must survive memory failure
            logger.exception("Failed to persist Agent case memory for %s", mission.mission_no)


def investigate_in_background(mission: MissionRead, job_id: int | None = None) -> None:
    runtime = RuntimeRepository(get_engine())
    try:
        if job_id is not None:
            runtime.mark_running(job_id, "fastapi-background", settings.agent_job_lease_seconds)
        investigate_mission(mission)
        if job_id is not None:
            runtime.finish_job(job_id, "SUCCEEDED")
    except MissionCancelled:
        if job_id is not None:
            runtime.finish_job(job_id, "CANCELLED")
    except Exception as exc:
        MissionRepository(get_engine()).mark_failed(mission.mission_id, exc)
        if job_id is not None:
            runtime.fail_or_retry(job_id, exc)


def investigate_conversation_in_background(
    session_id: str, turn_no: int, mission: MissionRead, job_id: int | None = None
) -> None:
    runtime = RuntimeRepository(get_engine())
    try:
        if job_id is not None:
            runtime.mark_running(job_id, "fastapi-background", settings.agent_job_lease_seconds)
        result = investigate_mission(mission)
        finish_conversation_turn(session_id, turn_no, mission, result)
        if job_id is not None:
            runtime.finish_job(job_id, "SUCCEEDED")
    except MissionCancelled:
        if job_id is not None:
            runtime.finish_job(job_id, "CANCELLED")
    except Exception as exc:
        MissionRepository(get_engine()).mark_failed(mission.mission_id, exc)
        if job_id is not None:
            runtime.fail_or_retry(job_id, exc)


def async_mission_response(mission: MissionRead) -> AsyncMissionAccepted:
    base = f"/api/v1/missions/{mission.mission_no}"
    return AsyncMissionAccepted(
        mission_no=mission.mission_no,
        mission_status=mission.mission_status.value,
        status_url=base,
        result_url=f"{base}/result",
        timeline_url=f"{base}/timeline",
    )


@app.get("/health")
def health() -> dict[str, str]:
    with get_engine().connect() as connection:
        connection.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected"}


@app.get("/api/v1/meta/capabilities", response_model=SystemCapabilities)
def get_system_capabilities() -> SystemCapabilities:
    return SystemCapabilities(
        api_version=app.version,
        agent_mode="FIXTURE" if settings.agent_provider == "fixture" else "LLM",
        provider_name=settings.agent_provider,
        model_name=settings.llm_model
        if settings.agent_provider != "fixture"
        else "fixture-order-investigation-v1",
        tools=[
            ToolCapability(
                name=name,
                purpose=contract["purpose"],
                input_schema=contract["input"],
            )
            for name, contract in TOOL_CONTRACTS.items()
        ],
    )


@app.get("/api/v1/meta/adapter-health", response_model=AdapterHealth)
def get_adapter_health() -> AdapterHealth:
    """验证企业数据是否满足稳定的 agent_* 接入契约。"""
    return validate_adapter(get_engine())


@app.get("/api/v1/dashboard/charts", response_model=DashboardCharts)
def get_dashboard_charts() -> DashboardCharts:
    """经营看板图表数据：订单缺口、仓库库存、临期分布、低库存、品类构成。

    一次返回全部图表分组，看板上切换图表开关不需要重新请求。
    全部按模拟业务日期计算（演示沙盒推进日期后口径同步变化）。
    """
    data = DashboardChartRepository(get_engine()).payload()
    return DashboardCharts(**data)


@app.get("/api/v1/dashboard/summary", response_model=DashboardSummary)
def get_dashboard_summary() -> DashboardSummary:
    data = MissionRepository(get_engine()).get_dashboard_data()
    return DashboardSummary(
        **data,
        monitoring=MonitoringRepository(get_engine()).get(),
        model_usage=AgentRepository(get_engine()).get_model_usage_summary(5),
    )


@app.get("/api/v1/metrics/model-usage", response_model=ModelUsageSummary)
def get_model_usage(limit: int = 20) -> ModelUsageSummary:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    return AgentRepository(get_engine()).get_model_usage_summary(limit)


@app.get("/api/v1/metrics/agent-quality", response_model=AgentQualitySummary)
def get_agent_quality(limit: int = 100) -> AgentQualitySummary:
    if not 1 <= limit <= 1000:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 1000")
    return RuntimeRepository(get_engine()).quality_summary(limit)


@app.get("/api/v1/memory", response_model=list[MemoryItem])
def list_agent_memory(scope_key: str = "company", limit: int = 20) -> list[MemoryItem]:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    return memory_store.list_memories(scope_key, limit)


@app.get("/api/v1/memory/cases", response_model=list[CaseMemoryItem])
def list_case_memories(limit: int = 20) -> list[CaseMemoryItem]:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    return case_memory_store.list_cases(limit)


@app.get("/api/v1/memory/cases/search", response_model=list[CaseMemoryMatch])
def search_case_memories(query: str, limit: int = 3) -> list[CaseMemoryMatch]:
    if len(query.strip()) < 2:
        raise HTTPException(status_code=422, detail="query must contain at least 2 characters")
    if not 1 <= limit <= 10:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 10")
    return case_memory_store.search(
        query,
        limit=limit,
        min_similarity=settings.agent_case_memory_min_similarity,
    )


def ensure_demo_sandbox() -> DemoRepository:
    if not settings.demo_sandbox_enabled or settings.mysql_database != "maixu_food":
        raise HTTPException(
            status_code=403,
            detail="Demo writes are disabled for this database connection",
        )
    return DemoRepository(get_engine())


def demo_action_repository() -> DemoActionRepository:
    ensure_demo_sandbox()
    return DemoActionRepository(get_engine())


def raise_demo_action_error(exc: Exception) -> None:
    if isinstance(exc, DemoActionNotFound):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, PermissionError):
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if isinstance(exc, DemoActionConflict):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    raise exc


@app.get("/api/v1/demo/state", response_model=DemoSandboxState)
def get_demo_state() -> DemoSandboxState:
    return ensure_demo_sandbox().get_state()


@app.post("/api/v1/demo/advance", response_model=DemoAdvanceResult)
def advance_demo_sandbox(
    payload: DemoAdvanceRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> DemoAdvanceResult:
    """推进模拟业务日期并确定性生成业务数据。

    刻意**不在这里同步等一次模型调查**：一次调查要 2~3 分钟，会把这个请求
    连同界面一起冻住，客户还以为"推进失败了"——真实现象就是弹窗卡住两分钟后
    报出一句看不懂的 JSON 错误（当时模型账户余额不足，日志里是 402）。
    现在推进立即返回新生成的业务数据；要看 Agent 如何反应，
    由客户主动点「立即执行一次巡查」。
    """
    repository = ensure_demo_sandbox()
    state = repository.get_state()
    key = idempotency_key or (
        f"demo:{state.sandbox_key}:{state.simulation_date.isoformat()}:{payload.days}"
    )
    monitoring_before = MonitoringRepository(get_engine()).get()
    result = repository.advance(
        payload.days,
        idempotency_key=key,
        fingerprint_before=monitoring_before.last_anomaly_fingerprint,
    )
    repository.finalize_advance(
        result.advance_run_id,
        fingerprint_after=monitoring_before.last_anomaly_fingerprint,
    )
    if not payload.run_monitoring:
        return result
    # 显式要求同步巡查时才走这条路（脚本与命令行用）。巡查失败也不回滚日期推进。
    monitoring_result = run_monitoring_now()
    return result.model_copy(
        update={
            "anomaly_fingerprint_after": monitoring_result.anomaly_fingerprint,
            "monitoring_triggered": monitoring_result.agent_triggered,
            "monitoring_status": monitoring_result.status.value,
            "mission_no": monitoring_result.mission_no,
            "monitoring_error": monitoring_result.error_message,
        }
    )


@app.post("/api/v1/demo/reset", response_model=DemoResetResult)
def reset_demo_sandbox() -> DemoResetResult:
    repository = ensure_demo_sandbox()
    action_counts = DemoActionRepository(get_engine()).reset()
    result = repository.reset()
    return result.model_copy(
        update={"deleted_records": {**result.deleted_records, **action_counts}}
    )


@app.post(
    "/api/v1/demo/missions/{mission_no}/actions",
    response_model=DemoActionRun,
    status_code=status.HTTP_201_CREATED,
)
def create_demo_action(
    mission_no: str,
    payload: DemoActionCreateRequest,
) -> DemoActionRun:
    """把 Agent 已提出且有证据的批次动作送入演示审批流。"""
    mission = get_mission_or_404(mission_no)
    try:
        action = demo_action_repository().create_from_mission(
            mission.mission_id, mission.mission_no, payload
        )
    except Exception as exc:  # mapped to stable API status below
        raise_demo_action_error(exc)
        raise
    AgentRepository(get_engine()).record_progress(
        mission.mission_id,
        phase="APPROVAL",
        title="演示动作已提交审批",
        status="PENDING",
        summary=(
            f"{action.action_title} 已绑定批次 {action.target_reference}；"
            f"需要 {action.required_approvals} 名授权审批人。"
        ),
        details={
            "action_id": action.action_id,
            "action_no": action.action_no,
            "action_type": action.action_type.value,
            "risk_level": action.risk_level.value,
        },
    )
    return action


@app.get(
    "/api/v1/demo/missions/{mission_no}/actions",
    response_model=DemoActionListResponse,
)
def list_demo_actions(mission_no: str) -> DemoActionListResponse:
    mission = get_mission_or_404(mission_no)
    return demo_action_repository().list_for_mission(
        mission.mission_id, mission.mission_no
    )


@app.post(
    "/api/v1/demo/actions/{action_id}/approve",
    response_model=DemoActionRun,
)
def approve_demo_action(
    action_id: int,
    payload: DemoActionApprovalRequest,
) -> DemoActionRun:
    try:
        action = demo_action_repository().approve(action_id, payload)
    except Exception as exc:
        raise_demo_action_error(exc)
        raise
    mission = get_mission_or_404(action.mission_no)
    AgentRepository(get_engine()).record_progress(
        mission.mission_id,
        phase="APPROVAL",
        title="演示动作审批已记录",
        status=payload.decision.value,
        summary=(
            f"{payload.approver_employee_code} 已{('批准' if payload.decision.value == 'APPROVED' else '拒绝')}"
            f"动作 {action.action_no}；当前 {action.approval_count}/{action.required_approvals}。"
        ),
        details={"action_id": action.action_id, "action_status": action.action_status.value},
    )
    return action


@app.post(
    "/api/v1/demo/actions/{action_id}/execute",
    response_model=DemoActionRun,
)
def execute_demo_action(
    action_id: int,
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> DemoActionRun:
    """执行审批通过的白名单动作；相同幂等键只执行一次。"""
    try:
        action = demo_action_repository().execute(action_id, idempotency_key)
    except Exception as exc:
        raise_demo_action_error(exc)
        raise
    mission = get_mission_or_404(action.mission_no)
    AgentRepository(get_engine()).record_progress(
        mission.mission_id,
        phase="EXECUTE",
        title="演示动作已执行",
        status="COMPLETED",
        summary=f"动作 {action.action_no} 已在演示数据库执行，等待结果复验。",
        details={"action_id": action.action_id, "target": action.target_reference},
    )
    return action


@app.post(
    "/api/v1/demo/actions/{action_id}/verify",
    response_model=DemoActionRun,
)
def verify_demo_action(action_id: int) -> DemoActionRun:
    """重新读取业务数据，比较执行前后指标并确定闭环是否成功。"""
    try:
        action = demo_action_repository().verify(action_id)
    except Exception as exc:
        raise_demo_action_error(exc)
        raise
    mission = get_mission_or_404(action.mission_no)
    passed = bool((action.verification_snapshot or {}).get("passed"))
    AgentRepository(get_engine()).record_progress(
        mission.mission_id,
        phase="VERIFY",
        title="演示动作结果已复验",
        status="COMPLETED" if passed else "FAILED",
        summary=(
            f"动作 {action.action_no} 的数据库复验{'通过' if passed else '未通过'}。"
        ),
        details={
            "action_id": action.action_id,
            "verification": action.verification_snapshot,
        },
    )
    return action


@app.get("/api/v1/monitoring/operating-scan", response_model=MonitoringJobConfig)
def get_monitoring_config() -> MonitoringJobConfig:
    return MonitoringRepository(get_engine()).get()


@app.put("/api/v1/monitoring/operating-scan", response_model=MonitoringJobConfig)
def update_monitoring_config(payload: MonitoringJobUpdate) -> MonitoringJobConfig:
    config = MonitoringRepository(get_engine()).update(payload)
    if monitoring_scheduler is None:
        raise HTTPException(status_code=503, detail="Monitoring scheduler is unavailable")
    monitoring_scheduler.configure(config)
    return MonitoringRepository(get_engine()).get()


@app.post(
    "/api/v1/monitoring/operating-scan/run-now",
    response_model=MonitoringRunResult,
)
def run_monitoring_now() -> MonitoringRunResult:
    if monitoring_scheduler is None:
        raise HTTPException(status_code=503, detail="Monitoring scheduler is unavailable")
    try:
        return monitoring_scheduler.run_now()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get(
    "/api/v1/monitoring/operating-scan/runs",
    response_model=list[MonitoringRunRecord],
)
def list_monitoring_runs(limit: int = 20) -> list[MonitoringRunRecord]:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    return MonitoringRepository(get_engine()).list_runs(limit)


@app.post(
    "/api/v1/missions",
    response_model=MissionRead,
    status_code=status.HTTP_201_CREATED,
)
def create_mission(payload: MissionCreate) -> MissionRead:
    return MissionRepository(get_engine()).create(payload)


@app.get("/api/v1/missions", response_model=MissionListResponse)
def list_missions(
    mission_status: MissionStatus | None = None,
    source_type: MissionSource | None = None,
    limit: int = 20,
    cursor: int | None = None,
) -> MissionListResponse:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    if cursor is not None and cursor < 1:
        raise HTTPException(status_code=422, detail="cursor must be a positive integer")
    return MissionRepository(get_engine()).list_missions(
        mission_status=mission_status,
        source_type=source_type,
        limit=limit,
        cursor=cursor,
    )


@app.get("/api/v1/missions/{mission_no}", response_model=MissionRead)
def get_mission(mission_no: str) -> MissionRead:
    return get_mission_or_404(mission_no)


@app.get(
    "/api/v1/missions/{mission_no}/runtime",
    response_model=MissionRuntimeView,
)
def get_mission_runtime(mission_no: str) -> MissionRuntimeView:
    get_mission_or_404(mission_no)
    runtime = RuntimeRepository(get_engine()).get_runtime(mission_no)
    if runtime is None:
        raise HTTPException(status_code=404, detail="Mission has no asynchronous runtime")
    return runtime


@app.post("/api/v1/missions/{mission_no}/cancel", response_model=MissionRuntimeView)
def cancel_mission(mission_no: str) -> MissionRuntimeView:
    mission = get_mission_or_404(mission_no)
    if not RuntimeRepository(get_engine()).request_cancel(mission.mission_id):
        raise HTTPException(status_code=409, detail="Mission is not cancellable")
    runtime = RuntimeRepository(get_engine()).get_runtime(mission_no)
    if runtime is None:
        raise HTTPException(status_code=409, detail="Mission has no asynchronous runtime")
    return runtime


@app.get(
    "/api/v1/missions/{mission_no}/result",
    response_model=MissionResultResponse,
)
def get_mission_result(mission_no: str) -> MissionResultResponse:
    mission = get_mission_or_404(mission_no)
    return AgentRepository(get_engine()).get_mission_result(mission)


@app.get(
    "/api/v1/missions/{mission_no}/timeline",
    response_model=MissionTimelineResponse,
)
def get_mission_timeline(mission_no: str) -> MissionTimelineResponse:
    mission = get_mission_or_404(mission_no)
    return AgentRepository(get_engine()).get_mission_timeline(mission)


@app.get(
    "/api/v1/missions/{mission_no}/evidence",
    response_model=MissionEvidenceResponse,
)
def get_mission_evidence(
    mission_no: str, limit: int = 100
) -> MissionEvidenceResponse:
    if not 1 <= limit <= 500:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 500")
    mission = get_mission_or_404(mission_no)
    return AgentRepository(get_engine()).get_mission_evidence(mission, limit)


@app.post(
    "/api/v1/missions/{mission_no}/tools/customer-orders",
    response_model=CustomerOrderSearchResult,
)
def run_customer_order_search_tool(
    mission_no: str,
    payload: CustomerOrderSearchInput,
) -> CustomerOrderSearchResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).find_customer_orders(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/order-fulfillment-risk",
    response_model=OrderRiskResult,
)
def run_order_risk_tool(
    mission_no: str,
    payload: OrderRiskInput,
) -> OrderRiskResult:
    mission = get_mission_or_404(mission_no)
    return OrderFulfillmentRiskTool(get_engine()).run(mission.mission_id, payload)


@app.post(
    "/api/v1/missions/{mission_no}/tools/inventory-availability",
    response_model=InventoryAvailabilityResult,
)
def run_inventory_availability_tool(
    mission_no: str,
    payload: InventoryAvailabilityInput,
) -> InventoryAvailabilityResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).inventory_availability(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/expiring-inventory",
    response_model=ExpiringInventoryResult,
)
def run_expiring_inventory_tool(
    mission_no: str,
    payload: ExpiringInventoryInput,
) -> ExpiringInventoryResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).expiring_inventory(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/production-requirements",
    response_model=ProductionRequirementResult,
)
def run_production_requirements_tool(
    mission_no: str,
    payload: ProductionRequirementInput,
) -> ProductionRequirementResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).production_requirements(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/production-capacity-risk",
    response_model=ProductionCapacityRiskResult,
)
def run_production_capacity_risk_tool(
    mission_no: str,
    payload: ProductionCapacityRiskInput,
) -> ProductionCapacityRiskResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).production_capacity_risk(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/purchase-arrival-risk",
    response_model=PurchaseArrivalRiskResult,
)
def run_purchase_arrival_risk_tool(
    mission_no: str,
    payload: PurchaseArrivalRiskInput,
) -> PurchaseArrivalRiskResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).purchase_arrival_risk(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/customer-credit-exposure",
    response_model=CustomerCreditResult,
)
def run_customer_credit_tool(
    mission_no: str,
    payload: CustomerCreditInput,
) -> CustomerCreditResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).customer_credit_exposure(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/quality-batch-risk",
    response_model=QualityBatchRiskResult,
)
def run_quality_batch_tool(
    mission_no: str,
    payload: QualityBatchRiskInput,
) -> QualityBatchRiskResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).quality_batch_risk(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/quality-batch-impact",
    response_model=QualityBatchImpactResult,
)
def run_quality_batch_impact_tool(
    mission_no: str,
    payload: QualityBatchRiskInput,
) -> QualityBatchImpactResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).quality_batch_impact(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/missions/{mission_no}/tools/operating-scan",
    response_model=OperatingScanResult,
)
def run_operating_scan_tool(
    mission_no: str,
    payload: OperatingScanInput,
) -> OperatingScanResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).operating_scan(mission.mission_id, payload)


@app.post(
    "/api/v1/missions/{mission_no}/tools/sales-trend",
    response_model=SalesTrendResult,
)
def run_sales_trend_tool(
    mission_no: str,
    payload: SalesTrendInput,
) -> SalesTrendResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).sales_trend(mission.mission_id, payload)


@app.post(
    "/api/v1/missions/{mission_no}/tools/logistics-delay-risk",
    response_model=LogisticsRiskResult,
)
def run_logistics_delay_tool(
    mission_no: str,
    payload: LogisticsRiskInput,
) -> LogisticsRiskResult:
    mission = get_mission_or_404(mission_no)
    return BusinessQueryTools(get_engine()).logistics_delay_risk(
        mission.mission_id, payload
    )


@app.post(
    "/api/v1/assistant/operating-scan",
    response_model=AgentInvestigationResult,
)
def run_proactive_operating_scan(
    payload: OperatingScanInput,
) -> AgentInvestigationResult:
    mission = create_operating_scan_mission(payload)
    try:
        return investigate_mission(mission)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def create_operating_scan_mission(payload: OperatingScanInput) -> MissionRead:
    as_of_text = payload.as_of_date.isoformat() if payload.as_of_date else "模拟业务日期"
    return MissionRepository(get_engine()).create(
        MissionCreate(
            source_type="MONITOR",
            source_text=(
                f"以{as_of_text}为基准，对公司最近{payload.lookback_days}天的经营数据"
                "进行主动体检。必须先调用 scan_operating_anomalies，覆盖订单、库存、"
                "供应链、物流、销售、财务和质量领域；只报告具有数据库证据的异常，"
                "说明风险程度、数据依据、建议动作和当前数据缺口。"
            ),
            title="经营助手主动体检",
            objective={
                "goal": "主动发现跨领域经营异常并形成有证据引用的助手回答",
                "required_tool": "scan_operating_anomalies",
                "as_of_date": payload.as_of_date.isoformat()
                if payload.as_of_date
                else None,
                "lookback_days": payload.lookback_days,
            },
            constraints=[
                {
                    "key": "data_grounding",
                    "description": "每项事实结论必须引用本次工具调用产生的数据库证据",
                    "constraint_type": "EVIDENCE",
                    "value": "REQUIRED",
                },
                {
                    "key": "read_only",
                    "description": "本次体检只读，不执行任何业务写操作",
                    "constraint_type": "PERMISSION",
                    "value": "READ_ONLY",
                },
            ],
            success_criteria=[
                {
                    "key": "evidence_coverage",
                    "description": "所有经营发现均有数据库证据",
                    "metric": "evidence_coverage",
                    "operator": "EQ",
                    "target": 1,
                }
            ],
            priority="HIGH",
        )
    )


@app.post(
    "/api/v1/assistant/ask",
    response_model=AssistantAskResponse,
)
def ask_operations_assistant(payload: AssistantAskRequest) -> AssistantAskResponse:
    session, turn_no, mission = prepare_assistant_turn(payload)
    try:
        result = investigate_mission(mission)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finish_conversation_turn(session.session_id, turn_no, mission, result)
    return AssistantAskResponse(
        session_id=session.session_id,
        turn_no=turn_no,
        mission_no=mission.mission_no,
        run_status=result.run_status,
        provider_name=result.provider_name,
        model_name=result.model_name,
        validation=result.validation,
        answer=result.answer,
        solution_portfolio=result.solution_portfolio,
        risk_assessments=result.risk_assessments,
    )


@app.post(
    "/api/v1/assistant/ask-async",
    response_model=AsyncAssistantAccepted,
    status_code=status.HTTP_202_ACCEPTED,
)
def ask_operations_assistant_async(
    payload: AssistantAskRequest,
    background_tasks: BackgroundTasks,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> AsyncAssistantAccepted:
    runtime = RuntimeRepository(get_engine())
    if idempotency_key:
        existing = runtime.get_by_idempotency(f"assistant:{idempotency_key}")
        if existing is not None:
            mission = get_mission_or_404(str(existing["mission_no"]))
            accepted = async_mission_response(mission)
            job_payload = existing["job_payload"]
            return AsyncAssistantAccepted(
                **accepted.model_dump(),
                session_id=str(job_payload["session_id"]),
                turn_no=int(job_payload["turn_no"]),
            )
    session, turn_no, mission = prepare_assistant_turn(payload)
    job_id = runtime.enqueue(
        mission.mission_id,
        job_type="CONVERSATION",
        payload={"session_id": session.session_id, "turn_no": turn_no},
        idempotency_key=f"assistant:{idempotency_key}" if idempotency_key else None,
    )
    if settings.agent_execution_mode == "background":
        background_tasks.add_task(
            investigate_conversation_in_background,
            session.session_id,
            turn_no,
            mission,
            job_id,
        )
    accepted = async_mission_response(mission)
    return AsyncAssistantAccepted(
        **accepted.model_dump(),
        session_id=session.session_id,
        turn_no=turn_no,
    )


@app.get(
    "/api/v1/assistant/sessions",
    response_model=ConversationListResponse,
)
def list_conversation_sessions(
    limit: int = 20, cursor: int | None = None
) -> ConversationListResponse:
    if not 1 <= limit <= 100:
        raise HTTPException(status_code=422, detail="limit must be between 1 and 100")
    if cursor is not None and cursor < 1:
        raise HTTPException(status_code=422, detail="cursor must be a positive integer")
    return ConversationRepository(get_engine()).list_sessions(limit, cursor)


@app.get(
    "/api/v1/assistant/sessions/{session_id}",
    response_model=ConversationSession,
)
def get_conversation_session(session_id: str) -> ConversationSession:
    session = ConversationRepository(get_engine()).get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Conversation session not found")
    return session


@app.post(
    "/api/v1/missions/{mission_no}/run-investigation",
    response_model=AgentInvestigationResult,
)
def run_agent_investigation(mission_no: str) -> AgentInvestigationResult:
    mission = get_mission_or_404(mission_no)
    try:
        return investigate_mission(mission)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post(
    "/api/v1/missions/{mission_no}/run-investigation-async",
    response_model=AsyncMissionAccepted,
    status_code=status.HTTP_202_ACCEPTED,
)
def run_agent_investigation_async(
    mission_no: str,
    background_tasks: BackgroundTasks,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> AsyncMissionAccepted:
    mission = get_mission_or_404(mission_no)
    repository = AgentRepository(get_engine())
    if repository.has_running_run(mission.mission_id):
        raise HTTPException(
            status_code=409,
            detail="This mission already has a running investigation",
        )
    runtime = RuntimeRepository(get_engine())
    job_id = runtime.enqueue(
        mission.mission_id,
        idempotency_key=(
            f"mission:{mission_no}:{idempotency_key}" if idempotency_key else None
        ),
    )
    if settings.agent_execution_mode == "background":
        background_tasks.add_task(investigate_in_background, mission, job_id)
    return async_mission_response(mission)
