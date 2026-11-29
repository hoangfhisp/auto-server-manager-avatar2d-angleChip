const { BadRequestException } = require('../errors');
const { uuidv7 } = require('../../shared/utils/uuid');

/**
 * Transaction Entity (Domain Layer)
 * Tracks all balance changes (Top-up, Slot Rental, Renewal, Refund).
 */
class Transaction {
  constructor({
    id,
    userId,
    accountId = null,
    actorId = null,
    type = 'TOPUP',
    amount = 0,
    cashAmount = 0,
    bonusAmount = 0,
    balanceBefore = 0,
    balanceAfter = 0,
    description = '',
    voucherCode = null,
    orderCode = null,
    showAdminIdentity = false,
    idempotencyKey = null,
    status = 'SUCCESS',
    createdAt = null,
    updatedAt = null
  }) {
    this.id = id || uuidv7();
    this.userId = userId;
    this.accountId = accountId || null;
    this.actorId = actorId || null;
    this.orderCode = orderCode ? Number(orderCode) : null;
    const tUpper = String(type || 'TOPUP').toUpperCase();
    this.type = ['TOPUP', 'RENTAL', 'RENEWAL', 'REFUND', 'ADMIN_CREDIT', 'ADMIN_DEBIT'].includes(tUpper) ? tUpper : 'TOPUP';
    this.amount = parseInt(amount || 0, 10);
    this.cashAmount = Math.max(0, parseInt(cashAmount || 0, 10) || 0);
    this.bonusAmount = Math.max(0, parseInt(bonusAmount || 0, 10) || 0);
    this.balanceBefore = Math.max(0, parseInt(balanceBefore || 0, 10));
    this.balanceAfter = Math.max(0, parseInt(balanceAfter || 0, 10));
    this.description = String(description || '').trim();
    this.voucherCode = voucherCode ? String(voucherCode).trim().toUpperCase() : null;
    this.showAdminIdentity = Boolean(showAdminIdentity);
    this.idempotencyKey = idempotencyKey ? String(idempotencyKey).trim() : null;
    const sUpper = String(status || 'SUCCESS').toUpperCase();
    this.status = ['SUCCESS', 'PENDING', 'FAILED', 'CANCELLED'].includes(sUpper) ? sUpper : 'SUCCESS';
    this.createdAt = createdAt ? new Date(createdAt) : new Date();
    this.updatedAt = updatedAt ? new Date(updatedAt) : null;
  }

  validate() {
    if (!this.userId) {
      throw new BadRequestException('userId không được để trống trong giao dịch!');
    }
  }

  toPersistenceJson() {
    return {
      id: this.id,
      user_id: this.userId,
      account_id: this.accountId,
      actor_id: this.actorId,
      order_code: this.orderCode,
      type: this.type,
      amount: this.amount,
      cash_amount: this.cashAmount,
      bonus_amount: this.bonusAmount,
      balance_before: this.balanceBefore,
      balance_after: this.balanceAfter,
      description: this.description,
      voucher_code: this.voucherCode,
      show_admin_identity: this.showAdminIdentity ? 1 : 0,
      idempotency_key: this.idempotencyKey,
      status: this.status,
      created_at: this.createdAt,
      updated_at: this.updatedAt
    };
  }

  toPublicJson() {
    return {
      id: this.id,
      userId: this.userId,
      accountId: this.accountId,
      actorId: this.actorId,
      orderCode: this.orderCode,
      type: this.type,
      amount: this.amount,
      cashAmount: this.cashAmount,
      bonusAmount: this.bonusAmount,
      balanceBefore: this.balanceBefore,
      balanceAfter: this.balanceAfter,
      description: this.description,
      voucherCode: this.voucherCode,
      showAdminIdentity: this.showAdminIdentity,
      idempotencyKey: this.idempotencyKey,
      status: this.status,
      createdAt: this.createdAt ? this.createdAt.toISOString() : null,
      updatedAt: this.updatedAt ? this.updatedAt.toISOString() : null
    };
  }
}

module.exports = Transaction;
