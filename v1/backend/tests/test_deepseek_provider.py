import json
from datetime import datetime

import httpx
import pytest
from pydantic import SecretStr

from maixu_agent.agent.providers import DeepSeekProvider
from maixu_agent.config import Settings
from maixu_agent.domain.missions import MissionRead


def make_settings() -> Settings:
    return Settings(
        mysql_app_password=SecretStr("database-test-password"),
        agent_provider="deepseek",
        llm_base_url="https://api.deepseek.com",
        llm_api_key=SecretStr("test-key"),
        llm_model="deepseek-flash",
    )


def make_mission() -> MissionRead:
    return MissionRead(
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


def goal_spec_response() -> dict:
    return {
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
    }


def test_deepseek_provider_uses_json_mode_and_validates_output() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        assert request.url == "https://api.deepseek.com/chat/completions"
        assert request.headers["authorization"] == "Bearer test-key"
        assert payload["model"] == "deepseek-flash"
        assert payload["response_format"] == {"type": "json_object"}
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )

    result = provider.understand(make_mission())

    assert result.related_entities == ["SO-20260916-001"]
    assert result.objective == "识别订单履约风险"
    usage = provider.usage_snapshot()
    assert usage.model_call_count == 1
    assert usage.input_tokens == 120
    assert usage.output_tokens == 30
    assert usage.model_latency_ms >= 0


def test_transport_error_is_retried_and_not_counted_twice() -> None:
    """SSL EOF 这类传输层断连必须重试，且重试不算新的模型调用。

    真实现象：单次调用要跑 20～30 秒，期间偶发
    "[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol"，
    一次断连会让整次调查失败并丢掉全部证据。
    """
    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            raise httpx.ConnectError(
                "[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol",
                request=request,
            )
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        max_retries=2,
        retry_backoff_seconds=0,
    )

    result = provider.understand(make_mission())

    assert result.objective == "识别订单履约风险"
    assert attempts["count"] == 2
    # 重试是同一个逻辑调用
    assert provider.usage_snapshot().model_call_count == 1


def test_default_retry_budget_survives_repeated_ssl_eof() -> None:
    """真实现象：一次任务的三次尝试全部 SSL 断连（19.5 秒内耗尽）后整单失败。

    默认重试预算必须足够宽，且重试仍然只算一次模型调用。
    """
    attempts = {"count": 0}
    failures = 3  # 前三次都断连，第四次成功

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] <= failures:
            raise httpx.ConnectError(
                "[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol",
                request=request,
            )
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        retry_backoff_seconds=0,
    )

    result = provider.understand(make_mission())

    assert result.objective == "识别订单履约风险"
    assert attempts["count"] == 4
    assert provider.usage_snapshot().model_call_count == 1


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_server_errors_and_rate_limits_are_retried(status: int) -> None:
    """5xx 与 429 属于瞬时故障，重试有意义。"""
    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return httpx.Response(status, request=request, json={"error": "transient"})
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        retry_backoff_seconds=0,
    )

    result = provider.understand(make_mission())

    assert result.objective == "识别订单履约风险"
    assert attempts["count"] == 2


def test_http_status_errors_are_not_retried() -> None:
    """鉴权/请求体类错误不重试，避免把配置问题拖成长任务。"""
    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        return httpx.Response(401, request=request, json={"error": "invalid key"})

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        max_retries=2,
        retry_backoff_seconds=0,
    )

    with pytest.raises(httpx.HTTPStatusError):
        provider.understand(make_mission())

    assert attempts["count"] == 1


def test_parser_tolerates_raw_control_characters_in_strings() -> None:
    """模型在字符串值里输出裸换行时必须能解析，而不是让整次调查失败。

    真实现象：DeepSeek 返回的 JSON 中 description 含未转义的换行符，严格解析抛
    "Invalid JSON: control character (\\u0000-\\u001F) found while parsing a string"。
    """
    payload = '{"summary": "第一行\n第二行", "count": 1}'

    # 严格解析确实会拒绝这种输入（证明测试覆盖的是真实缺陷）
    with pytest.raises(json.JSONDecodeError):
        json.loads(payload)

    parsed = DeepSeekProvider._loads_tolerant(payload)
    assert parsed == {"summary": "第一行\n第二行", "count": 1}


def test_parser_tolerates_escaped_newlines_and_code_fences() -> None:
    """常规转义换行与 ``` 包裹仍然照常解析。"""
    import re

    fenced = '```json\n{"summary": "a\\nb", "count": 2}\n```'
    stripped = re.sub(r"^```(?:json)?\s*|\s*```$", "", fenced.strip())
    assert DeepSeekProvider._loads_tolerant(stripped) == {"summary": "a\nb", "count": 2}


def test_truncated_response_retries_with_a_larger_budget() -> None:
    """finish_reason="length" 时必须抬预算重试，而不是报 JSON 解析失败。

    真实现象（DeepSeek 的 reasoning_tokens 计入 max_tokens）：
      max_tokens=5000  -> reasoning 5000 / content 长度 0   -> JSONDecodeError
      max_tokens=16000 -> reasoning 2773 / content 16401    -> 正常
    """
    seen_max_tokens: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        seen_max_tokens.append(payload["max_tokens"])
        if len(seen_max_tokens) == 1:
            return httpx.Response(
                200,
                request=request,
                json={
                    "choices": [
                        {
                            "finish_reason": "length",
                            "message": {"content": ""},
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 5000},
                },
            )
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        retry_backoff_seconds=0,
    )

    result = provider.understand(make_mission())

    assert result.objective == "识别订单履约风险"
    # 第二次请求使用了更大的 max_tokens
    assert len(seen_max_tokens) == 2
    assert seen_max_tokens[1] > seen_max_tokens[0]
    # 两次请求都是独立的模型调用，用量如实累加
    usage = provider.usage_snapshot()
    assert usage.model_call_count == 2
    assert usage.output_tokens == 5000 + 30


def test_truncated_response_reports_actionable_error_when_budget_is_exhausted() -> None:
    """抬到上限仍被截断时，报错必须点明原因与调整方向。"""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            request=request,
            json={
                "choices": [{"finish_reason": "length", "message": {"content": ""}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 10},
            },
        )

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        retry_backoff_seconds=0,
    )

    with pytest.raises(ValueError, match="truncated by max_tokens"):
        provider.understand(make_mission())


def test_empty_content_without_length_flag_is_also_treated_as_failure() -> None:
    """有些网关返回空 content 但 finish_reason 不是 length，同样必须抬预算重试。"""

    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(
                200,
                request=request,
                json={
                    "choices": [{"finish_reason": "stop", "message": {"content": ""}}],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 0},
                },
            )
        return httpx.Response(200, request=request, json=goal_spec_response())

    provider = DeepSeekProvider(
        make_settings(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        retry_backoff_seconds=0,
    )

    result = provider.understand(make_mission())

    assert result.objective == "识别订单履约风险"
    assert calls["n"] == 2
