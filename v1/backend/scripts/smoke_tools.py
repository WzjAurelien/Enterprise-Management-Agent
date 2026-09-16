from datetime import date
from decimal import Decimal
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from maixu_agent.domain.business_tools import (
    CustomerCreditInput,
    ExpiringInventoryInput,
    InventoryAvailabilityInput,
    ProductionRequirementInput,
    PurchaseArrivalRiskInput,
    QualityBatchRiskInput,
)
from maixu_agent.domain.missions import MissionCreate
from maixu_agent.infrastructure.database import get_engine
from maixu_agent.infrastructure.mission_repository import MissionRepository
from maixu_agent.tools.business_queries import BusinessQueryTools


def assert_evidence(records: list, evidence: list) -> None:
    if len(records) != len(evidence):
        raise AssertionError(
            f"Expected one evidence per record, got {len(records)} records "
            f"and {len(evidence)} evidence entries"
        )


def main() -> None:
    mission = MissionRepository(get_engine()).create(
        MissionCreate(
            source_text=(
                "验证订单 SO-20260916-001 涉及的库存、临期、生产、采购、"
                "信用与质量经营数据。"
            ),
            title="跨领域经营工具验收",
            objective={"goal": "验证最小跨领域工具集"},
            constraints=[],
            success_criteria=[
                {
                    "key": "tools_verified",
                    "description": "六个跨领域工具返回可验证证据",
                    "metric": "verified_tool_count",
                    "operator": "EQ",
                    "target": 6,
                }
            ],
            priority="HIGH",
        )
    )
    tools = BusinessQueryTools(get_engine())

    inventory = tools.inventory_availability(
        mission.mission_id,
        InventoryAvailabilityInput(item_code="FG-CROISSANT-60"),
    )
    assert inventory.records[0].available_qty == Decimal("160.000")
    assert_evidence(inventory.records, inventory.evidence)

    expiring = tools.expiring_inventory(
        mission.mission_id,
        ExpiringInventoryInput(item_code="FG-CROISSANT-60", within_days=30),
    )
    assert expiring.records[0].available_qty == Decimal("90.000")
    assert expiring.records[0].days_to_expiry == 12
    assert_evidence(expiring.records, expiring.evidence)

    requirements = tools.production_requirements(
        mission.mission_id,
        ProductionRequirementInput(
            product_item_code="FG-CROISSANT-60",
            production_qty=Decimal("140"),
        ),
    )
    butter = next(
        record
        for record in requirements.records
        if record.component_item_code == "RM-BUTTER"
    )
    assert butter.required_qty == Decimal("112.000")
    assert butter.required_with_waste_qty == Decimal("114.240")
    assert butter.available_qty == Decimal("45.000")
    assert butter.shortage_qty == Decimal("69.240")
    assert_evidence(requirements.records, requirements.evidence)

    purchase = tools.purchase_arrival_risk(
        mission.mission_id,
        PurchaseArrivalRiskInput(
            item_code="RM-BUTTER",
            required_by_date=date(2026, 9, 19),
        ),
    )
    assert purchase.records[0].arrival_status == "LATE"
    assert purchase.records[0].days_after_required == 4
    assert_evidence(purchase.records, purchase.evidence)

    credit = tools.customer_credit_exposure(
        mission.mission_id,
        CustomerCreditInput(customer_code="CUS-001"),
    )
    assert credit.records[0].amount_over_limit == Decimal("54000.000000000")
    assert credit.records[0].overdue_receivable == Decimal("230000.00")
    assert_evidence(credit.records, credit.evidence)

    quality = tools.quality_batch_risk(
        mission.mission_id,
        QualityBatchRiskInput(production_batch_no="B-DAN-20260820-A"),
    )
    assert quality.records[0].complaint_count == 3
    assert quality.records[0].high_severity_count == 1
    assert_evidence(quality.records, quality.evidence)

    print(f"mission_no={mission.mission_no}")
    print(f"inventory_available={inventory.records[0].available_qty}")
    print(
        "expiring_inventory="
        f"{expiring.records[0].available_qty}@{expiring.records[0].days_to_expiry}d"
    )
    print(f"butter_required={butter.required_qty}")
    print(f"butter_required_with_waste={butter.required_with_waste_qty}")
    print(f"butter_shortage={butter.shortage_qty}")
    print(f"purchase_days_late={purchase.records[0].days_after_required}")
    print(f"credit_over_limit={credit.records[0].amount_over_limit}")
    print(f"quality_complaints={quality.records[0].complaint_count}")
    print("verified_tools=6")


if __name__ == "__main__":
    main()
