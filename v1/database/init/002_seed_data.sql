-- 会话字符集：MySQL 官方镜像的 entrypoint 在导入初始化文件时不一定使用 utf8mb4 连接，
-- 如不在此显式声明，文件中的中文会被按 latin-1 解码后存库，形成不可逆的双重编码。
SET NAMES utf8mb4;

USE maixu_food;

INSERT INTO system_settings (setting_key, setting_value, description) VALUES
    ('simulation_date', '2026-09-16', '演示数据的业务日期，确保异常结果可重复'),
    ('company_name', '麦序食品有限公司', '虚构演示企业名称'),
    ('default_currency', 'CNY', '默认结算币种');

INSERT INTO departments
    (department_id, department_code, department_name)
VALUES
    (1, 'MGMT', '经营管理部'),
    (2, 'SALES', '销售部'),
    (3, 'SUPPLY', '供应链部'),
    (4, 'PROD', '生产部'),
    (5, 'QUALITY', '质量部'),
    (6, 'FINANCE', '财务部');

INSERT INTO employees
    (employee_id, employee_code, employee_name, department_id, job_title, email, is_approver)
VALUES
    (1, 'E001', '周明远', 1, '总经理', 'mingyuan.zhou@example.invalid', TRUE),
    (2, 'E101', '陈妍', 2, '销售经理', 'yan.chen@example.invalid', TRUE),
    (3, 'E102', '林浩', 2, '大客户经理', 'hao.lin@example.invalid', FALSE),
    (4, 'E201', '王珂', 3, '供应链经理', 'ke.wang@example.invalid', TRUE),
    (5, 'E202', '赵宁', 3, '采购专员', 'ning.zhao@example.invalid', FALSE),
    (6, 'E203', '孙蕾', 3, '仓库主管', 'lei.sun@example.invalid', FALSE),
    (7, 'E301', '许峰', 4, '生产经理', 'feng.xu@example.invalid', TRUE),
    (8, 'E401', '沈洁', 5, '质量经理', 'jie.shen@example.invalid', TRUE),
    (9, 'E501', '顾岚', 6, '财务经理', 'lan.gu@example.invalid', TRUE),
    (10, 'E502', '吴桐', 6, '应收会计', 'tong.wu@example.invalid', FALSE);

INSERT INTO warehouses
    (warehouse_id, warehouse_code, warehouse_name, city, warehouse_type, temperature_zone)
VALUES
    (1, 'WH-SZ', '苏州中央仓', '苏州', 'CENTRAL', 'MIXED'),
    (2, 'WH-HZ', '杭州区域仓', '杭州', 'REGIONAL', 'MIXED');

INSERT INTO customers
    (customer_id, customer_code, customer_name, customer_type, city,
     credit_limit, payment_terms_days, risk_level, account_manager_id)
VALUES
    (1, 'CUS-001', '星港咖啡连锁', 'CHAIN', '上海', 300000.00, 30, 'WATCH', 3),
    (2, 'CUS-002', '沪上便利商业', 'CHAIN', '上海', 500000.00, 45, 'NORMAL', 3),
    (3, 'CUS-003', '江南烘焙经销', 'DISTRIBUTOR', '苏州', 400000.00, 60, 'NORMAL', 2),
    (4, 'CUS-004', '湖畔酒店集团', 'HOTEL', '杭州', 180000.00, 30, 'NORMAL', 3),
    (5, 'CUS-005', '橙麦烘焙门店', 'INDEPENDENT', '无锡', 50000.00, 15, 'LOW', 3),
    (6, 'CUS-006', '悦享餐饮管理', 'CHAIN', '南京', 220000.00, 30, 'NORMAL', 2),
    (7, 'CUS-007', '浙北食品经销', 'DISTRIBUTOR', '嘉兴', 350000.00, 45, 'NORMAL', 2),
    (8, 'CUS-008', '青禾精品烘焙', 'INDEPENDENT', '杭州', 60000.00, 15, 'LOW', 3);

