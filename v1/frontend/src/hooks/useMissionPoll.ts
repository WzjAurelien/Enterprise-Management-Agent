import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/api/client";
import type {
  AsyncAssistantAccepted,
  MissionRead,
  MissionResultResponse,
  MissionTimelineResponse,
} from "@/api/types";
import { isRunningStatus } from "@/api/types";

const POLL_INTERVAL_MS = 2500;
/** 调查过程通常数十秒结束；超时后停止轮询，由用户手动重试。 */
const POLL_TIMEOUT_MS = 6 * 60 * 1000;

export interface ActiveMission {
  missionNo: string;
  sessionId: string;
  question: string;
  startedAt: number;
  status: string;
  mission: MissionRead | null;
  result: MissionResultResponse | null;
  timeline: MissionTimelineResponse | null;
  timedOut: boolean;
  error: Error | null;
  /** 已按会话反查过任务但没找到（用于避免重复扫描任务列表，且不渲染面板） */
  lookupMissed?: boolean;
}

/**
 * 异步问答轮询：POST ask-async → 轮询 status_url → 终态后读取 result 与 timeline。
 * 终态包括 ACTION_PENDING / COMPLETED / PARTIAL / FAILED / CANCELLED。
 */
export function useMissionPoll(onSettled?: (mission: ActiveMission) => void) {
  const [active, setActive] = useState<ActiveMission | null>(null);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    cancelledRef.current = true;
    clearTimer();
  }, [clearTimer]);

  const poll = useCallback(
    async (missionNo: string, startedAt: number) => {
      if (cancelledRef.current) return;
      try {
        const mission = await api.mission(missionNo);
        setActive((prev) =>
          prev && prev.missionNo === missionNo
            ? { ...prev, mission, status: mission.mission_status, error: null }
            : prev,
        );

        const timedOut = Date.now() - startedAt > POLL_TIMEOUT_MS;
        const missionRunning = isRunningStatus(mission.mission_status);

        // 后端把 mission_status 置为 ACTION_PENDING 的时机早于结果落库：
        // complete_plan 在图执行结束时就把任务标成待审批，而生成方案、风险审查和
        // 写入 agent_runs.output_payload 还要再花几十秒。因此不能只看 mission_status
        // 就停止轮询——那样界面会停在"没有结构化结果"的提示上，即使后端随后成功。
        // 正确判定：mission_status 进入终态【且】运行已结束（run_status != RUNNING）。
        let runFinished = !missionRunning;
        if (!missionRunning && !timedOut) {
          const probe = await api.missionResult(missionNo).catch(() => null);
          const latestRun = probe?.latest_run ?? null;
          const hasResult = Boolean(latestRun?.result);
          const stillWriting = latestRun?.run_status === "RUNNING";
          if (!hasResult && stillWriting) {
            runFinished = false;
          }
        }

        if ((missionRunning || !runFinished) && !timedOut) {
          timerRef.current = window.setTimeout(
            () => void poll(missionNo, startedAt),
            POLL_INTERVAL_MS,
          );
          // 运行中同步刷新时间线，展示计划版本与工具轨迹的推进
          void api
            .missionTimeline(missionNo)
            .then((timeline) =>
              setActive((prev) =>
                prev && prev.missionNo === missionNo ? { ...prev, timeline } : prev,
              ),
            )
            .catch(() => undefined);
          return;
        }

        if (timedOut && (missionRunning || !runFinished)) {
          setActive((prev) =>
            prev && prev.missionNo === missionNo ? { ...prev, timedOut: true } : prev,
          );
          return;
        }

        const [result, timeline] = await Promise.all([
          api.missionResult(missionNo).catch(() => null),
          api.missionTimeline(missionNo).catch(() => null),
        ]);
        setActive((prev) => {
          if (!prev || prev.missionNo !== missionNo) return prev;
          const settled: ActiveMission = {
            ...prev,
            mission: result?.mission ?? mission,
            status: (result?.mission ?? mission).mission_status,
            result,
            timeline,
            timedOut: false,
            error: null,
          };
          settledRef.current?.(settled);
          return settled;
        });
      } catch (error) {
        const resolved = error instanceof Error ? error : new Error(String(error));
        const timedOut = Date.now() - startedAt > POLL_TIMEOUT_MS;
        setActive((prev) =>
          prev && prev.missionNo === missionNo ? { ...prev, error: resolved } : prev,
        );
        if (!timedOut) {
          timerRef.current = window.setTimeout(
            () => void poll(missionNo, startedAt),
            Math.max(POLL_INTERVAL_MS, 4000),
          );
        }
      }
    },
    [],
  );

  const start = useCallback(
    async (question: string, sessionId: string | null) => {
      clearTimer();
      cancelledRef.current = false;
      const accepted: AsyncAssistantAccepted = await api.askAssistant({
        question,
        session_id: sessionId,
      });
      const startedAt = Date.now();
      setActive({
        missionNo: accepted.mission_no,
        sessionId: accepted.session_id,
        question,
        startedAt,
        status: accepted.mission_status,
        mission: null,
        result: null,
        timeline: null,
        timedOut: false,
        error: null,
      });
      timerRef.current = window.setTimeout(
        () => void poll(accepted.mission_no, startedAt),
        1200,
      );
      return accepted;
    },
    [clearTimer, poll],
  );

  const reload = useCallback(() => {
    setActive((prev) => {
      if (!prev) return prev;
      const startedAt = Date.now();
      clearTimer();
      cancelledRef.current = false;
      timerRef.current = window.setTimeout(() => void poll(prev.missionNo, startedAt), 400);
      return { ...prev, startedAt, timedOut: false, error: null };
    });
  }, [clearTimer, poll]);

  const reset = useCallback(() => {
    clearTimer();
    setActive(null);
  }, [clearTimer]);

  return { active, start, reload, reset };
}
