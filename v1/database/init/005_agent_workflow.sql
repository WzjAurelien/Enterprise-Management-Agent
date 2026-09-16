USE maixu_food;

CREATE TABLE missions (
    mission_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_no VARCHAR(50) NOT NULL UNIQUE,
    source_type VARCHAR(20) NOT NULL,
    source_text TEXT NOT NULL,
    title VARCHAR(255) NOT NULL,
    objective JSON NOT NULL,
    constraints_json JSON NOT NULL,
    success_criteria JSON NOT NULL,
    priority VARCHAR(20) NOT NULL DEFAULT 'MEDIUM',
    mission_status VARCHAR(30) NOT NULL DEFAULT 'PLANNING',
    current_plan_version SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    started_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_mission_status_priority (mission_status, priority),
    CONSTRAINT chk_mission_source
        CHECK (source_type IN ('USER', 'MONITOR', 'API')),
    CONSTRAINT chk_mission_priority
        CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    CONSTRAINT chk_mission_status
        CHECK (mission_status IN (
            'PLANNING', 'INVESTIGATING', 'ACTION_PENDING',
            'EXECUTING', 'VERIFYING', 'COMPLETED', 'PARTIAL',
            'FAILED', 'CANCELLED'
        ))
) ENGINE=InnoDB;

CREATE TABLE mission_anomaly_links (
    mission_id BIGINT UNSIGNED NOT NULL,
    anomaly_event_id BIGINT UNSIGNED NOT NULL,
    link_type VARCHAR(20) NOT NULL DEFAULT 'TRIGGER',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (mission_id, anomaly_event_id),
    CONSTRAINT fk_mission_anomaly_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_mission_anomaly_event
        FOREIGN KEY (anomaly_event_id) REFERENCES anomaly_events(anomaly_event_id),
    CONSTRAINT chk_mission_anomaly_link_type
        CHECK (link_type IN ('TRIGGER', 'RELATED', 'DISCOVERED'))
) ENGINE=InnoDB;

CREATE TABLE mission_plans (
    plan_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    plan_version SMALLINT UNSIGNED NOT NULL,
    plan_status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    change_reason VARCHAR(500) NULL,
    plan_summary TEXT NOT NULL,
    created_by VARCHAR(30) NOT NULL DEFAULT 'AGENT',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_mission_plan_version (mission_id, plan_version),
    CONSTRAINT fk_plan_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_plan_status
        CHECK (plan_status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'COMPLETED', 'FAILED')),
    CONSTRAINT chk_plan_created_by
        CHECK (created_by IN ('AGENT', 'USER', 'SYSTEM'))
) ENGINE=InnoDB;

CREATE TABLE mission_plan_steps (
    plan_step_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    plan_id BIGINT UNSIGNED NOT NULL,
    step_key VARCHAR(50) NOT NULL,
    step_type VARCHAR(30) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    depends_on JSON NULL,
    expected_output JSON NULL,
    actual_output JSON NULL,
    step_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    started_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_plan_step_key (plan_id, step_key),
    KEY idx_plan_step_status (plan_id, step_status),
    CONSTRAINT fk_plan_step_plan
        FOREIGN KEY (plan_id) REFERENCES mission_plans(plan_id),
    CONSTRAINT chk_plan_step_type
        CHECK (step_type IN ('QUERY', 'CALCULATE', 'DECIDE', 'APPROVE', 'EXECUTE', 'VERIFY', 'REPORT')),
    CONSTRAINT chk_plan_step_status
        CHECK (step_status IN ('PENDING', 'READY', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'BLOCKED'))
) ENGINE=InnoDB;

CREATE TABLE agent_runs (
    agent_run_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    plan_id BIGINT UNSIGNED NULL,
    run_type VARCHAR(30) NOT NULL,
    model_provider VARCHAR(50) NOT NULL,
    model_name VARCHAR(100) NOT NULL,
    prompt_version VARCHAR(40) NOT NULL,
    input_payload JSON NOT NULL,
    output_payload JSON NULL,
    run_status VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    input_tokens INT UNSIGNED NULL,
    output_tokens INT UNSIGNED NULL,
    estimated_cost DECIMAL(14,6) NULL,
    error_message VARCHAR(1000) NULL,
    started_at DATETIME NOT NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_agent_run_mission (mission_id, created_at),
    CONSTRAINT fk_agent_run_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_agent_run_plan
        FOREIGN KEY (plan_id) REFERENCES mission_plans(plan_id),
    CONSTRAINT chk_agent_run_type
        CHECK (run_type IN ('UNDERSTAND', 'PLAN', 'INVESTIGATE', 'REPLAN', 'DECIDE', 'REPORT')),
    CONSTRAINT chk_agent_run_status
        CHECK (run_status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
    CONSTRAINT chk_agent_run_cost
        CHECK (estimated_cost IS NULL OR estimated_cost >= 0)
) ENGINE=InnoDB;

CREATE TABLE tool_invocations (
    tool_invocation_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    plan_step_id BIGINT UNSIGNED NULL,
    agent_run_id BIGINT UNSIGNED NULL,
    invocation_no VARCHAR(64) NOT NULL UNIQUE,
    tool_name VARCHAR(100) NOT NULL,
    tool_version VARCHAR(30) NOT NULL,
    input_payload JSON NOT NULL,
    output_payload JSON NULL,
    invocation_status VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    error_code VARCHAR(60) NULL,
    error_message VARCHAR(1000) NULL,
    duration_ms INT UNSIGNED NULL,
    started_at DATETIME NOT NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_tool_invocation_mission (mission_id, created_at),
    KEY idx_tool_invocation_name_status (tool_name, invocation_status),
    CONSTRAINT fk_tool_invocation_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_tool_invocation_step
        FOREIGN KEY (plan_step_id) REFERENCES mission_plan_steps(plan_step_id),
    CONSTRAINT fk_tool_invocation_run
        FOREIGN KEY (agent_run_id) REFERENCES agent_runs(agent_run_id),
    CONSTRAINT chk_tool_invocation_status
        CHECK (invocation_status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'REJECTED'))
) ENGINE=InnoDB;

