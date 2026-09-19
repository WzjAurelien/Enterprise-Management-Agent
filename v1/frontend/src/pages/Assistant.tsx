import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "@/api/client";
import type {
  ConversationSession,
  ConversationSessionSummary,
  MissionRead,
} from "@/api/types";
import { useChannel } from "@/hooks/useChannel";
import { useMissionPoll, type ActiveMission } from "@/hooks/useMissionPoll";
import { useMissionResume } from "@/hooks/useMissionResume";
import { LiveDot } from "@/components/ui/Motion";
import { EmptyState, LoadingRows, Panel, StatusChip, ToneChip } from "@/components/ui/Card";
import { EvidenceDrawer } from "@/components/mission/EvidenceDrawer";
import { BusinessAnswerText } from "@/components/mission/BusinessAnswerText";
import { MissionProcessDrawer } from "@/components/mission/MissionProcessDrawer";
import { MissionInspector } from "@/components/mission/MissionInspector";
import {
  DECISION_LABEL,
  DOMAIN_LABEL,
  SEVERITY_TONE,
  formatClock,
  formatDuration,
  presentFinding,
  PRIORITY_META,
  relativeTime,
  statusMeta,
} from "@/lib/format";

const SUGGESTIONS = [
  "最近公司有哪些需要优先处理的经营问题？",
  "星港咖啡的急单能不能按期交付？缺口和信用风险分别有多大？",
  "B-DAN-20260820-A 批次的三条投诉会影响哪些客户和库存？",
  "在减少临期报损的前提下，今天的可颂应该怎么调配？",
];

