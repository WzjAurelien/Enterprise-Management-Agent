import { motion } from "framer-motion";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

import { EASE } from "@/components/ui/Motion";

const LoopCanvas = lazy(() => import("./LoopScene"));

export const STAGE_LABELS = [
  { key: "goal", label: "目标理解", en: "GoalSpec", desc: "从模糊任务中提取目标、约束与成功标准" },
  { key: "plan", label: "计划生成", en: "PlanGraph", desc: "生成带依赖关系的结构化调查计划" },
  { key: "tool", label: "受控工具调用", en: "Tool Observation", desc: "只允许调用白名单内的语义工具" },
  { key: "evidence", label: "证据集合", en: "Evidence Set", desc: "每次调用返回可追溯的证据编号" },
  { key: "constraint", label: "约束校验", en: "Constraint Check", desc: "库存、信用、质量与权限硬约束过滤" },
  { key: "proposal", label: "方案与风险门控", en: "Action Proposal", desc: "多目标比较后计算标准化风险等级" },
  { key: "approval", label: "人工审批", en: "Approved Action", desc: "L2/L3 动作在获批前不可执行" },
  { key: "verify", label: "结果复验", en: "Outcome Verification", desc: "重新读取业务数据对照成功标准" },
] as const;

const LABEL_RADIUS = 0.395;

function labelPosition(index: number) {
  const angle = (index / STAGE_LABELS.length) * Math.PI * 2 - Math.PI / 2;
  const cos = Math.cos(angle);
  return {
    left: `${50 + cos * LABEL_RADIUS * 100}%`,
    top: `${50 + Math.sin(angle) * LABEL_RADIUS * 100}%`,
    align: cos >= 0.2 ? "left" : cos <= -0.2 ? "right" : "center",
    angle,
  } as const;
}

/**
 * 首页主视觉：左侧文案 + 右侧三维闭环。
 * 三维场景懒加载，加载完成前用纯 CSS 轨道占位，避免白屏。
 */
