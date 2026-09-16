import json
from datetime import datetime, timezone
from time import monotonic
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.tools import (
    EvidenceRecord,
    OrderRiskInput,
    OrderRiskLine,
    OrderRiskResult,
)
from maixu_agent.tools.evidence import canonical_json, evidence_hash


TOOL_NAME = "get_order_fulfillment_risk"
TOOL_VERSION = "1.0.0"


class OrderFulfillmentRiskTool:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def run(
        self,
        mission_id: int,
        tool_input: OrderRiskInput,
        plan_step_id: int | None = None,
    ) -> OrderRiskResult:
        invocation_no = f"INV-{uuid4().hex.upper()}"
        started_at = datetime.now(timezone.utc)
        started_clock = monotonic()

        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO tool_invocations (
                        mission_id, plan_step_id, invocation_no, tool_name, tool_version,
                        input_payload, invocation_status, started_at
                    ) VALUES (
                        :mission_id, :plan_step_id, :invocation_no, :tool_name, :tool_version,
                        :input_payload, 'RUNNING', :started_at
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "plan_step_id": plan_step_id,
                    "invocation_no": invocation_no,
                    "tool_name": TOOL_NAME,
                    "tool_version": TOOL_VERSION,
                    "input_payload": canonical_json(tool_input.model_dump(mode="json")),
                    "started_at": started_at,
                },
            )

        try:
            result = self._execute_query(invocation_no, mission_id, tool_input, started_clock)
        except Exception as exc:
            completed_at = datetime.now(timezone.utc)
            with self.engine.begin() as connection:
                connection.execute(
                    text(
                        """
                        UPDATE tool_invocations
                        SET invocation_status = 'FAILED', error_code = :error_code,
                            error_message = :error_message, completed_at = :completed_at,
                            duration_ms = :duration_ms
                        WHERE invocation_no = :invocation_no
                        """
                    ),
                    {
                        "error_code": type(exc).__name__,
                        "error_message": str(exc)[:1000],
                        "completed_at": completed_at,
                        "duration_ms": int((monotonic() - started_clock) * 1000),
                        "invocation_no": invocation_no,
                    },
                )
            raise
        return result

    def _execute_query(
        self,
        invocation_no: str,
        mission_id: int,
        tool_input: OrderRiskInput,
        started_clock: float,
    ) -> OrderRiskResult:
        observed_at = datetime.now(timezone.utc)
        with self.engine.begin() as connection:
            rows = connection.execute(
                text(
                    """
                    SELECT order_no, customer_code, customer_name,
                           requested_delivery_date, order_status, item_code,
                           item_name, open_qty, available_qty, shortage_qty,
                           fulfillment_status
                    FROM v_order_fulfillment_risk
                    WHERE order_no = :order_no
                    ORDER BY shortage_qty DESC, item_code
                    """
                ),
                {"order_no": tool_input.order_no},
            ).mappings().all()

            invocation_id = connection.execute(
                text(
                    "SELECT tool_invocation_id FROM tool_invocations "
                    "WHERE invocation_no = :invocation_no"
                ),
                {"invocation_no": invocation_no},
            ).scalar_one()

            lines: list[OrderRiskLine] = []
            evidence_records: list[EvidenceRecord] = []
            for row in rows:
                payload = dict(row)
                line = OrderRiskLine.model_validate(payload)
                lines.append(line)
                digest = evidence_hash(payload)
                evidence_no = f"EVD-{uuid4().hex.upper()}"
                source_reference = f"order:{line.order_no}/item:{line.item_code}"
                connection.execute(
                    text(
                        """
                        INSERT INTO tool_evidence (
                            evidence_no, tool_invocation_id, evidence_type,
                            source_system, source_reference, observed_at,
                            confidence, evidence_payload, evidence_hash
                        ) VALUES (
                            :evidence_no, :tool_invocation_id, 'ORDER_RISK',
                            'maixu_food', :source_reference, :observed_at,
                            1.0000, :evidence_payload, :evidence_hash
                        )
                        """
                    ),
                    {
                        "evidence_no": evidence_no,
                        "tool_invocation_id": invocation_id,
                        "source_reference": source_reference,
                        "observed_at": observed_at,
                        "evidence_payload": canonical_json(payload),
                        "evidence_hash": digest,
                    },
                )
                evidence_records.append(
                    EvidenceRecord(
                        evidence_no=evidence_no,
                        source_system="maixu_food",
                        source_reference=source_reference,
                        observed_at=observed_at,
                        confidence=1,
                        evidence_hash=digest,
                    )
                )

            completed_at = datetime.now(timezone.utc)
            output = {
                "order_no": tool_input.order_no,
                "line_count": len(lines),
                "evidence_numbers": [item.evidence_no for item in evidence_records],
            }
            connection.execute(
                text(
                    """
                    UPDATE tool_invocations
                    SET output_payload = :output_payload,
                        invocation_status = 'SUCCEEDED',
                        duration_ms = :duration_ms,
                        completed_at = :completed_at
                    WHERE invocation_no = :invocation_no
                    """
                ),
                {
                    "output_payload": json.dumps(output, ensure_ascii=False),
                    "duration_ms": int((monotonic() - started_clock) * 1000),
                    "completed_at": completed_at,
                    "invocation_no": invocation_no,
                },
            )

        return OrderRiskResult(
            invocation_no=invocation_no,
            order_no=tool_input.order_no,
            lines=lines,
            evidence=evidence_records,
        )
