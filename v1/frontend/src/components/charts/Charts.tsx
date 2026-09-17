import type { ReactNode } from "react";

/**
 * 看板图表组件：纯 CSS + 内联 SVG，不引入图表库。
 *
 * 为什么自己画：这里只需要横向条、堆叠条与一个环形图，都属于基础图形。
 * 图表库会带来几十到上百 KB 的体积，且默认风格（阴影、网格、图例）与当前
 * 极简米白风格冲突，覆盖它的成本比自己画还高。自绘的风格完全由设计令牌控制。
 *
 * 数据量说明：演示企业只有十几张订单、二十来个库存批次，
 * 因此图表全部直接标注数值，不做坐标轴与网格——小数据量下轴比数据本身更占地方。
 */

const CATEGORY_TONE: Record<string, string> = {
  RAW_MATERIAL: "bg-accent",
  FINISHED_GOOD: "bg-signal-info",
  PACKAGING: "bg-signal-warn",
  SEMI_FINISHED: "bg-signal-ok",
  CONSUMABLE: "bg-faint",
};

export const ITEM_TYPE_LABEL: Record<string, string> = {
  RAW_MATERIAL: "原料",
  FINISHED_GOOD: "成品",
  PACKAGING: "包材",
  SEMI_FINISHED: "半成品",
  CONSUMABLE: "耗材",
};

export const ORDER_STATUS_LABEL: Record<string, string> = {
  CONFIRMED: "已确认",
  PENDING_APPROVAL: "待批准",
  SHIPPED: "已发货",
  DRAFT: "草稿",
  CANCELLED: "已取消",
};

export interface BarItem {
  label: string;
  /** 主条数值 */
  value: number;
  /** 次条数值（叠加在主条内，用来表达"其中有多少临期"这类占比） */
  secondary?: number;
  /** 主条右侧的文字注解，默认显示数值 */
  annotation?: string;
  /** 次要说明，显示在标签下方 */
  note?: string;
  tone?: string;
}

function formatQty(value: number): string {
  return value.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
}

