import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * 动效基座：全部用纯 CSS 实现，不再依赖 framer-motion。
 *
 * 为什么换掉 framer-motion：
 * - 它占 40KB gzip，而这里需要的只是淡入与位移；
 * - motion 组件每次渲染都要生成内联样式，动画又在 JS 主线程驱动；
 * - CSS 动画交给合成器处理，不阻塞主线程，列表较多时更稳。
 *
 * 逐个入场的延迟用 CSS 的 nth-child 规则实现（见 index.css 的 .stagger-list），
 * 既不写内联样式，也不需要在 JS 里给每一项算延迟。
 */

/** 统一缓动，与 CSS 里的 cubic-bezier 保持一致 */
export const EASE = [0.22, 1, 0.36, 1] as const;

/** 列表容器：子项按 DOM 顺序依次入场（延迟由 .stagger-list 的 nth-child 决定） */
export function StaggerGroup({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
  /** 兼容旧签名，已由 CSS 接管，不再使用 */
  delay?: number;
  step?: number;
}) {
  return <div className={`stagger-list ${className}`}>{children}</div>;
}

/** 列表项：入场动效由 .stagger-list > * 的规则提供 */
export function StaggerItem({
  children,
  className = "",
  delay,
}: {
  children: ReactNode;
  className?: string;
  /** 手动指定延迟（毫秒）；不传则由 nth-child 规则决定 */
  delay?: number;
}) {
  return (
    <div
      className={className}
      style={delay !== undefined ? ({ "--d": `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * 数字滚动：用 requestAnimationFrame 直接更新文本节点，
 * 避免每帧 setState 造成的渲染压力。
 */
export function CountUp({
  value,
  className,
  duration = 0.9,
  decimals,
}: {
  value: number | string;
  className?: string;
  duration?: number;
  decimals?: number;
}) {
  const numeric = typeof value === "number" ? value : Number(value);
  const isNumeric = Number.isFinite(numeric);
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || !isNumeric) return;
    const digits = decimals ?? (Number.isInteger(numeric) ? 0 : 1);
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / (duration * 1000), 1);
      const current = numeric * easeOutCubic(progress);
      node.textContent = current.toLocaleString("zh-CN", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [numeric, isNumeric, duration, decimals]);

  if (!isNumeric) {
    return <span className={className}>{value}</span>;
  }
  return (
    <span ref={ref} className={className}>
      {numeric.toLocaleString("zh-CN")}
    </span>
  );
}

/** 运行中状态的标记点：静态圆点，不做脉冲动画。 */
export function LiveDot({ tone = "info" }: { tone?: "info" | "ok" | "risk" }) {
  const color =
    tone === "ok" ? "bg-signal-ok" : tone === "risk" ? "bg-signal-risk" : "bg-signal-info";
  return <span className={`inline-flex h-1.5 w-1.5 shrink-0 rounded-full ${color}`} />;
}
