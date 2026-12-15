const Transaction = require('../../../domain/entities/Transaction');
const AdminAdjustBalanceUseCase = require('../admin/AdminAdjustBalanceUseCase');
const { BadRequestException, ConflictException, ForbiddenException, NotFoundException } = require('../../../domain/errors');
const { formatMoney } = require('../../../shared/utils/formatters');
const AsyncMutex = require('../../../shared/utils/AsyncMutex');
const { validateAndNormalizeTopupSettings } = require('../../services/RentalAllocationConfigValidator');
const config = require('../../../../config');

/**
 * BillingUseCase (Application Layer)
 * Manages user balance, bonus top-up tiers, payOS payments, combined transaction history, and vouchers.
 */
class BillingUseCase {
  constructor(userRepo, transactionRepo, voucherRepo, settingRepo = null, payOsService = null, sseEventBus = null, transactionManager = null, adminAdjustBalanceUseCase = null, auditLogService = null, mutex = null) {
    this.userRepo = userRepo;
    this.transactionRepo = transactionRepo;
    this.voucherRepo = voucherRepo;
    this.settingRepo = settingRepo;
    this.payOsService = payOsService;
    this.sseEventBus = sseEventBus;
    this.transactionManager = transactionManager;
    this.auditLogService = auditLogService;
    this.mutex = mutex || AsyncMutex.globalAllocationMutex;
    this.adminAdjustBalanceUseCase = adminAdjustBalanceUseCase || new AdminAdjustBalanceUseCase({
      userRepo,
      transactionRepo,
      transactionManager,
      sseEventBus,
      auditLogService
    });
    this._pendingSweepTimer = null;
    this._pendingSweepTargetMs = null;
    this._pendingSweepFailures = 0;
    this._pendingSweepEpoch = 0;
  }

  stopPendingSweepTimer() {
    this._pendingSweepEpoch += 1;
    if (this._pendingSweepTimer) {
      clearTimeout(this._pendingSweepTimer);
      this._pendingSweepTimer = null;
    }
    this._pendingSweepTargetMs = null;
  }

  schedulePendingSweepAt(targetMs) {
    if (!Number.isFinite(targetMs)) return;
    if (this._pendingSweepTimer && this._pendingSweepTargetMs !== null && this._pendingSweepTargetMs <= targetMs) {
      return;
    }
    this.stopPendingSweepTimer();
    const delayMs = Math.max(1000, targetMs - Date.now());
    this._pendingSweepTargetMs = targetMs;
    this._pendingSweepTimer = setTimeout(() => {
      this._pendingSweepTimer = null;
      this._pendingSweepTargetMs = null;
      this.cleanupStalePendingPayOsOrders({ maxAgeMinutes: 15 })
        .then((res) => {
          if (res && Array.isArray(res.errors) && res.errors.length > 0) {
            this._pendingSweepFailures += 1;
            const backoffMs = Math.min(15 * 60 * 1000, 30000 * Math.pow(2, Math.min(5, this._pendingSweepFailures - 1)));
            this.schedulePendingSweepAt(Date.now() + backoffMs);
            return;
          }
          this._pendingSweepFailures = 0;
          this.scheduleNextPendingSweep({ maxAgeMinutes: 15 }).catch(() => {});
        })
        .catch(() => {
          this._pendingSweepFailures += 1;
          const backoffMs = Math.min(15 * 60 * 1000, 30000 * Math.pow(2, Math.min(5, this._pendingSweepFailures - 1)));
          this.schedulePendingSweepAt(Date.now() + backoffMs);
        });
    }, delayMs);
    if (this._pendingSweepTimer.unref) {
      this._pendingSweepTimer.unref();
    }
  }

  async _listPendingPayOsTransactions() {
    if (!this.transactionRepo) return [];
    let list = [];
    if (typeof this.transactionRepo.search === 'function') {
      const res = await this.transactionRepo.search({ page: 1, limit: 500, type: 'TOPUP', status: 'PENDING' });
      list = Array.isArray(res?.items) ? res.items : [];
    } else if (typeof this.transactionRepo.findAll === 'function') {
      const all = await this.transactionRepo.findAll(1000, 0);
      list = (Array.isArray(all) ? all : []).filter((t) => t.type === 'TOPUP' && t.status === 'PENDING');
    } else if (this.transactionRepo.txs instanceof Map) {
      list = Array.from(this.transactionRepo.txs.values()).filter((t) => t.type === 'TOPUP' && t.status === 'PENDING');
    }
    return list.filter((t) => t && t.orderCode && String(t.status).toUpperCase() === 'PENDING');
  }

