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
