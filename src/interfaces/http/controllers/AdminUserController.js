const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminUserController (Interface Layer)
 * Thin HTTP adapter for Admin Users 360 endpoints.
 */
class AdminUserController {
  constructor(adminUserManagementUseCase) {
    this.adminUserManagementUseCase = adminUserManagementUseCase;
  }

  _extractActor(req) {
    return {
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      actorRole: req.user?.role || null,
      ipAddress: req.socket?.remoteAddress || null
    };
  }

  async listUsers(req, res, sendJson) {
    try {
      const q = req.query || {};
      const result = await this.adminUserManagementUseCase.listUsers({
        page: q.page,
        limit: q.limit,
        search: q.search,
        role: q.role,
        status: q.status
      });
      const resp = ApiResponse.success(result, 'Lấy danh sách người dùng thành công!');
      return sendJson(res, 200, { ...resp, ...result });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async getUserDetail(req, res, sendJson) {
    try {
      const result = await this.adminUserManagementUseCase.getUserDetail(req.params?.id);
      return sendJson(res, 200, ApiResponse.success(result, 'Lấy hồ sơ người dùng thành công!'));
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async updateStatus(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const result = await this.adminUserManagementUseCase.updateStatus({
        userId: req.params?.id,
        status: body.status,
        stopRunningBots: Boolean(body.stopRunningBots),
        reason: body.reason,
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Cập nhật trạng thái người dùng thành công!');
      return sendJson(res, 200, { ...resp, user: result.user, stoppedBotsCount: result.stoppedBotsCount });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async updateRole(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const result = await this.adminUserManagementUseCase.updateRole({
        userId: req.params?.id,
        role: body.role,
        reason: body.reason,
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Cập nhật vai trò người dùng thành công!');
      return sendJson(res, 200, { ...resp, user: result.user });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }

  async revokeSessions(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req).catch(() => ({}));
      const result = await this.adminUserManagementUseCase.revokeSessions({
        userId: req.params?.id,
        reason: body?.reason,
        actor: this._extractActor(req)
      });
      const resp = ApiResponse.success(result, 'Đã thu hồi toàn bộ phiên đăng nhập của người dùng!');
      return sendJson(res, 200, { ...resp, userId: result.userId, revoked: true });
    } catch (err) {
      return sendErrorResponse(res, sendJson, err);
    }
  }
}

module.exports = AdminUserController;
