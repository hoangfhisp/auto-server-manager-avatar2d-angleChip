const Transaction = require('../../../domain/entities/Transaction');
const { transactions } = require('../../database/drizzleSchema');
const { eq, desc, asc, and, sql, inArray, or, like, gte, lte, isNotNull } = require('drizzle-orm');
const { DateTimeUtil } = require('../../../shared/utils/dateTime');

/**
 * MySqlTransactionRepository (Infrastructure Layer - Adapter)
 * Persists and retrieves transactions from MySQL.
 */
class MySqlTransactionRepository {
  constructor(dbPool, drizzleDb = null) {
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
    return new Transaction({
      id: row.id,
      userId: row.userId,
      accountId: row.accountId ?? row.account_id ?? null,
      actorId: row.actorId ?? row.actor_id ?? null,
      orderCode: row.orderCode,
      type: row.type,
      amount: row.amount,
      cashAmount: row.cashAmount ?? row.cash_amount ?? 0,
      bonusAmount: row.bonusAmount ?? row.bonus_amount ?? 0,
      balanceBefore: row.balanceBefore,
      balanceAfter: row.balanceAfter,
      description: row.description,
      voucherCode: row.voucherCode,
      showAdminIdentity: Boolean(row.showAdminIdentity ?? row.show_admin_identity ?? false),
      idempotencyKey: row.idempotencyKey ?? row.idempotency_key ?? null,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt ?? row.updated_at ?? null
    });
  }

  async save(tx, connection = null) {
    const entity = tx instanceof Transaction ? tx : new Transaction(tx);
    entity.validate();

    const db = this._getDb(connection);
    const values = {
      id: entity.id,
      userId: entity.userId,
      accountId: entity.accountId,
      actorId: entity.actorId,
      orderCode: entity.orderCode,
      type: entity.type,
      amount: entity.amount,
      cashAmount: entity.cashAmount,
      bonusAmount: entity.bonusAmount,
      balanceBefore: entity.balanceBefore,
      balanceAfter: entity.balanceAfter,
      description: entity.description,
      voucherCode: entity.voucherCode,
      showAdminIdentity: Boolean(entity.showAdminIdentity),
      idempotencyKey: entity.idempotencyKey,
      status: entity.status,
      createdAt: entity.createdAt || new Date()
    };

    await db.insert(transactions).values(values);
    return entity;
  }

