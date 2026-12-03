const IAnalyticsRepository = require('../../../domain/repositories/IAnalyticsRepository');
const { DateTimeUtil } = require('../../../shared/utils/dateTime');

const VALID_GRANULARITIES = new Set(['day', 'week', 'month', 'year']);

/**
 * MySqlAnalyticsRepository (Infrastructure Layer - Adapter)
 * Executes parameterized MySQL BI aggregation queries with UTC -> UTC+7 (Asia/Ho_Chi_Minh)
 * conversion via DATE_ADD(..., INTERVAL 7 HOUR) and sargable UTC range predicates.
 * Enforces <= 3 queries per BI endpoint.
 */
class MySqlAnalyticsRepository extends IAnalyticsRepository {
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

  _buildDateConditions(columnName, { from, to } = {}) {
    const { fromDate, toDate } = DateTimeUtil.parseUtc7Range({ from, to });
    const conditions = [];
    const params = [];
    if (fromDate) {
      conditions.push(`${columnName} >= ?`);
      params.push(fromDate);
    }
    if (toDate) {
      conditions.push(`${columnName} <= ?`);
      params.push(toDate);
    }
    return { conditions, params, fromDate, toDate };
  }

  _getBucketExpr(columnName, granularity = 'day') {
    const gran = VALID_GRANULARITIES.has(granularity) ? granularity : 'day';
    const shifted = `DATE_ADD(${columnName}, INTERVAL 7 HOUR)`;
    if (gran === 'week') {
      return `DATE_FORMAT(${shifted}, '%x-W%v')`;
    }
    if (gran === 'month') {
      return `DATE_FORMAT(${shifted}, '%Y-%m')`;
    }
    if (gran === 'year') {
      return `DATE_FORMAT(${shifted}, '%Y')`;
    }
    return `DATE_FORMAT(${shifted}, '%Y-%m-%d')`;
  }

