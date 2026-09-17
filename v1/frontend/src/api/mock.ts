import type {
  AgentInvestigationResult,
  AsyncAssistantAccepted,
  ConversationSession,
  ConversationSessionSummary,
  DashboardSummary,
  EvidenceView,
  MissionEvidenceResponse,
  MissionListResponse,
  MissionRead,
  MissionResultResponse,
  MissionTimelineResponse,
  ModelUsageSummary,
  MonitoringJobConfig,
  MonitoringRunRecord,
  MonitoringRunResult,
  SystemCapabilities,
  TimelineEvent,
} from "./types";
import {
  buildDemoEvidence,
  buildDemoMission,
  buildDemoPlan,
  buildDemoResult,
  buildDemoTimeline,
  buildHistoricalMissions,
  buildMonitoringRecords,
  buildUsageSummary,
  DEMO_CAPABILITIES,
  DEMO_QUESTION,
  DEMO_SESSION_ID,
  type DemoMissionSeed,
} from "./demoData";

/**
 * 内置演示数据服务：在内存中复刻后端的状态机与返回结构。
 *
 * 任务状态按“提交后经过的秒数”推进，因此刷新页面后进度仍然自洽：
 *   0s  PLANNING → 4s INVESTIGATING（计划 v1）→ 9s 计划 v2（新证据触发重规划）
 *   → 16s ACTION_PENDING（方案与风险审查落库）
 */

const STORAGE_KEY = "maixu.mock.state.v2";
const MAX_STORED = 30;

const PLANNING_MS = 3_500;
const REPLAN_MS = 15_000;
const DONE_MS = 20_000;

interface MockMission extends MissionRead {
  /** 演示任务提交时刻，用于推算状态进度。 */
  submittedAt: number;
  question: string;
  /**
   * 预置历史任务：状态与计划版本已固定，不随会话时间推进，
   * 用于展示 COMPLETED / PARTIAL / ACTION_PENDING 等多种终态分布。
   */
  seeded?: boolean;
}

interface MockRun {
  agent_run_id: number;
  mission_id: number;
  model_call_count: number;
  input_tokens: number;
  output_tokens: number;
  model_latency_ms: number;
  started_at: string;
}

interface MockState {
  missions: MockMission[];
  runs: MockRun[];
  sessions: {
    session_id: string;
    title: string;
    status: string;
    created_at: string;
    updated_at: string;
    turn_count: number;
    messages: {
      message_id: number;
      turn_no: number;
      role: string;
      content: string;
      mission_no: string | null;
      evidence_refs: string[];
      created_at: string;
    }[];
  }[];
  monitoring: MonitoringJobConfig;
  nextMissionId: number;
  nextRunId: number;
  nextMessageId: number;
  nextTurnNo: Record<string, number>;
}

let state: MockState | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function isoAt(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function seedState(): MockState {
  const history = buildHistoricalMissions();
  const missions: MockMission[] = history.map((seed) => ({
    ...seed.mission,
    submittedAt: seed.submittedAt,
    question: seed.question,
    seeded: true,
  }));
  const runs: MockRun[] = history
    .filter((seed) => seed.run)
    .map((seed) => ({
      agent_run_id: seed.run!.agent_run_id,
      mission_id: seed.mission.mission_id,
      model_call_count: seed.run!.model_call_count,
      input_tokens: seed.run!.input_tokens,
      output_tokens: seed.run!.output_tokens,
      model_latency_ms: seed.run!.model_latency_ms,
      started_at: seed.run!.started_at,
    }));

  const sessionCreated = isoAt(Date.now() - 1000 * 60 * 190);
  return {
    missions,
    runs,
    sessions: [
      {
        session_id: DEMO_SESSION_ID,
        title: "星港咖啡急单风险处置",
        status: "ACTIVE",
        created_at: sessionCreated,
        updated_at: isoAt(Date.now() - 1000 * 60 * 185),
        turn_count: 2,
        messages: [
          {
            message_id: 1,
            turn_no: 1,
            role: "USER",
            content: DEMO_QUESTION,
            mission_no: "MSN-20260916-0007",
            evidence_refs: [],
            created_at: sessionCreated,
          },
          {
            message_id: 2,
            turn_no: 1,
            role: "ASSISTANT",
            content:
              "已定位星港咖啡急单的两处硬约束冲突：可颂缺口 140 箱；客户逾期应收 23.0 万元，加入新订单后信用敞口 35.4 万元。建议先按杭州仓临期库存 90 箱调拨、并就收回逾期款后的释放比例提交审批。",
            mission_no: "MSN-20260916-0007",
            evidence_refs: ["EV-DEMO-0001", "EV-DEMO-0002"],
            created_at: isoAt(Date.now() - 1000 * 60 * 186),
          },
        ],
      },
    ],
    monitoring: {
      job_key: "operating_scan",
      enabled: false,
      interval_minutes: 60,
      lookback_days: 1,
      last_run_at: isoAt(Date.now() - 1000 * 60 * 62),
      next_run_at: null,
      last_status: "SKIPPED_UNCHANGED",
      last_mission_no: "MSN-20260916-0007",
      last_anomaly_fingerprint: "ae-2f91c4d0",
      last_anomaly_count: 2,
      consecutive_skips: 3,
      last_error: null,
    },
    nextMissionId: 40,
    nextRunId: 60,
    nextMessageId: 3,
    nextTurnNo: { [DEMO_SESSION_ID]: 2 },
  };
}

function load(): MockState {
  if (state) return state;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockState;
      if (parsed && Array.isArray(parsed.missions) && parsed.monitoring) {
        state = parsed;
        return state;
      }
    }
  } catch {
    /* 解析失败则重置 */
  }
  state = seedState();
  return state;
}