  async scheduleNextPendingSweep({ maxAgeMinutes = 15 } = {}) {
    const epochAtStart = this._pendingSweepEpoch;
    const ageMs = Math.max(1, Number(maxAgeMinutes) || 15) * 60 * 1000;
    let earliestMs = Infinity;
    let pendingCount = 0;

    if (this.transactionRepo && typeof this.transactionRepo.findOldestPendingPayOsOrder === 'function') {
      const oldest = await this.transactionRepo.findOldestPendingPayOsOrder();
      if (this._pendingSweepEpoch !== epochAtStart) {
        return { scheduled: true, skippedRace: true };
      }
      if (!oldest) {
        this.stopPendingSweepTimer();
        return { scheduled: false, pendingCount: 0 };
      }
      pendingCount = 1;
      earliestMs = oldest.createdAt ? new Date(oldest.createdAt).getTime() : Date.now();
    } else {
      const pending = await this._listPendingPayOsTransactions();
      if (this._pendingSweepEpoch !== epochAtStart) {
        return { scheduled: true, skippedRace: true };
      }
      if (pending.length === 0) {
        this.stopPendingSweepTimer();
        return { scheduled: false, pendingCount: 0 };
      }
      pendingCount = pending.length;
      for (const tx of pending) {
        const createdMs = tx.createdAt ? new Date(tx.createdAt).getTime() : Date.now();
        if (Number.isFinite(createdMs) && createdMs < earliestMs) {
          earliestMs = createdMs;
        }
      }
    }

    const rawTargetMs = (Number.isFinite(earliestMs) ? earliestMs : Date.now()) + ageMs + 5000;
    const minBackoffTarget = this._pendingSweepFailures > 0
      ? Date.now() + Math.min(15 * 60 * 1000, 30000 * Math.pow(2, Math.min(5, this._pendingSweepFailures - 1)))
      : 0;
    const targetMs = Math.max(rawTargetMs, minBackoffTarget);
    this.schedulePendingSweepAt(targetMs);
    return { scheduled: true, pendingCount, targetMs };
  }

