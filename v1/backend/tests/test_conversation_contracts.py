import pytest
from pydantic import ValidationError

from maixu_agent.domain.conversations import AssistantAskRequest


def test_assistant_ask_accepts_short_contextual_followup() -> None:
    request = AssistantAskRequest(
        session_id="CONV-TEST",
        question="那这个呢？",
    )

    assert request.session_id == "CONV-TEST"
    assert request.question == "那这个呢？"


def test_assistant_ask_rejects_unknown_fields() -> None:
    with pytest.raises(ValidationError):
        AssistantAskRequest(
            question="调查当前订单风险",
            arbitrary_sql="SELECT * FROM sales_orders",
        )