function persist(): void {
  if (!state) return;
  try {
    const trimmed: MockState = {
      ...state,
      missions: state.missions.slice(-MAX_STORED),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* 超出配额时静默放弃持久化，内存态仍然可用 */
  }
}

export function resetMockState(): void {
  state = seedState();
  persist();
}

function nextMissionNo(missionId: number): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `MSN-${stamp}-${String(missionId).padStart(4, "0")}`;
}

function missionProgress(mission: MockMission) {
  if (mission.seeded) {
    return {
      elapsed: Date.now() - mission.submittedAt,
      done: true,
      replanned: mission.current_plan_version >= 2,
      planVersion: mission.current_plan_version,
      status: mission.mission_status,
    };
  }
  const elapsed = Date.now() - mission.submittedAt;
  const done = elapsed >= DONE_MS;
  const replanned = elapsed >= REPLAN_MS;
  const planVersion = replanned ? 2 : 1;
  const status: MissionRead["mission_status"] = done
    ? "ACTION_PENDING"
    : elapsed >= PLANNING_MS
      ? "INVESTIGATING"
      : "PLANNING";
  return { elapsed, done, replanned, planVersion, status };
}

function materialize(): void {
  const store = load();
  let changed = false;
  store.missions = store.missions.map((mission) => {
    if (mission.seeded) return mission;
    if (mission.source_type !== "USER") return mission;
    const progress = missionProgress(mission);
    if (
      mission.mission_status === progress.status &&
      mission.current_plan_version === progress.planVersion
    ) {
      return mission;
    }
    changed = true;
    const updatedAt = isoAt(
      mission.submittedAt + Math.min(progress.elapsed, DONE_MS),
    );
    return {
      ...mission,
      mission_status: progress.status,
      current_plan_version: progress.planVersion,
      updated_at: updatedAt,
    };
  });

  // 任务结束后补写运行记录，模拟一次完整调查
  for (const mission of store.missions) {
    if (mission.source_type !== "USER") continue;
    const progress = missionProgress(mission);
    const hasRun = store.runs.some((run) => run.mission_id === mission.mission_id);
    if (progress.done && !hasRun) {
      const runId = store.nextRunId++;
      store.runs.push({
        agent_run_id: runId,
        mission_id: mission.mission_id,
        model_call_count: 7,
        input_tokens: 18420 + (runId % 7) * 137,
        output_tokens: 3180 + (runId % 5) * 64,
        model_latency_ms: 24680 + (runId % 9) * 410,
        started_at: isoAt(mission.submittedAt + PLANNING_MS),
      });
      changed = true;
      // 会话助手消息在调查结束后补齐
      const session = store.sessions.find((item) =>
        item.messages.some((message) => message.mission_no === mission.mission_no),
      );
      if (session) {
        const exists = session.messages.some(
          (message) =>
            message.mission_no === mission.mission_no && message.role === "ASSISTANT",
        );
        if (!exists) {
          const result = buildDemoResult(mission, 2);
          session.messages.push({
            message_id: store.nextMessageId++,
            turn_no: session.turn_count,
            role: "ASSISTANT",
            content: summarizeAnswer(result),
            mission_no: mission.mission_no,
            evidence_refs: uniqueEvidenceRefs(result),
            created_at: isoAt(mission.submittedAt + DONE_MS),
          });
          session.updated_at = isoAt(mission.submittedAt + DONE_MS);
          changed = true;
        }
      }
    }
  }

  if (changed) persist();
}

