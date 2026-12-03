const Transaction = require('../../domain/entities/Transaction');
const RentalRefundCalculator = require('../../domain/services/RentalRefundCalculator');
const { BadRequestException, NotFoundException } = require('../../domain/errors');

const EXTEND_BILLING_MODES = ['FREE', 'PLAN_PRICE', 'DISCOUNT_PERCENT'];
const DEFAULT_DURATION_DISCOUNTS = { 1: 0, 3: 10, 6: 20, 12: 30 };

/**
 * AdminRentalBillingHelper (Application Service)
 * Encapsulates rental extend pricing, tiered duration discounts, weighted effectivePriceMonth dilution,
 * wallet debit, and double-entry external cash ledger recording.
 */
class AdminRentalBillingHelper {
  static async resolvePricingContext(settingRepo, account) {
    let planBasePrice = Math.max(0, Number(account.effectivePriceMonth ?? 50000));
    let durationDiscounts = { ...DEFAULT_DURATION_DISCOUNTS };
    try {
      let rules = settingRepo ? await settingRepo.get('rental_allocation_rules') : null;
      if (typeof rules === 'string') {
        try { rules = JSON.parse(rules); } catch (_) { rules = null; }
      }
      const planKey = String(account.rentalPlan || '').toUpperCase();
      if (rules?.plans && planKey && rules.plans[planKey]?.priceMonth !== undefined) {
        const p = Number(rules.plans[planKey].priceMonth);
        if (Number.isFinite(p) && p >= 0) planBasePrice = p;
      }
      if (rules?.durationDiscounts && typeof rules.durationDiscounts === 'object' && !Array.isArray(rules.durationDiscounts)) {
        durationDiscounts = { ...rules.durationDiscounts };
      }
    } catch (_) {}
    return { planBasePrice, durationDiscounts };
  }

  static async resolvePlanBasePrice(settingRepo, account) {
    const ctx = await AdminRentalBillingHelper.resolvePricingContext(settingRepo, account);
    return ctx.planBasePrice;
  }