  async getCombinedHistory(userId, options = {}) {
    if (!userId) throw new BadRequestException('Vui lòng đăng nhập!');

    let page = 1;
    let limit = 15;
    let typeFilter = 'ALL';

    if (typeof options === 'number') {
      limit = options || 15;
      const offset = arguments[2] || 0;
      page = Math.floor(offset / limit) + 1;
    } else if (typeof options === 'object' && options !== null) {
      page = Math.max(1, parseInt(options.page || '1', 10));
      limit = Math.max(1, Math.min(100, parseInt(options.limit || '15', 10)));
      typeFilter = String(options.type || 'ALL').toUpperCase();
    }

    let types = null;
    if (typeFilter === 'TOPUP') {
      types = ['TOPUP'];
    } else if (typeFilter === 'RENTAL') {
      types = ['RENTAL', 'RENEWAL'];
    }

    const offset = (page - 1) * limit;

    let [txs, total] = await Promise.all([
      this.transactionRepo.findByUserId(userId, { limit, offset, types }),
      this.transactionRepo.countByUserId(userId, types)
    ]);

    const staleCutoffMs = Date.now() - 15 * 60 * 1000;
    const staleOnPage = txs.filter((t) =>
      t && t.type === 'TOPUP' && String(t.status).toUpperCase() === 'PENDING' &&
      t.orderCode && t.createdAt && new Date(t.createdAt).getTime() <= staleCutoffMs
    );
    if (staleOnPage.length > 0) {
      let timeoutHandle = null;
      const boundedReconcile = Promise.race([
        Promise.allSettled(staleOnPage.slice(0, 5).map((tx) => this._reconcileSinglePendingOrder(tx))),
        new Promise((resolve) => {
          timeoutHandle = setTimeout(resolve, 3000);
          if (timeoutHandle.unref) timeoutHandle.unref();
        })
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });
      await boundedReconcile.catch(() => {});
      [txs, total] = await Promise.all([
        this.transactionRepo.findByUserId(userId, { limit, offset, types }),
        this.transactionRepo.countByUserId(userId, types)
      ]);
    }

    const totalPages = Math.ceil(total / limit) || 1;
    const hasMore = page < totalPages;

    return {
      items: txs.map(t => t.toPublicJson()),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore
      }
    };
  }

  async getTopupPolicy() {
    let topupSettings = null;
    let rules = null;
    try {
      if (this.settingRepo) {
        topupSettings = await this.settingRepo.get('topup_settings');
        rules = await this.settingRepo.get('rental_allocation_rules');
      }
    } catch (e) {}

    const bonusTiers = topupSettings?.bonusTiers ?? rules?.topupBonusTiers ?? [
      { minAmount: 50000, bonusPercent: 5, desc: 'Nạp từ 50.000đ tặng 5%' },
      { minAmount: 200000, bonusPercent: 10, desc: 'Nạp từ 200.000đ tặng 10%' },
      { minAmount: 500000, bonusPercent: 15, desc: 'Nạp từ 500.000đ tặng 15%' },
      { minAmount: 1000000, bonusPercent: 20, desc: 'Nạp từ 1.000.000đ tặng 20%' }
    ];

    const topupPresets = topupSettings?.presets ?? rules?.topupPresets ?? [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000];
    const minAmount = topupSettings?.minAmount ?? rules?.minTopupAmount ?? 10000;

    const payosCfg = config.payos || {};
    const paymentCfg = config.payment || {};
    const isPayosEnabled = Boolean(payosCfg.enabled && payosCfg.clientId && payosCfg.apiKey && payosCfg.checksumKey);

    return {
      bonusTiers,
      topupPresets,
      minAmount,
      payos: {
        enabled: isPayosEnabled,
        bankAccount: payosCfg.bankAccount || paymentCfg.bankAccount || '',
        bankName: payosCfg.bankName || paymentCfg.bankName || '',
        accountName: payosCfg.accountName || paymentCfg.accountName || ''
      },
      bank: {
        bankName: paymentCfg.bankName || 'MBBank',
        bankAccount: paymentCfg.bankAccount || '',
        accountName: paymentCfg.accountName || ''
      }
    };
  }

  async topupBalance({ userId, amount, method = 'BANK_TRANSFER', description = '', actorId = null, idempotencyKey = null }) {
    if (!userId) throw new BadRequestException('Vui lòng đăng nhập!');
    const rawAmount = parseInt(amount, 10);
    if (!rawAmount || rawAmount <= 0) {
      throw new BadRequestException('Số tiền nạp phải lớn hơn 0!');
    }

    const cleanKey = idempotencyKey ? String(idempotencyKey).trim() : null;

    // 1. Calculate top-up bonus percent based on policy in DB
    let bonusPercent = 0;
    try {
      const policy = await this.getTopupPolicy();
      const eligibleTiers = (policy.bonusTiers || [])
        .filter(t => rawAmount >= t.minAmount)
        .sort((a, b) => b.minAmount - a.minAmount);
      if (eligibleTiers.length > 0) {
        bonusPercent = eligibleTiers[0].bonusPercent;
      }
    } catch (e) {}

    const bonusAmount = bonusPercent > 0 ? Math.round(rawAmount * (bonusPercent / 100)) : 0;
    const finalCredit = rawAmount + bonusAmount;
    const desc = description || 'NAP AVATAR2D AUTO';

    const runTopup = async (conn) => {
      if (cleanKey && typeof this.transactionRepo.findByIdempotencyKey === 'function') {
        const existingTx = await this.transactionRepo.findByIdempotencyKey(cleanKey, conn);
        if (existingTx) {
          if (String(existingTx.userId) !== String(userId) || Number(existingTx.amount) !== finalCredit) {
            throw new ConflictException('Idempotency key đã được sử dụng cho một giao dịch khác!');
          }
          return {
            idempotentReplay: true,
            tx: existingTx,
            balanceAfter: existingTx.balanceAfter
          };
        }
      }

      const user = typeof this.userRepo.findByIdForUpdate === 'function'
        ? await this.userRepo.findByIdForUpdate(userId, conn)
        : await this.userRepo.findById(userId, conn);
      if (!user) throw new BadRequestException('Người dùng không tồn tại!');

      const balanceBefore = user.balance;
      const balanceAfter = balanceBefore + finalCredit;

      await this.userRepo.updateBalance(userId, finalCredit, conn);

      const tx = new Transaction({
        userId,
        actorId: actorId || null,
        type: 'TOPUP',
        amount: finalCredit,
        cashAmount: rawAmount,
        bonusAmount,
        balanceBefore,
        balanceAfter,
        description: desc,
        idempotencyKey: cleanKey,
        status: 'SUCCESS'
      });

      await this.transactionRepo.save(tx, conn);
      return {
        idempotentReplay: false,
        tx,
        balanceAfter
      };
    };

    const result = this.transactionManager
      ? await this.transactionManager.withTransaction(runTopup)
      : await runTopup(null);

    if (!result.idempotentReplay && this.sseEventBus) {
      try {
        this.sseEventBus.broadcast('balance-updated', { userId, newBalance: result.balanceAfter });
      } catch (e) {}
    }

    return {
      transaction: typeof result.tx.toPublicJson === 'function' ? result.tx.toPublicJson() : { ...result.tx },
      balance: result.balanceAfter,
      bonusAmount,
      bonusPercent,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {})
    };
  }

  async createPayOsOrder({ userId, amount }) {
    if (!userId) throw new BadRequestException('Vui lòng đăng nhập!');
    if (!this.payOsService) throw new BadRequestException('Dịch vụ thanh toán payOS chưa khởi tạo!');

    const rawAmount = parseInt(amount, 10);
    if (!rawAmount || isNaN(rawAmount) || rawAmount < 10000) {
      throw new BadRequestException('Số tiền nạp tối thiểu qua payOS là 10.000 VNĐ!');
    }
    const MAX_TOPUP_AMOUNT = 50000000; // Giới hạn tối đa 50.000.000 VNĐ / giao dịch chống overflow
    if (rawAmount > MAX_TOPUP_AMOUNT) {
      throw new BadRequestException('Số tiền nạp tối đa mỗi giao dịch là 50.000.000 VNĐ!');
    }

    const user = await this.userRepo.findById(userId);
    if (!user) throw new BadRequestException('Người dùng không tồn tại!');

    // Calculate top-up bonus according to policy
    let bonusPercent = 0;
    try {
      const policy = await this.getTopupPolicy();
      const eligibleTiers = (policy.bonusTiers || [])
        .filter(t => rawAmount >= t.minAmount)
        .sort((a, b) => b.minAmount - a.minAmount);
      if (eligibleTiers.length > 0) {
        bonusPercent = eligibleTiers[0].bonusPercent;
      }
    } catch (e) {}

    const bonusAmount = bonusPercent > 0 ? Math.round(rawAmount * (bonusPercent / 100)) : 0;
    const finalCredit = rawAmount + bonusAmount;

    // Generate collision-safe unique orderCode (12 digits, well within JS Number.MAX_SAFE_INTEGER)
    let orderCode;
    let attempts = 0;
    do {
      orderCode = Number(`${(Date.now() % 90000000) + 10000000}${Math.floor(1000 + Math.random() * 9000)}`);
      const existing = this.transactionRepo.findByOrderCode ? await this.transactionRepo.findByOrderCode(orderCode) : null;
      if (!existing) break;
      attempts++;
    } while (attempts < 5);

    const description = `A2A ${orderCode}`;

    const host = config.payment?.publicAppUrl || process.env.PUBLIC_APP_URL || 'http://localhost:3001';
    const paymentData = await this.payOsService.createPaymentLink({
      orderCode,
      amount: rawAmount,
      description,
      cancelUrl: `${host}/?tab=topup&payos_status=CANCELLED`,
      returnUrl: `${host}/?tab=topup&payos_status=PAID`
    });

    // Save pending transaction with full credit amount (including bonus) and status 'PENDING'
    const pendingTx = new Transaction({
      userId,
      orderCode,
      type: 'TOPUP',
      amount: finalCredit,
      cashAmount: rawAmount,
      bonusAmount,
      balanceBefore: user.balance,
      balanceAfter: user.balance,
      description,
      status: 'PENDING'
    });
    await this.transactionRepo.save(pendingTx);

    this.schedulePendingSweepAt(Date.now() + 15 * 60 * 1000 + 5000);

    return {
      orderCode,
      amount: rawAmount,
      finalCredit,
      bonusAmount,
      bonusPercent,
      checkoutUrl: paymentData.checkoutUrl,
      qrCode: paymentData.qrCode,
      accountNumber: paymentData.accountNumber,
      accountName: paymentData.accountName,
      bin: paymentData.bin
    };
  }

  /**
   * Strictly parse PayOS incoming payment amount into a finite positive Number.
   * Rejects null, undefined, booleans, objects, empty/whitespace strings, NaN, Infinity, non-numeric strings, and <= 0.
   */
  _parsePositivePayOsAmount(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'boolean' || typeof raw === 'object') return null;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed || !/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
      const n = Number(trimmed);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? raw : null;
    }
    return null;
  }

  /**
   * Verify payOS order status upon client return and credit balance if paid
   */
  async verifyAndCompletePayOsOrder({ orderCode, userId }) {
    if (!orderCode) throw new BadRequestException('Mã đơn hàng không hợp lệ!');
    if (!userId) throw new BadRequestException('Vui lòng đăng nhập!');
    if (!this.payOsService) throw new BadRequestException('Dịch vụ payOS chưa khởi tạo!');

    // 1. Kiểm tra sự tồn tại và quyền sở hữu đơn hàng (Chống IDOR / Chiếm đoạt mã đơn)
    const tx = await this.transactionRepo.findByOrderCode ? await this.transactionRepo.findByOrderCode(orderCode) : null;
    if (!tx) {
      throw new NotFoundException('Không tìm thấy thông tin đơn hàng này trong hệ thống!');
    }
    if (tx.userId !== userId) {
      throw new ForbiddenException('Bạn không có quyền xác nhận đơn hàng này!');
    }

    const orderData = await this.payOsService.getPaymentLinkInformation(orderCode);
    const user = await this.userRepo.findById(userId);
    if (!user) throw new BadRequestException('Người dùng không tồn tại!');

    const gwStatus = String(orderData?.status || '').toUpperCase();
    const parsedOrderAmount = orderData ? this._parsePositivePayOsAmount(orderData.amount) : null;

    if (gwStatus === 'PAID') {
      if (parsedOrderAmount === null) {
        throw new BadRequestException('Số tiền thanh toán từ payOS không hợp lệ!');
      }
      const expectedCash = Number(tx.cashAmount) > 0 ? Number(tx.cashAmount) : 0;
      if (expectedCash > 0 && parsedOrderAmount < expectedCash) {
        throw new ConflictException(`Số tiền thanh toán thực tế (${parsedOrderAmount}đ) nhỏ hơn số tiền đơn hàng (${expectedCash}đ)!`);
      }
    }

    let isNewCredit = false;
    const fallbackTxAmount = this._parsePositivePayOsAmount(tx.cashAmount) ?? this._parsePositivePayOsAmount(tx.amount) ?? 0;
    const rawAmount = gwStatus === 'PAID'
      ? parsedOrderAmount
      : (parsedOrderAmount !== null ? parsedOrderAmount : fallbackTxAmount);

    let bonusAmount = 0;
    let bonusPercent = 0;

    // Xác định chính sách thưởng nạp từ transaction hoặc từ policy
    const txAmountNum = Number(tx.amount);
    if (Number.isFinite(txAmountNum) && rawAmount > 0 && txAmountNum > rawAmount) {
      bonusAmount = txAmountNum - rawAmount;
      bonusPercent = Math.round((bonusAmount / rawAmount) * 100);
    } else if (rawAmount > 0) {
      try {
        const policy = await this.getTopupPolicy();
        const eligibleTiers = (policy.bonusTiers || [])
          .filter(t => rawAmount >= t.minAmount)
          .sort((a, b) => b.minAmount - a.minAmount);
        if (eligibleTiers.length > 0) {
          bonusPercent = eligibleTiers[0].bonusPercent;
          bonusAmount = Math.round(rawAmount * (bonusPercent / 100));
        }
      } catch (e) {}
    }

    const finalCredit = rawAmount + bonusAmount;

    if (gwStatus === 'PAID') {
      // 2. Chống Race Condition: Sử dụng claimPendingTransaction và updateBalance trong cùng 1 ACID Database Transaction
      // Chỉ tiến hành cộng tiền nếu chính tiến trình này chuyển đổi thành công từ PENDING sang SUCCESS
      let claimed = false;
      let finalBalanceAfter = user.balance + finalCredit;

      if (this.transactionManager) {
        const result = await this.transactionManager.withTransaction(async (conn) => {
          const latestUser = await this.userRepo.findById(userId, conn);
          const balanceBefore = latestUser ? latestUser.balance : user.balance;
          const targetBalanceAfter = balanceBefore + finalCredit;

          let txClaimed = false;
          if (this.transactionRepo.claimPendingTransaction) {
            txClaimed = await this.transactionRepo.claimPendingTransaction(tx.id, {
              status: 'SUCCESS',
              amount: finalCredit,
              cashAmount: rawAmount,
              bonusAmount,
              balanceBefore,
              balanceAfter: targetBalanceAfter,
              description: tx.description || `A2A ${orderCode}`
            }, conn);
          } else {
            txClaimed = true;
            await this.transactionRepo.update(tx.id, {
              status: 'SUCCESS',
              amount: finalCredit,
              cashAmount: rawAmount,
              bonusAmount,
              balanceBefore,
              balanceAfter: targetBalanceAfter,
              description: tx.description || `A2A ${orderCode}`
            }, conn);
          }

          if (txClaimed) {
            await this.userRepo.updateBalance(userId, finalCredit, conn);
            return { claimed: true, balanceAfter: targetBalanceAfter };
          }
          return { claimed: false, balanceAfter: finalBalanceAfter };
        });

        claimed = result.claimed;
        finalBalanceAfter = result.balanceAfter;
      } else {
        const balanceBefore = user.balance;
        finalBalanceAfter = balanceBefore + finalCredit;
        if (this.transactionRepo.claimPendingTransaction) {
          claimed = await this.transactionRepo.claimPendingTransaction(tx.id, {
            status: 'SUCCESS',
            amount: finalCredit,
            cashAmount: rawAmount,
            bonusAmount,
            balanceBefore,
            balanceAfter: finalBalanceAfter,
            description: tx.description || `A2A ${orderCode}`
          });
        } else if (tx.status === 'PENDING') {
          claimed = true;
          await this.transactionRepo.update(tx.id, {
            status: 'SUCCESS',
            amount: finalCredit,
            cashAmount: rawAmount,
            bonusAmount,
            balanceBefore,
            balanceAfter: finalBalanceAfter,
            description: tx.description || `A2A ${orderCode}`
          });
        }

        if (claimed) {
          await this.userRepo.updateBalance(userId, finalCredit);
        }
      }

      if (claimed) {
        isNewCredit = true;
        if (this.sseEventBus) {
          try {
            this.sseEventBus.broadcast('balance-updated', { userId, newBalance: finalBalanceAfter });
          } catch (e) {}
        }
      }
    } else if (orderData && (gwStatus === 'CANCELLED' || gwStatus === 'FAILED')) {
      if (this.transactionRepo.claimPendingTransaction) {
        await this.transactionRepo.claimPendingTransaction(tx.id, { status: 'CANCELLED' });
      } else if (tx.status === 'PENDING') {
        await this.transactionRepo.update(tx.id, { status: 'CANCELLED' });
      }
    }

    const updatedUser = await this.userRepo.findById(userId);

    this.scheduleNextPendingSweep({ maxAgeMinutes: 15 }).catch(() => {});

    return {
      orderCode: orderData?.orderCode || orderCode,
      status: orderData?.status || tx.status,
      amount: rawAmount,
      isNewCredit,
      bonusAmount,
      bonusPercent,
      finalCredit,
      balance: updatedUser ? updatedUser.balance : user.balance
    };
  }

  /**
   * Explicitly cancel a pending payOS order and mark transaction CANCELLED
   */
  async cancelPayOsOrder({ orderCode, userId }) {
    if (!orderCode) throw new BadRequestException('Mã đơn hàng không hợp lệ!');
    if (!userId) throw new BadRequestException('Vui lòng đăng nhập!');

    const tx = await this.transactionRepo.findByOrderCode ? await this.transactionRepo.findByOrderCode(orderCode) : null;
    if (!tx) {
      throw new NotFoundException('Không tìm thấy thông tin đơn hàng này trong hệ thống!');
    }
    if (tx.userId !== userId) {
      throw new ForbiddenException('Bạn không có quyền thao tác trên đơn hàng này!');
    }

    if (tx.status === 'PENDING') {
      try {
        if (this.payOsService && this.payOsService.cancelPaymentLink) {
          await this.payOsService.cancelPaymentLink(orderCode, 'Người dùng hủy thanh toán');
        }
      } catch (e) {
        console.warn(`[PayOS] Không thể hủy payment link trên cổng payOS cho đơn #${orderCode}:`, e.message);
      }

      if (this.transactionRepo.claimPendingTransaction) {
        await this.transactionRepo.claimPendingTransaction(tx.id, { status: 'CANCELLED' });
      } else {
        await this.transactionRepo.update(tx.id, { status: 'CANCELLED' });
      }
    }

    this.schedulePendingSweepAt(Date.now() + 15 * 60 * 1000 + 5000);

    this.scheduleNextPendingSweep({ maxAgeMinutes: 15 }).catch(() => {});

    return {
      orderCode,
      status: 'CANCELLED',
      message: 'Giao dịch đã được hủy thành công!'
    };
  }

  async handlePayOsWebhook(webhookPayload) {
    if (!this.payOsService) return { success: false, message: 'No payOS service' };

    const isValid = await this.payOsService.verifyWebhookSignature(webhookPayload);
    if (!isValid) {
      throw new BadRequestException('Chữ ký webhook payOS không hợp lệ!');
    }

    const data = webhookPayload.data;
    if (webhookPayload.code !== '00' || !data) {
      return { success: true, message: 'Bỏ qua thanh toán không thành công' };
    }

    const { orderCode } = data;
    const paidAmount = this._parsePositivePayOsAmount(data.amount);
    if (!orderCode || paidAmount === null) {
      return { success: false, message: 'Dữ liệu giao dịch webhook không hợp lệ' };
    }

    // Locate the transaction directly by orderCode column
    const matchedTx = await this.transactionRepo.findByOrderCode ? await this.transactionRepo.findByOrderCode(orderCode) : null;
    const targetUserId = matchedTx ? matchedTx.userId : null;

    if (!targetUserId) {
      console.warn(`[payOS Webhook] Không tìm thấy transaction cho orderCode ${orderCode}`);
      return { success: false, message: 'Transaction not found' };
    }

    if (matchedTx.status === 'SUCCESS') {
      return { success: true, message: 'Đơn hàng đã được xử lý trước đó' };
    }

    const expectedCash = Number(matchedTx.cashAmount) > 0 ? Number(matchedTx.cashAmount) : 0;
    if (expectedCash > 0 && paidAmount < expectedCash) {
      return { success: false, message: 'Số tiền thanh toán thực tế nhỏ hơn số tiền đơn hàng' };
    }

    const targetUser = await this.userRepo.findById(targetUserId);
    if (!targetUser) {
      return { success: false, message: 'User not found' };
    }

    let bonusPercent = 0;
    try {
      const policy = await this.getTopupPolicy();
      const eligibleTiers = (policy.bonusTiers || [])
        .filter(t => paidAmount >= t.minAmount)
        .sort((a, b) => b.minAmount - a.minAmount);
      if (eligibleTiers.length > 0) {
        bonusPercent = eligibleTiers[0].bonusPercent;
      }
    } catch (e) {}

    const bonusAmount = bonusPercent > 0 ? Math.round(paidAmount * (bonusPercent / 100)) : 0;
    const finalCredit = paidAmount + bonusAmount;

    // Chống Race Condition: Atomic claim transaction from PENDING to SUCCESS within ACID DB Transaction
    let claimed = false;
    let finalBalanceAfter = targetUser.balance + finalCredit;

    if (this.transactionManager) {
      const result = await this.transactionManager.withTransaction(async (conn) => {
        const latestUser = await this.userRepo.findById(targetUserId, conn);
        const currentBalance = latestUser ? latestUser.balance : targetUser.balance;
        const targetBalanceAfter = currentBalance + finalCredit;

        let txClaimed = false;
        if (this.transactionRepo.claimPendingTransaction) {
          txClaimed = await this.transactionRepo.claimPendingTransaction(matchedTx.id, {
            status: 'SUCCESS',
            amount: finalCredit,
            cashAmount: paidAmount,
            bonusAmount,
            balanceBefore: currentBalance,
            balanceAfter: targetBalanceAfter,
            description: matchedTx.description || `A2A ${orderCode}`
          }, conn);
        } else {
          txClaimed = true;
          await this.transactionRepo.update(matchedTx.id, {
            status: 'SUCCESS',
            amount: finalCredit,
            cashAmount: paidAmount,
            bonusAmount,
            balanceBefore: currentBalance,
            balanceAfter: targetBalanceAfter,
            description: matchedTx.description || `A2A ${orderCode}`
          }, conn);
        }

        if (txClaimed) {
          await this.userRepo.updateBalance(targetUserId, finalCredit, conn);
          return { claimed: true, balanceAfter: targetBalanceAfter };
        }
        return { claimed: false, balanceAfter: finalBalanceAfter };
      });

      claimed = result.claimed;
      finalBalanceAfter = result.balanceAfter;
    } else {
      const balanceBefore = targetUser.balance;
      finalBalanceAfter = balanceBefore + finalCredit;
      if (this.transactionRepo.claimPendingTransaction) {
        claimed = await this.transactionRepo.claimPendingTransaction(matchedTx.id, {
          status: 'SUCCESS',
          amount: finalCredit,
          cashAmount: paidAmount,
          bonusAmount,
          balanceBefore,
          balanceAfter: finalBalanceAfter,
          description: matchedTx.description || `A2A ${orderCode}`
        });
      } else {
        claimed = true;
        await this.transactionRepo.update(matchedTx.id, {
          status: 'SUCCESS',
          amount: finalCredit,
          cashAmount: paidAmount,
          bonusAmount,
          balanceBefore,
          balanceAfter: finalBalanceAfter,
          description: matchedTx.description || `A2A ${orderCode}`
        });
      }

      if (claimed) {
        await this.userRepo.updateBalance(targetUserId, finalCredit);
      }
    }

    if (!claimed) {
      return { success: true, message: 'Đơn hàng đã được xử lý bởi tiến trình khác!' };
    }

    if (this.sseEventBus) {
      try {
        this.sseEventBus.broadcast('balance-updated', { userId: targetUserId, newBalance: finalBalanceAfter });
      } catch (e) {}
    }

    this.scheduleNextPendingSweep({ maxAgeMinutes: 15 }).catch(() => {});

    return { success: true, message: 'Đã cộng tiền tự động thành công!' };
  }

  /**
   * Admin adjusts balance for a user in database (delegates to ACID AdminAdjustBalanceUseCase)
   */
  async adminAdjustBalance(params) {
    return this.adminAdjustBalanceUseCase.execute(params);
  }

  /**
   * Admin updates topup settings (presets, bonus tiers) in DB and syncs with rental_allocation_rules
   */
  async updateTopupSettings(settings, actor = null) {
    if (!this.settingRepo) throw new BadRequestException('Setting repository chưa được cấu hình!');
    const exec = async () => {
      const currentTopup = (await this.settingRepo.get('topup_settings')) || {};
      const currentRules = (await this.settingRepo.get('rental_allocation_rules')) || {};
      const { topupSettings, syncedRules } = validateAndNormalizeTopupSettings(settings, currentTopup, currentRules);

      await this.settingRepo.set('topup_settings', topupSettings, 'Cấu hình mệnh giá nạp tiền và tỷ lệ thưởng nạp');
      await this.settingRepo.set('rental_allocation_rules', syncedRules, 'Cấu hình bảng giá và quy tắc phân bổ bot tự động');

      if (this.auditLogService && typeof this.auditLogService.log === 'function') {
        try {
          await this.auditLogService.log({
            actorId: actor?.actorId || null,
            actorEmail: actor?.actorEmail || null,
            actorRole: actor?.actorRole || null,
            action: 'TOPUP_SETTINGS_UPDATED',
            targetType: 'SYSTEM_SETTING',
            targetId: 'topup_settings',
            beforeState: currentTopup,
            afterState: topupSettings,
            metadata: { syncedToRentalRules: true },
            ipAddress: actor?.ipAddress || null
          });
        } catch (e) {}
      }
      return topupSettings;
    };

    if (this.mutex && typeof this.mutex.runExclusive === 'function') {
      return this.mutex.runExclusive(exec);
    }
    return exec();
  }

  async checkVoucher({ code, orderAmount = 0, userId = null, plan = null, action = null, durationMonths = null }) {
    if (!code) throw new BadRequestException('Vui lòng nhập mã voucher!');
    const v = await this.voucherRepo.findByCode(code);
    if (!v) {
      throw new BadRequestException(`Mã voucher [${code.toUpperCase()}] không tồn tại!`);
    }
    const amount = Math.max(0, parseInt(orderAmount || 0, 10));
    if (typeof v.assertApplicable === 'function') {
      v.assertApplicable({ plan, action, durationMonths, orderAmount: amount });
    } else if (!v.isValid()) {
      throw new BadRequestException(`Mã voucher [${code.toUpperCase()}] đã hết hạn hoặc hết lượt sử dụng!`);
    }

    if (userId && this.transactionRepo) {
      const userUsage = await this.transactionRepo.countVoucherUsesByUser(userId, v.code);
      if (userUsage >= v.maxUsesPerUser) {
        throw new BadRequestException(`Bạn đã sử dụng mã [${v.code}] đạt giới hạn cho phép (${v.maxUsesPerUser} lần/tài khoản)!`);
      }
    }

    if (v.minOrder > 0 && amount < v.minOrder) {
      throw new BadRequestException(`Đơn hàng tối thiểu để áp dụng mã này là ${formatMoney(v.minOrder)}đ!`);
    }

    const discount = v.calculateDiscount(amount);
    return {
      code: v.code,
      description: v.description || null,
      discountPercent: v.discountPercent,
      discountAmount: v.discountAmount,
      maxDiscountAmount: v.maxDiscountAmount,
      minOrder: v.minOrder,
      applicablePlans: v.applicablePlans || null,
      applicableActions: v.applicableActions || 'ALL',
      minDurationMonths: v.minDurationMonths || 1,
      startsAt: v.startsAt ? v.startsAt.toISOString() : null,
      expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
      maxUsesPerUser: v.maxUsesPerUser,
      calculatedDiscount: discount,
      isValid: true
    };
  }

  async _reconcileSinglePendingOrder(tx) {
    let gwStatus = null;
    if (this.payOsService && typeof this.payOsService.getPaymentLinkInformation === 'function') {
      try {
        const info = await this.payOsService.getPaymentLinkInformation(tx.orderCode);
        gwStatus = String(info?.status || '').toUpperCase();
      } catch (_) {
        gwStatus = null;
      }
    }

    if (gwStatus === 'PAID') {
      await this.verifyAndCompletePayOsOrder({ orderCode: tx.orderCode, userId: tx.userId });
      return 'settled';
    }

    if (this.payOsService && typeof this.payOsService.cancelPaymentLink === 'function' && gwStatus !== 'CANCELLED' && gwStatus !== 'EXPIRED') {
      await this.payOsService.cancelPaymentLink(tx.orderCode, 'Hết hạn thanh toán').catch(() => {});
    }

    if (typeof this.transactionRepo.claimPendingTransaction === 'function') {
      const ok = await this.transactionRepo.claimPendingTransaction(tx.id, { status: 'CANCELLED' });
      return ok ? 'cancelled' : 'noop';
    }
    await this.transactionRepo.update(tx.id, { status: 'CANCELLED' });
    return 'cancelled';
  }

  /**
   * Automatically checks & resolves stale PENDING PayOS orders older than maxAgeMinutes:
   * - If PayOS reports PAID -> settles & credits wallet atomically (never drops paid orders).
   * - Otherwise (EXPIRED/CANCELLED or unreachable & older than maxAgeMinutes) -> marks CANCELLED.
   */
  async cleanupStalePendingPayOsOrders({ maxAgeMinutes = 15, actor = null } = {}) {
    if (!this.transactionRepo) {
      return { checked: 0, settled: 0, cancelled: 0, errors: [] };
    }
    const cutoffMs = Date.now() - Math.max(1, Number(maxAgeMinutes) || 15) * 60 * 1000;
    let staleOrders = [];
    if (typeof this.transactionRepo.findStalePendingPayOsOrders === 'function') {
      staleOrders = await this.transactionRepo.findStalePendingPayOsOrders(new Date(cutoffMs), 500);
    } else {
      const list = await this._listPendingPayOsTransactions();
      staleOrders = list.filter((t) => {
        if (!t || !t.orderCode || String(t.status).toUpperCase() !== 'PENDING') return false;
        const createdMs = t.createdAt ? new Date(t.createdAt).getTime() : 0;
        return createdMs > 0 && createdMs <= cutoffMs;
      });
    }

    let settled = 0;
    let cancelled = 0;
    const errors = [];

    for (const tx of staleOrders) {
      try {
        const outcome = await this._reconcileSinglePendingOrder(tx);
        if (outcome === 'settled') settled += 1;
        else if (outcome === 'cancelled') cancelled += 1;
      } catch (err) {
        errors.push({ orderCode: tx.orderCode, message: err.message });
      }
    }

    if (this.auditLogService && typeof this.auditLogService.log === 'function' && (settled > 0 || cancelled > 0)) {
      try {
        await this.auditLogService.log({
          actorId: actor?.actorId || null,
          actorEmail: actor?.actorEmail || 'system-cron',
          actorRole: actor?.actorRole || 'SYSTEM',
          action: 'PAYOS_STALE_PENDING_CLEANUP',
          targetType: 'TRANSACTION',
          targetId: 'batch-payos-cleanup',
          metadata: { maxAgeMinutes, checked: staleOrders.length, settled, cancelled, errorCount: errors.length },
          ipAddress: actor?.ipAddress || null
        });
      } catch (_) {}
    }

    return { checked: staleOrders.length, settled, cancelled, errors };
  }
}

module.exports = BillingUseCase;
