USE maixu_food;

CREATE OR REPLACE VIEW v_simulation_context AS
SELECT
    CAST(MAX(CASE WHEN setting_key = 'simulation_date' THEN setting_value END) AS DATE) AS simulation_date
FROM system_settings;

CREATE OR REPLACE VIEW agent_customers AS
SELECT
    c.customer_id,
    c.customer_code,
    c.customer_name,
    c.customer_type,
    c.city,
    c.credit_limit,
    c.payment_terms_days,
    c.risk_level,
    e.employee_code AS account_manager_code,
    e.employee_name AS account_manager_name,
    c.is_active
FROM customers c
LEFT JOIN employees e ON e.employee_id = c.account_manager_id;

CREATE OR REPLACE VIEW agent_sales_order_lines AS
SELECT
    so.sales_order_id,
    so.order_no,
    so.customer_id,
    c.customer_code,
    c.customer_name,
    so.order_date,
    so.requested_delivery_date,
    so.order_status,
    so.shipping_warehouse_id,
    w.warehouse_code AS shipping_warehouse_code,
    soi.sales_order_item_id,
    soi.line_no,
    soi.item_id,
    i.item_code,
    i.item_name,
    soi.ordered_qty,
    soi.shipped_qty,
    soi.ordered_qty - soi.shipped_qty AS open_qty,
    soi.unit_price,
    soi.line_amount
FROM sales_orders so
JOIN customers c ON c.customer_id = so.customer_id
JOIN warehouses w ON w.warehouse_id = so.shipping_warehouse_id
JOIN sales_order_items soi ON soi.sales_order_id = so.sales_order_id
JOIN items i ON i.item_id = soi.item_id;

CREATE OR REPLACE VIEW agent_inventory_lots AS
SELECT
    il.inventory_lot_id,
    il.lot_no,
    il.item_id,
    i.item_code,
    i.item_name,
    i.item_type,
    il.warehouse_id,
    w.warehouse_code,
    w.warehouse_name,
    il.production_batch_id,
    pb.batch_no AS production_batch_no,
    il.manufacture_date,
    il.expiry_date,
    il.on_hand_qty,
    il.reserved_qty,
    il.on_hand_qty - il.reserved_qty AS available_qty,
    il.unit_cost,
    il.quality_status
FROM inventory_lots il
JOIN items i ON i.item_id = il.item_id
JOIN warehouses w ON w.warehouse_id = il.warehouse_id
LEFT JOIN production_batches pb ON pb.production_batch_id = il.production_batch_id;

CREATE OR REPLACE VIEW agent_open_purchase_order_lines AS
SELECT
    po.purchase_order_id,
    po.purchase_order_no,
    po.supplier_id,
    s.supplier_code,
    s.supplier_name,
    po.warehouse_id,
    w.warehouse_code,
    po.order_date,
    po.expected_delivery_date,
    po.order_status,
    poi.purchase_order_item_id,
    poi.item_id,
    i.item_code,
    i.item_name,
    poi.ordered_qty,
    poi.received_qty,
    poi.ordered_qty - poi.received_qty AS open_qty,
    poi.unit_price,
    poi.line_amount
FROM purchase_orders po
JOIN suppliers s ON s.supplier_id = po.supplier_id
JOIN warehouses w ON w.warehouse_id = po.warehouse_id
JOIN purchase_order_items poi ON poi.purchase_order_id = po.purchase_order_id
JOIN items i ON i.item_id = poi.item_id
WHERE po.order_status IN ('APPROVED', 'PARTIALLY_RECEIVED');

CREATE OR REPLACE VIEW agent_receivables AS
SELECT
    inv.invoice_id,
    inv.invoice_no,
    inv.customer_id,
    c.customer_code,
    c.customer_name,
    inv.sales_order_id,
    so.order_no,
    inv.invoice_date,
    inv.due_date,
    inv.total_amount,
    COALESCE(SUM(pa.allocated_amount), 0) AS paid_amount,
    inv.total_amount - COALESCE(SUM(pa.allocated_amount), 0) AS outstanding_amount,
    GREATEST(
        DATEDIFF(ctx.simulation_date, inv.due_date),
        0
    ) AS overdue_days,
    inv.invoice_status
FROM invoices inv
JOIN customers c ON c.customer_id = inv.customer_id
LEFT JOIN sales_orders so ON so.sales_order_id = inv.sales_order_id
LEFT JOIN payment_allocations pa ON pa.invoice_id = inv.invoice_id
CROSS JOIN v_simulation_context ctx
WHERE inv.invoice_status <> 'VOID'
GROUP BY
    inv.invoice_id, inv.invoice_no, inv.customer_id, c.customer_code,
    c.customer_name, inv.sales_order_id, so.order_no, inv.invoice_date,
    inv.due_date, inv.total_amount, inv.invoice_status, ctx.simulation_date;

CREATE OR REPLACE VIEW agent_quality_complaints AS
SELECT
    cc.complaint_id,
    cc.complaint_no,
    cc.customer_id,
    c.customer_code,
    c.customer_name,
    cc.shipment_id,
    sh.shipment_no,
    cc.inventory_lot_id,
    il.lot_no,
    pb.batch_no AS production_batch_no,
    i.item_code,
    i.item_name,
    cc.complaint_date,
    cc.complaint_type,
    cc.severity,
    cc.complaint_status,
    cc.description
FROM customer_complaints cc
JOIN customers c ON c.customer_id = cc.customer_id
LEFT JOIN shipments sh ON sh.shipment_id = cc.shipment_id
LEFT JOIN inventory_lots il ON il.inventory_lot_id = cc.inventory_lot_id
LEFT JOIN production_batches pb ON pb.production_batch_id = il.production_batch_id
LEFT JOIN items i ON i.item_id = il.item_id;

