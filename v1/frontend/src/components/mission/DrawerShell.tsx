import { motion } from "framer-motion";
import { useEffect, type ReactNode } from "react";

import { EASE } from "@/components/ui/Motion";

/**
 * 右侧抽屉外壳。过程抽屉与证据抽屉共用，避免两处各写一遍遮罩与关闭逻辑。
 *
 * 这里刻意不用 `motion.div` 做遮罩的淡出：
 * 真实现象是关闭后遮罩的 opacity 已为 0，但元素仍留在 DOM 中且
 * `pointer-events: auto`，于是整页被一层看不见的膜挡住，列表和按钮全部点不动。
 * 现在改为「随开关直接挂载/卸载遮罩」，配合外层 AnimatePresence 做抽屉本体的滑出；
 * 遮罩卸载后一定不存在，任何宽度、任何浏览器都不会残留点击拦截层。
 */
export function DrawerShell({
  open,
  onClose,
  widthClass = "max-w-2xl",
  zIndex = 40,
  children,
}: {
  open: boolean;
  onClose: () => void;
  widthClass?: string;
  /** 叠加抽屉（如过程抽屉之上再开证据明细）用更大的层级，避免依赖 DOM 顺序 */
  zIndex?: number;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0" style={{ zIndex }}>
      {/* 遮罩：只在打开时存在，点击关闭 */}
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-ink/20"
      />
      <motion.aside
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        transition={{ duration: 0.28, ease: EASE }}
        className={`absolute inset-y-0 right-0 flex w-full ${widthClass} flex-col border-l border-line bg-surface`}
      >
        {children}
      </motion.aside>
    </div>
  );
}

/** 需要动画出场的抽屉由调用方用 AnimatePresence 包裹 DrawerShell */
