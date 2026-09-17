#!/usr/bin/env python3
"""Backfill successful historical assistant turns into Agent-owned case memory."""

from __future__ import annotations

import argparse
import json

from sqlalchemy import text

from maixu_agent.config import get_settings
from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.infrastructure.case_memory_store import CaseMemoryStore
from maixu_agent.infrastructure.database import get_engine


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=200)
    args = parser.parse_args()
    if not 1 <= args.limit <= 5000:
        raise SystemExit("--limit must be between 1 and 5000")

    with get_engine().connect() as connection:
        rows = connection.execute(
            text(
                """
                SELECT m.mission_no, m.created_at, cm.content AS question,
                       ar.output_payload
                FROM conversation_messages cm
                JOIN missions m ON m.mission_id = cm.mission_id
                JOIN agent_runs ar ON ar.agent_run_id = (
                    SELECT MAX(latest.agent_run_id)
                    FROM agent_runs latest
                    WHERE latest.mission_id = m.mission_id
                      AND latest.run_status = 'SUCCEEDED'
                      AND latest.output_payload IS NOT NULL
                )
                WHERE cm.message_role = 'USER'
                ORDER BY cm.conversation_message_id DESC
                LIMIT :limit
                """
            ),
            {"limit": args.limit},
        ).mappings().all()

    store = CaseMemoryStore(get_settings().agent_case_memory_file)
    imported = 0
    skipped = 0
    for row in rows:
        try:
            payload = row["output_payload"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            result = AgentInvestigationResult.model_validate(payload)
            if not result.validation.passed or not result.answer.findings:
                skipped += 1
                continue
            store.remember(
                str(row["question"]),
                result,
                created_at=row["created_at"],
            )
            imported += 1
        except (TypeError, ValueError, json.JSONDecodeError):
            skipped += 1

    print(f"Imported {imported} case memories; skipped {skipped} incomplete records.")


if __name__ == "__main__":
    main()
