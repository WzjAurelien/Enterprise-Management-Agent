#!/usr/bin/env python3
"""Temporary command-line question-and-answer client for the Maixu Agent."""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

import httpx


DEFAULT_BASE_URL = "http://127.0.0.1:8000"


def ask_agent(
    base_url: str,
    question: str,
    session_id: str | None,
) -> dict[str, Any]:
    with httpx.Client(base_url=base_url, timeout=300) as client:
        health = client.get("/health")
        health.raise_for_status()
        response = client.post(
            "/api/v1/assistant/ask",
            json={"question": question, "session_id": session_id},
        )
        response.raise_for_status()
        return response.json()


def print_answer(result: dict[str, Any]) -> None:
    answer = result["answer"]
    validation = result["validation"]

    print(f"\n会话编号：{result['session_id']} | 第 {result['turn_no']} 轮")
    print(f"任务编号：{result['mission_no']}")
    print(
        "运行状态："
        f"{result['run_status']} | {result['provider_name']} / {result['model_name']}"
    )
    print(f"证据覆盖率：{validation['evidence_coverage']:.0%}")
    print(f"\n回答：\n{answer['summary']}")

    if answer["findings"]:
        print("\n有证据的发现：")
        for index, finding in enumerate(answer["findings"], start=1):
            print(
                f"\n{index}. [{finding['severity']}] [{finding['domain']}] "
                f"{finding['statement']}"
            )
            print(f"   证据：{', '.join(finding['evidence_numbers'])}")
            print(f"   建议：{finding['recommended_action']}")

    if answer["data_gaps"]:
        print("\n数据缺口：")
        for item in answer["data_gaps"]:
            print(f"- {item}")

    if answer["next_questions"]:
        print("\n建议继续确认：")
        for item in answer["next_questions"]:
            print(f"- {item}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="向本机麦序食品经营Agent提出一个自然语言问题。"
    )
    parser.add_argument(
        "question",
        nargs="?",
        help="经营问题；省略时进入交互输入。",
    )
    parser.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"后端地址，默认 {DEFAULT_BASE_URL}",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="输出完整JSON结果。",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    session_id: str | None = None
    one_shot = args.question is not None
    pending_question = args.question

    if not one_shot:
        print("连续问答已启动。输入 /new 开始新会话，输入 /exit 退出。")

    while True:
        question = (pending_question or input("\n你：")).strip()
        pending_question = None
        if question == "/exit":
            return 0
        if question == "/new":
            session_id = None
            print("已开始新会话。")
            continue
        if not question:
            continue

        print("正在调查数据库并生成有证据的回答，请稍候...")
        try:
            result = ask_agent(
                args.base_url.rstrip("/"),
                question,
                session_id,
            )
        except httpx.ConnectError:
            print(
                f"无法连接后端 {args.base_url}，请先启动Uvicorn服务。",
                file=sys.stderr,
            )
            return 1
        except httpx.HTTPStatusError as exc:
            print(
                f"Agent请求失败（HTTP {exc.response.status_code}）："
                f"{exc.response.text}",
                file=sys.stderr,
            )
            if one_shot:
                return 1
            continue

        session_id = result["session_id"]
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print_answer(result)
        if one_shot:
            return 0


if __name__ == "__main__":
    raise SystemExit(main())
