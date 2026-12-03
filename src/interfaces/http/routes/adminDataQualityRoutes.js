const Router = require('../Router');
const { requireRole } = require('../middlewares/roleMiddleware');

/**
 * Admin Data Quality Routes (Admin Only)
 */
module.exports = function createAdminDataQualityRoutes(adminDataQualityController) {
  const router = new Router();
  const adminOnly = requireRole('ADMIN');

  router.get('/api/admin/data-quality', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminDataQualityController.getReport(req, res, helpers.sendJson);
  });

  router.post('/api/admin/data-quality/run', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminDataQualityController.runChecks(req, res, helpers.sendJson);
  });

  router.post('/api/admin/data-quality/cleanup-payos', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminDataQualityController.cleanupStalePayos(req, res, helpers.sendJson);
  });

  return router;
};
