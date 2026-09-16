from decimal import Decimal
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from fastapi.testclient import TestClient

from maixu_agent.api.main import app


MISSION_PAYLOAD = {
    "source_type": "USER",
    "source_text": (
        "星港咖啡的销售订单 SO-20260916-001 可能有风险，请在不突破信用政策的前提下"
        "调查订单履约风险并形成可验证的处理依据。"
    ),
    "title": "星港咖啡订单风险调查",
    "objective": {"goal": "识别订单履约缺口并取得数据库证据"},
    "constraints": [
        {
            "key": "credit_policy",
            "description": "不得绕过客户信用政策",
            "constraint_type": "POLICY",
            "value": "ENFORCE",
        }
    ],
    "success_criteria": [
        {
            "key": "shortage_evidenced",
            "description": "订单缺货量具有数据库证据",
            "metric": "shortage_qty",
            "operator": "GTE",
            "target": 0,
        }
    ],
    "priority": "HIGH",
}


def main() -> None:
    with TestClient(app) as client:
        health = client.get("/health")
        health.raise_for_status()

        mission_response = client.post("/api/v1/missions", json=MISSION_PAYLOAD)
        mission_response.raise_for_status()
        mission = mission_response.json()

        tool_response = client.post(
            f"/api/v1/missions/{mission['mission_no']}"
            "/tools/order-fulfillment-risk",
            json={"order_no": "SO-20260916-001"},
        )
        tool_response.raise_for_status()
        result = tool_response.json()

        agent_response = client.post(
            f"/api/v1/missions/{mission['mission_no']}/run-investigation"
        )
        agent_response.raise_for_status()
        agent_result = agent_response.json()

    croissant = next(
        line
        for line in result["lines"]
        if line["item_code"] == "FG-CROISSANT-60"
    )
    shortage = Decimal(str(croissant["shortage_qty"]))
    if shortage != Decimal("140"):
        raise AssertionError(f"Expected shortage 140, got {shortage}")
    if len(result["evidence"]) != len(result["lines"]):
        raise AssertionError("Each result line must have one evidence record")
    if agent_result["run_status"] != "EVIDENCE_READY":
        raise AssertionError(
            f"Expected EVIDENCE_READY, got {agent_result['run_status']}"
        )
    if agent_result["agent_mode"] != "FIXTURE":
        raise AssertionError("Local smoke test must be explicitly marked FIXTURE")
    if agent_result["validation"]["evidence_coverage"] != 1.0:
        raise AssertionError("Agent evidence coverage must be 100%")

    print(f"health={health.json()['status']}")
    print(f"mission_no={mission['mission_no']}")
    print(f"invocation_no={result['invocation_no']}")
    print(f"order_no={result['order_no']}")
    print(f"croissant_shortage={shortage}")
    print(f"evidence_count={len(result['evidence'])}")
    print(f"agent_mode={agent_result['agent_mode']}")
    print(f"agent_status={agent_result['run_status']}")
    print(f"plan_version={agent_result['plan_version']}")
    print(
        "evidence_coverage="
        f"{agent_result['validation']['evidence_coverage']:.2f}"
    )


if __name__ == "__main__":
    main()
