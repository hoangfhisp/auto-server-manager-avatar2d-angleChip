const {
  mysqlTable,
  varchar,
  text,
  longtext,
  int,
  tinyint,
  bigint,
  boolean,
  timestamp,
  datetime,
  mysqlEnum,
  json,
  index,
  uniqueIndex,
  foreignKey
} = require('drizzle-orm/mysql-core');
const { relations } = require('drizzle-orm');

/**
 * Drizzle ORM Schema (Code-First Table Definitions)
 * True Code-First Entity definitions for MySQL database.
 * Auto-synced with Drizzle Kit push and type-safe query builders.
 */

// 1. Users Table
const users = mysqlTable('users', {
  id: varchar('id', { length: 50 }).primaryKey(),
  email: varchar('email', { length: 150 }).notNull().unique(),
  password: varchar('password', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 20 }).unique(),
  role: mysqlEnum('role', ['USER', 'ADMIN']).notNull().default('USER'),
  status: mysqlEnum('status', ['ACTIVE', 'INACTIVE', 'BANNED']).notNull().default('ACTIVE'),
  balance: bigint('balance', { mode: 'number' }).notNull().default(0),
  tokenVersion: int('token_version').notNull().default(1),
  lastLoginAt: datetime('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
}, (table) => [
  index('idx_users_email').on(table.email),
  index('idx_users_phone').on(table.phone),
  index('idx_users_role').on(table.role),
  index('idx_users_status').on(table.status),
  index('idx_users_role_status').on(table.role, table.status),
  index('idx_users_created_at').on(table.createdAt)
]);