CREATE OR REPLACE VIEW v_inventory_position AS
SELECT
    i.item_id,
    i.item_code,
    i.item_name,
    i.item_type,
    i.base_unit,
    i.safety_stock_qty,
    COALESCE(SUM(CASE WHEN il.quality_status = 'AVAILABLE' THEN il.on_hand_qty ELSE 0 END), 0) AS on_hand_qty,
    COALESCE(SUM(CASE WHEN il.quality_status = 'AVAILABLE' THEN il.reserved_qty ELSE 0 END), 0) AS reserved_qty,
    COALESCE(SUM(CASE WHEN il.quality_status = 'AVAILABLE' THEN il.on_hand_qty - il.reserved_qty ELSE 0 END), 0) AS available_qty,
    COALESCE(SUM(
        CASE
            WHEN il.quality_status = 'AVAILABLE'
             AND il.expiry_date IS NOT NULL
             AND il.expiry_date BETWEEN
                 ctx.simulation_date
                 AND DATE_ADD(ctx.simulation_date, INTERVAL 30 DAY)
            THEN il.on_hand_qty - il.reserved_qty
            ELSE 0
        END
    ), 0) AS expiring_30d_qty
FROM items i
LEFT JOIN inventory_lots il ON il.item_id = i.item_id
CROSS JOIN v_simulation_context ctx
GROUP BY
    i.item_id, i.item_code, i.item_name, i.item_type,
    i.base_unit, i.safety_stock_qty, ctx.simulation_date;

CREATE OR REPLACE VIEW v_order_fulfillment_risk AS
SELECT
    sol.sales_order_id,
    sol.order_no,
    sol.customer_id,
    sol.customer_code,
    sol.customer_name,
    sol.requested_delivery_date,
    sol.order_status,
    sol.sales_order_item_id,
    sol.item_id,
    sol.item_code,
    sol.item_name,
    sol.open_qty,
    ip.available_qty,
    GREATEST(sol.open_qty - ip.available_qty, 0) AS shortage_qty,
    CASE
        WHEN ip.available_qty >= sol.open_qty THEN 'ENOUGH'
        WHEN ip.available_qty > 0 THEN 'PARTIAL'
        ELSE 'NONE'
    END AS fulfillment_status
FROM agent_sales_order_lines sol
JOIN v_inventory_position ip ON ip.item_id = sol.item_id
WHERE sol.order_status IN ('PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED')
  AND sol.open_qty > 0;

CREATE OR REPLACE VIEW v_customer_receivable_summary AS
SELECT
    customer_id,
    SUM(outstanding_amount) AS outstanding_amount,
    SUM(CASE WHEN overdue_days > 0 THEN outstanding_amount ELSE 0 END) AS overdue_amount
FROM agent_receivables
WHERE outstanding_amount > 0
GROUP BY customer_id;

CREATE OR REPLACE VIEW v_customer_open_order_summary AS
SELECT
    customer_id,
    SUM(line_amount * open_qty / NULLIF(ordered_qty, 0)) AS open_order_amount
FROM agent_sales_order_lines
WHERE order_status IN ('PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED')
  AND open_qty > 0
GROUP BY customer_id;

CREATE OR REPLACE VIEW v_customer_credit_exposure AS
SELECT
    c.customer_id,
    c.customer_code,
    c.customer_name,
    c.credit_limit,
    COALESCE(ar.outstanding_amount, 0) AS outstanding_receivable,
    COALESCE(ar.overdue_amount, 0) AS overdue_receivable,
    COALESCE(oo.open_order_amount, 0) AS open_order_amount,
    COALESCE(ar.outstanding_amount, 0) + COALESCE(oo.open_order_amount, 0) AS projected_exposure,
    GREATEST(
        COALESCE(ar.outstanding_amount, 0) + COALESCE(oo.open_order_amount, 0) - c.credit_limit,
        0
    ) AS amount_over_limit
FROM customers c
LEFT JOIN v_customer_receivable_summary ar ON ar.customer_id = c.customer_id
LEFT JOIN v_customer_open_order_summary oo ON oo.customer_id = c.customer_id;

CREATE OR REPLACE VIEW v_expiring_inventory AS
SELECT
    ail.*,
    DATEDIFF(ail.expiry_date, ctx.simulation_date) AS days_to_expiry
FROM agent_inventory_lots ail
CROSS JOIN v_simulation_context ctx
WHERE ail.quality_status = 'AVAILABLE'
  AND ail.available_qty > 0
  AND ail.expiry_date IS NOT NULL
  AND ail.expiry_date BETWEEN
      ctx.simulation_date
      AND DATE_ADD(ctx.simulation_date, INTERVAL 30 DAY);

CREATE OR REPLACE VIEW v_quality_batch_signals AS
SELECT
    aqc.production_batch_no,
    aqc.item_code,
    aqc.item_name,
    COUNT(*) AS complaint_count,
    SUM(CASE WHEN aqc.severity IN ('HIGH', 'CRITICAL') THEN 1 ELSE 0 END) AS high_severity_count,
    MIN(aqc.complaint_date) AS first_complaint_date,
    MAX(aqc.complaint_date) AS latest_complaint_date
FROM agent_quality_complaints aqc
WHERE aqc.production_batch_no IS NOT NULL
  AND aqc.complaint_status IN ('OPEN', 'INVESTIGATING')
GROUP BY aqc.production_batch_no, aqc.item_code, aqc.item_name
HAVING COUNT(*) >= 2;
