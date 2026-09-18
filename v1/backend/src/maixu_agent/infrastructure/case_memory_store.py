from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

from maixu_agent.domain.agent import AgentInvestigationResult
from maixu_agent.domain.runtime import CaseMemoryItem, CaseMemoryMatch


_DOMAIN_KEYWORDS = {
    "ORDER": ("订单", "履约", "交付", "缺货", "order", "fulfillment"),
    "INVENTORY": ("库存", "在库", "缺口", "临期", "inventory", "stock"),
    "SUPPLY_CHAIN": ("供应链", "供应商", "采购", "到货", "supplier", "purchase"),
    "LOGISTICS": ("物流", "发货", "运输", "延误", "logistics", "shipment"),
    "SALES": ("销售", "营收", "客户", "sales", "revenue", "customer"),
    "FINANCE": ("财务", "应收", "逾期", "回款", "信用", "finance", "receivable"),
    "QUALITY": ("质量", "投诉", "批次", "复检", "quality", "complaint", "batch"),
    "PRODUCTION": ("生产", "排产", "物料", "bom", "production", "material"),
}
_ENTITY_PATTERN = re.compile(r"\b[A-Z]{2,12}(?:-[A-Z0-9]+){1,6}\b", re.IGNORECASE)
_TEXT_PATTERN = re.compile(r"[a-z0-9]+|[\u4e00-\u9fff]", re.IGNORECASE)
_INTERNAL_ENTITY_PREFIXES = ("CONV-", "MSN-", "CASE-", "EVD-")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _looks_like_raw_dump(text: str) -> bool:
    """判断一段文本是否像原始记录转储，而不是给人读的句子。

    真实现象：结论里出现 '返回数据库记录：{"available_qty": null, ...}'，
    这类内容会污染案例库并被反复引用，必须在写入前识别出来。
    """
    if not text:
        return False
    if "返回数据库记录" in text:
        return True
    # 形如 {"key": value, ...} 的原始 JSON 片段
    if re.search(r'\{\s*"[A-Za-z_]+"\s*:', text):
        return True
    # 大量 null 或下划线字段名成堆出现
    if text.count("null") >= 3:
        return True
    snake_fields = len(re.findall(r"\b[a-z]+_[a-z_]+\b", text))
    return snake_fields >= 5


def _json_list(value: str) -> list[str]:
    parsed = json.loads(value)
    return [str(item) for item in parsed] if isinstance(parsed, list) else []


def _domains(text: str) -> set[str]:
    lowered = text.lower()
    return {
        domain
        for domain, keywords in _DOMAIN_KEYWORDS.items()
        if any(keyword in lowered for keyword in keywords)
    }


def _entities(text: str) -> set[str]:
    return {
        match.upper()
        for match in _ENTITY_PATTERN.findall(text)
        if not match.upper().startswith(_INTERNAL_ENTITY_PREFIXES)
    }


def _ngrams(text: str) -> set[str]:
    units = _TEXT_PATTERN.findall(text.lower())
    joined = "".join(units)
    if len(joined) < 2:
        return {joined} if joined else set()
    return {joined[index : index + 2] for index in range(len(joined) - 1)}


def _jaccard(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)


