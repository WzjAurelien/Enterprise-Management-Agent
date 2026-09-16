USE maixu_food;

ALTER TABLE agent_runs
    ADD COLUMN model_call_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER run_status,
    ADD COLUMN model_latency_ms INT UNSIGNED NOT NULL DEFAULT 0 AFTER output_tokens;

CREATE TABLE monitoring_jobs (
    job_key VARCHAR(60) PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    interval_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    lookback_days SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    last_run_at DATETIME NULL,
    next_run_at DATETIME NULL,
    last_status VARCHAR(20) NULL,
    last_mission_no VARCHAR(50) NULL,
    last_error VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_monitor_interval CHECK (interval_minutes BETWEEN 5 AND 1440),
    CONSTRAINT chk_monitor_lookback CHECK (lookback_days BETWEEN 1 AND 90),
    CONSTRAINT chk_monitor_status CHECK (
        last_status IS NULL OR last_status IN ('RUNNING', 'SUCCEEDED', 'FAILED')
    )
) ENGINE=InnoDB;