export default function AssistantPage() {
  const [params, setParams] = useSearchParams();
  const channel = useChannel();
  const sessionParam = params.get("session");
  const missionParam = params.get("mission");

  const [sessions, setSessions] = useState<ConversationSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [monitorMissions, setMonitorMissions] = useState<MissionRead[]>([]);
  const [monitorLoading, setMonitorLoading] = useState(true);
  // 任务中心已收敛到助手页：这里直接列全部任务，客户不必理解"任务"这层抽象。
  const [allMissions, setAllMissions] = useState<MissionRead[]>([]);
  const [allMissionsLoading, setAllMissionsLoading] = useState(true);
  const [missionsCursor, setMissionsCursor] = useState<number | null>(null);
  const [missionsStatus, setMissionsStatus] = useState<string>("");
  const [sidebarSection, setSidebarSection] = useState<
    "conversations" | "missions" | "monitoring"
  >("conversations");
  const [session, setSession] = useState<ConversationSession | null>(null);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 窄屏（<1280px）右侧过程面板会被隐藏，用抽屉保证任何宽度都能看到调查过程
  const [processOpen, setProcessOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [focusEvidence, setFocusEvidence] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"plan" | "findings" | "solutions" | "risk" | "timeline">(
    "plan",
  );
  const [elapsed, setElapsed] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  // 记录上一轮是否已经有结果，用来判断这一轮的结果是否"刚刚到达"
  const hadAnswerRef = useRef(false);

  const loadSessions = useCallback(async (cursor?: number | null) => {
    setSessionsLoading(true);
    try {
      const page = await api.sessions({ limit: 20, cursor: cursor ?? null });
      setSessions((prev) => (cursor ? [...prev, ...page.items] : page.items));
      setNextCursor(page.next_cursor);
    } catch {
      setSessions((prev) => (cursor ? prev : []));
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadSession = useCallback(async (sessionId: string) => {
    try {
      const detail = await api.session(sessionId);
      setSession(detail);
      return detail;
    } catch {
      setSession(null);
      return null;
    }
  }, []);

  const loadMonitorMissions = useCallback(async () => {
    setMonitorLoading(true);
    try {
      const page = await api.missions({ source_type: "MONITOR", limit: 20 });
      setMonitorMissions(page.items);
    } catch {
      setMonitorMissions([]);
    } finally {
      setMonitorLoading(false);
    }
  }, []);

  const loadAllMissions = useCallback(
    async (cursor?: number | null, status?: string) => {
      setAllMissionsLoading(true);
      try {
        const page = await api.missions({
          limit: 20,
          cursor: cursor ?? null,
          mission_status: status || undefined,
        });
        setAllMissions((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setMissionsCursor(page.next_cursor);
      } catch {
        setAllMissions((prev) => (cursor ? prev : []));
      } finally {
        setAllMissionsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (channel.channel === "checking") return;
    void loadSessions();
    void loadMonitorMissions();
    void loadAllMissions(null, "");
  }, [loadAllMissions, loadMonitorMissions, loadSessions, channel.channel]);

  useEffect(() => {
    if (channel.channel === "checking") return;
    if (sessionParam) {
      void loadSession(sessionParam);
    } else {
      setSession(null);
    }
  }, [sessionParam, loadSession, channel.channel]);

  const { active, start, reload, reset } = useMissionPoll((settled) => {
    void loadSessions();
    if (settled.sessionId) {
      void loadSession(settled.sessionId);
    }
  });

  const [resolvedMission, setResolvedMission] = useState<ActiveMission | null>(null);

  // 通过 URL 指定任务时（任务中心跳转）直接进入展示态。
  // 注意：用户切换会话时 URL 上的 mission 参数会被清掉（见会话列表点击处），
  // 否则这里会用旧参数的结论覆盖新会话的面板，出现"面板像上一个任务"的错乱。
  useEffect(() => {
    if (channel.channel === "checking") return;
    if (!missionParam || active?.missionNo === missionParam) return;
    let cancelled = false;
    void (async () => {
      try {
        const [mission, result, timeline] = await Promise.all([
          api.mission(missionParam),
          api.missionResult(missionParam).catch(() => null),
          api.missionTimeline(missionParam).catch(() => null),
        ]);
        if (cancelled) return;
        setSidebarSection(mission.source_type === "MONITOR" ? "monitoring" : "missions");
        setResolvedMission({
          missionNo: missionParam,
          sessionId: sessionParam ?? "",
          question: mission.title,
          startedAt: Date.parse(mission.created_at),
          status: mission.mission_status,
          mission,
          result,
          timeline,
          timedOut: false,
          error: null,
        });
      } catch {
        /* 任务不存在时保持空态 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [missionParam, sessionParam, active?.missionNo, channel.channel]);

  const displayed: ActiveMission | null = active ?? resolvedMission;
  const hasMission = Boolean(displayed && !displayed.lookupMissed);
  const messages = session?.messages ?? [];

  // 调试探针：仅开发模式可用，用于在浏览器里直接核对轮询与面板状态，
  // 避免靠猜测定位"面板没有渲染结果"这类时序问题。
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__mxAssistant = {
      sessionId: session?.session_id ?? null,
      sessionMessageCount: messages.length,
      sessionMissionNos: messages.map((message) => message.mission_no),
      activeMissionNo: active?.missionNo ?? null,
      activeStatus: active?.status ?? null,
      activeTimedOut: active?.timedOut ?? null,
      activeResultRunStatus: active?.result?.latest_run?.run_status ?? null,
      activeHasResult: Boolean(active?.result?.latest_run?.result),
      resolvedMissionNo: resolvedMission?.missionNo ?? null,
      resolvedHasResult: Boolean(resolvedMission?.result?.latest_run?.result),
      displayedMissionNo: displayed?.missionNo ?? null,
      displayedStatus: displayed?.status ?? null,
      missionParam,
    };
  }, [session, messages, active, resolvedMission, displayed, missionParam]);

  // 打开历史会话时，自动恢复该会话最后一轮任务的过程面板。
  //
  // 优先用消息上的 mission_no；但如果某一轮调查失败，ASSISTANT 消息永远不会写入，
  // 而旧数据的 USER 消息也没有绑定任务号，此时会话里就完全没有任务线索
  // （现象：用户提问"消失"、右侧面板空白）。所以再加一条兜底路径：
  // 按 mission.objective.conversation == session_id 反查任务。
  useEffect(() => {
    if (!session) return;
    const sessionId = session.session_id;
    const taggedMissionNo = [...session.messages]
      .reverse()
      .find((message) => message.mission_no)?.mission_no;

    if (taggedMissionNo) {
      if (
        active?.missionNo === taggedMissionNo ||
        resolvedMission?.missionNo === taggedMissionNo
      ) {
        return;
      }
    } else if (
      resolvedMission?.sessionId === sessionId ||
      active?.sessionId === sessionId
    ) {
      // 已经为该会话解析过任务（含反查失败的情况），不重复请求
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        let missionNo = taggedMissionNo ?? null;
        if (!missionNo) {
          const page = await api.missions({ limit: 100 });
          missionNo =
            page.items.find(
              (item) =>
                (item.objective as Record<string, unknown> | null)?.conversation ===
                sessionId,
            )?.mission_no ?? null;
        }
        if (!missionNo) {
          // 反查不到也要记下，避免每次渲染都重新扫描任务列表
          if (!cancelled) {
            setResolvedMission((prev) =>
              prev?.sessionId === sessionId && prev.lookupMissed
                ? prev
                : {
                    missionNo: "",
                    sessionId,
                    question: "",
                    startedAt: Date.now(),
                    status: "",
                    mission: null,
                    result: null,
                    timeline: null,
                    timedOut: false,
                    error: null,
                    lookupMissed: true,
                  },
            );
          }
          return;
        }
        const [mission, result, timeline] = await Promise.all([
          api.mission(missionNo),
          api.missionResult(missionNo).catch(() => null),
          api.missionTimeline(missionNo).catch(() => null),
        ]);
        if (cancelled) return;
        setResolvedMission({
          missionNo,
          sessionId,
          question: mission.title,
          startedAt: Date.parse(mission.created_at),
          status: mission.mission_status,
          mission,
          result,
          timeline,
          timedOut: false,
          error: null,
        });
      } catch {
        /* 任务读取失败时保持空态 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, active?.missionNo, active?.sessionId, resolvedMission?.missionNo, resolvedMission?.sessionId]);

  // 运行中显示已耗时；已结束后优先使用 Agent run 的起止时间。
  // mission.updated_at 还会被后续审批与复验更新，不能当作调查完成时间。
  const settledDuration = useMemo(() => {
    if (!displayed) return null;
    const latestRun = displayed.result?.latest_run ?? null;
    if (latestRun?.started_at && latestRun.completed_at) {
      const started = Date.parse(latestRun.started_at);
      const completed = Date.parse(latestRun.completed_at);
      if (!Number.isNaN(started) && !Number.isNaN(completed)) {
        return Math.max(completed - started, 0);
      }
    }
    const mission = displayed.mission ?? displayed.result?.mission ?? null;
    if (!mission) return null;
    const created = Date.parse(mission.created_at);
    const updated = Date.parse(mission.updated_at);
    if (Number.isNaN(created) || Number.isNaN(updated)) return null;
    return Math.max(updated - created, 0);
  }, [displayed]);

  useEffect(() => {
    if (!displayed || !statusMeta(displayed.status).running) {
      setElapsed(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - displayed.startedAt);
    }, 500);
    return () => window.clearInterval(timer);
  }, [displayed]);

  useEffect(() => {
    // 滚动策略要区分两种情形：
    // - 新消息刚发出：滚到底，让用户看到自己的提问与进度；
    // - 结果刚刚到达（这一轮从无结果变为有结果）：滚到**回答开头**。
    //
    // 真实现象：以前两种情况都 scrollIntoView 到底部，结果返回时整段回答
    // （实测 338px 高）被顶到视口上方 157px 之外，用户第一眼只能看到列表末尾的
    // "以下 N 项"，看起来就像"没有正面回答我"。
    const hasAnswer = Boolean(displayed?.result);
    const resultJustArrived = hasAnswer && !hadAnswerRef.current;
    hadAnswerRef.current = hasAnswer;

    if (resultJustArrived) {
      const answerStart = document.querySelector("[data-answer-start]");
      if (answerStart) {
        answerStart.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, displayed?.status, displayed?.result]);

  const submit = useCallback(
    async (question: string) => {
      const text = question.trim();
      if (!text || submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      setResolvedMission(null);
      try {
        const accepted = await start(text, session?.session_id ?? null);
        setDraft("");
        setInspectorTab("plan");
        if (!session) {
          const detail = await loadSession(accepted.session_id);
          if (detail) setParams({ session: accepted.session_id }, { replace: true });
        } else {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  messages: [
                    ...prev.messages,
                    {
                      message_id: Date.now(),
                      turn_no: accepted.turn_no,
                      role: "USER",
                      content: text,
                      mission_no: accepted.mission_no,
                      evidence_refs: [],
                      created_at: new Date().toISOString(),
                    },
                  ],
                }
              : prev,
          );
        }
        void loadSessions();
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : String(error));
      } finally {
        setSubmitting(false);
      }
    },
    [loadSession, loadSessions, session, setParams, start, submitting],
  );

  const running = displayed ? statusMeta(displayed.status).running : false;

  // 结果自愈：页面停在终态但还没有结果载荷时低频复查，
  // 避免"后端其实成功了、界面却停在没有结果"。
  useMissionResume(
    hasMission && displayed ? displayed.missionNo : null,
    Boolean(
      displayed &&
        !running &&
        !displayed.result?.latest_run?.result &&
        displayed.result?.latest_run?.run_status !== "FAILED",
    ),
    reload,
  );

  const openEvidence = useCallback((evidenceNo?: string) => {
    setFocusEvidence(evidenceNo ?? null);
    setDrawerOpen(true);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-5">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tightest text-ink">经营助手</h1>
          <p className="mt-1.5 text-sm text-muted">
            询问经营问题，查看数据结论和处理建议。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {channel.channel === "mock" ? (
            <ToneChip label="演示数据" tone="warn" />
          ) : (
            <ToneChip label="数据已连接" tone="ok" />
          )}
          {displayed ? (
            <button
              type="button"
              onClick={() => setProcessOpen(true)}
              className="btn-ghost px-3 py-1.5 text-xs xl:hidden"
              title="窄屏下右侧过程面板会被隐藏，这里可以打开调查过程"
            >
              查看调查过程
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              reset();
              setResolvedMission(null);
              setSession(null);
              setDraft("");
              setParams({}, { replace: true });
            }}
            className="btn-ghost px-3 py-1.5 text-xs"
          >
            新建会话
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[14rem_minmax(0,1fr)]">
        {/* 对话历史与巡查结果 */}
        <aside className="hidden min-h-0 flex-col border-r border-line lg:flex">
          <div className="border-b border-line px-3 py-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-canvas-alt p-1">
              {(
                [
                  { key: "conversations", label: "对话" },
                  { key: "missions", label: "任务" },
                  { key: "monitoring", label: "巡查" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={sidebarSection === item.key}
                  onClick={() => setSidebarSection(item.key)}
                  className={`rounded-md px-2 py-2 text-sm font-medium transition-colors ${
                    sidebarSection === item.key
                      ? "bg-surface text-ink"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between px-4 py-3">
            <span className="text-sm font-medium text-ink-soft">
              {sidebarSection === "conversations"
                ? "最近对话"
                : sidebarSection === "missions"
                  ? "全部任务"
                  : "最近巡查"}
            </span>
            <button
              type="button"
              onClick={() =>
                void (sidebarSection === "conversations"
                  ? loadSessions()
                  : sidebarSection === "missions"
                    ? loadAllMissions(null, missionsStatus)
                    : loadMonitorMissions())
              }
              className="text-xs text-muted transition-colors hover:text-ink"
            >
              刷新
            </button>
          </div>

          {sidebarSection === "missions" ? (
            <div className="flex flex-wrap gap-1.5 px-3 pb-2">
              {(
                [
                  { key: "", label: "全部" },
                  { key: "ACTION_PENDING", label: "等你批准" },
                  { key: "COMPLETED", label: "已完成" },
                  { key: "FAILED", label: "未成功" },
                ] as const
              ).map((filter) => (
                <button
                  key={filter.key || "all"}
                  type="button"
                  onClick={() => {
                    setMissionsStatus(filter.key);
                    void loadAllMissions(null, filter.key);
                  }}
                  className={`rounded-full border px-2.5 py-1 text-2xs transition-colors ${
                    missionsStatus === filter.key
                      ? "border-accent-line bg-accent-soft text-accent-deep"
                      : "border-line text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
            {sidebarSection === "conversations" ? (
              <>
                {sessionsLoading && sessions.length === 0 ? (
                  <LoadingRows rows={3} />
                ) : sessions.length === 0 ? (
                  <p className="px-2 py-4 text-xs leading-relaxed text-muted">
                    暂无对话。提出第一个经营问题后，对话会保存在这里。
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {sessions.map((item) => (
                      <li key={item.session_id}>
                        <button
                          type="button"
                          onClick={() => {
                            reset();
                            setResolvedMission(null);
                            setParams({ session: item.session_id }, { replace: true });
                          }}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors duration-200 ${
                            session?.session_id === item.session_id
                              ? "border-accent-line/40 bg-accent/[0.08]"
                              : "border-line bg-surface-sunken hover:border-line-strong hover:bg-canvas-alt"
                          }`}
                        >
                          <span className="line-clamp-2 text-sm leading-snug text-ink">
                            {item.title || "未命名会话"}
                          </span>
                          <span className="mt-1.5 block text-xs text-muted">
                            {item.turn_count} 轮 · {relativeTime(item.updated_at)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {nextCursor !== null ? (
                  <button
                    type="button"
                    onClick={() => void loadSessions(nextCursor)}
                    className="mt-3 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-xs text-ink-soft transition-colors hover:border-line-strong hover:bg-canvas-alt"
                  >
                    加载更多对话
                  </button>
                ) : null}
              </>
            ) : sidebarSection === "missions" ? (
              <>
                {allMissionsLoading && allMissions.length === 0 ? (
                  <LoadingRows rows={4} />
                ) : allMissions.length === 0 ? (
                  <p className="px-2 py-4 text-xs leading-relaxed text-muted">
                    暂无符合条件的任务。切换筛选条件，或直接在右侧提出经营问题。
                  </p>
                ) : (
                  <ul className="stagger-list space-y-1.5">
                    {allMissions.map((item) => {
                      return (
                        <li key={item.mission_no}>
                          <button
                            type="button"
                            onClick={() => {
                              reset();
                              setSession(null);
                              setResolvedMission(null);
                              setParams({ mission: item.mission_no }, { replace: true });
                              setProcessOpen(true);
                            }}
                            className={`w-full rounded-xl border px-3 py-3 text-left transition-colors duration-200 ${
                              missionParam === item.mission_no
                                ? "border-accent-line bg-accent-soft"
                                : "border-line bg-surface-sunken hover:border-line-strong hover:bg-canvas-alt"
                            }`}
                          >
                            <span className="line-clamp-2 text-sm font-medium leading-snug text-ink">
                              {item.title || "未命名任务"}
                            </span>
                            <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <StatusChip status={item.mission_status} />
                              <span className="text-muted">
                                {item.source_type === "MONITOR" ? "巡查发现" : "用户任务"}
                              </span>
                            </span>
                            <span className="num mt-1.5 block text-2xs text-faint">
                              {item.mission_no} · {relativeTime(item.created_at)} · 查看过程
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {missionsCursor !== null ? (
                  <button
                    type="button"
                    onClick={() => void loadAllMissions(missionsCursor, missionsStatus)}
                    disabled={allMissionsLoading}
                    className="mt-3 w-full rounded-xl border border-line bg-surface-sunken px-3 py-2 text-xs text-ink-soft transition-colors hover:border-line-strong hover:bg-canvas-alt disabled:opacity-50"
                  >
                    {allMissionsLoading ? "加载中…" : "加载更多任务"}
                  </button>
                ) : null}
              </>
            ) : monitorLoading && monitorMissions.length === 0 ? (
              <LoadingRows rows={3} />
            ) : monitorMissions.length === 0 ? (
              <p className="px-2 py-4 text-xs leading-relaxed text-muted">
                暂无巡查结果。定时巡查或手动巡查完成后，结果会显示在这里。
              </p>
            ) : (
              <ul className="space-y-1.5">
                {monitorMissions.map((item) => {
                  const itemPriority = PRIORITY_META[item.priority];
                  return (
                    <li key={item.mission_no}>
                      <button
                        type="button"
                        onClick={() => {
                          reset();
                          setSession(null);
                          setResolvedMission(null);
                          setParams({ mission: item.mission_no }, { replace: true });
                        }}
                        className={`w-full rounded-xl border px-3 py-3 text-left transition-colors duration-200 ${
                          missionParam === item.mission_no
                            ? "border-accent-line bg-accent-soft"
                            : "border-line bg-surface-sunken hover:border-line-strong hover:bg-canvas-alt"
                        }`}
                      >
                        <span className="line-clamp-2 text-sm font-medium leading-snug text-ink">
                          {item.title || "经营巡查"}
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <StatusChip status={item.mission_status} />
                          <span className="text-muted">{itemPriority.label}优先级</span>
                        </span>
                        <span className="mt-1.5 block text-2xs text-faint">
                          {relativeTime(item.created_at)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* 对话区：气泡与输入框共用同一列宽，避免上下错位 */}
        <section className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-7">
            <div className="mx-auto w-full max-w-3xl">
              {messages.length === 0 && !hasMission ? (
                <WelcomePanel onPick={(question) => void submit(question)} />
              ) : (
                <div className="stagger-list space-y-5">
                  {messages
                    .filter(
                      (message) =>
                        !(
                          message.role.toUpperCase() === "ASSISTANT" &&
                          message.mission_no &&
                          message.mission_no === displayed?.missionNo
                        ),
                    )
                    .map((message) => (
                    <ChatBubble
                      key={`${message.message_id}-${message.turn_no}`}
                      role={message.role}
                      content={message.content}
                      createdAt={message.created_at}
                      missionNo={message.mission_no}
                      evidenceRefs={message.evidence_refs}
                      onOpenEvidence={openEvidence}
                      onOpenMission={(missionNo) => {
                        setParams(
                          session
                            ? { session: session.session_id, mission: missionNo }
                            : { mission: missionNo },
                          { replace: true },
                        );
                        setInspectorTab("timeline");
                      }}
                    />
                    ))}

                  {hasMission && displayed ? (
                    <MissionStatusCard
                      active={displayed}
                      elapsed={elapsed}
                      settledDuration={settledDuration}
                      result={displayed.result}
                      onReload={reload}
                      onSelectTab={(tab) => {
                        setInspectorTab(tab);
                        setDetailOpen(true);
                        setParams(
                          session
                            ? { session: session.session_id, mission: displayed.missionNo }
                            : { mission: displayed.missionNo },
                          { replace: true },
                        );
                      }}
                    />
                  ) : null}

                  {submitError ? (
                    <div className="rounded-xl border border-signal-danger/40 bg-signal-danger-soft px-4 py-3 text-xs leading-relaxed text-signal-danger">
                      {submitError}
                    </div>
                  ) : null}

                  {displayed?.lookupMissed ? (
                    <div className="rounded-xl border border-signal-warn/40 bg-signal-warn-soft px-4 py-3 text-xs leading-relaxed text-signal-warn">
                      这一轮提问没有可关联的任务记录：调查在写入助手回复前就终止了，
                      因此没有生成交付结果。重新提问即可发起一次新的调查。
                    </div>
                  ) : null}

                  <div ref={bottomRef} />
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-line bg-canvas-alt px-5 py-4 sm:px-7">
            <div className="mx-auto max-w-3xl">
              <div className="mb-3 flex flex-wrap gap-2">
                {SUGGESTIONS.slice(0, messages.length ? 2 : 4).map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={submitting || running}
                    onClick={() => void submit(suggestion)}
                    className="rounded-full border border-line bg-surface-sunken px-3 py-1.5 text-xs text-muted transition-colors duration-200 hover:border-accent-line hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
              <div className="relative">
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      void submit(draft);
                    }
                  }}
                  rows={2}
                  maxLength={5000}
                  placeholder="描述一个模糊的经营目标，例如：在不突破信用政策的前提下尽量按期交付星港咖啡的急单"
                  className="field pr-32"
                />
                <div className="absolute bottom-3 right-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting || running || !draft.trim()}
                    onClick={() => void submit(draft)}
                    className="btn-primary px-3.5 py-1.5 text-xs"
                  >
                    {running ? "调查中" : submitting ? "提交中" : "提交任务"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

      </div>

      <MissionDetailDrawer
        open={detailOpen}
        active={hasMission ? displayed : null}
        running={running}
        tab={inspectorTab}
        onOpenEvidence={openEvidence}
        onClose={() => setDetailOpen(false)}
      />

      <MissionProcessDrawer
        open={processOpen}
        missionNo={missionParam ?? displayed?.missionNo ?? null}
        onClose={() => setProcessOpen(false)}
      />

      <EvidenceDrawer
        open={drawerOpen}
        missionNo={hasMission ? (displayed?.missionNo ?? null) : null}
        focusEvidenceNo={focusEvidence}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}

function WelcomePanel({ onPick }: { onPick: (question: string) => void }) {
  return (
    <div
      className="mx-auto max-w-3xl"
    >
      <Panel className="overflow-hidden">
        <h2 className="text-xl font-semibold tracking-tight text-ink">
          想先看哪件事？
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          选择一个常见问题，或在下方直接提问。
        </p>
        <div className="stagger-list mt-5 grid gap-2 sm:grid-cols-2">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onPick(suggestion)}
              className="group rounded-xl border border-line bg-surface-sunken px-4 py-3.5 text-left transition-colors duration-200 hover:border-accent-line hover:bg-accent-soft"
            >
              <span className="block text-sm leading-relaxed text-ink-soft group-hover:text-ink">
                {suggestion}
              </span>
            </button>
          ))}
        </div>
      </Panel>

      <p className="mt-4 px-1 text-sm leading-relaxed text-muted">
        当前只查询企业数据；涉及库存、客户或排产变更时，需要负责人确认。
      </p>
    </div>
  );
}

function ChatBubble({
  role,
  content,
  createdAt,
  missionNo,
  evidenceRefs,
  onOpenEvidence,
  onOpenMission,
}: {
  role: string;
  content: string;
  createdAt: string;
  missionNo: string | null;
  evidenceRefs: string[];
  onOpenEvidence: (evidenceNo?: string) => void;
  onOpenMission: (missionNo: string) => void;
}) {
  const isUser = role.toUpperCase() === "USER";
  return (
    <div
      className={`flex gap-3 ${isUser ? "flex-row-reverse" : ""}`}
    >
      <span
        className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] ${
          isUser
            ? "border-line bg-canvas-alt text-muted"
            : "border-accent-line bg-accent/[0.12] text-accent"
        }`}
      >
        {isUser ? "你" : "AI"}
      </span>
      <div className={`min-w-0 max-w-[85%] ${isUser ? "text-right" : ""}`}>
        <div
          className={`inline-block rounded-2xl border px-4 py-3 text-left text-sm leading-relaxed ${
            isUser
              ? "border-line bg-canvas-alt text-ink"
              : "border-accent-line/20 bg-accent/[0.045] text-ink"
          }`}
        >
          {isUser ? (
            <p className="whitespace-pre-wrap">{content}</p>
          ) : (
            <BusinessAnswerText>{content}</BusinessAnswerText>
          )}
          {evidenceRefs.length ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {evidenceRefs.map((evidenceNo) => (
                <button
                  key={evidenceNo}
                  type="button"
                  onClick={() => onOpenEvidence(evidenceNo)}
                  className="num chip border-accent-line/25 bg-accent/[0.08] text-accent transition-colors duration-200 hover:border-accent-line/50"
                >
                  {evidenceNo}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div
          className={`mt-1.5 flex items-center gap-3 text-xs text-faint ${
            isUser ? "justify-end" : ""
          }`}
        >
          <span className="num">{formatClock(createdAt)}</span>
          {missionNo ? (
            <button
              type="button"
              onClick={() => onOpenMission(missionNo)}
              className="transition-colors hover:text-accent"
            >
              查看任务记录
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const PROGRESS_PHASES = [
  { key: "UNDERSTAND", label: "理解问题" },
  { key: "PLAN", label: "制定计划" },
  { key: "INVESTIGATE", label: "查询与核验" },
  { key: "SYNTHESIZE", label: "整理结论" },
  { key: "RISK_REVIEW", label: "风险审查" },
];

function MissionStatusCard({
  active,
  elapsed,
  settledDuration,
  result,
  onReload,
  onSelectTab,
}: {
  active: ActiveMission;
  elapsed: number;
  settledDuration: number | null;
  result: ActiveMission["result"];
  onReload: () => void;
  onSelectTab: (tab: "plan" | "findings" | "solutions" | "risk" | "timeline") => void;
}) {
  const meta = statusMeta(active.status);
  const running = meta.running;
  const payload = result?.latest_run?.result ?? null;
  const progressEvents = (active.timeline?.events ?? []).filter(
    (event) => event.event_type === "PROGRESS",
  );
  const planEvent = [...(active.timeline?.events ?? [])]
    .reverse()
    .find((event) => event.event_type === "PLAN_CREATED");
  const planSteps = (active.timeline?.events ?? []).filter(
    (event) =>
      event.event_type === "PLAN_STEP" &&
      !String(event.details.step_key ?? "").startsWith("runtime_"),
  );
  const latestProgress = progressEvents.at(-1) ?? null;
  const latestPhase = String(latestProgress?.details.phase ?? "UNDERSTAND");
  const normalizedPhase = latestPhase === "VALIDATE" ? "INVESTIGATE" : latestPhase === "SOLUTIONS" || latestPhase === "DELIVER" ? "RISK_REVIEW" : latestPhase;
  const currentPhaseIndex = Math.max(
    PROGRESS_PHASES.findIndex((phase) => phase.key === normalizedPhase),
    0,
  );
  const answerFindings = payload?.answer.findings ?? [];
  const riskFindings = answerFindings.filter((finding) => (finding.role ?? "RISK") === "RISK");
  const priorityFindings = (riskFindings.length ? riskFindings : answerFindings).slice(0, 3);
  const recommended = payload?.solution_portfolio?.candidates.find(
    (candidate) => candidate.solution_key === payload.solution_portfolio?.recommended_solution_key,
  );
  const recommendedRisk = payload?.risk_assessments.find(
    (assessment) => assessment.solution_key === recommended?.solution_key,
  );

  return (
    <div
      className="border-y border-line py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <StatusChip status={active.status} />
          {active.timedOut ? <ToneChip label="轮询已暂停" tone="warn" /> : null}
        </div>
        <div className="flex items-center gap-3">
          {running ? (
            <span className="flex items-center gap-2 text-xs text-muted">
              <LiveDot />
              已耗时 {formatDuration(elapsed)}
            </span>
          ) : (
            <span className="text-xs text-muted">
              用时 {formatDuration(settledDuration ?? undefined)}
            </span>
          )}
          {running ? (
            <button type="button" onClick={onReload} className="btn-ghost px-3 py-1.5 text-[11px]">
              刷新
            </button>
          ) : null}
        </div>
      </div>

      {running ? (
        <div className="mt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-ink">
                {latestProgress?.title ?? "正在启动经营调查"}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                {String(latestProgress?.details.summary ?? "正在读取任务约束并准备调查计划。")}
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-5 gap-1.5">
            {PROGRESS_PHASES.map((phase, index) => {
              const done = index < currentPhaseIndex;
              const current = index === currentPhaseIndex;
              return (
                <div key={phase.key} className="min-w-0">
                  <div
                    className={`h-1 rounded-full ${
                      done ? "bg-signal-ok" : current ? "bg-accent" : "bg-canvas-alt"
                    }`}
                  />
                  <div className={`mt-2 truncate text-xs ${current ? "text-ink" : "text-muted"}`}>
                    {phase.label}
                  </div>
                </div>
              );
            })}
          </div>

          {planEvent ? (
            <div className="mt-5 rounded-xl border border-line bg-surface-sunken p-4">
              <div className="text-sm font-semibold text-ink">调查计划</div>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                将按以下步骤核对业务数据，取得新证据时会自动调整。
              </p>
              {planSteps.length ? (
                <ol className="mt-3 flex flex-wrap gap-2">
                  {planSteps.map((step, index) => (
                    <li
                      key={step.event_id}
                      className="rounded-lg border border-line bg-surface-sunken px-2.5 py-1.5 text-xs text-ink-soft"
                    >
                      {index + 1}. {step.title}
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 space-y-2">
            {progressEvents.slice(-3).map((event) => (
              <div key={event.event_id} className="flex items-start justify-between gap-4 text-sm">
                <span className="min-w-0 text-muted">
                  <span className="mr-2 text-signal-ok">✓</span>
                  {event.title}
                </span>
                <span className="num shrink-0 text-faint">{formatClock(event.occurred_at)}</span>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onSelectTab("plan")}
              className="btn-ghost px-3 py-2 text-sm"
            >
              查看调查计划
            </button>
            <button
              type="button"
              onClick={() => onSelectTab("timeline")}
              className="btn-ghost px-3 py-2 text-sm"
            >
              查看全部过程
            </button>
          </div>
        </div>
      ) : payload ? (
        <div className="mt-5" data-answer-start="">
          <div className="border-b border-line pb-5">
            {/*
              回答正文放在最显眼的位置。
              旧实现这里写死了"当前有 N 项经营问题需要优先关注"当 h2，
              把模型真正回答问题的 summary 压成下面的小字副标题 ——
              于是客户问"某批次影响哪些客户和库存"，第一眼看到的永远是
              "当前有 N 项经营问题需要优先关注"，答非所问。
            */}
            <BusinessAnswerText className="text-base leading-relaxed text-ink">
              {payload.answer.summary}
            </BusinessAnswerText>
            {priorityFindings.length ? (
              <p className="mt-3 text-xs text-muted">
                以下 {priorityFindings.length} 项按风险程度排列
                {riskFindings.length > priorityFindings.length
                  ? `（共 ${riskFindings.length} 项经营风险）`
                  : ""}
                。
              </p>
            ) : null}
          </div>

          <div>
            {priorityFindings.map((finding, index) => {
              const presentation = presentFinding(finding, payload.observations);
              return (
                <article
                  key={`${finding.domain}-${finding.statement}`}
                  className="grid gap-3 border-b border-line py-5 sm:grid-cols-[2rem_minmax(0,1fr)_auto]"
                >
                  <span className="pt-0.5 text-sm font-semibold text-muted">{index + 1}</span>
                  <div>
                    <h3 className="text-base font-bold leading-relaxed text-ink">
                      {presentation.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
                      {presentation.description}
                    </p>
                    <p className="mt-2 text-sm font-medium text-signal-risk">
                      {presentation.severity}
                      {presentation.metric ? ` · ${presentation.metric}` : ""}
                    </p>
                    <p className="mt-3 text-sm leading-relaxed text-muted">
                      <span className="font-semibold text-ink">建议：</span>
                      {finding.recommended_action}
                    </p>
                  </div>
                  <ToneChip
                    label={`${DOMAIN_LABEL[finding.domain] ?? finding.domain} · ${finding.evidence_numbers.length}项证据`}
                    tone={SEVERITY_TONE[finding.severity] ?? "idle"}
                    className="self-start justify-self-start whitespace-nowrap sm:justify-self-end"
                  />
                </article>
              );
            })}
          </div>

          {recommended ? (
            <div className="mt-6 border-l-2 border-accent-line bg-accent/[0.055] px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-base font-bold text-ink">推荐处理方案：{recommended.title}</div>
                {recommendedRisk ? (
                  <span className="text-xs font-medium text-signal-risk">
                    {DECISION_LABEL[recommendedRisk.decision] ?? recommendedRisk.decision}
                  </span>
                ) : null}
              </div>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{recommended.summary}</p>
              {payload?.solution_portfolio?.recommendation_reason ? (
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  <span className="font-semibold text-ink">推荐理由：</span>
                  {payload.solution_portfolio.recommendation_reason}
                </p>
              ) : null}
              <div className="mt-4 border-t border-line pt-3">
                <div className="text-sm font-semibold text-ink">执行步骤</div>
                <ol className="mt-3 space-y-3">
                  {recommended.actions.map((action, index) => (
                    <li key={`${action.title}-${index}`} className="grid gap-2 sm:grid-cols-[1.5rem_minmax(0,1fr)]">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-canvas-alt text-xs font-semibold text-ink">
                        {index + 1}
                      </span>
                      <div>
                        <div className="text-sm font-semibold leading-relaxed text-ink">{action.title}</div>
                        <p className="mt-1 text-sm leading-relaxed text-muted">{action.description}</p>
                        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                          <span>负责人：{action.owner_role || "待确认"}</span>
                          <span>时限：{action.time_window || "待确认"}</span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted">
                          完成标准：{action.completion_criteria || "形成可复核记录并完成内部确认"}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ) : null}

          <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onSelectTab("solutions")}
              className={`${recommended ? "btn-primary" : "btn-ghost"} flex h-11 w-full items-center justify-center px-3 text-center text-sm leading-tight`}
            >
              {payload?.goal_spec.solution_requirement === "NOT_NEEDED"
                ? "查看方案判断"
                : payload?.goal_spec.solution_requirement === "OPTIONAL"
                  ? "查看交付范围"
                  : "查看处理方案"}
            </button>
            <button type="button" onClick={() => onSelectTab("timeline")} className="btn-ghost flex h-11 w-full items-center justify-center px-3 text-center text-sm leading-tight">
              完整任务详情
            </button>
            <button type="button" onClick={() => onSelectTab("findings")} className="btn-ghost flex h-11 w-full items-center justify-center px-3 text-center text-sm leading-tight">
              证据与数据缺口
            </button>
          </div>

          {active.status === "ACTION_PENDING" ? (
            <p className="mt-4 text-sm leading-relaxed text-muted">
              调查和方案已经完成；涉及库存、客户或排产变更的动作仍需人工审批。
            </p>
          ) : null}
        </div>
      ) : result?.latest_run?.run_status === "FAILED" ? (
        <div className="mt-3 space-y-2">
          <p className="rounded-lg border border-signal-danger/40 bg-signal-danger-soft px-3 py-2.5 text-sm leading-relaxed text-signal-danger">
            本次调查运行失败，未生成结构化交付物。已完成的工具调用与证据仍保存在审计时间线中，
            可据此判断失败发生在哪一步，或直接重新运行调查。
          </p>
          <button type="button" onClick={() => onSelectTab("timeline")} className="btn-ghost px-3 py-2 text-sm">
            查看失败详情
          </button>
        </div>
      ) : result?.latest_run?.run_status === "RUNNING" ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          任务已进入终态，但后端仍在写入运行结果（生成方案 → 风险审查 → 落库）。
          页面会继续轮询，结果写入后自动显示。
        </p>
      ) : (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          任务已结束，但该运行没有返回结构化结果。可读取时间线确认失败原因，或重新运行调查。
        </p>
      )}
    </div>
  );
}

function MissionDetailDrawer({
  open,
  active,
  running,
  tab,
  onOpenEvidence,
  onClose,
}: {
  open: boolean;
  active: ActiveMission | null;
  running: boolean;
  tab: "plan" | "findings" | "solutions" | "risk" | "timeline";
  onOpenEvidence: (evidenceNo?: string) => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-canvas/65" onClick={onClose}>
      <aside
        onClick={(event) => event.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-line bg-canvas shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div>
            <div className="text-sm font-semibold text-ink">完整任务详情</div>
            <div className="num mt-1 text-2xs text-faint">{active?.missionNo ?? "—"}</div>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost px-3 py-1.5 text-xs">关闭</button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {active ? (
            <MissionInspector
              result={active.result?.latest_run?.result ?? null}
              timeline={active.timeline}
              loading={running}
              defaultTab={tab}
              onOpenEvidence={onOpenEvidence}
            />
          ) : (
            <div className="p-5"><EmptyState title="暂无任务" description="提交经营问题后可查看完整任务详情。" /></div>
          )}
        </div>
      </aside>
    </div>
  );
}