INSERT INTO suppliers
    (supplier_id, supplier_code, supplier_name, supplier_type, city,
     default_lead_time_days, payment_terms_days, quality_rating)
VALUES
    (1, 'SUP-001', '苏粮面粉有限公司', 'INGREDIENT', '苏州', 3, 30, 4.80),
    (2, 'SUP-002', '安佳乳品供应链', 'INGREDIENT', '上海', 7, 30, 4.70),
    (3, 'SUP-003', '江南酵母科技', 'INGREDIENT', '无锡', 5, 30, 4.60),
    (4, 'SUP-004', '莓谷食品配料', 'INGREDIENT', '杭州', 6, 30, 4.50),
    (5, 'SUP-005', '恒丰食品包装', 'PACKAGING', '昆山', 4, 45, 4.40),
    (6, 'SUP-006', '华东冷链物流', 'LOGISTICS', '上海', 1, 30, 4.30);

INSERT INTO items
    (item_id, item_code, item_name, item_type, category, base_unit,
     shelf_life_days, storage_temperature, standard_cost, list_price, safety_stock_qty)
VALUES
    (1, 'RM-FLOUR-HG', '高筋面粉', 'RAW_MATERIAL', '面粉', 'KG', 180, 'AMBIENT', 4.2000, NULL, 500.000),
    (2, 'RM-BUTTER', '无盐黄油', 'RAW_MATERIAL', '乳制品', 'KG', 365, 'FROZEN', 58.0000, NULL, 100.000),
    (3, 'RM-YEAST', '耐高糖酵母', 'RAW_MATERIAL', '辅料', 'KG', 180, 'CHILLED', 32.0000, NULL, 30.000),
    (4, 'RM-SUGAR', '细砂糖', 'RAW_MATERIAL', '糖类', 'KG', 365, 'AMBIENT', 6.1000, NULL, 120.000),
    (5, 'RM-CREAM', '稀奶油', 'RAW_MATERIAL', '乳制品', 'KG', 120, 'CHILLED', 41.0000, NULL, 80.000),
    (6, 'RM-BERRY', '莓果馅料', 'RAW_MATERIAL', '馅料', 'KG', 180, 'CHILLED', 36.0000, NULL, 60.000),
    (7, 'PKG-CARTON', '冷冻产品外箱', 'PACKAGING', '包装', 'EA', NULL, 'AMBIENT', 2.6000, NULL, 500.000),
    (8, 'PKG-FILM', '食品级包装膜', 'PACKAGING', '包装', 'M', NULL, 'AMBIENT', 0.3500, NULL, 1000.000),
    (101, 'FG-CROISSANT-60', '原味可颂冷冻面团60枚', 'FINISHED_GOOD', '冷冻面团', 'CASE', 180, 'FROZEN', 218.0000, 338.00, 180.000),
    (102, 'FG-DANISH-BERRY', '莓果丹麦冷冻面团48枚', 'FINISHED_GOOD', '冷冻面团', 'CASE', 150, 'FROZEN', 186.0000, 298.00, 120.000),
    (103, 'FG-CAKE-BASE-6', '六寸原味蛋糕胚12枚', 'FINISHED_GOOD', '蛋糕半成品', 'CASE', 90, 'FROZEN', 152.0000, 248.00, 80.000),
    (104, 'FG-MILK-BREAD', '鲜奶吐司20袋', 'FINISHED_GOOD', '短保成品', 'CASE', 12, 'AMBIENT', 92.0000, 158.00, 100.000),
    (105, 'FG-TART-SHELL', '蛋挞皮120枚', 'FINISHED_GOOD', '冷冻半成品', 'CASE', 180, 'FROZEN', 128.0000, 208.00, 100.000);

INSERT INTO bill_of_materials
    (product_item_id, component_item_id, quantity_per_unit, waste_rate, effective_from)
