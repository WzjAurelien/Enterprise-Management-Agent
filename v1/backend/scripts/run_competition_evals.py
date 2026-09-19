#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


CASES = Path(__file__).resolve().parents[1] / "evals" / "competition_cases.json"


def request_json(url: str, *, method: str = "GET", payload: dict[str, Any] | None = None) -> dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload else None
    request = urllib.request.Request(
        url,
        data=body,
        method=method,
        headers={"Accept": "application/json", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=420) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {detail[:500]}") from exc


def score_case(base_url: str, case: dict[str, Any]) -> dict[str, Any]:
    started = time.monotonic()
    answer = request_json(
        f"{base_url}/api/v1/assistant/ask",
        method="POST",
        payload={"question": case["question"]},
    )
    mission_no = answer["mission_no"]
    result_response = request_json(f"{base_url}/api/v1/missions/{mission_no}/result")
    result = result_response["latest_run"]["result"]
    tools = [item["tool_name"] for item in result["observations"]]
    required = set(case.get("required_tools", []))
    actual = set(tools)
    findings = result["answer"]["findings"]
    unsupported = sum(not item.get("evidence_numbers") for item in findings)
    expect_gap = bool(case.get("expect_data_gap"))
    has_gap = bool(result["answer"].get("data_gaps")) or result["run_status"] == "BLOCKED"
    return {
        "case_id": case["id"],
        "mission_no": mission_no,
        "question_type_ok": result["goal_spec"]["question_type"] == case["question_type"],
        "solution_requirement_ok": (
            result["goal_spec"]["solution_requirement"] == case["solution_requirement"]
        ),
        "required_tool_recall": len(required & actual) / len(required) if required else 1.0,
        "unexpected_solution": (
            case["solution_requirement"] != "REQUIRED"
            and result.get("solution_portfolio") is not None
        ),
        "data_gap_ok": (not expect_gap) or has_gap,
        "evidence_coverage": result["validation"]["evidence_coverage"],
        "unsupported_findings": unsupported,
        "tool_calls": len(tools),
        "model_calls": result_response["latest_run"]["model_call_count"],
        "tokens": (
            result_response["latest_run"]["input_tokens"]
            + result_response["latest_run"]["output_tokens"]
        ),
        "elapsed_ms": round((time.monotonic() - started) * 1000),
        "tools": tools,
    }


def average(rows: list[dict[str, Any]], key: str) -> float:
    return sum(float(row[key]) for row in rows) / len(rows) if rows else 0.0


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the competition Agent regression suite.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--limit", type=int, default=0, help="0 runs all cases")
    parser.add_argument("--case", action="append", dest="case_ids")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    cases = json.loads(CASES.read_text(encoding="utf-8"))
    if args.case_ids:
        selected = set(args.case_ids)
        cases = [case for case in cases if case["id"] in selected]
    if args.limit > 0:
        cases = cases[: args.limit]
    if args.dry_run:
        print(json.dumps({"case_count": len(cases), "case_ids": [case["id"] for case in cases]}, ensure_ascii=False, indent=2))
        return

    rows: list[dict[str, Any]] = []
    for index, case in enumerate(cases, start=1):
        print(f"[{index}/{len(cases)}] {case['id']}", flush=True)
        try:
            rows.append(score_case(args.base_url.rstrip("/"), case))
        except Exception as exc:  # noqa: BLE001 - retain failed cases in the report
            rows.append({"case_id": case["id"], "error": f"{type(exc).__name__}: {exc}"})

    completed = [row for row in rows if "error" not in row]
    report = {
        "case_count": len(rows),
        "completed_count": len(completed),
        "classification_accuracy": average(completed, "question_type_ok"),
        "solution_requirement_accuracy": average(completed, "solution_requirement_ok"),
        "required_tool_recall": average(completed, "required_tool_recall"),
        "average_evidence_coverage": average(completed, "evidence_coverage"),
        "unexpected_solution_rate": average(completed, "unexpected_solution"),
        "average_model_calls": average(completed, "model_calls"),
        "average_tokens": average(completed, "tokens"),
        "average_elapsed_ms": average(completed, "elapsed_ms"),
        "results": rows,
    }
    serialized = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output:
        args.output.write_text(serialized + "\n", encoding="utf-8")
    print(serialized)


if __name__ == "__main__":
    main()
