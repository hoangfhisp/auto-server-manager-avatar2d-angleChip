const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminAuditController (Interface Layer)
 * Read-only controller for Admin Audit Logs and Proxy Migration Logs.
 */
class AdminAuditController {
  constructor(auditLogService, proxyMigrationLogRepo) {
    this.auditLogService = auditLogService;
    this.proxyMigrationLogRepo = proxyMigrationLogRepo;
  }

  _sendError(res, sendJson, err) {
    return sendErrorResponse(res, sendJson, err);
  }

  async getAuditLogs(req, res, sendJson) {
    try {
      const q = req.query || {};
      const page = Math.max(1, parseInt(q.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 20));
      const result = await this.auditLogService.query({
        page,
        limit,
        action: q.action || '',
        actorId: q.actorId || '',
        targetType: q.targetType || '',
        targetId: q.targetId || '',
        from: q.from || '',
        to: q.to || '',
        search: q.search || ''
      });

      const resp = ApiResponse.success(result, 'Lấy nhật ký kiểm toán thành công!');
      Object.assign(resp, result);
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getProxyMigrationLogs(req, res, sendJson) {
    try {
      const q = req.query || {};
      const page = Math.max(1, parseInt(q.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 20));
      const filters = {
        page,
        limit,
        reason: q.reason || '',
        accountId: q.accountId || '',
        from: q.from || '',
        to: q.to || ''
      };

      let result = { items: [], total: 0, page, limit };
      if (this.proxyMigrationLogRepo) {
        if (typeof this.proxyMigrationLogRepo.query === 'function') {
          result = await this.proxyMigrationLogRepo.query(filters);
        } else if (typeof this.proxyMigrationLogRepo.findAll === 'function') {
          result = await this.proxyMigrationLogRepo.findAll(filters);
        }
      }

      const normalized = {
        items: Array.isArray(result?.items) ? result.items : [],
        total: Number(result?.total ?? 0),
        page: Number(result?.page ?? page),
        limit: Math.min(100, Math.max(1, Number(result?.limit ?? limit)))
      };

      const resp = ApiResponse.success(normalized, 'Lấy lịch sử chuyển Proxy thành công!');
      Object.assign(resp, normalized);
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }
}

module.exports = AdminAuditController;
