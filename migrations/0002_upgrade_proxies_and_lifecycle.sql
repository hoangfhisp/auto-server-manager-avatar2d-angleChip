-- Migration: 0002_upgrade_proxies_and_lifecycle.sql
-- Description: MySQL 8.0+ idempotent upgrade for proxies & accounts lifecycle fields + proxy_migration_logs table

DROP PROCEDURE IF EXISTS `_mig0002_add_col`;
DROP PROCEDURE IF EXISTS `_mig0002_add_idx`;

CREATE PROCEDURE `_mig0002_add_col`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition TEXT
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column
  ) THEN
    SET @sql_stmt = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE stmt FROM @sql_stmt;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END;

CREATE PROCEDURE `_mig0002_add_idx`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_cols VARCHAR(255)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index
  ) THEN
    SET @sql_stmt = CONCAT('CREATE INDEX `', p_index, '` ON `', p_table, '` (', p_cols, ')');
    PREPARE stmt FROM @sql_stmt;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END;

-- 1. Upgrade proxies table
CALL `_mig0002_add_col`('proxies', 'external_id', 'VARCHAR(50) NULL COMMENT ''idproxy trả về từ proxy.vn'' AFTER `id`');
CALL `_mig0002_add_col`('proxies', 'provider', 'ENUM(''PROXY_VN'', ''MANUAL'') NOT NULL DEFAULT ''PROXY_VN'' AFTER `external_id`');
CALL `_mig0002_add_col`('proxies', 'proxy_category', 'VARCHAR(30) NOT NULL DEFAULT ''DatacenterA'' COMMENT ''Loại proxy lúc mua'' AFTER `provider`');
CALL `_mig0002_add_col`('proxies', 'tier', 'ENUM(''CORE'', ''DYNAMIC'') NOT NULL DEFAULT ''DYNAMIC'' COMMENT ''CORE: Mua dài hạn; DYNAMIC: Co giãn 30 ngày'' AFTER `type`');
CALL `_mig0002_add_col`('proxies', 'status', 'ENUM(''ACTIVE'', ''DRAINING'', ''EXPIRED'') NOT NULL DEFAULT ''ACTIVE'' COMMENT ''Trạng thái vòng đời'' AFTER `tier`');
CALL `_mig0002_add_col`('proxies', 'max_slots', 'INT NOT NULL DEFAULT 6 COMMENT ''Mặc định 6, mở lên 7 khi có slot khẩn cấp'' AFTER `status`');
CALL `_mig0002_add_col`('proxies', 'expires_at', 'DATETIME NULL COMMENT ''Thời điểm hết hạn thực tế trên proxy.vn'' AFTER `max_slots`');
CALL `_mig0002_add_col`('proxies', 'last_rotated_at', 'DATETIME NULL COMMENT ''Chặn gọi doiproxy liên tục'' AFTER `last_checked`');

CALL `_mig0002_add_idx`('proxies', 'idx_proxies_status_expires', '`status`, `expires_at`');
CALL `_mig0002_add_idx`('proxies', 'idx_proxies_external_id', '`external_id`');

-- 2. Upgrade accounts table
CALL `_mig0002_add_col`('accounts', 'is_emergency_slot', 'TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''1 nếu đang ngồi ở slot khẩn cấp thứ 7'' AFTER `ip_slot`');

-- 3. Create proxy_migration_logs table
CREATE TABLE IF NOT EXISTS `proxy_migration_logs` (
  `id` VARCHAR(50) NOT NULL PRIMARY KEY,
  `account_id` VARCHAR(50) NOT NULL,
  `from_proxy_id` VARCHAR(50) NOT NULL,
  `to_proxy_id` VARCHAR(50) NOT NULL,
  `from_server_id` TINYINT NOT NULL,
  `to_server_id` TINYINT NOT NULL,
  `is_emergency` TINYINT(1) NOT NULL DEFAULT 0,
  `reason` VARCHAR(255) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_pml_account` (`account_id`),
  INDEX `idx_pml_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS `_mig0002_add_col`;
DROP PROCEDURE IF EXISTS `_mig0002_add_idx`;
