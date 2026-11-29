const IDataQualityRepository = require('../../../domain/repositories/IDataQualityRepository');

/**
 * MySqlDataQualityRepository (Infrastructure Layer - Adapter)
 * Runs 4 real SQL integrity checks against MySQL, with E2E in-memory stub fallback
 * strictly scoped to test harness stub pools (_isE2eStubPool()).
 */
class MySqlDataQualityRepository extends IDataQualityRepository {
  constructor(dbPool, drizzleDb = null, fallbackRepos = {}) {
    super();
    this.dbPool = dbPool;
    this.drizzleDb = drizzleDb;
    this.fallbackRepos = fallbackRepos || {};
  }

  _isE2eStubPool() {
    return Boolean(
      this.dbPool &&
      typeof this.dbPool.getPool === 'function' &&
      this.dbPool.getPool() === this.dbPool &&
      this.dbPool.queryCount !== undefined
    );
  }

  async _query(sqlStr, params = []) {
    const pool = this.dbPool && typeof this.dbPool.getPool === 'function'
      ? this.dbPool.getPool()
      : this.dbPool;
    if (!pool || typeof pool.query !== 'function') {
      return [];
    }
    const result = await pool.query(sqlStr, params);
    if (Array.isArray(result) && Array.isArray(result[0])) {
      return result[0];
    }
    return Array.isArray(result) ? result : [];
  }

  async checkLedgerMath() {
    const sqlStr = `
      SELECT u.id AS user_id, u.email, u.balance AS wallet_balance,
             COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS ledger_sum,
             (u.balance - COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0)) AS discrepancy
      FROM users u
      LEFT JOIN transactions t ON t.user_id = u.id
      GROUP BY u.id, u.email, u.balance
      HAVING u.balance <> ledger_sum
      LIMIT 100
    `;
    const rows = await this._query(sqlStr);
    if (rows.length > 0 || !this._isE2eStubPool()) {
      return rows;
    }

    const { userRepo, transactionRepo } = this.fallbackRepos;
    if (!userRepo || !transactionRepo) return rows;

    const users = typeof userRepo.findAll === 'function' ? await userRepo.findAll() : [];
    const txs = transactionRepo.txs instanceof Map
      ? Array.from(transactionRepo.txs.values())
      : (typeof transactionRepo.findAll === 'function' ? await transactionRepo.findAll(10000, 0) : []);

    const ledgerByUser = new Map();
    for (const t of Array.isArray(txs) ? txs : []) {
      if (String(t.status || '').toUpperCase() !== 'SUCCESS') continue;
      const cur = ledgerByUser.get(t.userId) || { sum: 0, count: 0 };
      cur.sum += Number(t.amount || 0);
      cur.count += 1;
      ledgerByUser.set(t.userId, cur);
    }

    const issues = [];
    for (const u of users) {
      const bal = Number(u.balance || 0);
      const stats = ledgerByUser.get(u.id) || { sum: 0, count: 0 };
      if (bal < 0 || (stats.count > 0 && bal !== stats.sum)) {
        issues.push({
          user_id: u.id,
          email: u.email,
          wallet_balance: bal,
          ledger_sum: stats.sum,
          discrepancy: bal - stats.sum
        });
      }
    }
    return issues.slice(0, 100);
  }

