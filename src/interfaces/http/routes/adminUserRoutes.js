const Router = require('../Router');
const { requireRole } = require('../middlewares/roleMiddleware');

/**
 * Admin User Management Routes (Admin Only)
 */
module.exports = function createAdminUserRoutes(adminUserController) {
  const router = new Router();
  const adminOnly = requireRole('ADMIN');

  router.get('/api/admin/users', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminUserController.listUsers(req, res, helpers.sendJson);
  });

  router.get('/api/admin/users/:id', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminUserController.getUserDetail(req, res, helpers.sendJson);
  });

  router.patch('/api/admin/users/:id/status', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminUserController.updateStatus(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  router.patch('/api/admin/users/:id/role', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminUserController.updateRole(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  router.post('/api/admin/users/:id/revoke-sessions', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminUserController.revokeSessions(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  return router;
};
