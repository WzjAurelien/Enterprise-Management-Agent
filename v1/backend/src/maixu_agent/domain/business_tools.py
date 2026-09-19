from datetime import date
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from maixu_agent.domain.tools import EvidenceRecord


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class InventoryAvailabilityInput(ToolInput):
    item_code: str = Field(min_length=1, max_length=40)


class InventoryPosition(BaseModel):
    item_code: str
    item_name: str
    item_type: str
    base_unit: str
    safety_stock_qty: Decimal
    on_hand_qty: Decimal
    reserved_qty: Decimal
    available_qty: Decimal
    expiring_30d_qty: Decimal


class ExpiringInventoryInput(ToolInput):
    item_code: str | None = Field(default=None, max_length=40)
    within_days: int = Field(default=30, ge=1, le=30)


class ExpiringInventoryLot(BaseModel):
    lot_no: str
    item_code: str
    item_name: str
    warehouse_code: str
    warehouse_name: str
    available_qty: Decimal
    expiry_date: date
    days_to_expiry: int
    unit_cost: Decimal


class ProductionRequirementInput(ToolInput):
    product_item_code: str = Field(min_length=1, max_length=40)
    production_qty: Decimal = Field(gt=0)


class ProductionCapacityRiskInput(ToolInput):
    product_item_code: str = Field(min_length=1, max_length=40)
    required_qty: Decimal = Field(gt=0)
    required_by_date: date
    order_no: str | None = Field(default=None, max_length=40)


class ProductionCapacityRisk(BaseModel):
    product_item_code: str
    product_item_name: str
    order_no: str | None = None
    as_of_date: date
    required_by_date: date
    days_available: int
    required_qty: Decimal
    gross_capacity_qty: Decimal
    scheduled_for_order_qty: Decimal
    other_scheduled_qty: Decimal
    unallocated_capacity_qty: Decimal
    coverable_qty: Decimal
    capacity_shortage_qty: Decimal
    capacity_status: str


class MaterialRequirement(BaseModel):
    product_item_code: str
    product_item_name: str
    component_item_code: str
    component_item_name: str
    base_unit: str
    quantity_per_unit: Decimal
    waste_rate: Decimal
    required_qty: Decimal
    required_with_waste_qty: Decimal
    available_qty: Decimal
    shortage_qty: Decimal


class PurchaseArrivalRiskInput(ToolInput):
    item_code: str = Field(min_length=1, max_length=40)
    required_by_date: date


class PurchaseArrivalRisk(BaseModel):
    purchase_order_no: str
    supplier_code: str
    supplier_name: str
    item_code: str
    item_name: str
    open_qty: Decimal
    expected_delivery_date: date
    required_by_date: date
    days_after_required: int
    arrival_status: str


class CustomerCreditInput(ToolInput):
    customer_code: str = Field(min_length=1, max_length=32)


class CustomerOrderSearchInput(ToolInput):
    query: str = Field(min_length=1, max_length=100)
    limit: int = Field(default=10, ge=1, le=20)


class CustomerOrderMatch(BaseModel):
    customer_code: str
    customer_name: str
    customer_type: str
    city: str
    order_no: str | None = None
    order_status: str | None = None
    order_date: date | None = None
    requested_delivery_date: date | None = None
    total_amount: Decimal | None = None
    open_qty: Decimal
    match_score: int = Field(ge=0, le=100)


class CustomerCreditExposure(BaseModel):
    customer_code: str
    customer_name: str
    credit_limit: Decimal
    outstanding_receivable: Decimal
    overdue_receivable: Decimal
    open_order_amount: Decimal
    projected_exposure: Decimal
    amount_over_limit: Decimal


class QualityBatchRiskInput(ToolInput):
    production_batch_no: str = Field(min_length=1, max_length=40)


class QualityBatchRisk(BaseModel):
    production_batch_no: str
    item_code: str
    item_name: str
    complaint_count: int
    high_severity_count: int
    first_complaint_date: date
    latest_complaint_date: date
    affected_customer_count: int
    affected_shipment_count: int
    affected_lot_count: int
    on_hand_qty: Decimal
    reserved_qty: Decimal
    available_qty: Decimal
    inventory_quality_statuses: str | None


