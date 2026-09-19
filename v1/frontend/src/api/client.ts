import type {
  AgentQualitySummary,
  DashboardCharts,
  ApiErrorResponse,
  AssistantAskRequest,
  AsyncAssistantAccepted,
  ConversationListResponse,
  ConversationSession,
  DashboardSummary,
  DemoAdvanceResult,
  DemoActionCreateRequest,
  DemoActionListResponse,
  DemoActionRun,
  DemoResetResult,
  DemoSandboxState,
  MissionEvidenceResponse,
  MissionListResponse,
  MissionRead,
  MissionResultResponse,
  MissionTimelineResponse,
  ModelUsageSummary,
  MonitoringJobConfig,
  MonitoringJobUpdate,
  MonitoringRunRecord,
  MonitoringRunResult,
  SystemCapabilities,
} from "./types";
import { getChannelState, probeBackend, setManualChannel, type Channel } from "./channel";
import {
  mockAsk,
  mockCapabilities,
  mockCreateMission,
  mockDashboard,
  mockEvidence,
  mockMission,
  mockMissionResult,
  mockMissions,
  mockMonitoring,
  mockMonitoringRuns,
  mockRunInvestigation,
  mockRunMonitoringNow,
  mockSession,
  mockSessions,
  mockTimeline,
  mockUpdateMonitoring,
  mockUsage,
  resetMockState,
} from "./mock";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(status: number, payload: ApiErrorResponse) {
    super(payload.message || `请求失败（HTTP ${status}）`);
    this.name = "ApiError";
    this.status = status;
    this.code = payload.error_code;
    this.retryable = payload.retryable;
    this.details = payload.details;
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const search = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.set(key, String(value));
  });
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (cause) {
    throw new ApiError(0, {
      error_code: "NETWORK_ERROR",
      message: "无法连接后端服务，请确认 FastAPI 已在 127.0.0.1:8000 启动",
      retryable: true,
      mission_no: null,
      details: String(cause),
    });
  }

  const text = await response.text();
  // 后端未捕获异常时（例如 FastAPI 直接抛错）响应体是纯文本 "Internal Server Error"，
  // 不是 JSON。以前这里直接 JSON.parse，于是真正的失败原因被浏览器那句
  // "Unexpected token 'I' ... is not valid JSON" 顶掉，用户完全看不懂。
  // 现在先容错解析，失败就把原文当作 details 带出去。
  let payload: unknown = null;
  let parseFailed = false;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      parseFailed = true;
    }
  }

  if (!response.ok) {
    const error = (parseFailed ? {} : (payload ?? {})) as Partial<ApiErrorResponse>;
    throw new ApiError(response.status, {
      error_code: error.error_code ?? `HTTP_${response.status}`,
      message:
        error.message ??
        describeHttpFailure(response.status, parseFailed ? text : null),
      retryable: error.retryable ?? response.status >= 500,
      mission_no: error.mission_no ?? null,
      details: error.details ?? (parseFailed ? text.slice(0, 300) : undefined),
    });
  }
  return payload as T;
}

/**
 * 把常见 HTTP 状态翻译成客户能看懂、且能据此行动的提示。
 * 402 尤其重要：它表示模型账户余额不足，而不是"请求格式错误"。
 */
function describeHttpFailure(status: number, rawText: string | null): string {
  if (status === 402) {
    return "模型账户余额不足（402）。请为所用的大模型账户充值，或在右上角切换到「离线演示」继续查看界面。";
  }
  if (status === 401) {
    return "模型 API Key 无效或已过期（401）。请检查 v1/.env 中的 LLM_API_KEY 并重启后端。";
  }
  if (status === 429) {
    return "请求过于频繁或额度受限（429），请稍后重试。";
  }
  if (status === 503 || status === 502 || status === 504) {
    return `后端暂时不可用（${status}），请稍后重试。`;
  }
  if (status >= 500) {
    const detail = rawText?.trim().slice(0, 160);
    return detail && detail !== "Internal Server Error"
      ? `后端处理失败（${status}）：${detail}`
      : `后端处理失败（${status}）。请查看后端控制台日志定位原因。`;
  }
  return `请求失败（HTTP ${status}）`;
}

/** 与后端约定：所有业务接口以 /api/v1 开头。 */
const BASE = "/api/v1";

function useMock(): boolean {
  return !["real", "sandbox"].includes(getChannelState().channel);
}

