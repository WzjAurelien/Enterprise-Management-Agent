USE maixu_food;

SELECT 'schema_table_count' AS check_name, COUNT(*) AS result
FROM information_schema.tables
WHERE table_schema = 'maixu_food'
  AND table_type = 'BASE TABLE';

SELECT 'agent_view_count' AS check_name, COUNT(*) AS result
FROM information_schema.views
WHERE table_schema = 'maixu_food'
  AND table_name LIKE 'agent\_%';

SELECT 'order_shortage' AS check_name, order_no, item_code, open_qty, available_qty, shortage_qty
FROM v_order_fulfillment_risk
WHERE shortage_qty > 0
ORDER BY shortage_qty DESC;

SELECT 'credit_exposure' AS check_name, customer_code, credit_limit,
       overdue_receivable, open_order_amount, projected_exposure, amount_over_limit
FROM v_customer_credit_exposure
WHERE overdue_receivable > 0 OR amount_over_limit > 0
ORDER BY amount_over_limit DESC;

SELECT 'expiring_inventory' AS check_name, lot_no, item_code, warehouse_code,
       available_qty, expiry_date, days_to_expiry
FROM v_expiring_inventory
ORDER BY days_to_expiry;

SELECT 'quality_signal' AS check_name, production_batch_no, item_code,
       complaint_count, high_severity_count
FROM v_quality_batch_signals
ORDER BY complaint_count DESC;

SELECT 'agent_workflow' AS check_name, ae.event_no, ae.title,
       COUNT(DISTINCT ar.recommendation_id) AS recommendations,
       COUNT(DISTINCT at.action_task_id) AS action_tasks
FROM anomaly_events ae
LEFT JOIN agent_recommendations ar ON ar.anomaly_event_id = ae.anomaly_event_id
LEFT JOIN action_tasks at ON at.anomaly_event_id = ae.anomaly_event_id
GROUP BY ae.event_no, ae.title
ORDER BY ae.event_no;
