import { motion, type HTMLMotionProps } from "framer-motion";
import { useEffect, useRef, type ReactNode } from "react";

/** 全站统一动效常量：丝滑、克制、有层级感。 */
export const EASE = [0.22, 1, 0.36, 1] as const;

export const fadeRise = {
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.62, ease: EASE },
} as const;

export const fadeIn = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: { duration: 0.5, ease: EASE },
} as const;

/** 列表逐项进场：容器负责 stagger，子项负责自身位移。 */
export function StaggerGroup({
  children,
  className,
  delay = 0,
  step = 0.06,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  step?: number;
} & HTMLMotionProps<"div">) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: step, delayChildren: delay } },
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & HTMLMotionProps<"div">) {
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: 0, y: 16 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } },
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * 数字滚动：用 requestAnimationFrame 直接更新文本节点，
 * 避免每帧 setState 造成的渲染压力。挂载即开始计数，
 * 不依赖 IntersectionObserver（首屏指标与截图场景都能得到最终值）。
 */
export function CountUp({
  value,
  className,
  duration = 1.1,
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

/** 顶部/底部渐隐遮罩，用于滚动区域的柔和边界。 */
export function EdgeFade({ position = "bottom" }: { position?: "bottom" | "top" }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-x-0 ${
        position === "bottom" ? "bottom-0" : "top-0"
      } h-16 ${
        position === "bottom"
          ? "bg-gradient-to-t from-ink-950 to-transparent"
          : "bg-gradient-to-b from-ink-950 to-transparent"
      }`}
    />
  );
}

/** 运行中状态的呼吸光点。 */
export function LiveDot({ tone = "info" }: { tone?: "info" | "ok" | "risk" }) {
  const color =
    tone === "ok" ? "bg-signal-ok" : tone === "risk" ? "bg-signal-risk" : "bg-signal-info";
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      <span className={`absolute inset-0 rounded-full ${color} opacity-60 animate-pulse-ring`} />
      <span className={`relative h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}
