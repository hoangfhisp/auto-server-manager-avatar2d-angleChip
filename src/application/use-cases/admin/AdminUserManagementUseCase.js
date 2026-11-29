const { BadRequestException, NotFoundException } = require('../../../domain/errors');

const VALID_STATUSES = ['ACTIVE', 'INACTIVE', 'BANNED'];
const VALID_ROLES = ['USER', 'ADMIN'];

/**
 * AdminUserManagementUseCase (Application Layer)
 * Admin 360 user inspection, status/role control, and session revocation.
 */
class AdminUserManagementUseCase {
  constructor({ userRepo, accountRepo = null, transactionRepo = null, refreshTokenRepo = null, multiBotManager = null, auditLogService = null }) {
    this.userRepo = userRepo;
    this.accountRepo = accountRepo;
    this.transactionRepo = transactionRepo;
    this.refreshTokenRepo = refreshTokenRepo;
    this.multiBotManager = multiBotManager;
    this.auditLogService = auditLogService;
  }

  _serializeUser(u) {
    return {
      id: u.id,
      email: u.email,
      phone: u.phone || '',
      role: String(u.role || 'USER').toUpperCase(),
      status: String(u.status || 'ACTIVE').toUpperCase(),
      balance: Number(u.balance ?? 0),
      tokenVersion: Number(u.tokenVersion ?? 1),
      lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : null,
      updatedAt: u.updatedAt ? new Date(u.updatedAt).toISOString() : null
    };
  }

  async listUsers({ page = 1, limit = 20, search = '', role = '', status = '' } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const normRole = String(role || '').trim().toUpperCase().replace(/^ALL$/, '');
    const normStatus = String(status || '').trim().toUpperCase().replace(/^ALL$/, '');

    if (typeof this.userRepo.findPaginated === 'function') {
      const res = await this.userRepo.findPaginated({ page: p, limit: l, search, role: normRole, status: normStatus });
      return { items: (res.items || []).map(u => this._serializeUser(u)), total: Number(res.total || 0), page: Number(res.page || p), limit: Number(res.limit || l) };
    }

    let items = await this.userRepo.findAll();
    if (normRole) items = items.filter(u => String(u.role || '').toUpperCase() === normRole);
    if (normStatus) items = items.filter(u => String(u.status || '').toUpperCase() === normStatus);
    if (search) {
      const kw = String(search).trim().toLowerCase();
      items = items.filter(u => (u.email && u.email.toLowerCase().includes(kw)) || (u.phone && String(u.phone).toLowerCase().includes(kw)) || String(u.id).toLowerCase().includes(kw));
    }
    return { items: items.slice((p - 1) * l, p * l).map(u => this._serializeUser(u)), total: items.length, page: p, limit: l };
  }

  async getUserDetail(userId) {
    if (!userId) throw new BadRequestException('Thiếu userId!');
    const user = await this.userRepo.findById(userId);
    if (!user) throw new NotFoundException(`Không tìm thấy người dùng [${userId}]!`);

    const accounts = this.accountRepo?.findByUserId ? await this.accountRepo.findByUserId(userId) : [];
    const txs = this.transactionRepo?.findByUserId ? await this.transactionRepo.findByUserId(userId, { limit: 50, offset: 0 }) : [];

    const now = Date.now();
    const serializedAccounts = accounts.map(a => ({
      ...(typeof a.toPublicJson === 'function' ? a.toPublicJson() : { ...a }),
      isRunning: Boolean(this.multiBotManager?.isAccountRunning?.(a.id))
    }));
    const serializedTxs = txs.map(t => (typeof t.toPublicJson === 'function' ? t.toPublicJson() : { ...t }));

    const stats = {
      totalAccounts: serializedAccounts.length,
      activeRentals: accounts.filter(a => !a.deletedAt && a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now).length,
      runningBots: serializedAccounts.filter(a => a.isRunning).length,
      totalTransactions: serializedTxs.length,
      totalTopup: serializedTxs.filter(t => t.type === 'TOPUP' && t.status === 'SUCCESS').reduce((s, t) => s + Number(t.cashAmount || t.amount || 0), 0),
      totalSpent: serializedTxs.filter(t => (t.type === 'RENTAL' || t.type === 'RENEWAL') && t.status === 'SUCCESS').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0)
    };

