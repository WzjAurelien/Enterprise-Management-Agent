import json
from pathlib import Path
import subprocess
import sys

import pytest
from sqlalchemy import create_engine, text

from maixu_agent.adapters.validator import REQUIRED_CONTRACTS, validate_adapter
from maixu_agent.domain.demo_actions import DemoActionCreateRequest
from maixu_agent.tools.catalog import TOOL_CONTRACTS


ROOT = Path(__file__).resolve().parents[2]


def test_adapter_check_script_bootstraps_backend_import_path(tmp_path: Path) -> None:
    completed = subprocess.run(
        [
            sys.executable,
            str(ROOT / "backend" / "scripts" / "check_adapter.py"),
            "--help",
        ],
        cwd=tmp_path,
        capture_output=True,
        check=False,
        text=True,
    )

    assert completed.returncode == 0, completed.stderr
    assert "enterprise adapter contracts" in completed.stdout


def test_competition_eval_suite_has_broad_coverage() -> None:
    cases = json.loads(
        (ROOT / "backend" / "evals" / "competition_cases.json").read_text(
            encoding="utf-8"
        )
    )
    assert len(cases) >= 30
    assert {case["question_type"] for case in cases} == {
        "LOOKUP",
        "DIAGNOSIS",
        "DECISION",
        "MONITORING",
    }
    assert any(case.get("expect_data_gap") for case in cases)
    assert all(set(case["required_tools"]) <= set(TOOL_CONTRACTS) for case in cases)


def test_adapter_validator_reports_missing_contracts() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(text("CREATE VIEW agent_customers AS SELECT 'CUS-1' customer_code"))

    result = validate_adapter(engine)

    assert not result.ready
    assert result.contract_count == len(REQUIRED_CONTRACTS)
    customer = next(
        item for item in result.contracts if item.contract_name == "agent_customers"
    )
    assert customer.status == "COLUMN_MISMATCH"
    assert "customer_name" in customer.missing_columns


def test_demo_action_migration_has_approval_and_idempotency_guards() -> None:
    sql = (ROOT / "database" / "init" / "014_demo_action_loop.sql").read_text(
        encoding="utf-8"
    )

    assert "CREATE TABLE IF NOT EXISTS demo_action_runs" in sql
    assert "CREATE TABLE IF NOT EXISTS demo_action_approvals" in sql
    assert "UNIQUE KEY uq_demo_action_execution_key" in sql
    assert "UNIQUE KEY uq_demo_action_approver" in sql
    assert "INVENTORY_HOLD_DRAFT" in sql
    assert "QUALITY_REINSPECTION_DRAFT" in sql


def test_demo_action_selection_is_bounded() -> None:
    payload = DemoActionCreateRequest(
        solution_key="quality_control",
        action_index=1,
        production_batch_no="B-DAN-20260820-A",
    )
    assert payload.action_index == 1

    with pytest.raises(ValueError):
        DemoActionCreateRequest(
            solution_key="quality_control",
            action_index=8,
            production_batch_no="B-DAN-20260820-A",
        )