CREATE TABLE tool_evidence (
    tool_evidence_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    evidence_no VARCHAR(64) NOT NULL UNIQUE,
    tool_invocation_id BIGINT UNSIGNED NOT NULL,
    evidence_type VARCHAR(40) NOT NULL,
    source_system VARCHAR(60) NOT NULL,
    source_reference VARCHAR(255) NOT NULL,
    observed_at DATETIME NOT NULL,
    confidence DECIMAL(5,4) NOT NULL DEFAULT 1.0000,
    evidence_payload JSON NOT NULL,
    evidence_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_tool_evidence_invocation (tool_invocation_id),
    CONSTRAINT fk_tool_evidence_invocation
        FOREIGN KEY (tool_invocation_id) REFERENCES tool_invocations(tool_invocation_id),
    CONSTRAINT chk_tool_evidence_confidence
        CHECK (confidence BETWEEN 0 AND 1)
) ENGINE=InnoDB;

CREATE TABLE policy_decisions (
    policy_decision_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    plan_step_id BIGINT UNSIGNED NULL,
    action_type VARCHAR(60) NOT NULL,
    risk_level VARCHAR(10) NOT NULL,
    risk_score DECIMAL(6,5) NOT NULL,
    financial_impact_score DECIMAL(6,5) NOT NULL,
    irreversibility_score DECIMAL(6,5) NOT NULL,
    permission_sensitivity_score DECIMAL(6,5) NOT NULL,
    data_confidence DECIMAL(6,5) NOT NULL,
    matched_rules JSON NOT NULL,
    decision VARCHAR(30) NOT NULL,
    decision_reason VARCHAR(1000) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_policy_mission (mission_id, created_at),
    CONSTRAINT fk_policy_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_policy_step
        FOREIGN KEY (plan_step_id) REFERENCES mission_plan_steps(plan_step_id),
    CONSTRAINT chk_policy_risk_level
        CHECK (risk_level IN ('L0', 'L1', 'L2', 'L3')),
    CONSTRAINT chk_policy_score
        CHECK (risk_score BETWEEN 0 AND 1),
    CONSTRAINT chk_policy_financial
        CHECK (financial_impact_score BETWEEN 0 AND 1),
    CONSTRAINT chk_policy_irreversibility
        CHECK (irreversibility_score BETWEEN 0 AND 1),
    CONSTRAINT chk_policy_permission
        CHECK (permission_sensitivity_score BETWEEN 0 AND 1),
    CONSTRAINT chk_policy_confidence
        CHECK (data_confidence BETWEEN 0 AND 1),
    CONSTRAINT chk_policy_decision
        CHECK (decision IN ('ALLOW', 'DRAFT_ONLY', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL', 'DENY'))
) ENGINE=InnoDB;

CREATE TABLE mission_action_links (
    mission_id BIGINT UNSIGNED NOT NULL,
    action_task_id BIGINT UNSIGNED NOT NULL,
    plan_step_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (mission_id, action_task_id),
    CONSTRAINT fk_mission_action_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_mission_action_task
        FOREIGN KEY (action_task_id) REFERENCES action_tasks(action_task_id),
    CONSTRAINT fk_mission_action_step
        FOREIGN KEY (plan_step_id) REFERENCES mission_plan_steps(plan_step_id)
) ENGINE=InnoDB;

CREATE TABLE mission_artifacts (
    artifact_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    artifact_type VARCHAR(30) NOT NULL,
    title VARCHAR(255) NOT NULL,
    content_type VARCHAR(100) NOT NULL,
    storage_reference VARCHAR(500) NULL,
    artifact_payload JSON NULL,
    content_hash CHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_artifact_mission (mission_id, created_at),
    CONSTRAINT fk_artifact_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_artifact_type
        CHECK (artifact_type IN ('PLAN', 'EVIDENCE_REPORT', 'DECISION_PACKAGE', 'APPROVAL', 'EXECUTION_RESULT', 'CASE_REPORT'))
) ENGINE=InnoDB;

CREATE TABLE verification_results (
    verification_result_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    criterion_key VARCHAR(60) NOT NULL,
    criterion_description VARCHAR(500) NOT NULL,
    target_value JSON NOT NULL,
    actual_value JSON NULL,
    verification_status VARCHAR(20) NOT NULL,
    evidence_references JSON NOT NULL,
    verified_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_mission_verification_criterion (mission_id, criterion_key),
    CONSTRAINT fk_verification_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_verification_status
        CHECK (verification_status IN ('PASSED', 'PARTIAL', 'FAILED', 'BLOCKED'))
) ENGINE=InnoDB;

CREATE TABLE agent_audit_events (
    audit_event_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    event_type VARCHAR(60) NOT NULL,
    actor_type VARCHAR(20) NOT NULL,
    actor_reference VARCHAR(100) NOT NULL,
    event_payload JSON NOT NULL,
    previous_event_hash CHAR(64) NULL,
    event_hash CHAR(64) NOT NULL,
    occurred_at DATETIME(6) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_audit_event_hash (event_hash),
    KEY idx_audit_mission_time (mission_id, occurred_at),
    CONSTRAINT fk_audit_mission
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_audit_actor
        CHECK (actor_type IN ('USER', 'AGENT', 'SYSTEM', 'TOOL'))
) ENGINE=InnoDB;