// 2. Bot Files Table
const botFiles = mysqlTable('bot_files', {
  id: varchar('id', { length: 50 }).primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  gameJar: varchar('game_jar', { length: 150 }).notNull().default('avatar_fish_build40.jar'),
  modType: mysqlEnum('mod_type', ['UPXU', 'FISH', 'CHIPMIX']).notNull().default('UPXU'),
  appId: varchar('app_id', { length: 100 }).notNull(),
  maxAccounts: int('max_accounts').notNull().default(6),
  isDefault: boolean('is_default').notNull().default(false),
  proxyConfig: json('proxy_config'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
}, (table) => [
  index('idx_bot_files_mod_type').on(table.modType),
  index('idx_bot_files_is_default').on(table.isDefault)
]);

// 3. Proxies Table
const proxies = mysqlTable('proxies', {
  id: varchar('id', { length: 50 }).primaryKey(),
  externalId: varchar('external_id', { length: 50 }),
  provider: mysqlEnum('provider', ['PROXY_VN', 'MANUAL']).notNull().default('PROXY_VN'),
  proxyCategory: varchar('proxy_category', { length: 30 }).notNull().default('DatacenterA'),
  name: varchar('name', { length: 150 }).notNull(),
  host: varchar('host', { length: 150 }).notNull(),
  port: int('port').notNull(),
  username: varchar('username', { length: 100 }).notNull().default(''),
  password: varchar('password', { length: 1024 }).notNull().default(''),
  type: mysqlEnum('type', ['SOCKS5', 'HTTP']).notNull().default('SOCKS5'),
  tier: mysqlEnum('tier', ['CORE', 'DYNAMIC']).notNull().default('DYNAMIC'),
  status: mysqlEnum('status', ['ACTIVE', 'DRAINING', 'EXPIRED']).notNull().default('ACTIVE'),
  maxSlots: int('max_slots').notNull().default(6),
  expiresAt: datetime('expires_at'),
  isActive: boolean('is_active').notNull().default(true),
  isExpired: boolean('is_expired').notNull().default(false),
  latencyMs: int('latency_ms'),
  failCount: int('fail_count').notNull().default(0),
  lastChecked: datetime('last_checked'),
  lastRotatedAt: datetime('last_rotated_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
}, (table) => [
  index('idx_proxies_status').on(table.isActive, table.isExpired),
  index('idx_proxies_host_port').on(table.host, table.port),
  index('idx_proxies_status_expires').on(table.status, table.expiresAt),
  index('idx_proxies_external_id').on(table.externalId),
  index('idx_proxies_tier_status').on(table.tier, table.status)
]);

// 4. Accounts Table
const accounts = mysqlTable('accounts', {
  id: varchar('id', { length: 50 }).primaryKey(),
  userId: varchar('user_id', { length: 50 }),
  username: varchar('username', { length: 100 }).notNull(),
  password: varchar('password', { length: 1024 }).notNull().default(''),
  serverId: tinyint('server_id').notNull().default(0),
  serverName: varchar('server_name', { length: 50 }).notNull().default('Hoàn Mỹ'),
  fileId: varchar('file_id', { length: 50 }).notNull(),
  proxyId: varchar('proxy_id', { length: 50 }),
  note: text('note'),
  ipSlot: int('ip_slot').notNull().default(1),
  isEmergencySlot: boolean('is_emergency_slot').notNull().default(false),
  appId: varchar('app_id', { length: 100 }),
  targetCoins: bigint('target_coins', { mode: 'number' }).notNull().default(0),
  upDays: int('up_days').notNull().default(0),
  pendingReset: boolean('pending_reset').notNull().default(false),
  rentalExpiresAt: datetime('rental_expires_at'),
  rentalPlan: varchar('rental_plan', { length: 50 }),
  effectivePriceMonth: bigint('effective_price_month', { mode: 'number' }),
  farmSettings: json('farm_settings'),
  diamondSettings: json('diamond_settings'),
  fishSettings: json('fish_settings'),
  sellOreSettings: json('sell_ore_settings'),
  sessionStartedAt: datetime('session_started_at'),
  deletedAt: datetime('deleted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
}, (table) => [
  index('idx_accounts_user_id').on(table.userId),
  index('idx_accounts_file_id').on(table.fileId),
  index('idx_accounts_proxy_id').on(table.proxyId),
  index('idx_accounts_server_id').on(table.serverId),
  index('idx_accounts_username').on(table.username),
  index('idx_accounts_username_deleted').on(table.username, table.deletedAt),
  index('idx_accounts_file_server').on(table.fileId, table.serverId),
  index('idx_accounts_rental_expires').on(table.rentalExpiresAt),
  index('idx_accounts_user_created').on(table.userId, table.createdAt),
  index('idx_accounts_user_server').on(table.userId, table.serverId),
  index('idx_accounts_deleted_expires').on(table.deletedAt, table.rentalExpiresAt),
  index('idx_accounts_proxy_deleted').on(table.proxyId, table.deletedAt),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'fk_accounts_user' }).onDelete('set null'),
  foreignKey({ columns: [table.fileId], foreignColumns: [botFiles.id], name: 'fk_accounts_file' }).onDelete('restrict'),
  foreignKey({ columns: [table.proxyId], foreignColumns: [proxies.id], name: 'fk_accounts_proxy' }).onDelete('set null')
]);

// 5. Transactions Table
const transactions = mysqlTable('transactions', {
  id: varchar('id', { length: 50 }).primaryKey(),
  userId: varchar('user_id', { length: 50 }).notNull(),
  accountId: varchar('account_id', { length: 50 }),
  actorId: varchar('actor_id', { length: 50 }),
  orderCode: bigint('order_code', { mode: 'number' }),
  type: mysqlEnum('type', ['TOPUP', 'RENTAL', 'RENEWAL', 'REFUND', 'ADMIN_CREDIT', 'ADMIN_DEBIT']).notNull().default('TOPUP'),
  amount: bigint('amount', { mode: 'number' }).notNull().default(0),
  cashAmount: bigint('cash_amount', { mode: 'number' }).notNull().default(0),
  bonusAmount: bigint('bonus_amount', { mode: 'number' }).notNull().default(0),
  balanceBefore: bigint('balance_before', { mode: 'number' }).notNull().default(0),
  balanceAfter: bigint('balance_after', { mode: 'number' }).notNull().default(0),
  description: text('description'),
  voucherCode: varchar('voucher_code', { length: 50 }),
  showAdminIdentity: boolean('show_admin_identity').notNull().default(false),
  idempotencyKey: varchar('idempotency_key', { length: 100 }),
  status: mysqlEnum('status', ['SUCCESS', 'PENDING', 'FAILED', 'CANCELLED']).notNull().default('SUCCESS'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
}, (table) => [
  index('idx_transactions_user_id').on(table.userId),
  uniqueIndex('uidx_transactions_order_code').on(table.orderCode),
  uniqueIndex('uidx_transactions_idempotency_key').on(table.idempotencyKey),
  index('idx_transactions_status').on(table.status),
  index('idx_transactions_type').on(table.type),
  index('idx_transactions_created_at').on(table.createdAt),
  index('idx_transactions_user_created').on(table.userId, table.createdAt),
  index('idx_transactions_user_type').on(table.userId, table.type),
  index('idx_transactions_user_voucher').on(table.userId, table.voucherCode),
  index('idx_transactions_status_type_created').on(table.status, table.type, table.createdAt),
  index('idx_transactions_account_id').on(table.accountId),
  index('idx_transactions_actor_id').on(table.actorId),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'fk_transactions_user' }).onDelete('restrict')
]);

