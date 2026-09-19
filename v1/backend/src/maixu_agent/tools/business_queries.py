from sqlalchemy import Engine

from maixu_agent.domain.business_tools import (
    CustomerOrderMatch,
    CustomerOrderSearchInput,
    CustomerOrderSearchResult,
    CustomerCreditExposure,
    CustomerCreditInput,
    CustomerCreditResult,
    ExpiringInventoryInput,
    ExpiringInventoryLot,
    ExpiringInventoryResult,
    InventoryAvailabilityInput,
    InventoryAvailabilityResult,
    InventoryPosition,
    LogisticsRisk,
    LogisticsRiskInput,
    LogisticsRiskResult,
    MaterialRequirement,
    OperatingAnomaly,
    OperatingScanInput,
    OperatingScanResult,
    ProductionRequirementInput,
    ProductionRequirementResult,
    ProductionCapacityRisk,
    ProductionCapacityRiskInput,
    ProductionCapacityRiskResult,
    PurchaseArrivalRisk,
    PurchaseArrivalRiskInput,
    PurchaseArrivalRiskResult,
    QualityBatchRisk,
    QualityBatchRiskInput,
    QualityBatchRiskResult,
    QualityBatchImpact,
    QualityBatchImpactResult,
    SalesTrendInput,
    SalesTrendPeriod,
    SalesTrendResult,
)
from maixu_agent.tools.recorded_query import RecordedQueryExecutor


TOOL_VERSION = "1.0.0"


