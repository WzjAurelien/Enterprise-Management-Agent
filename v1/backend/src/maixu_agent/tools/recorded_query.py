import json
from collections.abc import Callable
from datetime import datetime, timezone
from time import monotonic
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.tools import EvidenceRecord
from maixu_agent.tools.evidence import canonical_json, evidence_hash


class RecordedQueryResult:
    def __init__(
        self,
        invocation_no: str,
        rows: list[dict[str, Any]],
        evidence: list[EvidenceRecord],
    ) -> None:
        self.invocation_no = invocation_no
        self.rows = rows
        self.evidence = evidence


class RecordedQueryExecutor:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def run(
        self,
        *,
        mission_id: int,
        plan_step_id: int | None,
        tool_name: str,
        tool_version: str,
        input_payload: dict[str, Any],
        query: str,
        query_params: dict[str, Any],
        evidence_type: str,
        source_reference: Callable[[dict[str, Any]], str],
    ) -> RecordedQueryResult:
        invocation_no = f"INV-{uuid4().hex.upper()}"
        started_at = datetime.now(timezone.utc)
        started_clock = monotonic()
        with self.engine.begin() as connection:
            result = connection.execute(
                text(
                    """
                    INSERT INTO tool_invocations (
                        mission_id, plan_step_id, invocation_no, tool_name,
                        tool_version, input_payload, invocation_status, started_at
                    ) VALUES (
                        :mission_id, :plan_step_id, :invocation_no, :tool_name,
                        :tool_version, :input_payload, 'RUNNING', :started_at
                    )
                    """
                ),
                {
                    "mission_id": mission_id,
                    "plan_step_id": plan_step_id,
                    "invocation_no": invocation_no,
                    "tool_name": tool_name,
                    "tool_version": tool_version,
                    "input_payload": canonical_json(input_payload),
                    "started_at": started_at,
                },
            )
            invocation_id = int(result.lastrowid)

        try:
            with self.engine.begin() as connection:
                rows = [
                    dict(row)
                    for row in connection.execute(
                        text(query), query_params
                    ).mappings().all()
                ]
                observed_at = datetime.now(timezone.utc)
                evidence_records: list[EvidenceRecord] = []
                for row in rows:
                    digest = evidence_hash(row)
                    evidence_no = f"EVD-{uuid4().hex.upper()}"
                    reference = source_reference(row)
                    connection.execute(
                        text(
                            """
                            INSERT INTO tool_evidence (
                                evidence_no, tool_invocation_id, evidence_type,
                                source_system, source_reference, observed_at,
                                confidence, evidence_payload, evidence_hash
                            ) VALUES (
                                :evidence_no, :invocation_id, :evidence_type,
                                'maixu_food', :source_reference, :observed_at,
                                1.0000, :evidence_payload, :evidence_hash
                            )
                            """
                        ),
                        {
                            "evidence_no": evidence_no,
                            "invocation_id": invocation_id,
                            "evidence_type": evidence_type,
                            "source_reference": reference,
                            "observed_at": observed_at,
                            "evidence_payload": canonical_json(row),
                            "evidence_hash": digest,
                        },
                    )
                    evidence_records.append(
                        EvidenceRecord(
                            evidence_no=evidence_no,
                            source_system="maixu_food",
                            source_reference=reference,
                            observed_at=observed_at,
                            confidence=1,
                            evidence_hash=digest,
                        )
                    )
                completed_at = datetime.now(timezone.utc)
                connection.execute(
                    text(
                        """
                        UPDATE tool_invocations
                        SET output_payload = :output_payload,
                            invocation_status = 'SUCCEEDED',
                            duration_ms = :duration_ms,
                            completed_at = :completed_at
                        WHERE tool_invocation_id = :invocation_id
                        """
                    ),
                    {
                        "output_payload": json.dumps(
                            {
                                "record_count": len(rows),
                                "evidence_numbers": [
                                    item.evidence_no for item in evidence_records
                                ],
                            },
                            ensure_ascii=False,
                        ),
                        "duration_ms": int((monotonic() - started_clock) * 1000),
                        "completed_at": completed_at,
                        "invocation_id": invocation_id,
                    },
                )
            return RecordedQueryResult(invocation_no, rows, evidence_records)
        except Exception as exc:
            with self.engine.begin() as connection:
                connection.execute(
                    text(
                        """
                        UPDATE tool_invocations
                        SET invocation_status = 'FAILED', error_code = :error_code,
                            error_message = :error_message,
                            duration_ms = :duration_ms,
                            completed_at = :completed_at
                        WHERE tool_invocation_id = :invocation_id
                        """
                    ),
                    {
                        "error_code": type(exc).__name__,
                        "error_message": str(exc)[:1000],
                        "duration_ms": int((monotonic() - started_clock) * 1000),
                        "completed_at": datetime.now(timezone.utc),
                        "invocation_id": invocation_id,
                    },
                )
            raise