function summarizeAnswer(result: AgentInvestigationResult): string {
  const lines = [result.answer.summary];
  for (const finding of result.answer.findings.slice(0, 3)) {
    lines.push(`· [${finding.domain}] ${finding.statement}`);
  }
  return lines.join("\n");
}

function uniqueEvidenceRefs(result: AgentInvestigationResult): string[] {
  return Array.from(
    new Set(result.answer.findings.flatMap((finding) => finding.evidence_numbers)),
  ).sort();
}

/* ------------------------------------------------------------------ 查询 */

export function mockDashboard(): DashboardSummary {
  materialize();
  const store = load();
  const counts: Record<string, number> = {};
  for (const mission of store.missions) {
    counts[mission.mission_status] = (counts[mission.mission_status] ?? 0) + 1;
  }
  const latest = [...store.missions].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  )[0];
  const openAnomalies = store.monitoring.last_anomaly_count || 2;
  return {
    total_missions: store.missions.length,
    mission_status_counts: counts,
    active_conversations: store.sessions.filter((item) => item.status === "ACTIVE").length,
    open_anomalies: openAnomalies,
    latest_mission: latest ?? null,
    monitoring: store.monitoring,
    model_usage: buildUsageSummary(
      store.runs.map((run) => {
        const mission = store.missions.find((item) => item.mission_id === run.mission_id);
        return {
          agent_run_id: run.agent_run_id,
          mission_no: mission?.mission_no ?? "MSN-UNKNOWN",
          model_provider: DEMO_CAPABILITIES.provider_name,
          model_name: DEMO_CAPABILITIES.model_name,
          run_status: "SUCCEEDED",
          model_call_count: run.model_call_count,
          input_tokens: run.input_tokens,
          output_tokens: run.output_tokens,
          model_latency_ms: run.model_latency_ms,
          estimated_cost: null,
          started_at: run.started_at,
          completed_at: run.started_at,
        };
      }),
    ),
  };
}

export function mockCapabilities(): SystemCapabilities {
  return DEMO_CAPABILITIES;
}

export function mockMissions(
  params: {
    mission_status?: string;
    source_type?: string;
    limit?: number;
    cursor?: number | null;
  },
): MissionListResponse {
  materialize();
  const store = load();
  const limit = params.limit ?? 20;
  let items = [...store.missions].sort(
    (a, b) => b.mission_id - a.mission_id,
  );
  if (params.mission_status) {
    items = items.filter((item) => item.mission_status === params.mission_status);
  }
  if (params.source_type) {
    items = items.filter((item) => item.source_type === params.source_type);
  }
  if (params.cursor) {
    items = items.filter((item) => item.mission_id < params.cursor!);
  }
  const page = items.slice(0, limit);
  const nextCursor = items.length > limit ? page[page.length - 1].mission_id : null;
  return { items: page, next_cursor: nextCursor };
}

export function mockMission(missionNo: string): MissionRead | null {
  materialize();
  const store = load();
  return store.missions.find((item) => item.mission_no === missionNo) ?? null;
}

export function mockMissionResult(missionNo: string): MissionResultResponse | null {
  materialize();
  const store = load();
  const mission = store.missions.find((item) => item.mission_no === missionNo);
  if (!mission) return null;
  const run = [...store.runs]
    .filter((item) => item.mission_id === mission.mission_id)
    .sort((a, b) => b.agent_run_id - a.agent_run_id)[0];
  const progress = missionProgress(mission);
  const planVersion = mission.current_plan_version;

  if (!run) {
    return {
      mission,
      latest_run: {
        agent_run_id: -1,
        run_status: "RUNNING",
        provider_name: DEMO_CAPABILITIES.provider_name,
        model_name: DEMO_CAPABILITIES.model_name,
        model_call_count: progress.elapsed > PLANNING_MS ? 3 : 1,
        input_tokens: 0,
        output_tokens: 0,
        model_latency_ms: 0,
        estimated_cost: null,
        error_message: null,
        started_at: isoAt(mission.submittedAt + PLANNING_MS),
        completed_at: null,
        result: null,
      },
    };
  }

  return {
    mission,
    latest_run: {
      agent_run_id: run.agent_run_id,
      run_status: "SUCCEEDED",
      provider_name: DEMO_CAPABILITIES.provider_name,
      model_name: DEMO_CAPABILITIES.model_name,
      model_call_count: run.model_call_count,
      input_tokens: run.input_tokens,
      output_tokens: run.output_tokens,
      model_latency_ms: run.model_latency_ms,
      estimated_cost: null,
      error_message: null,
      started_at: run.started_at,
      completed_at: isoAt(mission.submittedAt + DONE_MS),
      result: progress.done ? buildDemoResult(mission, planVersion) : null,
    },
  };
}

