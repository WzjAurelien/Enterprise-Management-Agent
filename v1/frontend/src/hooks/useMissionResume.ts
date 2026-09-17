import { useEffect, useRef } from "react";

import { api } from "@/api/client";
import { isRunningStatus } from "@/api/types";

/**
 * 结果自愈：某个任务已进入终态、但页面上还没有结构化结果时，低频复查一次。
 *
 * 为什么需要：任务状态会比结果落库早约 100 秒进入 ACTION_PENDING（见 README 2.3），
 * 如果页面在这段窗口内刚好停止轮询（切标签页、网络抖动、浏览器节流定时器），
 * 界面就会停在"任务已结束，但该运行没有返回结构化结果"，而后端其实已经成功。
 * 手动刷新能恢复，但演示现场不该依赖人去刷新。
 *
 * 约束：只在"终态且没有结果载荷"时工作，成功后立即停止；固定间隔、不随页面停留时间递增。
 */
export function useMissionResume(
  missionNo: string | null | undefined,
  enabled: boolean,
  onRefresh: () => void,
  intervalMs = 20_000,
): void {
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const stopped = useRef(false);

  useEffect(() => {
    stopped.current = false;
  }, [missionNo]);

  useEffect(() => {
    if (!enabled || !missionNo) return;
    let cancelled = false;
    let timer: number | undefined;

    const check = async () => {
      try {
        const result = await api.missionResult(missionNo);
        if (cancelled) return;
        const latestRun = result?.latest_run ?? null;
        const settled =
          latestRun !== null && !isRunningStatus(latestRun.run_status);
        // 有结果载荷、或运行已结束（成功/失败）都不需要再等
        if (latestRun?.result || settled) {
          stopped.current = true;
          refreshRef.current();
          return;
        }
      } catch {
        /* 读取失败时继续低速复查 */
      }
      if (cancelled || stopped.current) return;
      timer = window.setTimeout(check, intervalMs);
    };

    timer = window.setTimeout(check, intervalMs);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [missionNo, enabled, intervalMs]);
}
