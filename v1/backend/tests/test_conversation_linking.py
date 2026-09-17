"""会话—任务关联的集成测试。

这些测试需要可用的 MySQL（与后端同一套 .env 配置）。数据库不可用时自动跳过，
不让本机没起数据库的合作者卡住测试。

覆盖的真实缺陷：`ConversationRepository.start_turn` 原本不给本轮 USER 消息写
`mission_id`，只有成功后才由 `finish_turn` 给 ASSISTANT 消息写。一旦调查失败
（或进程中断），这条会话与它的任务就永久失去关联——前端再也找不到任务，用户
会觉得"我的提问消失了"（现象：右侧过程面板空白）。
"""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from maixu_agent.api.main import app
from maixu_agent.infrastructure.database import get_engine


def _database_available() -> bool:
    try:
        with get_engine().connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not _database_available(),
    reason="需要可用的 MySQL（与后端同一套 .env 配置）",
)


@pytest.fixture()
def client() -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def fixture_provider(monkeypatch: pytest.MonkeyPatch, tmp_path):
    """把 Provider 固定为 fixture：测试不依赖外部大模型，也避免消耗真实额度。

    本地 .env 可能已切到 deepseek；那种情况下同一条问题会真的去调用模型，
    既慢又花钱，断言也不再确定。
    """
    from maixu_agent.api import main as api_main
    from maixu_agent.config import get_settings
    from maixu_agent.infrastructure.case_memory_store import CaseMemoryStore

    monkeypatch.setattr(get_settings(), "agent_provider", "fixture", raising=False)
    case_store = CaseMemoryStore(tmp_path / "case_memory.sqlite3")
    monkeypatch.setattr(
        api_main,
        "case_memory_store",
        case_store,
    )
    return case_store


def _make_investigation_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    """让本次调查确定性失败，并复刻后台任务真实的收尾行为（标记任务失败）。"""
    from maixu_agent.api import main as api_main
    from maixu_agent.infrastructure.mission_repository import MissionRepository

    def failing_background(session_id, turn_no, mission, job_id=None):
        try:
            raise RuntimeError("forced investigation failure for test")
        except Exception as exc:  # noqa: BLE001 - 与 investigate_conversation_in_background 一致
            MissionRepository(api_main.get_engine()).mark_failed(mission.mission_id, exc)

    monkeypatch.setattr(
        api_main, "investigate_conversation_in_background", failing_background
    )


def _cleanup(session_id: str, mission_nos: list[str]) -> None:
    """清理测试产生的会话与任务，保持演示库干净。

    删除顺序：先清掉引用任务的业务/审计行，再删任务本身，最后删会话与消息。
    否则 conversation_messages.mission_id 的外键会让任务删不掉。
    """
    engine = get_engine()
    with engine.begin() as connection:
        for mission_no in mission_nos:
            mission_id = connection.execute(
                text("SELECT mission_id FROM missions WHERE mission_no = :mission_no"),
                {"mission_no": mission_no},
            ).scalar_one_or_none()
            if mission_id is None:
                continue
            params = {"mission_id": mission_id}
            # tool_evidence 通过 tool_invocations 间接关联任务
            connection.execute(
                text(
                    "DELETE FROM tool_evidence WHERE tool_invocation_id IN ("
                    "  SELECT tool_invocation_id FROM tool_invocations"
                    "  WHERE mission_id = :mission_id)"
                ),
                params,
            )
            for table in (
                "agent_eval_results",
                "agent_checkpoints",
                "agent_jobs",
            ):
                connection.execute(
                    text(f"DELETE FROM {table} WHERE mission_id = :mission_id"),
                    params,
                )
            for table in (
                "tool_invocations",
                "policy_decisions",
                "mission_artifacts",
                "verification_results",
                "agent_audit_events",
                "mission_action_links",
                "mission_anomaly_links",
                "agent_runs",
            ):
                connection.execute(
                    text(f"DELETE FROM {table} WHERE mission_id = :mission_id"),
                    params,
                )
            # plan_steps 只通过 plan_id 关联
            connection.execute(
                text(
                    "DELETE FROM agent_plan_step_links WHERE plan_id IN ("
                    "  SELECT plan_id FROM mission_plans WHERE mission_id = :mission_id)"
                ),
                params,
            )
            connection.execute(
                text(
                    "DELETE FROM mission_plan_steps WHERE plan_id IN ("
                    "  SELECT plan_id FROM mission_plans WHERE mission_id = :mission_id)"
                ),
                params,
            )
            connection.execute(
                text("DELETE FROM mission_plans WHERE mission_id = :mission_id"),
                params,
            )
            # 会话消息现在也引用任务（这正是本次修复的结果），先解除引用再删任务
            connection.execute(
                text(
                    "DELETE FROM conversation_messages WHERE mission_id = :mission_id"
                ),
                params,
            )
            connection.execute(
                text("DELETE FROM missions WHERE mission_id = :mission_id"),
                params,
            )

        connection.execute(
            text(
                "DELETE FROM conversation_messages WHERE conversation_session_id = ("
                "  SELECT conversation_session_id FROM conversation_sessions"
                "  WHERE session_no = :session_no)"
            ),
            {"session_no": session_id},
        )
        connection.execute(
            text("DELETE FROM conversation_sessions WHERE session_no = :session_no"),
            {"session_no": session_id},
        )


