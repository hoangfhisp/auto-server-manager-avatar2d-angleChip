/**
 * CodeFirstSchema (Infrastructure Layer - Database)
 * Declarative Code-First Model Definitions (similar to EF Core / TypeORM Entity metadata).
 * Specifies table structures, column types, default values, indexes, and constraints.
 */
const TABLES = {
  users: {
    tableName: 'users',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      email: { type: 'VARCHAR(150)', unique: true, notNull: true },
      password: { type: 'VARCHAR(255)', notNull: true },
      phone: { type: 'VARCHAR(20)', unique: true, null: true },
      role: { type: "ENUM('USER', 'ADMIN')", notNull: true, default: "'USER'" },
      status: { type: "ENUM('ACTIVE', 'INACTIVE', 'BANNED')", notNull: true, default: "'ACTIVE'" },
      balance: { type: 'BIGINT', notNull: true, default: 0 },
      token_version: { type: 'INT', notNull: true, default: 1 },
      last_login_at: { type: 'DATETIME', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_users_email', columns: ['email'] },
      { name: 'idx_users_phone', columns: ['phone'] },
      { name: 'idx_users_role', columns: ['role'] },
      { name: 'idx_users_status', columns: ['status'] },
      { name: 'idx_users_role_status', columns: ['role', 'status'] },
      { name: 'idx_users_created_at', columns: ['created_at'] }
    ]
  },

  bot_files: {
    tableName: 'bot_files',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      name: { type: 'VARCHAR(150)', notNull: true },
      game_jar: { type: 'VARCHAR(150)', notNull: true, default: "'avatar_fish_build40.jar'" },
      mod_type: { type: "ENUM('UPXU', 'FISH', 'CHIPMIX')", notNull: true, default: "'UPXU'" },
      app_id: { type: 'VARCHAR(100)', notNull: true },
      max_accounts: { type: 'INT', notNull: true, default: 6 },
      is_default: { type: 'BOOLEAN', notNull: true, default: 0 },
      proxy_config: { type: 'JSON', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_bot_files_mod_type', columns: ['mod_type'] },
      { name: 'idx_bot_files_is_default', columns: ['is_default'] }
    ]
  },

  proxies: {
    tableName: 'proxies',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      external_id: { type: 'VARCHAR(50)', null: true },
      provider: { type: "ENUM('PROXY_VN', 'MANUAL')", notNull: true, default: "'PROXY_VN'" },
      proxy_category: { type: 'VARCHAR(30)', notNull: true, default: "'DatacenterA'" },
      name: { type: 'VARCHAR(150)', notNull: true },
      host: { type: 'VARCHAR(150)', notNull: true },
      port: { type: 'INT', notNull: true },
      username: { type: 'VARCHAR(100)', notNull: true, default: "''" },
      password: { type: 'VARCHAR(1024)', notNull: true, default: "''" },
      type: { type: "ENUM('SOCKS5', 'HTTP')", notNull: true, default: "'SOCKS5'" },
      tier: { type: "ENUM('CORE', 'DYNAMIC')", notNull: true, default: "'DYNAMIC'" },
      status: { type: "ENUM('ACTIVE', 'DRAINING', 'EXPIRED')", notNull: true, default: "'ACTIVE'" },
      max_slots: { type: 'INT', notNull: true, default: 6 },
      expires_at: { type: 'DATETIME', null: true },
      is_active: { type: 'BOOLEAN', notNull: true, default: 1 },
      is_expired: { type: 'BOOLEAN', notNull: true, default: 0 },
      latency_ms: { type: 'INT', null: true },
      fail_count: { type: 'INT', notNull: true, default: 0 },
      last_checked: { type: 'DATETIME', null: true },
      last_rotated_at: { type: 'DATETIME', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_proxies_status', columns: ['is_active', 'is_expired'] },
      { name: 'idx_proxies_host_port', columns: ['host', 'port'] },
      { name: 'idx_proxies_status_expires', columns: ['status', 'expires_at'] },
      { name: 'idx_proxies_external_id', columns: ['external_id'] },
      { name: 'idx_proxies_tier_status', columns: ['tier', 'status'] }
    ]
  },

  accounts: {
    tableName: 'accounts',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      user_id: { type: 'VARCHAR(50)', null: true },
      username: { type: 'VARCHAR(100)', notNull: true },
      password: { type: 'VARCHAR(1024)', notNull: true, default: "''" },
      server_id: { type: 'TINYINT', notNull: true, default: 0 },
      server_name: { type: 'VARCHAR(50)', notNull: true, default: "'Hoàn Mỹ'" },
      file_id: { type: 'VARCHAR(50)', notNull: true },
      proxy_id: { type: 'VARCHAR(50)', null: true },
      note: { type: 'TEXT', null: true },
      ip_slot: { type: 'INT', notNull: true, default: 1 },
      is_emergency_slot: { type: 'BOOLEAN', notNull: true, default: 0 },
      app_id: { type: 'VARCHAR(100)', null: true },
      target_coins: { type: 'BIGINT', notNull: true, default: 0 },
      up_days: { type: 'INT', notNull: true, default: 0 },
      pending_reset: { type: 'BOOLEAN', notNull: true, default: 0 },
      rental_expires_at: { type: 'DATETIME', null: true },
      rental_plan: { type: 'VARCHAR(50)', null: true },
      effective_price_month: { type: 'BIGINT', null: true },
      farm_settings: { type: 'JSON', null: true },
      diamond_settings: { type: 'JSON', null: true },
      fish_settings: { type: 'JSON', null: true },
      sell_ore_settings: { type: 'JSON', null: true },
      session_started_at: { type: 'DATETIME', null: true },
      deleted_at: { type: 'DATETIME', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_accounts_user_id', columns: ['user_id'] },
      { name: 'idx_accounts_file_id', columns: ['file_id'] },
      { name: 'idx_accounts_proxy_id', columns: ['proxy_id'] },
      { name: 'idx_accounts_server_id', columns: ['server_id'] },
      { name: 'idx_accounts_username', columns: ['username'] },
      { name: 'idx_accounts_username_deleted', columns: ['username', 'deleted_at'] },
      { name: 'idx_accounts_file_server', columns: ['file_id', 'server_id'] },
      { name: 'idx_accounts_rental_expires', columns: ['rental_expires_at'] },
      { name: 'idx_accounts_user_created', columns: ['user_id', 'created_at'] },
      { name: 'idx_accounts_user_server', columns: ['user_id', 'server_id'] },
      { name: 'idx_accounts_deleted_expires', columns: ['deleted_at', 'rental_expires_at'] },
      { name: 'idx_accounts_proxy_deleted', columns: ['proxy_id', 'deleted_at'] }
    ],
    foreignKeys: [
      { name: 'fk_accounts_user', column: 'user_id', refTable: 'users', refColumn: 'id', onDelete: 'SET NULL' },
      { name: 'fk_accounts_file', column: 'file_id', refTable: 'bot_files', refColumn: 'id', onDelete: 'RESTRICT' },
      { name: 'fk_accounts_proxy', column: 'proxy_id', refTable: 'proxies', refColumn: 'id', onDelete: 'SET NULL' }
    ]
  },

  transactions: {
    tableName: 'transactions',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      user_id: { type: 'VARCHAR(50)', notNull: true },
      account_id: { type: 'VARCHAR(50)', null: true },
      actor_id: { type: 'VARCHAR(50)', null: true },
      order_code: { type: 'BIGINT', null: true },
      type: { type: "ENUM('TOPUP', 'RENTAL', 'RENEWAL', 'REFUND', 'ADMIN_CREDIT', 'ADMIN_DEBIT')", notNull: true, default: "'TOPUP'" },
      amount: { type: 'BIGINT', notNull: true, default: 0 },
      cash_amount: { type: 'BIGINT', notNull: true, default: 0 },
      bonus_amount: { type: 'BIGINT', notNull: true, default: 0 },
      balance_before: { type: 'BIGINT', notNull: true, default: 0 },
      balance_after: { type: 'BIGINT', notNull: true, default: 0 },
      description: { type: 'TEXT', null: true },
      voucher_code: { type: 'VARCHAR(50)', null: true },
      show_admin_identity: { type: 'BOOLEAN', notNull: true, default: 0 },
      idempotency_key: { type: 'VARCHAR(100)', null: true },
      status: { type: "ENUM('SUCCESS', 'PENDING', 'FAILED', 'CANCELLED')", notNull: true, default: "'SUCCESS'" },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_transactions_user_id', columns: ['user_id'] },
      { name: 'uidx_transactions_order_code', columns: ['order_code'], unique: true },
      { name: 'uidx_transactions_idempotency_key', columns: ['idempotency_key'], unique: true },
      { name: 'idx_transactions_status', columns: ['status'] },
      { name: 'idx_transactions_type', columns: ['type'] },
      { name: 'idx_transactions_created_at', columns: ['created_at'] },
      { name: 'idx_transactions_user_created', columns: ['user_id', 'created_at'] },
      { name: 'idx_transactions_user_type', columns: ['user_id', 'type'] },
      { name: 'idx_transactions_user_voucher', columns: ['user_id', 'voucher_code'] },
      { name: 'idx_transactions_status_type_created', columns: ['status', 'type', 'created_at'] },
      { name: 'idx_transactions_account_id', columns: ['account_id'] },
      { name: 'idx_transactions_actor_id', columns: ['actor_id'] }
    ],
    foreignKeys: [
      { name: 'fk_transactions_user', column: 'user_id', refTable: 'users', refColumn: 'id', onDelete: 'RESTRICT' }
    ]
  },

  vouchers: {
    tableName: 'vouchers',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      code: { type: 'VARCHAR(50)', unique: true, notNull: true },
      description: { type: 'VARCHAR(255)', null: true },
      discount_percent: { type: 'INT', notNull: true, default: 0 },
      discount_amount: { type: 'BIGINT', notNull: true, default: 0 },
      max_discount_amount: { type: 'BIGINT', notNull: true, default: 0 },
      min_order: { type: 'BIGINT', notNull: true, default: 0 },
      applicable_plans: { type: 'VARCHAR(100)', null: true },
      applicable_actions: { type: "ENUM('ALL', 'RENTAL', 'RENEWAL')", notNull: true, default: "'ALL'" },
      min_duration_months: { type: 'INT', notNull: true, default: 1 },
      max_uses: { type: 'INT', notNull: true, default: 100 },
      max_uses_per_user: { type: 'INT', notNull: true, default: 1 },
      used_count: { type: 'INT', notNull: true, default: 0 },
      starts_at: { type: 'DATETIME', null: true },
      expires_at: { type: 'DATETIME', null: true },
      is_active: { type: 'BOOLEAN', notNull: true, default: 1 },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' },
      deleted_at: { type: 'DATETIME', null: true }
    },
    indexes: [
      { name: 'idx_vouchers_code', columns: ['code'] },
      { name: 'idx_vouchers_active', columns: ['is_active'] },
      { name: 'idx_vouchers_expires', columns: ['expires_at'] },
      { name: 'idx_vouchers_deleted_active', columns: ['deleted_at', 'is_active'] }
    ]
  },

  system_settings: {
    tableName: 'system_settings',
    columns: {
      setting_key: { type: 'VARCHAR(100)', primaryKey: true, notNull: true },
      setting_value: { type: 'LONGTEXT', notNull: true },
      description: { type: 'VARCHAR(255)', null: true },
      updated_at: { type: 'TIMESTAMP', default: 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' }
    },
    indexes: []
  },

  refresh_tokens: {
    tableName: 'refresh_tokens',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      user_id: { type: 'VARCHAR(50)', notNull: true },
      token_hash: { type: 'VARCHAR(64)', notNull: true },
      expires_at: { type: 'DATETIME', notNull: true },
      revoked_at: { type: 'DATETIME', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_refresh_tokens_user_id', columns: ['user_id'] },
      { name: 'idx_refresh_tokens_token_hash', columns: ['token_hash'] },
      { name: 'idx_refresh_tokens_expires_revoked', columns: ['expires_at', 'revoked_at'] }
    ],
    foreignKeys: [
      { name: 'fk_refresh_tokens_user', column: 'user_id', refTable: 'users', refColumn: 'id', onDelete: 'CASCADE' }
    ]
  },

  proxy_migration_logs: {
    tableName: 'proxy_migration_logs',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      account_id: { type: 'VARCHAR(50)', notNull: true },
      from_proxy_id: { type: 'VARCHAR(50)', notNull: true },
      to_proxy_id: { type: 'VARCHAR(50)', notNull: true },
      from_server_id: { type: 'TINYINT', notNull: true },
      to_server_id: { type: 'TINYINT', notNull: true },
      is_emergency: { type: 'BOOLEAN', notNull: true, default: 0 },
      reason: { type: 'VARCHAR(255)', notNull: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_pml_account', columns: ['account_id'] },
      { name: 'idx_pml_created', columns: ['created_at'] },
      { name: 'idx_pml_reason_created', columns: ['reason', 'created_at'] }
    ]
  },

  audit_logs: {
    tableName: 'audit_logs',
    columns: {
      id: { type: 'VARCHAR(50)', primaryKey: true, notNull: true },
      actor_id: { type: 'VARCHAR(50)', null: true },
      actor_email: { type: 'VARCHAR(150)', null: true },
      actor_role: { type: 'VARCHAR(30)', null: true },
      action: { type: 'VARCHAR(100)', notNull: true },
      target_type: { type: 'VARCHAR(50)', null: true },
      target_id: { type: 'VARCHAR(100)', null: true },
      before_state: { type: 'JSON', null: true },
      after_state: { type: 'JSON', null: true },
      metadata: { type: 'JSON', null: true },
      ip_address: { type: 'VARCHAR(64)', null: true },
      created_at: { type: 'TIMESTAMP', notNull: true, default: 'CURRENT_TIMESTAMP' }
    },
    indexes: [
      { name: 'idx_audit_logs_actor_created', columns: ['actor_id', 'created_at'] },
      { name: 'idx_audit_logs_action_created', columns: ['action', 'created_at'] },
      { name: 'idx_audit_logs_target', columns: ['target_type', 'target_id'] }
    ]
  }
};


module.exports = {
  TABLES
};
