-- Migration: 0003_bi_admin_audit_ledger_security.sql
-- Description: MySQL 8.0+ idempotent upgrade for BI Analytics, Admin Ledger, Audit Logs, Refresh Tokens,
--              Soft-Delete, 64-bit financial columns, and Foreign Key ON DELETE policies.

DROP PROCEDURE IF EXISTS `_mig0003_add_col`;
DROP PROCEDURE IF EXISTS `_mig0003_add_idx`;
DROP PROCEDURE IF EXISTS `_mig0003_ensure_fk`;

CREATE PROCEDURE `_mig0003_add_col`(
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

CREATE PROCEDURE `_mig0003_add_idx`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_unique TINYINT(1),
  IN p_cols VARCHAR(255)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index
  ) THEN
    SET @sql_stmt = CONCAT(
      IF(p_unique = 1, 'CREATE UNIQUE INDEX `', 'CREATE INDEX `'),
      p_index, '` ON `', p_table, '` (', p_cols, ')'
    );
    PREPARE stmt FROM @sql_stmt;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END;

CREATE PROCEDURE `_mig0003_ensure_fk`(
  IN p_table VARCHAR(64),
  IN p_fk_name VARCHAR(64),
  IN p_col VARCHAR(64),
  IN p_ref_table VARCHAR(64),
  IN p_ref_col VARCHAR(64),
  IN p_on_delete VARCHAR(32)
)
BEGIN
  DECLARE v_existing_name VARCHAR(64) DEFAULT NULL;
  DECLARE v_existing_rule VARCHAR(32) DEFAULT NULL;

  SELECT rc.CONSTRAINT_NAME, rc.DELETE_RULE
    INTO v_existing_name, v_existing_rule
  FROM information_schema.REFERENTIAL_CONSTRAINTS rc
  JOIN information_schema.KEY_COLUMN_USAGE kcu
    ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
   AND rc.TABLE_NAME = kcu.TABLE_NAME
   AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
  WHERE rc.CONSTRAINT_SCHEMA = DATABASE()
    AND rc.TABLE_NAME = p_table
    AND (rc.CONSTRAINT_NAME = p_fk_name OR (kcu.COLUMN_NAME = p_col AND kcu.REFERENCED_TABLE_NAME = p_ref_table))
  LIMIT 1;

  IF v_existing_name IS NULL OR v_existing_name <> p_fk_name OR UPPER(v_existing_rule) <> UPPER(p_on_delete) THEN
    IF v_existing_name IS NOT NULL THEN
      SET @drop_sql = CONCAT('ALTER TABLE `', p_table, '` DROP FOREIGN KEY `', v_existing_name, '`');
      PREPARE stmt FROM @drop_sql;
      EXECUTE stmt;
      DEALLOCATE PREPARE stmt;
    END IF;
    SET @add_sql = CONCAT(
      'ALTER TABLE `', p_table, '` ADD CONSTRAINT `', p_fk_name,
      '` FOREIGN KEY (`', p_col, '`) REFERENCES `', p_ref_table, '`(`', p_ref_col, '`) ON DELETE ', p_on_delete
    );
    PREPARE stmt FROM @add_sql;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END;

-- 1. Users upgrades
CALL `_mig0003_add_col`('users', 'balance', 'BIGINT NOT NULL DEFAULT 0');
CALL `_mig0003_add_col`('users', 'token_version', 'INT NOT NULL DEFAULT 1');
CALL `_mig0003_add_col`('users', 'last_login_at', 'DATETIME NULL');
ALTER TABLE `users` MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('users', 'idx_users_role_status', 0, '`role`, `status`');
CALL `_mig0003_add_idx`('users', 'idx_users_created_at', 0, '`created_at`');

-- 2. Bot Files upgrades
ALTER TABLE `bot_files`
  MODIFY COLUMN `mod_type` ENUM('UPXU', 'FISH', 'CHIPMIX') NOT NULL DEFAULT 'UPXU',
  MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('bot_files', 'idx_bot_files_mod_type', 0, '`mod_type`');
CALL `_mig0003_add_idx`('bot_files', 'idx_bot_files_is_default', 0, '`is_default`');

-- 3. Proxies upgrades
ALTER TABLE `proxies` MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('proxies', 'idx_proxies_tier_status', 0, '`tier`, `status`');

-- 4. Accounts upgrades
CALL `_mig0003_add_col`('accounts', 'rental_expires_at', 'DATETIME NULL');
CALL `_mig0003_add_col`('accounts', 'rental_plan', 'VARCHAR(50) NULL DEFAULT NULL');
CALL `_mig0003_add_col`('accounts', 'effective_price_month', 'BIGINT NULL');
CALL `_mig0003_add_col`('accounts', 'deleted_at', 'DATETIME NULL');
ALTER TABLE `accounts`
  MODIFY COLUMN `target_coins` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `rental_plan` VARCHAR(50) NULL DEFAULT NULL,
  MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('accounts', 'idx_accounts_username_deleted', 0, '`username`, `deleted_at`');
