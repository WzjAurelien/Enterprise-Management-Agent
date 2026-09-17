import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import type { DashboardCharts } from "@/api/types";
import { useAsyncData, useChannel } from "@/hooks/useChannel";
import { EmptyState, LoadingRows, Panel, SectionHeading } from "@/components/ui/Card";
import {
  BarChart,
  ChartCard,
  ChartEmpty,
  DonutChart,
  ITEM_TYPE_LABEL,
  ORDER_STATUS_LABEL,
  StackedBar,
  categoryColor,
} from "@/components/charts/Charts";
import { formatDecimal } from "@/lib/format";

/**
 * 经营看板：展示公司当前业务状态。
 *
 * 图表可勾选：客户关心的重点随角色与场景变化，固定摆几张图必然有一半是噪音。
 * 全部图表数据由 `GET /dashboard/charts` 一次取回，勾选与取消只切换渲染，
 * 不重新请求。选择结果记在 localStorage，刷新后保持。
 */

const CHART_KEYS = ["orders", "warehouse", "expiry", "lowstock", "category"] as const;
type ChartKey = (typeof CHART_KEYS)[number];

const CHART_META: Record<ChartKey, { label: string; hint: string }> = {
  orders: { label: "订单交付缺口", hint: "哪些订单交不出来、差多少" },
  warehouse: { label: "仓库库存", hint: "各仓在库量与其中临期占比" },
  expiry: { label: "临期分布", hint: "按到期时间分桶的库存量" },
  lowstock: { label: "低于安全库存", hint: "需要补货的物料" },
  category: { label: "库存品类构成", hint: "原料 / 成品 / 包材占比" },
};

const STORAGE_KEY = "maixu.board.charts.v1";
const DEFAULT_SELECTED: ChartKey[] = ["orders", "warehouse", "expiry"];

function loadSelection(): ChartKey[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SELECTED;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_SELECTED;
    // 空数组是合法的用户选择（全部取消），此时显示提示而不是回退默认
    return parsed.filter((key): key is ChartKey => CHART_KEYS.includes(key as ChartKey));
  } catch {
    return DEFAULT_SELECTED;
  }
}

