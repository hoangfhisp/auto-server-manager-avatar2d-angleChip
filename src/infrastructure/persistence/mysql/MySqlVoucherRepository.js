const IVoucherRepository = require('../../../domain/repositories/IVoucherRepository');
const Voucher = require('../../../domain/entities/Voucher');
const { vouchers } = require('../../database/drizzleSchema');
const { eq, desc, sql, and, lt, isNull, or, gt, lte } = require('drizzle-orm');

/**
 * MySqlVoucherRepository (Infrastructure Layer - Adapter)
 * Persists and validates promotional vouchers in MySQL.
 */
class MySqlVoucherRepository extends IVoucherRepository {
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
    return new Voucher({
      id: row.id,
      code: row.code,
      description: row.description !== undefined ? row.description : null,
      discountPercent: row.discountPercent !== undefined ? row.discountPercent : row.discount_percent,
      discountAmount: row.discountAmount !== undefined ? row.discountAmount : row.discount_amount,
      maxDiscountAmount: row.maxDiscountAmount !== undefined ? row.maxDiscountAmount : (row.max_discount_amount || 0),
      minOrder: row.minOrder !== undefined ? row.minOrder : row.min_order,
      applicablePlans: row.applicablePlans !== undefined ? row.applicablePlans : row.applicable_plans,
      applicableActions: row.applicableActions !== undefined ? row.applicableActions : (row.applicable_actions || 'ALL'),
      minDurationMonths: row.minDurationMonths !== undefined ? row.minDurationMonths : (row.min_duration_months || 1),
      maxUses: row.maxUses !== undefined ? row.maxUses : row.max_uses,
      maxUsesPerUser: row.maxUsesPerUser !== undefined ? row.maxUsesPerUser : (row.max_uses_per_user || 1),
      usedCount: row.usedCount !== undefined ? row.usedCount : row.used_count,
      startsAt: row.startsAt !== undefined ? row.startsAt : row.starts_at,
      expiresAt: row.expiresAt !== undefined ? row.expiresAt : row.expires_at,
      isActive: Boolean(row.isActive !== undefined ? row.isActive : row.is_active),
      createdAt: row.createdAt !== undefined ? row.createdAt : row.created_at,
      updatedAt: row.updatedAt !== undefined ? row.updatedAt : row.updated_at,
      deletedAt: row.deletedAt !== undefined ? row.deletedAt : row.deleted_at
    });
  }

  async findByCode(code, includeDeleted = false, connection = null) {
    if (!code) return null;
    const cleanCode = String(code).trim().toUpperCase();
    const db = this._getDb(connection);
    const conditions = [eq(vouchers.code, cleanCode)];
    if (!includeDeleted) {
      conditions.push(isNull(vouchers.deletedAt));
    }
    const [row] = await db.select().from(vouchers).where(and(...conditions)).limit(1);
    return this._mapRowToEntity(row);
  }

  async incrementUsedCount(code, connection = null) {
    const cleanCode = String(code).trim().toUpperCase();
    const db = this._getDb(connection);
    await db
      .update(vouchers)
      .set({
        usedCount: sql`${vouchers.usedCount} + 1`
      })
      .where(eq(vouchers.code, cleanCode));
    return true;
  }

  async incrementUsedCountAtomic(code, connection = null) {
    if (!code) return false;
    const cleanCode = String(code).trim().toUpperCase();
    const db = this._getDb(connection);
    const [result] = await db
      .update(vouchers)
      .set({
        usedCount: sql`${vouchers.usedCount} + 1`
      })
      .where(
        and(
          eq(vouchers.code, cleanCode),
          lt(vouchers.usedCount, vouchers.maxUses),
          eq(vouchers.isActive, true),
          isNull(vouchers.deletedAt),
          or(isNull(vouchers.startsAt), lte(vouchers.startsAt, new Date())),
          or(isNull(vouchers.expiresAt), gt(vouchers.expiresAt, new Date()))
        )
      );
    return Boolean(result && result.affectedRows > 0);
  }

  async findAll(includeDeleted = false) {
    const db = this._getDb();
    let query = db.select().from(vouchers);
    if (!includeDeleted) {
      query = query.where(isNull(vouchers.deletedAt));
    }
    const rows = await query.orderBy(desc(vouchers.createdAt));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async countActive() {
    const db = this._getDb();
    const [row] = await db
      .select({ total: sql`COUNT(*)` })
      .from(vouchers)
      .where(isNull(vouchers.deletedAt));
    return Number(row?.total || 0);
  }

  async save(voucher, connection = null) {
    const entity = voucher instanceof Voucher ? voucher : new Voucher(voucher);
    entity.validate();

    const db = this._getDb(connection);
    const values = {
      id: entity.id,
      code: entity.code,
      description: entity.description,
      discountPercent: entity.discountPercent,
      discountAmount: entity.discountAmount,
      maxDiscountAmount: entity.maxDiscountAmount,
      minOrder: entity.minOrder,
      applicablePlans: entity.applicablePlans,
      applicableActions: entity.applicableActions,
      minDurationMonths: entity.minDurationMonths,
      maxUses: entity.maxUses,
      maxUsesPerUser: entity.maxUsesPerUser,
      usedCount: entity.usedCount,
      startsAt: entity.startsAt ? new Date(entity.startsAt) : null,
      expiresAt: entity.expiresAt ? new Date(entity.expiresAt) : null,
      isActive: entity.isActive,
      deletedAt: entity.deletedAt ? new Date(entity.deletedAt) : null
    };

    await db.insert(vouchers).values(values).onDuplicateKeyUpdate({
      set: values
    });

    return entity;
  }

  async softArchive(code, connection = null) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return false;
    const db = this._getDb(connection);
    const [result] = await db
      .update(vouchers)
      .set({
        isActive: false,
        deletedAt: new Date()
      })
      .where(eq(vouchers.code, cleanCode));
    return Boolean(result && result.affectedRows > 0);
  }

  async delete(code, connection = null) {
    const cleanCode = String(code).trim().toUpperCase();
    const db = this._getDb(connection);
    await db.delete(vouchers).where(eq(vouchers.code, cleanCode));
    return true;
  }
}

module.exports = MySqlVoucherRepository;
