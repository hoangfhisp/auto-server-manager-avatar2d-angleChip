const Transaction = require('../../../domain/entities/Transaction');
const { BadRequestException, ConflictException, NotFoundException } = require('../../../domain/errors');

/**
 * AdminAdjustBalanceUseCase (Application Layer)
 * Atomically credits or debits a user's wallet balance within an ACID transaction
 * using pessimistic row locking (SELECT ... FOR UPDATE), strict non-negative enforcement
 * (no GREATEST(0, ...) clamping), idempotency-key deduplication, and post-commit SSE emission.
 */
class AdminAdjustBalanceUseCase {
  constructor({
    userRepo,
    transactionRepo,
    transactionManager = null,
    sseEventBus = null,
    auditLogService = null
  }) {
    this.userRepo = userRepo;
    this.transactionRepo = transactionRepo;
    this.transactionManager = transactionManager;
    this.sseEventBus = sseEventBus;
    this.auditLogService = auditLogService;
  }

  async execute({
    adminUserId = null,
    targetUserId,
    amount,
    reason = '',
    revealAdminIdentity = false,
    idempotencyKey = null,
    actorEmail = null,
    actorRole = null,
    ipAddress = null
  }) {
    if (!targetUserId) {
      throw new BadRequestException('Vui lòng chọn người dùng cần nạp/trừ tiền!');
    }
    const diff = parseInt(amount, 10);
    if (!Number.isInteger(diff) || diff === 0) {
      throw new BadRequestException('Số tiền điều chỉnh phải là số nguyên khác 0!');
    }

    const cleanKey = idempotencyKey ? String(idempotencyKey).trim() : null;
    if (cleanKey && cleanKey.length > 100) {
      throw new BadRequestException('idempotencyKey không được vượt quá 100 ký tự!');
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanKey && !cleanReason) {
      throw new BadRequestException('Vui lòng nhập lý do điều chỉnh số dư!');
    }

    const runWork = async (conn) => {
      // 1. Idempotency replay / conflict check
      if (cleanKey && typeof this.transactionRepo.findByIdempotencyKey === 'function') {
        const existingTx = await this.transactionRepo.findByIdempotencyKey(cleanKey, conn);
        if (existingTx) {
          if (String(existingTx.userId) !== String(targetUserId) || Number(existingTx.amount) !== diff) {
            throw new ConflictException('Idempotency key đã được sử dụng cho một giao dịch khác!');
          }
          return {
            idempotentReplay: true,
            balanceBefore: existingTx.balanceBefore,
            balanceAfter: existingTx.balanceAfter,
            tx: existingTx
          };
        }
      }

      if (!cleanReason) {
        throw new BadRequestException('Vui lòng nhập lý do điều chỉnh số dư!');
      }

      // 2. Lock target user row inside transaction
      const targetUser = typeof this.userRepo.findByIdForUpdate === 'function'
        ? await this.userRepo.findByIdForUpdate(targetUserId, conn)
        : await this.userRepo.findById(targetUserId, conn);

      if (!targetUser) {
        throw new NotFoundException('Người dùng không tồn tại trong hệ thống!');
      }

      const balanceBefore = Number(targetUser.balance || 0);
      const balanceAfter = balanceBefore + diff;

      // 3. Strictly reject debit exceeding balance (never clamp to 0)
      if (balanceAfter < 0) {
        throw new BadRequestException(
          `Số dư tài khoản không đủ để trừ (${balanceBefore.toLocaleString('vi-VN')}đ < ${Math.abs(diff).toLocaleString('vi-VN')}đ)!`
        );
      }

      await this.userRepo.updateBalance(targetUserId, diff, conn);

      const desc = `Admin điều chỉnh: ${cleanReason}`;

      const tx = new Transaction({
        userId: targetUserId,
        actorId: adminUserId || null,
        type: diff > 0 ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT',
        amount: diff,
        cashAmount: 0,
        bonusAmount: 0,
        balanceBefore,
        balanceAfter,
        description: desc,
        showAdminIdentity: Boolean(revealAdminIdentity),
        idempotencyKey: cleanKey,
        status: 'SUCCESS'
      });

      try {
        await this.transactionRepo.save(tx, conn);
      } catch (saveErr) {
        if ((saveErr.code === 'ER_DUP_ENTRY' || saveErr.errno === 1062) && cleanKey && typeof this.transactionRepo.findByIdempotencyKey === 'function') {
          const dupTx = await this.transactionRepo.findByIdempotencyKey(cleanKey, conn);
          if (dupTx) {
            if (String(dupTx.userId) === String(targetUserId) && Number(dupTx.amount) === diff) {
              return {
                idempotentReplay: true,
                balanceBefore: dupTx.balanceBefore,
                balanceAfter: dupTx.balanceAfter,
                tx: dupTx
              };
            }
            throw new ConflictException('Idempotency key đã được sử dụng cho một giao dịch khác!');
          }
        }
        throw saveErr;
      }

      return {
        idempotentReplay: false,
        balanceBefore,
        balanceAfter,
        tx
      };
    };

    const result = this.transactionManager
      ? await this.transactionManager.withTransaction(runWork)
      : await runWork(null);

    const txPublic = typeof result.tx.toPublicJson === 'function'
      ? result.tx.toPublicJson()
      : { ...result.tx };

    if (!result.idempotentReplay) {
      if (this.sseEventBus) {
        try {
          this.sseEventBus.broadcast('balance-updated', {
            userId: targetUserId,
            newBalance: result.balanceAfter
          });
        } catch (e) {}
      }

      if (this.auditLogService && typeof this.auditLogService.log === 'function') {
        try {
          await this.auditLogService.log({
            actorId: adminUserId,
            actorEmail,
            actorRole,
            action: diff > 0 ? 'ADMIN_BALANCE_CREDIT' : 'ADMIN_BALANCE_DEBIT',
            targetType: 'USER',
            targetId: targetUserId,
            beforeState: { balance: result.balanceBefore },
            afterState: { balance: result.balanceAfter },
            metadata: {
              amount: diff,
              reason: String(reason || '').trim(),
              revealAdminIdentity: Boolean(revealAdminIdentity),
              idempotencyKey: cleanKey,
              transactionId: txPublic.id
            },
            ipAddress
          });
        } catch (e) {}
      }
    }

    return {
      userId: targetUserId,
      balance: result.balanceAfter,
      balanceBefore: result.balanceBefore,
      balanceAfter: result.balanceAfter,
      adjustedAmount: diff,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
      transaction: txPublic
    };
  }
}

module.exports = AdminAdjustBalanceUseCase;