export function mockTimeline(missionNo: string): MissionTimelineResponse | null {
  materialize();
  const store = load();
  const mission = store.missions.find((item) => item.mission_no === missionNo);
  if (!mission) return null;
  if (mission.source_type !== "USER") {
    return { mission_no: missionNo, events: buildDemoTimeline(mission, 2, true) };
  }
  const progress = missionProgress(mission);
  return {
    mission_no: missionNo,
    events: buildDemoTimeline(mission, progress.planVersion, progress.done),
  };
}

export function mockEvidence(missionNo: string, limit = 100): MissionEvidenceResponse | null {
  materialize();
  const store = load();
  const mission = store.missions.find((item) => item.mission_no === missionNo);
  if (!mission) return null;
  const items: EvidenceView[] = buildDemoEvidence(mission, limit);
  return { mission_no: missionNo, items };
}

export function mockSessions(params: { limit?: number; cursor?: number | null }) {
  materialize();
  const store = load();
  const limit = params.limit ?? 20;
  let summaries: ConversationSessionSummary[] = store.sessions
    .map((session) => ({
      session_id: session.session_id,
      title: session.title,
      status: session.status,
      turn_count: session.turn_count,
      created_at: session.created_at,
      updated_at: session.updated_at,
    }))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  if (params.cursor) {
    summaries = summaries.slice(params.cursor);
  }
  const page = summaries.slice(0, limit);
  const nextCursor = summaries.length > limit ? (params.cursor ?? 0) + limit : null;
  return { items: page, next_cursor: nextCursor };
}

export function mockSession(sessionId: string): ConversationSession | null {
  materialize();
  const store = load();
  const session = store.sessions.find((item) => item.session_id === sessionId);
  if (!session) return null;
  return {
    ...session,
    created_at: session.created_at,
    updated_at: session.updated_at,
    messages: session.messages.slice(-20),
  };
}

/* ------------------------------------------------------------ 问答与任务 */

export function mockAsk(question: string, sessionId?: string | null): AsyncAssistantAccepted {
  materialize();
  const store = load();
  const submittedAt = Date.now();
  const missionId = store.nextMissionId++;
  const missionNo = nextMissionNo(missionId);

  let session = sessionId
    ? store.sessions.find((item) => item.session_id === sessionId)
    : undefined;
  if (!session) {
    const sid = `CONV-${new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[:T-]/g, "")}-${String(missionId).padStart(3, "0")}`;
    session = {
      session_id: sid,
      title: question.slice(0, 40),
      status: "ACTIVE",
      created_at: isoAt(submittedAt),
      updated_at: isoAt(submittedAt),
      turn_count: 0,
      messages: [],
    };
    store.sessions.push(session);
    store.nextTurnNo[sid] = 1;
  }

  const turnNo = (store.nextTurnNo[session.session_id] ?? session.turn_count) || 1;
  store.nextTurnNo[session.session_id] = turnNo + 1;
  session.turn_count = turnNo;
  session.updated_at = isoAt(submittedAt);

  const mission = buildDemoMission({
    missionId,
    missionNo,
    question,
    submittedAt,
    sessionId: session.session_id,
  });
  const record: MockMission = { ...mission, submittedAt, question };
  store.missions.push(record);
  session.messages.push({
    message_id: store.nextMessageId++,
    turn_no: turnNo,
    role: "USER",
    content: question,
    mission_no: missionNo,
    evidence_refs: [],
    created_at: isoAt(submittedAt),
  });
  persist();

  return {
    session_id: session.session_id,
    turn_no: turnNo,
    mission_no: missionNo,
    mission_status: "PLANNING",
    status_url: `/api/v1/missions/${missionNo}`,
    result_url: `/api/v1/missions/${missionNo}/result`,
    timeline_url: `/api/v1/missions/${missionNo}/timeline`,
  };
}

export function mockCreateMission(payload: {
  title: string;
  source_text: string;
  objective: Record<string, unknown>;
  constraints: MissionRead["constraints"];
  success_criteria: MissionRead["success_criteria"];
  priority: MissionRead["priority"];
  source_type?: MissionRead["source_type"];
}): MissionRead {
  materialize();
  const store = load();
  const submittedAt = Date.now();
  const missionId = store.nextMissionId++;
  const missionNo = nextMissionNo(missionId);
  const mission = buildDemoMission({
    missionId,
    missionNo,
    question: payload.source_text,
    submittedAt,
    sessionId: null,
  });
  const record: MockMission = {
    ...mission,
    title: payload.title,
    objective: payload.objective,
    constraints: payload.constraints.length ? payload.constraints : mission.constraints,
    success_criteria: payload.success_criteria.length
      ? payload.success_criteria
      : mission.success_criteria,
    priority: payload.priority,
    source_type: payload.source_type ?? "USER",
    submittedAt,
    question: payload.source_text,
  };
  store.missions.push(record);
  persist();
  return record;
}

