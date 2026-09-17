import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import type { MissionRead } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import {
  EmptyState,
  LoadingRows,
  Panel,
  SectionHeading,
  StatusChip,
  ToneChip,
} from "@/components/ui/Card";
import { MissionProcessDrawer } from "@/components/mission/MissionProcessDrawer";
import {
  PRIORITY_META,
  formatDateTime,
  formatPercent,
  relativeTime,
  statusMeta,
} from "@/lib/format";

/**
 * 经营看板：只放客户真正关心的东西。
 *
 * 删减依据：客户早上打开它是为了知道"有什么要我处理"，不是看系统在运转。
 * 因此只保留四个数与一个待办列表；系统视角的内容全部移出——
 * 模型用量与工具契约去「系统能力」页，巡查配置去「巡查」页。
 */

const NEEDS_ATTENTION = new Set(["ACTION_PENDING", "FAILED", "PARTIAL"]);

const ORDER: Record<string, number> = {
  ACTION_PENDING: 0,
  FAILED: 1,
  PARTIAL: 2,
  PLANNING: 3,
  INVESTIGATING: 4,
  EXECUTING: 5,
  VERIFYING: 6,
  COMPLETED: 7,
  CANCELLED: 8,
};

export default function HomePage() {
  const channel = useChannel();
  // 待办列表点开的是"过程抽屉"而不是跳页面：客户在看板就能确认它是怎么查的
  const [processMissionNo, setProcessMissionNo] = useState<string | null>(null);

  const dashboard = useAsyncData(() => api.dashboard(), [channel.channel]);
  const missions = useAsyncData(() => api.missions({ limit: 30 }), [channel.channel]);
  const quality = useAsyncData(() => api.agentQuality(100), [channel.channel]);

  const summary = dashboard.data;
  const counts = summary?.mission_status_counts ?? {};

  const workItems = useMemo(() => {
    const items = missions.data?.items ?? [];
    return [...items].sort((a, b) => {
      const gap = (ORDER[a.mission_status] ?? 99) - (ORDER[b.mission_status] ?? 99);
      if (gap !== 0) return gap;
      return Date.parse(b.updated_at) - Date.parse(a.updated_at);
    });
  }, [missions.data]);

  const needsAction = workItems.filter((item) => NEEDS_ATTENTION.has(item.mission_status));
  const recent = workItems.filter((item) => !NEEDS_ATTENTION.has(item.mission_status));

  return (
    <div className="space-y-6">
      <SectionHeading
        title="经营看板"
        description="先看有什么需要你处理，其余都在「经营助手」里。"
        action={
          <Link to="/assistant" className="btn-primary text-xs">
            提一个新的经营问题
          </Link>
        }
      />

      {dashboard.error && !summary ? (
        <Panel>
          <EmptyState
            title="看板数据加载失败"
            description={`${dashboard.error.message}。可在右上角切换数据来源后重试。`}
            action={
              <button type="button" onClick={dashboard.reload} className="btn-ghost mt-1 text-xs">
                重新加载
              </button>
            }
          />
        </Panel>
      ) : (
        <div className="stagger-list grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="等你批准"
            value={counts.ACTION_PENDING ?? 0}
            hint="方案已生成，需要你或负责人确认后才能执行"
            tone="accent"
          />
          <KpiCard
            label="已完成"
            value={counts.COMPLETED ?? 0}
            hint="已形成结论并通过结果复验"
            tone="ok"
          />
          <KpiCard
            label="需要跟进"
            value={(counts.FAILED ?? 0) + (counts.PARTIAL ?? 0)}
            hint="未成功或只完成一部分，建议重新发起"
            tone="risk"
          />
          <KpiCard
            label="证据覆盖率"
            value={quality.data ? formatPercent(quality.data.evidence_coverage_rate, 0) : "—"}
            hint="关键结论有数据库证据支持的比例"
            tone="info"
          />
        </div>
      )}

      <Panel>
        <SectionHeading
          title="待你处理"
          description="按紧急程度排序：等你批准的排最前，其次是未成功与部分完成的。"
          action={
            <Link to="/assistant" className="text-xs text-muted hover:text-accent">
              去经营助手
            </Link>
          }
        />
        <div className="mt-5">
          {missions.loading && workItems.length === 0 ? (
            <LoadingRows rows={4} />
          ) : needsAction.length === 0 ? (
            <EmptyState
              title="目前没有需要你处理的事"
              description="新的经营问题可以随时在经营助手里提出；定时巡查发现异常时也会自动出现在这里。"
              action={
                <Link to="/assistant" className="btn-primary mt-1 text-xs">
                  进入经营助手
                </Link>
              }
            />
          ) : (
            <ul className="stagger-list space-y-2">
              {needsAction.map((mission) => (
                <WorkItem
                  key={mission.mission_no}
                  mission={mission}
                  onOpenProcess={setProcessMissionNo}
                />
              ))}
            </ul>
          )}
        </div>
      </Panel>

      <Panel>
        <SectionHeading
          title="最近动态"
          description="已完成或被取消的任务，仅作回顾。"
          action={
            <Link to="/assistant" className="text-xs text-muted hover:text-accent">
              查看全部
            </Link>
          }
        />
        <div className="mt-5">
          {missions.loading && workItems.length === 0 ? (
            <LoadingRows rows={3} />
          ) : recent.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted">暂无已完成的任务。</p>
          ) : (
            <ul className="stagger-list space-y-2">
              {recent.slice(0, 5).map((mission) => (
                <WorkItem
                  key={mission.mission_no}
                  mission={mission}
                  onOpenProcess={setProcessMissionNo}
                />
              ))}
            </ul>
          )}
        </div>
      </Panel>

      {/* 巡查只留一行结论，配置细节在「巡查」页 */}
      {summary ? (
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm font-medium text-ink">自动巡查</span>
              <ToneChip
                label={summary.monitoring.enabled ? "已开启" : "已关闭"}
                tone={summary.monitoring.enabled ? "ok" : "idle"}
              />
              <span className="text-xs text-muted">
                最近一次：{formatDateTime(summary.monitoring.last_run_at)}
                {summary.monitoring.last_anomaly_count
                  ? ` · 发现 ${summary.monitoring.last_anomaly_count} 条异常`
                  : " · 未发现异常"}
              </span>
            </div>
            <Link to="/monitoring" className="text-xs text-muted hover:text-accent">
              查看巡查记录
            </Link>
          </div>
        </Panel>
      ) : null}

      <MissionProcessDrawer
        open={Boolean(processMissionNo)}
        missionNo={processMissionNo}
        onClose={() => setProcessMissionNo(null)}
      />
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint: string;
  tone: "accent" | "ok" | "risk" | "info";
}) {
  const accent: Record<typeof tone, string> = {
    accent: "text-accent",
    ok: "text-signal-ok",
    risk: "text-signal-risk",
    info: "text-signal-info",
  };
  return (
    <Panel className="p-5">
      <div className="label mb-2">{label}</div>
      <div className={`num text-3xl font-semibold tracking-tightest ${accent[tone]}`}>
        {value}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>
    </Panel>
  );
}