VALUES
    (101, 1, 8.0000, 0.0200, '2026-01-01'),
    (101, 2, 0.8000, 0.0200, '2026-01-01'),
    (101, 3, 0.1200, 0.0100, '2026-01-01'),
    (101, 4, 0.6000, 0.0100, '2026-01-01'),
    (101, 7, 1.0000, 0.0000, '2026-01-01'),
    (102, 1, 6.5000, 0.0200, '2026-01-01'),
    (102, 2, 0.6000, 0.0200, '2026-01-01'),
    (102, 6, 1.2000, 0.0300, '2026-01-01'),
    (102, 7, 1.0000, 0.0000, '2026-01-01'),
    (103, 1, 4.0000, 0.0200, '2026-01-01'),
    (103, 4, 1.2000, 0.0100, '2026-01-01'),
    (103, 5, 1.5000, 0.0200, '2026-01-01'),
    (103, 7, 1.0000, 0.0000, '2026-01-01'),
    (104, 1, 5.0000, 0.0200, '2026-01-01'),
    (104, 2, 0.2500, 0.0200, '2026-01-01'),
    (104, 3, 0.0800, 0.0100, '2026-01-01'),
    (104, 5, 0.7000, 0.0200, '2026-01-01'),
    (104, 7, 1.0000, 0.0000, '2026-01-01'),
    (105, 1, 5.5000, 0.0200, '2026-01-01'),
    (105, 2, 1.0000, 0.0200, '2026-01-01'),
    (105, 7, 1.0000, 0.0000, '2026-01-01');

INSERT INTO supplier_items
    (supplier_id, item_id, supplier_item_code, unit_price, minimum_order_qty, lead_time_days, is_preferred)
VALUES
    (1, 1, 'SL-FLOUR-25KG', 4.1000, 500.000, 3, TRUE),
    (2, 2, 'AJ-BUTTER-20KG', 60.0000, 100.000, 7, TRUE),
    (2, 5, 'AJ-CREAM-10KG', 42.5000, 50.000, 5, TRUE),
    (3, 3, 'JN-YEAST-5KG', 31.5000, 25.000, 5, TRUE),
    (4, 6, 'MG-BERRY-10KG', 37.0000, 50.000, 6, TRUE),
    (5, 7, 'HF-CARTON-A', 2.5000, 500.000, 4, TRUE),
    (5, 8, 'HF-FILM-500M', 0.3400, 1000.000, 4, TRUE);

INSERT INTO customer_item_prices
    (customer_id, item_id, unit_price, effective_from)
VALUES
    (1, 101, 320.00, '2026-01-01'),
    (1, 102, 280.00, '2026-01-01'),
    (2, 104, 145.00, '2026-01-01'),
    (3, 101, 305.00, '2026-01-01'),
    (3, 102, 270.00, '2026-01-01'),
    (4, 102, 290.00, '2026-01-01'),
    (4, 103, 235.00, '2026-01-01'),
    (5, 105, 202.00, '2026-01-01');

INSERT INTO sales_orders
    (sales_order_id, order_no, customer_id, order_date, requested_delivery_date,
     order_status, total_amount, shipping_warehouse_id, created_by, approved_by, approved_at, notes)
VALUES
    (1, 'SO-20260720-001', 1, '2026-07-20', '2026-07-23', 'SHIPPED', 250000.00, 1, 3, 2, '2026-07-20 10:00:00', '历史大额订单，用于形成应收账款'),
    (2, 'SO-20260916-001', 1, '2026-09-16', '2026-09-19', 'PENDING_APPROVAL', 124000.00, 1, 3, NULL, NULL, '客户临时增单，触发库存和信用联合风险'),
    (3, 'SO-20260914-002', 2, '2026-09-14', '2026-09-18', 'CONFIRMED', 17400.00, 1, 3, 2, '2026-09-14 15:30:00', NULL),
    (4, 'SO-20260828-003', 3, '2026-08-28', '2026-09-02', 'SHIPPED', 27000.00, 2, 2, 2, '2026-08-28 11:00:00', NULL),
    (5, 'SO-20260901-004', 4, '2026-09-01', '2026-09-05', 'SHIPPED', 14500.00, 2, 3, 2, '2026-09-01 09:30:00', NULL),
    (6, 'SO-20260915-005', 5, '2026-09-15', '2026-09-20', 'CONFIRMED', 10100.00, 1, 3, 2, '2026-09-15 16:20:00', NULL);

