const Router = require('../Router');
const { requireRole } = require('../middlewares/roleMiddleware');

/**
 * Admin Transactions Explorer, Balance Adjustment, PayOS Reconcile & Rentals Routes (Admin Only)
 */
module.exports = function createAdminBillingRoutes(adminBillingController) {
  const router = new Router();
  const adminOnly = requireRole('ADMIN');

  router.get('/api/admin/transactions', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.listTransactions(req, res, helpers.sendJson);
  });

  router.post('/api/admin/transactions/adjust-balance', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.adjustBalance(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  router.post('/api/admin/transactions/:orderCode/reconcile-payos', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.reconcilePayos(req, res, helpers.sendJson);
  });

  router.get('/api/admin/rentals', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.listRentals(req, res, helpers.sendJson);
  });

  router.get('/api/admin/rentals/:accountId/cancel-preview', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.getCancelPreview(req, res, helpers.sendJson);
  });

  router.post('/api/admin/rentals/:accountId/extend', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.extendRental(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  router.post('/api/admin/rentals/:accountId/force-cancel', (req, res, helpers) => {
    if (!adminOnly(req, res, helpers)) return;
    return adminBillingController.forceCancelRental(req, res, helpers.sendJson, helpers.parseJsonBody);
  });

  return router;
};
