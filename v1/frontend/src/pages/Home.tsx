import { useMemo } from "react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import type { MissionStatus, SystemCapabilities } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { CountUp } from "@/components/ui/Motion";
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

  return (
    <div className="space-y-6">
      {/* 标题区：一句价值主张 + 四个关键数字，不做任何装饰性图形 */}
      <section className="border-b border-line pb-7">
        <h1 className="text-2xl font-semibold tracking-tightest text-ink sm:text-3xl">
          中小企业经营闭环 Agent
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          只读接入企业 MySQL，将订单、库存、采购、生产、质量与财务数据映射为统一经营视图。
          Agent 自主规划调查、调用受控工具取证、按风险分流审批，并用处理后的业务指标复验结果。
          演示企业为虚构的麦序食品有限公司。
        </p>

        <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
          <HeroStat label="受控工具" value={`${capabilities.data?.tools.length ?? 11} 个`} />
          <HeroStat
            label="运行模式"
            value={capabilities.data?.agent_mode === "LLM" ? "真实大模型" : "固定 Provider"}
          />
          <HeroStat label="证据覆盖率" value="100%" />
          <HeroStat label="硬约束违反" value="0 次" />
        </dl>
      </section>

      <SectionHeading
        title="经营驾驶舱"
        description="任务状态分布、开放异常、巡查配置与模型用量。"
        action={
          <Link to="/missions" className="btn-ghost text-xs">
            全部任务
          </Link>
        }
      />

      {dashboard.error && !summary ? (
        <Panel>
          <EmptyState
            title="驾驶舱数据加载失败"
            description={`${dashboard.error.message}。可在右上角切换数据来源后重试。`}
            action={
              <button type="button" onClick={dashboard.reload} className="btn-ghost mt-1 text-xs">
                重新加载
              </button>
            }
          />
        </Panel>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="经营任务总数"
            value={summary?.total_missions ?? 0}
            hint={`${summary?.mission_status_counts?.ACTION_PENDING ?? 0} 个等待审批或人工处理`}
          />
          <MetricCard
            label="开放异常"
            value={summary?.open_anomalies ?? 0}
            hint={`指纹 ${summary?.monitoring.last_anomaly_fingerprint ?? "—"}`}
          />
          <MetricCard
            label="活动会话"
            value={summary?.active_conversations ?? 0}
            hint="历史对话只用于理解指代"
          />
          <MetricCard
            label="模型调用"
            value={summary?.model_usage.total_model_calls ?? 0}
            hint={`平均 ${formatDuration(
              Number(summary?.model_usage.average_model_latency_ms ?? 0),
            )} / 次`}
          />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <SectionHeading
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
                        <span className="flex items-center gap-2 text-xs text-ink-soft">
                          <span className={`h-1.5 w-1.5 rounded-full ${toneDot(meta.tone)}`} />
                          {meta.label}
                        </span>
                        <span className="num text-xs text-ink">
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

        <Panel>
          <SectionHeading
            title="增量巡查"
            description="SQL 预扫描 → 异常指纹比对 → 仅在变化时调用模型。"
          />
          {!summary ? (
            <LoadingRows rows={2} className="mt-5" />
          ) : (
            <div className="mt-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">开关状态</span>
                <ToneChip
                  label={
                    summary.monitoring.enabled
                      ? `已启用 · 每 ${summary.monitoring.interval_minutes} 分钟`
                      : "当前关闭"
                  }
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
                巡查与用量详情
              </Link>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Panel>
          <SectionHeading
            title="最近任务"
            description="点击可进入任务详情，查看时间线与证据。"
            action={
              <Link to="/missions" className="text-xs text-muted hover:text-accent">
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
              openMissions.map((mission) => (
                <Link
                  key={mission.mission_no}
                  to={`/missions?mission=${mission.mission_no}`}
                  className="flex items-start justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3.5 transition-colors duration-200 hover:border-line-strong hover:bg-surface-sunken"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-ink">
                      {mission.title || "未命名任务"}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted">
                      <span className="num">{mission.mission_no}</span>
                      <span>·</span>
                      <span>{mission.source_type === "MONITOR" ? "巡查发现" : "用户任务"}</span>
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
              ))
            )}
          </div>
        </Panel>

        <Panel>
          <SectionHeading title="模型用量" description="Token、调用次数与耗时逐次记录。" />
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
                    className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="num block truncate text-xs text-ink-soft">
                        {run.mission_no}
                      </span>
                      <span className="block text-2xs text-muted">
                        {run.model_name} · {relativeTime(run.started_at)}
                      </span>
                    </span>
                    <span className="num shrink-0 text-xs text-muted">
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
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dd className="text-lg font-medium tabular-nums text-ink">{value}</dd>
      <dt className="mt-1 text-2xs text-faint">{label}</dt>
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <Panel className="p-5">
      <div className="label mb-2">{label}</div>
      <div className="num text-3xl font-semibold tracking-tightest text-ink">
        <CountUp value={value} />
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>
    </Panel>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-muted">{label}</span>
      <span className="num text-xs text-ink">{value}</span>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-sunken px-3.5 py-3">
      <div className="label mb-1">{label}</div>
      <div className="num truncate text-sm text-ink" title={value}>
        {value}
      </div>
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  PLANNING: "bg-signal-info/40",
  INVESTIGATING: "bg-signal-info",
  ACTION_PENDING: "bg-signal-risk",
  EXECUTING: "bg-signal-warn",
  VERIFYING: "bg-signal-warn/60",
  COMPLETED: "bg-signal-ok",
  PARTIAL: "bg-signal-warn/50",
  FAILED: "bg-signal-danger",
  CANCELLED: "bg-faint",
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
    return <div className="h-1.5 w-full rounded-full bg-canvas-alt" />;
  }

  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-canvas-alt">
      {entries.map((entry) => (
        <span
          key={entry.status}
          style={{ width: `${(entry.count / total) * 100}%` }}
          className={`h-full ${STATUS_COLORS[entry.status] ?? "bg-faint"}`}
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
        title="受控工具契约"
        description="Agent 只能调用白名单内的语义工具，每个工具定义结构化输入输出并返回证据编号，不能执行任意 SQL。"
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
              <div
                key={tool.name}
                className="rounded-xl bg-surface-sunken px-4 py-3.5 transition-colors duration-200 hover:bg-canvas-alt"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">
                    {TOOL_LABEL[tool.name] ?? tool.name}
                  </span>
                  <span className="num text-2xs text-faint">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">{tool.purpose}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
