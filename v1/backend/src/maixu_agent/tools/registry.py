from typing import Any, Protocol

from maixu_agent.domain.business_tools import (
    CustomerOrderSearchInput,
    CustomerCreditInput,
    ExpiringInventoryInput,
    InventoryAvailabilityInput,
    LogisticsRiskInput,
    OperatingScanInput,
    ProductionRequirementInput,
    ProductionCapacityRiskInput,
    PurchaseArrivalRiskInput,
    QualityBatchRiskInput,
    SalesTrendInput,
)
from maixu_agent.domain.tools import OrderRiskInput
from maixu_agent.tools.business_queries import BusinessQueryTools
from maixu_agent.tools.catalog import TOOL_NAMES as CATALOG_TOOL_NAMES
from maixu_agent.tools.order_risk import OrderFulfillmentRiskTool


class ToolRegistry(Protocol):
    def supports(self, tool_name: str) -> bool: ...

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]: ...


class ProductionToolRegistry:
    TOOL_NAMES = CATALOG_TOOL_NAMES

    def __init__(
        self,
        order_risk_tool: OrderFulfillmentRiskTool,
        business_tools: BusinessQueryTools,
    ) -> None:
        self.order_risk_tool = order_risk_tool
        self.business_tools = business_tools

    def supports(self, tool_name: str) -> bool:
        return tool_name in self.TOOL_NAMES

    def execute(
        self,
        tool_name: str,
        mission_id: int,
        plan_step_id: int | None,
        tool_input: dict[str, Any],
    ) -> dict[str, Any]:
        if tool_name == "find_customer_orders":
            result = self.business_tools.find_customer_orders(
                mission_id,
                CustomerOrderSearchInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_order_fulfillment_risk":
            result = self.order_risk_tool.run(
                mission_id=mission_id,
                plan_step_id=plan_step_id,
                tool_input=OrderRiskInput.model_validate(tool_input),
            )
        elif tool_name == "get_inventory_availability":
            result = self.business_tools.inventory_availability(
                mission_id,
                InventoryAvailabilityInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_expiring_inventory":
            result = self.business_tools.expiring_inventory(
                mission_id,
                ExpiringInventoryInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "calculate_production_requirements":
            result = self.business_tools.production_requirements(
                mission_id,
                ProductionRequirementInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_production_capacity_risk":
            result = self.business_tools.production_capacity_risk(
                mission_id,
                ProductionCapacityRiskInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_purchase_arrival_risk":
            result = self.business_tools.purchase_arrival_risk(
                mission_id,
                PurchaseArrivalRiskInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_customer_credit_exposure":
            result = self.business_tools.customer_credit_exposure(
                mission_id,
                CustomerCreditInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_quality_batch_risk":
            result = self.business_tools.quality_batch_risk(
                mission_id,
                QualityBatchRiskInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_quality_batch_impact":
            result = self.business_tools.quality_batch_impact(
                mission_id,
                QualityBatchRiskInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "scan_operating_anomalies":
            result = self.business_tools.operating_scan(
                mission_id,
                OperatingScanInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_sales_trend":
            result = self.business_tools.sales_trend(
                mission_id,
                SalesTrendInput.model_validate(tool_input),
                plan_step_id,
            )
        elif tool_name == "get_logistics_delay_risk":
            result = self.business_tools.logistics_delay_risk(
                mission_id,
                LogisticsRiskInput.model_validate(tool_input),
                plan_step_id,
            )
        else:
            raise ValueError(f"Tool is not registered: {tool_name}")
        return result.model_dump(mode="json")
