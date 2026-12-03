/**
 * AdminAuditService (Frontend - Service Layer)
 * Handles Admin audit logs, proxy migration logs, and data quality checks.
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

  const adminAuditService = {
    listAuditLogs(params = {}) {
      return http().get('/api/admin/audit-logs', { params: cleanParams(params) });
    },

    listProxyMigrationLogs(params = {}) {
      return http().get('/api/admin/proxy-migration-logs', { params: cleanParams(params) });
    },

    getDataQuality() {
      return http().get('/api/admin/data-quality');
    },

    runDataQuality() {
      return http().post('/api/admin/data-quality/run', {});
    },

    cleanupStalePayos(maxAgeMinutes = 30) {
      return http().post(`/api/admin/data-quality/cleanup-payos?maxAgeMinutes=${encodeURIComponent(maxAgeMinutes)}`, {});
    }
  };

  window.adminAuditService = adminAuditService;
})(window);