// 6. Vouchers Table
const vouchers = mysqlTable('vouchers', {
  id: varchar('id', { length: 50 }).primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  description: varchar('description', { length: 255 }),
  discountPercent: int('discount_percent').notNull().default(0),
  discountAmount: bigint('discount_amount', { mode: 'number' }).notNull().default(0),
  maxDiscountAmount: bigint('max_discount_amount', { mode: 'number' }).notNull().default(0),
  minOrder: bigint('min_order', { mode: 'number' }).notNull().default(0),
  applicablePlans: varchar('applicable_plans', { length: 100 }),
  applicableActions: mysqlEnum('applicable_actions', ['ALL', 'RENTAL', 'RENEWAL']).notNull().default('ALL'),
  minDurationMonths: int('min_duration_months').notNull().default(1),
  maxUses: int('max_uses').notNull().default(100),
  maxUsesPerUser: int('max_uses_per_user').notNull().default(1),
  usedCount: int('used_count').notNull().default(0),
  startsAt: datetime('starts_at'),
  expiresAt: datetime('expires_at'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow(),
  deletedAt: datetime('deleted_at')
}, (table) => [
  index('idx_vouchers_code').on(table.code),
  index('idx_vouchers_active').on(table.isActive),
  index('idx_vouchers_expires').on(table.expiresAt),
  index('idx_vouchers_deleted_active').on(table.deletedAt, table.isActive)
]);

// 7. System Settings Table
const systemSettings = mysqlTable('system_settings', {
  settingKey: varchar('setting_key', { length: 100 }).primaryKey(),
  settingValue: longtext('setting_value').notNull(),
  description: varchar('description', { length: 255 }),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow()
});

// 8. Refresh Tokens Table (Secure Session & Token Rotation Store)
const refreshTokens = mysqlTable('refresh_tokens', {
  id: varchar('id', { length: 50 }).primaryKey(),
  userId: varchar('user_id', { length: 50 }).notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  expiresAt: datetime('expires_at').notNull(),
  revokedAt: datetime('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull()
}, (table) => [
  index('idx_refresh_tokens_user_id').on(table.userId),
  index('idx_refresh_tokens_token_hash').on(table.tokenHash),
  index('idx_refresh_tokens_expires_revoked').on(table.expiresAt, table.revokedAt),
  foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: 'fk_refresh_tokens_user' }).onDelete('cascade')
]);

// Relations Definitions
const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  transactions: many(transactions),
  refreshTokens: many(refreshTokens)
}));

const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, {
    fields: [transactions.userId],
    references: [users.id]
  })
}));

const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, {
    fields: [refreshTokens.userId],
    references: [users.id]
  })
}));

const botFilesRelations = relations(botFiles, ({ many }) => ({
  accounts: many(accounts)
}));

const proxiesRelations = relations(proxies, ({ many }) => ({
  accounts: many(accounts)
}));

const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id]
  }),
  botFile: one(botFiles, {
    fields: [accounts.fileId],
    references: [botFiles.id]
  }),
  proxy: one(proxies, {
    fields: [accounts.proxyId],
    references: [proxies.id]
  })
}));

const proxyMigrationLogs = mysqlTable('proxy_migration_logs', {
  id: varchar('id', { length: 50 }).primaryKey(),
  accountId: varchar('account_id', { length: 50 }).notNull(),
  fromProxyId: varchar('from_proxy_id', { length: 50 }).notNull(),
  toProxyId: varchar('to_proxy_id', { length: 50 }).notNull(),
  fromServerId: tinyint('from_server_id').notNull(),
  toServerId: tinyint('to_server_id').notNull(),
  isEmergency: boolean('is_emergency').notNull().default(false),
  reason: varchar('reason', { length: 255 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull()
}, (table) => [
  index('idx_pml_account').on(table.accountId),
  index('idx_pml_created').on(table.createdAt),
  index('idx_pml_reason_created').on(table.reason, table.createdAt)
]);

// 10. Audit Logs Table (Append-Only Admin & Security Audit Trail)
const auditLogs = mysqlTable('audit_logs', {
  id: varchar('id', { length: 50 }).primaryKey(),
  actorId: varchar('actor_id', { length: 50 }),
  actorEmail: varchar('actor_email', { length: 150 }),
  actorRole: varchar('actor_role', { length: 30 }),
  action: varchar('action', { length: 100 }).notNull(),
  targetType: varchar('target_type', { length: 50 }),
  targetId: varchar('target_id', { length: 100 }),
  beforeState: json('before_state'),
  afterState: json('after_state'),
  metadata: json('metadata'),
  ipAddress: varchar('ip_address', { length: 64 }),
  createdAt: timestamp('created_at').defaultNow().notNull()
}, (table) => [
  index('idx_audit_logs_actor_created').on(table.actorId, table.createdAt),
  index('idx_audit_logs_action_created').on(table.action, table.createdAt),
  index('idx_audit_logs_target').on(table.targetType, table.targetId)
]);

module.exports = {
  users,
  botFiles,
  proxies,
  accounts,
  transactions,
  vouchers,
  systemSettings,
  refreshTokens,
  proxyMigrationLogs,
  auditLogs,
  usersRelations,
  transactionsRelations,
  refreshTokensRelations,
  botFilesRelations,
  proxiesRelations,
  accountsRelations
};