/** 横向条形图：标签 + 条 + 数值。适合 3~12 条数据。 */
export function BarChart({
  items,
  secondaryLabel,
  unit = "",
  /** 所有条共用一个刻度（默认）。设为 false 则每行各占满，只用于表达占比而非比较大小 */
  sharedScale = true,
}: {
  items: BarItem[];
  secondaryLabel?: string;
  unit?: string;
  sharedScale?: boolean;
}) {
  // 共用刻度才能真实反映数量差距：各仓库存、各订单未交量都要横向可比。
  // 若按每行各自的最大值缩放，6030 与 210 会画成一样长，属于误导。
  const rowMax = items.map((item) => Math.max(item.value, 0));
  const chartMax = sharedScale ? Math.max(...rowMax, 1) : 1;

  return (
    <div className="space-y-2.5">
      {secondaryLabel ? (
        <div className="flex items-center gap-4 text-2xs text-faint">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-accent" />
            总量
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-signal-warn" />
            其中{secondaryLabel}
          </span>
        </div>
      ) : null}
      {items.map((item, index) => {
        const scale = sharedScale ? chartMax : Math.max(rowMax[index], 1);
        const primaryWidth = (item.value / scale) * 100;
        const secondaryWidth = item.value
          ? ((item.secondary ?? 0) / item.value) * 100
          : 0;
        return (
          <div key={item.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-xs text-ink-soft" title={item.label}>
                {item.label}
              </span>
              <span className="num shrink-0 text-xs text-ink">
                {item.annotation ?? `${formatQty(item.value)}${unit}`}
              </span>
            </div>
            {/* 主条是总量，"其中缺口/临期"用同色叠加标记在总量之内 —— 它是总量的子集 */}
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-canvas-alt">
              <div
                className={`absolute inset-y-0 left-0 rounded-full ${item.tone ?? "bg-accent"}`}
                style={{ width: `${Math.max(primaryWidth, item.value > 0 ? 1.5 : 0)}%` }}
              />
              {item.secondary !== undefined && item.secondary > 0 ? (
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-signal-warn"
                  style={{ width: `${(primaryWidth * secondaryWidth) / 100}%` }}
                />
              ) : null}
            </div>
            {item.note ? <p className="mt-1 text-2xs text-faint">{item.note}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

/** 单条堆叠条：用来表达"总量里各类占比"。 */
export function StackedBar({
  segments,
  height = "h-3",
}: {
  segments: { label: string; value: number; tone: string }[];
  height?: string;
}) {
  const total = segments.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) {
    return <div className={`${height} w-full rounded-full bg-canvas-alt`} />;
  }
  return (
    <div className={`flex w-full overflow-hidden rounded-full bg-canvas-alt ${height}`}>
      {segments.map((segment) => (
        <span
          key={segment.label}
          className={`h-full ${segment.tone}`}
          style={{ width: `${(segment.value / total) * 100}%` }}
          title={`${segment.label} ${formatQty(segment.value)}`}
        />
      ))}
    </div>
  );
}

/**
 * 环形图：用 SVG stroke-dasharray 画，不需要图表库。
 * 用于品类构成这类"部分与整体"的关系。
 */
export function DonutChart({
  segments,
  centerLabel,
  centerValue,
  size = 132,
}: {
  segments: { label: string; value: number; color: string }[];
  centerLabel: string;
  centerValue: string;
  size?: number;
}) {
  const total = segments.reduce((sum, item) => sum + item.value, 0);
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex items-center gap-6">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            className="text-canvas-alt"
            strokeWidth={stroke}
          />
          {total > 0
            ? segments.map((segment) => {
                const length = (segment.value / total) * circumference;
                const dash = `${length} ${circumference - length}`;
                const current = offset;
                offset += length;
                return (
                  <circle
                    key={segment.label}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={segment.color}
                    strokeWidth={stroke}
                    strokeDasharray={dash}
                    strokeDashoffset={-current}
                  />
                );
              })
            : null}
        </g>
        <text
          x="50%"
          y="47%"
          textAnchor="middle"
          className="fill-ink text-lg font-semibold"
          style={{ fontSize: 19 }}
        >
          {centerValue}
        </text>
        <text
          x="50%"
          y="62%"
          textAnchor="middle"
          className="fill-faint"
          style={{ fontSize: 11 }}
        >
          {centerLabel}
        </text>
      </svg>
      <ul className="min-w-0 space-y-2">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-2 text-xs">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ background: segment.color }}
            />
            <span className="min-w-0 truncate text-ink-soft">{segment.label}</span>
            <span className="num ml-auto shrink-0 text-muted">
              {total > 0 ? `${Math.round((segment.value / total) * 100)}%` : "0%"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 图表卡片外壳：标题、说明、可选的角标。 */
export function ChartCard({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel flex h-full flex-col p-5">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {description ? (
            <p className="mt-1 text-2xs leading-relaxed text-muted">{description}</p>
          ) : null}
        </div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </header>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

/** 图表内空状态：数据为空时给一句解释，而不是留一片空白。 */
export function ChartEmpty({ text }: { text: string }) {
  return (
    <p className="rounded-xl bg-surface-sunken px-4 py-6 text-center text-xs text-muted">
      {text}
    </p>
  );
}

export function categoryTone(itemType: string): string {
  return CATEGORY_TONE[itemType] ?? "bg-faint";
}

/** 品类对应的 SVG 颜色（DonutChart 需要具体色值，不能用 Tailwind 类） */
export function categoryColor(itemType: string): string {
  switch (itemType) {
    case "RAW_MATERIAL":
      return "#C2703A";
    case "FINISHED_GOOD":
      return "#3E6B94";
    case "PACKAGING":
      return "#A9791F";
    case "SEMI_FINISHED":
      return "#3F7D57";
    default:
      return "#A8A29B";
  }
}
