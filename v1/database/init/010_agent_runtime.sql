USE maixu_food;

CREATE TABLE agent_jobs (
    job_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    job_type VARCHAR(30) NOT NULL DEFAULT 'INVESTIGATE',
    job_payload JSON NOT NULL,
    job_status VARCHAR(20) NOT NULL DEFAULT 'READY',
    idempotency_key VARCHAR(120) NULL,
    available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_by VARCHAR(120) NULL,
    lease_expires_at DATETIME NULL,
    heartbeat_at DATETIME NULL,
    cancel_requested_at DATETIME NULL,
    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
    max_attempts INT UNSIGNED NOT NULL DEFAULT 3,
    last_error VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_agent_job_idempotency (idempotency_key),
    KEY idx_agent_job_claim (job_status, available_at, lease_expires_at),
    CONSTRAINT fk_agent_job_mission FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT chk_agent_job_status CHECK (
        job_status IN ('READY', 'RUNNING', 'RETRY', 'SUCCEEDED', 'FAILED', 'CANCELLED')
    )
) ENGINE=InnoDB;

CREATE TABLE agent_checkpoints (
    checkpoint_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    agent_run_id BIGINT UNSIGNED NULL,
    node_name VARCHAR(80) NOT NULL,
    sequence_no INT UNSIGNED NOT NULL,
    state_payload JSON NOT NULL,
    state_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_checkpoint_sequence (mission_id, agent_run_id, sequence_no),
    KEY idx_checkpoint_latest (mission_id, checkpoint_id),
    CONSTRAINT fk_checkpoint_mission FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_checkpoint_run FOREIGN KEY (agent_run_id) REFERENCES agent_runs(agent_run_id)
) ENGINE=InnoDB;

CREATE TABLE agent_plan_step_links (
    link_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    plan_id BIGINT UNSIGNED NOT NULL,
    planned_step_id BIGINT UNSIGNED NULL,
    runtime_step_id BIGINT UNSIGNED NOT NULL,
    match_type VARCHAR(30) NOT NULL,
    match_reason VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_runtime_step_link (runtime_step_id),
    CONSTRAINT fk_step_link_plan FOREIGN KEY (plan_id) REFERENCES mission_plans(plan_id),
    CONSTRAINT fk_step_link_planned FOREIGN KEY (planned_step_id) REFERENCES mission_plan_steps(plan_step_id),
    CONSTRAINT fk_step_link_runtime FOREIGN KEY (runtime_step_id) REFERENCES mission_plan_steps(plan_step_id)
) ENGINE=InnoDB;
