/**
 * RmsService (Frontend - Service Layer)
 * Handles MicroEmulator RMS binary storage auditing, diagnostics, and repairs.
 */
(function (window) {
  const http = () => window.httpClient;

  const rmsService = {
    inspectRms(accountId) {
      return http().get(`/api/accounts/inspect-rms?id=${encodeURIComponent(accountId)}`);
    },

    auditRms(accountId) {
      return http().get(`/api/accounts/audit-rms?id=${encodeURIComponent(accountId)}`);
    },

    fixRms(accountId) {
      return http().post('/api/accounts/fix-rms', { id: accountId });
    }
  };

  window.rmsService = rmsService;
})(window);