INSERT INTO sales_order_items
    (sales_order_item_id, sales_order_id, line_no, item_id, ordered_qty, shipped_qty, unit_price, line_amount)
VALUES
    (1, 1, 1, 101, 500.000, 500.000, 320.00, 160000.00),
    (2, 1, 2, 102, 300.000, 300.000, 300.00, 90000.00),
    (3, 2, 1, 101, 300.000, 0.000, 320.00, 96000.00),
    (4, 2, 2, 102, 100.000, 0.000, 280.00, 28000.00),
    (5, 3, 1, 104, 120.000, 0.000, 145.00, 17400.00),
    (6, 4, 1, 102, 100.000, 100.000, 270.00, 27000.00),
    (7, 5, 1, 102, 50.000, 50.000, 290.00, 14500.00),
    (8, 6, 1, 105, 50.000, 0.000, 202.00, 10100.00);

INSERT INTO purchase_orders
    (purchase_order_id, purchase_order_no, supplier_id, warehouse_id, order_date,
     expected_delivery_date, order_status, total_amount, created_by, approved_by, approved_at)
VALUES
    (1, 'PO-20260915-001', 2, 1, '2026-09-15', '2026-09-23', 'APPROVED', 12000.00, 5, 4, '2026-09-15 14:00:00'),
    (2, 'PO-20260914-002', 1, 1, '2026-09-14', '2026-09-17', 'APPROVED', 8200.00, 5, 4, '2026-09-14 10:30:00'),
    (3, 'PO-20260912-003', 5, 1, '2026-09-12', '2026-09-16', 'PARTIALLY_RECEIVED', 5000.00, 5, 4, '2026-09-12 11:20:00');

INSERT INTO purchase_order_items
    (purchase_order_item_id, purchase_order_id, line_no, item_id, ordered_qty, received_qty, unit_price, line_amount)
VALUES
    (1, 1, 1, 2, 200.000, 0.000, 60.0000, 12000.00),
    (2, 2, 1, 1, 2000.000, 0.000, 4.1000, 8200.00),
    (3, 3, 1, 7, 2000.000, 1000.000, 2.5000, 5000.00);

INSERT INTO production_orders
    (production_order_id, production_order_no, product_item_id, planned_qty, completed_qty,
     planned_start_date, planned_end_date, order_status, source_sales_order_id, created_by)
VALUES
    (1, 'MO-20260330-001', 101, 700.000, 700.000, '2026-03-30', '2026-03-30', 'COMPLETED', NULL, 7),
    (2, 'MO-20260910-002', 101, 300.000, 300.000, '2026-09-10', '2026-09-10', 'COMPLETED', NULL, 7),
    (3, 'MO-20260820-003', 102, 600.000, 600.000, '2026-08-20', '2026-08-20', 'COMPLETED', NULL, 7),
    (4, 'MO-20260917-004', 101, 150.000, 0.000, '2026-09-17', '2026-09-18', 'PLANNED', 2, 7),
    (5, 'MO-20260915-005', 104, 200.000, 200.000, '2026-09-15', '2026-09-15', 'COMPLETED', NULL, 7);

INSERT INTO production_batches
    (production_batch_id, batch_no, production_order_id, product_item_id,
     production_date, expiry_date, produced_qty, accepted_qty, rejected_qty, quality_status)
