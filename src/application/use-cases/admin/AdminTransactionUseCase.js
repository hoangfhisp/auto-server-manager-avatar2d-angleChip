const { BadRequestException, ConflictException, NotFoundException } = require('../../../domain/errors');
const { DateTimeUtil } = require('../../../shared/utils/dateTime');

/**
 * AdminTransactionUseCase (Application Layer)
 * Admin transaction explorer and manual PayOS gateway reconciliation.
 */
class AdminTransactionUseCase {
  constructor({ transactionRepo, userRepo, payOsService = null, transactionManager = null, sseEventBus = null, auditLogService = null }) {
    this.transactionRepo = transactionRepo;
    this.userRepo = userRepo;
    this.payOsService = payOsService;
    this.transactionManager = transactionManager;
    this.sseEventBus = sseEventBus;
    this.auditLogService = auditLogService;
  }

  async listTransactions({ page = 1, limit = 20, type = '', status = '', userId = '', search = '', from: startDate = '', to: endDate = '' } = {}) {
    const p = Math.max(1, parseInt(page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const cleanType = String(type || '').trim().toUpperCase() === 'ALL' ? '' : String(type || '').trim().toUpperCase();
    const cleanStatus = String(status || '').trim().toUpperCase() === 'ALL' ? '' : String(status || '').trim().toUpperCase();

    const range = (startDate || endDate) ? DateTimeUtil.parseUtc7Range({ from: startDate, to: endDate }) : { fromDate: null, toDate: null };

    const emailMap = await this._buildUserEmailMap();
    let result;
    let summary;
    if (typeof this.transactionRepo.search === 'function') {
      result = await this.transactionRepo.search({ page: p, limit: l, type: cleanType, status: cleanStatus, userId, search, from: startDate, to: endDate });
      if (typeof this.transactionRepo.getSummary === 'function') {
        summary = await this.transactionRepo.getSummary({ type: cleanType, status: cleanStatus, userId, search, from: startDate, to: endDate });
      } else {
        const allMatched = await this.transactionRepo.search({ page: 1, limit: 10000, type: cleanType, status: cleanStatus, userId, search, from: startDate, to: endDate });
        summary = this._computeSummary(allMatched.items || []);
      }
    } else {
      const raw = typeof this.transactionRepo.findAll === 'function'
        ? await this.transactionRepo.findAll(10000, 0)
        : Array.from(this.transactionRepo.txs?.values?.() || []);
      const filtered = this._filterInMemory(raw, { type: cleanType, status: cleanStatus, userId, search, range, emailMap });
      summary = this._computeSummary(filtered);
      result = { items: filtered.slice((p - 1) * l, p * l), total: filtered.length, page: p, limit: l };
    }

    const items = (result.items || []).map(tx => {
      const pub = typeof tx.toPublicJson === 'function' ? tx.toPublicJson() : { ...tx };
      return { ...pub, userEmail: emailMap.get(pub.userId) || null, actorEmail: pub.actorId ? (emailMap.get(pub.actorId) || null) : null };
    });

    return { items, total: Number(result.total || 0), page: Number(result.page || p), limit: Number(result.limit || l), summary };
  }

  async reconcilePayos({ orderCode, actor = null }) {
    const numericCode = Number(orderCode);
    if (!Number.isSafeInteger(numericCode) || numericCode <= 0) {
      throw new BadRequestException('Mã đơn hàng PayOS không hợp lệ!');
    }
    if (!this.payOsService) throw new BadRequestException('Dịch vụ payOS chưa được khởi tạo!');

    const tx = await this.transactionRepo.findByOrderCode(numericCode);
    if (!tx) throw new NotFoundException(`Không tìm thấy giao dịch với orderCode [${numericCode}]!`);

    const gatewayInfo = typeof this.payOsService.getPaymentLinkInformation === 'function'
      ? await this.payOsService.getPaymentLinkInformation(numericCode)
      : await this.payOsService.getOrderStatus(numericCode);

    const gwStatus = String(gatewayInfo?.status || '').toUpperCase();
    if (gwStatus === 'PAID' && tx.status === 'PENDING') {
      return this._settlePaidOrder(tx, numericCode, gatewayInfo, actor);
    }

    if ((gwStatus === 'CANCELLED' || gwStatus === 'FAILED') && tx.status === 'PENDING') {
      if (typeof this.transactionRepo.claimPendingTransaction === 'function') {
        await this.transactionRepo.claimPendingTransaction(tx.id, { status: 'CANCELLED' });
      } else {
        await this.transactionRepo.update(tx.id, { status: 'CANCELLED' });
      }
      await this._writeAudit(actor, 'PAYOS_RECONCILED_CANCELLED', String(numericCode), { status: 'PENDING' }, { status: 'CANCELLED' }, { orderCode: numericCode });
      const refreshed = await this.transactionRepo.findByOrderCode(numericCode);
      return { orderCode: numericCode, status: gwStatus, reconciled: false, transaction: refreshed?.toPublicJson ? refreshed.toPublicJson() : refreshed };
    }

    return { orderCode: numericCode, status: gwStatus || tx.status, reconciled: false, transaction: typeof tx.toPublicJson === 'function' ? tx.toPublicJson() : tx };
  }

  async _settlePaidOrder(tx, numericCode, gatewayInfo, actor) {
    const expectedCash = Number(tx.cashAmount) > 0 ? Number(tx.cashAmount) : Number(tx.amount ?? 0);
    let rawAmount = expectedCash;
    if (gatewayInfo?.amount !== undefined && gatewayInfo?.amount !== null) {
      const rawGw = gatewayInfo.amount;
      const paidAmount = (typeof rawGw === 'boolean' || rawGw === '' || typeof rawGw === 'object') ? NaN : Number(rawGw);
      if (!Number.isFinite(paidAmount) || paidAmount < expectedCash) {
        throw new ConflictException(`Số tiền thanh toán từ PayOS (${Number.isFinite(paidAmount) ? paidAmount : rawGw}đ) nhỏ hơn số tiền đơn hàng (${expectedCash}đ)!`);
      }
      rawAmount = paidAmount;
    }
    const bonusAmount = Number(tx.bonusAmount) > 0
      ? Number(tx.bonusAmount)
      : (Number(tx.cashAmount) > 0 ? Math.max(0, Number(tx.amount || 0) - Number(tx.cashAmount)) : 0);
    const finalCredit = rawAmount + bonusAmount;

    const runWork = async (conn) => {
      const user = typeof this.userRepo.findByIdForUpdate === 'function'
        ? await this.userRepo.findByIdForUpdate(tx.userId, conn)
        : await this.userRepo.findById(tx.userId, conn);
      if (!user) throw new NotFoundException('Người dùng sở hữu đơn hàng không tồn tại!');

      const balanceBefore = Number(user.balance || 0);
      const balanceAfter = balanceBefore + finalCredit;
      const payload = { status: 'SUCCESS', amount: finalCredit, cashAmount: rawAmount, bonusAmount, balanceBefore, balanceAfter, description: tx.description || `A2A ${numericCode}` };

      const claimed = typeof this.transactionRepo.claimPendingTransaction === 'function'
        ? await this.transactionRepo.claimPendingTransaction(tx.id, payload, conn)
        : (await this.transactionRepo.update(tx.id, payload, conn), true);

      if (claimed) await this.userRepo.updateBalance(tx.userId, finalCredit, conn);
      return { claimed, balanceBefore, balanceAfter };
    };

    const res = this.transactionManager ? await this.transactionManager.withTransaction(runWork) : await runWork(null);
    if (res.claimed) {
      if (this.sseEventBus) {
        try { this.sseEventBus.broadcast('balance-updated', { userId: tx.userId, newBalance: res.balanceAfter }); } catch (e) {}
      }
      await this._writeAudit(actor, 'PAYOS_RECONCILED', String(numericCode), { status: 'PENDING', balance: res.balanceBefore }, { status: 'SUCCESS', balance: res.balanceAfter }, {
        orderCode: numericCode,
        userId: tx.userId,
        amount: finalCredit
      });
    }

    const updatedTx = await this.transactionRepo.findByOrderCode(numericCode);
    return { orderCode: numericCode, status: 'PAID', reconciled: Boolean(res.claimed), balanceAfter: res.balanceAfter, transaction: updatedTx?.toPublicJson ? updatedTx.toPublicJson() : updatedTx };
  }

  _filterInMemory(items, { type, status, userId, search, range, emailMap }) {
    let list = Array.isArray(items) ? [...items] : [];
    if (type) list = list.filter(t => String(t.type).toUpperCase() === type);
    if (status) list = list.filter(t => String(t.status).toUpperCase() === status);
    if (userId) list = list.filter(t => t.userId === userId);
    if (search) {
      const kw = String(search).trim().toLowerCase();
      list = list.filter(t => {
        const userEmail = emailMap && t.userId ? String(emailMap.get(t.userId) || '').toLowerCase() : '';
        return String(t.id).toLowerCase().includes(kw) || String(t.userId || '').toLowerCase().includes(kw) || userEmail.includes(kw) || String(t.description || '').toLowerCase().includes(kw) || String(t.voucherCode || '').toLowerCase().includes(kw) || String(t.orderCode || '').includes(kw);
      });
    }
    if (range?.fromDate) list = list.filter(t => new Date(t.createdAt).getTime() >= range.fromDate.getTime());
    if (range?.toDate) list = list.filter(t => new Date(t.createdAt).getTime() <= range.toDate.getTime());
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  }

  _computeSummary(items) {
    let totalAmount = 0;
    let totalCredit = 0;
    let totalDebit = 0;
    let pendingCount = 0;
    let successCount = 0;
    for (const t of items) {
      const amt = Number(t.amount || 0);
      totalAmount += amt;
      if (amt > 0) totalCredit += amt;
      else if (amt < 0) totalDebit += Math.abs(amt);
      if (t.status === 'PENDING') pendingCount += 1;
      if (t.status === 'SUCCESS') successCount += 1;
    }
    return { totalCount: items.length, totalAmount, totalCredit, totalDebit, pendingCount, successCount };
  }

  async _buildUserEmailMap() {
    const map = new Map();
    if (!this.userRepo || typeof this.userRepo.findAll !== 'function') return map;
    try {
      for (const u of await this.userRepo.findAll()) map.set(u.id, u.email);
    } catch (e) {}
    return map;
  }

  async _writeAudit(actor, action, targetId, beforeState, afterState, metadata) {
    if (!this.auditLogService || typeof this.auditLogService.log !== 'function') return;
    try {
      await this.auditLogService.log({
        actorId: actor?.actorId || null,
        actorEmail: actor?.actorEmail || null,
        actorRole: actor?.actorRole || null,
        action,
        targetType: 'TRANSACTION',
        targetId,
        beforeState,
        afterState,
        metadata,
        ipAddress: actor?.ipAddress || null
      });
    } catch (e) {}
  }
}

module.exports = AdminTransactionUseCase;