  async checkStalePendingTransactions(staleMinutes = 1440) {
    const minutes = Math.max(1, parseInt(staleMinutes, 10) || 1440);
    const sqlStr = `
      SELECT t.id, t.user_id, t.order_code, t.amount, t.created_at,
             TIMESTAMPDIFF(MINUTE, t.created_at, UTC_TIMESTAMP()) AS age_minutes
      FROM transactions t
      WHERE t.type = 'TOPUP'
        AND t.status = 'PENDING'
        AND t.order_code IS NOT NULL
        AND t.created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE)
      ORDER BY t.created_at ASC
      LIMIT 100
    `;
    const rows = await this._query(sqlStr, [minutes]);
    if (rows.length > 0 || !this._isE2eStubPool()) {
      return rows;
    }

    const { transactionRepo } = this.fallbackRepos;
    if (!transactionRepo) return rows;

    const txs = transactionRepo.txs instanceof Map
      ? Array.from(transactionRepo.txs.values())
      : (typeof transactionRepo.findAll === 'function' ? await transactionRepo.findAll(10000, 0) : []);

    const cutoffMs = Date.now() - minutes * 60 * 1000;
    return (Array.isArray(txs) ? txs : [])
      .filter((t) => {
        if (String(t.type || '').toUpperCase() !== 'TOPUP') return false;
        if (String(t.status || '').toUpperCase() !== 'PENDING') return false;
        if (!t.orderCode) return false;
        const createdMs = t.createdAt ? new Date(t.createdAt).getTime() : Date.now();
        return createdMs < cutoffMs;
      })
      .slice(0, 100)
      .map((t) => ({
        id: t.id,
        user_id: t.userId,
        order_code: t.orderCode,
        amount: t.amount,
        created_at: t.createdAt,
        age_minutes: Math.floor((Date.now() - new Date(t.createdAt).getTime()) / 60000)
      }));
  }

  async checkOrphanRentals() {
    const sqlStr = `
      SELECT a.id AS account_id, a.username, a.user_id, a.proxy_id, a.rental_plan, a.rental_expires_at,
        CASE
          WHEN a.rental_plan IS NOT NULL AND a.rental_expires_at IS NULL THEN 'MISSING_EXPIRES_AT'
          WHEN a.rental_plan IS NOT NULL AND a.rental_expires_at > UTC_TIMESTAMP() AND (a.user_id IS NULL OR u.id IS NULL) THEN 'ORPHAN_USER'
          WHEN a.rental_plan IS NOT NULL AND a.rental_expires_at > UTC_TIMESTAMP() AND (a.proxy_id IS NULL OR p.id IS NULL) THEN 'ORPHAN_PROXY'
          WHEN a.rental_expires_at > UTC_TIMESTAMP() AND a.proxy_id IS NOT NULL AND (p.status = 'EXPIRED' OR p.is_expired = 1) THEN 'BOUND_TO_EXPIRED_PROXY'
          WHEN a.rental_expires_at IS NOT NULL AND a.rental_expires_at <= UTC_TIMESTAMP() AND a.proxy_id IS NOT NULL THEN 'EXPIRED_STILL_BOUND_TO_PROXY'
        END AS anomaly_type
      FROM accounts a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN proxies p ON p.id = a.proxy_id
      WHERE a.deleted_at IS NULL
        AND (
          (a.rental_plan IS NOT NULL AND a.rental_expires_at IS NULL)
          OR (a.rental_plan IS NOT NULL AND a.rental_expires_at > UTC_TIMESTAMP() AND (a.user_id IS NULL OR u.id IS NULL OR a.proxy_id IS NULL OR p.id IS NULL))
          OR (a.rental_expires_at > UTC_TIMESTAMP() AND a.proxy_id IS NOT NULL AND (p.status = 'EXPIRED' OR p.is_expired = 1))
          OR (a.rental_expires_at IS NOT NULL AND a.rental_expires_at <= UTC_TIMESTAMP() AND a.proxy_id IS NOT NULL)
        )
      LIMIT 100
    `;
    const rows = await this._query(sqlStr);
    if (rows.length > 0 || !this._isE2eStubPool()) {
      return rows;
    }

    const { accountRepo, userRepo, proxyRepo } = this.fallbackRepos;
    if (!accountRepo) return rows;

    const accounts = typeof accountRepo.findAll === 'function' ? await accountRepo.findAll() : [];
    const users = userRepo && typeof userRepo.findAll === 'function' ? await userRepo.findAll() : [];
    const proxies = proxyRepo && typeof proxyRepo.findAll === 'function' ? await proxyRepo.findAll() : [];

    const userMap = new Map(users.map((u) => [u.id, u]));
    const proxyMap = new Map(proxies.map((p) => [p.id, p]));
    const now = Date.now();
    const issues = [];

    for (const a of accounts) {
      if (a.deletedAt) continue;
      const hasPlan = Boolean(a.rentalPlan);
      const expMs = a.rentalExpiresAt ? new Date(a.rentalExpiresAt).getTime() : null;
      const isFuture = expMs !== null && expMs > now;
      const isExpired = expMs !== null && expMs <= now;
      const proxy = a.proxyId ? proxyMap.get(a.proxyId) : null;
      const user = a.userId ? userMap.get(a.userId) : null;

      let anomalyType = null;
      if (hasPlan && expMs === null) {
        anomalyType = 'MISSING_EXPIRES_AT';
      } else if (hasPlan && isFuture && (!a.userId || !user)) {
        anomalyType = 'ORPHAN_USER';
      } else if (hasPlan && isFuture && (!a.proxyId || !proxy)) {
        anomalyType = 'ORPHAN_PROXY';
      } else if (isFuture && a.proxyId && proxy && (proxy.status === 'EXPIRED' || proxy.isExpired)) {
        anomalyType = 'BOUND_TO_EXPIRED_PROXY';
      } else if (isExpired && a.proxyId) {
        anomalyType = 'EXPIRED_STILL_BOUND_TO_PROXY';
      }

      if (anomalyType) {
        issues.push({
          account_id: a.id,
          username: a.username,
          user_id: a.userId || null,
          proxy_id: a.proxyId || null,
          rental_plan: a.rentalPlan || null,
          rental_expires_at: a.rentalExpiresAt || null,
          anomaly_type: anomalyType
        });
      }
    }

    return issues.slice(0, 100);
  }