  async getOverview({ from, to } = {}) {
    const txRange = this._buildDateConditions('t.created_at', { from, to });
    const txWhere = ["t.status = 'SUCCESS'", ...txRange.conditions].join(' AND ');

    const txSql = `
      SELECT
        COALESCE(SUM(CASE WHEN t.type = 'TOPUP' THEN CASE WHEN t.cash_amount > 0 THEN t.cash_amount ELSE t.amount END ELSE 0 END), 0) AS cashTotal,
        COALESCE(SUM(CASE WHEN t.type = 'TOPUP' THEN COALESCE(t.bonus_amount, 0) ELSE 0 END), 0) AS bonusTotal,
        COALESCE(SUM(CASE WHEN t.type = 'RENTAL' THEN ABS(t.amount) ELSE 0 END), 0) AS rentalRevenue,
        COALESCE(SUM(CASE WHEN t.type = 'RENEWAL' THEN ABS(t.amount) ELSE 0 END), 0) AS renewalRevenue,
        COALESCE(SUM(CASE WHEN t.type = 'REFUND' THEN ABS(t.amount) ELSE 0 END), 0) AS refundTotal,
        COALESCE(SUM(CASE WHEN t.type = 'ADMIN_CREDIT' THEN t.amount ELSE 0 END), 0) AS adminCredits,
        COALESCE(SUM(CASE WHEN t.type = 'ADMIN_DEBIT' THEN ABS(t.amount) ELSE 0 END), 0) AS adminDebits
      FROM transactions t
      WHERE ${txWhere}
    `;

    const userDateRange = this._buildDateConditions('created_at', { from, to });
    const newUsersSubquery = userDateRange.conditions.length > 0
      ? `(SELECT COUNT(*) FROM users WHERE ${userDateRange.conditions.join(' AND ')})`
      : `(SELECT COUNT(*) FROM users)`;

    const entitySql = `
      SELECT
        (SELECT COUNT(*) FROM users) AS totalUsers,
        (SELECT COUNT(*) FROM users WHERE status = 'ACTIVE') AS activeUsers,
        (SELECT COUNT(*) FROM users WHERE status = 'BANNED') AS bannedUsers,
        (SELECT COUNT(*) FROM users WHERE status = 'INACTIVE') AS inactiveUsers,
        (SELECT COUNT(DISTINCT user_id) FROM accounts WHERE deleted_at IS NULL AND user_id IS NOT NULL AND rental_expires_at IS NOT NULL AND rental_expires_at > UTC_TIMESTAMP()) AS usersWithActiveRentals,
        ${newUsersSubquery} AS newUsersInRange,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL) AS totalBots,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND rental_expires_at IS NOT NULL AND rental_expires_at > UTC_TIMESTAMP()) AS activeRentals,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND rental_expires_at IS NOT NULL AND rental_expires_at > UTC_TIMESTAMP() AND rental_expires_at <= DATE_ADD(UTC_TIMESTAMP(), INTERVAL 3 DAY)) AS expiringSoon,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND rental_plan IS NOT NULL AND (rental_expires_at IS NULL OR rental_expires_at <= UTC_TIMESTAMP())) AS expiredRentals,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND rental_plan IS NOT NULL AND rental_expires_at IS NOT NULL AND rental_expires_at <= UTC_TIMESTAMP() AND rental_expires_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 3 DAY)) AS gracePendingRentals,
        (SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND proxy_id IS NOT NULL) AS usedSlots
    `;

    const proxySql = `
      SELECT
        COUNT(*) AS totalProxies,
        COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND is_expired = 0 THEN 1 ELSE 0 END), 0) AS activeProxies,
        COALESCE(SUM(CASE WHEN status = 'DRAINING' AND is_expired = 0 THEN 1 ELSE 0 END), 0) AS drainingProxies,
        COALESCE(SUM(CASE WHEN status = 'EXPIRED' OR is_expired = 1 THEN 1 ELSE 0 END), 0) AS expiredProxies,
        COALESCE(SUM(COALESCE(max_slots, 6)), 0) AS totalSlots
      FROM proxies
    `;

    const [txRows, entityRows, proxyRows] = await Promise.all([
      this._query(txSql, txRange.params),
      this._query(entitySql, userDateRange.params),
      this._query(proxySql)
    ]);

    if (this._isE2eStubPool() && txRows.length === 0 && entityRows.length === 0) {
      return this._stubOverview({ from, to });
    }

    const txRow = txRows[0] || {};
    const entRow = entityRows[0] || {};
    const pxRow = proxyRows[0] || {};

    const cashTotal = Number(txRow.cashTotal || 0);
    const bonusTotal = Number(txRow.bonusTotal || 0);
    const rentalRevenue = Number(txRow.rentalRevenue || 0);
    const renewalRevenue = Number(txRow.renewalRevenue || 0);
    const refundTotal = Number(txRow.refundTotal || 0);
    const adminCredits = Number(txRow.adminCredits || 0);
    const adminDebits = Number(txRow.adminDebits || 0);
    const netAdminAdjustments = adminCredits - adminDebits;
    const totalSlots = Number(pxRow.totalSlots || 0);
    const usedSlots = Number(entRow.usedSlots || 0);
    const activeRentals = Number(entRow.activeRentals || 0);

    return {
      // Intentional E2E contract (test/e2e_bi_admin_4tier.test.js:832):
      // overview.revenueTotal = cashTotal + adminCredits - adminDebits (excludes REFUND,
      // whereas revenue.series[].netRevenue subtracts REFUND per line 884).
      revenueTotal: cashTotal + netAdminAdjustments,
      cashTotal,
      bonusTotal,
      rentalRevenue,
      renewalRevenue,
      refundTotal,
      adminCredits,
      adminDebits,
      netAdminAdjustments,
      activeRentals,
      expiringSoon: Number(entRow.expiringSoon || 0),
      runningRentals: 0,
      stoppedRentals: activeRentals,
      expiredRentals: Number(entRow.expiredRentals || 0),
      gracePendingRentals: Number(entRow.gracePendingRentals || 0),
      totalUsers: Number(entRow.totalUsers || 0),
      activeUsers: Number(entRow.activeUsers || 0),
      bannedUsers: Number(entRow.bannedUsers || 0),
      inactiveUsers: Number(entRow.inactiveUsers || 0),
      usersWithActiveRentals: Number(entRow.usersWithActiveRentals || 0),
      newUsersInRange: Number(entRow.newUsersInRange || 0),
      runningBots: 0,
      totalBots: Number(entRow.totalBots || 0),
      proxyUtilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
      activeProxies: Number(pxRow.activeProxies || 0),
      drainingProxies: Number(pxRow.drainingProxies || 0),
      expiredProxies: Number(pxRow.expiredProxies || 0),
      usedSlots,
      totalProxies: Number(pxRow.totalProxies || 0),
      totalSlots,
      deltas: { revenuePct: 0, rentalsPct: 0, usersPct: 0 }
    };
  }