class CaseMemoryStore:
    """Agent-owned episodic memory, physically separate from enterprise MySQL."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def _connect(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA busy_timeout=10000")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS case_memories (
                case_id TEXT PRIMARY KEY,
                mission_no TEXT NOT NULL UNIQUE,
                question TEXT NOT NULL,
                domains_json TEXT NOT NULL,
                entities_json TEXT NOT NULL,
                summary TEXT NOT NULL,
                findings_json TEXT NOT NULL,
                recommended_solution TEXT NULL,
                evidence_numbers_json TEXT NOT NULL,
                outcome_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
                created_at TEXT NOT NULL,
                last_used_at TEXT NULL,
                use_count INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_case_memories_created "
            "ON case_memories(created_at DESC)"
        )
        connection.commit()
        return connection

    @staticmethod
    def _from_row(row: sqlite3.Row) -> CaseMemoryItem:
        return CaseMemoryItem(
            case_id=row["case_id"],
            mission_no=row["mission_no"],
            question=row["question"],
            domains=_json_list(row["domains_json"]),
            entities=_json_list(row["entities_json"]),
            summary=row["summary"],
            findings=_json_list(row["findings_json"]),
            recommended_solution=row["recommended_solution"],
            evidence_numbers=_json_list(row["evidence_numbers_json"]),
            outcome_status=row["outcome_status"],
            created_at=datetime.fromisoformat(row["created_at"]),
            last_used_at=(
                datetime.fromisoformat(row["last_used_at"])
                if row["last_used_at"]
                else None
            ),
            use_count=int(row["use_count"]),
        )

    def remember(
        self,
        question: str,
        result: AgentInvestigationResult,
        *,
        created_at: datetime | None = None,
    ) -> CaseMemoryItem:
        # 不把"读起来像数据库转储"的内容写进长期记忆。
        #
        # 真实现象：一次回答里嵌了整条原始记录
        # （'... 返回数据库记录：{"available_qty": null, ...}'）。它被存成案例后，
        # 后续提问以 95% 相似度命中，又被塞回模型上下文，坏措辞就此扩散——
        # 案例库会被反复引用，写入前必须拦一道。
        # 这里逐条过滤而不是整单丢弃：干净的发现仍然有复用价值。
        findings = [
            item.statement
            for item in result.answer.findings[:8]
            if not _looks_like_raw_dump(item.statement)
        ]
        summary = (
            ""
            if _looks_like_raw_dump(result.answer.summary)
            else result.answer.summary
        )
        domains = sorted(
            {item.domain for item in result.answer.findings} | _domains(question)
        )
        entities = sorted(
            {
                entity.upper()
                for entity in result.goal_spec.related_entities
                if _ENTITY_PATTERN.fullmatch(entity)
                and not entity.upper().startswith(_INTERNAL_ENTITY_PREFIXES)
            }
            | _entities(question)
        )
        evidence_numbers = sorted(
            {
                evidence_no
                for finding in result.answer.findings
                for evidence_no in finding.evidence_numbers
            }
        )
        recommended_solution: str | None = None
        if result.solution_portfolio is not None:
            recommended = next(
                (
                    item
                    for item in result.solution_portfolio.candidates
                    if item.solution_key
                    == result.solution_portfolio.recommended_solution_key
                ),
                result.solution_portfolio.candidates[0],
            )
            recommended_solution = f"{recommended.title}：{recommended.summary}"[:2000]

        case_id = "CASE-" + hashlib.sha256(
            result.mission_no.encode("utf-8")
        ).hexdigest()[:12].upper()
        memory_created_at = created_at or _now()
        if memory_created_at.tzinfo is None:
            memory_created_at = memory_created_at.astimezone()
        created_at_text = memory_created_at.astimezone(timezone.utc).isoformat()
        payload = {
            "case_id": case_id,
            "mission_no": result.mission_no,
            "question": question[:5000],
            "domains_json": json.dumps(domains, ensure_ascii=False),
            "entities_json": json.dumps(entities, ensure_ascii=False),
            "summary": (
                summary[:4000]
                if summary
                else f"（该次结论含原始记录，已省略正文）覆盖领域：{'、'.join(domains) or '未识别'}。"
            ),
            "findings_json": json.dumps(findings, ensure_ascii=False),
            "recommended_solution": recommended_solution,
            "evidence_numbers_json": json.dumps(evidence_numbers, ensure_ascii=False),
            "created_at": created_at_text,
        }
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO case_memories (
                    case_id, mission_no, question, domains_json, entities_json,
                    summary, findings_json, recommended_solution,
                    evidence_numbers_json, outcome_status, created_at
                ) VALUES (
                    :case_id, :mission_no, :question, :domains_json, :entities_json,
                    :summary, :findings_json, :recommended_solution,
                    :evidence_numbers_json, 'UNVERIFIED', :created_at
                )
                ON CONFLICT(mission_no) DO UPDATE SET
                    question = excluded.question,
                    domains_json = excluded.domains_json,
                    entities_json = excluded.entities_json,
                    summary = excluded.summary,
                    findings_json = excluded.findings_json,
                    recommended_solution = excluded.recommended_solution,
                    evidence_numbers_json = excluded.evidence_numbers_json,
                    created_at = CASE
                        WHEN excluded.created_at < case_memories.created_at
                        THEN excluded.created_at
                        ELSE case_memories.created_at
                    END
                """,
                payload,
            )
            row = connection.execute(
                "SELECT * FROM case_memories WHERE mission_no = ?",
                (result.mission_no,),
            ).fetchone()
        if row is None:
            raise RuntimeError("Case memory was not persisted")
        return self._from_row(row)

    def list_cases(self, limit: int = 20) -> list[CaseMemoryItem]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM case_memories ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [self._from_row(row) for row in rows]

    def search(
        self,
        question: str,
        *,
        limit: int = 3,
        min_similarity: float = 0.22,
    ) -> list[CaseMemoryMatch]:
        query_domains = _domains(question)
        query_entities = _entities(question)
        query_ngrams = _ngrams(question)
        matches: list[CaseMemoryMatch] = []
        for case in self.list_cases(limit=500):
            entity_score = _jaccard(query_entities, set(case.entities))
            domain_score = _jaccard(query_domains, set(case.domains))
            text_score = _jaccard(query_ngrams, _ngrams(case.question))
            sequence_score = SequenceMatcher(
                None, question.lower(), case.question.lower()
            ).ratio()
            similarity = min(
                1.0,
                0.45 * text_score
                + 0.2 * domain_score
                + 0.25 * entity_score
                + 0.1 * sequence_score,
            )
            if similarity < min_similarity:
                continue
            reasons: list[str] = []
            if query_entities & set(case.entities):
                reasons.append("包含相同业务实体")
            if query_domains & set(case.domains):
                reasons.append("属于相同经营领域")
            if text_score >= 0.35:
                reasons.append("问题描述高度相似")
            matches.append(
                CaseMemoryMatch(
                    case=case,
                    similarity=round(similarity, 4),
                    match_reasons=reasons or ["问题模式相似"],
                )
            )

        matches.sort(key=lambda item: item.similarity, reverse=True)
        selected = matches[:limit]
        if selected:
            used_at = _now().isoformat()
            with self._connect() as connection:
                connection.executemany(
                    "UPDATE case_memories SET last_used_at = ?, use_count = use_count + 1 "
                    "WHERE case_id = ?",
                    [(used_at, item.case.case_id) for item in selected],
                )
        return selected