export default function HomePage() {
  const channel = useChannel();
  const charts = useAsyncData(() => api.dashboardCharts(), [channel.channel]);
  const [selected, setSelected] = useState<ChartKey[]>(() => loadSelection());

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selected));
  }, [selected]);

  const toggle = useCallback((key: ChartKey) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  }, []);

  const data = charts.data;

  /** 按固定顺序渲染，避免取消再勾选后图表位置乱跳 */
  const visible = useMemo(
    () => CHART_KEYS.filter((key) => selected.includes(key)),
    [selected],
  );

  /** 单图占满整行，多图两列：单图时不会被拉成又宽又扁的一条 */
  const gridClass = visible.length <= 1 ? "grid gap-4" : "grid gap-4 lg:grid-cols-2";

  return (
    <div className="space-y-6">
      <SectionHeading
        title="经营看板"
        description={
          data?.simulation_date
            ? `公司当前业务状态 · 数据基准日 ${data.simulation_date}`
            : "公司当前业务状态"
        }
        action={
          <Link to="/assistant" className="btn-primary text-xs">
            提一个新的经营问题
          </Link>
        }
      />

      {charts.error && !data ? (
        <Panel>
          <EmptyState
            title="看板数据加载失败"
            description={`${charts.error.message}。可在右上角切换数据来源后重试。`}
            action={
              <button type="button" onClick={charts.reload} className="btn-ghost mt-1 text-xs">
                重新加载
              </button>
            }
          />
        </Panel>
      ) : null}

      {data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="进行中的订单"
            value={data.totals.open_orders}
            hint={`其中 ${data.totals.at_risk_lines} 行存在交付缺口`}
            tone={data.totals.at_risk_lines > 0 ? "risk" : "ok"}
          />
          <KpiCard
            label="库存总量"
            value={formatDecimal(data.totals.inventory_total)}
            hint="全部物料在库数量合计"
            tone="info"
          />
          <KpiCard
            label="低于安全库存"
            value={data.totals.low_stock_items}
            hint="需要补货的物料种类"
            tone={data.totals.low_stock_items > 0 ? "risk" : "ok"}
          />
          <KpiCard
            label="临期批次"
            value={data.expiry_buckets.reduce((sum, item) => sum + item.lot_count, 0)}
            hint="30 天内到期的库存批次"
            tone="accent"
          />
        </div>
      ) : charts.loading ? (
        <LoadingRows rows={2} />
      ) : null}

      {/* 图表选择：多选，选择结果持久化 */}
      <Panel className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-ink-soft">选择要看的图表</span>
          <div className="flex flex-wrap gap-1.5">
            {CHART_KEYS.map((key) => {
              const active = selected.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(key)}
                  title={CHART_META[key].hint}
                  className={`rounded-full border px-3 py-1.5 text-xs transition-colors duration-200 ${
                    active
                      ? "border-accent-line bg-accent-soft text-accent-deep"
                      : "border-line text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {active ? "✓ " : ""}
                  {CHART_META[key].label}
                </button>
              );
            })}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelected([...CHART_KEYS])}
              className="text-2xs text-muted transition-colors hover:text-ink"
            >
              全选
            </button>
            <span className="text-2xs text-faint">|</span>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="text-2xs text-muted transition-colors hover:text-ink"
            >
              清空
            </button>
          </div>
        </div>
      </Panel>

      {!data && charts.loading ? (
        <LoadingRows rows={4} />
      ) : !data ? null : visible.length === 0 ? (
        <Panel>
          <EmptyState
            title="还没有选择图表"
            description="从上面的按钮里选一个或多个，即可查看对应的经营数据。"
            action={
              <button
                type="button"
                onClick={() => setSelected(DEFAULT_SELECTED)}
                className="btn-ghost mt-1 text-xs"
              >
                恢复默认选择
              </button>
            }
          />
        </Panel>
      ) : (
        <div className={gridClass}>
          {visible.map((key) => (
            <ChartBlock key={key} chartKey={key} data={data} />
          ))}
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number | string;
  hint: string;
  tone: "accent" | "ok" | "risk" | "info";
}) {
  const accent: Record<typeof tone, string> = {
    accent: "text-accent",
    ok: "text-signal-ok",
    risk: "text-signal-risk",
    info: "text-signal-info",
  };
  return (
    <Panel className="p-5">
      <div className="label mb-2">{label}</div>
      <div className={`num text-3xl font-semibold tracking-tightest ${accent[tone]}`}>
        {value}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>
    </Panel>
  );
}

function ChartBlock({ chartKey, data }: { chartKey: ChartKey; data: DashboardCharts }) {
  if (chartKey === "orders") {
    // 有缺口的排前面：图表要直接指向需要行动的对象
    const orders = [...data.orders]
      .sort((a, b) => b.shortage_qty - a.shortage_qty)
      .slice(0, 8);
    const shortageTotal = data.orders.reduce((sum, item) => sum + item.shortage_qty, 0);
    return (
      <ChartCard
        title={CHART_META.orders.label}
        description={`进行中订单的未交付量与缺口，按缺口从大到小。缺口合计 ${formatDecimal(shortageTotal)}。`}
        badge={
          <span className="chip border-signal-risk/30 bg-signal-risk-soft text-signal-risk">
            {data.totals.at_risk_lines} 行有缺口
          </span>
        }
      >
        {orders.length === 0 ? (
          <ChartEmpty text="当前没有进行中的订单。" />
        ) : (
          <BarChart
            items={orders.map((order) => ({
              label: `${order.customer_name} · ${order.order_no}`,
              value: order.open_qty,
              secondary: order.shortage_qty,
              tone: "bg-accent",
              annotation: order.shortage_qty
                ? `未交 ${formatDecimal(order.open_qty)} · 缺 ${formatDecimal(order.shortage_qty)}`
                : `未交 ${formatDecimal(order.open_qty)}`,
              note: `${ORDER_STATUS_LABEL[order.order_status] ?? order.order_status} · 要求交付 ${order.delivery_date}`,
            }))}
            secondaryLabel="交付缺口"
          />
        )}
      </ChartCard>
    );
  }

  if (chartKey === "warehouse") {
    const totalLots = data.warehouses.reduce((sum, item) => sum + item.lot_count, 0);
    return (
      <ChartCard
        title={CHART_META.warehouse.label}
        description={`各仓在库数量，橙色部分为 30 天内到期。共 ${totalLots} 个库存批次。`}
      >
        {data.warehouses.length === 0 ? (
          <ChartEmpty text="没有库存记录。" />
        ) : (
          <BarChart
            items={data.warehouses.map((warehouse) => ({
              label: warehouse.warehouse_name,
              value: warehouse.on_hand_qty,
              secondary: warehouse.expiring_30d_qty,
              tone: "bg-signal-info",
              annotation: formatDecimal(warehouse.on_hand_qty),
              note:
                warehouse.expiring_30d_qty > 0
                  ? `${warehouse.lot_count} 个批次 · 其中临期 ${formatDecimal(warehouse.expiring_30d_qty)}`
                  : `${warehouse.lot_count} 个批次 · 无临期`,
            }))}
            secondaryLabel="30 天内到期"
          />
        )}
      </ChartCard>
    );
  }

  if (chartKey === "expiry") {
    const BUCKET_TONE: Record<string, string> = {
      已过期: "bg-signal-danger",
      "7天内": "bg-signal-risk",
      "30天内": "bg-signal-warn",
      "30天以上": "bg-signal-ok",
    };
    const BUCKET_ORDER = ["已过期", "7天内", "30天内", "30天以上"];
    const buckets = [...data.expiry_buckets].sort(
      (a, b) => BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket),
    );
    return (
      <ChartCard
        title={CHART_META.expiry.label}
        description="按距到期天数分桶的库存数量，越靠前越紧急。"
      >
        {buckets.length === 0 ? (
          <ChartEmpty text="没有临期库存，全部批次都在 30 天以上。" />
        ) : (
          <div className="space-y-4">
            <StackedBar
              height="h-3"
              segments={buckets.map((bucket) => ({
                label: bucket.bucket,
                value: bucket.qty,
                tone: BUCKET_TONE[bucket.bucket] ?? "bg-faint",
              }))}
            />
            <BarChart
              items={buckets.map((bucket) => ({
                label: bucket.bucket,
                value: bucket.qty,
                tone: BUCKET_TONE[bucket.bucket] ?? "bg-faint",
                note: `${bucket.lot_count} 个批次`,
              }))}
            />
          </div>
        )}
      </ChartCard>
    );
  }

  if (chartKey === "lowstock") {
    return (
      <ChartCard
        title={CHART_META.lowstock.label}
        description="在库量低于安全库存的物料，条长表示相对安全库存的充足程度。"
        badge={
          data.low_stock.length ? (
            <span className="chip border-signal-risk/30 bg-signal-risk-soft text-signal-risk">
              {data.low_stock.length} 个
            </span>
          ) : null
        }
      >
        {data.low_stock.length === 0 ? (
          <ChartEmpty text="所有物料都在安全库存之上。" />
        ) : (
          <div className="space-y-3">
            {data.low_stock.map((item) => {
              const ratio = item.safety_stock_qty
                ? item.on_hand_qty / item.safety_stock_qty
                : 0;
              return (
                <div key={item.item_name}>
                  <div className="mb-1 flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-xs text-ink-soft">
                      {item.item_name}
                      <span className="ml-1.5 text-2xs text-faint">
                        {ITEM_TYPE_LABEL[item.item_type] ?? item.item_type}
                      </span>
                    </span>
                    <span className="num shrink-0 text-xs text-ink">
                      {formatDecimal(item.on_hand_qty)}
                      <span className="text-faint">
                        {" "}
                        / {formatDecimal(item.safety_stock_qty)}
                      </span>
                    </span>
                  </div>
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-canvas-alt">
                    <div
                      className={`absolute inset-y-0 left-0 rounded-full ${
                        ratio <= 0.05 ? "bg-signal-danger" : "bg-signal-risk"
                      }`}
                      style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
            <p className="text-2xs text-faint">
              显示为「现有 / 安全库存」，条长表示当前充足程度。
            </p>
          </div>
        )}
      </ChartCard>
    );
  }

  const total = data.categories.reduce((sum, item) => sum + item.on_hand_qty, 0);
  return (
    <ChartCard title={CHART_META.category.label} description="按物料类型统计的在库数量占比。">
      {data.categories.length === 0 ? (
        <ChartEmpty text="没有库存数据。" />
      ) : (
        <div className="space-y-4">
          <DonutChart
            centerLabel="在库合计"
            centerValue={formatDecimal(total)}
            segments={data.categories.map((category) => ({
              label: `${ITEM_TYPE_LABEL[category.item_type] ?? category.item_type}（${category.item_count} 种）`,
              value: category.on_hand_qty,
              color: categoryColor(category.item_type),
            }))}
          />
        </div>
      )}
    </ChartCard>
  );
}