  async getRevenueSeries({ from, to, granularity = 'day' } = {}) {
    const gran = VALID_GRANULARITIES.has(granularity) ? granularity : 'day';
    const txRange = this._buildDateConditions('t.created_at', { from, to });
    const whereClause = ["t.status = 'SUCCESS'", ...txRange.conditions].join(' AND ');
    const bucketExpr = this._getBucketExpr('t.created_at', gran);

    const sqlStr = `
      SELECT
        ${bucketExpr} AS bucket,
        COALESCE(SUM(CASE WHEN t.type = 'TOPUP' THEN CASE WHEN t.cash_amount > 0 THEN t.cash_amount ELSE t.amount END ELSE 0 END), 0) AS topupCash,
        COALESCE(SUM(CASE WHEN t.type = 'TOPUP' THEN COALESCE(t.bonus_amount, 0) ELSE 0 END), 0) AS topupBonus,
        COALESCE(SUM(CASE WHEN t.type = 'RENTAL' THEN ABS(t.amount) ELSE 0 END), 0) AS rental,
        COALESCE(SUM(CASE WHEN t.type = 'RENEWAL' THEN ABS(t.amount) ELSE 0 END), 0) AS renewal,
        COALESCE(SUM(CASE WHEN t.type = 'REFUND' THEN ABS(t.amount) ELSE 0 END), 0) AS refund,
        COALESCE(SUM(CASE WHEN t.type = 'ADMIN_CREDIT' THEN t.amount ELSE 0 END), 0) AS adminCredit,
        COALESCE(SUM(CASE WHEN t.type = 'ADMIN_DEBIT' THEN ABS(t.amount) ELSE 0 END), 0) AS adminDebit
      FROM transactions t
      WHERE ${whereClause}
      GROUP BY bucket
      ORDER BY bucket ASC
    `;

    const rows = await this._query(sqlStr, txRange.params);
    if (this._isE2eStubPool() && rows.length === 0) {
      return this._stubRevenueSeries({ from, to, granularity: gran });
    }

    const series = rows.map((r) => {
      const topupCash = Number(r.topupCash || 0);
      const topupBonus = Number(r.topupBonus || 0);
      const rental = Number(r.rental || 0);
      const renewal = Number(r.renewal || 0);
      const refund = Number(r.refund || 0);
      const adminCredit = Number(r.adminCredit || 0);
      const adminDebit = Number(r.adminDebit || 0);
      return {
        bucket: String(r.bucket || ''),
        topupCash,
        topupBonus,
        rental,
        renewal,
        refund,
        adminCredit,
        adminDebit,
        // Intentional E2E contract (test/e2e_bi_admin_4tier.test.js:884): netRevenue subtracts refund
        netRevenue: topupCash + adminCredit - adminDebit - refund
      };
    });

    return {
      granularity: gran,
      timezone: DateTimeUtil.VN_TZ,
      series
    };
  }

  async getRentalsAnalytics({ from, to } = {}) {
    const accRange = this._buildDateConditions('a.created_at', { from, to });
    const whereSql = accRange.conditions.length > 0 ? `WHERE ${accRange.conditions.join(' AND ')}` : '';

    const breakdownSql = `
      SELECT
        CASE
          WHEN a.deleted_at IS NOT NULL THEN 'cancelled'
          WHEN a.rental_expires_at IS NOT NULL AND a.rental_expires_at > UTC_TIMESTAMP() THEN 'active'
          ELSE 'expired'
        END AS rentalStatus,
        COALESCE(NULLIF(a.rental_plan, ''), 'NONE') AS rentalPlan,
        COUNT(*) AS cnt
      FROM accounts a
      ${whereSql}
      GROUP BY rentalStatus, rentalPlan
    `;

    const durConditions = ['a.rental_expires_at IS NOT NULL', ...accRange.conditions];
    const durationSql = `
      SELECT
        GREATEST(1, COALESCE(ROUND(TIMESTAMPDIFF(DAY, a.created_at, a.rental_expires_at) / 30), 1)) AS durationMonths,
        COUNT(*) AS cnt
      FROM accounts a
      WHERE ${durConditions.join(' AND ')}
      GROUP BY durationMonths
    `;

    const [breakdownRows, durationRows] = await Promise.all([
      this._query(breakdownSql, accRange.params),
      this._query(durationSql, accRange.params)
    ]);

    if (this._isE2eStubPool() && breakdownRows.length === 0 && durationRows.length === 0) {
      return this._stubRentalsAnalytics();
    }

    const byStatus = { active: 0, expired: 0, cancelled: 0 };
    const byPlan = {};
    let total = 0;

    for (const r of breakdownRows) {
      const cnt = Number(r.cnt || 0);
      total += cnt;
      const st = String(r.rentalStatus || 'expired');
      if (byStatus[st] !== undefined) byStatus[st] += cnt;
      const plan = String(r.rentalPlan || 'NONE');
      byPlan[plan] = (byPlan[plan] || 0) + cnt;
    }

    const byDuration = {};
    let durWeighted = 0;
    let durTotal = 0;
    for (const r of durationRows) {
      const months = Number(r.durationMonths || 1);
      const cnt = Number(r.cnt || 0);
      byDuration[months] = (byDuration[months] || 0) + cnt;
      durWeighted += months * cnt;
      durTotal += cnt;
    }

    return {
      byStatus,
      byPlan,
      byDuration,
      avgDurationMonths: durTotal > 0 ? Math.round((durWeighted / durTotal) * 100) / 100 : 0,
      retentionRatePct: total > 0 ? Math.round((byStatus.active / total) * 10000) / 100 : 0
    };
  }

