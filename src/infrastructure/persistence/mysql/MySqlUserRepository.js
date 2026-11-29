const IUserRepository = require('../../../domain/repositories/IUserRepository');
const User = require('../../../domain/entities/User');
const { BadRequestException, NotFoundException } = require('../../../domain/errors');
const { users } = require('../../database/drizzleSchema');
const { eq, desc, sql, and, gte, or, like } = require('drizzle-orm');
const { DateTimeUtil } = require('../../../shared/utils/dateTime');

/**
 * MySqlUserRepository (Infrastructure Layer - Adapter)
 * Implements IUserRepository powered by Drizzle ORM.
 */
class MySqlUserRepository extends IUserRepository {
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
    return new User({
      id: row.id,
      email: row.email,
      password: row.password,
      phone: row.phone,
      role: row.role,
      status: row.status,
      balance: row.balance,
      tokenVersion: row.tokenVersion !== undefined ? row.tokenVersion : (row.token_version ?? 1),
      lastLoginAt: row.lastLoginAt ? DateTimeUtil.formatIso(row.lastLoginAt) : null,
      createdAt: row.createdAt ? DateTimeUtil.formatIso(row.createdAt) : null,
      updatedAt: row.updatedAt ? DateTimeUtil.formatIso(row.updatedAt) : null
    });
  }

  async findById(id, connection = null) {
    if (!id) return null;
    const db = this._getDb(connection);
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return this._mapRowToEntity(row);
  }

  async findByIdForUpdate(id, connection = null) {
    if (!id) return null;
    const db = this._getDb(connection);
    const query = db.select().from(users).where(eq(users.id, id)).limit(1);
    const [row] = connection ? await query.for('update') : await query;
    return this._mapRowToEntity(row);
  }

  async findByEmail(email) {
    if (!email) return null;
    const db = this._getDb();
    const [row] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).limit(1);
    return this._mapRowToEntity(row);
  }

  async findByPhone(phone) {
    if (!phone) return null;
    const db = this._getDb();
    const [row] = await db.select().from(users).where(eq(users.phone, phone.trim())).limit(1);
    return this._mapRowToEntity(row);
  }

  async findAll() {
    const db = this._getDb();
    const rows = await db.select().from(users).orderBy(desc(users.createdAt));
    return rows.map(r => this._mapRowToEntity(r));
  }

  async findPaginated({ page = 1, limit = 20, search = '', role = '', status = '' } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (p - 1) * l;

    const conditions = [];
    const cleanRole = String(role || '').trim().toUpperCase();
    if (cleanRole && cleanRole !== 'ALL') {
      conditions.push(eq(users.role, cleanRole));
    }
    const cleanStatus = String(status || '').trim().toUpperCase();
    if (cleanStatus && cleanStatus !== 'ALL') {
      conditions.push(eq(users.status, cleanStatus));
    }
    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      const kw = `%${cleanSearch}%`;
      conditions.push(or(like(users.email, kw), like(users.phone, kw), like(users.id, kw)));
    }

    const db = this._getDb();
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const countQuery = db.select({ total: sql`COUNT(*)` }).from(users);
    const [countRow] = whereClause ? await countQuery.where(whereClause) : await countQuery;
    const total = countRow ? Number(countRow.total) : 0;

    const dataQuery = db.select().from(users);
    const rows = await (whereClause ? dataQuery.where(whereClause) : dataQuery)
      .orderBy(desc(users.createdAt))
      .limit(l)
      .offset(offset);

    return {
      items: rows.map(r => this._mapRowToEntity(r)),
      total,
      page: p,
      limit: l
    };
  }

  async updateStatus(id, status, connection = null) {
    if (!id) return null;
    const cleanStatus = String(status || '').trim().toUpperCase();
    if (!['ACTIVE', 'INACTIVE', 'BANNED'].includes(cleanStatus)) {
      throw new BadRequestException('Trạng thái người dùng không hợp lệ!');
    }
    const db = this._getDb(connection);
    await db.update(users).set({ status: cleanStatus }).where(eq(users.id, id));
    return this.findById(id, connection);
  }

  async updateRole(id, role, connection = null) {
    if (!id) return null;
    const cleanRole = String(role || '').trim().toUpperCase();
    if (!['USER', 'ADMIN'].includes(cleanRole)) {
      throw new BadRequestException('Vai trò người dùng không hợp lệ!');
    }
    const db = this._getDb(connection);
    await db.update(users).set({ role: cleanRole }).where(eq(users.id, id));
    return this.findById(id, connection);
  }

  async save(user, connection = null) {
    const entity = user instanceof User ? user : new User(user);
    entity.validate();

    const db = this._getDb(connection);
    const values = {
      id: entity.id,
      email: entity.email,
      password: entity.password,
      phone: entity.phone,
      role: entity.role,
      status: entity.status,
      balance: entity.balance,
      tokenVersion: entity.tokenVersion,
      lastLoginAt: entity.lastLoginAt ? new Date(entity.lastLoginAt) : null
    };

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: values
    });

    return entity;
  }

  async updateBalance(id, amountChange, connection = null) {
    const delta = parseInt(amountChange, 10);
    if (!Number.isInteger(delta)) {
      throw new BadRequestException('Số tiền thay đổi không hợp lệ!');
    }

    const db = this._getDb(connection);
    if (delta < 0) {
      const absDebit = Math.abs(delta);
      const [result] = await db
        .update(users)
        .set({
          balance: sql`${users.balance} - ${absDebit}`
        })
        .where(and(eq(users.id, id), gte(users.balance, absDebit)));

      if (!result || result.affectedRows === 0) {
        const existing = await this.findById(id, connection);
        if (!existing) {
          throw new NotFoundException('Người dùng không tồn tại trong hệ thống!');
        }
        throw new BadRequestException('Số dư tài khoản không đủ!');
      }
    } else if (delta > 0) {
      const [result] = await db
        .update(users)
        .set({
          balance: sql`${users.balance} + ${delta}`
        })
        .where(eq(users.id, id));

      if (!result || result.affectedRows === 0) {
        throw new NotFoundException('Người dùng không tồn tại trong hệ thống!');
      }
    }

    return this.findById(id, connection);
  }

  async incrementTokenVersion(id, connection = null) {
    if (!id) return false;
    const db = this._getDb(connection);
    await db
      .update(users)
      .set({
        tokenVersion: sql`${users.tokenVersion} + 1`
      })
      .where(eq(users.id, id));
    return true;
  }

  async delete(id, connection = null) {
    const db = this._getDb(connection);
    await db.delete(users).where(eq(users.id, id));
    return true;
  }

  async updateLastLogin(id, connection = null) {
    const db = this._getDb(connection);
    await db.update(users).set({ lastLoginAt: DateTimeUtil.toDate() }).where(eq(users.id, id));
    return true;
  }
}

module.exports = MySqlUserRepository;
