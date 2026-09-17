/**
 * 接口通道管理。
 *
 * - REAL：请求真实 FastAPI（开发服务器 /api 代理到 127.0.0.1:8000）。
 * - MOCK：后端不可用时启用内置演示数据，保证路演现场任何情况下都有内容可展示。
 *
 * 通道可以手动切换（顶部状态胶囊），手动选择会覆盖自动探测结果。
 */

export type Channel = "checking" | "real" | "sandbox" | "mock";

export type ChannelOrigin = "auto" | "manual";

type Listener = (state: ChannelState) => void;

export interface ChannelState {
  channel: Channel;
  origin: ChannelOrigin;
  detail: string;
  lastProbeAt: number | null;
}

const STORAGE_KEY = "maixu.channel.manual";

function readManual(): Channel | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === "real" || raw === "sandbox" || raw === "mock" ? raw : null;
  } catch {
    return null;
  }
}

let state: ChannelState = {
  channel: readManual() ?? "checking",
  origin: readManual() ? "manual" : "auto",
  detail: readManual() ? "手动指定通道" : "正在探测后端",
  lastProbeAt: null,
};

const listeners = new Set<Listener>();

export function getChannelState(): ChannelState {
  return state;
}

export function subscribeChannel(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(next: Partial<ChannelState>, force = false): void {
  if (!force && next.channel === state.channel && next.detail === state.detail) {
    // 仍然同步 origin / 时间戳，但不触发订阅回调，避免无意义重渲染
    state = { ...state, ...next };
    return;
  }
  state = { ...state, ...next };
  listeners.forEach((listener) => listener(state));
}

export function useChannelManualOverride(): Channel | null {
  return readManual();
}

export function setManualChannel(channel: Channel | null): void {
  try {
    if (channel === null) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, channel);
    }
  } catch {
    /* 隐私模式下忽略 */
  }
  if (channel === null) {
    emit(
      { channel: "checking", origin: "auto", detail: "恢复自动探测" },
      true,
    );
    void probeBackend();
    return;
  }
  emit(
    {
      channel,
      origin: "manual",
      detail:
        channel === "mock"
          ? "手动切换到离线演示"
          : channel === "sandbox"
            ? "已连接可推进日期的演示沙盒"
            : "手动切换到真实连接",
      lastProbeAt: Date.now(),
    },
    true,
  );
}

/** 后端健康检查；带超时，避免后端未启动时界面长时间挂起。 */
export async function probeBackend(timeoutMs = 3500): Promise<Channel> {
  const manual = readManual();
  if (manual) {
    emit({
      channel: manual,
      origin: "manual",
      detail:
        manual === "mock"
          ? "手动离线演示"
          : manual === "sandbox"
            ? "后端演示沙盒"
            : "手动真实连接",
      lastProbeAt: Date.now(),
    });
    return manual;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("/health", {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`health ${response.status}`);
    }
    const body = (await response.json()) as { status?: string; database?: string };
    const ok = body.status === "ok" && body.database === "connected";
    emit({
      channel: ok ? "real" : "mock",
      origin: "auto",
      detail: ok ? "后端与数据库连接正常" : "后端数据库未连接",
      lastProbeAt: Date.now(),
    });
    return ok ? "real" : "mock";
  } catch {
    emit({
      channel: "mock",
      origin: "auto",
      detail: "未检测到后端，使用内置演示数据",
      lastProbeAt: Date.now(),
    });
    return "mock";
  } finally {
    window.clearTimeout(timer);
  }
}

export function isMockActive(): boolean {
  return state.channel !== "real";
}