  async findById(id, connection = null) {
    if (!id) return null;
    const db = this._getDb(connection);
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, id))
      .limit(1);

    return rows.length > 0 ? this._mapRowToEntity(rows[0]) : null;
  }

  async findByOrderCode(orderCode, connection = null) {
    if (!orderCode) return null;
    const db = this._getDb(connection);
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.orderCode, Number(orderCode)))
      .limit(1);

    return rows.length > 0 ? this._mapRowToEntity(rows[0]) : null;
  }

  async findByIdempotencyKey(idempotencyKey, connection = null) {
    if (!idempotencyKey) return null;
    const cleanKey = String(idempotencyKey).trim();
    if (!cleanKey) return null;
    const db = this._getDb(connection);
    const rows = await db
      .select()
      .from(transactions)
      .where(eq(transactions.idempotencyKey, cleanKey))
      .limit(1);

    return rows.length > 0 ? this._mapRowToEntity(rows[0]) : null;
  }

  async update(id, updates = {}, connection = null) {
    if (!id) return;
    const db = this._getDb(connection);
    const updateValues = {};
    if (updates.status !== undefined) updateValues.status = updates.status;
    if (updates.amount !== undefined) updateValues.amount = updates.amount;
    if (updates.cashAmount !== undefined) updateValues.cashAmount = updates.cashAmount;
    if (updates.bonusAmount !== undefined) updateValues.bonusAmount = updates.bonusAmount;
    if (updates.balanceBefore !== undefined) updateValues.balanceBefore = updates.balanceBefore;
    if (updates.balanceAfter !== undefined) updateValues.balanceAfter = updates.balanceAfter;
    if (updates.description !== undefined) updateValues.description = updates.description;
    if (updates.orderCode !== undefined) updateValues.orderCode = updates.orderCode;
    if (updates.accountId !== undefined) updateValues.accountId = updates.accountId;
    if (updates.actorId !== undefined) updateValues.actorId = updates.actorId;
    if (updates.showAdminIdentity !== undefined) updateValues.showAdminIdentity = Boolean(updates.showAdminIdentity);

    await db.update(transactions).set(updateValues).where(eq(transactions.id, id));
  }

  /**
   * Atomically claim a pending transaction and transition it to SUCCESS or CANCELLED.
   * Prevents race conditions and double crediting between Webhook and Redirect Verify.
   * Returns true if this operation successfully transitioned the transaction, false if already claimed.
   */
  async claimPendingTransaction(id, { status = 'SUCCESS', amount, cashAmount, bonusAmount, balanceBefore, balanceAfter, description }, connection = null) {
    if (!id) return false;
    const db = this._getDb(connection);

    const updateValues = { status };
    if (amount !== undefined) updateValues.amount = amount;
    if (cashAmount !== undefined) updateValues.cashAmount = cashAmount;
    if (bonusAmount !== undefined) updateValues.bonusAmount = bonusAmount;
    if (balanceBefore !== undefined) updateValues.balanceBefore = balanceBefore;
    if (balanceAfter !== undefined) updateValues.balanceAfter = balanceAfter;
    if (description !== undefined) updateValues.description = description;

    const [result] = await db
      .update(transactions)
      .set(updateValues)
      .where(and(eq(transactions.id, id), eq(transactions.status, 'PENDING')));

    return Boolean(result && result.affectedRows > 0);
  }

  async findOldestPendingPayOsOrder(connection = null) {
    const db = this._getDb(connection);
    const rows = await db
      .select()
      .from(transactions)
      .where(and(
        eq(transactions.type, 'TOPUP'),
        eq(transactions.status, 'PENDING'),
        isNotNull(transactions.orderCode)
      ))
      .orderBy(asc(transactions.createdAt))
      .limit(1);
    return rows.length > 0 ? this._mapRowToEntity(rows[0]) : null;
  }

  async findStalePendingPayOsOrders(cutoffDate, limit = 500, connection = null) {
    const db = this._getDb(connection);
    const safeLimit = Math.max(1, Math.min(1000, parseInt(limit, 10) || 500));
    const cutoff = cutoffDate instanceof Date ? cutoffDate : new Date(cutoffDate);
    const rows = await db
      .select()
      .from(transactions)
      .where(and(
        eq(transactions.type, 'TOPUP'),
        eq(transactions.status, 'PENDING'),
        isNotNull(transactions.orderCode),
        lte(transactions.createdAt, cutoff)
      ))
      .orderBy(asc(transactions.createdAt))
      .limit(safeLimit);
    return rows.map((r) => this._mapRowToEntity(r));
  }

  async findByUserId(userId, optionsOrLimit = 15, offset = 0) {
    if (!userId) return [];
    const db = this._getDb();

    let limit = 15;
    let finalOffset = 0;
    let types = null;

    if (typeof optionsOrLimit === 'object' && optionsOrLimit !== null) {
      limit = Math.max(1, parseInt(optionsOrLimit.limit || '15', 10));
      finalOffset = Math.max(0, parseInt(optionsOrLimit.offset || '0', 10));
      types = optionsOrLimit.types;
    } else {
      limit = Math.max(1, parseInt(optionsOrLimit || '15', 10));
      finalOffset = Math.max(0, parseInt(offset || '0', 10));
    }

    const conditions = [eq(transactions.userId, userId)];
    if (Array.isArray(types) && types.length > 0) {
      conditions.push(inArray(transactions.type, types));
    }

    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(finalOffset);

    return rows.map(r => this._mapRowToEntity(r));
  }

  async countByUserId(userId, types = null) {
    if (!userId) return 0;
    const db = this._getDb();

    const conditions = [eq(transactions.userId, userId)];
    if (Array.isArray(types) && types.length > 0) {
      conditions.push(inArray(transactions.type, types));
    }

    const [row] = await db
      .select({ total: sql`COUNT(*)` })
      .from(transactions)
      .where(and(...conditions));

    return row ? Number(row.total) : 0;
  }

  async findAll(limit = 100, offset = 0) {
    const db = this._getDb();
    const rows = await db
      .select()
      .from(transactions)
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(offset);

    return rows.map(r => this._mapRowToEntity(r));
  }

  _buildSearchConditions({ type = '', userId = '', status = '', search = '', from = '', to = '' } = {}) {
    const conditions = [];
    const cleanType = String(type || '').trim().toUpperCase();
    if (cleanType && cleanType !== 'ALL') {
      conditions.push(eq(transactions.type, cleanType));
    }
    const cleanUserId = String(userId || '').trim();
    if (cleanUserId) {
      conditions.push(eq(transactions.userId, cleanUserId));
    }
    const cleanStatus = String(status || '').trim().toUpperCase();
    if (cleanStatus && cleanStatus !== 'ALL') {
      conditions.push(eq(transactions.status, cleanStatus));
    }
    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      const kw = `%${cleanSearch}%`;
      conditions.push(
        or(
          like(transactions.id, kw),
          like(transactions.description, kw),
          like(transactions.voucherCode, kw),
          sql`CAST(${transactions.orderCode} AS CHAR) LIKE ${kw}`,
          sql`${transactions.userId} IN (SELECT id FROM users WHERE email LIKE ${kw} OR phone LIKE ${kw})`
        )
      );
    }
    if (from || to) {
      const { fromDate, toDate } = DateTimeUtil.parseUtc7Range({ from, to });
      if (fromDate) conditions.push(gte(transactions.createdAt, fromDate));
      if (toDate) conditions.push(lte(transactions.createdAt, toDate));
    }
    return conditions;
  }

  async search({ page = 1, limit = 20, type = '', userId = '', status = '', search = '', from = '', to = '' } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (p - 1) * l;

    const conditions = this._buildSearchConditions({ type, userId, status, search, from, to });
    const db = this._getDb();
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const countQuery = db.select({ total: sql`COUNT(*)` }).from(transactions);
    const [countRow] = whereClause ? await countQuery.where(whereClause) : await countQuery;
    const total = countRow ? Number(countRow.total) : 0;

    const dataQuery = db.select().from(transactions);
    const rows = await (whereClause ? dataQuery.where(whereClause) : dataQuery)
      .orderBy(desc(transactions.createdAt))
      .limit(l)
      .offset(offset);

    return {
      items: rows.map(r => this._mapRowToEntity(r)),
      total,
      page: p,
      limit: l
    };
  }

  async getSummary({ type = '', userId = '', status = '', search = '', from = '', to = '' } = {}) {
    const conditions = this._buildSearchConditions({ type, userId, status, search, from, to });
    const db = this._getDb();
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const summaryQuery = db.select({
      totalCount: sql`COUNT(*)`,
      totalAmount: sql`COALESCE(SUM(${transactions.amount}), 0)`,
      totalCredit: sql`COALESCE(SUM(CASE WHEN ${transactions.amount} > 0 THEN ${transactions.amount} ELSE 0 END), 0)`,
      totalDebit: sql`COALESCE(SUM(CASE WHEN ${transactions.amount} < 0 THEN ABS(${transactions.amount}) ELSE 0 END), 0)`,
      pendingCount: sql`COALESCE(SUM(CASE WHEN ${transactions.status} = 'PENDING' THEN 1 ELSE 0 END), 0)`,
      successCount: sql`COALESCE(SUM(CASE WHEN ${transactions.status} = 'SUCCESS' THEN 1 ELSE 0 END), 0)`
    }).from(transactions);

    const [row] = whereClause ? await summaryQuery.where(whereClause) : await summaryQuery;
    return {
      totalCount: Number(row?.totalCount || 0),
      totalAmount: Number(row?.totalAmount || 0),
      totalCredit: Number(row?.totalCredit || 0),
      totalDebit: Number(row?.totalDebit || 0),
      pendingCount: Number(row?.pendingCount || 0),
      successCount: Number(row?.successCount || 0)
    };
  }

  async countVoucherUsesByUser(userId, voucherCode, connection = null) {
    if (!userId || !voucherCode) return 0;
    const cleanCode = String(voucherCode).trim().toUpperCase();
    const db = this._getDb(connection);
    const [row] = await db
      .select({ count: sql`COUNT(*)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          sql`UPPER(${transactions.voucherCode}) = ${cleanCode}`,
          eq(transactions.status, 'SUCCESS')
        )
      );
    return row ? Number(row.count) : 0;
  }
}

module.exports = MySqlTransactionRepository;
