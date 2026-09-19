from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import Engine, inspect, text


REQUIRED_CONTRACTS: dict[str, tuple[str, ...]] = {
    "agent_customers": (
        "customer_code",
        "customer_name",
        "credit_limit",
        "payment_terms_days",
        "is_active",
    ),
    "agent_sales_order_lines": (
        "order_no",
        "customer_code",
        "requested_delivery_date",
        "order_status",
        "item_code",
        "ordered_qty",
        "shipped_qty",
        "open_qty",
    ),
    "agent_inventory_lots": (
        "lot_no",
        "item_code",
        "warehouse_code",
        "production_batch_no",
        "expiry_date",
        "on_hand_qty",
        "reserved_qty",
        "available_qty",
        "quality_status",
    ),
    "agent_open_purchase_order_lines": (
        "purchase_order_no",
        "supplier_code",
        "expected_delivery_date",
        "item_code",
        "open_qty",
    ),
    "agent_receivables": (
        "invoice_no",
        "customer_code",
        "due_date",
        "total_amount",
        "paid_amount",
        "outstanding_amount",
        "overdue_days",
    ),
    "agent_quality_complaints": (
        "complaint_no",
        "customer_code",
        "production_batch_no",
        "item_code",
        "complaint_date",
        "severity",
        "complaint_status",
    ),
}


class AdapterContractStatus(BaseModel):
    contract_name: str
    present: bool
    readable: bool
    row_count: int | None = Field(default=None, ge=0)
    required_columns: list[str]
    missing_columns: list[str]
    status: str


class AdapterHealth(BaseModel):
    ready: bool
    contract_count: int
    ready_contract_count: int
    contracts: list[AdapterContractStatus]
    guidance: list[str] = Field(default_factory=list)


def validate_adapter(engine: Engine) -> AdapterHealth:
    inspector = inspect(engine)
    available = set(inspector.get_view_names()) | set(inspector.get_table_names())
    statuses: list[AdapterContractStatus] = []
    with engine.connect() as connection:
        for contract_name, required in REQUIRED_CONTRACTS.items():
            present = contract_name in available
            actual_columns: set[str] = set()
            readable = False
            row_count: int | None = None
            if present:
                actual_columns = {
                    str(column["name"]) for column in inspector.get_columns(contract_name)
                }
                missing = sorted(set(required) - actual_columns)
                if not missing:
                    try:
                        row_count = int(
                            connection.execute(
                                text(f"SELECT COUNT(*) FROM `{contract_name}`")
                            ).scalar_one()
                        )
                        readable = True
                    except Exception:  # noqa: BLE001 - status result carries the failure
                        readable = False
                else:
                    readable = False
            missing = sorted(set(required) - actual_columns)
            status = (
                "READY"
                if present and readable and not missing
                else "MISSING"
                if not present
                else "COLUMN_MISMATCH"
                if missing
                else "UNREADABLE"
            )
            statuses.append(
                AdapterContractStatus(
                    contract_name=contract_name,
                    present=present,
                    readable=readable,
                    row_count=row_count,
                    required_columns=list(required),
                    missing_columns=missing,
                    status=status,
                )
            )

    ready_count = sum(item.status == "READY" for item in statuses)
    guidance: list[str] = []
    for item in statuses:
        if item.status == "MISSING":
            guidance.append(f"创建 {item.contract_name} 视图并映射企业源表。")
        elif item.status == "COLUMN_MISMATCH":
            guidance.append(
                f"为 {item.contract_name} 补齐字段：{'、'.join(item.missing_columns)}。"
            )
        elif item.status == "UNREADABLE":
            guidance.append(f"授予 Agent 对 {item.contract_name} 的 SELECT 权限。")
    return AdapterHealth(
        ready=ready_count == len(statuses),
        contract_count=len(statuses),
        ready_contract_count=ready_count,
        contracts=statuses,
        guidance=guidance,
    )
