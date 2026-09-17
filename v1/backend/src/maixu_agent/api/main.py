from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from maixu_agent.agent.providers import build_model_provider
from maixu_agent.agent.service import AgentService
from maixu_agent.config import get_settings
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.domain.decisioning import (
    ModelUsageSummary,
    MonitoringJobConfig,
    MonitoringJobUpdate,
    MonitoringRunRecord,
    MonitoringRunResult,
    MonitoringRunStatus,
)
from maixu_agent.domain.business_tools import (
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
from maixu_agent.infrastructure.database import get_engine
from maixu_agent.infrastructure.agent_repository import AgentRepository
from maixu_agent.infrastructure.conversation_repository import ConversationRepository
from maixu_agent.infrastructure.mission_repository import MissionRepository
from maixu_agent.infrastructure.monitoring_repository import MonitoringRepository
from maixu_agent.monitoring import MonitoringScheduler, anomaly_fingerprint
from maixu_agent.tools.catalog import TOOL_CONTRACTS
from maixu_agent.tools.business_queries import BusinessQueryTools
from maixu_agent.tools.order_risk import OrderFulfillmentRiskTool
from maixu_agent.tools.registry import ProductionToolRegistry


settings = get_settings()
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
    ).investigate(mission)


def conversation_context(session: ConversationSession, question: str) -> str:
    history = session.messages[-8:]
    history_lines = [f"{message.role}: {message.content}" for message in history]
    while history_lines and len("\n".join(history_lines)) > 8000:
        history_lines.pop(0)
    history_text = "\n".join(history_lines) or "（这是本会话的第一轮）"
    return (
        f"当前用户问题：{question}\n\n"
        "近期对话上下文：\n"
        f"{history_text}\n\n"
        "对话历史只用于理解指代、延续任务和识别业务实体，不能作为当前经营事实。"
        "订单、库存、销售、物流、财务和质量结论必须重新调用受控数据库工具验证；"
        "没有当前证据时必须说明数据不足。"
    )


def answer_context_text(result: AgentInvestigationResult) -> str:
    lines = [result.answer.summary]
    for finding in result.answer.findings:
        lines.append(
            f"[{finding.severity}][{finding.domain}] {finding.statement} "
            f"证据:{','.join(finding.evidence_numbers)}"
        )
    if result.answer.data_gaps:
        lines.append("数据缺口：" + "；".join(result.answer.data_gaps))
    return "\n".join(lines)[:12000]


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
    ConversationRepository(get_engine()).finish_turn(
        session_id,
        turn_no,
        answer_context_text(result),
        mission.mission_id,
        evidence_refs,
    )


def investigate_in_background(mission: MissionRead) -> None:
    try:
        investigate_mission(mission)
    except Exception as exc:
        MissionRepository(get_engine()).mark_failed(mission.mission_id, exc)


def investigate_conversation_in_background(
    session_id: str, turn_no: int, mission: MissionRead
) -> None:
    try:
        result = investigate_mission(mission)
        finish_conversation_turn(session_id, turn_no, mission, result)
    except Exception as exc:
        MissionRepository(get_engine()).mark_failed(mission.mission_id, exc)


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
    payload: AssistantAskRequest, background_tasks: BackgroundTasks
) -> AsyncAssistantAccepted:
    session, turn_no, mission = prepare_assistant_turn(payload)
    background_tasks.add_task(
        investigate_conversation_in_background,
        session.session_id,
        turn_no,
        mission,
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
    mission_no: str, background_tasks: BackgroundTasks
) -> AsyncMissionAccepted:
    mission = get_mission_or_404(mission_no)
    repository = AgentRepository(get_engine())
    if repository.has_running_run(mission.mission_id):
        raise HTTPException(
            status_code=409,
            detail="This mission already has a running investigation",
        )
    background_tasks.add_task(investigate_in_background, mission)
    return async_mission_response(mission)
