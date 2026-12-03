const Transaction = require('../../../domain/entities/Transaction');
const RentalRefundCalculator = require('../../../domain/services/RentalRefundCalculator');
const AdminRentalBillingHelper = require('../../services/AdminRentalBillingHelper');
const { BadRequestException, NotFoundException } = require('../../../domain/errors');
const RmsWriter = require('../../../infrastructure/storage/RmsWriter');

const FORCE_CANCEL_MODES = ['NO_REFUND', 'PRO_RATA', 'FULL_REFUND', 'CUSTOM'];

/**
 * AdminRentalManagementUseCase (Application Layer)
 * Lists all rentals (ACTIVE/EXPIRED/CANCELLED), extends expiry, and force-cancels with 4 refund modes.
 */
class AdminRentalManagementUseCase {
  constructor({ accountRepo, userRepo, transactionRepo, settingRepo = null, multiBotManager = null, transactionManager = null, sseEventBus = null, auditLogService = null }) {
    this.accountRepo = accountRepo;
    this.userRepo = userRepo;
    this.transactionRepo = transactionRepo;
    this.settingRepo = settingRepo;
    this.multiBotManager = multiBotManager;
    this.transactionManager = transactionManager;
    this.sseEventBus = sseEventBus;
    this.auditLogService = auditLogService;
  }

  async listRentals({ page = 1, limit = 20, status = 'ALL', userId = '', search = '' } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const statusFilter = String(status || 'ALL').trim().toUpperCase();

    const rawAccounts = typeof this.accountRepo.findAllWithDeleted === 'function'
      ? await this.accountRepo.findAllWithDeleted()
      : await this.accountRepo.findAll(true);

    const emailMap = await this._buildUserEmailMap();
    const now = Date.now();

    let items = (rawAccounts || []).filter(a => Boolean(a.userId || a.rentalPlan || a.rentalExpiresAt)).map(a => {
      const pub = typeof a.toPublicJson === 'function' ? a.toPublicJson() : { ...a };
      const rentalStatus = a.deletedAt ? 'CANCELLED' : (a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now ? 'ACTIVE' : 'EXPIRED');
      return { ...pub, userEmail: a.userId ? (emailMap.get(a.userId) || null) : null, rentalStatus, isRunning: Boolean(this.multiBotManager?.isAccountRunning?.(a.id)) };
    });

    if (statusFilter && statusFilter !== 'ALL') items = items.filter(a => a.rentalStatus === statusFilter);
    if (userId) items = items.filter(a => a.userId === userId);
    if (search) {
      const kw = String(search).trim().toLowerCase();
      items = items.filter(a => String(a.id).toLowerCase().includes(kw) || String(a.username || '').toLowerCase().includes(kw) || String(a.userEmail || '').toLowerCase().includes(kw) || String(a.rentalPlan || '').toLowerCase().includes(kw));
    }

    items.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return { items: items.slice((p - 1) * l, p * l), total: items.length, page: p, limit: l };
  }

  async _getCancellationFeePercent() {
    let feePct = 10;
    try {
      const feeCfg = this.settingRepo ? await this.settingRepo.get('rental_cancel_fee_percent') : null;
      if (feeCfg !== null && feeCfg !== undefined && feeCfg !== '' && typeof feeCfg !== 'boolean') {
        const p = Number(feeCfg);
        if (Number.isFinite(p) && p >= 0 && p <= 100) feePct = p;
      }
      let rules = this.settingRepo ? await this.settingRepo.get('rental_allocation_rules') : null;
      if (typeof rules === 'string') { try { rules = JSON.parse(rules); } catch (_) { rules = null; } }
      if (rules?.cancellationFeePercent !== undefined && rules?.cancellationFeePercent !== null && rules?.cancellationFeePercent !== '') {
        const p = Number(rules.cancellationFeePercent);
        if (Number.isFinite(p) && p >= 0 && p <= 100) feePct = p;
      }
    } catch (_) {}
    return feePct;
  }

  async getCancelPreview({ accountId } = {}) {
    const account = await this.accountRepo.findById(accountId);
    if (!account || account.deletedAt) throw new NotFoundException(`Không tìm thấy tài khoản thuê [${accountId}]!`);
    const [cancelFeePercent, pricing] = await Promise.all([
      this._getCancellationFeePercent(),
      AdminRentalBillingHelper.resolvePricingContext(this.settingRepo, account)
    ]);
    const preview = RentalRefundCalculator.calculateRefundPreview({ effectivePriceMonth: account.effectivePriceMonth ?? 50000, rentalExpiresAt: account.rentalExpiresAt, cancelFeePercent, now: Date.now() });
    return { accountId: account.id, username: account.username, rentalPlan: account.rentalPlan, planBasePrice: pricing.planBasePrice, durationDiscounts: pricing.durationDiscounts, ...preview };
  }

