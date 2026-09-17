from datetime import datetime, timezone
from pathlib import Path

import pytest

from maixu_agent.infrastructure.file_memory_store import FileMemoryStore, MemoryFileError


def _write_memory_file(path: Path, memories: str) -> None:
    path.write_text(f"version = 1\n{memories}", encoding="utf-8")


def test_reads_active_memory_and_normalizes_content(tmp_path: Path) -> None:
    path = tmp_path / "memory.toml"
    _write_memory_file(
        path,
        """
[[memories]]
key = "evidence-first"
memory_type = "POLICY"
scope_key = "company"
content = "实时事实必须重新查询。"
valid_from = 2026-09-01T00:00:00Z
""",
    )

    items = FileMemoryStore(path).list_memories(
        now=datetime(2026, 9, 17, tzinfo=timezone.utc)
    )

    assert len(items) == 1
    assert items[0].key == "evidence-first"
    assert items[0].content == {"text": "实时事实必须重新查询。"}
    assert items[0].source_type == "FILE"
    assert items[0].approval_status == "APPROVED"


def test_filters_scope_future_and_expired_memories(tmp_path: Path) -> None:
    path = tmp_path / "memory.toml"
    _write_memory_file(
        path,
        """
[[memories]]
key = "other-scope"
memory_type = "POLICY"
scope_key = "branch-a"
content = "其他范围。"
valid_from = 2026-09-01T00:00:00Z

[[memories]]
key = "expired"
memory_type = "CASE"
scope_key = "company"
content = "已过期。"
valid_from = 2026-09-01T00:00:00Z
valid_until = 2026-09-10T00:00:00Z

[[memories]]
key = "future"
memory_type = "DEFINITION"
scope_key = "company"
content = "尚未生效。"
valid_from = 2026-10-01T00:00:00Z
""",
    )

    items = FileMemoryStore(path).list_memories(
        now=datetime(2026, 9, 17, tzinfo=timezone.utc)
    )

    assert items == []


@pytest.mark.parametrize(
    "body",
    [
        'version = 1\n[[memories]]\nkey = "bad"\nmemory_type = "FACT"\n'
        'content = "x"\nvalid_from = 2026-09-01T00:00:00Z\n',
        'version = 2\n',
        'version = 1\n[[memories]]\nkey = "duplicate"\nmemory_type = "POLICY"\n'
        'content = "a"\nvalid_from = 2026-09-01T00:00:00Z\n'
        '[[memories]]\nkey = "duplicate"\nmemory_type = "POLICY"\n'
        'content = "b"\nvalid_from = 2026-09-01T00:00:00Z\n',
    ],
)
def test_rejects_invalid_memory_files(tmp_path: Path, body: str) -> None:
    path = tmp_path / "memory.toml"
    path.write_text(body, encoding="utf-8")

    with pytest.raises(MemoryFileError):
        FileMemoryStore(path).list_memories(
            now=datetime(2026, 9, 17, tzinfo=timezone.utc)
        )


def test_memory_api_is_read_only() -> None:
    from maixu_agent.api.main import app

    route = next(route for route in app.routes if route.path == "/api/v1/memory")

    assert route.methods == {"GET"}


def test_conversation_context_uses_file_memory_without_treating_it_as_fact(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from maixu_agent.api import main as api_main
    from maixu_agent.domain.conversations import ConversationSession
    from maixu_agent.domain.runtime import MemoryItem

    now = datetime(2026, 9, 17, tzinfo=timezone.utc)

    class StubMemoryStore:
        def list_memories(self, scope_key: str = "company", limit: int = 20):
            return [
                MemoryItem(
                    memory_id=1,
                    key="evidence-first",
                    memory_type="POLICY",
                    scope_key=scope_key,
                    content={"text": "长期记忆不能替代实时数据库证据。"},
                    source_reference="agent_memory.toml#evidence-first",
                    valid_from=now,
                    created_at=now,
                )
            ][:limit]

    class StubCaseMemoryStore:
        def search(self, question: str, *, limit: int, min_similarity: float):
            return []

    monkeypatch.setattr(api_main, "memory_store", StubMemoryStore())
    monkeypatch.setattr(api_main, "case_memory_store", StubCaseMemoryStore())
    session = ConversationSession(
        session_id="CONV-TEST",
        title="测试",
        status="ACTIVE",
        turn_count=0,
        created_at=now,
        updated_at=now,
    )

    context = api_main.conversation_context(session, "最近库存如何？")

    assert "长期记忆不能替代实时数据库证据。" in context
    assert "必须重新调用受控数据库工具验证" in context
    assert "{'text':" not in context
