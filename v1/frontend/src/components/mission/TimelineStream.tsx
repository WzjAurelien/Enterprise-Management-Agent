import { AnimatePresence, motion } from "framer-motion";
import { useMemo, useState } from "react";

import type { TimelineEvent } from "@/api/types";
import { EASE } from "@/components/ui/Motion";
import { EmptyState, ToneChip } from "@/components/ui/Card";
import {
  EVENT_TYPE_LABEL,
  formatDateTime,
  formatDuration,
  formatNumber,
  STEP_TYPE_LABEL,
  statusMeta,
  toneDot,
  TOOL_LABEL,
  type StatusMeta,
} from "@/lib/format";

type Tone = StatusMeta["tone"];

function eventTone(event: TimelineEvent): Tone {
  if (event.event_type === "PROGRESS") {
    return event.status === "PARTIAL" ? "warn" : event.status === "FAILED" ? "danger" : "info";
  }
  if (event.event_type === "AGENT_RUN") {
    return event.status === "FAILED" ? "danger" : event.status === "RUNNING" ? "info" : "ok";
  }
  if (event.event_type === "TOOL_INVOCATION") {
    return event.status === "FAILED" ? "danger" : "info";
  }
  if (event.event_type === "POLICY_DECISION") {
    if (event.status === "DENY") return "danger";
    if (event.status === "REQUIRE_DUAL_APPROVAL") return "risk";
    if (event.status === "REQUIRE_APPROVAL") return "warn";
    return "ok";
  }
  if (event.event_type === "PLAN_CREATED") return "warn";
  if (event.event_type === "ARTIFACT_CREATED") return "ok";
  if (event.event_type === "MISSION_CREATED") return "idle";
  return "idle";
}

function eventStatusLabel(event: TimelineEvent): string | null {
  if (!event.status) return null;
  if (event.event_type === "PLAN_CREATED") {
    return event.status === "ACTIVE"
      ? "当前生效"
      : event.status === "SUPERSEDED"
        ? "已被替代"
        : event.status === "COMPLETED"
          ? "已完成"
          : event.status;
  }
  if (event.event_type === "POLICY_DECISION") {
    return (
      {
        DRAFT_ONLY: "仅草稿",
        REQUIRE_APPROVAL: "需审批",
        REQUIRE_DUAL_APPROVAL: "需双审",
        DENY: "拒绝",
      }[event.status] ?? event.status
    );
  }
  if (event.event_type === "PLAN_STEP") {
    if (event.status === "SKIPPED" && !String(event.details.step_key ?? "").startsWith("runtime_")) {
      return "由动态调查处理";
    }
    return (
      {
        READY: "待执行",
        RUNNING: "执行中",
        COMPLETED: "已完成",
        FAILED: "失败",
        SKIPPED: "无需单独执行",
      }[event.status] ?? event.status
    );
  }
  if (event.event_type === "MISSION_CREATED") {
    return statusMeta(event.status).label;
  }
  return event.status;
}

