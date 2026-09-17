import type { AgentQualitySummary, ModelUsageSummary } from "@/api/types";
import { api } from "@/api/client";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { EmptyState, LoadingRows, Panel, SectionHeading } from "@/components/ui/Card";
import { TOOL_LABEL, formatCompact, formatDuration, formatNumber, formatPercent } from "@/lib/format";

/**
 * 系统能力页：工具契约、模型用量、质量评测。
 *
 * 这些都是"证明这套 Agent 靠谱"的材料，不是客户每天要看的东西。
 * 从客户主路径（看板 / 助手）移到这里，客户界面保持干净，评委切一个入口就能看到深度。
 */
export default function CapabilitiesPage() {
  const channel = useChannel();

  const capabilities = useAsyncData(() => api.capabilities(), [channel.channel]);
  const usage = useAsyncData(() => api.modelUsage(20), [channel.channel]);
  const quality = useAsyncData(() => api.agentQuality(100), [channel.channel]);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="系统能力"
        description="受控工具契约、模型用量与质量评测。这些指标用于验证 Agent 的可靠性与成本，不属于日常经营界面。"
        action={
          capabilities.data ? (
            <span className="chip border-line bg-canvas-alt text-muted">
              {capabilities.data.agent_mode === "LLM" ? "真实大模型" : "固定 Provider"}
            </span>
          ) : null
        }
      />

      {/* 质量评测：直接对应项目的创新点，用可量化指标呈现 */}
      <Panel>
        <SectionHeading
          title="质量评测"
          description="每次运行都会记录证据覆盖率、计划对齐率与是否降级。"
        />
        {quality.loading && !quality.data ? (
          <LoadingRows rows={2} className="mt-5" />
        ) : quality.error || !quality.data ? (
          <EmptyState
            title="暂无评测数据"
            description="评测结果会在任务运行后写入。后端未启动时此页无法读取。"
          />
        ) : (
          <QualityGrid data={quality.data} />
        )}
      </Panel>

      <Panel>
        <SectionHeading
          title="模型用量"
          description="调用次数、Token 与耗时逐次记录，可选成本估算。"
        />
        {usage.loading && !usage.data ? (
          <LoadingRows rows={3} className="mt-5" />
        ) : usage.error || !usage.data ? (
          <EmptyState title="暂无用量数据" description="任务运行后这里会显示模型调用明细。" />
        ) : (
          <UsageBlock data={usage.data} />
        )}
      </Panel>

      <Panel>
        <SectionHeading
          title="受控工具契约"
          description="Agent 只能调用白名单内的语义工具。每个工具使用结构化输入输出并返回证据编号，不能执行任意 SQL 或直接修改业务表。"
          action={
            capabilities.data ? (
              <span className="text-xs text-muted">
                共 {capabilities.data.tools.length} 个工具
              </span>
            ) : null
          }
        />
        <div className="mt-5">
          {capabilities.loading && !capabilities.data ? (
            <LoadingRows rows={3} />
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {(capabilities.data?.tools ?? []).map((tool, index) => (
                <div key={tool.name} className="rounded-xl bg-surface-sunken px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">
                      {TOOL_LABEL[tool.name] ?? tool.name}
                    </span>
                    <span className="num text-2xs text-faint">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                  </div>
                  <div className="mt-1 truncate font-mono text-2xs text-accent" title={tool.name}>
                    {tool.name}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{tool.purpose}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}

function QualityGrid({ data }: { data: AgentQualitySummary }) {
  const metrics: { label: string; value: string; hint: string }[] = [
    {
      label: "任务成功率",
      value: formatPercent(data.task_success_rate, 0),
      hint: `${formatNumber(data.evaluated_runs)} 次已评测运行`,
    },
    {
      label: "证据覆盖率",
      value: formatPercent(data.evidence_coverage_rate, 0),
      hint: "关键结论有证据支持的比例",
    },
    {
      label: "计划对齐率",
      value: formatPercent(data.plan_alignment_rate, 0),
      hint: "实际执行与计划的一致程度",
    },
    {
      label: "降级率",
      value: formatPercent(data.fallback_rate, 0),
      hint: "模型输出不可用而走确定性降级的比例",
    },
    {
      label: "平均耗时",
      value: formatDuration(data.average_latency_ms),
      hint: "单次任务模型调用总耗时",
    },
    {
      label: "平均 Token",
      value: formatCompact(data.average_token_count),
      hint: "单次任务输入与输出合计",
    },
  ];

  return (
    <dl className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3">
      {metrics.map((metric) => (
        <div key={metric.label}>
          <dt className="label mb-1.5">{metric.label}</dt>
          <dd className="num text-lg font-medium text-ink">{metric.value}</dd>
          <p className="mt-1 text-2xs leading-relaxed text-faint">{metric.hint}</p>
        </div>
      ))}
    </dl>
  );
}

function UsageBlock({ data }: { data: ModelUsageSummary }) {
  return (
    <div className="mt-5 space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="累计运行" value={formatNumber(data.total_runs)} />
        <MiniStat label="模型调用" value={formatNumber(data.total_model_calls)} />
        <MiniStat label="输入 Token" value={formatCompact(data.total_input_tokens)} />
        <MiniStat label="输出 Token" value={formatCompact(data.total_output_tokens)} />
      </div>
      {data.recent_runs.length ? (
        <div className="space-y-2">
          {data.recent_runs.slice(0, 6).map((run) => (
            <div
              key={run.agent_run_id}
              className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2"
            >
              <span className="min-w-0">
                <span className="num block truncate text-xs text-ink-soft">{run.mission_no}</span>
                <span className="block text-2xs text-muted">
                  {run.model_name} · {run.model_call_count} 次调用 ·{" "}
                  {formatDuration(run.model_latency_ms)}
                </span>
              </span>
              <span className="num shrink-0 text-xs text-muted">
                {formatNumber(run.input_tokens + run.output_tokens)} tok
              </span>
            </div>
          ))}
        </div>
      ) : null}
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
