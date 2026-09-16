CREATE DATABASE IF NOT EXISTS maixu_food
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE maixu_food;

CREATE TABLE system_settings (
    setting_key VARCHAR(64) PRIMARY KEY,
    setting_value VARCHAR(255) NOT NULL,
    description VARCHAR(255) NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE departments (
    department_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    department_code VARCHAR(32) NOT NULL UNIQUE,
    department_name VARCHAR(100) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE employees (
    employee_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    employee_code VARCHAR(32) NOT NULL UNIQUE,
    employee_name VARCHAR(100) NOT NULL,
    department_id BIGINT UNSIGNED NOT NULL,
    job_title VARCHAR(100) NOT NULL,
    email VARCHAR(255) NULL,
    is_approver BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_employee_department
        FOREIGN KEY (department_id) REFERENCES departments(department_id)
) ENGINE=InnoDB;

CREATE TABLE warehouses (
    warehouse_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    warehouse_code VARCHAR(32) NOT NULL UNIQUE,
    warehouse_name VARCHAR(100) NOT NULL,
    city VARCHAR(50) NOT NULL,
    warehouse_type VARCHAR(30) NOT NULL,
    temperature_zone VARCHAR(30) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_warehouse_type
        CHECK (warehouse_type IN ('FACTORY', 'CENTRAL', 'REGIONAL')),
    CONSTRAINT chk_temperature_zone
        CHECK (temperature_zone IN ('FROZEN', 'CHILLED', 'AMBIENT', 'MIXED'))
) ENGINE=InnoDB;

CREATE TABLE customers (
    customer_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    customer_code VARCHAR(32) NOT NULL UNIQUE,
    customer_name VARCHAR(150) NOT NULL,
    customer_type VARCHAR(30) NOT NULL,
    city VARCHAR(50) NOT NULL,
    credit_limit DECIMAL(14,2) NOT NULL DEFAULT 0,
    payment_terms_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    risk_level VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
    account_manager_id BIGINT UNSIGNED NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_customer_manager
        FOREIGN KEY (account_manager_id) REFERENCES employees(employee_id),
    CONSTRAINT chk_customer_type
        CHECK (customer_type IN ('CHAIN', 'DISTRIBUTOR', 'HOTEL', 'INDEPENDENT')),
    CONSTRAINT chk_customer_risk
        CHECK (risk_level IN ('LOW', 'NORMAL', 'WATCH', 'HIGH')),
    CONSTRAINT chk_customer_credit CHECK (credit_limit >= 0)
) ENGINE=InnoDB;

CREATE TABLE suppliers (
    supplier_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    supplier_code VARCHAR(32) NOT NULL UNIQUE,
    supplier_name VARCHAR(150) NOT NULL,
    supplier_type VARCHAR(30) NOT NULL,
    city VARCHAR(50) NOT NULL,
    default_lead_time_days SMALLINT UNSIGNED NOT NULL,
    payment_terms_days SMALLINT UNSIGNED NOT NULL DEFAULT 30,
    quality_rating DECIMAL(4,2) NOT NULL DEFAULT 5.00,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_supplier_type
        CHECK (supplier_type IN ('INGREDIENT', 'PACKAGING', 'LOGISTICS', 'OTHER')),
    CONSTRAINT chk_supplier_quality
        CHECK (quality_rating BETWEEN 0 AND 5)
) ENGINE=InnoDB;

CREATE TABLE items (
    item_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    item_code VARCHAR(40) NOT NULL UNIQUE,
    item_name VARCHAR(150) NOT NULL,
    item_type VARCHAR(30) NOT NULL,
    category VARCHAR(50) NOT NULL,
    base_unit VARCHAR(20) NOT NULL,
    shelf_life_days SMALLINT UNSIGNED NULL,
    storage_temperature VARCHAR(30) NOT NULL,
    standard_cost DECIMAL(14,4) NOT NULL,
    list_price DECIMAL(14,2) NULL,
    safety_stock_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_item_type
        CHECK (item_type IN ('RAW_MATERIAL', 'PACKAGING', 'FINISHED_GOOD')),
    CONSTRAINT chk_item_temperature
        CHECK (storage_temperature IN ('FROZEN', 'CHILLED', 'AMBIENT')),
    CONSTRAINT chk_item_cost CHECK (standard_cost >= 0),
    CONSTRAINT chk_item_price CHECK (list_price IS NULL OR list_price >= 0),
    CONSTRAINT chk_item_safety_stock CHECK (safety_stock_qty >= 0)
) ENGINE=InnoDB;

CREATE TABLE bill_of_materials (
    bom_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_item_id BIGINT UNSIGNED NOT NULL,
    component_item_id BIGINT UNSIGNED NOT NULL,
    quantity_per_unit DECIMAL(14,4) NOT NULL,
    waste_rate DECIMAL(6,4) NOT NULL DEFAULT 0,
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_bom_component_period
        (product_item_id, component_item_id, effective_from),
    CONSTRAINT fk_bom_product
        FOREIGN KEY (product_item_id) REFERENCES items(item_id),
    CONSTRAINT fk_bom_component
        FOREIGN KEY (component_item_id) REFERENCES items(item_id),
    CONSTRAINT chk_bom_quantity CHECK (quantity_per_unit > 0),
    CONSTRAINT chk_bom_waste CHECK (waste_rate BETWEEN 0 AND 1),
    CONSTRAINT chk_bom_distinct_items CHECK (product_item_id <> component_item_id)
) ENGINE=InnoDB;

CREATE TABLE supplier_items (
    supplier_id BIGINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    supplier_item_code VARCHAR(50) NULL,
    unit_price DECIMAL(14,4) NOT NULL,
    minimum_order_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    lead_time_days SMALLINT UNSIGNED NOT NULL,
    is_preferred BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (supplier_id, item_id),
    CONSTRAINT fk_supplier_item_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers(supplier_id),
    CONSTRAINT fk_supplier_item_item
        FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT chk_supplier_item_price CHECK (unit_price >= 0),
    CONSTRAINT chk_supplier_item_moq CHECK (minimum_order_qty >= 0)
) ENGINE=InnoDB;

CREATE TABLE customer_item_prices (
    customer_id BIGINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    unit_price DECIMAL(14,2) NOT NULL,
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    PRIMARY KEY (customer_id, item_id, effective_from),
    CONSTRAINT fk_customer_price_customer
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_customer_price_item
        FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT chk_customer_price CHECK (unit_price >= 0)
) ENGINE=InnoDB;

CREATE TABLE sales_orders (
    sales_order_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    order_no VARCHAR(40) NOT NULL UNIQUE,
    customer_id BIGINT UNSIGNED NOT NULL,
    order_date DATE NOT NULL,
    requested_delivery_date DATE NOT NULL,
    order_status VARCHAR(30) NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'CNY',
    total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    shipping_warehouse_id BIGINT UNSIGNED NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    approved_by BIGINT UNSIGNED NULL,
    approved_at DATETIME NULL,
    notes VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_sales_order_customer
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_sales_order_warehouse
        FOREIGN KEY (shipping_warehouse_id) REFERENCES warehouses(warehouse_id),
    CONSTRAINT fk_sales_order_creator
        FOREIGN KEY (created_by) REFERENCES employees(employee_id),
    CONSTRAINT fk_sales_order_approver
        FOREIGN KEY (approved_by) REFERENCES employees(employee_id),
    CONSTRAINT chk_sales_order_status
        CHECK (order_status IN ('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'CANCELLED')),
    CONSTRAINT chk_sales_order_amount CHECK (total_amount >= 0),
    CONSTRAINT chk_sales_order_dates CHECK (requested_delivery_date >= order_date)
) ENGINE=InnoDB;

CREATE TABLE sales_order_items (
    sales_order_item_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    sales_order_id BIGINT UNSIGNED NOT NULL,
    line_no SMALLINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    ordered_qty DECIMAL(14,3) NOT NULL,
    shipped_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    unit_price DECIMAL(14,2) NOT NULL,
    line_amount DECIMAL(14,2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_sales_order_line (sales_order_id, line_no),
    CONSTRAINT fk_sales_order_item_order
        FOREIGN KEY (sales_order_id) REFERENCES sales_orders(sales_order_id),
    CONSTRAINT fk_sales_order_item_item
        FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT chk_sales_order_item_qty CHECK (ordered_qty > 0),
    CONSTRAINT chk_sales_order_item_shipped
        CHECK (shipped_qty BETWEEN 0 AND ordered_qty),
    CONSTRAINT chk_sales_order_item_price CHECK (unit_price >= 0),
    CONSTRAINT chk_sales_order_item_amount CHECK (line_amount >= 0)
) ENGINE=InnoDB;

CREATE TABLE purchase_orders (
    purchase_order_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    purchase_order_no VARCHAR(40) NOT NULL UNIQUE,
    supplier_id BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    order_date DATE NOT NULL,
    expected_delivery_date DATE NOT NULL,
    order_status VARCHAR(30) NOT NULL,
    total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    created_by BIGINT UNSIGNED NOT NULL,
    approved_by BIGINT UNSIGNED NULL,
    approved_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_purchase_order_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers(supplier_id),
    CONSTRAINT fk_purchase_order_warehouse
        FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
    CONSTRAINT fk_purchase_order_creator
        FOREIGN KEY (created_by) REFERENCES employees(employee_id),
    CONSTRAINT fk_purchase_order_approver
        FOREIGN KEY (approved_by) REFERENCES employees(employee_id),
    CONSTRAINT chk_purchase_order_status
        CHECK (order_status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')),
    CONSTRAINT chk_purchase_order_dates CHECK (expected_delivery_date >= order_date),
    CONSTRAINT chk_purchase_order_amount CHECK (total_amount >= 0)
) ENGINE=InnoDB;

CREATE TABLE purchase_order_items (
    purchase_order_item_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    purchase_order_id BIGINT UNSIGNED NOT NULL,
    line_no SMALLINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    ordered_qty DECIMAL(14,3) NOT NULL,
    received_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    unit_price DECIMAL(14,4) NOT NULL,
    line_amount DECIMAL(14,2) NOT NULL,
    UNIQUE KEY uq_purchase_order_line (purchase_order_id, line_no),
    CONSTRAINT fk_purchase_order_item_order
        FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(purchase_order_id),
    CONSTRAINT fk_purchase_order_item_item
        FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT chk_purchase_order_item_qty CHECK (ordered_qty > 0),
    CONSTRAINT chk_purchase_order_item_received
        CHECK (received_qty BETWEEN 0 AND ordered_qty),
    CONSTRAINT chk_purchase_order_item_price CHECK (unit_price >= 0),
    CONSTRAINT chk_purchase_order_item_amount CHECK (line_amount >= 0)
) ENGINE=InnoDB;

CREATE TABLE production_orders (
    production_order_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    production_order_no VARCHAR(40) NOT NULL UNIQUE,
    product_item_id BIGINT UNSIGNED NOT NULL,
    planned_qty DECIMAL(14,3) NOT NULL,
    completed_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    planned_start_date DATE NOT NULL,
    planned_end_date DATE NOT NULL,
    order_status VARCHAR(30) NOT NULL,
    source_sales_order_id BIGINT UNSIGNED NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_production_order_product
        FOREIGN KEY (product_item_id) REFERENCES items(item_id),
    CONSTRAINT fk_production_order_sales_order
        FOREIGN KEY (source_sales_order_id) REFERENCES sales_orders(sales_order_id),
    CONSTRAINT fk_production_order_creator
        FOREIGN KEY (created_by) REFERENCES employees(employee_id),
    CONSTRAINT chk_production_order_qty
        CHECK (planned_qty > 0 AND completed_qty BETWEEN 0 AND planned_qty),
    CONSTRAINT chk_production_order_dates CHECK (planned_end_date >= planned_start_date),
    CONSTRAINT chk_production_order_status
        CHECK (order_status IN ('PLANNED', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'))
) ENGINE=InnoDB;

CREATE TABLE production_batches (
    production_batch_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    batch_no VARCHAR(50) NOT NULL UNIQUE,
    production_order_id BIGINT UNSIGNED NOT NULL,
    product_item_id BIGINT UNSIGNED NOT NULL,
    production_date DATE NOT NULL,
    expiry_date DATE NOT NULL,
    produced_qty DECIMAL(14,3) NOT NULL,
    accepted_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    rejected_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    quality_status VARCHAR(20) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_production_batch_order
        FOREIGN KEY (production_order_id) REFERENCES production_orders(production_order_id),
    CONSTRAINT fk_production_batch_product
        FOREIGN KEY (product_item_id) REFERENCES items(item_id),
    CONSTRAINT chk_production_batch_dates CHECK (expiry_date > production_date),
    CONSTRAINT chk_production_batch_qty CHECK (
        produced_qty > 0
        AND accepted_qty >= 0
        AND rejected_qty >= 0
        AND accepted_qty + rejected_qty <= produced_qty
    ),
    CONSTRAINT chk_production_batch_quality
        CHECK (quality_status IN ('PENDING', 'PASSED', 'FAILED', 'HOLD'))
) ENGINE=InnoDB;

CREATE TABLE inventory_lots (
    inventory_lot_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    lot_no VARCHAR(50) NOT NULL UNIQUE,
    item_id BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    production_batch_id BIGINT UNSIGNED NULL,
    supplier_id BIGINT UNSIGNED NULL,
    manufacture_date DATE NULL,
    expiry_date DATE NULL,
    on_hand_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    reserved_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    unit_cost DECIMAL(14,4) NOT NULL,
    quality_status VARCHAR(20) NOT NULL,
    received_at DATETIME NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_inventory_item_warehouse (item_id, warehouse_id),
    KEY idx_inventory_expiry (expiry_date),
    CONSTRAINT fk_inventory_lot_item
        FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT fk_inventory_lot_warehouse
        FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
    CONSTRAINT fk_inventory_lot_batch
        FOREIGN KEY (production_batch_id) REFERENCES production_batches(production_batch_id),
    CONSTRAINT fk_inventory_lot_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers(supplier_id),
    CONSTRAINT chk_inventory_lot_qty
        CHECK (on_hand_qty >= 0 AND reserved_qty BETWEEN 0 AND on_hand_qty),
    CONSTRAINT chk_inventory_lot_cost CHECK (unit_cost >= 0),
    CONSTRAINT chk_inventory_lot_quality
        CHECK (quality_status IN ('PENDING', 'AVAILABLE', 'HOLD', 'REJECTED')),
    CONSTRAINT chk_inventory_lot_dates
        CHECK (expiry_date IS NULL OR manufacture_date IS NULL OR expiry_date > manufacture_date)
) ENGINE=InnoDB;

CREATE TABLE inventory_transactions (
    inventory_transaction_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    transaction_no VARCHAR(50) NOT NULL,
    transaction_type VARCHAR(30) NOT NULL,
    inventory_lot_id BIGINT UNSIGNED NOT NULL,
    quantity_change DECIMAL(14,3) NOT NULL,
    reference_type VARCHAR(30) NOT NULL,
    reference_id BIGINT UNSIGNED NULL,
    occurred_at DATETIME NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    notes VARCHAR(500) NULL,
    KEY idx_inventory_tx_lot_time (inventory_lot_id, occurred_at),
    CONSTRAINT fk_inventory_tx_lot
        FOREIGN KEY (inventory_lot_id) REFERENCES inventory_lots(inventory_lot_id),
    CONSTRAINT fk_inventory_tx_creator
        FOREIGN KEY (created_by) REFERENCES employees(employee_id),
    CONSTRAINT chk_inventory_tx_type
        CHECK (transaction_type IN ('RECEIPT', 'PRODUCTION_IN', 'RESERVE', 'RELEASE', 'SHIPMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUSTMENT')),
    CONSTRAINT chk_inventory_tx_quantity CHECK (quantity_change <> 0)
) ENGINE=InnoDB;

CREATE TABLE quality_inspections (
    quality_inspection_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    inspection_no VARCHAR(50) NOT NULL UNIQUE,
    inspection_type VARCHAR(30) NOT NULL,
    subject_type VARCHAR(30) NOT NULL,
    subject_reference VARCHAR(50) NOT NULL,
    inspected_at DATETIME NOT NULL,
    inspector_id BIGINT UNSIGNED NOT NULL,
    result VARCHAR(20) NOT NULL,
    defect_rate DECIMAL(7,4) NULL,
    notes VARCHAR(500) NULL,
    CONSTRAINT fk_quality_inspector
        FOREIGN KEY (inspector_id) REFERENCES employees(employee_id),
    CONSTRAINT chk_quality_inspection_type
        CHECK (inspection_type IN ('INCOMING', 'IN_PROCESS', 'FINISHED_GOOD', 'COMPLAINT_RECHECK')),
    CONSTRAINT chk_quality_result
        CHECK (result IN ('PENDING', 'PASSED', 'FAILED', 'HOLD')),
    CONSTRAINT chk_quality_defect_rate
        CHECK (defect_rate IS NULL OR defect_rate BETWEEN 0 AND 1)
) ENGINE=InnoDB;

CREATE TABLE shipments (
    shipment_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    shipment_no VARCHAR(40) NOT NULL UNIQUE,
    sales_order_id BIGINT UNSIGNED NOT NULL,
    warehouse_id BIGINT UNSIGNED NOT NULL,
    shipped_at DATETIME NULL,
    shipment_status VARCHAR(30) NOT NULL,
    carrier_name VARCHAR(100) NULL,
    tracking_no VARCHAR(100) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_shipment_order
        FOREIGN KEY (sales_order_id) REFERENCES sales_orders(sales_order_id),
    CONSTRAINT fk_shipment_warehouse
        FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
    CONSTRAINT chk_shipment_status
        CHECK (shipment_status IN ('PLANNED', 'PICKING', 'SHIPPED', 'DELIVERED', 'CANCELLED'))
) ENGINE=InnoDB;

CREATE TABLE shipment_items (
    shipment_item_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    shipment_id BIGINT UNSIGNED NOT NULL,
    sales_order_item_id BIGINT UNSIGNED NOT NULL,
    inventory_lot_id BIGINT UNSIGNED NOT NULL,
    shipped_qty DECIMAL(14,3) NOT NULL,
    CONSTRAINT fk_shipment_item_shipment
        FOREIGN KEY (shipment_id) REFERENCES shipments(shipment_id),
    CONSTRAINT fk_shipment_item_order_item
        FOREIGN KEY (sales_order_item_id) REFERENCES sales_order_items(sales_order_item_id),
    CONSTRAINT fk_shipment_item_lot
        FOREIGN KEY (inventory_lot_id) REFERENCES inventory_lots(inventory_lot_id),
    CONSTRAINT chk_shipment_item_qty CHECK (shipped_qty > 0)
) ENGINE=InnoDB;

CREATE TABLE invoices (
    invoice_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    invoice_no VARCHAR(50) NOT NULL UNIQUE,
    customer_id BIGINT UNSIGNED NOT NULL,
    sales_order_id BIGINT UNSIGNED NULL,
    invoice_date DATE NOT NULL,
    due_date DATE NOT NULL,
    total_amount DECIMAL(14,2) NOT NULL,
    invoice_status VARCHAR(30) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_invoice_customer
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_invoice_sales_order
        FOREIGN KEY (sales_order_id) REFERENCES sales_orders(sales_order_id),
    CONSTRAINT chk_invoice_dates CHECK (due_date >= invoice_date),
    CONSTRAINT chk_invoice_amount CHECK (total_amount > 0),
    CONSTRAINT chk_invoice_status
        CHECK (invoice_status IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'))
) ENGINE=InnoDB;

CREATE TABLE payments (
    payment_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    payment_no VARCHAR(50) NOT NULL UNIQUE,
    customer_id BIGINT UNSIGNED NOT NULL,
    payment_date DATE NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    payment_method VARCHAR(30) NOT NULL,
    reference_no VARCHAR(100) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_payment_customer
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT chk_payment_amount CHECK (amount > 0),
    CONSTRAINT chk_payment_method
        CHECK (payment_method IN ('BANK_TRANSFER', 'ONLINE', 'CASH', 'OTHER'))
) ENGINE=InnoDB;

CREATE TABLE payment_allocations (
    payment_id BIGINT UNSIGNED NOT NULL,
    invoice_id BIGINT UNSIGNED NOT NULL,
    allocated_amount DECIMAL(14,2) NOT NULL,
    allocated_at DATETIME NOT NULL,
    PRIMARY KEY (payment_id, invoice_id),
    CONSTRAINT fk_payment_allocation_payment
        FOREIGN KEY (payment_id) REFERENCES payments(payment_id),
    CONSTRAINT fk_payment_allocation_invoice
        FOREIGN KEY (invoice_id) REFERENCES invoices(invoice_id),
    CONSTRAINT chk_payment_allocation_amount CHECK (allocated_amount > 0)
) ENGINE=InnoDB;

CREATE TABLE customer_complaints (
    complaint_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    complaint_no VARCHAR(50) NOT NULL UNIQUE,
    customer_id BIGINT UNSIGNED NOT NULL,
    shipment_id BIGINT UNSIGNED NULL,
    inventory_lot_id BIGINT UNSIGNED NULL,
    complaint_date DATE NOT NULL,
    complaint_type VARCHAR(40) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    complaint_status VARCHAR(30) NOT NULL,
    description VARCHAR(1000) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_complaint_customer
        FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    CONSTRAINT fk_complaint_shipment
        FOREIGN KEY (shipment_id) REFERENCES shipments(shipment_id),
    CONSTRAINT fk_complaint_lot
        FOREIGN KEY (inventory_lot_id) REFERENCES inventory_lots(inventory_lot_id),
    CONSTRAINT chk_complaint_severity
        CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    CONSTRAINT chk_complaint_status
        CHECK (complaint_status IN ('OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED'))
) ENGINE=InnoDB;

CREATE TABLE anomaly_events (
    anomaly_event_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    event_no VARCHAR(50) NOT NULL UNIQUE,
    anomaly_type VARCHAR(50) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    entity_type VARCHAR(40) NOT NULL,
    entity_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    summary TEXT NOT NULL,
    detected_at DATETIME NOT NULL,
    detection_source VARCHAR(40) NOT NULL,
    event_status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    closed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_anomaly_status_severity (event_status, severity),
    CONSTRAINT chk_anomaly_severity
        CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    CONSTRAINT chk_anomaly_status
        CHECK (event_status IN ('OPEN', 'INVESTIGATING', 'ACTION_PENDING', 'RESOLVED', 'DISMISSED'))
) ENGINE=InnoDB;

CREATE TABLE anomaly_evidence (
    anomaly_evidence_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    anomaly_event_id BIGINT UNSIGNED NOT NULL,
    evidence_type VARCHAR(40) NOT NULL,
    source_reference VARCHAR(100) NOT NULL,
    metric_name VARCHAR(100) NULL,
    metric_value DECIMAL(18,4) NULL,
    metric_unit VARCHAR(30) NULL,
    evidence_payload JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_anomaly_evidence_event
        FOREIGN KEY (anomaly_event_id) REFERENCES anomaly_events(anomaly_event_id)
) ENGINE=InnoDB;

CREATE TABLE agent_recommendations (
    recommendation_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    recommendation_no VARCHAR(50) NOT NULL UNIQUE,
    anomaly_event_id BIGINT UNSIGNED NOT NULL,
    agent_role VARCHAR(40) NOT NULL,
    conclusion TEXT NOT NULL,
    risk_level VARCHAR(20) NOT NULL,
    expected_impact JSON NULL,
    recommendation_status VARCHAR(30) NOT NULL DEFAULT 'PROPOSED',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_recommendation_event
        FOREIGN KEY (anomaly_event_id) REFERENCES anomaly_events(anomaly_event_id),
    CONSTRAINT chk_recommendation_risk
        CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    CONSTRAINT chk_recommendation_status
        CHECK (recommendation_status IN ('PROPOSED', 'ACCEPTED', 'REJECTED', 'SUPERSEDED'))
) ENGINE=InnoDB;

CREATE TABLE action_tasks (
    action_task_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_no VARCHAR(50) NOT NULL UNIQUE,
    anomaly_event_id BIGINT UNSIGNED NOT NULL,
    recommendation_id BIGINT UNSIGNED NULL,
    task_type VARCHAR(50) NOT NULL,
    task_title VARCHAR(255) NOT NULL,
    task_payload JSON NULL,
    owner_department_id BIGINT UNSIGNED NOT NULL,
    owner_employee_id BIGINT UNSIGNED NULL,
    risk_level VARCHAR(20) NOT NULL,
    approval_required BOOLEAN NOT NULL DEFAULT TRUE,
    task_status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
    due_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_action_task_event
        FOREIGN KEY (anomaly_event_id) REFERENCES anomaly_events(anomaly_event_id),
    CONSTRAINT fk_action_task_recommendation
        FOREIGN KEY (recommendation_id) REFERENCES agent_recommendations(recommendation_id),
    CONSTRAINT fk_action_task_department
        FOREIGN KEY (owner_department_id) REFERENCES departments(department_id),
    CONSTRAINT fk_action_task_employee
        FOREIGN KEY (owner_employee_id) REFERENCES employees(employee_id),
    CONSTRAINT chk_action_task_risk
        CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    CONSTRAINT chk_action_task_status
        CHECK (task_status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED'))
) ENGINE=InnoDB;

CREATE TABLE approval_records (
    approval_record_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    action_task_id BIGINT UNSIGNED NOT NULL,
    approval_step SMALLINT UNSIGNED NOT NULL,
    approver_id BIGINT UNSIGNED NOT NULL,
    decision VARCHAR(20) NOT NULL,
    comments VARCHAR(500) NULL,
    decided_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_task_approval_step (action_task_id, approval_step),
    CONSTRAINT fk_approval_task
        FOREIGN KEY (action_task_id) REFERENCES action_tasks(action_task_id),
    CONSTRAINT fk_approval_employee
        FOREIGN KEY (approver_id) REFERENCES employees(employee_id),
    CONSTRAINT chk_approval_decision
        CHECK (decision IN ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED'))
) ENGINE=InnoDB;

CREATE TABLE execution_logs (
    execution_log_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    action_task_id BIGINT UNSIGNED NOT NULL,
    execution_type VARCHAR(40) NOT NULL,
    target_system VARCHAR(60) NOT NULL,
    request_payload JSON NULL,
    response_payload JSON NULL,
    execution_status VARCHAR(20) NOT NULL,
    executed_at DATETIME NOT NULL,
    idempotency_key VARCHAR(100) NOT NULL UNIQUE,
    CONSTRAINT fk_execution_task
        FOREIGN KEY (action_task_id) REFERENCES action_tasks(action_task_id),
    CONSTRAINT chk_execution_status
        CHECK (execution_status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED'))
) ENGINE=InnoDB;