VALUES
    (1, 'B-CRO-20260330-A', 1, 101, '2026-03-30', '2026-09-28', 700.000, 695.000, 5.000, 'PASSED'),
    (2, 'B-CRO-20260910-A', 2, 101, '2026-09-10', '2027-03-09', 300.000, 298.000, 2.000, 'PASSED'),
    (3, 'B-DAN-20260820-A', 3, 102, '2026-08-20', '2027-01-17', 600.000, 594.000, 6.000, 'PASSED'),
    (4, 'B-MLK-20260915-A', 5, 104, '2026-09-15', '2026-09-27', 200.000, 198.000, 2.000, 'PASSED');

INSERT INTO inventory_lots
    (inventory_lot_id, lot_no, item_id, warehouse_id, production_batch_id, supplier_id,
     manufacture_date, expiry_date, on_hand_qty, reserved_qty, unit_cost, quality_status, received_at)
VALUES
    (1001, 'LOT-CRO-HZ-20260330', 101, 2, 1, NULL, '2026-03-30', '2026-09-28', 90.000, 0.000, 218.0000, 'AVAILABLE', '2026-04-01 10:00:00'),
    (1002, 'LOT-CRO-SZ-20260910', 101, 1, 2, NULL, '2026-09-10', '2027-03-09', 100.000, 30.000, 218.0000, 'AVAILABLE', '2026-09-10 18:00:00'),
    (1003, 'LOT-DAN-HZ-20260820', 102, 2, 3, NULL, '2026-08-20', '2027-01-17', 120.000, 0.000, 186.0000, 'AVAILABLE', '2026-08-21 09:00:00'),
    (1004, 'LOT-DAN-SZ-20260820', 102, 1, 3, NULL, '2026-08-20', '2027-01-17', 90.000, 40.000, 186.0000, 'AVAILABLE', '2026-08-20 18:00:00'),
    (1005, 'LOT-MLK-SZ-20260915', 104, 1, 4, NULL, '2026-09-15', '2026-09-27', 198.000, 120.000, 92.0000, 'AVAILABLE', '2026-09-15 17:00:00'),
    (1006, 'LOT-TART-SZ-20260801', 105, 1, NULL, NULL, '2026-08-01', '2027-01-28', 160.000, 50.000, 128.0000, 'AVAILABLE', '2026-08-02 09:00:00'),
    (2001, 'LOT-FLOUR-SZ-20260912', 1, 1, NULL, 1, '2026-09-10', '2027-03-09', 1800.000, 0.000, 4.1000, 'AVAILABLE', '2026-09-12 11:00:00'),
    (2002, 'LOT-BUTTER-SZ-20260815', 2, 1, NULL, 2, '2026-08-10', '2027-08-10', 45.000, 0.000, 58.0000, 'AVAILABLE', '2026-08-15 14:00:00'),
    (2003, 'LOT-YEAST-SZ-20260901', 3, 1, NULL, 3, '2026-08-25', '2027-02-21', 42.000, 0.000, 31.5000, 'AVAILABLE', '2026-09-01 10:00:00'),
    (2004, 'LOT-SUGAR-SZ-20260820', 4, 1, NULL, 1, '2026-08-15', '2027-08-15', 260.000, 0.000, 6.0000, 'AVAILABLE', '2026-08-20 09:30:00'),
    (2005, 'LOT-CREAM-SZ-20260910', 5, 1, NULL, 2, '2026-09-05', '2027-01-03', 95.000, 0.000, 41.5000, 'AVAILABLE', '2026-09-10 08:30:00'),
    (2006, 'LOT-BERRY-SZ-20260902', 6, 1, NULL, 4, '2026-08-28', '2027-02-24', 110.000, 0.000, 36.5000, 'AVAILABLE', '2026-09-02 10:20:00'),
    (2007, 'LOT-CARTON-SZ-20260912', 7, 1, NULL, 5, '2026-09-01', NULL, 1450.000, 0.000, 2.5000, 'AVAILABLE', '2026-09-12 15:00:00');

