from __future__ import annotations

import tomllib
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from maixu_agent.domain.runtime import MemoryItem


class MemoryFileError(ValueError):
    """The reviewed memory file is missing or does not match its contract."""


class _MemoryEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(min_length=1, max_length=120)
    memory_type: Literal["POLICY", "DEFINITION", "PREFERENCE", "CASE"]
    scope_key: str = Field(default="company", min_length=1, max_length=120)
    domain_name: str | None = Field(default=None, max_length=60)
    entity_type: str | None = Field(default=None, max_length=60)
    entity_id: str | None = Field(default=None, max_length=120)
    content: str = Field(min_length=1)
    valid_from: datetime
    valid_until: datetime | None = None


class _MemoryFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    memories: list[_MemoryEntry] = Field(default_factory=list)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class FileMemoryStore:
    def __init__(self, path: Path) -> None:
        self.path = path

    def list_memories(
        self,
        scope_key: str = "company",
        limit: int = 20,
        *,
        now: datetime | None = None,
    ) -> list[MemoryItem]:
        if not self.path.is_file():
            raise MemoryFileError(f"Agent memory file not found: {self.path}")
        try:
            with self.path.open("rb") as file_handle:
                raw = tomllib.load(file_handle)
            memory_file = _MemoryFile.model_validate(raw)
        except (OSError, tomllib.TOMLDecodeError, ValidationError) as exc:
            raise MemoryFileError(f"Invalid Agent memory file {self.path}: {exc}") from exc

        reference_time = _as_utc(now or datetime.now(timezone.utc))
        entries: list[tuple[int, _MemoryEntry]] = []
        seen_keys: set[str] = set()
        for memory_id, entry in enumerate(memory_file.memories, start=1):
            if entry.key in seen_keys:
                raise MemoryFileError(f"Duplicate Agent memory key: {entry.key}")
            seen_keys.add(entry.key)
            if entry.scope_key != scope_key:
                continue
            if _as_utc(entry.valid_from) > reference_time:
                continue
            if entry.valid_until is not None and _as_utc(entry.valid_until) <= reference_time:
                continue
            entries.append((memory_id, entry))

        items = [
            MemoryItem(
                memory_id=memory_id,
                key=entry.key,
                memory_type=entry.memory_type,
                scope_key=entry.scope_key,
                domain_name=entry.domain_name,
                entity_type=entry.entity_type,
                entity_id=entry.entity_id,
                content={"text": entry.content},
                source_reference=f"{self.path.name}#{entry.key}",
                valid_from=entry.valid_from,
                valid_until=entry.valid_until,
                created_at=entry.valid_from,
            )
            for memory_id, entry in entries
        ]
        return items[:limit]