class BusinessQueryTools:
    def __init__(self, engine: Engine) -> None:
        self.executor = RecordedQueryExecutor(engine)

    def inventory_availability(
        self,
        mission_id: int,
        tool_input: InventoryAvailabilityInput,
        plan_step_id: int | None = None,
    ) -> InventoryAvailabilityResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_inventory_availability",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT item_code, item_name, item_type, base_unit,
                       safety_stock_qty, on_hand_qty, reserved_qty,
                       available_qty, expiring_30d_qty
                FROM v_inventory_position
                WHERE item_code = :item_code
            """,
            query_params={"item_code": tool_input.item_code},
            evidence_type="INVENTORY_POSITION",
            source_reference=lambda row: f"item:{row['item_code']}",
        )
        return InventoryAvailabilityResult(
            invocation_no=result.invocation_no,
            records=[InventoryPosition.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def expiring_inventory(
        self,
        mission_id: int,
        tool_input: ExpiringInventoryInput,
        plan_step_id: int | None = None,
    ) -> ExpiringInventoryResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_expiring_inventory",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT lot_no, item_code, item_name, warehouse_code,
                       warehouse_name, available_qty, expiry_date,
                       days_to_expiry, unit_cost
                FROM v_expiring_inventory
                WHERE (:item_code IS NULL OR item_code = :item_code)
                  AND days_to_expiry <= :within_days
                ORDER BY days_to_expiry, lot_no
            """,
            query_params={
                "item_code": tool_input.item_code,
                "within_days": tool_input.within_days,
            },
            evidence_type="EXPIRING_INVENTORY",
            source_reference=lambda row: f"lot:{row['lot_no']}",
        )
        return ExpiringInventoryResult(
            invocation_no=result.invocation_no,
            records=[ExpiringInventoryLot.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def production_requirements(
        self,
        mission_id: int,
        tool_input: ProductionRequirementInput,
        plan_step_id: int | None = None,
    ) -> ProductionRequirementResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="calculate_production_requirements",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT product.item_code AS product_item_code,
                       product.item_name AS product_item_name,
                       component.item_code AS component_item_code,
                       component.item_name AS component_item_name,
                       component.base_unit,
                       bom.quantity_per_unit,
                       bom.waste_rate,
                       ROUND(bom.quantity_per_unit * :production_qty, 3)
                           AS required_qty,
                       ROUND(
                           bom.quantity_per_unit * :production_qty
                           * (1 + bom.waste_rate), 3
                       ) AS required_with_waste_qty,
                       inventory.available_qty,
                       GREATEST(
                           ROUND(
                               bom.quantity_per_unit * :production_qty
                               * (1 + bom.waste_rate), 3
                           ) - inventory.available_qty,
                           0
                       ) AS shortage_qty
                FROM bill_of_materials bom
                JOIN items product ON product.item_id = bom.product_item_id
                JOIN items component ON component.item_id = bom.component_item_id
                JOIN v_inventory_position inventory
                  ON inventory.item_id = bom.component_item_id
                CROSS JOIN v_simulation_context context
                WHERE product.item_code = :product_item_code
                  AND bom.effective_from <= context.simulation_date
                  AND (bom.effective_to IS NULL
                       OR bom.effective_to >= context.simulation_date)
                ORDER BY shortage_qty DESC, component.item_code
            """,
            query_params={
                "product_item_code": tool_input.product_item_code,
                "production_qty": tool_input.production_qty,
            },
            evidence_type="PRODUCTION_REQUIREMENT",
            source_reference=lambda row: (
                f"bom:{row['product_item_code']}/{row['component_item_code']}"
            ),
        )
        return ProductionRequirementResult(
            invocation_no=result.invocation_no,
            records=[MaterialRequirement.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def production_capacity_risk(
        self,
        mission_id: int,
        tool_input: ProductionCapacityRiskInput,
        plan_step_id: int | None = None,
    ) -> ProductionCapacityRiskResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_production_capacity_risk",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                WITH target AS (
                    SELECT item_id, item_code, item_name
                    FROM items
                    WHERE item_code = :product_item_code
                ),
                context AS (
                    SELECT simulation_date FROM v_simulation_context
                ),
                capacity AS (
                    SELECT COALESCE(SUM(
                        GREATEST(capacity_qty - unavailable_qty, 0)
                    ), 0) AS gross_capacity_qty
                    FROM production_capacity_daily calendar
                    JOIN target ON target.item_id = calendar.item_id
                    CROSS JOIN context
                    WHERE calendar.capacity_date BETWEEN context.simulation_date
                                                     AND :required_by_date
                ),
                scheduled AS (
                    SELECT
                        COALESCE(SUM(CASE
                            WHEN :order_no IS NOT NULL AND sales.order_no = :order_no
                            THEN GREATEST(prod.planned_qty - prod.completed_qty, 0)
                            ELSE 0 END), 0) AS scheduled_for_order_qty,
                        COALESCE(SUM(CASE
                            WHEN :order_no IS NULL OR sales.order_no IS NULL
                                 OR sales.order_no <> :order_no
                            THEN GREATEST(prod.planned_qty - prod.completed_qty, 0)
                            ELSE 0 END), 0) AS other_scheduled_qty
                    FROM production_orders prod
                    JOIN target ON target.item_id = prod.product_item_id
                    LEFT JOIN sales_orders sales
                      ON sales.sales_order_id = prod.source_sales_order_id
                    CROSS JOIN context
                    WHERE prod.order_status IN ('PLANNED', 'RELEASED', 'IN_PROGRESS')
                      AND prod.planned_end_date BETWEEN context.simulation_date
                                                    AND :required_by_date
                )
                SELECT target.item_code AS product_item_code,
                       target.item_name AS product_item_name,
                       :order_no AS order_no,
                       context.simulation_date AS as_of_date,
                       :required_by_date AS required_by_date,
                       GREATEST(DATEDIFF(:required_by_date, context.simulation_date) + 1, 0)
                           AS days_available,
                       :required_qty AS required_qty,
                       capacity.gross_capacity_qty,
                       scheduled.scheduled_for_order_qty,
                       scheduled.other_scheduled_qty,
                       GREATEST(
                           capacity.gross_capacity_qty
                           - scheduled.scheduled_for_order_qty
                           - scheduled.other_scheduled_qty,
                           0
                       ) AS unallocated_capacity_qty,
                       LEAST(
                           :required_qty,
                           scheduled.scheduled_for_order_qty
                           + GREATEST(
                               capacity.gross_capacity_qty
                               - scheduled.scheduled_for_order_qty
                               - scheduled.other_scheduled_qty,
                               0
                           )
                       ) AS coverable_qty,
                       GREATEST(
                           :required_qty
                           - scheduled.scheduled_for_order_qty
                           - GREATEST(
                               capacity.gross_capacity_qty
                               - scheduled.scheduled_for_order_qty
                               - scheduled.other_scheduled_qty,
                               0
                           ),
                           0
                       ) AS capacity_shortage_qty,
                       CASE
                           WHEN capacity.gross_capacity_qty = 0 THEN 'NO_CAPACITY_CALENDAR'
                           WHEN scheduled.scheduled_for_order_qty
                                + GREATEST(
                                    capacity.gross_capacity_qty
                                    - scheduled.scheduled_for_order_qty
                                    - scheduled.other_scheduled_qty,
                                    0
                                ) >= :required_qty THEN 'CAPACITY_AVAILABLE'
                           ELSE 'CAPACITY_SHORTAGE'
                       END AS capacity_status
                FROM target CROSS JOIN context CROSS JOIN capacity CROSS JOIN scheduled
            """,
            query_params={
                "product_item_code": tool_input.product_item_code,
                "required_qty": tool_input.required_qty,
                "required_by_date": tool_input.required_by_date,
                "order_no": tool_input.order_no,
            },
            evidence_type="PRODUCTION_CAPACITY",
            source_reference=lambda row: (
                f"capacity:{row['product_item_code']}:{row['required_by_date']}"
            ),
        )
        return ProductionCapacityRiskResult(
            invocation_no=result.invocation_no,
            records=[ProductionCapacityRisk.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def purchase_arrival_risk(
        self,
        mission_id: int,
        tool_input: PurchaseArrivalRiskInput,
        plan_step_id: int | None = None,
    ) -> PurchaseArrivalRiskResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_purchase_arrival_risk",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT purchase_order_no, supplier_code, supplier_name,
                       item_code, item_name, open_qty,
                       expected_delivery_date,
                       :required_by_date AS required_by_date,
                       GREATEST(
                           DATEDIFF(expected_delivery_date, :required_by_date), 0
                       ) AS days_after_required,
                       CASE
                           WHEN expected_delivery_date <= :required_by_date
                           THEN 'ON_TIME'
                           ELSE 'LATE'
                       END AS arrival_status
                FROM agent_open_purchase_order_lines
                WHERE item_code = :item_code
                ORDER BY expected_delivery_date, purchase_order_no
            """,
            query_params={
                "item_code": tool_input.item_code,
                "required_by_date": tool_input.required_by_date,
            },
            evidence_type="PURCHASE_ARRIVAL",
            source_reference=lambda row: f"purchase_order:{row['purchase_order_no']}",
        )
        return PurchaseArrivalRiskResult(
            invocation_no=result.invocation_no,
            records=[PurchaseArrivalRisk.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def customer_credit_exposure(
        self,
        mission_id: int,
        tool_input: CustomerCreditInput,
        plan_step_id: int | None = None,
    ) -> CustomerCreditResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_customer_credit_exposure",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT customer_code, customer_name, credit_limit,
                       outstanding_receivable, overdue_receivable,
                       open_order_amount, projected_exposure,
                       amount_over_limit
                FROM v_customer_credit_exposure
                WHERE customer_code = :customer_code
            """,
            query_params={"customer_code": tool_input.customer_code},
            evidence_type="CUSTOMER_CREDIT",
            source_reference=lambda row: f"customer:{row['customer_code']}",
        )
        return CustomerCreditResult(
            invocation_no=result.invocation_no,
            records=[CustomerCreditExposure.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def find_customer_orders(
        self,
        mission_id: int,
        tool_input: CustomerOrderSearchInput,
        plan_step_id: int | None = None,
    ) -> CustomerOrderSearchResult:
        query = tool_input.query.strip()
        if not query:
            raise ValueError("query must contain a customer name, customer code, or order number")
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="find_customer_orders",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT
                    c.customer_code,
                    c.customer_name,
                    c.customer_type,
                    c.city,
                    so.order_no,
                    so.order_status,
                    so.order_date,
                    so.requested_delivery_date,
                    so.total_amount,
                    COALESCE(SUM(
                        GREATEST(soi.ordered_qty - soi.shipped_qty, 0)
                    ), 0) AS open_qty,
                    CASE
                        WHEN c.customer_code = :query OR so.order_no = :query THEN 100
                        WHEN c.customer_name = :query THEN 95
                        WHEN c.customer_name LIKE CONCAT(:query, '%') THEN 85
                        ELSE 70
                    END AS match_score
                FROM customers c
                LEFT JOIN sales_orders so
                  ON so.customer_id = c.customer_id
                 AND so.order_status <> 'CANCELLED'
                LEFT JOIN sales_order_items soi
                  ON soi.sales_order_id = so.sales_order_id
                WHERE c.is_active = TRUE
                  AND (
                    c.customer_code = :query
                    OR c.customer_name LIKE CONCAT('%', :query, '%')
                    OR so.order_no = :query
                    OR so.order_no LIKE CONCAT('%', :query, '%')
                  )
                GROUP BY
                    c.customer_code, c.customer_name, c.customer_type, c.city,
                    so.order_no, so.order_status, so.order_date,
                    so.requested_delivery_date, so.total_amount
                ORDER BY
                    match_score DESC,
                    CASE WHEN so.order_status IN (
                        'PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED'
                    ) THEN 0 ELSE 1 END,
                    so.requested_delivery_date DESC,
                    so.order_no
                LIMIT :limit
            """,
            query_params={"query": query, "limit": tool_input.limit},
            evidence_type="CUSTOMER_ORDER_MATCH",
            source_reference=lambda row: (
                f"sales_order:{row['order_no']}"
                if row.get("order_no")
                else f"customer:{row['customer_code']}"
            ),
        )
        return CustomerOrderSearchResult(
            invocation_no=result.invocation_no,
            records=[CustomerOrderMatch.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def quality_batch_risk(
        self,
        mission_id: int,
        tool_input: QualityBatchRiskInput,
        plan_step_id: int | None = None,
    ) -> QualityBatchRiskResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_quality_batch_risk",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                WITH inventory_impact AS (
                    SELECT production_batch_no,
                           COUNT(*) AS affected_lot_count,
                           SUM(on_hand_qty) AS on_hand_qty,
                           SUM(reserved_qty) AS reserved_qty,
                           SUM(available_qty) AS available_qty,
                           GROUP_CONCAT(DISTINCT quality_status ORDER BY quality_status)
                               AS inventory_quality_statuses
                    FROM agent_inventory_lots
                    WHERE production_batch_no = :production_batch_no
                    GROUP BY production_batch_no
                ),
                customer_impact AS (
                    SELECT production_batch_no,
                           COUNT(DISTINCT customer_code) AS affected_customer_count,
                           COUNT(DISTINCT shipment_no) AS affected_shipment_count
                    FROM agent_quality_complaints
                    WHERE production_batch_no = :production_batch_no
                      AND complaint_status IN ('OPEN', 'INVESTIGATING')
                    GROUP BY production_batch_no
                )
                SELECT quality.production_batch_no, quality.item_code,
                       quality.item_name, quality.complaint_count,
                       quality.high_severity_count, quality.first_complaint_date,
                       quality.latest_complaint_date,
                       COALESCE(customer.affected_customer_count, 0)
                           AS affected_customer_count,
                       COALESCE(customer.affected_shipment_count, 0)
                           AS affected_shipment_count,
                       COALESCE(inventory.affected_lot_count, 0)
                           AS affected_lot_count,
                       COALESCE(inventory.on_hand_qty, 0) AS on_hand_qty,
                       COALESCE(inventory.reserved_qty, 0) AS reserved_qty,
                       COALESCE(inventory.available_qty, 0) AS available_qty,
                       inventory.inventory_quality_statuses
                FROM v_quality_batch_signals quality
                LEFT JOIN inventory_impact inventory
                  ON inventory.production_batch_no = quality.production_batch_no
                LEFT JOIN customer_impact customer
                  ON customer.production_batch_no = quality.production_batch_no
                WHERE quality.production_batch_no = :production_batch_no
            """,
            query_params={"production_batch_no": tool_input.production_batch_no},
            evidence_type="QUALITY_BATCH_RISK",
            source_reference=lambda row: (
                f"production_batch:{row['production_batch_no']}"
            ),
        )
        return QualityBatchRiskResult(
            invocation_no=result.invocation_no,
            records=[QualityBatchRisk.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def quality_batch_impact(
        self,
        mission_id: int,
        tool_input: QualityBatchRiskInput,
        plan_step_id: int | None = None,
    ) -> QualityBatchImpactResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_quality_batch_impact",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                SELECT 'COMPLAINT' AS record_type,
                       complaint.production_batch_no,
                       complaint.item_code, complaint.item_name,
                       complaint.lot_no, NULL AS warehouse_code,
                       NULL AS quality_status,
                       NULL AS on_hand_qty, NULL AS reserved_qty,
                       NULL AS available_qty,
                       complaint.complaint_no, complaint.complaint_date,
                       complaint.complaint_type, complaint.severity,
                       complaint.complaint_status, complaint.customer_code,
                       complaint.customer_name, complaint.shipment_no,
                       complaint.description
                FROM agent_quality_complaints complaint
                WHERE complaint.production_batch_no = :production_batch_no
                  AND complaint.complaint_status IN ('OPEN', 'INVESTIGATING')

                UNION ALL

                SELECT 'INVENTORY_LOT' AS record_type,
                       inventory.production_batch_no,
                       inventory.item_code, inventory.item_name,
                       inventory.lot_no, inventory.warehouse_code,
                       inventory.quality_status, inventory.on_hand_qty,
                       inventory.reserved_qty, inventory.available_qty,
                       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
                FROM agent_inventory_lots inventory
                WHERE inventory.production_batch_no = :production_batch_no
                ORDER BY record_type, complaint_date, lot_no
            """,
            query_params={"production_batch_no": tool_input.production_batch_no},
            evidence_type="QUALITY_BATCH_IMPACT",
            source_reference=lambda row: (
                f"complaint:{row['complaint_no']}"
                if row["record_type"] == "COMPLAINT"
                else f"inventory_lot:{row['lot_no']}"
            ),
        )
        return QualityBatchImpactResult(
            invocation_no=result.invocation_no,
            records=[QualityBatchImpact.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def operating_scan(
        self,
        mission_id: int,
        tool_input: OperatingScanInput,
        plan_step_id: int | None = None,
    ) -> OperatingScanResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="scan_operating_anomalies",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                WITH context AS (
                    SELECT COALESCE(:as_of_date, simulation_date) AS as_of_date
                    FROM v_simulation_context
                ),
                logistics_orders AS (
                    SELECT so.order_no, c.customer_code, c.customer_name,
                           so.requested_delivery_date,
                           SUM(soi.ordered_qty - soi.shipped_qty) AS open_qty
                    FROM sales_orders so
                    JOIN customers c ON c.customer_id = so.customer_id
                    JOIN sales_order_items soi
                      ON soi.sales_order_id = so.sales_order_id
                    WHERE so.order_status IN (
                        'PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED'
                    )
                    GROUP BY so.order_no, c.customer_code, c.customer_name,
                             so.requested_delivery_date
                ),
                sales_periods AS (
                    SELECT
                        SUM(CASE
                            WHEN so.order_date > DATE_SUB(
                                context.as_of_date, INTERVAL :lookback_days DAY
                            )
                             AND so.order_date <= context.as_of_date
                            THEN so.total_amount ELSE 0 END
                        ) AS current_sales,
                        SUM(CASE
                            WHEN so.order_date > DATE_SUB(
                                context.as_of_date,
                                INTERVAL (:lookback_days * 2) DAY
                            )
                             AND so.order_date <= DATE_SUB(
                                context.as_of_date, INTERVAL :lookback_days DAY
                            )
                            THEN so.total_amount ELSE 0 END
                        ) AS previous_sales,
                        SUM(CASE
                            WHEN so.order_date > DATE_SUB(
                                context.as_of_date, INTERVAL :lookback_days DAY
                            )
                             AND so.order_date <= context.as_of_date
                            THEN 1 ELSE 0 END
                        ) AS current_orders,
                        SUM(CASE
                            WHEN so.order_date > DATE_SUB(
                                context.as_of_date,
                                INTERVAL (:lookback_days * 2) DAY
                            )
                             AND so.order_date <= DATE_SUB(
                                context.as_of_date, INTERVAL :lookback_days DAY
                            )
                            THEN 1 ELSE 0 END
                        ) AS previous_orders
                    FROM sales_orders so
                    CROSS JOIN context
                    WHERE so.order_status <> 'CANCELLED'
                )
                SELECT
                    CONCAT('ORDER:', risk.order_no, ':', risk.item_code)
                        AS anomaly_key,
                    'ORDER' AS domain,
                    CASE
                        WHEN risk.shortage_qty / NULLIF(risk.open_qty, 0) >= 0.5
                        THEN 'HIGH' ELSE 'MEDIUM'
                    END AS severity,
                    'SALES_ORDER' AS entity_type,
                    risk.order_no AS entity_id,
                    CONCAT('订单 ', risk.order_no, ' 存在履约缺口') AS title,
                    'shortage_qty' AS metric_name,
                    risk.shortage_qty AS metric_value,
                    0 AS threshold_value,
                    'QTY' AS metric_unit,
                    CONCAT(risk.item_name, ' 未交数量 ', risk.open_qty,
                           '，可用库存 ', risk.available_qty,
                           '，缺口 ', risk.shortage_qty) AS description,
                    'get_order_fulfillment_risk' AS recommended_tool
                FROM v_order_fulfillment_risk risk
                WHERE risk.shortage_qty > 0

                UNION ALL

                SELECT
                    CONCAT('INVENTORY:', inventory.item_code),
                    'INVENTORY',
                    CASE
                        WHEN inventory.available_qty < inventory.safety_stock_qty * 0.5
                        THEN 'HIGH' ELSE 'MEDIUM'
                    END,
                    'ITEM',
                    inventory.item_code,
                    CONCAT(inventory.item_name, ' 低于安全库存'),
                    'safety_stock_gap',
                    inventory.safety_stock_qty - inventory.available_qty,
                    inventory.safety_stock_qty,
                    inventory.base_unit,
                    CONCAT('可用库存 ', inventory.available_qty,
                           '，安全库存 ', inventory.safety_stock_qty),
                    'get_inventory_availability'
                FROM v_inventory_position inventory
                WHERE inventory.safety_stock_qty > 0
                  AND inventory.available_qty < inventory.safety_stock_qty

                UNION ALL

                SELECT
                    CONCAT('EXPIRY:', expiry.lot_no),
                    'INVENTORY',
                    CASE WHEN expiry.days_to_expiry <= 14 THEN 'HIGH' ELSE 'MEDIUM' END,
                    'INVENTORY_LOT',
                    expiry.lot_no,
                    CONCAT(expiry.item_name, ' 库存临近效期'),
                    'days_to_expiry',
                    expiry.days_to_expiry,
                    30,
                    'DAY',
                    CONCAT('批次 ', expiry.lot_no, ' 可用数量 ', expiry.available_qty,
                           '，距离效期 ', expiry.days_to_expiry, ' 天'),
                    'get_expiring_inventory'
                FROM v_expiring_inventory expiry

                UNION ALL

                SELECT
                    CONCAT('SUPPLY:', purchase.purchase_order_no, ':', purchase.item_code),
                    'SUPPLY_CHAIN',
                    'HIGH',
                    'PURCHASE_ORDER',
                    purchase.purchase_order_no,
                    CONCAT('采购订单 ', purchase.purchase_order_no, ' 已逾期未到齐'),
                    'days_overdue',
                    DATEDIFF(context.as_of_date, purchase.expected_delivery_date),
                    0,
                    'DAY',
                    CONCAT(purchase.item_name, ' 未到数量 ', purchase.open_qty,
                           '，计划到货日 ', purchase.expected_delivery_date),
                    'get_purchase_arrival_risk'
                FROM agent_open_purchase_order_lines purchase
                CROSS JOIN context
                WHERE purchase.expected_delivery_date < context.as_of_date
                  AND purchase.open_qty > 0

                UNION ALL

                SELECT
                    CONCAT('LOGISTICS:', logistics.order_no),
                    'LOGISTICS',
                    'HIGH',
                    'SALES_ORDER',
                    logistics.order_no,
                    CONCAT('订单 ', logistics.order_no, ' 超过要求交付日期'),
                    'days_overdue',
                    DATEDIFF(context.as_of_date, logistics.requested_delivery_date),
                    0,
                    'DAY',
                    CONCAT('客户 ', logistics.customer_name, '，未交数量 ',
                           logistics.open_qty, '，要求日期 ',
                           logistics.requested_delivery_date),
                    'get_logistics_delay_risk'
                FROM logistics_orders logistics
                CROSS JOIN context
                WHERE logistics.open_qty > 0
                  AND logistics.requested_delivery_date < context.as_of_date

                UNION ALL

                SELECT
                    CONCAT('FINANCE:', credit.customer_code),
                    'FINANCE',
                    CASE WHEN credit.amount_over_limit > 0 THEN 'HIGH' ELSE 'MEDIUM' END,
                    'CUSTOMER',
                    credit.customer_code,
                    CONCAT(credit.customer_name, ' 存在信用或逾期风险'),
                    CASE WHEN credit.amount_over_limit > 0
                         THEN 'amount_over_limit' ELSE 'overdue_receivable' END,
                    CASE WHEN credit.amount_over_limit > 0
                         THEN credit.amount_over_limit ELSE credit.overdue_receivable END,
                    0,
                    'CNY',
                    CONCAT('逾期应收 ', credit.overdue_receivable,
                           '，预计信用敞口 ', credit.projected_exposure,
                           '，超限 ', credit.amount_over_limit),
                    'get_customer_credit_exposure'
                FROM v_customer_credit_exposure credit
                WHERE credit.amount_over_limit > 0 OR credit.overdue_receivable > 0

                UNION ALL

                SELECT
                    CONCAT('QUALITY:', quality.production_batch_no),
                    'QUALITY',
                    CASE WHEN quality.high_severity_count > 0 THEN 'HIGH' ELSE 'MEDIUM' END,
                    'PRODUCTION_BATCH',
                    quality.production_batch_no,
                    CONCAT('生产批次 ', quality.production_batch_no, ' 出现集中投诉'),
                    'complaint_count',
                    quality.complaint_count,
                    2,
                    'COUNT',
                    CONCAT('投诉 ', quality.complaint_count,
                           ' 条，其中高严重度 ', quality.high_severity_count, ' 条'),
                    'get_quality_batch_risk'
                FROM v_quality_batch_signals quality

                UNION ALL

                SELECT
                    'SALES:PERIOD_DECLINE',
                    'SALES',
                    CASE
                        WHEN (previous_sales - current_sales) / previous_sales >= 0.3
                        THEN 'HIGH' ELSE 'MEDIUM'
                    END,
                    'COMPANY',
                    'MAIXU',
                    CONCAT(:lookback_days, '天销售额较上一周期下降'),
                    'sales_decline_rate',
                    ROUND((previous_sales - current_sales) / previous_sales * 100, 2),
                    10,
                    'PERCENT',
                    CONCAT('本期销售额 ', current_sales, '（', current_orders,
                           ' 单），上期销售额 ', previous_sales, '（', previous_orders,
                           ' 单）；样本量有限，需结合更多历史数据判断'),
                    'get_sales_trend'
                FROM sales_periods
                WHERE previous_sales > 0
                  AND current_sales < previous_sales * 0.9
                ORDER BY severity DESC, domain, anomaly_key
            """,
            query_params={
                "as_of_date": tool_input.as_of_date,
                "lookback_days": tool_input.lookback_days,
            },
            evidence_type="OPERATING_ANOMALY",
            source_reference=lambda row: (
                f"{row['domain'].lower()}:{row['entity_id']}"
            ),
        )
        return OperatingScanResult(
            invocation_no=result.invocation_no,
            records=[OperatingAnomaly.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def sales_trend(
        self,
        mission_id: int,
        tool_input: SalesTrendInput,
        plan_step_id: int | None = None,
    ) -> SalesTrendResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_sales_trend",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                WITH context AS (
                    SELECT COALESCE(:as_of_date, simulation_date) AS as_of_date
                    FROM v_simulation_context
                ), periods AS (
                    SELECT 'CURRENT' AS period_name,
                           DATE_ADD(context.as_of_date,
                                    INTERVAL (1 - :window_days) DAY) AS period_start,
                           context.as_of_date AS period_end
                    FROM context
                    UNION ALL
                    SELECT 'PREVIOUS',
                           DATE_ADD(context.as_of_date,
                                    INTERVAL (1 - :window_days * 2) DAY),
                           DATE_SUB(context.as_of_date,
                                    INTERVAL :window_days DAY)
                    FROM context
                )
                SELECT periods.period_name, periods.period_start, periods.period_end,
                       COUNT(so.sales_order_id) AS order_count,
                       COALESCE(SUM(so.total_amount), 0) AS sales_amount,
                       COALESCE(SUM(CASE WHEN so.order_status = 'SHIPPED'
                                        THEN so.total_amount ELSE 0 END), 0)
                           AS shipped_amount,
                       COALESCE(SUM(CASE WHEN so.order_status IN (
                            'PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED'
                       ) THEN so.total_amount ELSE 0 END), 0) AS open_amount
                FROM periods
                LEFT JOIN sales_orders so
                  ON so.order_date BETWEEN periods.period_start AND periods.period_end
                 AND so.order_status <> 'CANCELLED'
                GROUP BY periods.period_name, periods.period_start, periods.period_end
                ORDER BY periods.period_start DESC
            """,
            query_params={
                "as_of_date": tool_input.as_of_date,
                "window_days": tool_input.window_days,
            },
            evidence_type="SALES_TREND",
            source_reference=lambda row: f"sales_period:{row['period_name'].lower()}",
        )
        return SalesTrendResult(
            invocation_no=result.invocation_no,
            records=[SalesTrendPeriod.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )

    def logistics_delay_risk(
        self,
        mission_id: int,
        tool_input: LogisticsRiskInput,
        plan_step_id: int | None = None,
    ) -> LogisticsRiskResult:
        result = self.executor.run(
            mission_id=mission_id,
            plan_step_id=plan_step_id,
            tool_name="get_logistics_delay_risk",
            tool_version=TOOL_VERSION,
            input_payload=tool_input.model_dump(mode="json"),
            query="""
                WITH context AS (
                    SELECT COALESCE(:as_of_date, simulation_date) AS as_of_date
                    FROM v_simulation_context
                )
                SELECT so.order_no, c.customer_code, c.customer_name,
                       so.requested_delivery_date,
                       SUM(soi.ordered_qty - soi.shipped_qty) AS open_qty,
                       COALESCE(MAX(sh.shipment_status), 'NOT_CREATED')
                           AS latest_shipment_status,
                       DATE(MAX(sh.shipped_at)) AS latest_shipped_at,
                       GREATEST(DATEDIFF(context.as_of_date,
                                        so.requested_delivery_date), 0)
                           AS days_overdue,
                       CASE
                           WHEN SUM(soi.ordered_qty - soi.shipped_qty) = 0
                           THEN 'FULFILLED'
                           WHEN context.as_of_date > so.requested_delivery_date
                           THEN 'OVERDUE'
                           WHEN MAX(sh.shipment_id) IS NULL THEN 'NOT_SHIPPED'
                           ELSE 'IN_PROGRESS'
                       END AS logistics_status
                FROM sales_orders so
                JOIN customers c ON c.customer_id = so.customer_id
                JOIN sales_order_items soi ON soi.sales_order_id = so.sales_order_id
                LEFT JOIN shipments sh ON sh.sales_order_id = so.sales_order_id
                CROSS JOIN context
                WHERE (:order_no IS NULL OR so.order_no = :order_no)
                  AND so.order_status <> 'CANCELLED'
                GROUP BY so.order_no, c.customer_code, c.customer_name,
                         so.requested_delivery_date, context.as_of_date
                ORDER BY days_overdue DESC, so.requested_delivery_date
            """,
            query_params={
                "order_no": tool_input.order_no,
                "as_of_date": tool_input.as_of_date,
            },
            evidence_type="LOGISTICS_RISK",
            source_reference=lambda row: f"sales_order:{row['order_no']}",
        )
        return LogisticsRiskResult(
            invocation_no=result.invocation_no,
            records=[LogisticsRisk.model_validate(row) for row in result.rows],
            evidence=result.evidence,
        )