def _wait_for_terminal(client: TestClient, mission_no: str, timeout: float = 40.0) -> str:
    deadline = time.monotonic() + timeout
    status = "UNKNOWN"
    while time.monotonic() < deadline:
        response = client.get(f"/api/v1/missions/{mission_no}")
        assert response.status_code == 200, response.text
        status = response.json()["mission_status"]
        if status not in {"PLANNING", "INVESTIGATING", "EXECUTING", "VERIFYING"}:
            return status
        time.sleep(0.4)
    return status


def test_successful_turn_links_session_message_to_mission(
    client: TestClient, fixture_provider
) -> None:
    response = client.post(
        "/api/v1/assistant/ask-async",
        json={"question": "订单 SO-20260916-001 的履约风险如何？", "session_id": None},
    )
    assert response.status_code == 202, response.text
    accepted = response.json()
    session_id = accepted["session_id"]
    mission_no = accepted["mission_no"]
    try:
        status = _wait_for_terminal(client, mission_no)
        # fixture Provider 推荐的是只读复核方案（DRAFT_ONLY），没有需要批准的动作，
        # 因此终态是 COMPLETED 而不是 ACTION_PENDING。审批信号来自风险门控，
        # 不是"调查成功了"——详见 AgentService._terminal_status。
        assert status == "COMPLETED", status

        session = client.get(f"/api/v1/assistant/sessions/{session_id}").json()
        missions_in_messages = [
            message["mission_no"] for message in session["messages"]
        ]
        # 本轮的两条消息都应指向同一个任务
        assert missions_in_messages == [mission_no, mission_no], missions_in_messages
        remembered_cases = fixture_provider.list_cases()
        assert len(remembered_cases) == 1
        assert remembered_cases[0].mission_no == mission_no
        assert remembered_cases[0].question == "订单 SO-20260916-001 的履约风险如何？"
    finally:
        _cleanup(session_id, [mission_no])


def test_failed_turn_still_links_session_to_mission(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """调查失败时会话仍必须能反查到任务，否则前端只剩一个空面板。"""
    _make_investigation_fail(monkeypatch)
    response = client.post(
        "/api/v1/assistant/ask-async",
        json={"question": "帮我看看最近经营上有没有需要处理的问题。", "session_id": None},
    )
    assert response.status_code == 202, response.text
    accepted = response.json()
    session_id = accepted["session_id"]
    mission_no = accepted["mission_no"]
    try:
        status = _wait_for_terminal(client, mission_no)
        assert status == "FAILED", status

        session = client.get(f"/api/v1/assistant/sessions/{session_id}").json()
        # 失败时不会有 ASSISTANT 消息，但 USER 消息必须已经带上任务号
        assert len(session["messages"]) == 1, session["messages"]
        assert session["messages"][0]["role"] == "USER"
        assert session["messages"][0]["mission_no"] == mission_no
        # latest_run 为空同样不应让前端失去线索
        result = client.get(f"/api/v1/missions/{mission_no}/result").json()
        assert result["mission"]["mission_status"] == "FAILED"
    finally:
        _cleanup(session_id, [mission_no])