export function TimelineStream({
  events,
  onOpenEvidence,
}: {
  events: TimelineEvent[];
  onOpenEvidence?: (evidenceNo?: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const groups = useMemo(() => groupEvents(events), [events]);

  if (events.length === 0) {
    return (
      <EmptyState
        title="暂无可视化时间线"
        description="任务进入调查阶段后，计划版本、工具调用、风险审查与交付物事件会按时间顺序出现在这里。"
      />
    );
  }

  return (
    <div className="relative">
      <div className="absolute bottom-2 left-[9px] top-2 w-px bg-gradient-to-b from-white/5 via-white/12 to-white/5" />
      <div className="space-y-6">
        {groups.map((group, groupIndex) => (
          <motion.div
            key={group.label}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: EASE, delay: Math.min(groupIndex * 0.05, 0.35) }}
          >
            <div className="mb-2.5 flex items-center gap-2 pl-7">
              <span className="label">{group.label}</span>
              <span className="h-px flex-1 bg-white/[0.05]" />
              <span className="num text-2xs text-mist-300/60">{group.events.length}</span>
            </div>
            <div className="space-y-2">
              {group.events.map((event, index) => {
                const tone = eventTone(event);
                const isOpen = expanded === event.event_id;
                const details = renderDetails(event, onOpenEvidence);
                return (
                  <motion.div
                    key={event.event_id}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{
                      duration: 0.42,
                      ease: EASE,
                      delay: Math.min(groupIndex * 0.05 + index * 0.02, 0.4),
                    }}
                    className="relative pl-7"
                  >
                    <span
                      className={`absolute left-[4px] top-[14px] h-2.5 w-2.5 rounded-full ring-4 ring-ink-950 ${toneDot(tone)}`}
                    />
                    <div
                      className={`rounded-xl border transition-all duration-400 ease-silk ${
                        isOpen
                          ? "border-white/[0.14] bg-white/[0.045]"
                          : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.035]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setExpanded(isOpen ? null : event.event_id)}
                        className="flex w-full items-start justify-between gap-4 px-3.5 py-3 text-left"
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm text-mist-100">{event.title}</span>
                            <ToneChip
                              label={EVENT_TYPE_LABEL[event.event_type] ?? event.event_type}
                              tone={tone}
                            />
                          </span>
                          <span className="mt-1 block text-xs text-mist-300/85">
                            {summaryLine(event)}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="num block text-2xs text-mist-300/70">
                            {formatDateTime(event.occurred_at)}
                          </span>
                          {eventStatusLabel(event) ? (
                            <span className="mt-1 block font-mono text-2xs uppercase tracking-[0.12em] text-mist-300/60">
                              {eventStatusLabel(event)}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && details ? (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.32, ease: EASE }}
                            className="overflow-hidden"
                          >
                            <div className="border-t border-white/[0.06] px-3.5 py-3">{details}</div>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function groupEvents(events: TimelineEvent[]): { label: string; events: TimelineEvent[] }[] {
  const buckets: { label: string; events: TimelineEvent[] }[] = [
    { label: "Agent 进度", events: [] },
    { label: "任务与运行", events: [] },
    { label: "计划与步骤", events: [] },
    { label: "工具与证据", events: [] },
    { label: "风险与交付", events: [] },
  ];
  events.forEach((event) => {
    if (event.event_type === "PROGRESS") {
      buckets[0].events.push(event);
    } else if (event.event_type === "MISSION_CREATED" || event.event_type === "AGENT_RUN") {
      buckets[1].events.push(event);
    } else if (event.event_type === "PLAN_CREATED" || event.event_type === "PLAN_STEP") {
      buckets[2].events.push(event);
    } else if (event.event_type === "TOOL_INVOCATION") {
      buckets[3].events.push(event);
    } else {
      buckets[4].events.push(event);
    }
  });
  return buckets.filter((bucket) => bucket.events.length > 0);
}

const DETAIL_KEYS = [
  "model_name",
  "model_call_count",
  "input_tokens",
  "output_tokens",
  "model_latency_ms",
  "swap",
  "summary",
  "change_reason",
  "plan_version",
  "step_key",
  "step_type",
  "tool_name",
  "invocation_no",
  "duration_ms",
  "risk_level",
  "risk_score",
  "decision_reason",
  "error_code",
  "error_message",
];

const DETAIL_LABEL: Record<string, string> = {
  model_name: "模型",
  model_call_count: "模型调用",
  input_tokens: "输入 Token",
  output_tokens: "输出 Token",
  model_latency_ms: "模型耗时",
  summary: "摘要",
  change_reason: "调整原因",
  plan_version: "计划版本",
  step_key: "步骤编号",
  step_type: "步骤类型",
  tool_name: "查询工具",
  invocation_no: "调用编号",
  duration_ms: "执行耗时",
  risk_level: "风险等级",
  risk_score: "风险分数",
  decision_reason: "审查理由",
  error_code: "错误代码",
  error_message: "错误信息",
};

function summaryLine(event: TimelineEvent): string {
  const details = event.details ?? {};
  if (event.event_type === "PROGRESS") {
    return truncate(String(details.summary ?? "Agent正在推进任务"), 88);
  }
  if (event.event_type === "AGENT_RUN") {
    const calls = details.model_call_count;
    const latency = details.model_latency_ms;
    return `${details.model_name ?? "模型"} · ${formatNumber(calls as number)} 次调用 · ${formatDuration(
      latency as number,
    )}`;
  }
  if (event.event_type === "PLAN_CREATED") {
    const reason = details.change_reason as string | undefined;
    return reason ? `变更原因：${truncate(reason, 68)}` : truncate(String(details.summary ?? ""), 72);
  }
  if (event.event_type === "PLAN_STEP") {
    const stepType = String(details.step_type ?? "");
    const toolName = String(event.details.tool_name ?? "");
    const toolLabel = TOOL_LABEL[toolName] ?? toolName;
    return `${STEP_TYPE_LABEL[stepType] ?? stepType} · ${toolLabel || "流程节点"}`;
  }
  if (event.event_type === "TOOL_INVOCATION") {
    const duration = details.duration_ms as number | undefined;
    return `${details.invocation_no ?? ""} · 耗时 ${formatDuration(duration ?? null)}`;
  }
  if (event.event_type === "POLICY_DECISION") {
    return `风险等级 ${details.risk_level ?? "—"} · 分数 ${details.risk_score ?? "—"}`;
  }
  if (event.event_type === "ARTIFACT_CREATED") {
    return `交付物类型 ${event.status ?? "—"}`;
  }
  return `来源 ${String(details.source_type ?? "—")}`;
}

function renderDetails(
  event: TimelineEvent,
  onOpenEvidence?: (evidenceNo?: string) => void,
) {
  const details = event.details ?? {};
  const entries = DETAIL_KEYS.filter((key) => details[key] !== undefined && details[key] !== null);

  return (
    <div className="space-y-3">
      {entries.length ? (
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2.5 sm:grid-cols-3">
          {entries
            .filter((key) => key !== "swap")
            .map((key) => (
              <div key={key} className="min-w-0">
                <dt className="text-xs text-mist-300/70">
                  {DETAIL_LABEL[key] ?? key}
                </dt>
                <dd className="mt-0.5 truncate text-xs text-mist-100" title={String(details[key])}>
                  {key === "model_latency_ms" || key === "duration_ms"
                    ? formatDuration(Number(details[key]))
                    : key === "tool_name"
                      ? TOOL_LABEL[String(details[key])] ?? String(details[key])
                      : key === "step_type"
                        ? STEP_TYPE_LABEL[String(details[key])] ?? String(details[key])
                    : String(details[key])}
                </dd>
              </div>
            ))}
        </dl>
      ) : null}

      {typeof details.summary === "string" && event.event_type === "PLAN_CREATED" ? (
        <p className="rounded-lg border border-white/[0.06] bg-ink-900/50 px-3 py-2.5 text-xs leading-relaxed text-mist-200">
          {details.summary}
        </p>
      ) : null}

      {typeof details.decision_reason === "string" ? (
        <p className="rounded-lg border border-white/[0.06] bg-ink-900/50 px-3 py-2.5 text-xs leading-relaxed text-mist-200">
          {details.decision_reason}
        </p>
      ) : null}

      {event.event_type === "TOOL_INVOCATION" && onOpenEvidence ? (
        <button
          type="button"
          onClick={() => onOpenEvidence()}
          className="btn-ghost px-3 py-1.5 text-xs"
        >
          查看该任务证据明细 →
        </button>
      ) : null}
    </div>
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
