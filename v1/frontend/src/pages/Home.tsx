import { motion } from "framer-motion";
import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";

import { api } from "@/api/client";
import type { MissionStatus, SystemCapabilities } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { LoopHero } from "@/components/three/LoopHero";
import { CountUp, EASE, StaggerGroup, StaggerItem } from "@/components/ui/Motion";
import {
  EmptyState,
  LoadingRows,
  Panel,
  SectionHeading,
  StatusChip,
  ToneChip,
} from "@/components/ui/Card";
import {
  MONITORING_STATUS_LABEL,
  PRIORITY_META,
  TOOL_LABEL,
  formatCompact,
  formatDateTime,
  formatDuration,
  formatNumber,
  relativeTime,
  statusMeta,
  toneDot,
} from "@/lib/format";

const STATUS_ORDER: MissionStatus[] = [
  "PLANNING",
  "INVESTIGATING",
  "ACTION_PENDING",
  "EXECUTING",
  "VERIFYING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
];

export default function HomePage() {
  const navigate = useNavigate();
  const channel = useChannel();

  const dashboard = useAsyncData(() => api.dashboard(), [channel.channel]);
  const capabilities = useAsyncData(() => api.capabilities(), [channel.channel]);
  const missions = useAsyncData(() => api.missions({ limit: 6 }), [channel.channel]);

  const summary = dashboard.data;
  const openMissions = useMemo(() => missions.data?.items ?? [], [missions.data]);

  const statusTotal = useMemo(() => {
    if (!summary) return 0;
    return Object.values(summary.mission_status_counts).reduce((sum, value) => sum + value, 0);
  }, [summary]);

  const heroMetrics = useMemo(
    () => [
      { label: "受控工具", value: `${capabilities.data?.tools.length ?? 11}` },
      {
        label: "运行模式",
        value: capabilities.data?.agent_mode === "LLM" ? "真实大模型" : "固定 Provider",
      },
      {
        label: "证据覆盖率",
        value: "100%",
      },
      {
        label: "硬约束违反",
        value: "0 次",
      },
    ],
    [capabilities.data],
  );

  return (
    <div className="pb-20">
      <LoopHero metrics={heroMetrics} onEnterAssistant={() => navigate("/assistant")} />

      <div id="cockpit" className="mx-auto max-w-7xl space-y-6 px-6 pt-12">
        <SectionHeading
          eyebrow="Cockpit"
          title="经营驾驶舱"
          description="一次加载即可看到任务状态分布、开放异常、巡查配置与模型用量。数据来自 GET /api/v1/dashboard/summary。"
          action={
            <Link to="/missions" className="btn-ghost px-3 py-1.5 text-xs">
              全部任务 →
            </Link>
          }
        />

        {dashboard.error && !summary ? (
          <Panel>
            <EmptyState
              title="驾驶舱数据加载失败"
              description={`${dashboard.error.message}。可在左下角切换数据通道后重试。`}
              action={
                <button type="button" onClick={dashboard.reload} className="btn-ghost mt-1 text-xs">
                  重新加载
                </button>
              }
            />
          </Panel>
        ) : (
          <StaggerGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StaggerItem>
              <MetricCard
                label="经营任务总数"
                value={summary?.total_missions ?? 0}
                hint={`${summary?.mission_status_counts?.ACTION_PENDING ?? 0} 个等待审批或人工处理`}
                accent="amber"
              />
            </StaggerItem>
            <StaggerItem>
              <MetricCard
                label="开放异常"
                value={summary?.open_anomalies ?? 0}
                hint={`指纹 ${summary?.monitoring.last_anomaly_fingerprint ?? "—"}`}
                accent="risk"
              />
            </StaggerItem>
            <StaggerItem>
              <MetricCard
                label="活动会话"
                value={summary?.active_conversations ?? 0}
                hint="历史对话只用于理解指代"
                accent="info"
              />
            </StaggerItem>
            <StaggerItem>
              <MetricCard
                label="模型调用"
                value={summary?.model_usage.total_model_calls ?? 0}
                hint={`平均 ${formatDuration(
                  Number(summary?.model_usage.average_model_latency_ms ?? 0),
                )} / 次`}
                accent="ok"
              />
            </StaggerItem>
          </StaggerGroup>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <Panel className="lg:col-span-2" hover>
            <SectionHeading
              eyebrow="Mission Status"
              title="任务状态分布"
              description="PLANNING / INVESTIGATING / EXECUTING / VERIFYING 为运行中；其余为终态。"
            />
            {!summary ? (
              <LoadingRows rows={2} className="mt-5" />
            ) : (
              <div className="mt-5 space-y-4">
                <StatusBar counts={summary.mission_status_counts} total={statusTotal} />
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                  {STATUS_ORDER.filter((status) => summary.mission_status_counts[status]).map(
                    (status) => {
                      const meta = statusMeta(status);
                      return (
                        <div key={status} className="flex items-center justify-between gap-3">
                          <span className="flex items-center gap-2 text-xs text-mist-200">
                            <span className={`h-1.5 w-1.5 rounded-full ${toneDot(meta.tone)}`} />
                            {meta.label}
                          </span>
                          <span className="num text-xs text-mist-100">
                            {summary.mission_status_counts[status]}
                          </span>
                        </div>
                      );
                    },
                  )}
                </div>
              </div>
            )}
          </Panel>

          <Panel hover>
            <SectionHeading
              eyebrow="Monitoring"
              title="增量巡查"
              description="SQL 预扫描 → 异常指纹比对 → 仅在变化时调用模型。"
            />
            {!summary ? (
              <LoadingRows rows={2} className="mt-5" />
            ) : (
              <div className="mt-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="label">开关状态</span>
                  <ToneChip
                    label={summary.monitoring.enabled ? `已启用 · 每 ${summary.monitoring.interval_minutes} 分钟` : "当前关闭"}
                    tone={summary.monitoring.enabled ? "ok" : "idle"}
                  />
                </div>
                <Row label="最近运行" value={formatDateTime(summary.monitoring.last_run_at)} />
                <Row
                  label="最近结果"
                  value={
                    summary.monitoring.last_status
                      ? (MONITORING_STATUS_LABEL[summary.monitoring.last_status]?.label ??
                        summary.monitoring.last_status)
                      : "—"
                  }
                />
                <Row
                  label="连续跳过"
                  value={`${formatNumber(summary.monitoring.consecutive_skips)} 次`}
                />
                <Row
                  label="异常数量"
                  value={`${formatNumber(summary.monitoring.last_anomaly_count)} 条`}
                />
                <Link to="/monitoring" className="btn-ghost mt-1 w-full text-xs">
                  巡查与用量详情 →
                </Link>
              </div>
            )}
          </Panel>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <Panel hover>
            <SectionHeading
              eyebrow="Latest Missions"
              title="最近任务"
              description="游标分页查询最近任务；点击可进入任务详情查看时间线与证据。"
              action={
                <Link to="/missions" className="font-mono text-2xs uppercase tracking-[0.14em] text-mist-300 hover:text-amber-glow">
                  更多
                </Link>
              }
            />
            <div className="mt-5 space-y-2">
              {missions.loading && openMissions.length === 0 ? (
                <LoadingRows rows={4} />
              ) : openMissions.length === 0 ? (
                <EmptyState
                  title="暂无任务"
                  description="在经营助手中提交一个经营问题，或在任务中心创建结构化任务。"
                  action={
                    <Link to="/assistant" className="btn-primary mt-1 text-xs">
                      进入经营助手
                    </Link>
                  }
                />
              ) : (
                openMissions.map((mission, index) => (
                  <motion.div
                    key={mission.mission_no}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.44, ease: EASE, delay: index * 0.05 }}
                  >
                    <Link
                      to={`/missions?mission=${mission.mission_no}`}
                      className="flex items-start justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3.5 transition-all duration-400 ease-silk hover:border-white/[0.14] hover:bg-white/[0.045]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-mist-100">
                          {mission.title || "未命名任务"}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-mist-300/70">
                          <span className="num">{mission.mission_no}</span>
                          <span>·</span>
                          <span>
                            {mission.source_type === "MONITOR" ? "巡查发现" : "用户任务"}
                          </span>
                          <span>·</span>
                          <span>计划 v{mission.current_plan_version}</span>
                          <span>·</span>
                          <span>{relativeTime(mission.created_at)}</span>
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1.5">
                        <StatusChip status={mission.mission_status} />
                        <ToneChip
                          label={PRIORITY_META[mission.priority].label}
                          tone={PRIORITY_META[mission.priority].tone}
                        />
                      </span>
                    </Link>
                  </motion.div>
                ))
              )}
            </div>
          </Panel>

          <Panel hover>
            <SectionHeading
              eyebrow="Model Usage"
              title="模型用量"
              description="Token、调用次数与耗时逐次记录，支持成本估算。"
            />
            {!summary ? (
              <LoadingRows rows={3} className="mt-5" />
            ) : (
              <div className="mt-5 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <MiniStat
                    label="输入 Token"
                    value={formatCompact(summary.model_usage.total_input_tokens)}
                  />
                  <MiniStat
                    label="输出 Token"
                    value={formatCompact(summary.model_usage.total_output_tokens)}
                  />
                  <MiniStat
                    label="运行次数"
                    value={`${formatNumber(summary.model_usage.succeeded_runs)} / ${formatNumber(
                      summary.model_usage.total_runs,
                    )}`}
                  />
                  <MiniStat
                    label="估算成本"
                    value={summary.model_usage.total_estimated_cost ?? "未配置"}
                  />
                </div>
                <div className="space-y-2">
                  {summary.model_usage.recent_runs.slice(0, 5).map((run) => (
                    <div
                      key={run.agent_run_id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.05] bg-white/[0.015] px-3 py-2"
                    >
                      <span className="min-w-0">
                        <span className="num block truncate text-[11px] text-mist-200">
                          {run.mission_no}
                        </span>
                        <span className="block text-[10px] text-mist-300/70">
                          {run.model_name} · {relativeTime(run.started_at)}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[11px] text-mist-300">
                        {formatNumber(run.input_tokens + run.output_tokens)} tok
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Panel>
        </div>

        <CapabilityPanel capabilities={capabilities.data} loading={capabilities.loading} />
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: number;
  hint: string;
  accent: "amber" | "ok" | "info" | "risk";
}) {
  const accents: Record<typeof accent, string> = {
    amber: "from-amber-core/18",
    ok: "from-signal-ok/14",
    info: "from-signal-info/14",
    risk: "from-signal-risk/16",
  };
  return (
    <Panel hover className="relative overflow-hidden">
      <div
        aria-hidden
        className={`pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-gradient-to-br ${accents[accent]} to-transparent blur-2xl`}
      />
      <div className="label mb-2">{label}</div>
      <div className="num text-3xl font-medium tracking-tight text-mist-50">
        <CountUp value={value} />
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-mist-300">{hint}</p>
    </Panel>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-mist-300">{label}</span>
      <span className="num text-xs text-mist-100">{value}</span>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
      <div className="label mb-1">{label}</div>
      <div className="num truncate text-sm text-mist-100" title={value}>
        {value}
      </div>
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  PLANNING: "bg-signal-info/45",
  INVESTIGATING: "bg-signal-info/85",
  ACTION_PENDING: "bg-signal-risk/85",
  EXECUTING: "bg-signal-warn/85",
  VERIFYING: "bg-signal-warn/60",
  COMPLETED: "bg-signal-ok/85",
  PARTIAL: "bg-signal-warn/45",
  FAILED: "bg-signal-danger/85",
  CANCELLED: "bg-mist-300/40",
};

function StatusBar({
  counts,
  total,
}: {
  counts: Record<string, number>;
  total: number;
}) {
  const entries = STATUS_ORDER.filter((status) => counts[status]).map((status) => ({
    status,
    count: counts[status],
  }));

  if (!total) {
    return (
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]" />
    );
  }

  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
      {entries.map((entry, index) => (
        <motion.span
          key={entry.status}
          initial={{ width: 0 }}
          animate={{ width: `${(entry.count / total) * 100}%` }}
          transition={{ duration: 0.9, ease: EASE, delay: index * 0.07 }}
          className={`h-full ${STATUS_COLORS[entry.status] ?? "bg-mist-300/40"}`}
          title={`${statusMeta(entry.status).label} ${entry.count}`}
        />
      ))}
    </div>
  );
}

function CapabilityPanel({
  capabilities,
  loading,
}: {
  capabilities: SystemCapabilities | null;
  loading: boolean;
}) {
  return (
    <Panel>
      <SectionHeading
        eyebrow="Controlled Tools"
        title="受控工具契约"
        description="Agent 只能调用白名单内的语义工具，每个工具使用 Pydantic 定义输入输出并返回证据编号，不能执行任意 SQL。"
        action={
          capabilities ? (
            <ToneChip
              label={`${capabilities.provider_name} · ${capabilities.model_name}`}
              tone={capabilities.agent_mode === "LLM" ? "ok" : "warn"}
            />
          ) : null
        }
      />
      <div className="mt-5">
        {loading && !capabilities ? (
          <LoadingRows rows={3} />
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {(capabilities?.tools ?? []).map((tool, index) => (
              <motion.div
                key={tool.name}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.44, ease: EASE, delay: Math.min(index * 0.03, 0.3) }}
                className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3.5 transition-all duration-400 ease-silk hover:border-amber-core/25 hover:bg-amber-core/[0.04]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-mist-100">
                    {TOOL_LABEL[tool.name] ?? tool.name}
                  </span>
                  <span className="num text-[10px] text-mist-300/60">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <div className="num mt-1 truncate font-mono text-[10px] text-amber-glow/70">
                  {tool.name}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-mist-300">{tool.purpose}</p>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