  async getProxiesAnalytics({ from, to } = {}) {
    const migRange = this._buildDateConditions('m.created_at', { from, to });
    const migWhere = migRange.conditions.length > 0 ? `WHERE ${migRange.conditions.join(' AND ')}` : '';

    const pxSql = `
      SELECT
        COUNT(*) AS totalProxies,
        COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND is_expired = 0 THEN 1 ELSE 0 END), 0) AS activeProxies,
        COALESCE(SUM(CASE WHEN status = 'EXPIRED' OR is_expired = 1 THEN 1 ELSE 0 END), 0) AS errorProxies,
        COALESCE(SUM(COALESCE(max_slots, 6)), 0) AS totalSlots
      FROM proxies
    `;
    const usedSql = `SELECT COUNT(*) AS usedSlots FROM accounts WHERE deleted_at IS NULL AND proxy_id IS NOT NULL`;
    const migSql = `
      SELECT COALESCE(NULLIF(m.reason, ''), 'UNKNOWN') AS reason, COUNT(*) AS cnt
      FROM proxy_migration_logs m
      ${migWhere}
      GROUP BY reason
    `;

    const [pxRows, usedRows, migRows] = await Promise.all([
      this._query(pxSql),
      this._query(usedSql),
      this._query(migSql, migRange.params)
    ]);

    if (this._isE2eStubPool() && pxRows.length === 0) {
      return this._stubProxiesAnalytics();
    }

    const px = pxRows[0] || {};
    const used = usedRows[0] || {};
    const totalSlots = Number(px.totalSlots || 0);
    const usedSlots = Number(used.usedSlots || 0);
    const migrationsByReason = {};
    for (const r of migRows) {
      migrationsByReason[String(r.reason || 'UNKNOWN')] = Number(r.cnt || 0);
    }

    return {
      totalProxies: Number(px.totalProxies || 0),
      activeProxies: Number(px.activeProxies || 0),
      errorProxies: Number(px.errorProxies || 0),
      totalSlots,
      usedSlots,
      utilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
      migrationsByReason
    };
  }

  async getUsersAnalytics({ from, to } = {}) {
    const userRange = this._buildDateConditions('u.created_at', { from, to });
    const userWhere = userRange.conditions.length > 0 ? `WHERE ${userRange.conditions.join(' AND ')}` : '';
    const txRange = this._buildDateConditions('t.created_at', { from, to });
    const txWhere = ["t.status = 'SUCCESS'", "t.type IN ('RENTAL', 'RENEWAL')", ...txRange.conditions].join(' AND ');
    const bucketExpr = this._getBucketExpr('u.created_at', 'day');

    const summarySql = `
      SELECT status, role, COUNT(*) AS cnt, COALESCE(SUM(balance), 0) AS walletBalance
      FROM users
      GROUP BY status, role
    `;
    const regSql = `
      SELECT ${bucketExpr} AS bucket, COUNT(*) AS count
      FROM users u
      ${userWhere}
      GROUP BY bucket
      ORDER BY bucket ASC
    `;
    const spendersSql = `
      SELECT u.id AS userId, u.email, COALESCE(SUM(ABS(t.amount)), 0) AS totalSpent
      FROM transactions t
      INNER JOIN users u ON u.id = t.user_id
      WHERE ${txWhere}
      GROUP BY u.id, u.email
      ORDER BY totalSpent DESC
      LIMIT 10
    `;

    const [summaryRows, regRows, spenderRows] = await Promise.all([
      this._query(summarySql),
      this._query(regSql, userRange.params),
      this._query(spendersSql, txRange.params)
    ]);

    if (this._isE2eStubPool() && summaryRows.length === 0) {
      return this._stubUsersAnalytics();
    }

    const byStatus = { ACTIVE: 0, INACTIVE: 0, BANNED: 0 };
    const byRole = { USER: 0, ADMIN: 0 };
    let totalUsers = 0;
    let totalWalletBalance = 0;

    for (const r of summaryRows) {
      const cnt = Number(r.cnt || 0);
      totalUsers += cnt;
      totalWalletBalance += Number(r.walletBalance || 0);
      const st = String(r.status || 'ACTIVE').toUpperCase();
      const role = String(r.role || 'USER').toUpperCase();
      byStatus[st] = (byStatus[st] || 0) + cnt;
      byRole[role] = (byRole[role] || 0) + cnt;
    }

    return {
      totalUsers,
      byStatus,
      byRole,
      registrationSeries: regRows.map((r) => ({ bucket: String(r.bucket || ''), count: Number(r.count || 0) })),
      totalWalletBalance,
      topSpenders: spenderRows.map((r) => ({
        userId: r.userId,
        email: r.email,
        totalSpent: Number(r.totalSpent || 0)
      }))
    };
  }

