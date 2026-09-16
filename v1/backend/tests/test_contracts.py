import pytest
from pydantic import ValidationError

from maixu_agent.domain.missions import MissionCreate
from maixu_agent.tools.evidence import canonical_json, evidence_hash


def test_evidence_hash_is_stable_across_key_order() -> None:
    first = {"order_no": "SO-1", "shortage_qty": 140}
    second = {"shortage_qty": 140, "order_no": "SO-1"}

    assert canonical_json(first) == canonical_json(second)
    assert evidence_hash(first) == evidence_hash(second)


def test_mission_requires_success_criteria() -> None:
    with pytest.raises(ValidationError):
        MissionCreate(
            source_text="Investigate the risky customer order.",
            title="Order risk",
            objective={"goal": "reduce delivery risk"},
            constraints=[],
            success_criteria=[],
        )
