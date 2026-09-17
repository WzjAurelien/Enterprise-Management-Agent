"""经营看板图表的数据契约。

所有数量字段用 float，金额与置信度仍按字符串处理（见前端约定）。
图表数据是只读聚合，不含任何写操作。
"""

from pydantic import BaseModel, ConfigDict, Field


class DashboardTotals(BaseModel):
    model_config = ConfigDict(extra="forbid")

    open_orders: int = 0
    at_risk_lines: int = 0
    inventory_total: float = 0
    low_stock_items: int = 0


class OrderChartRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    order_no: str
    customer_name: str
    delivery_date: str
    order_status: str
    open_qty: float = 0
    available_qty: float = 0
    shortage_qty: float = 0


class WarehouseChartRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    warehouse_name: str
    on_hand_qty: float = 0
    expiring_30d_qty: float = 0
    lot_count: int = 0


class ExpiryBucketRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bucket: str
    lot_count: int = 0
    qty: float = 0


class LowStockRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_name: str
    item_type: str
    on_hand_qty: float = 0
    safety_stock_qty: float = 0


class CategoryChartRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_type: str
    item_count: int = 0
    on_hand_qty: float = 0


class DashboardCharts(BaseModel):
    """一次返回看板全部图表数据，避免多图多发请求。"""

    model_config = ConfigDict(extra="forbid")

    # 全部按模拟业务日期计算；沙盒推进日期后这里的口径同步变化
    simulation_date: str | None = None
    totals: DashboardTotals = Field(default_factory=DashboardTotals)
    orders: list[OrderChartRow] = Field(default_factory=list)
    warehouses: list[WarehouseChartRow] = Field(default_factory=list)
    expiry_buckets: list[ExpiryBucketRow] = Field(default_factory=list)
    low_stock: list[LowStockRow] = Field(default_factory=list)
    categories: list[CategoryChartRow] = Field(default_factory=list)
