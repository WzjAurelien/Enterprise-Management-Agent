import { useEffect, type ReactNode } from "react";


/**
 * 右侧抽屉外壳。过程抽屉与证据抽屉共用，避免两处各写一遍遮罩与关闭逻辑。
 *
 * 抽屜本体用纯 CSS 动画滑入（.anim-slide-in-right），遮罩随开关直接挂载/卸载。
 * 刻意不给遮罩做淡出动画：真实现象是关闭后遮罩 opacity 已为 0 却仍留在 DOM 中、
 * pointer-events 仍为 auto，整页被一层看不见的膜挡住，列表和按钮全部点不动。
 * 直接卸载后一定不存在，任何宽度都不会残留点击拦截层。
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
      <aside
        className={`anim-slide-in-right absolute inset-y-0 right-0 flex w-full ${widthClass} flex-col border-l border-line bg-surface`}
      >
        {children}
      </aside>
    </div>
  );
}

