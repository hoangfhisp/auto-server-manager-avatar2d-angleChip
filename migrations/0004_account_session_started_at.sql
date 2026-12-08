-- Add session_started_at column to accounts for persistent bot session uptime (idempotent)
SET @col_exists := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounts'
    AND COLUMN_NAME = 'session_started_at'
);

SET @ddl := IF(
  @col_exists = 0,
  'ALTER TABLE `accounts` ADD COLUMN `session_started_at` DATETIME NULL AFTER `sell_ore_settings`',
  'SELECT 1'
);

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Widen accounts.password and proxies.password to VARCHAR(1024) for AES-256-CBC encrypted values
ALTER TABLE `accounts` MODIFY COLUMN `password` VARCHAR(1024) NOT NULL DEFAULT '';
ALTER TABLE `proxies` MODIFY COLUMN `password` VARCHAR(1024) NOT NULL DEFAULT '';

