/**
 * RentalService (Frontend - Service Layer)
 * Communicates with backend rental & auto-allocation endpoints.
 */
(function (window) {
  const http = () => window.httpClient;

  const rentalService = {
    getPlans() {
      return http().get('/api/rental/plans');
    },

    checkout(payload) {
      return http().post('/api/rental/checkout', payload);
    },

    renew(accountId, payload = {}) {
      return http().post(`/api/rental/renew/${encodeURIComponent(accountId)}`, payload);
    },

    cancelSlot(slotId) {
      return http().post(`/api/rental/cancel/${encodeURIComponent(slotId)}`);
    },

    // Admin APIs
    getAdminAllocations(scope) {
      const options = scope ? { params: { scope } } : undefined;
      return http().get('/api/admin/rental-allocations', options);
    },

    getAdminVouchers() {
      return http().get('/api/admin/vouchers');
    },

    getAdminVoucherCount() {
      return http().get('/api/admin/vouchers/count');
    },

    updateAdminAllocations(rules) {
      return http().put('/api/admin/rental-allocations', rules);
    },

    createVoucher(voucher) {
      return http().post('/api/admin/vouchers', voucher);
    },

    updateVoucher(code, voucher) {
      return http().put(`/api/admin/vouchers/${encodeURIComponent(code)}`, voucher);
    },

    deleteVoucher(code) {
      return http().delete(`/api/admin/vouchers/${encodeURIComponent(code)}`);
    }
  };

  window.rentalService = rentalService;
})(window);