function WorkItem({
  mission,
  onOpenProcess,
}: {
  mission: MissionRead;
  onOpenProcess: (missionNo: string) => void;
}) {
  const meta = statusMeta(mission.mission_status);
  const nextStep =
    mission.mission_status === "ACTION_PENDING"
      ? "去确认方案"
      : mission.mission_status === "FAILED"
        ? "可重新发起"
        : mission.mission_status === "PARTIAL"
          ? "建议补齐"
          : meta.running
            ? "正在处理"
            : "查看结论与证据";

  return (
    <li className="group flex items-stretch gap-2">
      <button
        type="button"
        onClick={() => onOpenProcess(mission.mission_no)}
        className="flex min-w-0 flex-1 items-start justify-between gap-4 rounded-xl border border-line bg-surface px-4 py-3.5 text-left transition-colors duration-200 hover:border-line-strong hover:bg-surface-sunken"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm text-ink">{mission.title || "未命名任务"}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
            <span>{mission.source_type === "MONITOR" ? "巡查发现" : "你提出的问题"}</span>
            <span>·</span>
            <span>{relativeTime(mission.updated_at)}</span>
            <span>·</span>
            <span className="text-accent">查看过程</span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1.5">
          <StatusChip status={mission.mission_status} />
          {mission.priority === "HIGH" || mission.priority === "CRITICAL" ? (
            <ToneChip
              label={PRIORITY_META[mission.priority].label}
              tone={PRIORITY_META[mission.priority].tone}
            />
          ) : null}
        </span>
      </button>
      <Link
        to={`/assistant?mission=${mission.mission_no}`}
        className="hidden shrink-0 items-center rounded-xl border border-line px-3 text-xs text-muted transition-colors hover:border-line-strong hover:text-ink sm:flex"
        title={nextStep}
      >
        去助手
      </Link>
    </li>
  );
}
