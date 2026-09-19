import json
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text

from maixu_agent.domain.runtime import (
    DemoAdvanceResult,
    DemoResetResult,
    DemoSandboxState,
)
from maixu_agent.infrastructure.monitoring_repository import OPERATING_SCAN_JOB_KEY


class DemoRepository:
    SANDBOX_KEY = "maixu-default"

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def get_state(self) -> DemoSandboxState:
        with self.engine.connect() as connection:
            row = connection.execute(
                text("SELECT * FROM demo_sandbox_state WHERE sandbox_key = :key"),
                {"key": self.SANDBOX_KEY},
            ).mappings().one()
        return DemoSandboxState.model_validate(row)

    def advance(
        self,
        days: int,
        *,
        idempotency_key: str,
        fingerprint_before: str | None = None,
    ) -> DemoAdvanceResult:
        counts = {
            "sales_orders": 0,
            "inventory_lots": 0,
            "purchase_orders": 0,
            "invoices": 0,
            "quality_complaints": 0,
        }
        with self.engine.begin() as connection:
            existing = connection.execute(
                text(
                    "SELECT * FROM demo_advance_runs WHERE idempotency_key = :key"
                ),
                {"key": idempotency_key},
            ).mappings().one_or_none()
            if existing is not None:
                data = dict(existing)
                generated = data["generated_counts"]
                data["generated_counts"] = (
                    json.loads(generated) if isinstance(generated, str) else generated
                )
                return DemoAdvanceResult(
                    advance_run_id=int(data["advance_run_id"]),
                    from_date=data["from_date"],
                    to_date=data["to_date"],
                    days_advanced=int(data["days_advanced"]),
                    generated_counts=data["generated_counts"],
                    anomaly_fingerprint_before=data["anomaly_fingerprint_before"],
                    anomaly_fingerprint_after=data["anomaly_fingerprint_after"],
                )

            state = connection.execute(
                text(
                    "SELECT * FROM demo_sandbox_state WHERE sandbox_key = :key FOR UPDATE"
                ),
                {"key": self.SANDBOX_KEY},
            ).mappings().one()
            if not bool(state["enabled"]):
                raise PermissionError("Demo sandbox is disabled")
            from_date: date = state["simulation_date"]
            to_date = from_date + timedelta(days=days)
            run_result = connection.execute(
                text(
                    """
                    INSERT INTO demo_advance_runs (
                        sandbox_key, idempotency_key, from_date, to_date,
                        days_advanced, generated_counts, anomaly_fingerprint_before
                    ) VALUES (
                        :sandbox_key, :idempotency_key, :from_date, :to_date,
                        :days, JSON_OBJECT(), :fingerprint_before
                    )
                    """
                ),
                {
                    "sandbox_key": self.SANDBOX_KEY,
                    "idempotency_key": idempotency_key,
                    "from_date": from_date,
                    "to_date": to_date,
                    "days": days,
                    "fingerprint_before": fingerprint_before,
                },
            )
            advance_run_id = int(run_result.lastrowid)
            for offset in range(1, days + 1):
                event_date = from_date + timedelta(days=offset)
                self._generate_day(connection, advance_run_id, event_date, counts)

            connection.execute(
                text(
                    """
                    UPDATE demo_sandbox_state
                    SET simulation_date = :to_date, last_advanced_at = :now
                    WHERE sandbox_key = :key
                    """
                ),
                {"to_date": to_date, "now": datetime.now(), "key": self.SANDBOX_KEY},
            )
            connection.execute(
                text(
                    """
                    UPDATE system_settings SET setting_value = :to_date
                    WHERE setting_key = 'simulation_date'
                    """
                ),
                {"to_date": to_date.isoformat()},
            )
            connection.execute(
                text(
                    "UPDATE demo_advance_runs SET generated_counts = :counts "
                    "WHERE advance_run_id = :run_id"
                ),
                {
                    "counts": json.dumps(counts, ensure_ascii=False),
                    "run_id": advance_run_id,
                },
            )
        return DemoAdvanceResult(
            advance_run_id=advance_run_id,
            from_date=from_date,
            to_date=to_date,
            days_advanced=days,
            generated_counts=counts,
            anomaly_fingerprint_before=fingerprint_before,
        )

    def _generate_day(
        self,
        connection: Any,
        advance_run_id: int,
        event_date: date,
        counts: dict[str, int],
    ) -> None:
        stamp = event_date.strftime("%Y%m%d")
        ordinal = event_date.toordinal()
        customer_id = ordinal % 5 + 1
        item_id = [101, 102, 104, 105][ordinal % 4]
        quantity = Decimal(60 + (ordinal % 7) * 20)
        unit_price = {101: Decimal("420"), 102: Decimal("270"), 104: Decimal("138"), 105: Decimal("215")}[item_id]
        amount = quantity * unit_price
        order_no = f"DEMO-SO-{stamp}"
        order_result = connection.execute(
            text(
                """
                INSERT INTO sales_orders (
                    order_no, customer_id, order_date, requested_delivery_date,
                    order_status, total_amount, shipping_warehouse_id,
                    created_by, approved_by, approved_at, notes
                ) VALUES (
                    :order_no, :customer_id, :order_date, :delivery_date,
                    'CONFIRMED', :amount, 1, 4, 3, :approved_at,
                    '演示沙盒自动生成'
                )
                """
            ),
            {
                "order_no": order_no,
                "customer_id": customer_id,
                "order_date": event_date,
                "delivery_date": event_date + timedelta(days=2 + ordinal % 3),
                "amount": amount,
                "approved_at": datetime.combine(event_date, datetime.min.time()).replace(hour=9),
            },
        )
        sales_order_id = int(order_result.lastrowid)
        connection.execute(
            text(
                """
                INSERT INTO sales_order_items (
                    sales_order_id, line_no, item_id, ordered_qty,
                    shipped_qty, unit_price, line_amount
                ) VALUES (:order_id, 1, :item_id, :quantity, 0, :unit_price, :amount)
                """
            ),
            {
                "order_id": sales_order_id,
                "item_id": item_id,
                "quantity": quantity,
                "unit_price": unit_price,
                "amount": amount,
            },
        )
        self._track(connection, advance_run_id, event_date, "SALES_ORDER", order_no)
        counts["sales_orders"] += 1

        lot_no = f"DEMO-LOT-{stamp}"
        connection.execute(
            text(
                """
                INSERT INTO inventory_lots (
                    lot_no, item_id, warehouse_id, supplier_id,
                    manufacture_date, expiry_date, on_hand_qty, reserved_qty,
                    unit_cost, quality_status, received_at
                ) VALUES (
                    :lot_no, 1, 1, 1, :manufacture_date, :expiry_date,
                    :quantity, 0, 4.1000, 'AVAILABLE', :received_at
                )
                """
            ),
            {
                "lot_no": lot_no,
                "manufacture_date": event_date - timedelta(days=2),
                "expiry_date": event_date + timedelta(days=180),
                "quantity": Decimal(120 + (ordinal % 5) * 30),
                "received_at": datetime.combine(event_date, datetime.min.time()).replace(hour=8),
            },
        )
        self._track(connection, advance_run_id, event_date, "INVENTORY_LOT", lot_no)
        counts["inventory_lots"] += 1

        if ordinal % 2 == 0:
            po_no = f"DEMO-PO-{stamp}"
            po_result = connection.execute(
                text(
                    """
                    INSERT INTO purchase_orders (
                        purchase_order_no, supplier_id, warehouse_id, order_date,
                        expected_delivery_date, order_status, total_amount,
                        created_by, approved_by, approved_at
                    ) VALUES (
                        :po_no, 2, 1, :order_date, :expected_date,
                        'APPROVED', 5800.00, 5, 3, :approved_at
                    )
                    """
                ),
                {
                    "po_no": po_no,
                    "order_date": event_date,
                    "expected_date": event_date + timedelta(days=3 + ordinal % 4),
                    "approved_at": datetime.combine(event_date, datetime.min.time()).replace(hour=10),
                },
            )
            connection.execute(
                text(
                    """
                    INSERT INTO purchase_order_items (
                        purchase_order_id, line_no, item_id, ordered_qty,
                        received_qty, unit_price, line_amount
                    ) VALUES (:po_id, 1, 2, 100, 0, 58.0000, 5800.00)
                    """
                ),
                {"po_id": int(po_result.lastrowid)},
            )
            self._track(connection, advance_run_id, event_date, "PURCHASE_ORDER", po_no)
            counts["purchase_orders"] += 1

        if ordinal % 3 == 0:
            invoice_no = f"DEMO-INV-{stamp}"
            connection.execute(
                text(
                    """
                    INSERT INTO invoices (
                        invoice_no, customer_id, sales_order_id, invoice_date,
                        due_date, total_amount, invoice_status
                    ) VALUES (
                        :invoice_no, :customer_id, :sales_order_id, :invoice_date,
                        :due_date, :amount, 'ISSUED'
                    )
                    """
                ),
                {
                    "invoice_no": invoice_no,
                    "customer_id": customer_id,
                    "sales_order_id": sales_order_id,
                    "invoice_date": event_date,
                    "due_date": event_date + timedelta(days=30),
                    "amount": amount,
                },
            )
            self._track(connection, advance_run_id, event_date, "INVOICE", invoice_no)
            counts["invoices"] += 1

        if ordinal % 5 == 0:
            complaint_no = f"DEMO-CMP-{stamp}"
            connection.execute(
                text(
                    """
                    INSERT INTO customer_complaints (
                        complaint_no, customer_id, shipment_id, inventory_lot_id,
                        complaint_date, complaint_type, severity,
                        complaint_status, description
                    ) VALUES (
                        :complaint_no, 3, 2, 1003, :complaint_date,
                        '包装破损', 'HIGH', 'OPEN', '演示沙盒生成的质量投诉'
                    )
                    """
                ),
                {"complaint_no": complaint_no, "complaint_date": event_date},
            )
            self._track(connection, advance_run_id, event_date, "COMPLAINT", complaint_no)
            counts["quality_complaints"] += 1

    @staticmethod
    def _track(
        connection: Any,
        advance_run_id: int,
        event_date: date,
        entity_type: str,
        entity_key: str,
    ) -> None:
        connection.execute(
            text(
                """
                INSERT INTO demo_generated_records (
                    advance_run_id, event_date, entity_type, entity_key
                ) VALUES (:run_id, :event_date, :entity_type, :entity_key)
                """
            ),
            {
                "run_id": advance_run_id,
                "event_date": event_date,
                "entity_type": entity_type,
                "entity_key": entity_key,
            },
        )

    def finalize_advance(
        self,
        advance_run_id: int,
        *,
        fingerprint_after: str | None,
        monitoring_run_id: int | None = None,
    ) -> None:
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    UPDATE demo_advance_runs
                    SET anomaly_fingerprint_after = :fingerprint_after,
                        monitoring_run_id = :monitoring_run_id
                    WHERE advance_run_id = :advance_run_id
                    """
                ),
                {
                    "advance_run_id": advance_run_id,
                    "fingerprint_after": fingerprint_after,
                    "monitoring_run_id": monitoring_run_id,
                },
            )

    def reset(self) -> DemoResetResult:
        counts: dict[str, int] = {}
        with self.engine.begin() as connection:
            statements = [
                ("invoices", "DELETE FROM invoices WHERE invoice_no LIKE 'DEMO-INV-%'"),
                ("sales_order_items", "DELETE soi FROM sales_order_items soi JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id WHERE so.order_no LIKE 'DEMO-SO-%'"),
                ("sales_orders", "DELETE FROM sales_orders WHERE order_no LIKE 'DEMO-SO-%'"),
                ("purchase_order_items", "DELETE poi FROM purchase_order_items poi JOIN purchase_orders po ON po.purchase_order_id = poi.purchase_order_id WHERE po.purchase_order_no LIKE 'DEMO-PO-%'"),
                ("purchase_orders", "DELETE FROM purchase_orders WHERE purchase_order_no LIKE 'DEMO-PO-%'"),
                ("quality_complaints", "DELETE FROM customer_complaints WHERE complaint_no LIKE 'DEMO-CMP-%'"),
                ("inventory_lots", "DELETE FROM inventory_lots WHERE lot_no LIKE 'DEMO-LOT-%'"),
            ]
            for key, sql in statements:
                counts[key] = int(connection.execute(text(sql)).rowcount or 0)
            baseline = connection.execute(
                text(
                    "SELECT baseline_date FROM demo_sandbox_state "
                    "WHERE sandbox_key = :key FOR UPDATE"
                ),
                {"key": self.SANDBOX_KEY},
            ).scalar_one()
            connection.execute(text("DELETE FROM demo_advance_runs WHERE sandbox_key = :key"), {"key": self.SANDBOX_KEY})
            connection.execute(
                text(
                    "UPDATE demo_sandbox_state SET simulation_date = baseline_date, "
                    "last_advanced_at = NULL WHERE sandbox_key = :key"
                ),
                {"key": self.SANDBOX_KEY},
            )
            connection.execute(
                text(
                    "UPDATE system_settings SET setting_value = :value "
                    "WHERE setting_key = 'simulation_date'"
                ),
                {"value": baseline.isoformat()},
            )
            connection.execute(
                text(
                    """
                    UPDATE monitoring_jobs
                    SET last_status = NULL, last_mission_no = NULL,
                        last_anomaly_fingerprint = NULL, last_anomaly_count = 0,
                        consecutive_skips = 0
                    WHERE job_key = :job_key
                    """
                ),
                {"job_key": OPERATING_SCAN_JOB_KEY},
            )
        return DemoResetResult(simulation_date=baseline, deleted_records=counts)
