const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminDataQualityController (Interface Layer)
 * Exposes Data Quality inspection and manual audit triggers for Admins.
 */
class AdminDataQualityController {
  constructor(dataQualityService, billingUseCase = null) {
    this.dataQualityService = dataQualityService;
    this.billingUseCase = billingUseCase;
  }

  _sendError(res, sendJson, err) {
    return sendErrorResponse(res, sendJson, err);
  }

  async getReport(req, res, sendJson) {
    try {
      const report = await this.dataQualityService.getLatestReport();
      const resp = ApiResponse.success(report, 'Lấy báo cáo chất lượng dữ liệu thành công!');
      Object.assign(resp, report);
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async runChecks(req, res, sendJson) {
    try {
      const q = req.query || {};
      const staleMinutes = q.staleMinutes ? Math.max(1, parseInt(q.staleMinutes, 10) || 1440) : 1440;
      const report = await this.dataQualityService.runChecks({
        staleMinutes,
        actor: {
          actorId: req.user?.sub || null,
          actorEmail: req.user?.email || null,
          actorRole: req.user?.role || null,
          ipAddress: req.socket?.remoteAddress || null
        },
        writeAuditLog: true
      });
      const resp = ApiResponse.success(report, 'Kiểm tra chất lượng dữ liệu hoàn tất!');
      Object.assign(resp, report);
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async cleanupStalePayos(req, res, sendJson) {
    try {
      if (!this.billingUseCase || typeof this.billingUseCase.cleanupStalePendingPayOsOrders !== 'function') {
        return sendJson(res, 200, ApiResponse.success({ checked: 0, settled: 0, cancelled: 0, errors: [] }, 'Chức năng dọn đơn PayOS chưa khả dụng.'));
      }
      const q = req.query || {};
      const maxAgeMinutes = q.maxAgeMinutes ? Math.max(1, parseInt(q.maxAgeMinutes, 10) || 30) : 30;
      const result = await this.billingUseCase.cleanupStalePendingPayOsOrders({
        maxAgeMinutes,
        actor: {
          actorId: req.user?.sub || null,
          actorEmail: req.user?.email || null,
          actorRole: req.user?.role || null,
          ipAddress: req.socket?.remoteAddress || null
        }
      });
      await this.dataQualityService.runChecks({ writeAuditLog: false }).catch(() => {});
      return sendJson(res, 200, ApiResponse.success(result, `Đã xử lý ${result.checked} đơn PayOS quá hạn (Cộng tiền: ${result.settled}, Hủy: ${result.cancelled}).`));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }
}

module.exports = AdminDataQualityController;
