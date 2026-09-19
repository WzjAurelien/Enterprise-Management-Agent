USE maixu_food;

CREATE TABLE IF NOT EXISTS demo_action_runs (
    action_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    action_no VARCHAR(50) NOT NULL UNIQUE,
    mission_id BIGINT UNSIGNED NOT NULL,
    action_type VARCHAR(50) NOT NULL,
    action_title VARCHAR(255) NOT NULL,
    target_type VARCHAR(40) NOT NULL,
    target_reference VARCHAR(100) NOT NULL,
    evidence_numbers JSON NOT NULL,
    risk_level VARCHAR(10) NOT NULL,
    review_decision VARCHAR(30) NOT NULL,
    required_approvals TINYINT UNSIGNED NOT NULL,
    action_status VARCHAR(30) NOT NULL,
    before_snapshot JSON NULL,
    after_snapshot JSON NULL,
    verification_snapshot JSON NULL,
    execute_idempotency_key VARCHAR(120) NULL,
    executed_at DATETIME NULL,
    verified_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_demo_action_execution_key (execute_idempotency_key),
    KEY idx_demo_action_mission (mission_id, created_at),
    CONSTRAINT fk_demo_action_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_demo_action_type
        CHECK (action_type IN ('INVENTORY_HOLD_DRAFT', 'QUALITY_REINSPECTION_DRAFT')),
    CONSTRAINT chk_demo_action_target
        CHECK (target_type = 'PRODUCTION_BATCH'),
    CONSTRAINT chk_demo_action_risk
        CHECK (risk_level IN ('L0', 'L1', 'L2', 'L3')),
    CONSTRAINT chk_demo_action_review
        CHECK (review_decision IN ('REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL')),
    CONSTRAINT chk_demo_action_approvals
        CHECK (required_approvals BETWEEN 1 AND 2),
    CONSTRAINT chk_demo_action_status
        CHECK (action_status IN (
            'PENDING_APPROVAL', 'APPROVED', 'EXECUTED',
            'VERIFIED', 'VERIFICATION_FAILED', 'REJECTED'
        ))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS demo_action_approvals (
    approval_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    action_id BIGINT UNSIGNED NOT NULL,
    approver_employee_id BIGINT UNSIGNED NOT NULL,
    approver_role VARCHAR(100) NOT NULL,
    approver_department VARCHAR(100) NOT NULL,
    decision VARCHAR(20) NOT NULL,
    comments VARCHAR(500) NULL,
    decided_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_demo_action_approver (action_id, approver_employee_id),
    KEY idx_demo_action_approval (action_id, decision),
    CONSTRAINT fk_demo_approval_action
        FOREIGN KEY (action_id) REFERENCES demo_action_runs(action_id) ON DELETE CASCADE,
    CONSTRAINT fk_demo_approval_employee
        FOREIGN KEY (approver_employee_id) REFERENCES employees(employee_id),
    CONSTRAINT chk_demo_approval_decision
        CHECK (decision IN ('APPROVED', 'REJECTED'))
) ENGINE=InnoDB;