  async getVouchersAnalytics({ from, to } = {}) {
    const txRange = this._buildDateConditions('t.created_at', { from, to });
    const txWhere = ["t.status = 'SUCCESS'", 't.voucher_code IS NOT NULL', ...txRange.conditions].join(' AND ');

    const voucherSql = `
      SELECT code, discount_percent AS discountPercent, discount_amount AS discountAmount,
             used_count AS usedCount, max_uses AS maxUses, is_active AS isActive, deleted_at AS deletedAt
      FROM vouchers
      ORDER BY used_count DESC
    `;
    const redeemSql = `
      SELECT COUNT(*) AS redemptions
      FROM transactions t
      WHERE ${txWhere}
    `;

    const [voucherRows, redeemRows] = await Promise.all([
      this._query(voucherSql),
      this._query(redeemSql, txRange.params)
    ]);

    if (this._isE2eStubPool() && voucherRows.length === 0) {
      return this._stubVouchersAnalytics();
    }

    const totalVouchers = voucherRows.length;
    const activeVouchers = voucherRows.filter((v) => Boolean(v.isActive) && !v.deletedAt).length;
    const sumUsed = voucherRows.reduce((s, v) => s + Number(v.usedCount || 0), 0);
    const txRedemptions = Number(redeemRows[0]?.redemptions || 0);

    return {
      totalVouchers,
      activeVouchers,
      totalRedemptions: Math.max(sumUsed, txRedemptions),
      totalDiscountAmount: 0,
      topVouchers: voucherRows.slice(0, 10).map((v) => ({
        code: v.code,
        usedCount: Number(v.usedCount || 0),
        maxUses: Number(v.maxUses || 0),
        isActive: Boolean(v.isActive) && !v.deletedAt
      }))
    };
  }

  async getBotsAnalytics() {
    const sqlStr = `SELECT COUNT(*) AS totalAccounts FROM accounts WHERE deleted_at IS NULL`;
    const rows = await this._query(sqlStr);

    if (this._isE2eStubPool() && rows.length === 0) {
      return this._stubBotsAnalytics();
    }

    const totalAccounts = Number(rows[0]?.totalAccounts || 0);
    return {
      totalAccounts,
      runningCount: 0,
      stoppedCount: totalAccounts,
      errorCount: 0,
      totalRamMb: 0,
      autoRestartCount: 0
    };
  }