CALL `_mig0003_add_idx`('accounts', 'idx_accounts_user_created', 0, '`user_id`, `created_at`');
CALL `_mig0003_add_idx`('accounts', 'idx_accounts_user_server', 0, '`user_id`, `server_id`');
CALL `_mig0003_add_idx`('accounts', 'idx_accounts_deleted_expires', 0, '`deleted_at`, `rental_expires_at`');
CALL `_mig0003_add_idx`('accounts', 'idx_accounts_proxy_deleted', 0, '`proxy_id`, `deleted_at`');
CALL `_mig0003_ensure_fk`('accounts', 'fk_accounts_user', 'user_id', 'users', 'id', 'SET NULL');
CALL `_mig0003_ensure_fk`('accounts', 'fk_accounts_file', 'file_id', 'bot_files', 'id', 'RESTRICT');
CALL `_mig0003_ensure_fk`('accounts', 'fk_accounts_proxy', 'proxy_id', 'proxies', 'id', 'SET NULL');

-- 5. Transactions upgrades
CALL `_mig0003_add_col`('transactions', 'account_id', 'VARCHAR(50) NULL AFTER `user_id`');
CALL `_mig0003_add_col`('transactions', 'actor_id', 'VARCHAR(50) NULL AFTER `account_id`');
CALL `_mig0003_add_col`('transactions', 'order_code', 'BIGINT NULL AFTER `actor_id`');
CALL `_mig0003_add_col`('transactions', 'cash_amount', 'BIGINT NOT NULL DEFAULT 0 AFTER `amount`');
CALL `_mig0003_add_col`('transactions', 'bonus_amount', 'BIGINT NOT NULL DEFAULT 0 AFTER `cash_amount`');
CALL `_mig0003_add_col`('transactions', 'show_admin_identity', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER `voucher_code`');
CALL `_mig0003_add_col`('transactions', 'idempotency_key', 'VARCHAR(100) NULL AFTER `show_admin_identity`');
CALL `_mig0003_add_col`('transactions', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
ALTER TABLE `transactions`
  MODIFY COLUMN `type` ENUM('TOPUP', 'RENTAL', 'RENEWAL', 'REFUND', 'ADMIN_CREDIT', 'ADMIN_DEBIT') NOT NULL DEFAULT 'TOPUP',
  MODIFY COLUMN `amount` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `balance_before` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `balance_after` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('transactions', 'uidx_transactions_order_code', 1, '`order_code`');
CALL `_mig0003_add_idx`('transactions', 'uidx_transactions_idempotency_key', 1, '`idempotency_key`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_user_created', 0, '`user_id`, `created_at`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_user_type', 0, '`user_id`, `type`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_user_voucher', 0, '`user_id`, `voucher_code`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_status_type_created', 0, '`status`, `type`, `created_at`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_account_id', 0, '`account_id`');
CALL `_mig0003_add_idx`('transactions', 'idx_transactions_actor_id', 0, '`actor_id`');
CALL `_mig0003_ensure_fk`('transactions', 'fk_transactions_user', 'user_id', 'users', 'id', 'RESTRICT');

-- 6. Vouchers upgrades
CALL `_mig0003_add_col`('vouchers', 'max_discount_amount', 'BIGINT NOT NULL DEFAULT 0');
CALL `_mig0003_add_col`('vouchers', 'max_uses_per_user', 'INT NOT NULL DEFAULT 1');
CALL `_mig0003_add_col`('vouchers', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
CALL `_mig0003_add_col`('vouchers', 'deleted_at', 'DATETIME NULL');
ALTER TABLE `vouchers`
  MODIFY COLUMN `discount_amount` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `min_order` BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('vouchers', 'idx_vouchers_deleted_active', 0, '`deleted_at`, `is_active`');

-- 7. System Settings upgrades
ALTER TABLE `system_settings` MODIFY COLUMN `setting_value` LONGTEXT NOT NULL;

-- 8. Refresh Tokens table
CREATE TABLE IF NOT EXISTS `refresh_tokens` (
  `id` VARCHAR(50) NOT NULL,
  `user_id` VARCHAR(50) NOT NULL,
  `token_hash` VARCHAR(64) NOT NULL,
  `expires_at` DATETIME NOT NULL,
  `revoked_at` DATETIME NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_refresh_tokens_user_id` (`user_id`),
  INDEX `idx_refresh_tokens_token_hash` (`token_hash`),
  INDEX `idx_refresh_tokens_expires_revoked` (`expires_at`, `revoked_at`),
  CONSTRAINT `fk_refresh_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Proxy Migration Logs upgrades
ALTER TABLE `proxy_migration_logs` MODIFY COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
CALL `_mig0003_add_idx`('proxy_migration_logs', 'idx_pml_reason_created', 0, '`reason`, `created_at`');

-- 10. Audit Logs table
CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(50) NOT NULL,
  `actor_id` VARCHAR(50) NULL,
  `actor_email` VARCHAR(150) NULL,
  `actor_role` VARCHAR(30) NULL,
  `action` VARCHAR(100) NOT NULL,
  `target_type` VARCHAR(50) NULL,
  `target_id` VARCHAR(100) NULL,
  `before_state` JSON NULL,
  `after_state` JSON NULL,
  `metadata` JSON NULL,
  `ip_address` VARCHAR(64) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_audit_logs_actor_created` (`actor_id`, `created_at`),
  INDEX `idx_audit_logs_action_created` (`action`, `created_at`),
  INDEX `idx_audit_logs_target` (`target_type`, `target_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS `_mig0003_add_col`;
DROP PROCEDURE IF EXISTS `_mig0003_add_idx`;
DROP PROCEDURE IF EXISTS `_mig0003_ensure_fk`;
