/**
 * AdminLedgerService (Frontend - Service Layer)
 * Handles Admin transactions explorer, atomic balance adjustment, PayOS reconciliation, and rental actions.
 */
(function (window) {
  const http = () => window.httpClient;

  function cleanParams(params = {}) {
    const cleaned = {};
    Object.keys(params || {}).forEach((key) => {
      const val = params[key];
      if (val !== undefined && val !== null && val !== '' && val !== 'ALL') {
        cleaned[key] = val;
      }
    });
    return cleaned;
  }

  const adminLedgerService = {
    listTransactions(params = {}) {
      return http().get('/api/admin/transactions', { params: cleanParams(params) });
    },

    adjustBalance(body) {
      return http().post('/api/admin/transactions/adjust-balance', body);
    },

    reconcilePayos(orderCode) {
      return http().post(`/api/admin/transactions/${encodeURIComponent(orderCode)}/reconcile-payos`, {});
    },

    listRentals(params = {}) {
      return http().get('/api/admin/rentals', { params: cleanParams(params) });
    },

    forceCancelRental(accountId, body = {}) {
      return http().post(`/api/admin/rentals/${encodeURIComponent(accountId)}/force-cancel`, body);
    },

    extendRental(accountId, body = {}) {
      return http().post(`/api/admin/rentals/${encodeURIComponent(accountId)}/extend`, body);
    },

    getCancelPreview(accountId) {
      return http().get(`/api/admin/rentals/${encodeURIComponent(accountId)}/cancel-preview`);
    }
  };

  window.adminLedgerService = adminLedgerService;
})(window);
