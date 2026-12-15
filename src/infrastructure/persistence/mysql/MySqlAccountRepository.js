const IAccountRepository = require('../../../domain/repositories/IAccountRepository');
const Account = require('../../../domain/entities/Account');
const { accounts } = require('../../database/drizzleSchema');
const { eq, asc, isNull, and, or, gt } = require('drizzle-orm');
const { encrypt, decrypt } = require('../../security/EncryptionService');

/**
 * MySqlAccountRepository (Infrastructure Layer - Adapter)
 * Implements IAccountRepository powered by Drizzle ORM.
 */
class MySqlAccountRepository extends IAccountRepository {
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

  _parseJsonField(val, defaultVal = {}) {
    if (!val) return defaultVal;
    if (typeof val === 'object') return val;
    try {
      return JSON.parse(val);
    } catch (e) {
      return defaultVal;
    }
  }

  _mapRowToEntity(row) {
    if (!row) return null;
    return new Account({
      id: row.id,
      userId: row.userId || null,
      username: row.username,
      password: row.password ? decrypt(row.password) : '',
      serverId: row.serverId,
      serverName: row.serverName,
      fileId: row.fileId,
      proxyId: row.proxyId,
      note: row.note,
      ipSlot: row.ipSlot,
      isEmergencySlot: Boolean(row.isEmergencySlot),
      appId: row.appId,
      targetCoins: row.targetCoins,
      upDays: row.upDays,
      pendingReset: Boolean(row.pendingReset),
      rentalExpiresAt: row.rentalExpiresAt ? new Date(row.rentalExpiresAt) : null,
      rentalPlan: row.rentalPlan || null,
      effectivePriceMonth: row.effectivePriceMonth !== null && row.effectivePriceMonth !== undefined ? parseInt(row.effectivePriceMonth, 10) : null,
      sessionStartedAt: row.sessionStartedAt ? new Date(row.sessionStartedAt) : null,
      deletedAt: row.deletedAt ? new Date(row.deletedAt) : null,
      farmSettings: this._parseJsonField(row.farmSettings),
      diamondSettings: this._parseJsonField(row.diamondSettings),
      fishSettings: this._parseJsonField(row.fishSettings),
      sellOreSettings: this._parseJsonField(row.sellOreSettings),
      createdAt: row.createdAt ? new Date(row.createdAt) : null,
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
    });
  }