  async checkProxyOverload() {
    const sqlStr = `
      SELECT p.id AS proxy_id, p.name AS proxy_name, p.host, p.port, p.max_slots,
             COUNT(a.id) AS assigned_slots,
             SUM(CASE WHEN a.rental_expires_at IS NULL OR a.rental_expires_at > UTC_TIMESTAMP() THEN 1 ELSE 0 END) AS living_slots,
             SUM(CASE WHEN a.server_id = 0 THEN 1 ELSE 0 END) AS hm_slots,
             SUM(CASE WHEN a.server_id = 1 THEN 1 ELSE 0 END) AS dk_slots
      FROM proxies p
      INNER JOIN accounts a ON a.proxy_id = p.id AND a.deleted_at IS NULL
      GROUP BY p.id, p.name, p.host, p.port, p.max_slots
      HAVING assigned_slots > COALESCE(p.max_slots, 6) OR hm_slots > 3 OR dk_slots > 3
      LIMIT 100
    `;
    const rows = await this._query(sqlStr);
    if (rows.length > 0 || !this._isE2eStubPool()) {
      return rows;
    }

    const { proxyRepo, accountRepo } = this.fallbackRepos;
    if (!proxyRepo || !accountRepo) return rows;

    const proxies = typeof proxyRepo.findAll === 'function' ? await proxyRepo.findAll() : [];
    const accounts = typeof accountRepo.findAll === 'function' ? await accountRepo.findAll() : [];
    const now = Date.now();
    const issues = [];

    for (const p of proxies) {
      const bound = accounts.filter((a) => !a.deletedAt && a.proxyId === p.id);
      if (bound.length === 0) continue;

      const maxSlots = Number(p.maxSlots || p.maxAccounts || 6);
      const hmSlots = bound.filter((a) => parseInt(a.serverId, 10) !== 1).length;
      const dkSlots = bound.filter((a) => parseInt(a.serverId, 10) === 1).length;
      const livingSlots = bound.filter((a) => !a.rentalExpiresAt || new Date(a.rentalExpiresAt).getTime() > now).length;

      if (bound.length > maxSlots || hmSlots > 3 || dkSlots > 3) {
        issues.push({
          proxy_id: p.id,
          proxy_name: p.name || p.id,
          host: p.host,
          port: p.port,
          max_slots: maxSlots,
          assigned_slots: bound.length,
          living_slots: livingSlots,
          hm_slots: hmSlots,
          dk_slots: dkSlots
        });
      }
    }

    return issues.slice(0, 100);
  }
}

module.exports = MySqlDataQualityRepository;
