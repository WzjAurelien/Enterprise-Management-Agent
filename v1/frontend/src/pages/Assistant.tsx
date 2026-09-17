import { motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "@/api/client";
import type {
  ConversationSession,
  ConversationSessionSummary,
  TimelineEvent,
} from "@/api/types";
import { useChannel } from "@/hooks/useChannel";
import { useMissionPoll, type ActiveMission } from "@/hooks/useMissionPoll";
import { useMissionResume } from "@/hooks/useMissionResume";
import { EASE, LiveDot } from "@/components/ui/Motion";
import { EmptyState, LoadingRows, Panel, StatusChip, ToneChip } from "@/components/ui/Card";
import { EvidenceDrawer } from "@/components/mission/EvidenceDrawer";
import { MissionInspector, RunSummaryStrip } from "@/components/mission/MissionInspector";
import {
  formatClock,
  formatDuration,
  formatNumber,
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
  const [session, setSession] = useState<ConversationSession | null>(null);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focusEvidence, setFocusEvidence] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"plan" | "findings" | "solutions" | "risk" | "timeline">(
    "plan",
  );
  const [elapsed, setElapsed] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (sessionParam) {
      void loadSession(sessionParam);
    } else {
      setSession(null);
    }
  }, [sessionParam, loadSession]);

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
  }, [missionParam, sessionParam, active?.missionNo]);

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

  // 运行中显示已耗时；已结束的任务直接显示从创建到完成的时长
  const settledDuration = useMemo(() => {
    if (!displayed) return null;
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

  const timelineSummary = useMemo(() => {
    const events: TimelineEvent[] = displayed?.timeline?.events ?? [];
    const tools = events.filter((event) => event.event_type === "TOOL_INVOCATION").length;
    const plans = new Set(
      events.filter((event) => event.event_type === "PLAN_CREATED").map((event) => event.title),
    ).size;
    return { tools, plans };
  }, [displayed?.timeline]);

  return (
    <div className="flex h-[100dvh] flex-col">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-6 py-5">
        <div className="min-w-0">
          <div className="label mb-1.5">Operations Assistant</div>
          <h1 className="text-xl font-semibold tracking-tightest text-mist-50">经营助手</h1>
          <p className="mt-1 text-xs text-mist-300">
            异步提交长任务 → 轮询任务状态 → 读取结果与时间线。历史对话只用于理解指代，经营事实每轮重新查询数据库。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {channel.channel === "mock" ? (
            <ToneChip label="演示数据通道" tone="warn" />
          ) : (
            <ToneChip label="真实后端通道" tone="ok" />
          )}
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

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)_28rem]">
        {/* 会话列表 */}
        <aside className="hidden min-h-0 flex-col border-r border-white/[0.06] lg:flex">
          <div className="flex items-center justify-between px-4 py-3">
            <span className="label">会话</span>
            <button
              type="button"
              onClick={() => void loadSessions()}
              className="font-mono text-2xs uppercase tracking-[0.14em] text-mist-300 transition-colors hover:text-mist-100"
            >
              刷新
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
            {sessionsLoading && sessions.length === 0 ? (
              <LoadingRows rows={3} />
            ) : sessions.length === 0 ? (
              <p className="px-2 py-4 text-xs leading-relaxed text-mist-300">
                暂无会话。提出第一个经营问题后，这里会记录每一轮任务与证据编号。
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
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition-all duration-300 ease-silk ${
                        session?.session_id === item.session_id
                          ? "border-amber-core/40 bg-amber-core/[0.08]"
                          : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.13] hover:bg-white/[0.04]"
                      }`}
                    >
                      <span className="line-clamp-2 text-xs leading-snug text-mist-100">
                        {item.title || "未命名会话"}
                      </span>
                      <span className="mt-1.5 flex items-center justify-between">
                        <span className="num text-[10px] text-mist-300/70">
                          {item.turn_count} 轮 · {relativeTime(item.updated_at)}
                        </span>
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
                className="mt-3 w-full rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs text-mist-200 transition-all hover:border-white/[0.15] hover:bg-white/[0.05]"
              >
                加载更多会话
              </button>
            ) : null}
          </div>
        </aside>

        {/* 对话区：气泡与输入框共用同一列宽，避免上下错位 */}
        <section className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-7">
            <div className="mx-auto w-full max-w-3xl">
              {messages.length === 0 && !hasMission ? (
                <WelcomePanel onPick={(question) => void submit(question)} />
              ) : (
                <div className="space-y-5">
                  {messages.map((message) => (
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
                      timelineSummary={timelineSummary}
                      onReload={reload}
                      onOpenEvidence={() => openEvidence()}
                      onSelectTab={(tab) => {
                        setInspectorTab(tab);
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
                    <div className="rounded-xl border border-signal-danger/25 bg-signal-danger/[0.07] px-4 py-3 text-xs leading-relaxed text-signal-danger">
                      {submitError}
                    </div>
                  ) : null}

                  {displayed?.lookupMissed ? (
                    <div className="rounded-xl border border-signal-warn/25 bg-signal-warn/[0.06] px-4 py-3 text-xs leading-relaxed text-signal-warn/90">
                      这一轮提问没有可关联的任务记录：调查在写入助手回复前就终止了，
                      因此没有生成交付结果。重新提问即可发起一次新的调查。
                    </div>
                  ) : null}

                  <div ref={bottomRef} />
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-white/[0.06] bg-ink-950/60 px-5 py-4 backdrop-blur-xl sm:px-7">
            <div className="mx-auto max-w-3xl">
              <div className="mb-3 flex flex-wrap gap-2">
                {SUGGESTIONS.slice(0, messages.length ? 2 : 4).map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={submitting || running}
                    onClick={() => void submit(suggestion)}
                    className="rounded-full border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[11px] text-mist-300 transition-all duration-300 ease-silk hover:border-amber-core/35 hover:bg-amber-core/[0.07] hover:text-amber-glow disabled:cursor-not-allowed disabled:opacity-40"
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
                  <span className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-mist-300/60 sm:block">
                    ⌘/Ctrl + Enter
                  </span>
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

        {/* 调查过程面板 */}
        <aside className="hidden min-h-0 flex-col border-l border-white/[0.06] xl:flex">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
            <span className="label">调查过程</span>
            {hasMission && displayed ? (
              <span className="num text-2xs text-mist-300/70">{displayed.missionNo}</span>
            ) : null}
          </div>
          <div className="min-h-0 flex-1">
            {hasMission && displayed ? (
              <MissionInspector
                result={displayed.result?.latest_run?.result ?? null}
                timeline={displayed.timeline}
                loading={running}
                defaultTab={inspectorTab}
                onOpenEvidence={openEvidence}
              />
            ) : (
              <div className="p-4">
                <EmptyState
                  title="尚未选择任务"
                  description="提交经营问题或从会话历史中选择一条记录，即可查看计划版本、工具轨迹与证据链。"
                />
              </div>
            )}
          </div>
        </aside>
      </div>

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
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease: EASE }}
      className="mx-auto max-w-3xl"
    >
      <Panel className="overflow-hidden">
        <div className="label mb-2">Start Here</div>
        <h2 className="text-lg font-semibold tracking-tight text-mist-50">
          用一个模糊的经营目标开始
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-mist-300">
          Agent 会自行拆解计划、调用受控工具取证、在证据不足时重规划，并在生成方案后按风险决定
          自动处理还是提交审批。下面这些问题都可以直接提交。
        </p>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          {SUGGESTIONS.map((suggestion, index) => (
            <motion.button
              key={suggestion}
              type="button"
              onClick={() => onPick(suggestion)}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.44, ease: EASE, delay: 0.1 + index * 0.05 }}
              className="group rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3.5 text-left transition-all duration-400 ease-silk hover:border-amber-core/35 hover:bg-amber-core/[0.06]"
            >
              <span className="block text-xs leading-relaxed text-mist-200 group-hover:text-mist-50">
                {suggestion}
              </span>
              <span className="mt-2 block font-mono text-[10px] uppercase tracking-[0.14em] text-mist-300/60 group-hover:text-amber-glow">
                提交 →
              </span>
            </motion.button>
          ))}
        </div>
      </Panel>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          { title: "只读接入", desc: "只查询 agent_* 视图，不修改任何业务表" },
          { title: "证据约束", desc: "关键结论必须绑定证据编号，覆盖率 100%" },
          { title: "风险门控", desc: "L2/L3 动作在人工审批前不可执行" },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-xl border border-white/[0.06] bg-white/[0.015] px-4 py-3.5"
          >
            <div className="text-xs font-medium text-mist-100">{item.title}</div>
            <div className="mt-1 text-[11px] leading-relaxed text-mist-300">{item.desc}</div>
          </div>
        ))}
      </div>
    </motion.div>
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
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.46, ease: EASE }}
      className={`flex gap-3 ${isUser ? "flex-row-reverse" : ""}`}
    >
      <span
        className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px] ${
          isUser
            ? "border-white/10 bg-white/[0.04] text-mist-300"
            : "border-amber-core/30 bg-amber-core/[0.12] text-amber-glow"
        }`}
      >
        {isUser ? "你" : "AI"}
      </span>
      <div className={`min-w-0 max-w-[85%] ${isUser ? "text-right" : ""}`}>
        <div
          className={`inline-block rounded-2xl border px-4 py-3 text-left text-sm leading-relaxed ${
            isUser
              ? "border-white/[0.08] bg-white/[0.035] text-mist-100"
              : "border-amber-core/20 bg-amber-core/[0.045] text-mist-100"
          }`}
        >
          <p className="whitespace-pre-wrap">{content}</p>
          {evidenceRefs.length ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {evidenceRefs.map((evidenceNo) => (
                <button
                  key={evidenceNo}
                  type="button"
                  onClick={() => onOpenEvidence(evidenceNo)}
                  className="num chip border-amber-core/25 bg-amber-core/[0.08] text-amber-glow transition-all duration-300 hover:border-amber-core/50"
                >
                  {evidenceNo}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div
          className={`mt-1.5 flex items-center gap-3 text-[10px] text-mist-300/60 ${
            isUser ? "justify-end" : ""
          }`}
        >
          <span className="num">{formatClock(createdAt)}</span>
          {missionNo ? (
            <button
              type="button"
              onClick={() => onOpenMission(missionNo)}
              className="num transition-colors hover:text-amber-glow"
            >
              {missionNo}
            </button>
          ) : null}
        </div>
      </div>
    </motion.div>
  );
}

const STAGE_HINTS = [
  "正在理解目标与约束",
  "正在生成调查计划",
  "正在调用受控工具取证",
  "正在校验约束与证据",
  "正在生成候选方案",
  "正在计算风险等级",
];

function MissionStatusCard({
  active,
  elapsed,
  settledDuration,
  result,
  timelineSummary,
  onReload,
  onOpenEvidence,
  onSelectTab,
}: {
  active: ActiveMission;
  elapsed: number;
  settledDuration: number | null;
  result: ActiveMission["result"];
  timelineSummary: { tools: number; plans: number };
  onReload: () => void;
  onOpenEvidence: () => void;
  onSelectTab: (tab: "plan" | "findings" | "solutions" | "risk" | "timeline") => void;
}) {
  const meta = statusMeta(active.status);
  const running = meta.running;
  const payload = result?.latest_run?.result ?? null;
  const hintIndex = Math.min(Math.floor(elapsed / 4000), STAGE_HINTS.length - 1);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="rounded-2xl border border-amber-core/20 bg-gradient-to-b from-amber-core/[0.06] to-transparent p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <StatusChip status={active.status} />
          <span className="num text-2xs text-mist-300/70">{active.missionNo}</span>
          {active.timedOut ? <ToneChip label="轮询已暂停" tone="warn" /> : null}
        </div>
        <div className="flex items-center gap-3">
          {running ? (
            <span className="num flex items-center gap-2 text-2xs text-mist-300">
              <LiveDot />
              已耗时 {formatDuration(elapsed)}
            </span>
          ) : (
            <span className="num text-2xs text-mist-300">
              用时 {formatDuration(settledDuration ?? undefined)}
            </span>
          )}
          <button type="button" onClick={onReload} className="btn-ghost px-3 py-1.5 text-[11px]">
            {running ? "手动刷新" : "重新读取"}
          </button>
        </div>
      </div>

      {running ? (
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs text-mist-200">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 animate-breathe rounded-full bg-amber-core" />
              {STAGE_HINTS[hintIndex]}
            </span>
            <span className="num text-2xs text-mist-300/70">
              计划 v{active.mission?.current_plan_version ?? 1} · 工具 {timelineSummary.tools} 次
            </span>
          </div>
          <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div className="h-full w-1/3 animate-sweep rounded-full bg-gradient-to-r from-transparent via-amber-core/80 to-transparent" />
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-mist-300">
            后端正在后台运行调查；页面每 2.5 秒轮询一次任务状态，进入终态后自动停止。
          </p>
        </div>
      ) : payload ? (
        <div className="mt-4 space-y-3">
          <RunSummaryStrip
            result={payload}
            durationMs={result?.latest_run?.model_latency_ms}
          />
          <p className="text-sm leading-relaxed text-mist-100">{payload.answer.summary}</p>
          <div className="flex flex-wrap items-center gap-2">
            {payload.answer.findings.slice(0, 4).map((finding) => (
              <span
                key={finding.statement}
                className="num rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[10px] text-mist-300"
              >
                {finding.domain} · {finding.evidence_numbers.length} 证据
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onSelectTab("findings")} className="btn-ghost px-3 py-1.5 text-xs">
              证据发现
            </button>
            <button type="button" onClick={() => onSelectTab("solutions")} className="btn-ghost px-3 py-1.5 text-xs">
              候选方案
            </button>
            <button type="button" onClick={() => onSelectTab("risk")} className="btn-ghost px-3 py-1.5 text-xs">
              风险门控
            </button>
            <button type="button" onClick={onOpenEvidence} className="btn-primary px-3 py-1.5 text-xs">
              查看证据链
            </button>
          </div>
          {active.status === "ACTION_PENDING" ? (
            <p className="rounded-lg border border-signal-risk/20 bg-signal-risk/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-signal-risk/90">
              当前任务以 ACTION_PENDING 结束：方案已生成，等待人工审批或后续执行阶段。这代表调查成功，而不是失败。
            </p>
          ) : null}
        </div>
      ) : result?.latest_run?.run_status === "FAILED" ? (
        <div className="mt-3 space-y-2">
          <p className="rounded-lg border border-signal-danger/25 bg-signal-danger/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-signal-danger">
            本次调查运行失败，未生成结构化交付物。已完成的工具调用与证据仍保存在审计时间线中，
            可据此判断失败发生在哪一步，或直接重新运行调查。
          </p>
          {result.latest_run.error_message ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-white/[0.07] bg-ink-950/70 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-signal-danger/90">
              {result.latest_run.error_message}
            </pre>
          ) : null}
          <p className="text-[11px] leading-relaxed text-mist-300">
            已消耗：模型调用 {formatNumber(result.latest_run.model_call_count)} 次 · Token{" "}
            {formatNumber(result.latest_run.input_tokens + result.latest_run.output_tokens)}
          </p>
        </div>
      ) : result?.latest_run?.run_status === "RUNNING" ? (
        <p className="mt-3 text-xs leading-relaxed text-mist-300">
          任务已进入终态，但后端仍在写入运行结果（生成方案 → 风险审查 → 落库）。
          页面会继续轮询，结果写入后自动显示。
        </p>
      ) : (
        <p className="mt-3 text-xs leading-relaxed text-mist-300">
          任务已结束，但该运行没有返回结构化结果。可读取时间线确认失败原因，或重新运行调查。
        </p>
      )}

      {payload ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[10px] text-mist-300/70">
          <span className="num">模型调用 {formatNumber(result?.latest_run?.model_call_count ?? 0)} 次</span>
          <span className="num">
            Token {formatNumber((result?.latest_run?.input_tokens ?? 0) + (result?.latest_run?.output_tokens ?? 0))}
          </span>
          <span className="num">Provider {result?.latest_run?.provider_name ?? "—"}</span>
          <span className="num">观测 {payload.observations.length} 个工具结果</span>
        </div>
      ) : null}
    </motion.div>
  );
}