    return { user: this._serializeUser(user), accounts: serializedAccounts, transactions: serializedTxs, stats };
  }

  async updateStatus({ userId, status, stopRunningBots = false, reason = '', actor = null }) {
    const nextStatus = String(status || '').trim().toUpperCase();
    if (!VALID_STATUSES.includes(nextStatus)) throw new BadRequestException(`Trạng thái không hợp lệ (${VALID_STATUSES.join(', ')})!`);
    const existing = await this.userRepo.findById(userId);
    if (!existing) throw new NotFoundException(`Không tìm thấy người dùng [${userId}]!`);

    const prevStatus = String(existing.status || 'ACTIVE').toUpperCase();
    let updatedUser;
    if (typeof this.userRepo.updateStatus === 'function') {
      updatedUser = await this.userRepo.updateStatus(userId, nextStatus);
    } else {
      existing.status = nextStatus;
      updatedUser = await this.userRepo.save(existing);
    }

    let stoppedBotsCount = 0;
    if (stopRunningBots && this.accountRepo && this.multiBotManager) {
      for (const acc of await this.accountRepo.findByUserId(userId)) {
        if (this.multiBotManager.isAccountRunning?.(acc.id)) {
          try { await this.multiBotManager.stopAccount(acc.id); stoppedBotsCount += 1; } catch (e) {}
        }
      }
    }

    await this._writeAudit(actor, 'USER_STATUS_UPDATED', userId, { status: prevStatus }, { status: nextStatus }, {
      stopRunningBots: Boolean(stopRunningBots),
      stoppedBotsCount,
      reason: String(reason || '').trim()
    });
    return { user: this._serializeUser(updatedUser || existing), stoppedBotsCount };
  }

  async updateRole({ userId, role, reason = '', actor = null }) {
    const nextRole = String(role || '').trim().toUpperCase();
    if (!VALID_ROLES.includes(nextRole)) throw new BadRequestException(`Vai trò không hợp lệ (${VALID_ROLES.join(', ')})!`);
    const existing = await this.userRepo.findById(userId);
    if (!existing) throw new NotFoundException(`Không tìm thấy người dùng [${userId}]!`);

    const prevRole = String(existing.role || 'USER').toUpperCase();
    let updatedUser;
    if (typeof this.userRepo.updateRole === 'function') {
      updatedUser = await this.userRepo.updateRole(userId, nextRole);
    } else {
      existing.role = nextRole;
      updatedUser = await this.userRepo.save(existing);
    }

    await this._writeAudit(actor, 'USER_ROLE_UPDATED', userId, { role: prevRole }, { role: nextRole }, { reason: String(reason || '').trim() });
    return { user: this._serializeUser(updatedUser || existing) };
  }

  async revokeSessions({ userId, reason = '', actor = null }) {
    const existing = await this.userRepo.findById(userId);
    if (!existing) throw new NotFoundException(`Không tìm thấy người dùng [${userId}]!`);

    const prevTv = Number(existing.tokenVersion ?? 1);
    if (typeof this.userRepo.incrementTokenVersion === 'function') {
      await this.userRepo.incrementTokenVersion(userId);
    } else {
      existing.tokenVersion = prevTv + 1;
      await this.userRepo.save(existing);
    }
    if (this.refreshTokenRepo?.revokeAllForUser) await this.refreshTokenRepo.revokeAllForUser(userId);

    const updated = await this.userRepo.findById(userId);
    const nextTv = Number(updated?.tokenVersion ?? (prevTv + 1));
    await this._writeAudit(actor, 'USER_SESSIONS_REVOKED', userId, { tokenVersion: prevTv }, { tokenVersion: nextTv }, { reason: String(reason || '').trim() });
    return { userId, revoked: true, tokenVersion: nextTv };
  }

  async _writeAudit(actor, action, targetId, beforeState, afterState, metadata) {
    if (!this.auditLogService || typeof this.auditLogService.log !== 'function') return;
    try {
      await this.auditLogService.log({
        actorId: actor?.actorId || null,
        actorEmail: actor?.actorEmail || null,
        actorRole: actor?.actorRole || null,
        action,
        targetType: 'USER',
        targetId,
        beforeState,
        afterState,
        metadata,
        ipAddress: actor?.ipAddress || null
      });
    } catch (e) {}
  }
}

module.exports = AdminUserManagementUseCase;
