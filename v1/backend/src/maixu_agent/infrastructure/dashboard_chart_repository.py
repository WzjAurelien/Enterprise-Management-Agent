"""经营看板图表的聚合数据。

设计要点：
- **锚定模拟业务日期**，不锚定系统当前时间。演示沙盒会把 `simulation_date`
  推进到未来（种子里订单是 9/14~9/16，模拟日期已到 9/25），
  用 `CURDATE()` 计算"当前进行中"会得到空结果。统一从 `v_simulation_context` 取。
- 全部复用已有的只读视图（`v_inventory_position`、`v_expiring_inventory`、
  `v_order_fulfillment_risk`），不在接口里重算库存与缺口逻辑，
  避免与 Agent 工具的口径产生第二套真相。
- 一个请求返回全部图表数据：看板上多张图原来要发多个请求，
  合并后只走一次数据库往返，切换图表开关也不再需要重新请求。
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine


def _num(value: Any) -> float:
    """把 Decimal/None 统一成 float，便于 JSON 序列化与前端计算占比。"""
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


class DashboardChartRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def simulation_date(self) -> str | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text("SELECT simulation_date FROM v_simulation_context")
            ).one_or_none()
        if row is None:
            return None
        return str(row[0])

    def payload(self) -> dict[str, Any]:
        """返回看板所需的全部分组，字段名与前端图表一一对应。"""
        with self.engine.connect() as connection:
            sim = connection.execute(
                text("SELECT simulation_date FROM v_simulation_context")
            ).one_or_none()
            simulation_date = str(sim[0]) if sim is not None else None

            # 1) 当前进行中的订单：每个订单一条，给出未交付量、可供量与缺口
            order_rows = connection.execute(
                text(
                    """
                    SELECT r.order_no,
                           r.customer_name,
                           r.requested_delivery_date,
                           r.order_status,
                           ROUND(SUM(r.open_qty), 1)      AS open_qty,
                           ROUND(SUM(r.available_qty), 1) AS available_qty,
                           ROUND(SUM(r.shortage_qty), 1)  AS shortage_qty
                    FROM v_order_fulfillment_risk r
                    WHERE r.order_status <> 'SHIPPED'
                    GROUP BY r.order_no, r.customer_name,
                             r.requested_delivery_date, r.order_status
                    ORDER BY r.requested_delivery_date
                    """
                )
            ).mappings().all()

            # 2) 仓库库存与临期占比
            warehouse_rows = connection.execute(
                text(
                    """
                    SELECT w.warehouse_name,
                           ROUND(SUM(l.on_hand_qty), 1) AS on_hand_qty,
                           ROUND(SUM(CASE
                               WHEN l.expiry_date <= DATE_ADD(
                                   (SELECT simulation_date FROM v_simulation_context),
                                   INTERVAL 30 DAY)
                               THEN l.on_hand_qty ELSE 0 END), 1) AS expiring_30d_qty,
                           COUNT(*) AS lot_count
                    FROM inventory_lots l
                    JOIN warehouses w ON w.warehouse_id = l.warehouse_id
                    GROUP BY w.warehouse_id, w.warehouse_name
                    ORDER BY on_hand_qty DESC
                    """
                )
            ).mappings().all()

            # 3) 临期分布：按天数分桶，锚定模拟日期
            expiry_rows = connection.execute(
                text(
                    """
                    SELECT CASE
                               WHEN days_to_expiry < 0 THEN '已过期'
                               WHEN days_to_expiry <= 7 THEN '7天内'
                               WHEN days_to_expiry <= 30 THEN '30天内'
                               ELSE '30天以上'
                           END AS bucket,
                           COUNT(*) AS lot_count,
                           ROUND(SUM(on_hand_qty), 1) AS qty
                    FROM v_expiring_inventory
                    GROUP BY bucket
                    """
                )
            ).mappings().all()

            # 4) 低于安全库存的物料：直接指向需要补货的对象
            low_stock_rows = connection.execute(
                text(
                    """
                    SELECT item_name,
                           item_type,
                           ROUND(on_hand_qty, 1)      AS on_hand_qty,
                           ROUND(safety_stock_qty, 1) AS safety_stock_qty
                    FROM v_inventory_position
                    WHERE on_hand_qty < safety_stock_qty
                    ORDER BY on_hand_qty / NULLIF(safety_stock_qty, 0)
                    LIMIT 8
                    """
                )
            ).mappings().all()

            # 5) 品类库存构成
            category_rows = connection.execute(
                text(
                    """
                    SELECT i.item_type,
                           COUNT(*) AS item_count,
                           ROUND(SUM(p.on_hand_qty), 1) AS on_hand_qty
                    FROM v_inventory_position p
                    JOIN items i ON i.item_id = p.item_id
                    GROUP BY i.item_type
                    ORDER BY on_hand_qty DESC
                    """
                )
            ).mappings().all()

            # 6) 总体规模：给 KPI 与图表标题用
            totals = connection.execute(
                text(
                    """
                    SELECT
                      (SELECT COUNT(*) FROM sales_orders WHERE order_status <> 'SHIPPED')
                          AS open_orders,
                      (SELECT COUNT(*) FROM v_order_fulfillment_risk
                        WHERE shortage_qty > 0 AND order_status <> 'SHIPPED')
                          AS at_risk_lines,
                      (SELECT ROUND(SUM(on_hand_qty), 1) FROM v_inventory_position)
                          AS inventory_total,
                      (SELECT COUNT(*) FROM v_inventory_position
                        WHERE on_hand_qty < safety_stock_qty) AS low_stock_items
                    """
                )
            ).mappings().one()

        return {
            "simulation_date": simulation_date,
            "totals": {
                "open_orders": int(totals["open_orders"] or 0),
                "at_risk_lines": int(totals["at_risk_lines"] or 0),
                "inventory_total": _num(totals["inventory_total"]),
                "low_stock_items": int(totals["low_stock_items"] or 0),
            },
            "orders": [
                {
                    "order_no": row["order_no"],
                    "customer_name": row["customer_name"],
                    "delivery_date": str(row["requested_delivery_date"]),
                    "order_status": row["order_status"],
                    "open_qty": _num(row["open_qty"]),
                    "available_qty": _num(row["available_qty"]),
                    "shortage_qty": _num(row["shortage_qty"]),
                }
                for row in order_rows
            ],
            "warehouses": [
                {
                    "warehouse_name": row["warehouse_name"],
                    "on_hand_qty": _num(row["on_hand_qty"]),
                    "expiring_30d_qty": _num(row["expiring_30d_qty"]),
                    "lot_count": int(row["lot_count"] or 0),
                }
                for row in warehouse_rows
            ],
            "expiry_buckets": [
                {
                    "bucket": row["bucket"],
                    "lot_count": int(row["lot_count"] or 0),
                    "qty": _num(row["qty"]),
                }
                for row in expiry_rows
            ],
            "low_stock": [
                {
                    "item_name": row["item_name"],
                    "item_type": row["item_type"],
                    "on_hand_qty": _num(row["on_hand_qty"]),
                    "safety_stock_qty": _num(row["safety_stock_qty"]),
                }
                for row in low_stock_rows
            ],
            "categories": [
                {
                    "item_type": row["item_type"],
                    "item_count": int(row["item_count"] or 0),
                    "on_hand_qty": _num(row["on_hand_qty"]),
                }
                for row in category_rows
            ],
        }