  async extendRental({ accountId, days, reason = '', billingMode = 'FREE', discountPercent = 0, applyDurationDiscount = true, deductUserWallet = false, actor = null }) {
    const numDays = Number(days);
    if (!Number.isFinite(numDays) || numDays <= 0) throw new BadRequestException('Số ngày gia hạn phải là số dương lớn hơn 0!');
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw new BadRequestException('Vui lòng nhập lý do gia hạn!');

    const account = await this.accountRepo.findById(accountId);
    if (!account || account.deletedAt) throw new NotFoundException(`Không tìm thấy tài khoản thuê [${accountId}]!`);

    const beforeExpiry = account.rentalExpiresAt ? new Date(account.rentalExpiresAt).toISOString() : null;
    const ext = await AdminRentalBillingHelper.executeExtend({
      account, days: numDays, reason: cleanReason, billingMode, discountPercent, applyDurationDiscount, deductUserWallet, actor,
      deps: { accountRepo: this.accountRepo, userRepo: this.userRepo, transactionRepo: this.transactionRepo, settingRepo: this.settingRepo, transactionManager: this.transactionManager, sseEventBus: this.sseEventBus }
    });

    await this._writeAudit(
      actor, 'RENTAL_EXTENDED', accountId,
      { rentalExpiresAt: beforeExpiry, effectivePriceMonth: ext.beforeEffectivePrice },
      { rentalExpiresAt: account.rentalExpiresAt.toISOString(), effectivePriceMonth: ext.afterEffectivePrice },
      { days: numDays, billingMode: ext.cleanMode, durationDiscountPercent: ext.tierDiscountPct, discountPercent: ext.cleanDiscountPct, chargedAmount: ext.chargedAmount, deductUserWallet: Boolean(deductUserWallet), reason: cleanReason }
    );
    return {
      account: typeof account.toPublicJson === 'function' ? account.toPublicJson() : account,
      chargedAmount: ext.chargedAmount, billingMode: ext.cleanMode, durationDiscountPercent: ext.tierDiscountPct, effectivePriceMonth: ext.afterEffectivePrice,
      transaction: ext.tx ? ext.tx.toPublicJson() : null, topupTransaction: ext.topupTx ? ext.topupTx.toPublicJson() : null
    };
  }

  async forceCancelRental({ accountId, refundAmount, mode, refundMode, applyCancellationFee = true, reason = '', actor = null }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) throw new BadRequestException('Vui lòng nhập lý do hủy thuê!');

    const account = await this.accountRepo.findById(accountId);
    if (!account || account.deletedAt) throw new NotFoundException(`Không tìm thấy tài khoản thuê [${accountId}] hoặc đã bị hủy!`);

    const now = Date.now();
    const { resolvedMode, finalRefund } = await this._resolveRefund(account, { refundAmount, mode, refundMode, applyCancellationFee, now });
    const beforeState = { deletedAt: null, rentalExpiresAt: account.rentalExpiresAt ? new Date(account.rentalExpiresAt).toISOString() : null, proxyId: account.proxyId || null };

    account.deletedAt = new Date(now);
    account.rentalExpiresAt = new Date(now);
    account.proxyId = null;
    account.updatedAt = new Date(now);

    const runWork = async (conn) => {
      await this.accountRepo.save(account, conn);
      let refundTx = null;
      let balanceAfter = null;
      if (finalRefund > 0 && account.userId) {
        const user = typeof this.userRepo.findByIdForUpdate === 'function'
          ? await this.userRepo.findByIdForUpdate(account.userId, conn)
          : await this.userRepo.findById(account.userId, conn);
        if (user) {
          const balanceBefore = Number(user.balance || 0);
          balanceAfter = balanceBefore + finalRefund;
          await this.userRepo.updateBalance(user.id, finalRefund, conn);
          refundTx = new Transaction({
            userId: user.id, accountId: account.id, actorId: actor?.actorId || null,
            type: 'REFUND', amount: finalRefund, balanceBefore, balanceAfter,
            description: `Admin hủy thuê bot [${account.username || account.id}]: ${cleanReason}`, status: 'SUCCESS'
          });
          await this.transactionRepo.save(refundTx, conn);
        }
      }
      return { refundTx, balanceAfter };
    };

