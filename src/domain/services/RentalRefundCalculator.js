/**
 * RentalRefundCalculator (Domain Service)
 * Pure business math shared between User CancelSlotUseCase and AdminRentalManagementUseCase.
 * Zero external dependencies.
 */
class RentalRefundCalculator {
  /**
   * Computes pro-rata refund preview for an active/expired rental slot.
   */
  static calculateRefundPreview({ effectivePriceMonth = 50000, rentalExpiresAt, cancelFeePercent = 10, now = Date.now() } = {}) {
    const currentExpiryMs = rentalExpiresAt ? new Date(rentalExpiresAt).getTime() : 0;
    const remainingMs = Math.max(0, currentExpiryMs - now);
    const remainingSeconds = Math.round(remainingMs / 1000);
    const totalMonthSeconds = 30 * 86400;
    const effPrice = Math.max(0, Number(effectivePriceMonth ?? 50000));
    const feePct = Math.min(100, Math.max(0, Number(cancelFeePercent ?? 10)));

    const grossRefund = remainingSeconds > 0
      ? Math.floor((remainingSeconds / totalMonthSeconds) * effPrice)
      : 0;
    const cancelFee = Math.floor((grossRefund * feePct) / 100);
    const refundAmount = Math.max(0, grossRefund - cancelFee);

    const remainingDays = Math.floor(remainingMs / 86400000);
    const remainingHours = Math.floor((remainingMs % 86400000) / 3600000);
    const remainingDurationStr = remainingDays > 0
      ? `${remainingDays} ngày ${remainingHours} giờ`
      : `${remainingHours} giờ`;

    return {
      remainingMs,
      remainingSeconds,
      remainingDays,
      remainingHours,
      remainingDurationStr,
      effectivePriceMonth: effPrice,
      grossRefund,
      cancelFeePercent: feePct,
      cancelFee,
      refundAmount
    };
  }

  /**
   * Computes weighted-average effectivePriceMonth after extending a slot by addedDays.
   * Prevents users from profiting on refunds when Admin grants FREE or discounted days.
   */
  static calculateWeightedEffectivePrice({
    currentExpiryMs = 0,
    now = Date.now(),
    currentEffectivePriceMonth = 50000,
    addedDays = 0,
    chargedAmount = 0
  } = {}) {
    const remainingMs = Math.max(0, (currentExpiryMs || 0) - now);
    const addedMs = Math.max(0, Number(addedDays || 0)) * 86400 * 1000;
    const totalNewMs = remainingMs + addedMs;
    if (totalNewMs <= 0) return 0;

    const monthMs = 30 * 86400 * 1000;
    const oldValue = (remainingMs / monthMs) * Math.max(0, Number(currentEffectivePriceMonth ?? 50000));
    const totalValue = oldValue + Math.max(0, Number(chargedAmount || 0));
    return Math.max(0, Math.round((totalValue * monthMs) / totalNewMs));
  }
}

module.exports = RentalRefundCalculator;