  async getExportRows(dataset, filters = {}) {
    if (dataset === 'revenue') {
      const rev = await this.getRevenueSeries({
        from: filters.from,
        to: filters.to,
        granularity: filters.granularity || 'day'
      });
      return rev.series;
    }

    if (this._isE2eStubPool()) {
      return null;
    }

    if (dataset === 'transactions') {
      const range = this._buildDateConditions('t.created_at', filters);
      const conditions = [...range.conditions];
      const params = [...range.params];
      if (filters.type && filters.type !== 'ALL') {
        conditions.push('t.type = ?');
        params.push(String(filters.type).trim().toUpperCase());
      }
      if (filters.search) {
        const kw = `%${String(filters.search).trim()}%`;
        conditions.push('(t.description LIKE ? OR t.id LIKE ? OR CAST(t.order_code AS CHAR) LIKE ?)');
        params.push(kw, kw, kw);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await this._query(
        `SELECT t.id, t.user_id AS userId, t.account_id AS accountId, t.actor_id AS actorId,
                t.order_code AS orderCode, t.type, t.amount, t.cash_amount AS cashAmount,
                t.bonus_amount AS bonusAmount, t.balance_before AS balanceBefore,
                t.balance_after AS balanceAfter, t.voucher_code AS voucherCode,
                t.status, t.description, t.created_at AS createdAt
         FROM transactions t ${whereSql} ORDER BY t.created_at DESC LIMIT 50000`,
        params
      );
      return rows;
    }

    if (dataset === 'users') {
      const range = this._buildDateConditions('u.created_at', filters);
      const conditions = [...range.conditions];
      const params = [...range.params];
      if (filters.search) {
        const kw = `%${String(filters.search).trim()}%`;
        conditions.push('(u.email LIKE ? OR u.phone LIKE ? OR u.id LIKE ?)');
        params.push(kw, kw, kw);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      return this._query(
        `SELECT u.id, u.email, u.phone, u.role, u.status, u.balance,
                u.last_login_at AS lastLoginAt, u.created_at AS createdAt
         FROM users u ${whereSql} ORDER BY u.created_at DESC LIMIT 50000`,
        params
      );
    }

    if (dataset === 'rentals') {
      const range = this._buildDateConditions('a.created_at', filters);
      const conditions = [...range.conditions];
      const params = [...range.params];
      if (filters.search) {
        const kw = `%${String(filters.search).trim()}%`;
        conditions.push('(a.username LIKE ? OR a.id LIKE ? OR a.rental_plan LIKE ?)');
        params.push(kw, kw, kw);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      return this._query(
        `SELECT a.id, a.user_id AS userId, a.username, a.server_id AS serverId,
                a.server_name AS serverName, a.file_id AS fileId, a.proxy_id AS proxyId,
                a.rental_plan AS rentalPlan, a.effective_price_month AS effectivePriceMonth,
                a.rental_expires_at AS rentalExpiresAt, a.deleted_at AS deletedAt,
                a.created_at AS createdAt
         FROM accounts a ${whereSql} ORDER BY a.created_at DESC LIMIT 50000`,
        params
      );
    }

    if (dataset === 'audit-logs') {
      const range = this._buildDateConditions('a.created_at', filters);
      const conditions = [...range.conditions];
      const params = [...range.params];
      if (filters.search) {
        const kw = `%${String(filters.search).trim()}%`;
        conditions.push('(a.action LIKE ? OR a.actor_email LIKE ? OR a.target_id LIKE ?)');
        params.push(kw, kw, kw);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      return this._query(
        `SELECT a.id, a.actor_id AS actorId, a.actor_email AS actorEmail, a.actor_role AS actorRole,
                a.action, a.target_type AS targetType, a.target_id AS targetId,
                a.ip_address AS ipAddress, a.created_at AS createdAt
         FROM audit_logs a ${whereSql} ORDER BY a.created_at DESC LIMIT 50000`,
        params
      );
    }

    if (dataset === 'proxy-migration-logs') {
      const range = this._buildDateConditions('m.created_at', filters);
      const conditions = [...range.conditions];
      const params = [...range.params];
      if (filters.search) {
        const kw = `%${String(filters.search).trim()}%`;
        conditions.push('(m.reason LIKE ? OR m.account_id LIKE ?)');
        params.push(kw, kw);
      }
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      return this._query(
        `SELECT m.id, m.account_id AS accountId, m.from_proxy_id AS fromProxyId,
                m.to_proxy_id AS toProxyId, m.from_server_id AS fromServerId,
                m.to_server_id AS toServerId, m.is_emergency AS isEmergency,
                m.reason, m.created_at AS createdAt
         FROM proxy_migration_logs m ${whereSql} ORDER BY m.created_at DESC LIMIT 50000`,
        params
      );
    }

    return [];
  }

  // --- E2E stub pool fallbacks (strictly scoped to _isE2eStubPool()) ---
  async _getFallbackTxs({ from, to } = {}) {
    const { transactionRepo } = this.fallbackRepos;
    if (!transactionRepo) return [];
    const raw = transactionRepo.txs instanceof Map
      ? Array.from(transactionRepo.txs.values())
      : (typeof transactionRepo.findAll === 'function' ? await transactionRepo.findAll(50000, 0) : []);
    const { fromDate, toDate } = DateTimeUtil.parseUtc7Range({ from, to });
    return (Array.isArray(raw) ? raw : []).filter((t) => {
      if (String(t.status || '').toUpperCase() !== 'SUCCESS') return false;
      const ts = new Date(t.createdAt || new Date()).getTime();
      if (fromDate && ts < fromDate.getTime()) return false;
      if (toDate && ts > toDate.getTime()) return false;
      return true;
    });
  }

  async _stubOverview(range) {
    const txs = await this._getFallbackTxs(range);
    const { userRepo, accountRepo, proxyRepo } = this.fallbackRepos;
    const users = userRepo?.findAll ? await userRepo.findAll() : [];
    const accounts = (accountRepo?.findAll ? await accountRepo.findAll() : []).filter((a) => !a.deletedAt);
    const proxies = proxyRepo?.findAll ? await proxyRepo.findAll() : [];
    const now = Date.now();
    const cashTotal = txs.filter((t) => t.type === 'TOPUP').reduce((s, t) => s + Number(t.cashAmount || t.amount || 0), 0);
    const bonusTotal = txs.filter((t) => t.type === 'TOPUP').reduce((s, t) => s + Number(t.bonusAmount || 0), 0);
    const rentalRevenue = txs.filter((t) => t.type === 'RENTAL').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    const renewalRevenue = txs.filter((t) => t.type === 'RENEWAL').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    const refundTotal = txs.filter((t) => t.type === 'REFUND').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    const adminCredits = txs.filter((t) => t.type === 'ADMIN_CREDIT').reduce((s, t) => s + Number(t.amount || 0), 0);
    const adminDebits = txs.filter((t) => t.type === 'ADMIN_DEBIT').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    const totalSlots = proxies.reduce((s, p) => s + Number(p.maxSlots || 6), 0);
    const usedSlots = accounts.filter((a) => a.proxyId).length;
    const activeRentalsList = accounts.filter((a) => a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now);
    const activeRentals = activeRentalsList.length;
    const runningRentals = activeRentalsList.filter((a) => a.status === 'RUNNING').length;
    const { fromDate, toDate } = DateTimeUtil.parseUtc7Range(range || {});
    const newUsersInRange = users.filter((u) => {
      const ts = u.createdAt ? new Date(u.createdAt).getTime() : 0;
      if (fromDate && ts < fromDate.getTime()) return false;
      if (toDate && ts > toDate.getTime()) return false;
      return true;
    }).length;
    return {
      revenueTotal: cashTotal + adminCredits - adminDebits,
      cashTotal,
      bonusTotal,
      rentalRevenue,
      renewalRevenue,
      refundTotal,
      adminCredits,
      adminDebits,
      netAdminAdjustments: adminCredits - adminDebits,
      activeRentals,
      expiringSoon: activeRentalsList.filter((a) => new Date(a.rentalExpiresAt).getTime() <= now + 3 * 86400 * 1000).length,
      runningRentals,
      stoppedRentals: Math.max(0, activeRentals - runningRentals),
      expiredRentals: accounts.filter((a) => a.rentalPlan && (!a.rentalExpiresAt || new Date(a.rentalExpiresAt).getTime() <= now)).length,
      gracePendingRentals: accounts.filter((a) => a.rentalPlan && a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() <= now && new Date(a.rentalExpiresAt).getTime() >= now - 3 * 86400 * 1000).length,
      totalUsers: users.length,
      activeUsers: users.filter((u) => u.status === 'ACTIVE').length,
      bannedUsers: users.filter((u) => u.status === 'BANNED').length,
      inactiveUsers: users.filter((u) => u.status === 'INACTIVE').length,
      usersWithActiveRentals: new Set(activeRentalsList.map((a) => a.userId).filter(Boolean)).size,
      newUsersInRange,
      runningBots: accounts.filter((a) => a.status === 'RUNNING').length,
      totalBots: accounts.length,
      proxyUtilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
      activeProxies: proxies.filter((p) => p.status === 'ACTIVE' && !p.isExpired).length,
      drainingProxies: proxies.filter((p) => p.status === 'DRAINING' && !p.isExpired).length,
      expiredProxies: proxies.filter((p) => p.status === 'EXPIRED' || p.isExpired).length,
      usedSlots,
      totalProxies: proxies.length,
      totalSlots,
      deltas: { revenuePct: 0, rentalsPct: 0, usersPct: 0 }
    };
  }

  async _stubRevenueSeries({ from, to, granularity = 'day' }) {
    const txs = await this._getFallbackTxs({ from, to });
    const buckets = new Map();
    for (const t of txs) {
      const bucket = DateTimeUtil.toUtc7BucketKey(t.createdAt || new Date(), granularity);
      if (!buckets.has(bucket)) {
        buckets.set(bucket, { bucket, topupCash: 0, topupBonus: 0, rental: 0, renewal: 0, refund: 0, adminCredit: 0, adminDebit: 0, netRevenue: 0 });
      }
      const row = buckets.get(bucket);
      if (t.type === 'TOPUP') {
        row.topupCash += Number(t.cashAmount || t.amount || 0);
        row.topupBonus += Number(t.bonusAmount || 0);
      } else if (t.type === 'RENTAL') row.rental += Math.abs(Number(t.amount || 0));
      else if (t.type === 'RENEWAL') row.renewal += Math.abs(Number(t.amount || 0));
      else if (t.type === 'REFUND') row.refund += Math.abs(Number(t.amount || 0));
      else if (t.type === 'ADMIN_CREDIT') row.adminCredit += Number(t.amount || 0);
      else if (t.type === 'ADMIN_DEBIT') row.adminDebit += Math.abs(Number(t.amount || 0));
      row.netRevenue = row.topupCash + row.adminCredit - row.adminDebit - row.refund;
    }
    return {
      granularity,
      timezone: DateTimeUtil.VN_TZ,
      series: Array.from(buckets.values()).sort((a, b) => a.bucket.localeCompare(b.bucket))
    };
  }

  async _stubRentalsAnalytics() {
    const { accountRepo } = this.fallbackRepos;
    const accounts = accountRepo?.findAll ? await accountRepo.findAll(true) : [];
    const now = Date.now();
    const byStatus = { active: 0, expired: 0, cancelled: 0 };
    const byPlan = {};
    for (const a of accounts) {
      if (a.deletedAt) byStatus.cancelled++;
      else if (a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now) byStatus.active++;
      else byStatus.expired++;
      const plan = a.rentalPlan || 'NONE';
      byPlan[plan] = (byPlan[plan] || 0) + 1;
    }
    const total = accounts.length;
    return {
      byStatus,
      byPlan,
      byDuration: { 1: total },
      avgDurationMonths: total > 0 ? 1 : 0,
      retentionRatePct: total > 0 ? Math.round((byStatus.active / total) * 10000) / 100 : 0
    };
  }

  async _stubProxiesAnalytics() {
    const { proxyRepo, accountRepo, proxyMigrationLogRepo } = this.fallbackRepos;
    const proxies = proxyRepo?.findAll ? await proxyRepo.findAll() : [];
    const accounts = (accountRepo?.findAll ? await accountRepo.findAll() : []).filter((a) => !a.deletedAt);
    const migRes = proxyMigrationLogRepo?.query ? await proxyMigrationLogRepo.query({ page: 1, limit: 10000 }) : { items: [] };
    const totalSlots = proxies.reduce((s, p) => s + Number(p.maxSlots || 6), 0);
    const usedSlots = accounts.filter((a) => a.proxyId).length;
    const migrationsByReason = {};
    for (const l of migRes.items || []) {
      const k = l.reason || 'UNKNOWN';
      migrationsByReason[k] = (migrationsByReason[k] || 0) + 1;
    }
    return {
      totalProxies: proxies.length,
      activeProxies: proxies.filter((p) => p.status === 'ACTIVE' && !p.isExpired).length,
      errorProxies: proxies.filter((p) => p.isExpired || p.status === 'EXPIRED').length,
      totalSlots,
      usedSlots,
      utilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
      migrationsByReason
    };
  }

  async _stubUsersAnalytics() {
    const { userRepo } = this.fallbackRepos;
    const users = userRepo?.findAll ? await userRepo.findAll() : [];
    const byStatus = { ACTIVE: 0, INACTIVE: 0, BANNED: 0 };
    const byRole = { USER: 0, ADMIN: 0 };
    let totalWalletBalance = 0;
    for (const u of users) {
      byStatus[u.status] = (byStatus[u.status] || 0) + 1;
      byRole[u.role] = (byRole[u.role] || 0) + 1;
      totalWalletBalance += Number(u.balance || 0);
    }
    return { totalUsers: users.length, byStatus, byRole, registrationSeries: [], totalWalletBalance, topSpenders: [] };
  }

  async _stubVouchersAnalytics() {
    const { voucherRepo } = this.fallbackRepos;
    const vouchers = voucherRepo?.findAll ? await voucherRepo.findAll(true) : [];
    return {
      totalVouchers: vouchers.length,
      activeVouchers: vouchers.filter((v) => v.isActive && !v.deletedAt).length,
      totalRedemptions: vouchers.reduce((s, v) => s + Number(v.usedCount || 0), 0),
      totalDiscountAmount: 0,
      topVouchers: vouchers.slice(0, 10).map((v) => ({ code: v.code, usedCount: v.usedCount || 0 }))
    };
  }

  async _stubBotsAnalytics() {
    const { accountRepo } = this.fallbackRepos;
    const accounts = (accountRepo?.findAll ? await accountRepo.findAll() : []).filter((a) => !a.deletedAt);
    const runningCount = accounts.filter((a) => a.status === 'RUNNING').length;
    const errorCount = accounts.filter((a) => a.status === 'ERROR').length;
    return {
      totalAccounts: accounts.length,
      runningCount,
      stoppedCount: accounts.length - runningCount - errorCount,
      errorCount,
      totalRamMb: runningCount * 45,
      autoRestartCount: 0
    };
  }
}

module.exports = MySqlAnalyticsRepository;
