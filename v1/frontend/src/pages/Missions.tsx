import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "@/api/client";
import type { MissionRead } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { useMissionResume } from "@/hooks/useMissionResume";
import {
  EmptyState,
  KeyValue,
  LoadingRows,
  Panel,
  SectionHeading,
  StatusChip,
  ToneChip,
} from "@/components/ui/Card";
import { EvidenceDrawer } from "@/components/mission/EvidenceDrawer";
import { MissionInspector, RunSummaryStrip } from "@/components/mission/MissionInspector";
import {
  PRIORITY_META,
  formatDateTime,
  formatNumber,
  relativeTime,
  statusMeta,
  toneDot,
} from "@/lib/format";

const STATUS_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "全部" },
  { key: "PLANNING", label: "规划中" },
  { key: "INVESTIGATING", label: "调查中" },
  { key: "ACTION_PENDING", label: "待审批" },
  { key: "COMPLETED", label: "已交付" },
  { key: "PARTIAL", label: "部分完成" },
  { key: "FAILED", label: "已失败" },
];

const TASK_CATEGORIES: { key: string; label: string; description: string }[] = [
  { key: "USER", label: "用户任务", description: "经营问答与人工发起的调查" },
  { key: "MONITOR", label: "巡查任务", description: "定时或手动巡查发现的问题" },
  { key: "", label: "全部任务", description: "查看所有来源的任务" },
];

