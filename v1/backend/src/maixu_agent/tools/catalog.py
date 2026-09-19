TOOL_CONTRACTS = {
    "find_customer_orders": {
        "input": {"query": "string", "limit": "integer 1..20"},
        "purpose": (
            "按客户名称、客户编码或订单号查找客户及相关订单，返回后续调查所需的规范编码。"
        ),
    },
    "get_order_fulfillment_risk": {
        "input": {"order_no": "string"},
        "purpose": "查询订单行未交数量、可用库存、缺口、客户和要求交期。",
    },
    "get_inventory_availability": {
        "input": {"item_code": "string"},
        "purpose": "查询商品或原料的在库、预留、安全库存、可用和临期数量。",
    },
    "get_expiring_inventory": {
        "input": {"item_code": "string|null", "within_days": "integer 1..30"},
        "purpose": "查询指定天数内临期的可用库存批次。",
    },
    "calculate_production_requirements": {
        "input": {"product_item_code": "string", "production_qty": "number>0"},
        "purpose": "按BOM计算补产所需原料、损耗后需求和物料缺口。",
    },
    "get_production_capacity_risk": {
        "input": {
            "product_item_code": "string",
            "required_qty": "number > 0",
            "required_by_date": "date YYYY-MM-DD",
            "order_no": "optional string",
        },
        "purpose": "核对指定产品在截止日期前的产能、已排任务和剩余可覆盖数量。",
    },
    "get_purchase_arrival_risk": {
        "input": {"item_code": "string", "required_by_date": "YYYY-MM-DD"},
        "purpose": "比较未完成采购的预计到货日和业务要求日期。",
    },
    "get_customer_credit_exposure": {
        "input": {"customer_code": "string"},
        "purpose": "查询客户信用额度、应收、逾期、未结订单和超限金额。",
    },
    "get_quality_batch_risk": {
        "input": {"production_batch_no": "string"},
        "purpose": (
            "查询生产批次投诉严重度、受影响客户与发货、在库批次数量和质量状态。"
        ),
    },
    "get_quality_batch_impact": {
        "input": {"production_batch_no": "string"},
        "purpose": (
            "追溯质量批次的投诉客户、发货单、库存批次、仓库、数量和质量状态明细。"
        ),
    },
    "scan_operating_anomalies": {
        "input": {
            "as_of_date": "YYYY-MM-DD|null",
            "lookback_days": "integer 1..90",
        },
        "purpose": "主动扫描订单、库存、供应链、物流、销售、财务和质量异常。",
    },
    "get_sales_trend": {
        "input": {
            "as_of_date": "YYYY-MM-DD|null",
            "window_days": "integer 7..90",
        },
        "purpose": "比较本期和上期销售额、订单数、已发货和未发货金额。",
    },
    "get_logistics_delay_risk": {
        "input": {"order_no": "string|null", "as_of_date": "YYYY-MM-DD|null"},
        "purpose": "查询订单发运状态、未交数量和是否超过要求交付日期。",
    },
}

TOOL_NAMES = frozenset(TOOL_CONTRACTS)
