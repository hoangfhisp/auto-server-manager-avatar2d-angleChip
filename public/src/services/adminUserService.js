/**
 * AdminUserService (Frontend - Service Layer)
 * Handles Admin Users 360° queries, status/role updates, and session revocation.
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

  const adminUserService = {
    listUsers(params = {}) {
      return http().get('/api/admin/users', { params: cleanParams(params) });
    },

    getUserDetail(id) {
      return http().get(`/api/admin/users/${encodeURIComponent(id)}`);
    },

    updateStatus(id, body) {
      return http().patch(`/api/admin/users/${encodeURIComponent(id)}/status`, body);
    },

    updateRole(id, body) {
      return http().patch(`/api/admin/users/${encodeURIComponent(id)}/role`, body);
    },

    revokeSessions(id, body = {}) {
      return http().post(`/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, body);
    }
  };

  window.adminUserService = adminUserService;
})(window);