export default function MissionsPage() {
  const channel = useChannel();
  const [params, setParams] = useSearchParams();
  const selectedNo = params.get("mission");

  const [status, setStatus] = useState("");
  const [source, setSource] = useState("USER");
  const [items, setItems] = useState<MissionRead[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [categorySwitching, setCategorySwitching] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focusEvidence, setFocusEvidence] = useState<string | null>(null);
  const initialDeepLinkRef = useRef<string | null>(selectedNo);
  const syncedDeepLinkRef = useRef<string | null>(null);
  const switchSawLoadingRef = useRef(false);

  const list = useAsyncData(
    () =>
      api.missions({
        limit: 20,
        mission_status: status || undefined,
        source_type: source || undefined,
      }),
    [status, source, channel.channel],
  );

  useEffect(() => {
    if (list.data) {
      setItems(list.data.items);
      setCursor(list.data.next_cursor);
      setCategorySwitching(false);
    }
  }, [list.data]);

  useEffect(() => {
    if (!categorySwitching) return;
    if (list.loading) {
      switchSawLoadingRef.current = true;
    } else if (switchSawLoadingRef.current) {
      switchSawLoadingRef.current = false;
      setCategorySwitching(false);
    }
  }, [categorySwitching, list.loading]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.missions({
        limit: 20,
        cursor,
        mission_status: status || undefined,
        source_type: source || undefined,
      });
      setItems((prev) => [...prev, ...page.items]);
      setCursor(page.next_cursor);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore, source, status]);

  // 深链进入时若没有选中任务，自动选中第一条
  useEffect(() => {
    if (!selectedNo && items.length && !categorySwitching && !list.loading) {
      setParams({ mission: items[0].mission_no }, { replace: true });
    }
  }, [categorySwitching, items, list.loading, selectedNo, setParams]);

  const selected = useMemo(
    () => items.find((item) => item.mission_no === selectedNo) ?? null,
    [items, selectedNo],
  );

  const detail = useAsyncData(
    () =>
      selectedNo
        ? Promise.all([
            api.mission(selectedNo),
            api.missionResult(selectedNo).catch(() => null),
            api.missionTimeline(selectedNo).catch(() => null),
          ])
        : Promise.resolve(null),
    [selectedNo, channel.channel],
    { enabled: Boolean(selectedNo) },
  );

  const [mission, result, timeline] = detail.data ?? [null, null, null];

  // 从驾驶舱等位置深链进入任务时，让一级分类与任务来源保持一致。
  useEffect(() => {
    if (!selectedNo || !mission) return;
    if (initialDeepLinkRef.current !== selectedNo) return;
    if (syncedDeepLinkRef.current === selectedNo) return;
    syncedDeepLinkRef.current = selectedNo;
    const expectedSource =
      mission.source_type === "MONITOR"
        ? "MONITOR"
        : mission.source_type === "USER"
          ? "USER"
          : "";
    if (source !== expectedSource) setSource(expectedSource);
  }, [mission, selectedNo, source]);

  const selectCategory = useCallback(
    (nextSource: string) => {
      if (source === nextSource) return;
      initialDeepLinkRef.current = null;
      switchSawLoadingRef.current = false;
      setCategorySwitching(true);
      setSource(nextSource);
      setParams({}, { replace: true });
    },
    [setParams, source],
  );

  // 结果自愈：已选任务进入终态但还没有结果载荷时低频复查，
  // 避免"后端其实成功了、界面却停在没有结果"。
  useMissionResume(
    selectedNo,
    Boolean(
      mission &&
        !result?.latest_run?.result &&
        result?.latest_run?.run_status !== "FAILED" &&
        !["PLANNING", "INVESTIGATING", "EXECUTING", "VERIFYING"].includes(
          mission.mission_status,
        ),
    ),
    detail.reload,
  );

  return (
    <div className="mx-auto max-w-[100rem] px-6 py-10">
      <SectionHeading
        eyebrow="Mission Center"
        title="任务中心"
        description="用户发起的经营调查与系统巡查任务分开管理。选择任务后可查看结论、方案、风险、时间线和证据。"
        action={
          <button type="button" onClick={list.reload} className="btn-ghost px-3 py-1.5 text-xs">
            刷新列表
          </button>
        }
      />

      <div className="mt-6 grid max-w-3xl gap-2 sm:grid-cols-3">
        {TASK_CATEGORIES.map((category) => (
          <button
            key={category.key || "all"}
            type="button"
            aria-pressed={source === category.key}
            onClick={() => selectCategory(category.key)}
            className={`min-h-20 rounded-lg border px-4 py-3 text-left transition-colors ${
              source === category.key
                ? "border-amber-core/40 bg-amber-core/[0.09] text-mist-50"
                : "border-white/[0.07] bg-white/[0.02] text-mist-300 hover:border-white/[0.15] hover:bg-white/[0.04] hover:text-mist-100"
            }`}
          >
            <span className="block text-sm font-semibold">{category.label}</span>
            <span className="mt-1 block text-xs leading-relaxed text-mist-300">
              {category.description}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="mr-1 text-xs text-mist-300">按状态查看</span>
        {STATUS_FILTERS.map((filter) => (
          <FilterChip
            key={filter.key || "all"}
            label={filter.label}
            active={status === filter.key}
            onClick={() => setStatus(filter.key)}
          />
        ))}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <Panel padded={false} className="min-h-[32rem] overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
            <span className="text-sm font-medium text-mist-100">
              {source === "MONITOR" ? "巡查任务" : source === "USER" ? "用户任务" : "全部任务"}
            </span>
            <span className="text-xs text-mist-300/70">
              已加载 {formatNumber(items.length)} 条
            </span>
          </div>
          <div className="max-h-[42rem] overflow-y-auto px-3 py-3">
            {list.loading && items.length === 0 ? (
              <LoadingRows rows={6} />
            ) : items.length === 0 ? (
              <EmptyState
                title="没有符合条件的任务"
                description="调整筛选条件，或在经营助手中提交一个新的经营问题。"
              />
            ) : (
              <ul className={`space-y-1.5 transition-opacity ${categorySwitching ? "opacity-55" : "opacity-100"}`}>
                {items.map((item) => {
                  const meta = statusMeta(item.mission_status);
                  const active = item.mission_no === selectedNo;
                  return (
                    <li key={item.mission_no}>
                      <button
                        type="button"
                        onClick={() => setParams({ mission: item.mission_no }, { replace: true })}
                        className={`w-full rounded-xl border px-3.5 py-3 text-left transition-all duration-300 ease-silk ${
                          active
                            ? "border-amber-core/40 bg-amber-core/[0.08]"
                            : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04]"
                        }`}
                      >
                        <span className="flex items-start justify-between gap-3">
                          <span className="line-clamp-2 min-w-0 text-xs leading-snug text-mist-100">
                            {item.title || "未命名任务"}
                          </span>
                          <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${toneDot(meta.tone)}`} />
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-mist-300/70">
                          <span>{meta.label}</span>
                          <span>·</span>
                          <span>{PRIORITY_META[item.priority].label}优先级</span>
                          <span>·</span>
                          <span>{relativeTime(item.updated_at)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {cursor !== null ? (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="mt-3 w-full rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs text-mist-200 transition-all hover:border-white/[0.15] hover:bg-white/[0.05] disabled:opacity-50"
              >
                {loadingMore ? "加载中…" : "加载下一页"}
              </button>
            ) : items.length > 0 ? (
              <p className="mt-3 text-center text-xs text-mist-300/50">
                已显示全部任务
              </p>
            ) : null}
          </div>
        </Panel>

        <Panel padded={false} className="min-h-[32rem] overflow-hidden">
          {!selectedNo ? (
            <div className="p-6">
              <EmptyState title="选择一个任务" description="左侧列表中选择任务后查看其交付结果。" />
            </div>
          ) : detail.loading && !mission ? (
            <div className="p-6">
              <LoadingRows rows={5} />
            </div>
          ) : !mission ? (
            <div className="p-6">
              <EmptyState
                title="任务不存在"
                description="该任务号没有查询到记录，可能已被清理。请从列表中重新选择。"
              />
            </div>
          ) : (
            <MissionDetail
              mission={mission}
              listMeta={selected}
              result={result}
              timeline={timeline}
              onOpenEvidence={(evidenceNo) => {
                setFocusEvidence(evidenceNo ?? null);
                setDrawerOpen(true);
              }}
            />
          )}
        </Panel>
      </div>

      <EvidenceDrawer
        open={drawerOpen}
        missionNo={selectedNo}
        focusEvidenceNo={focusEvidence}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-[11px] transition-all duration-300 ease-silk ${
        active
          ? "border-amber-core/45 bg-amber-core/[0.12] text-amber-glow"
          : "border-white/[0.08] bg-white/[0.02] text-mist-300 hover:border-white/[0.16] hover:text-mist-100"
      }`}
    >
      {label}
    </button>
  );
}

function MissionDetail({
  mission,
  listMeta,
  result,
  timeline,
  onOpenEvidence,
}: {
  mission: MissionRead;
  listMeta: MissionRead | null;
  result: Awaited<ReturnType<typeof api.missionResult>> | null;
  timeline: Awaited<ReturnType<typeof api.missionTimeline>> | null;
  onOpenEvidence: (evidenceNo?: string) => void;
}) {
  const lastRun = result?.latest_run ?? null;
  const payload = lastRun?.result ?? null;
  const planVersion = listMeta?.current_plan_version ?? mission.current_plan_version;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-white/[0.06] px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="num mb-1.5 text-2xs text-mist-300/70">{mission.mission_no}</div>
            <h3 className="text-base font-semibold tracking-tight text-mist-50">
              {mission.title || "未命名任务"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={mission.mission_status} />
            <ToneChip
              label={`优先级 ${PRIORITY_META[mission.priority].label}`}
              tone={PRIORITY_META[mission.priority].tone}
            />
            <ToneChip
              label={mission.source_type === "MONITOR" ? "巡查发现" : "用户任务"}
              tone="idle"
            />
          </div>
        </div>

        <p className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-xs leading-relaxed text-mist-200">
          {mission.source_text}
        </p>

        <div className="mt-4">
          <KeyValue
            columns={4}
            items={[
              { label: "创建时间", value: formatDateTime(mission.created_at) },
              { label: "更新时间", value: formatDateTime(mission.updated_at) },
              { label: "计划版本", value: `v${planVersion}`, mono: true },
              {
                label: "运行状态",
                value: lastRun
                  ? `${lastRun.run_status} · ${formatNumber(lastRun.model_call_count)} 次模型调用`
                  : "尚未运行调查",
              },
            ]}
          />
        </div>

        {payload ? (
          <div className="mt-4">
            <RunSummaryStrip result={payload} durationMs={lastRun?.model_latency_ms} />
          </div>
        ) : null}

        {mission.constraints.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {mission.constraints.map((constraint) => (
              <span
                key={constraint.key}
                className="chip border-white/10 bg-white/[0.03] text-mist-300"
                title={constraint.description}
              >
                {constraint.constraint_type} · {constraint.key}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1">
        <MissionInspector
          result={payload}
          timeline={timeline}
          loading={lastRun?.run_status === "RUNNING"}
          onOpenEvidence={onOpenEvidence}
        />
      </div>
    </div>
  );
}
