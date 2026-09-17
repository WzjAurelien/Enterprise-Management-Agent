import { motion } from "framer-motion";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import type { MonitoringRunResult } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { EASE } from "@/components/ui/Motion";
import {
  EmptyState,
  KeyValue,
  LoadingRows,
  Panel,
  SectionHeading,
  StatusChip,
  ToneChip,
} from "@/components/ui/Card";
import {
  MONITORING_STATUS_LABEL,
  formatCompact,
  formatDateTime,
  formatDuration,
  formatNumber,
  toneDot,
} from "@/lib/format";

export default function MonitoringPage() {
  const channel = useChannel();
  const config = useAsyncData(() => api.monitoring(), [channel.channel]);
  const runs = useAsyncData(() => api.monitoringRuns(12), [channel.channel]);
  const usage = useAsyncData(() => api.modelUsage(20), [channel.channel]);

  const [draft, setDraft] = useState<{ enabled: boolean; interval: number; lookback: number } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<MonitoringRunResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const current = config.data;
  const form = draft ?? {
    enabled: current?.enabled ?? false,
    interval: current?.interval_minutes ?? 60,
    lookback: current?.lookback_days ?? 1,
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await api.updateMonitoring({
        enabled: form.enabled,
        interval_minutes: form.interval,
        lookback_days: form.lookback,
      });
      setMessage("巡查配置已保存");
      config.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    setMessage(null);
    try {
      const result = await api.runMonitoringNow();
      setLastRun(result);
      config.reload();
      runs.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mx-auto max-w-[100rem] space-y-6 px-6 py-10">
      <SectionHeading
        eyebrow="Monitoring & Usage"
        title="巡查与模型用量"
        description="每 60 分钟唤醒一次：先做确定性 SQL 扫描，异常指纹未变化时不调用模型。模型用量逐次记录 Token、耗时与可选成本。"
        action={
          <button type="button" onClick={runNow} disabled={running} className="btn-primary px-3.5 py-1.5 text-xs">
            {running ? "巡查中…" : "立即执行一次巡查"}
          </button>
        }
      />

      {message ? (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-xs text-mist-200">
          {message}
        </div>
      ) : null}

      {lastRun ? (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE }}
          className="rounded-2xl border border-amber-core/25 bg-amber-core/[0.06] px-5 py-4"
        >
          <div className="flex flex-wrap items-center gap-3">
            <StatusChip
              status={lastRun.status}
              label={MONITORING_STATUS_LABEL[lastRun.status]?.label ?? lastRun.status}
              tone={MONITORING_STATUS_LABEL[lastRun.status]?.tone ?? "idle"}
            />
            <span className="num text-xs text-mist-200">
              异常 {lastRun.anomaly_count} 条 · 指纹 {lastRun.anomaly_fingerprint}
            </span>
            <ToneChip
              label={lastRun.agent_triggered ? "已启动 Agent 调查" : "未调用模型"}
              tone={lastRun.agent_triggered ? "ok" : "idle"}
            />
            {lastRun.mission_no ? (
              <Link
                to={`/missions?mission=${lastRun.mission_no}`}
                className="num text-xs text-amber-glow underline-offset-2 hover:underline"
              >
                查看任务 {lastRun.mission_no} →
              </Link>
            ) : null}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-mist-300">
            SKIPPED_NO_ANOMALIES 表示 SQL 未发现异常；SKIPPED_UNCHANGED 表示异常集合与上次相同，
            因此跳过模型调用——这正是控制成本的关键机制。
          </p>
        </motion.div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <Panel>
          <SectionHeading eyebrow="Configuration" title="巡查配置" />
          {config.loading && !current ? (
            <LoadingRows rows={3} className="mt-5" />
          ) : (
            <div className="mt-5 space-y-5">
              <ToggleRow
                label="启用定时巡查"
                description="关闭时不会自动调用模型，仍可手动执行一次"
                checked={form.enabled}
                onChange={(enabled) => setDraft({ ...form, enabled })}
              />

              <SliderRow
                label="巡查间隔"
                value={form.interval}
                min={5}
                max={240}
                step={5}
                suffix="分钟"
                onChange={(interval) => setDraft({ ...form, interval })}
              />

              <SliderRow
                label="回看范围"
                value={form.lookback}
                min={1}
                max={30}
                step={1}
                suffix="天"
                onChange={(lookback) => setDraft({ ...form, lookback })}
              />

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving}
                  className="btn-primary px-4 py-2 text-xs"
                >
                  {saving ? "保存中…" : "保存配置"}
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  disabled={!draft}
                  className="btn-ghost px-3 py-2 text-xs"
                >
                  重置
                </button>
              </div>

              {current ? (
                <div className="border-t border-white/[0.06] pt-4">
                  <KeyValue
                    columns={2}
                    items={[
                      { label: "作业键", value: current.job_key, mono: true },
                      { label: "最近运行", value: formatDateTime(current.last_run_at) },
                      { label: "下次运行", value: formatDateTime(current.next_run_at) },
                      {
                        label: "最近状态",
                        value: current.last_status
                          ? (MONITORING_STATUS_LABEL[current.last_status]?.label ??
                            current.last_status)
                          : "—",
                      },
                      { label: "异常数量", value: formatNumber(current.last_anomaly_count), mono: true },
                      { label: "连续跳过", value: formatNumber(current.consecutive_skips), mono: true },
                      {
                        label: "异常指纹",
                        value: current.last_anomaly_fingerprint ?? "—",
                        mono: true,
                      },
                      { label: "最近任务", value: current.last_mission_no ?? "—", mono: true },
                    ]}
                  />
                </div>
              ) : null}

              {current?.last_error ? (
                <p className="rounded-lg border border-signal-danger/25 bg-signal-danger/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-signal-danger">
                  {current.last_error}
                </p>
              ) : null}
            </div>
          )}
        </Panel>

        <Panel padded={false}>
          <div className="flex items-center justify-between px-5 py-4">
            <div>
              <div className="label mb-1">Run History</div>
              <h3 className="text-base font-semibold tracking-tight text-mist-50">巡查运行历史</h3>
            </div>
            <button type="button" onClick={runs.reload} className="btn-ghost px-3 py-1.5 text-xs">
              刷新
            </button>
          </div>
          <div className="max-h-[26rem] overflow-y-auto border-t border-white/[0.06]">
            {runs.loading && !runs.data ? (
              <div className="p-5">
                <LoadingRows rows={5} />
              </div>
            ) : !runs.data?.length ? (
              <div className="p-5">
                <EmptyState title="暂无巡查记录" description="执行一次巡查后，这里会记录每次扫描的状态与指纹。" />
              </div>
            ) : (
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-ink-900/95 backdrop-blur">
                  <tr className="text-2xs uppercase tracking-[0.14em] text-mist-300/60">
                    <th className="px-5 py-3 font-normal">状态</th>
                    <th className="px-3 py-3 font-normal">开始时间</th>
                    <th className="px-3 py-3 font-normal">耗时</th>
                    <th className="px-3 py-3 font-normal">异常</th>
                    <th className="px-5 py-3 font-normal">任务</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.data.map((record, index) => {
                    const meta = MONITORING_STATUS_LABEL[record.status];
                    const duration =
                      record.completed_at && record.started_at
                        ? Date.parse(record.completed_at) - Date.parse(record.started_at)
                        : null;
                    return (
                      <motion.tr
                        key={record.monitoring_run_id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.36, ease: EASE, delay: index * 0.03 }}
                        className="border-t border-white/[0.05] transition-colors hover:bg-white/[0.03]"
                      >
                        <td className="px-5 py-3">
                          <span className="flex items-center gap-2">
                            <span className={`h-1.5 w-1.5 rounded-full ${toneDot(meta?.tone ?? "idle")}`} />
                            <span className="text-xs text-mist-200">{meta?.label ?? record.status}</span>
                          </span>
                        </td>
                        <td className="num px-3 py-3 text-xs text-mist-300">
                          {formatDateTime(record.started_at)}
                        </td>
                        <td className="num px-3 py-3 text-xs text-mist-300">
                          {formatDuration(duration)}
                        </td>
                        <td className="num px-3 py-3 text-xs text-mist-300">
                          {record.anomaly_count}
                          {record.agent_triggered ? (
                            <span className="ml-1.5 text-signal-ok/80">· 已触发</span>
                          ) : null}
                        </td>
                        <td className="px-5 py-3">
                          {record.mission_no ? (
                            <Link
                              to={`/missions?mission=${record.mission_no}`}
                              className="num text-xs text-amber-glow/90 underline-offset-2 hover:underline"
                            >
                              {record.mission_no}
                            </Link>
                          ) : (
                            <span className="text-xs text-mist-300/60">—</span>
                          )}
                        </td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </Panel>
      </div>

      <Panel padded={false}>
        <div className="flex items-center justify-between px-5 py-4">
          <div>
            <div className="label mb-1">Model Usage</div>
            <h3 className="text-base font-semibold tracking-tight text-mist-50">模型调用明细</h3>
          </div>
          <button type="button" onClick={usage.reload} className="btn-ghost px-3 py-1.5 text-xs">
            刷新
          </button>
        </div>

        {usage.data ? (
          <div className="grid grid-cols-2 gap-px border-y border-white/[0.06] bg-white/[0.02] sm:grid-cols-4">
            <UsageStat label="累计运行" value={formatNumber(usage.data.total_runs)} />
            <UsageStat label="模型调用" value={formatNumber(usage.data.total_model_calls)} />
            <UsageStat
              label="输入 Token"
              value={formatCompact(usage.data.total_input_tokens)}
            />
            <UsageStat
              label="输出 Token"
              value={formatCompact(usage.data.total_output_tokens)}
            />
          </div>
        ) : null}

        <div className="max-h-[24rem] overflow-y-auto">
          {usage.loading && !usage.data ? (
            <div className="p-5">
              <LoadingRows rows={5} />
            </div>
          ) : !usage.data?.recent_runs.length ? (
            <div className="p-5">
              <EmptyState title="暂无模型调用记录" description="任务完成调查后会出现用量明细。" />
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-ink-900/95 backdrop-blur">
                <tr className="text-2xs uppercase tracking-[0.14em] text-mist-300/60">
                  <th className="px-5 py-3 font-normal">任务号</th>
                  <th className="px-3 py-3 font-normal">模型</th>
                  <th className="px-3 py-3 font-normal">调用</th>
                  <th className="px-3 py-3 font-normal">输入</th>
                  <th className="px-3 py-3 font-normal">输出</th>
                  <th className="px-3 py-3 font-normal">耗时</th>
                  <th className="px-5 py-3 font-normal">开始时间</th>
                </tr>
              </thead>
              <tbody>
                {usage.data.recent_runs.map((run, index) => (
                  <motion.tr
                    key={run.agent_run_id}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.36, ease: EASE, delay: index * 0.02 }}
                    className="border-t border-white/[0.05] transition-colors hover:bg-white/[0.03]"
                  >
                    <td className="px-5 py-3">
                      <Link
                        to={`/missions?mission=${run.mission_no}`}
                        className="num text-xs text-mist-100 underline-offset-2 hover:text-amber-glow hover:underline"
                      >
                        {run.mission_no}
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-xs text-mist-300">
                      <div className="truncate">{run.model_name}</div>
                      <div className="num text-[10px] text-mist-300/60">{run.model_provider}</div>
                    </td>
                    <td className="num px-3 py-3 text-xs text-mist-300">{run.model_call_count}</td>
                    <td className="num px-3 py-3 text-xs text-mist-300">
                      {formatNumber(run.input_tokens)}
                    </td>
                    <td className="num px-3 py-3 text-xs text-mist-300">
                      {formatNumber(run.output_tokens)}
                    </td>
                    <td className="num px-3 py-3 text-xs text-mist-300">
                      {formatDuration(run.model_latency_ms)}
                    </td>
                    <td className="num px-5 py-3 text-xs text-mist-300">
                      {formatDateTime(run.started_at)}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-xs font-medium text-mist-100">{label}</div>
        <p className="mt-1 text-[11px] leading-relaxed text-mist-300">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-all duration-400 ease-silk ${
          checked ? "border-amber-core/50 bg-amber-core/25" : "border-white/10 bg-white/[0.05]"
        }`}
      >
        <motion.span
          layout
          transition={{ duration: 0.32, ease: EASE }}
          className={`absolute top-[3px] h-[18px] w-[18px] rounded-full ${
            checked ? "left-[24px] bg-amber-glow" : "left-[3px] bg-mist-300/70"
          }`}
        />
      </button>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-mist-100">{label}</span>
        <span className="num text-xs text-amber-glow">
          {value} {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/[0.08] accent-amber-core outline-none [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-core [&::-webkit-slider-thumb]:shadow-[0_0_0_4px_rgba(245,158,11,0.15)]"
      />
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-mist-300/50">
        <span>
          {min} {suffix}
        </span>
        <span>
          {max} {suffix}
        </span>
      </div>
    </div>
  );
}

function UsageStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-4">
      <div className="label mb-1.5">{label}</div>
      <div className="num text-lg text-mist-50">{value}</div>
    </div>
  );
}
