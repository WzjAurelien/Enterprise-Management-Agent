import pytest
from pathlib import Path

from pydantic import ValidationError

from maixu_agent.domain.missions import MissionCreate
from maixu_agent.domain.business_tools import CustomerOrderSearchInput
from maixu_agent.tools.catalog import TOOL_CONTRACTS
from maixu_agent.tools.evidence import canonical_json, evidence_hash

SEED_FILE = (
    Path(__file__).resolve().parents[2] / "database" / "init" / "002_seed_data.sql"
)


def test_evidence_hash_is_stable_across_key_order() -> None:
    first = {"order_no": "SO-1", "shortage_qty": 140}
    second = {"shortage_qty": 140, "order_no": "SO-1"}

    assert canonical_json(first) == canonical_json(second)
    assert evidence_hash(first) == evidence_hash(second)


def test_seed_data_declares_utf8mb4_session_charset() -> None:
    """种子数据含中文，必须在文件开头显式声明会话字符集。

    MySQL 官方镜像的 entrypoint 执行 docker-entrypoint-initdb.d/*.sql 时，
    导入连接的字符集不保证是 utf8mb4。缺少 SET NAMES 会把文件中的 UTF-8
    中文按 latin-1 解码后存库，形成不可逆的双重编码
    （'原味可颂' 变成 'åŽŸå‘³å¯é¢‚'），且无法通过文本层反变换修复。
    """
    assert SEED_FILE.is_file(), f"missing seed file: {SEED_FILE}"
    text = SEED_FILE.read_text(encoding="utf-8")

    first_statement = next(
        line.strip()
        for line in text.splitlines()
        if line.strip() and not line.strip().startswith("--")
    )
    assert first_statement.lower().startswith("set names utf8mb4"), first_statement
    # 文件本身必须是合法 UTF-8，且确实包含中文
    assert "原味可颂冷冻面团60枚" in text


def test_mission_requires_success_criteria() -> None:
    with pytest.raises(ValidationError):
        MissionCreate(
            source_text="Investigate the risky customer order.",
            title="Order risk",
            objective={"goal": "reduce delivery risk"},
            constraints=[],
            success_criteria=[],
        )


def test_customer_order_lookup_is_a_bounded_semantic_tool() -> None:
    payload = CustomerOrderSearchInput(query="星港咖啡", limit=5)

    assert payload.limit == 5
    assert "find_customer_orders" in TOOL_CONTRACTS
    assert TOOL_CONTRACTS["find_customer_orders"]["input"] == {
        "query": "string",
        "limit": "integer 1..20",
    }
