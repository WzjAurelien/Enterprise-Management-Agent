USE maixu_food;

CREATE TABLE agent_eval_results (
    eval_result_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    mission_id BIGINT UNSIGNED NOT NULL,
    agent_run_id BIGINT UNSIGNED NOT NULL,
    task_success BOOLEAN NOT NULL,
    evidence_coverage DECIMAL(6,5) NOT NULL,
    unsupported_claim_count INT UNSIGNED NOT NULL DEFAULT 0,
    tool_repeat_rate DECIMAL(6,5) NOT NULL DEFAULT 0,
    plan_alignment_rate DECIMAL(6,5) NOT NULL DEFAULT 0,
    fallback_used BOOLEAN NOT NULL DEFAULT FALSE,
    model_call_count INT UNSIGNED NOT NULL DEFAULT 0,
    total_latency_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
    token_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
    terminal_reason VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_eval_agent_run (agent_run_id),
    KEY idx_eval_created (created_at),
    CONSTRAINT fk_eval_mission FOREIGN KEY (mission_id) REFERENCES missions(mission_id),
    CONSTRAINT fk_eval_run FOREIGN KEY (agent_run_id) REFERENCES agent_runs(agent_run_id)
) ENGINE=InnoDB;