INSERT INTO inventory_transactions
    (transaction_no, transaction_type, inventory_lot_id, quantity_change,
     reference_type, reference_id, occurred_at, created_by, notes)
VALUES
    ('ITX-20260910-001', 'PRODUCTION_IN', 1002, 298.000, 'PRODUCTION_BATCH', 2, '2026-09-10 18:00:00', 7, NULL),
    ('ITX-20260914-002', 'RESERVE', 1002, -30.000, 'SALES_ORDER', 2, '2026-09-16 09:20:00', 6, '为大额订单预留部分库存'),
    ('ITX-20260915-003', 'PRODUCTION_IN', 1005, 198.000, 'PRODUCTION_BATCH', 4, '2026-09-15 17:00:00', 7, NULL),
    ('ITX-20260915-004', 'RESERVE', 1005, -120.000, 'SALES_ORDER', 3, '2026-09-15 18:00:00', 6, NULL),
    ('ITX-20260912-005', 'RECEIPT', 2001, 1800.000, 'PURCHASE_ORDER', NULL, '2026-09-12 11:00:00', 6, NULL),
    ('ITX-20260815-006', 'RECEIPT', 2002, 300.000, 'PURCHASE_ORDER', NULL, '2026-08-15 14:00:00', 6, NULL),
    ('ITX-20260916-007', 'ADJUSTMENT', 2002, -255.000, 'PRODUCTION_CONSUMPTION', NULL, '2026-09-16 07:00:00', 6, '汇总记录历史生产消耗');

INSERT INTO quality_inspections
    (quality_inspection_id, inspection_no, inspection_type, subject_type,
     subject_reference, inspected_at, inspector_id, result, defect_rate, notes)
VALUES
    (1, 'QI-20260330-001', 'FINISHED_GOOD', 'PRODUCTION_BATCH', 'B-CRO-20260330-A', '2026-03-30 17:30:00', 8, 'PASSED', 0.0071, NULL),
    (2, 'QI-20260910-002', 'FINISHED_GOOD', 'PRODUCTION_BATCH', 'B-CRO-20260910-A', '2026-09-10 17:20:00', 8, 'PASSED', 0.0067, NULL),
    (3, 'QI-20260820-003', 'FINISHED_GOOD', 'PRODUCTION_BATCH', 'B-DAN-20260820-A', '2026-08-20 17:40:00', 8, 'PASSED', 0.0100, '出厂检验合格，后续收到口感投诉'),
    (4, 'QI-20260915-004', 'FINISHED_GOOD', 'PRODUCTION_BATCH', 'B-MLK-20260915-A', '2026-09-15 16:40:00', 8, 'PASSED', 0.0100, NULL);

INSERT INTO shipments
    (shipment_id, shipment_no, sales_order_id, warehouse_id, shipped_at,
     shipment_status, carrier_name, tracking_no)
VALUES
    (1, 'SHP-20260723-001', 1, 1, '2026-07-23 08:00:00', 'DELIVERED', '华东冷链物流', 'HDLL20260723001'),
    (2, 'SHP-20260902-002', 4, 2, '2026-09-02 09:00:00', 'DELIVERED', '华东冷链物流', 'HDLL20260902002'),
    (3, 'SHP-20260905-003', 5, 2, '2026-09-05 08:30:00', 'DELIVERED', '华东冷链物流', 'HDLL20260905003');

INSERT INTO shipment_items
    (shipment_item_id, shipment_id, sales_order_item_id, inventory_lot_id, shipped_qty)
VALUES
    (1, 1, 1, 1001, 500.000),
    (2, 1, 2, 1003, 300.000),
    (3, 2, 6, 1003, 100.000),
    (4, 3, 7, 1003, 50.000);

INSERT INTO invoices
    (invoice_id, invoice_no, customer_id, sales_order_id, invoice_date,
     due_date, total_amount, invoice_status)
