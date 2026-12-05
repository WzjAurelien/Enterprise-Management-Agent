USE maixu_food;

CREATE TABLE IF NOT EXISTS production_capacity_daily (
    production_capacity_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    capacity_date DATE NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    capacity_qty DECIMAL(14,3) NOT NULL,
    unavailable_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    note VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_capacity_date_item (capacity_date, item_id),
    CONSTRAINT fk_capacity_item FOREIGN KEY (item_id) REFERENCES items(item_id),
    CONSTRAINT chk_capacity_qty CHECK (
        capacity_qty >= 0 AND unavailable_qty BETWEEN 0 AND capacity_qty
    )
) ENGINE=InnoDB;

INSERT INTO production_capacity_daily (
    capacity_date, item_id, capacity_qty, unavailable_qty, note
)
SELECT seed.capacity_date, item.item_id, seed.capacity_qty,
       seed.unavailable_qty, seed.note
FROM (
    SELECT DATE('2026-09-17') capacity_date, 'FG-CROISSANT-60' item_code,
           120.000 capacity_qty, 0.000 unavailable_qty, '白班产能' note
    UNION ALL SELECT '2026-09-18', 'FG-CROISSANT-60', 120.000, 0.000, '白班产能'
    UNION ALL SELECT '2026-09-19', 'FG-CROISSANT-60', 100.000, 20.000, '设备保养占用'
    UNION ALL SELECT '2026-09-17', 'FG-BERRY-DANISH-40', 100.000, 0.000, '白班产能'
    UNION ALL SELECT '2026-09-18', 'FG-BERRY-DANISH-40', 100.000, 0.000, '白班产能'
) seed
JOIN items item ON item.item_code = seed.item_code
ON DUPLICATE KEY UPDATE
    capacity_qty = VALUES(capacity_qty),
    unavailable_qty = VALUES(unavailable_qty),
    note = VALUES(note);
