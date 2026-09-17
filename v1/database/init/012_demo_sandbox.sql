USE maixu_food;

CREATE TABLE demo_sandbox_state (
    sandbox_key VARCHAR(40) PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    simulation_date DATE NOT NULL,
    baseline_date DATE NOT NULL,
    scenario_seed INT UNSIGNED NOT NULL DEFAULT 20260916,
    last_advanced_at DATETIME NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE demo_advance_runs (
    advance_run_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    sandbox_key VARCHAR(40) NOT NULL,
    idempotency_key VARCHAR(120) NOT NULL,
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    days_advanced INT UNSIGNED NOT NULL,
    generated_counts JSON NOT NULL,
    anomaly_fingerprint_before CHAR(64) NULL,
    anomaly_fingerprint_after CHAR(64) NULL,
    monitoring_run_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_demo_advance_idempotency (idempotency_key),
    KEY idx_demo_advance_created (created_at),
    CONSTRAINT fk_demo_advance_state FOREIGN KEY (sandbox_key) REFERENCES demo_sandbox_state(sandbox_key),
    CONSTRAINT fk_demo_advance_monitor FOREIGN KEY (monitoring_run_id) REFERENCES monitoring_runs(monitoring_run_id)
) ENGINE=InnoDB;

CREATE TABLE demo_generated_records (
    generated_record_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    advance_run_id BIGINT UNSIGNED NOT NULL,
    event_date DATE NOT NULL,
    entity_type VARCHAR(40) NOT NULL,
    entity_key VARCHAR(120) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_demo_entity (entity_type, entity_key),
    CONSTRAINT fk_demo_generated_run FOREIGN KEY (advance_run_id) REFERENCES demo_advance_runs(advance_run_id) ON DELETE CASCADE
) ENGINE=InnoDB;

INSERT INTO demo_sandbox_state (
    sandbox_key, enabled, simulation_date, baseline_date, scenario_seed
)
SELECT 'maixu-default', TRUE,
       CAST(setting_value AS DATE), CAST(setting_value AS DATE), 20260916
FROM system_settings
WHERE setting_key = 'simulation_date'
ON DUPLICATE KEY UPDATE simulation_date = simulation_date;
