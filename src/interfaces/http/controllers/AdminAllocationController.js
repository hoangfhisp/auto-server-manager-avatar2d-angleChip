const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminAllocationController (Interface Layer)
 * Handles Admin configuration for bot plans, resource distribution policies, and vouchers.
 */
class AdminAllocationController {
  constructor(manageAllocationUseCase) {
    this.manageAllocationUseCase = manageAllocationUseCase;
  }

  _sendError(res, sendJson, err) {
    return sendErrorResponse(res, sendJson, err);
  }

  _extractActor(req) {
    return {
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      actorRole: req.user?.role || null,
      ipAddress: req.socket?.remoteAddress || null
    };
  }

  async getConfig(req, res, sendJson) {
    try {
      const scope = req.query?.scope || 'all';
      const data = await this.manageAllocationUseCase.getAllocationConfig({ scope });
      return sendJson(res, 200, ApiResponse.success(data, 'Lấy cấu hình phân bổ thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async listVouchers(req, res, sendJson) {
    try {
      const data = await this.manageAllocationUseCase.listVouchers();
      return sendJson(res, 200, ApiResponse.success(data, 'Lấy danh sách voucher thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getVoucherCount(req, res, sendJson) {
    try {
      const data = await this.manageAllocationUseCase.getVoucherCount();
      return sendJson(res, 200, ApiResponse.success(data, 'Lấy số lượng voucher thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async updateRules(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const data = await this.manageAllocationUseCase.updateAllocationRules(body, this._extractActor(req));
      return sendJson(res, 200, ApiResponse.success(data, 'Cập nhật cấu hình phân bổ thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async createVoucher(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const data = await this.manageAllocationUseCase.createVoucher(body, this._extractActor(req));
      return sendJson(res, 201, ApiResponse.success(data, 'Tạo mã voucher thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async updateVoucher(req, res, sendJson, parseJsonBody) {
    try {
      const code = req.params?.code;
      const body = await parseJsonBody(req);
      const data = await this.manageAllocationUseCase.updateVoucher(code, body, this._extractActor(req));
      return sendJson(res, 200, ApiResponse.success(data ? (data.toPublicJson ? data.toPublicJson() : data) : null, 'Cập nhật mã voucher thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async deleteVoucher(req, res, sendJson) {
    try {
      const code = req.params?.code;
      const result = await this.manageAllocationUseCase.deleteVoucher(code, this._extractActor(req));
      const msg = result?.archived
        ? 'Mã voucher đã có lượt sử dụng nên đã được lưu trữ (ngừng kích hoạt)!'
        : 'Xóa mã voucher thành công!';
      return sendJson(res, 200, ApiResponse.success(result, msg));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }
}

module.exports = AdminAllocationController;
