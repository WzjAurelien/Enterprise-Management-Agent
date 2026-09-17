import json
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from maixu_agent.domain.conversations import (
    ConversationListResponse,
    ConversationMessage,
    ConversationSession,
    ConversationSessionSummary,
)


def _decode_json(value: Any) -> Any:
    if value is None:
        return []
    return json.loads(value) if isinstance(value, str) else value


class ConversationRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, title: str) -> ConversationSession:
        now = datetime.now(timezone.utc)
        session_no = f"CONV-{now:%Y%m%d}-{uuid4().hex[:10].upper()}"
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    """
                    INSERT INTO conversation_sessions (session_no, title)
                    VALUES (:session_no, :title)
                    """
                ),
                {"session_no": session_no, "title": title[:255]},
            )
        session = self.get(session_no)
        if session is None:
            raise RuntimeError("Conversation was inserted but could not be read back")
        return session

    def get(self, session_no: str, message_limit: int = 20) -> ConversationSession | None:
        with self.engine.connect() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT conversation_session_id, session_no, title,
                           session_status, turn_count, created_at, updated_at
                    FROM conversation_sessions
                    WHERE session_no = :session_no
                    """
                ),
                {"session_no": session_no},
            ).mappings().one_or_none()
            if row is None:
                return None
            message_rows = connection.execute(
                text(
                    """
                    SELECT cm.conversation_message_id, cm.turn_no,
                           cm.message_role, cm.content, m.mission_no,
                           cm.evidence_refs, cm.created_at
                    FROM conversation_messages cm
                    LEFT JOIN missions m ON m.mission_id = cm.mission_id
                    WHERE cm.conversation_session_id = :session_id
                    ORDER BY cm.conversation_message_id DESC
                    LIMIT :message_limit
                    """
                ),
                {
                    "session_id": row["conversation_session_id"],
                    "message_limit": message_limit,
                },
            ).mappings().all()
        messages = [
            ConversationMessage(
                message_id=item["conversation_message_id"],
                turn_no=item["turn_no"],
                role=item["message_role"],
                content=item["content"],
                mission_no=item["mission_no"],
                evidence_refs=_decode_json(item["evidence_refs"]),
                created_at=item["created_at"],
            )
            for item in reversed(message_rows)
        ]
        return ConversationSession(
            session_id=row["session_no"],
            title=row["title"],
            status=row["session_status"],
            turn_count=row["turn_count"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            messages=messages,
        )

    def list_sessions(
        self, limit: int, cursor: int | None
    ) -> ConversationListResponse:
        with self.engine.connect() as connection:
            rows = connection.execute(
                text(
                    """
                    SELECT conversation_session_id, session_no, title,
                           session_status, turn_count, created_at, updated_at
                    FROM conversation_sessions
                    WHERE (:cursor IS NULL OR conversation_session_id < :cursor)
                    ORDER BY conversation_session_id DESC
                    LIMIT :limit
                    """
                ),
                {"cursor": cursor, "limit": limit},
            ).mappings().all()
        items = [
            ConversationSessionSummary(
                session_id=row["session_no"],
                title=row["title"],
                status=row["session_status"],
                turn_count=row["turn_count"],
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
            for row in rows
        ]
        next_cursor = int(rows[-1]["conversation_session_id"]) if len(rows) == limit else None
        return ConversationListResponse(items=items, next_cursor=next_cursor)

    def start_turn(
        self,
        session_no: str,
        question: str,
        mission_id: int | None = None,
    ) -> int:
        """写入本轮提问的 USER 消息，并立即绑定任务。

        为什么 USER 消息也要带 mission_id：本轮的 ASSISTANT 消息只在调查成功时
        由 finish_turn 写入。如果 USER 消息不绑定任务，一旦调查失败
        （或进程中断导致 finish_turn 从未执行），这条会话与它的任务就永久失去
        关联——前端无法再从会话找到任务，用户会觉得"我的提问消失了"。
        绑定后，任何终态都能从会话反查到任务并展示失败原因。
        """
        with self.engine.begin() as connection:
            row = connection.execute(
                text(
                    """
                    SELECT conversation_session_id, turn_count, session_status
                    FROM conversation_sessions
                    WHERE session_no = :session_no
                    FOR UPDATE
                    """
                ),
                {"session_no": session_no},
            ).mappings().one_or_none()
            if row is None:
                raise ValueError("Conversation session not found")
            if row["session_status"] != "ACTIVE":
                raise ValueError("Conversation session is closed")
            turn_no = int(row["turn_count"]) + 1
            connection.execute(
                text(
                    """
                    INSERT INTO conversation_messages (
                        conversation_session_id, turn_no, message_role, content,
                        mission_id
                    ) VALUES (:session_id, :turn_no, 'USER', :content, :mission_id)
                    """
                ),
                {
                    "session_id": row["conversation_session_id"],
                    "turn_no": turn_no,
                    "content": question,
                    "mission_id": mission_id,
                },
            )
            connection.execute(
                text(
                    """
                    UPDATE conversation_sessions
                    SET turn_count = :turn_no
                    WHERE conversation_session_id = :session_id
                    """
                ),
                {
                    "turn_no": turn_no,
                    "session_id": row["conversation_session_id"],
                },
            )
        return turn_no

    def finish_turn(
        self,
        session_no: str,
        turn_no: int,
        content: str,
        mission_id: int,
        evidence_refs: list[str],
    ) -> None:
        with self.engine.begin() as connection:
            session_id = connection.execute(
                text(
                    "SELECT conversation_session_id FROM conversation_sessions "
                    "WHERE session_no = :session_no"
                ),
                {"session_no": session_no},
            ).scalar_one()
            connection.execute(
                text(
                    """
                    INSERT INTO conversation_messages (
                        conversation_session_id, turn_no, message_role, content,
                        mission_id, evidence_refs
                    ) VALUES (
                        :session_id, :turn_no, 'ASSISTANT', :content,
                        :mission_id, :evidence_refs
                    )
                    """
                ),
                {
                    "session_id": session_id,
                    "turn_no": turn_no,
                    "content": content,
                    "mission_id": mission_id,
                    "evidence_refs": json.dumps(evidence_refs, ensure_ascii=False),
                },
            )
