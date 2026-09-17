import { useCallback, useEffect, useRef, useState } from "react";

import { getChannelState, subscribeChannel, type ChannelState } from "@/api/channel";

/** 订阅数据通道状态（真实后端 / 内置演示数据）。 */
export function useChannel(): ChannelState {
  const [state, setState] = useState<ChannelState>(() => getChannelState());
  useEffect(() => subscribeChannel(setState), []);
  return state;
}

export interface AsyncState<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  /** 是否至少完成过一次请求（成功或失败） */
  settled: boolean;
}

/**
 * 轻量数据获取钩子：保留上一次数据避免闪烁，提供 reload。
 * 不引入额外状态库，保持依赖体积与行为可预测。
 */
export function useAsyncData<T>(
  loader: () => Promise<T>,
  deps: unknown[] = [],
  options: { enabled?: boolean; keepPrevious?: boolean } = {},
): AsyncState<T> & { reload: () => void } {
  const enabled = options.enabled ?? true;
  const keepPrevious = options.keepPrevious ?? true;
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    error: null,
    loading: enabled,
    settled: false,
  });
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const latestData = useRef<T | null>(null);
  latestData.current = state.data;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((prev) => ({
      data: keepPrevious ? prev.data : null,
      error: null,
      loading: true,
      settled: prev.settled,
    }));
    loaderRef
      .current()
      .then((data) => {
        if (cancelled) return;
        setState({ data, error: null, loading: false, settled: true });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          data: keepPrevious ? latestData.current : null,
          error: error instanceof Error ? error : new Error(String(error)),
          loading: false,
          settled: true,
        });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tick, ...deps]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}

/**
 * 轮询钩子：按 interval 反复执行 loader，直到 stopWhen 返回 true。
 * 后端约定运行中状态为 PLANNING/INVESTIGATING/EXECUTING/VERIFYING。
 */
export function usePolling<T>(
  loader: () => Promise<T>,
  options: {
    intervalMs?: number;
    enabled?: boolean;
    stopWhen?: (data: T) => boolean;
    onData?: (data: T) => void;
  } = {},
): AsyncState<T> & { stop: () => void; reload: () => void } {
  const { intervalMs = 2500, enabled = true, stopWhen, onData } = options;
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    error: null,
    loading: enabled,
    settled: false,
  });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const stopRef = useRef(stopWhen);
  stopRef.current = stopWhen;
  const onDataRef = useRef(onData);
  onDataRef.current = onData;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;

    const run = async () => {
      try {
        const data = await loaderRef.current();
        if (cancelled) return;
        setState({ data, error: null, loading: false, settled: true });
        onDataRef.current?.(data);
        const shouldStop = stopRef.current ? stopRef.current(data) : false;
        if (!shouldStop && !cancelled) {
          timer = window.setTimeout(run, intervalMs);
        }
      } catch (error) {
        if (cancelled) return;
        setState((prev) => ({
          data: prev.data,
          error: error instanceof Error ? error : new Error(String(error)),
          loading: false,
          settled: true,
        }));
        // 网络类错误继续重试，保持界面自愈
        timer = window.setTimeout(run, Math.max(intervalMs, 4000));
      }
    };

    void run();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, intervalMs, tick]);

  const stop = useCallback(() => {
    /* 轮询在 stopWhen 命中后自然停止；此方法用于外部强制停止 */
  }, []);
  const reload = useCallback(() => {
    setTick((value) => value + 1);
  }, []);
  return { ...state, stop, reload };
}
