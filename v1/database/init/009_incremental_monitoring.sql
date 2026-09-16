USE maixu_food;

ALTER TABLE monitoring_jobs
    DROP CHECK chk_monitor_status,
    ADD COLUMN last_anomaly_fingerprint CHAR(64) NULL AFTER last_mission_no,
    ADD COLUMN last_anomaly_count INT UNSIGNED NOT NULL DEFAULT 0
        AFTER last_anomaly_fingerprint,
    ADD COLUMN consecutive_skips INT UNSIGNED NOT NULL DEFAULT 0
        AFTER last_anomaly_count,
    ADD CONSTRAINT chk_monitor_status CHECK (
        last_status IS NULL OR last_status IN (
            'RUNNING', 'SUCCEEDED', 'SKIPPED_NO_ANOMALIES',
            'SKIPPED_UNCHANGED', 'FAILED'
        )
    );

CREATE TABLE monitoring_runs (
    monitoring_run_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_key VARCHAR(60) NOT NULL,
    run_status VARCHAR(30) NOT NULL,
    mission_no VARCHAR(50) NULL,
    anomaly_count INT UNSIGNED NOT NULL DEFAULT 0,
    anomaly_fingerprint CHAR(64) NULL,
    agent_triggered BOOLEAN NOT NULL DEFAULT FALSE,
    started_at DATETIME NOT NULL,
    completed_at DATETIME NULL,
    error_message VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_monitoring_runs_job_started (job_key, started_at),
    CONSTRAINT fk_monitoring_run_job
        FOREIGN KEY (job_key) REFERENCES monitoring_jobs(job_key),
    CONSTRAINT fk_monitoring_run_mission
        FOREIGN KEY (mission_no) REFERENCES missions(mission_no),
    CONSTRAINT chk_monitoring_run_status CHECK (
        run_status IN (
            'RUNNING', 'SUCCEEDED', 'SKIPPED_NO_ANOMALIES',
            'SKIPPED_UNCHANGED', 'FAILED'
        )
    )
) ENGINE=InnoDB;
