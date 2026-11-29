const Router = require('../Router');
const { requireRole } = require('../middlewares/roleMiddleware');

/**
 * Admin Audit & Proxy Migration Routes (Admin Only, Append-Only Read Access)
 */
module.exports = function createAdminAuditRoutes(adminAuditController) {
  const router = new Router();
  const adminOnly = requireRole('ADMIN');

  router.get('/api/admin/audit-logs', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminAuditController.getAuditLogs(req, res, helpers.sendJson);
  });

  router.get('/api/admin/proxy-migration-logs', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminAuditController.getProxyMigrationLogs(req, res, helpers.sendJson);
  });

  return router;
};
