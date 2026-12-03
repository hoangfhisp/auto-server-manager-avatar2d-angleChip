const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminBillingController (Interface Layer)
 * Thin HTTP adapter for Admin Transactions Explorer, Balance Adjustment, PayOS Reconcile, and Rentals.
 */
class AdminBillingController {
  constructor({ adminTransactionUseCase, adminRentalManagementUseCase, adminAdjustBalanceUseCase }) {
    this.adminTransactionUseCase = adminTransactionUseCase;
    this.adminRentalManagementUseCase = adminRentalManagementUseCase;
    this.adminAdjustBalanceUseCase = adminAdjustBalanceUseCase;
  }

  _extractActor(req) {
    return {
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      actorRole: req.user?.role || null,
      ipAddress: req.socket?.remoteAddress || null
    };
  }

  async listTransactions(req, res, sendJson) {
    try {
      const q = req.query || {};
      const result = await this.adminTransactionUseCase.listTransactions({
        page: q.page,
        limit: q.limit,
        type: q.type,
        status: q.status,
        userId: q.userId,
        search: q.search,
        from: q.from,
        to: q.to
      });
      const resp = ApiResponse.success(result, 'Lấy danh sách giao dịch thành công!');
      return sendJson(res, 200, { ...resp, ...result });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async adjustBalance(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const result = await this.adminAdjustBalanceUseCase.execute({
        adminUserId: req.user?.sub || null,
        targetUserId: body.userId,
        amount: body.amount,
        reason: body.reason,
        revealAdminIdentity: Boolean(body.revealAdminIdentity),
        idempotencyKey: body.idempotencyKey || req.headers['idempotency-key'] || null,
        actorEmail: req.user?.email || null,
        actorRole: req.user?.role || null,
        ipAddress: req.socket?.remoteAddress || null
      });
      const resp = ApiResponse.success(result, 'Điều chỉnh số dư thành công!');
      return sendJson(res, 200, { ...resp, ...result });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async reconcilePayos(req, res, sendJson) {
    try {
      const result = await this.adminTransactionUseCase.reconcilePayos({
        orderCode: req.params?.orderCode,
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Đối soát giao dịch payOS thành công!');
      return sendJson(res, 200, { ...resp, ...result });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async listRentals(req, res, sendJson) {
    try {
      const q = req.query || {};
      const result = await this.adminRentalManagementUseCase.listRentals({
        page: q.page,
        limit: q.limit,
        status: q.status,
        userId: q.userId,
        search: q.search
      });
      const resp = ApiResponse.success(result, 'Lấy danh sách thuê bot thành công!');
      return sendJson(res, 200, { ...resp, ...result });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async getCancelPreview(req, res, sendJson) {
    try {
      const result = await this.adminRentalManagementUseCase.getCancelPreview({
        accountId: req.params?.accountId
      });
      return sendJson(res, 200, ApiResponse.success(result, 'Tính toán hoàn tiền dự kiến thành công!'));
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async extendRental(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const result = await this.adminRentalManagementUseCase.extendRental({
        accountId: req.params?.accountId,
        days: body.days,
        reason: body.reason,
        billingMode: body.billingMode,
        discountPercent: body.discountPercent,
        applyDurationDiscount: body.applyDurationDiscount !== false,
        deductUserWallet: Boolean(body.deductUserWallet),
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Gia hạn gói thuê thành công!');
      return sendJson(res, 200, { ...resp, account: result.account });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async forceCancelRental(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const result = await this.adminRentalManagementUseCase.forceCancelRental({
        accountId: req.params?.accountId,
        refundAmount: body.refundAmount,
        mode: body.mode,
        refundMode: body.refundMode,
        applyCancellationFee: Boolean(body.applyCancellationFee),
        reason: body.reason,
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Hủy thuê bot thành công!');
      return sendJson(res, 200, { ...resp, account: result.account, refundTransaction: result.refundTransaction });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }
}

module.exports = AdminBillingController;
