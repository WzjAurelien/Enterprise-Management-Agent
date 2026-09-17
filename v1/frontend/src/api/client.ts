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
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const error = (payload ?? {}) as Partial<ApiErrorResponse>;
    throw new ApiError(response.status, {
      error_code: error.error_code ?? `HTTP_${response.status}`,
      message: error.message ?? `请求失败（HTTP ${response.status}）`,
      retryable: error.retryable ?? response.status >= 500,
      mission_no: error.mission_no ?? null,
      details: error.details,
    });
  }
  return payload as T;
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

  advanceDemo(days: 1 | 7 | 30, runMonitoring = true): Promise<DemoAdvanceResult> {
    return request<DemoAdvanceResult>(`${BASE}/demo/advance`, {
      method: "POST",
      body: JSON.stringify({ days, run_monitoring: runMonitoring }),
    });
  },

  resetDemoSandbox(): Promise<DemoResetResult> {
    return request<DemoResetResult>(`${BASE}/demo/reset`, { method: "POST" });
  },
};
