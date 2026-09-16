import json
from datetime import datetime

import httpx
from pydantic import SecretStr

from maixu_agent.agent.providers import DeepSeekProvider
from maixu_agent.config import Settings
from maixu_agent.domain.missions import MissionRead


def test_deepseek_provider_uses_json_mode_and_validates_output() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        assert request.url == "https://api.deepseek.com/chat/completions"
        assert request.headers["authorization"] == "Bearer test-key"
        assert payload["model"] == "deepseek-flash"
        assert payload["response_format"] == {"type": "json_object"}
        return httpx.Response(
            200,
            request=request,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "objective": "识别订单履约风险",
                                    "constraints": [],
                                    "success_criteria": [
                                        {
                                            "key": "risk_evidenced",
                                            "description": "风险有数据库证据",
                                            "metric": "evidence_coverage",
                                            "operator": "EQ",
                                            "target": 1,
                                        }
                                    ],
                                    "related_entities": ["SO-20260916-001"],
                                    "ambiguities": [],
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 120, "completion_tokens": 30},
            },
        )

    settings = Settings(
        mysql_app_password=SecretStr("database-test-password"),
        agent_provider="deepseek",
        llm_base_url="https://api.deepseek.com",
        llm_api_key=SecretStr("test-key"),
        llm_model="deepseek-flash",
    )
    provider = DeepSeekProvider(
        settings,
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )
    mission = MissionRead(
        mission_id=1,
        mission_no="MSN-TEST",
        source_type="USER",
        source_text="调查订单 SO-20260916-001 的履约风险。",
        title="订单调查",
        objective={"goal": "识别订单风险"},
        constraints=[],
        success_criteria=[
            {
                "key": "risk_evidenced",
                "description": "风险有数据库证据",
                "metric": "evidence_coverage",
                "operator": "EQ",
                "target": 1,
            }
        ],
        priority="HIGH",
        mission_status="PLANNING",
        current_plan_version=0,
        created_at=datetime(2026, 9, 16, 12, 0),
        updated_at=datetime(2026, 9, 16, 12, 0),
    )

    result = provider.understand(mission)

    assert result.related_entities == ["SO-20260916-001"]
    assert result.objective == "识别订单履约风险"
    usage = provider.usage_snapshot()
    assert usage.model_call_count == 1
    assert usage.input_tokens == 120
    assert usage.output_tokens == 30
    assert usage.model_latency_ms >= 0
