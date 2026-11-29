const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminDataQualityController (Interface Layer)
 * Exposes Data Quality inspection and manual audit triggers for Admins.
 */
class AdminDataQualityController {
  constructor(dataQualityService) {
    this.dataQualityService = dataQualityService;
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
}

module.exports = AdminDataQualityController;
