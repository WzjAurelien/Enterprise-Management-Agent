import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";

import { api } from "@/api/client";
import type {
  AgentInvestigationResult,
  MissionRead,
  MissionTimelineResponse,
} from "@/api/types";
import { EASE } from "@/components/ui/Motion";
import { LoadingRows, StatusChip } from "@/components/ui/Card";
import { MissionInspector, RunSummaryStrip } from "./MissionInspector";
import { relativeTime } from "@/lib/format";

/**
 * 任务过程抽屉：从任何列表点开一个任务，都能看到它是怎么查、怎么得出结论的。
 *
 * 为什么需要它：过程面板原来只存在于助手页右侧，且窄于 1280px 就被隐藏。
 * 结果是从看板或任务列表点进来的客户只看到"运行中"，看不到计划、工具轨迹与证据。
 * 抽屉在任意宽度都可用，并且自带数据加载，不依赖调用方持有结果。
 */
export function MissionProcessDrawer({
  open,
  missionNo,
  onClose,
}: {
  open: boolean;
  missionNo: string | null;
  onClose: () => void;
}) {
  const [mission, setMission] = useState<MissionRead | null>(null);
  const [result, setResult] = useState<AgentInvestigationResult | null>(null);
  const [timeline, setTimeline] = useState<MissionTimelineResponse | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !missionNo) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [detail, run, tl] = await Promise.all([
          api.mission(missionNo),
          api.missionResult(missionNo).catch(() => null),
          api.missionTimeline(missionNo).catch(() => null),
        ]);
        if (cancelled) return;
        setMission(detail);
        setResult(run?.latest_run?.result ?? null);
        setDurationMs(run?.latest_run?.model_latency_ms ?? null);
        setTimeline(tl);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, missionNo]);

  // 运行中的任务：每 4 秒刷新一次过程，客户能看到计划与工具轨迹在推进
  useEffect(() => {
    if (!open || !missionNo || !mission) return;
    const running = ["PLANNING", "INVESTIGATING", "EXECUTING", "VERIFYING"].includes(
      mission.mission_status,
    );
    if (!running) return;
    const timer = window.setInterval(() => {
      void Promise.all([
        api.mission(missionNo),
        api.missionTimeline(missionNo).catch(() => null),
        api.missionResult(missionNo).catch(() => null),
      ]).then(([detail, tl, run]) => {
        setMission(detail);
        setTimeline(tl);
        setResult(run?.latest_run?.result ?? null);
        setDurationMs(run?.latest_run?.model_latency_ms ?? null);
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, missionNo, mission]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  const running = mission
    ? ["PLANNING", "INVESTIGATING", "EXECUTING", "VERIFYING"].includes(mission.mission_status)
    : false;

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-ink/20"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.28, ease: EASE }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-line bg-surface"
          >
            <header className="border-b border-line px-5 py-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip status={mission?.mission_status} />
                    {running ? (
                      <span className="text-2xs text-accent">过程每 4 秒自动刷新</span>
                    ) : null}
                  </div>
                  <h3 className="mt-2 truncate text-base font-semibold text-ink">
                    {mission?.title || missionNo || "任务详情"}
                  </h3>
                  <p className="num mt-1 text-2xs text-faint">
                    {missionNo}
                    {mission ? ` · 更新于 ${relativeTime(mission.updated_at)}` : ""}
                  </p>
                </div>
                <button type="button" onClick={onClose} className="btn-ghost shrink-0 text-xs">
                  关闭
                </button>
              </div>

              {mission?.source_text ? (
                <p className="mt-3 rounded-xl bg-surface-sunken px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                  {mission.source_text.length > 220
                    ? `${mission.source_text.slice(0, 220)}…`
                    : mission.source_text}
                </p>
              ) : null}

              {result ? (
                <div className="mt-3">
                  <RunSummaryStrip result={result} durationMs={durationMs ?? undefined} />
                </div>
              ) : null}
            </header>

            <div className="min-h-0 flex-1">
              {loading && !mission ? (
                <div className="p-5">
                  <LoadingRows rows={5} />
                </div>
              ) : error ? (
                <div className="p-5">
                  <p className="rounded-xl bg-signal-danger-soft px-4 py-3 text-xs leading-relaxed text-signal-danger">
                    读取任务过程失败：{error}
                  </p>
                </div>
              ) : (
                <MissionInspector
                  result={result}
                  timeline={timeline}
                  loading={running}
                  defaultTab={running && !result ? "timeline" : "plan"}
                />
              )}
            </div>

            {running ? (
              <footer className="border-t border-line px-5 py-3">
                <p className="text-2xs leading-relaxed text-muted">
                  任务仍在运行，过程会自动刷新。已完成的工具调用与证据会实时出现在「审计时间线」中，
                  最终结论与用量在任务结束后写入。
                </p>
              </footer>
            ) : null}
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
