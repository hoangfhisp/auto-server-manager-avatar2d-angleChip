const IAuditLogRepository = require('../../../domain/repositories/IAuditLogRepository');
const AuditLog = require('../../../domain/entities/AuditLog');
const { auditLogs } = require('../../database/drizzleSchema');
const { eq, and, or, like, gte, lte, desc, sql } = require('drizzle-orm');

/**
 * Parse a YYYY-MM-DD or ISO timestamp bound in UTC+7 (Asia/Ho_Chi_Minh) to a UTC Date.
 */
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
 * MySqlAuditLogRepository (Infrastructure Layer - Adapter)
 * Strictly append-only MySQL repository for audit_logs (NO update or delete methods).
 */
class MySqlAuditLogRepository extends IAuditLogRepository {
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

  _parseJsonField(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'object') return val;
    try {
      return JSON.parse(val);
    } catch (e) {
      return null;
    }
  }

  _mapRowToEntity(row) {
    if (!row) return null;
    return new AuditLog({
      id: row.id,
      actorId: row.actorId ?? row.actor_id ?? null,
      actorEmail: row.actorEmail ?? row.actor_email ?? null,
      actorRole: row.actorRole ?? row.actor_role ?? null,
      action: row.action,
      targetType: row.targetType ?? row.target_type ?? null,
      targetId: row.targetId ?? row.target_id ?? null,
      beforeState: this._parseJsonField(row.beforeState ?? row.before_state),
      afterState: this._parseJsonField(row.afterState ?? row.after_state),
      metadata: this._parseJsonField(row.metadata),
      ipAddress: row.ipAddress ?? row.ip_address ?? null,
      createdAt: row.createdAt ?? row.created_at ?? null
    });
  }

  async save(entry, connection = null) {
    const entity = entry instanceof AuditLog ? entry : new AuditLog(entry);
    entity.validate();

    const db = this._getDb(connection);
    await db.insert(auditLogs).values({
      id: entity.id,
      actorId: entity.actorId,
      actorEmail: entity.actorEmail,
      actorRole: entity.actorRole,
      action: entity.action,
      targetType: entity.targetType,
      targetId: entity.targetId,
      beforeState: entity.beforeState !== null ? AuditLog.redactSensitiveData(entity.beforeState) : null,
      afterState: entity.afterState !== null ? AuditLog.redactSensitiveData(entity.afterState) : null,
      metadata: entity.metadata !== null ? AuditLog.redactSensitiveData(entity.metadata) : null,
      ipAddress: entity.ipAddress,
      createdAt: entity.createdAt || new Date()
    });

    return entity;
  }

  async findById(id, connection = null) {
    if (!id) return null;
    const db = this._getDb(connection);
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.id, id))
      .limit(1);
    return rows.length > 0 ? this._mapRowToEntity(rows[0]) : null;
  }

  async query({
    page = 1,
    limit = 20,
    action = '',
    actorId = '',
    targetType = '',
    targetId = '',
    from = '',
    to = '',
    search = ''
  } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (p - 1) * l;

    const conditions = [];
    if (action) conditions.push(eq(auditLogs.action, String(action).trim()));
    if (actorId) conditions.push(eq(auditLogs.actorId, String(actorId).trim()));
    if (targetType) conditions.push(eq(auditLogs.targetType, String(targetType).trim()));
    if (targetId) conditions.push(eq(auditLogs.targetId, String(targetId).trim()));

    const fromDate = parseUtc7DateBound(from, false);
    if (fromDate) conditions.push(gte(auditLogs.createdAt, fromDate));

    const toDate = parseUtc7DateBound(to, true);
    if (toDate) conditions.push(lte(auditLogs.createdAt, toDate));

    if (search) {
      const kw = `%${String(search).trim()}%`;
      conditions.push(
        or(
          like(auditLogs.action, kw),
          like(auditLogs.actorEmail, kw),
          like(auditLogs.targetType, kw),
          like(auditLogs.targetId, kw),
          sql`CAST(${auditLogs.metadata} AS CHAR) LIKE ${kw}`
        )
      );
    }

    const db = this._getDb();
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const countQuery = db.select({ total: sql`COUNT(*)` }).from(auditLogs);
    const [countRow] = whereClause ? await countQuery.where(whereClause) : await countQuery;
    const total = countRow ? Number(countRow.total) : 0;

    const dataQuery = db.select().from(auditLogs);
    const rows = await (whereClause ? dataQuery.where(whereClause) : dataQuery)
      .orderBy(desc(auditLogs.createdAt))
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

module.exports = MySqlAuditLogRepository;