export function LoopHero({
  metrics,
  onEnterAssistant,
}: {
  metrics: { label: string; value: string }[];
  onEnterAssistant?: () => void;
}) {
  const [activeStage, setActiveStage] = useState(0);
  const [focusStage, setFocusStage] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const stageRef = useRef(0);

  useEffect(() => {
    setMounted(true);
    const timer = window.setInterval(() => {
      stageRef.current = (stageRef.current + 1) % (STAGE_LABELS.length + 2);
      setActiveStage(Math.min(stageRef.current, STAGE_LABELS.length - 1));
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  const activity = focusStage !== null ? 0.95 : 0.42;

  const focus = useCallback((index: number | null) => setFocusStage(index), []);

  return (
    <section className="relative overflow-hidden border-b border-white/[0.06]">
      {/* 背景：极低对比的网格与光晕，不喧哗但有空间感 */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 grid-veil opacity-[0.55] mask-fade-b" />
        <div className="absolute -left-40 top-[-18rem] h-[34rem] w-[34rem] rounded-full bg-amber-core/[0.07] blur-[140px]" />
        <div className="absolute -right-32 bottom-[-22rem] h-[38rem] w-[38rem] rounded-full bg-signal-info/[0.05] blur-[150px]" />
      </div>

      <div className="relative mx-auto grid max-w-7xl gap-10 px-6 pb-16 pt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-6 lg:pb-20 lg:pt-20">
        <div className="flex flex-col justify-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="mb-6 inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5"
          >
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inset-0 animate-pulse-ring rounded-full bg-amber-core" />
              <span className="relative h-1.5 w-1.5 rounded-full bg-amber-core" />
            </span>
            <span className="font-mono text-2xs uppercase tracking-[0.18em] text-mist-300">
              Evidence-grounded Plan · Act · Verify
            </span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.72, ease: EASE, delay: 0.05 }}
            className="text-balance text-4xl font-semibold leading-[1.08] tracking-tightest text-mist-50 sm:text-5xl lg:text-[3.4rem]"
          >
            让经营决策
            <span className="relative mx-1 inline-block">
              <span className="relative z-10 bg-gradient-to-r from-amber-glow via-amber-core to-amber-glow bg-clip-text text-transparent">
                每一步
              </span>
              <motion.span
                aria-hidden
                className="absolute inset-x-0 bottom-1 z-0 h-[0.28em] rounded-full bg-amber-core/25"
                initial={{ scaleX: 0, opacity: 0 }}
                animate={{ scaleX: 1, opacity: 1 }}
                transition={{ duration: 0.9, ease: EASE, delay: 0.55 }}
                style={{ transformOrigin: "left" }}
              />
            </span>
            都有据可查
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: EASE, delay: 0.16 }}
            className="mt-6 max-w-xl text-base leading-relaxed text-mist-200/85"
          >
            面向中小企业的经营数字员工：只读接入企业 MySQL，自主规划调查、调用受控工具取证、
            按风险自适应分流审批与执行，并用处理后的真实业务指标复验结果。
            本次演示企业为虚构的麦序食品有限公司。
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, ease: EASE, delay: 0.26 }}
            className="mt-8 flex flex-wrap items-center gap-3"
          >
            {onEnterAssistant ? (
              <button type="button" onClick={onEnterAssistant} className="btn-primary group">
                进入经营助手
                <span className="transition-transform duration-300 ease-silk group-hover:translate-x-1">
                  →
                </span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                document.getElementById("cockpit")?.scrollIntoView({ behavior: "smooth" })
              }
              className="btn-ghost"
            >
              查看经营驾驶舱
            </button>
          </motion.div>

          <motion.dl
            initial="hidden"
            animate="visible"
            variants={{
              hidden: {},
              visible: { transition: { staggerChildren: 0.08, delayChildren: 0.38 } },
            }}
            className="mt-12 grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
          >
            {metrics.map((metric) => (
              <motion.div
                key={metric.label}
                variants={{
                  hidden: { opacity: 0, y: 14 },
                  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } },
                }}
                className="border-l border-white/10 pl-4"
              >
                <dd className="num text-lg font-medium text-mist-50">{metric.value}</dd>
                <dt className="mt-1 text-2xs uppercase tracking-[0.14em] text-mist-300/80">
                  {metric.label}
                </dt>
              </motion.div>
            ))}
          </motion.dl>
        </div>

        {/* 三维闭环：标签使用 DOM 覆盖层，保证中文清晰度与交互可达性 */}
        <div className="relative min-h-[22rem] lg:min-h-[34rem]">
          <div className="absolute inset-0">
            {mounted ? (
              <Suspense fallback={<LoopSkeleton />}>
                <LoopCanvas
                  activeStage={focusStage ?? activeStage}
                  focusStage={focusStage}
                  activity={activity}
                />
              </Suspense>
            ) : (
              <LoopSkeleton />
            )}
          </div>

          <div className="absolute inset-x-0 bottom-3 text-center lg:inset-x-6">
            <p className="mx-auto max-w-md text-xs leading-relaxed text-mist-300/80">
              {focusStage !== null
                ? STAGE_LABELS[focusStage].desc
                : "八个阶段构成闭环：任一关键结论必须绑定证据，否则验证器拒绝进入执行。"}
            </p>
          </div>

          <div className="pointer-events-none absolute inset-0">
            {STAGE_LABELS.map((stage, index) => {
              const pos = labelPosition(index);
              const isActive = index <= activeStage;
              const isFocused = focusStage === index;
              const alignClass =
                pos.align === "left"
                  ? "translate-x-3 text-left"
                  : pos.align === "right"
                    ? "-translate-x-3 text-right"
                    : "-translate-x-1/2 text-center";
              return (
                <button
                  key={stage.key}
                  type="button"
                  onMouseEnter={() => focus(index)}
                  onMouseLeave={() => focus(null)}
                  onFocus={() => focus(index)}
                  onBlur={() => focus(null)}
                  onClick={() => focus(isFocused ? null : index)}
                  style={{ left: pos.left, top: pos.top }}
                  className={`pointer-events-auto absolute -translate-y-1/2 rounded-lg px-2 py-1 transition-all duration-500 ease-silk focus:outline-none ${alignClass} ${
                    isFocused ? "bg-white/[0.05]" : "hover:bg-white/[0.03]"
                  }`}
                >
                  <span
                    className={`block whitespace-nowrap text-xs font-medium transition-colors duration-500 ${
                      isFocused
                        ? "text-amber-glow"
                        : isActive
                          ? "text-mist-100"
                          : "text-mist-300/65"
                    }`}
                  >
                    {stage.label}
                  </span>
                  <span
                    className={`mt-0.5 block whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.16em] transition-opacity duration-500 ${
                      isFocused ? "opacity-80" : "opacity-40"
                    }`}
                  >
                    {stage.en}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function LoopSkeleton() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <div className="relative h-[16rem] w-[16rem] sm:h-[20rem] sm:w-[20rem]">
        <div className="absolute inset-0 rounded-full border border-white/[0.08]" />
        <div className="absolute inset-6 rounded-full border border-white/[0.05]" />
        <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 animate-breathe rounded-full bg-amber-core/20 blur-xl" />
        <div className="absolute inset-0 animate-[spin_24s_linear_infinite]">
          {Array.from({ length: 8 }).map((_, index) => {
            const angle = (index / 8) * Math.PI * 2;
            return (
              <span
                key={index}
                style={{
                  left: `${50 + Math.cos(angle) * 50}%`,
                  top: `${50 + Math.sin(angle) * 50}%`,
                }}
                className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-mist-300/50"
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
