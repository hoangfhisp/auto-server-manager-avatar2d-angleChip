const IProxyMigrationLogRepository = require('../../../domain/repositories/IProxyMigrationLogRepository');
const ProxyMigrationLog = require('../../../domain/entities/ProxyMigrationLog');
const { proxyMigrationLogs } = require('../../database/drizzleSchema');
const { eq, and, like, gte, lte, desc, sql } = require('drizzle-orm');

function parseUtc7DateBound(value, isEndOfDay = false) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const suffix = isEndOfDay ? 'T23:59:59.999+07:00' : 'T00:00:00.000+07:00';
    const d = new Date(`${raw}${suffix}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * MySqlProxyMigrationLogRepository (Infrastructure Layer - Adapter)
 * Persists and queries proxy_migration_logs via Drizzle ORM.
 */
class MySqlProxyMigrationLogRepository extends IProxyMigrationLogRepository {
  constructor(dbPool, drizzleDb = null) {
    super();
    this.dbPool = dbPool;
    this.drizzleDb = drizzleDb;
  }

  _getDb(connection = null) {
    if (this.drizzleDb) {
      return this.drizzleDb.getDb(connection);
    }
    const { drizzle } = require('drizzle-orm/mysql2');
    const schema = require('../../database/drizzleSchema');
    return drizzle(connection || this.dbPool.getPool(), { schema, mode: 'default' });
  }

  _mapRowToEntity(row) {
    if (!row) return null;
    return new ProxyMigrationLog({
      id: row.id,
      accountId: row.accountId ?? row.account_id,
      fromProxyId: row.fromProxyId ?? row.from_proxy_id ?? '',
      toProxyId: row.toProxyId ?? row.to_proxy_id ?? '',
      fromServerId: row.fromServerId ?? row.from_server_id ?? 0,
      toServerId: row.toServerId ?? row.to_server_id ?? 0,
      isEmergency: Boolean(row.isEmergency ?? row.is_emergency ?? false),
      reason: row.reason ?? '',
      createdAt: row.createdAt ?? row.created_at ?? null
    });
  }

  async save(entry, connection = null) {
    const entity = entry instanceof ProxyMigrationLog ? entry : new ProxyMigrationLog(entry);
    entity.validate();

    const db = this._getDb(connection);
    await db.insert(proxyMigrationLogs).values({
      id: entity.id,
      accountId: entity.accountId,
      fromProxyId: entity.fromProxyId,
      toProxyId: entity.toProxyId,
      fromServerId: entity.fromServerId,
      toServerId: entity.toServerId,
      isEmergency: Boolean(entity.isEmergency),
      reason: entity.reason,
      createdAt: entity.createdAt || new Date()
    });

    return entity;
  }

  async query({
    page = 1,
    limit = 20,
    reason = '',
    accountId = '',
    from = '',
    to = ''
  } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (p - 1) * l;

    const conditions = [];
    if (accountId) conditions.push(eq(proxyMigrationLogs.accountId, String(accountId).trim()));
    if (reason) conditions.push(like(proxyMigrationLogs.reason, `%${String(reason).trim()}%`));

    const fromDate = parseUtc7DateBound(from, false);
    if (fromDate) conditions.push(gte(proxyMigrationLogs.createdAt, fromDate));

    const toDate = parseUtc7DateBound(to, true);
    if (toDate) conditions.push(lte(proxyMigrationLogs.createdAt, toDate));

    const db = this._getDb();
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const countQuery = db.select({ total: sql`COUNT(*)` }).from(proxyMigrationLogs);
    const [countRow] = whereClause ? await countQuery.where(whereClause) : await countQuery;
    const total = countRow ? Number(countRow.total) : 0;

    const dataQuery = db.select().from(proxyMigrationLogs);
    const rows = await (whereClause ? dataQuery.where(whereClause) : dataQuery)
      .orderBy(desc(proxyMigrationLogs.createdAt))
      .limit(l)
      .offset(offset);

    return {
      items: rows.map((r) => this._mapRowToEntity(r).toPublicJson()),
      total,
      page: p,
      limit: l
    };
  }
}

module.exports = MySqlProxyMigrationLogRepository;
