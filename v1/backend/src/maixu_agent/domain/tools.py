from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


class OrderRiskInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    order_no: str = Field(min_length=1, max_length=40)


class OrderRiskLine(BaseModel):
    order_no: str
    customer_code: str
    customer_name: str
    requested_delivery_date: date
    order_status: str
    item_code: str
    item_name: str
    open_qty: Decimal
    available_qty: Decimal
    shortage_qty: Decimal
    fulfillment_status: str


class EvidenceRecord(BaseModel):
    evidence_no: str
    source_system: str
    source_reference: str
    observed_at: datetime
    confidence: Decimal
    evidence_hash: str


class OrderRiskResult(BaseModel):
    invocation_no: str
    tool_name: str = "get_order_fulfillment_risk"
    tool_version: str = "1.0.0"
    order_no: str
    lines: list[OrderRiskLine]
    evidence: list[EvidenceRecord]