export function mockRunInvestigation(missionNo: string): MissionRead | null {
  materialize();
  const store = load();
  const mission = store.missions.find((item) => item.mission_no === missionNo);
  if (!mission) return null;
  mission.submittedAt = Date.now();
  mission.mission_status = "PLANNING";
  store.runs = store.runs.filter((run) => run.mission_id !== mission.mission_id);
  persist();
  return mission;
}

/* -------------------------------------------------------------- 巡查与用量 */

export function mockMonitoring(): MonitoringJobConfig {
  return load().monitoring;
}

export function mockUpdateMonitoring(payload: {
  enabled: boolean;
  interval_minutes: number;
  lookback_days: number;
}): MonitoringJobConfig {
  const store = load();
  store.monitoring = {
    ...store.monitoring,
    ...payload,
    next_run_at: payload.enabled
      ? isoAt(Date.now() + payload.interval_minutes * 60_000)
      : null,
  };
  persist();
  return store.monitoring;
}

export function mockMonitoringRuns(limit = 20): MonitoringRunRecord[] {
  return buildMonitoringRecords(limit);
}

export function mockRunMonitoringNow(): MonitoringRunResult {
  const store = load();
  const fingerprint = `ae-${Math.random().toString(16).slice(2, 10)}`;
  const anomalyCount = 2;
  const changed = fingerprint !== store.monitoring.last_anomaly_fingerprint;
  const result: MonitoringRunResult = {
    status: changed ? "SUCCEEDED" : "SKIPPED_UNCHANGED",
    mission_no: null,
    anomaly_count: anomalyCount,
    agent_triggered: changed,
    anomaly_fingerprint: fingerprint,
  };
  if (changed) {
    const submittedAt = Date.now();
    const missionId = store.nextMissionId++;
    const missionNo = nextMissionNo(missionId);
    const mission = buildDemoMission({
      missionId,
      missionNo,
      question:
        "以模拟业务日期为基准，对最近 1 天订单、库存、供应链、物流、销售、财务和质量数据进行增量巡查。",
      submittedAt,
      sessionId: null,
    });
    store.missions.push({
      ...mission,
      source_type: "MONITOR",
      title: "经营助手增量巡查",
      priority: "HIGH",
      submittedAt,
      question: mission.source_text,
    });
    result.mission_no = missionNo;
  }
  store.monitoring = {
    ...store.monitoring,
    last_run_at: nowIso(),
    last_status: result.status,
    last_mission_no: result.mission_no,
    last_anomaly_fingerprint: fingerprint,
    last_anomaly_count: anomalyCount,
    consecutive_skips: changed ? 0 : store.monitoring.consecutive_skips + 1,
    next_run_at: store.monitoring.enabled
      ? isoAt(Date.now() + store.monitoring.interval_minutes * 60_000)
      : null,
  };
  persist();
  return result;
}

export function mockUsage(limit = 20): ModelUsageSummary {
  materialize();
  const store = load();
  const runs = [...store.runs]
    .sort((a, b) => b.agent_run_id - a.agent_run_id)
    .slice(0, limit)
    .map((run) => {
      const mission = store.missions.find((item) => item.mission_id === run.mission_id);
      return {
        agent_run_id: run.agent_run_id,
        mission_no: mission?.mission_no ?? "MSN-UNKNOWN",
        model_provider: DEMO_CAPABILITIES.provider_name,
        model_name: DEMO_CAPABILITIES.model_name,
        run_status: "SUCCEEDED",
        model_call_count: run.model_call_count,
        input_tokens: run.input_tokens,
        output_tokens: run.output_tokens,
        model_latency_ms: run.model_latency_ms,
        estimated_cost: null,
        started_at: run.started_at,
        completed_at: run.started_at,
      };
    });
  return buildUsageSummary(runs);
}

export function mockMissionPlan(missionNo: string) {
  const mission = mockMission(missionNo);
  if (!mission) return null;
  return buildDemoPlan(mission);
}

export function mockSeed(): DemoMissionSeed[] {
  return buildHistoricalMissions();
}

export function mockTimelineFallback(): TimelineEvent[] {
  return [];
}