  static resolveDurationDiscountPercent(durationDiscounts, days) {
    const numDays = Math.max(0, Number(days || 0));
    let bestMonths = 0;
    let bestPct = 0;
    for (const [k, rawPct] of Object.entries(durationDiscounts || {})) {
      const m = Number(k);
      const pct = Number(rawPct);
      if (!Number.isFinite(m) || m <= 0 || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
      if (numDays >= m * 30 && m > bestMonths) {
        bestMonths = m;
        bestPct = pct;
      }
    }
    return bestPct;
  }

  static async executeExtend({
    account,
    days,
    reason,
    billingMode = 'FREE',
    discountPercent = 0,
    applyDurationDiscount = true,
    deductUserWallet = false,
    actor = null,
    deps = {}
  }) {
    const cleanMode = String(billingMode || 'FREE').trim().toUpperCase();
    if (!EXTEND_BILLING_MODES.includes(cleanMode)) {
      throw new BadRequestException(`Chế độ tính phí gia hạn không hợp lệ (${EXTEND_BILLING_MODES.join(', ')})!`);
    }
    const cleanDiscountPct = Math.min(100, Math.max(0, Number(discountPercent || 0)));
    const now = Date.now();
    const beforeEffectivePrice = Number(account.effectivePriceMonth ?? 50000);
    const currentExpiryMs = account.rentalExpiresAt ? new Date(account.rentalExpiresAt).getTime() : 0;
    const baseMs = currentExpiryMs > now ? currentExpiryMs : now;

    let rawPrice = 0;
    let tierDiscountPct = 0;
    let tierSavings = 0;
    let chargedAmount = 0;
    if (cleanMode === 'PLAN_PRICE' || cleanMode === 'DISCOUNT_PERCENT') {
      const { planBasePrice, durationDiscounts } = await AdminRentalBillingHelper.resolvePricingContext(deps.settingRepo, account);
      rawPrice = Math.round((planBasePrice * days) / 30);
      tierDiscountPct = applyDurationDiscount !== false
        ? AdminRentalBillingHelper.resolveDurationDiscountPercent(durationDiscounts, days)
        : 0;
      tierSavings = Math.floor((rawPrice * tierDiscountPct) / 100);
      const afterTierPrice = Math.max(0, rawPrice - tierSavings);
      chargedAmount = cleanMode === 'DISCOUNT_PERCENT'
        ? Math.max(0, Math.round(afterTierPrice * (1 - cleanDiscountPct / 100)))
        : afterTierPrice;
    }

    const afterEffectivePrice = RentalRefundCalculator.calculateWeightedEffectivePrice({
      currentExpiryMs,
      now,
      currentEffectivePriceMonth: beforeEffectivePrice,
      addedDays: days,
      chargedAmount
    });

    account.rentalExpiresAt = new Date(baseMs + days * 86400 * 1000);
    account.effectivePriceMonth = afterEffectivePrice;
    account.updatedAt = new Date(now);

    const runWork = async (conn) => {
      let tx = null;
      let topupTx = null;
      if (chargedAmount > 0 && account.userId) {
        const user = typeof deps.userRepo?.findByIdForUpdate === 'function'
          ? await deps.userRepo.findByIdForUpdate(account.userId, conn)
          : await deps.userRepo?.findById?.(account.userId, conn);
        if (deductUserWallet) {
          if (!user) throw new NotFoundException('Không tìm thấy chủ sở hữu để trừ ví!');
          if (Number(user.balance || 0) < chargedAmount) {
            throw new BadRequestException(`Số dư ví người dùng không đủ (cần ${chargedAmount}đ, hiện có ${user.balance}đ)!`);
          }
          const balanceBefore = Number(user.balance || 0);
          const balanceAfter = balanceBefore - chargedAmount;
          await deps.userRepo.updateBalance(user.id, -chargedAmount, conn);
          tx = new Transaction({
            userId: user.id,
            accountId: account.id,
            actorId: actor?.actorId || null,
            type: 'RENEWAL',
            amount: -chargedAmount,
            balanceBefore,
            balanceAfter,
            description: `Admin gia hạn bot [${account.username || account.id}] +${days} ngày (${cleanMode}): ${reason}`,
            status: 'SUCCESS'
          });
          await deps.transactionRepo.save(tx, conn);
          if (deps.sseEventBus) {
            try { deps.sseEventBus.broadcast('balance-updated', { userId: user.id, newBalance: balanceAfter }); } catch (_) {}
          }
        } else if (user && deps.transactionRepo?.save) {
          const currentBal = Number(user.balance || 0);
          topupTx = new Transaction({
            userId: user.id,
            accountId: account.id,
            actorId: actor?.actorId || null,
            type: 'TOPUP',
            amount: chargedAmount,
            cashAmount: chargedAmount,
            bonusAmount: 0,
            balanceBefore: currentBal,
            balanceAfter: currentBal + chargedAmount,
            description: `Admin ghi nhận thu trực tiếp (gia hạn bot [${account.username || account.id}] +${days} ngày): ${reason}`,
            status: 'SUCCESS'
          });
          tx = new Transaction({
            userId: user.id,
            accountId: account.id,
            actorId: actor?.actorId || null,
            type: 'RENEWAL',
            amount: -chargedAmount,
            balanceBefore: currentBal + chargedAmount,
            balanceAfter: currentBal,
            description: `Admin gia hạn bot [${account.username || account.id}] +${days} ngày (${cleanMode}): ${reason}`,
            status: 'SUCCESS'
          });
          await deps.transactionRepo.save(topupTx, conn);
          await deps.transactionRepo.save(tx, conn);
        }
      }
      await deps.accountRepo.save(account, conn);
      return { tx, topupTx };
    };

    const txRes = deps.transactionManager ? await deps.transactionManager.withTransaction(runWork) : await runWork(null);
    return {
      cleanMode,
      cleanDiscountPct,
      tierDiscountPct,
      rawPrice,
      tierSavings,
      chargedAmount,
      beforeEffectivePrice,
      afterEffectivePrice,
      tx: txRes.tx,
      topupTx: txRes.topupTx
    };
  }
}

module.exports = AdminRentalBillingHelper;
