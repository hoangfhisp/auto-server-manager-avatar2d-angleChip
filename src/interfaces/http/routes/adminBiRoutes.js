const Router = require('../Router');
const { requireRole } = require('../middlewares/roleMiddleware');

/**
 * Admin BI Analytics, Integration Health & Streaming CSV Export Routes (Admin Only)
 */
module.exports = function createAdminBiRoutes(adminBiController) {
  const router = new Router();
  const adminOnly = requireRole('ADMIN');

  router.get('/api/admin/bi/dashboard', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getDashboard(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/overview', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getOverview(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/revenue', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getRevenue(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/rentals', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getRentals(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/proxies', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getProxies(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/users', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getUsers(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/vouchers', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getVouchers(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/bots', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getBots(req, res, helpers.sendJson);
  });

  router.get('/api/admin/integrations-health', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.getIntegrationsHealth(req, res, helpers.sendJson);
  });

  router.get('/api/admin/exports/:dataset', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.exportReport(req, res, helpers.sendJson);
  });

  router.get('/api/admin/bi/export', async (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBiController.exportReport(req, res, helpers.sendJson);
  });

  return router;
};