    const txRes = this.transactionManager ? await this.transactionManager.withTransaction(runWork) : await runWork(null);

    if (this.multiBotManager?.stopAccount) {
      try { await this.multiBotManager.stopAccount(account.id); } catch (_) {}
    }
    if (account.username && account.username.trim()) {
      try { RmsWriter.cleanAccountRmsDirs(account, await this.accountRepo.findAll()); } catch (_) {}
    }
    if (this.sseEventBus) {
      try {
        if (txRes.refundTx && txRes.balanceAfter !== null) this.sseEventBus.broadcast('balance-updated', { userId: account.userId, newBalance: txRes.balanceAfter });
        this.sseEventBus.broadcast('bot-status-changed', { accountId: account.id, userId: account.userId || null, status: 'STOPPED' });
      } catch (_) {}
    }

    await this._writeAudit(actor, 'RENTAL_FORCE_CANCELLED', accountId, beforeState, { deletedAt: account.deletedAt.toISOString(), rentalExpiresAt: account.rentalExpiresAt.toISOString(), proxyId: null }, {
      mode: resolvedMode, refundAmount: finalRefund, reason: cleanReason, refundTransactionId: txRes.refundTx?.id || null
    });

    return { account: typeof account.toPublicJson === 'function' ? account.toPublicJson() : account, refundTransaction: txRes.refundTx ? txRes.refundTx.toPublicJson() : null, refundAmount: finalRefund, mode: resolvedMode };
  }

  async _resolveRefund(account, { refundAmount, mode, refundMode, applyCancellationFee, now }) {
    if (refundAmount !== undefined) {
      if (refundAmount === null || typeof refundAmount === 'boolean' || typeof refundAmount === 'object' || (typeof refundAmount === 'string' && refundAmount.trim() === '')) {
        throw new BadRequestException('Số tiền hoàn phải là số không âm hợp lệ!');
      }
      const parsed = Number(refundAmount);
      if (!Number.isFinite(parsed) || parsed < 0) throw new BadRequestException('Số tiền hoàn phải là số không âm!');
    }
    const rawMode = mode || refundMode;
    const hasAmount = refundAmount !== undefined;
    const resolvedMode = rawMode ? String(rawMode).trim().toUpperCase() : (hasAmount ? 'CUSTOM' : 'NO_REFUND');
    if (!FORCE_CANCEL_MODES.includes(resolvedMode)) throw new BadRequestException(`Chế độ hoàn tiền không hợp lệ (${FORCE_CANCEL_MODES.join(', ')})!`);
    if (resolvedMode === 'NO_REFUND') return { resolvedMode, finalRefund: 0 };
    if (resolvedMode === 'CUSTOM') {
      if (!hasAmount) throw new BadRequestException('Vui lòng nhập số tiền hoàn cho chế độ CUSTOM!');
      return { resolvedMode, finalRefund: Math.round(Number(refundAmount)) };
    }
    const effPrice = Math.max(0, Number(account.effectivePriceMonth ?? 50000));
    if (resolvedMode === 'FULL_REFUND') {
      const fullPreview = RentalRefundCalculator.calculateRefundPreview({ effectivePriceMonth: effPrice, rentalExpiresAt: account.rentalExpiresAt, cancelFeePercent: 0, now });
      return { resolvedMode, finalRefund: fullPreview.grossRefund };
    }
    const feePct = applyCancellationFee === false ? 0 : await this._getCancellationFeePercent();
    const preview = RentalRefundCalculator.calculateRefundPreview({ effectivePriceMonth: effPrice, rentalExpiresAt: account.rentalExpiresAt, cancelFeePercent: feePct, now });
    return { resolvedMode, finalRefund: preview.refundAmount };
  }

  async _buildUserEmailMap() {
    const map = new Map();
    if (!this.userRepo?.findAll) return map;
    try { for (const u of await this.userRepo.findAll()) map.set(u.id, u.email); } catch (_) {}
    return map;
  }

  async _writeAudit(actor, action, targetId, beforeState, afterState, metadata) {
    if (!this.auditLogService?.log) return;
    try {
      await this.auditLogService.log({
        actorId: actor?.actorId || null, actorEmail: actor?.actorEmail || null, actorRole: actor?.actorRole || null,
        action, targetType: 'RENTAL', targetId, beforeState, afterState, metadata, ipAddress: actor?.ipAddress || null
      });
    } catch (_) {}
  }
}

module.exports = AdminRentalManagementUseCase;