  async findAll(connection = null) {
    const db = this._getDb(connection);
    const rows = await db.select().from(accounts)
      .where(isNull(accounts.deletedAt))
      .orderBy(asc(accounts.serverId), asc(accounts.username));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async findAllWithDeleted(connection = null) {
    const db = this._getDb(connection);
    const rows = await db.select().from(accounts)
      .orderBy(asc(accounts.serverId), asc(accounts.username));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async findById(id, connection = null) {
    if (!id) return null;
    const db = this._getDb(connection);
    const [row] = await db.select().from(accounts)
      .where(and(eq(accounts.id, id), isNull(accounts.deletedAt)))
      .limit(1);
    return this._mapRowToEntity(row);
  }

  async findActiveByUsername(username, connection = null) {
    if (!username) return null;
    const cleanName = String(username).trim();
    const db = this._getDb(connection);
    const now = new Date();
    const [row] = await db.select().from(accounts)
      .where(and(
        eq(accounts.username, cleanName),
        isNull(accounts.deletedAt),
        or(isNull(accounts.rentalExpiresAt), gt(accounts.rentalExpiresAt, now))
      ))
      .limit(1);
    return this._mapRowToEntity(row);
  }

  async findByFileId(fileId) {
    const db = this._getDb();
    const rows = await db.select().from(accounts)
      .where(and(eq(accounts.fileId, fileId), isNull(accounts.deletedAt)))
      .orderBy(asc(accounts.ipSlot), asc(accounts.id));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async findByUserId(userId) {
    if (!userId) return [];
    const db = this._getDb();
    const rows = await db.select().from(accounts)
      .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
      .orderBy(asc(accounts.id));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async findByUsername(username, includeDeleted = false, connection = null) {
    if (!username) return null;
    const cleanName = String(username).trim();
    const db = this._getDb(connection);
    const conditions = [eq(accounts.username, cleanName)];
    if (!includeDeleted) {
      conditions.push(isNull(accounts.deletedAt));
    }
    const [row] = await db.select().from(accounts)
      .where(and(...conditions))
      .limit(1);
    return this._mapRowToEntity(row);
  }

  async findActiveByUsername(username, connection = null) {
    if (!username) return null;
    const cleanName = String(username).trim();
    const db = this._getDb(connection);
    const now = new Date();
    const [row] = await db.select().from(accounts)
      .where(and(
        eq(accounts.username, cleanName),
        isNull(accounts.deletedAt),
        or(isNull(accounts.rentalExpiresAt), gt(accounts.rentalExpiresAt, now))
      ))
      .limit(1);
    return this._mapRowToEntity(row);
  }

  async save(account, connection = null) {
    const entity = account instanceof Account ? account : new Account(account);
    entity.validate();

    const db = this._getDb(connection);
    const values = {
      id: entity.id,
      userId: entity.userId || null,
      username: entity.username,
      password: entity.password ? encrypt(entity.password) : '',
      serverId: entity.serverId,
      serverName: entity.serverName,
      fileId: entity.fileId,
      proxyId: entity.proxyId || null,
      note: entity.note,
      ipSlot: entity.ipSlot,
      isEmergencySlot: Boolean(entity.isEmergencySlot),
      appId: entity.appId,
      targetCoins: entity.targetCoins,
      upDays: entity.upDays,
      pendingReset: Boolean(entity.pendingReset),
      rentalExpiresAt: entity.rentalExpiresAt ? new Date(entity.rentalExpiresAt) : null,
      rentalPlan: entity.rentalPlan || null,
      effectivePriceMonth: entity.effectivePriceMonth !== null && entity.effectivePriceMonth !== undefined ? parseInt(entity.effectivePriceMonth, 10) : null,
      sessionStartedAt: entity.sessionStartedAt ? new Date(entity.sessionStartedAt) : null,
      deletedAt: entity.deletedAt ? new Date(entity.deletedAt) : null,
      createdAt: entity.createdAt ? new Date(entity.createdAt) : new Date(),
      updatedAt: entity.updatedAt ? new Date(entity.updatedAt) : new Date(),
      farmSettings: entity.farmSettings || {},
      diamondSettings: entity.diamondSettings || {},
      fishSettings: entity.fishSettings || {},
      sellOreSettings: entity.sellOreSettings || {}
    };

    await db.insert(accounts).values(values).onDuplicateKeyUpdate({
      set: values
    });

    return entity;
  }

  async updateSessionStartedAt(id, startedAt = null, connection = null) {
    if (!id) return false;
    const db = this._getDb(connection);
    await db.update(accounts)
      .set({ sessionStartedAt: startedAt ? new Date(startedAt) : null })
      .where(eq(accounts.id, id));
    return true;
  }

  async delete(id, connection = null) {
    const db = this._getDb(connection);
    // Soft delete: Đánh dấu ngày xóa, chấm dứt thời hạn thuê và đồng thời giải phóng ghế Proxy ngay lập tức
    await db.update(accounts)
      .set({
        deletedAt: new Date(),
        rentalExpiresAt: new Date(),
        proxyId: null
      })
      .where(eq(accounts.id, id));
    return true;
  }

  async softDelete(id, connection = null) {
    return this.delete(id, connection);
  }

  /**
   * Atomically soft-deletes an active account row only if deleted_at IS NULL.
   * Returns true if this worker claimed the cancellation, false if already cancelled.
   */
  async softDeleteIfActive(id, { deletedAt = null, rentalExpiresAt = null } = {}, connection = null) {
    const db = this._db(connection);
    const now = deletedAt ? DateTimeUtil.toDate(deletedAt) : DateTimeUtil.toDate();
    const exp = rentalExpiresAt ? DateTimeUtil.toDate(rentalExpiresAt) : now;
    const result = await db.update(accounts)
      .set({
        deletedAt: now,
        rentalExpiresAt: exp,
        proxyId: null,
        updatedAt: now
      })
      .where(and(eq(accounts.id, id), isNull(accounts.deletedAt)));
    const header = Array.isArray(result) ? result[0] : result;
    return Number(header?.affectedRows || 0) > 0;
  }

  async unlinkProxy(proxyId, connection = null) {
    const db = this._getDb(connection);
    await db.update(accounts).set({ proxyId: null }).where(eq(accounts.proxyId, proxyId));
    return true;
  }

  async deleteByFileId(fileId, connection = null) {
    const db = this._getDb(connection);
    await db.update(accounts).set({ deletedAt: new Date(), proxyId: null }).where(eq(accounts.fileId, fileId));
    return true;
  }
}

module.exports = MySqlAccountRepository;