/** 通道切换时清空演示数据的入口（设置页使用）。 */
export function resetDemoData(): void {
  resetMockState();
}

export function switchChannel(channel: Channel | null): void {
  setManualChannel(channel);
}

export const api = {
  probe: probeBackend,

  capabilities(): Promise<SystemCapabilities> {
    if (useMock()) return Promise.resolve(mockCapabilities());
    return request<SystemCapabilities>(`${BASE}/meta/capabilities`);
  },

  dashboard(): Promise<DashboardSummary> {
    if (useMock()) return Promise.resolve(mockDashboard());
    return request<DashboardSummary>(`${BASE}/dashboard/summary`);
  },

  missions(params: {
    mission_status?: string;
    source_type?: string;
    limit?: number;
    cursor?: number | null;
  } = {}): Promise<MissionListResponse> {
    if (useMock()) return Promise.resolve(mockMissions(params));
    return request<MissionListResponse>(
      withQuery(`${BASE}/missions`, {
        mission_status: params.mission_status,
        source_type: params.source_type,
        limit: params.limit,
        cursor: params.cursor,
      }),
    );
  },

  mission(missionNo: string): Promise<MissionRead> {
    if (useMock()) {
      const found = mockMission(missionNo);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Mission not found",
            retryable: false,
            mission_no: missionNo,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<MissionRead>(`${BASE}/missions/${missionNo}`);
  },

  missionResult(missionNo: string): Promise<MissionResultResponse> {
    if (useMock()) {
      const found = mockMissionResult(missionNo);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Mission not found",
            retryable: false,
            mission_no: missionNo,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<MissionResultResponse>(`${BASE}/missions/${missionNo}/result`);
  },

  missionTimeline(missionNo: string): Promise<MissionTimelineResponse> {
    if (useMock()) {
      const found = mockTimeline(missionNo);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Mission not found",
            retryable: false,
            mission_no: missionNo,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<MissionTimelineResponse>(`${BASE}/missions/${missionNo}/timeline`);
  },

  missionEvidence(missionNo: string, limit = 100): Promise<MissionEvidenceResponse> {
    if (useMock()) {
      const found = mockEvidence(missionNo, limit);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Mission not found",
            retryable: false,
            mission_no: missionNo,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<MissionEvidenceResponse>(
      withQuery(`${BASE}/missions/${missionNo}/evidence`, { limit }),
    );
  },

  createMission(payload: {
    title: string;
    source_text: string;
    objective: Record<string, unknown>;
    constraints: MissionRead["constraints"];
    success_criteria: MissionRead["success_criteria"];
    priority: MissionRead["priority"];
    source_type?: MissionRead["source_type"];
  }): Promise<MissionRead> {
    if (useMock()) return Promise.resolve(mockCreateMission(payload));
    return request<MissionRead>(`${BASE}/missions`, {
      method: "POST",
      body: JSON.stringify({ ...payload, source_type: payload.source_type ?? "USER" }),
    });
  },

  runInvestigation(missionNo: string): Promise<MissionRead> {
    if (useMock()) {
      const found = mockRunInvestigation(missionNo);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Mission not found",
            retryable: false,
            mission_no: missionNo,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<MissionRead>(`${BASE}/missions/${missionNo}/run-investigation-async`, {
      method: "POST",
    });
  },

  askAssistant(payload: AssistantAskRequest): Promise<AsyncAssistantAccepted> {
    if (useMock()) {
      return Promise.resolve(mockAsk(payload.question, payload.session_id));
    }
    return request<AsyncAssistantAccepted>(`${BASE}/assistant/ask-async`, {
      method: "POST",
      body: JSON.stringify({
        question: payload.question,
        session_id: payload.session_id ?? null,
      }),
    });
  },

  sessions(params: { limit?: number; cursor?: number | null } = {}): Promise<ConversationListResponse> {
    if (useMock()) return Promise.resolve(mockSessions(params));
    return request<ConversationListResponse>(
      withQuery(`${BASE}/assistant/sessions`, {
        limit: params.limit,
        cursor: params.cursor,
      }),
    );
  },

  session(sessionId: string): Promise<ConversationSession> {
    if (useMock()) {
      const found = mockSession(sessionId);
      if (!found) {
        return Promise.reject(
          new ApiError(404, {
            error_code: "NOT_FOUND",
            message: "Conversation session not found",
            retryable: false,
            mission_no: null,
          }),
        );
      }
      return Promise.resolve(found);
    }
    return request<ConversationSession>(`${BASE}/assistant/sessions/${sessionId}`);
  },

  monitoring(): Promise<MonitoringJobConfig> {
    if (useMock()) return Promise.resolve(mockMonitoring());
    return request<MonitoringJobConfig>(`${BASE}/monitoring/operating-scan`);
  },

  updateMonitoring(payload: MonitoringJobUpdate): Promise<MonitoringJobConfig> {
    if (useMock()) return Promise.resolve(mockUpdateMonitoring(payload));
    return request<MonitoringJobConfig>(`${BASE}/monitoring/operating-scan`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  monitoringRuns(limit = 20): Promise<MonitoringRunRecord[]> {
    if (useMock()) return Promise.resolve(mockMonitoringRuns(limit));
    return request<MonitoringRunRecord[]>(
      withQuery(`${BASE}/monitoring/operating-scan/runs`, { limit }),
    );
  },

  runMonitoringNow(): Promise<MonitoringRunResult> {
    if (useMock()) return Promise.resolve(mockRunMonitoringNow());
    return request<MonitoringRunResult>(
      `${BASE}/monitoring/operating-scan/run-now`,
      { method: "POST" },
    );
  },

  modelUsage(limit = 20): Promise<ModelUsageSummary> {
    if (useMock()) return Promise.resolve(mockUsage(limit));
    return request<ModelUsageSummary>(withQuery(`${BASE}/metrics/model-usage`, { limit }));
  },

  /**
   * Agent 质量评测：成功率、证据覆盖率、计划对齐率、降级率。
   * 属于"证明 AI 靠谱"的材料，放在系统能力页而不是客户主路径上。
   */
  agentQuality(limit = 100): Promise<AgentQualitySummary> {
    return request<AgentQualitySummary>(
      withQuery(`${BASE}/metrics/agent-quality`, { limit }),
    );
  },

  /**
   * 经营看板图表数据：订单缺口、仓库库存、临期分布、低库存、品类构成。
   * 一次取回全部分组，看板上切换图表开关不需要重新请求。
   */
  dashboardCharts(): Promise<DashboardCharts> {
    return request<DashboardCharts>(`${BASE}/dashboard/charts`);
  },

  demoState(): Promise<DemoSandboxState> {
    return request<DemoSandboxState>(`${BASE}/demo/state`);
  },

  /**
   * 推进沙盒日期。默认不触发模型调查：一次调查要 2~3 分钟，会把请求与界面一起冻住，
   * 客户会误以为"推进失败"。要看 Agent 反应，另调 runMonitoringNow()。
   */
  advanceDemo(days: 1 | 7 | 30, runMonitoring = false): Promise<DemoAdvanceResult> {
    return request<DemoAdvanceResult>(`${BASE}/demo/advance`, {
      method: "POST",
      body: JSON.stringify({ days, run_monitoring: runMonitoring }),
    });
  },

  resetDemoSandbox(): Promise<DemoResetResult> {
    return request<DemoResetResult>(`${BASE}/demo/reset`, { method: "POST" });
  },

  demoActions(missionNo: string): Promise<DemoActionListResponse> {
    return request<DemoActionListResponse>(`${BASE}/demo/missions/${missionNo}/actions`);
  },

  createDemoAction(
    missionNo: string,
    payload: DemoActionCreateRequest,
  ): Promise<DemoActionRun> {
    return request<DemoActionRun>(`${BASE}/demo/missions/${missionNo}/actions`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  approveDemoAction(
    actionId: number,
    approverEmployeeCode: string,
    decision: "APPROVED" | "REJECTED" = "APPROVED",
  ): Promise<DemoActionRun> {
    return request<DemoActionRun>(`${BASE}/demo/actions/${actionId}/approve`, {
      method: "POST",
      body: JSON.stringify({
        approver_employee_code: approverEmployeeCode,
        decision,
        comments: "演示沙盒人工审批",
      }),
    });
  },

  executeDemoAction(actionId: number, idempotencyKey: string): Promise<DemoActionRun> {
    return request<DemoActionRun>(`${BASE}/demo/actions/${actionId}/execute`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
    });
  },

  verifyDemoAction(actionId: number): Promise<DemoActionRun> {
    return request<DemoActionRun>(`${BASE}/demo/actions/${actionId}/verify`, {
      method: "POST",
    });
  },
};