class QualityBatchImpact(BaseModel):
    record_type: str
    production_batch_no: str
    item_code: str
    item_name: str
    lot_no: str | None = None
    warehouse_code: str | None = None
    quality_status: str | None = None
    on_hand_qty: Decimal | None = None
    reserved_qty: Decimal | None = None
    available_qty: Decimal | None = None
    complaint_no: str | None = None
    complaint_date: date | None = None
    complaint_type: str | None = None
    severity: str | None = None
    complaint_status: str | None = None
    customer_code: str | None = None
    customer_name: str | None = None
    shipment_no: str | None = None
    description: str | None = None


class OperatingScanInput(ToolInput):
    as_of_date: date | None = None
    lookback_days: int = Field(default=30, ge=1, le=90)


class OperatingAnomaly(BaseModel):
    anomaly_key: str
    domain: str
    severity: str
    entity_type: str
    entity_id: str
    title: str
    metric_name: str
    metric_value: Decimal
    threshold_value: Decimal
    metric_unit: str
    description: str
    recommended_tool: str


class SalesTrendInput(ToolInput):
    as_of_date: date | None = None
    window_days: int = Field(default=30, ge=7, le=90)


class SalesTrendPeriod(BaseModel):
    period_name: str
    period_start: date
    period_end: date
    order_count: int
    sales_amount: Decimal
    shipped_amount: Decimal
    open_amount: Decimal


class LogisticsRiskInput(ToolInput):
    order_no: str | None = Field(default=None, max_length=40)
    as_of_date: date | None = None


class LogisticsRisk(BaseModel):
    order_no: str
    customer_code: str
    customer_name: str
    requested_delivery_date: date
    open_qty: Decimal
    latest_shipment_status: str
    latest_shipped_at: date | None
    days_overdue: int
    logistics_status: str


class InventoryAvailabilityResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_inventory_availability"
    tool_version: str = "1.0.0"
    records: list[InventoryPosition]
    evidence: list[EvidenceRecord]


class ExpiringInventoryResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_expiring_inventory"
    tool_version: str = "1.0.0"
    records: list[ExpiringInventoryLot]
    evidence: list[EvidenceRecord]


class ProductionRequirementResult(BaseModel):
    invocation_no: str
    tool_name: str = "calculate_production_requirements"
    tool_version: str = "1.0.0"
    records: list[MaterialRequirement]
    evidence: list[EvidenceRecord]


class ProductionCapacityRiskResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_production_capacity_risk"
    tool_version: str = "1.0.0"
    records: list[ProductionCapacityRisk]
    evidence: list[EvidenceRecord]


class PurchaseArrivalRiskResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_purchase_arrival_risk"
    tool_version: str = "1.0.0"
    records: list[PurchaseArrivalRisk]
    evidence: list[EvidenceRecord]


class CustomerCreditResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_customer_credit_exposure"
    tool_version: str = "1.0.0"
    records: list[CustomerCreditExposure]
    evidence: list[EvidenceRecord]


class CustomerOrderSearchResult(BaseModel):
    invocation_no: str
    tool_name: str = "find_customer_orders"
    tool_version: str = "1.0.0"
    records: list[CustomerOrderMatch]
    evidence: list[EvidenceRecord]


class QualityBatchRiskResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_quality_batch_risk"
    tool_version: str = "1.0.0"
    records: list[QualityBatchRisk]
    evidence: list[EvidenceRecord]


class QualityBatchImpactResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_quality_batch_impact"
    tool_version: str = "1.0.0"
    records: list[QualityBatchImpact]
    evidence: list[EvidenceRecord]


class OperatingScanResult(BaseModel):
    invocation_no: str
    tool_name: str = "scan_operating_anomalies"
    tool_version: str = "1.0.0"
    records: list[OperatingAnomaly]
    evidence: list[EvidenceRecord]


class SalesTrendResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_sales_trend"
    tool_version: str = "1.0.0"
    records: list[SalesTrendPeriod]
    evidence: list[EvidenceRecord]


class LogisticsRiskResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_logistics_delay_risk"
    tool_version: str = "1.0.0"
    records: list[LogisticsRisk]
    evidence: list[EvidenceRecord]