VALUES
    (1, 'INV-20260724-001', 1, 1, '2026-07-24', '2026-08-23', 250000.00, 'PARTIALLY_PAID'),
    (2, 'INV-20260903-002', 3, 4, '2026-09-03', '2026-11-02', 27000.00, 'ISSUED'),
    (3, 'INV-20260906-003', 4, 5, '2026-09-06', '2026-10-06', 14500.00, 'ISSUED');

INSERT INTO payments
    (payment_id, payment_no, customer_id, payment_date, amount, payment_method, reference_no)
VALUES
    (1, 'PAY-20260820-001', 1, '2026-08-20', 20000.00, 'BANK_TRANSFER', 'BANK20260820001');

INSERT INTO payment_allocations
    (payment_id, invoice_id, allocated_amount, allocated_at)
VALUES
    (1, 1, 20000.00, '2026-08-20 15:00:00');

INSERT INTO customer_complaints
    (complaint_id, complaint_no, customer_id, shipment_id, inventory_lot_id,
     complaint_date, complaint_type, severity, complaint_status, description)
VALUES
    (1, 'CMP-20260910-001', 3, 2, 1003, '2026-09-10', '口感异常', 'MEDIUM', 'INVESTIGATING', '部分产品烘烤后分层不稳定'),
    (2, 'CMP-20260912-002', 4, 3, 1003, '2026-09-12', '口感异常', 'HIGH', 'INVESTIGATING', '客户反馈同批次产品起酥效果明显下降'),
    (3, 'CMP-20260915-003', 1, 1, 1003, '2026-09-15', '外观异常', 'MEDIUM', 'OPEN', '抽检发现少量产品形态不一致');

INSERT INTO anomaly_events
    (anomaly_event_id, event_no, anomaly_type, severity, entity_type, entity_id,
     title, summary, detected_at, detection_source, event_status)
VALUES
    (1, 'AE-20260916-001', 'ORDER_FULFILLMENT_AND_CREDIT', 'HIGH', 'SALES_ORDER', 'SO-20260916-001',
     '大额订单同时触发缺货与信用风险',
     '订单需要300箱可颂，当前全部仓库可用库存160箱；客户逾期应收23万元，新订单将使信用敞口超过30万元额度。',
     '2026-09-16 10:00:00', 'RULE_ENGINE', 'INVESTIGATING'),
    (2, 'AE-20260916-002', 'BATCH_QUALITY_SIGNAL', 'HIGH', 'INVENTORY_LOT', 'LOT-DAN-HZ-20260820',
     '同一生产批次出现集中投诉',
     'B-DAN-20260820-A批次在七日内出现3条相关投诉，需要复检并评估库存冻结范围。',
     '2026-09-16 10:05:00', 'RULE_ENGINE', 'ACTION_PENDING');

INSERT INTO anomaly_evidence
    (anomaly_event_id, evidence_type, source_reference, metric_name, metric_value, metric_unit, evidence_payload)
VALUES
    (1, 'ORDER_METRIC', 'SO-20260916-001', 'croissant_required_qty', 300.0000, 'CASE', JSON_OBJECT('item_code', 'FG-CROISSANT-60')),
    (1, 'INVENTORY_METRIC', 'FG-CROISSANT-60', 'available_inventory_qty', 160.0000, 'CASE', JSON_OBJECT('suzhou_available', 70, 'hangzhou_available', 90)),
    (1, 'FINANCE_METRIC', 'CUS-001', 'overdue_receivable_amount', 230000.0000, 'CNY', JSON_OBJECT('credit_limit', 300000, 'new_order_amount', 124000)),
    (1, 'EXPIRY_METRIC', 'LOT-CRO-HZ-20260330', 'days_to_expiry', 12.0000, 'DAY', JSON_OBJECT('available_qty', 90)),
    (2, 'QUALITY_METRIC', 'B-DAN-20260820-A', 'complaint_count_7d', 3.0000, 'COUNT', JSON_OBJECT('inventory_lot_id', 1003));

INSERT INTO agent_recommendations
    (recommendation_id, recommendation_no, anomaly_event_id, agent_role,
     conclusion, risk_level, expected_impact, recommendation_status)
VALUES
    (1, 'REC-20260916-001', 1, 'SUPPLY_CHAIN',
     '优先将杭州仓90箱临期可颂调拨至苏州仓，并评估追加生产140箱。现有黄油不足以完成追加生产，已批准采购预计晚于客户要求交期。',
     'HIGH', JSON_OBJECT('avoided_expiry_qty', 90, 'remaining_shortage_qty', 140), 'PROPOSED'),
    (2, 'REC-20260916-002', 1, 'FINANCE_RISK',
     '客户已有23万元逾期应收，新订单将使信用敞口达到35.4万元。建议先回收部分逾期款，再释放剩余订单。',
     'HIGH', JSON_OBJECT('current_outstanding', 230000, 'projected_exposure', 354000), 'PROPOSED'),
    (3, 'REC-20260916-003', 2, 'QUALITY_TRACE',
     '建议立即对B-DAN-20260820-A批次进行复检，并在复检结束前冻结对应库存。',
     'HIGH', JSON_OBJECT('complaint_count', 3, 'current_lot_qty', 120), 'ACCEPTED');

INSERT INTO action_tasks
    (action_task_id, task_no, anomaly_event_id, recommendation_id, task_type,
     task_title, task_payload, owner_department_id, owner_employee_id,
     risk_level, approval_required, task_status, due_at)
VALUES
    (1, 'TASK-20260916-001', 1, 1, 'INVENTORY_TRANSFER_DRAFT',
     '拟定杭州仓至苏州仓临期可颂调拨单',
     JSON_OBJECT('from_warehouse', 'WH-HZ', 'to_warehouse', 'WH-SZ', 'lot_no', 'LOT-CRO-HZ-20260330', 'qty', 90),
     3, 4, 'MEDIUM', TRUE, 'PENDING_APPROVAL', '2026-09-16 16:00:00'),
    (2, 'TASK-20260916-002', 1, 2, 'CREDIT_HOLD_REVIEW',
     '审核星港咖啡临时订单的信用放行条件',
     JSON_OBJECT('customer_code', 'CUS-001', 'order_no', 'SO-20260916-001', 'suggested_release_ratio', 0.6),
     6, 9, 'HIGH', TRUE, 'PENDING_APPROVAL', '2026-09-16 14:00:00'),
    (3, 'TASK-20260916-003', 2, 3, 'BATCH_REINSPECTION',
     '复检莓果丹麦批次并评估冻结范围',
     JSON_OBJECT('batch_no', 'B-DAN-20260820-A', 'inventory_lot_id', 1003),
     5, 8, 'HIGH', TRUE, 'APPROVED', '2026-09-16 15:00:00');

INSERT INTO approval_records
    (approval_record_id, action_task_id, approval_step, approver_id, decision, comments, decided_at)
VALUES
    (1, 1, 1, 4, 'PENDING', NULL, NULL),
    (2, 2, 1, 9, 'PENDING', NULL, NULL),
    (3, 3, 1, 8, 'APPROVED', '先冻结待检库存并当天完成复检', '2026-09-16 10:30:00');

INSERT INTO execution_logs
    (execution_log_id, action_task_id, execution_type, target_system,
     request_payload, response_payload, execution_status, executed_at, idempotency_key)
VALUES
    (1, 3, 'CREATE_QUALITY_RECHECK', 'QUALITY_WORKFLOW',
     JSON_OBJECT('batch_no', 'B-DAN-20260820-A'),
     JSON_OBJECT('inspection_no', 'QI-PENDING-20260916-005'),
     'SUCCEEDED', '2026-09-16 10:32:00', 'batch-recheck:B-DAN-20260820-A:2026-09-16');
