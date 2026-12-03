/**
 * AdminBiService (Frontend - Service Layer)
 * Handles Admin BI analytics queries, integration health, and streaming CSV export.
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

  const adminBiService = {
    getDashboard(params = {}) {
      return http().get('/api/admin/bi/dashboard', { params: cleanParams(params) });
    },

    getOverview(params = {}) {
      return http().get('/api/admin/bi/overview', { params: cleanParams(params) });
    },

    getRevenue(params = {}) {
      return http().get('/api/admin/bi/revenue', { params: cleanParams(params) });
    },

    getRentals(params = {}) {
      return http().get('/api/admin/bi/rentals', { params: cleanParams(params) });
    },

    getProxies(params = {}) {
      return http().get('/api/admin/bi/proxies', { params: cleanParams(params) });
    },

    getUsers(params = {}) {
      return http().get('/api/admin/bi/users', { params: cleanParams(params) });
    },

    getVouchers(params = {}) {
      return http().get('/api/admin/bi/vouchers', { params: cleanParams(params) });
    },

    getBots(params = {}) {
      return http().get('/api/admin/bi/bots', { params: cleanParams(params) });
    },

    getIntegrationsHealth() {
      return http().get('/api/admin/integrations-health');
    },

    async exportCsv(dataset, params = {}) {
      const searchParams = new URLSearchParams();
      searchParams.set('format', 'csv');
      const cleaned = cleanParams(params);
      Object.keys(cleaned).forEach((key) => {
        if (key !== 'format') {
          searchParams.set(key, String(cleaned[key]));
        }
      });
      const qs = searchParams.toString();
      const res = await http().get(`/api/admin/exports/${encodeURIComponent(dataset)}?${qs}`, {
        responseType: 'blob'
      });

      if (!(res instanceof Blob)) {
        return res || { success: false, message: 'Không thể xuất báo cáo CSV' };
      }

      if (res.type && res.type.includes('application/json')) {
        try {
          const text = await res.text();
          const parsed = JSON.parse(text);
          return {
            success: false,
            message: parsed?.message || 'Không thể xuất báo cáo CSV'
          };
        } catch (err) {
          return { success: false, message: 'Lỗi định dạng phản hồi khi xuất CSV' };
        }
      }

      const safeDataset = String(dataset || 'report').replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `${safeDataset}-${new Date().toISOString().slice(0, 10)}.csv`;
      const blobUrl = URL.createObjectURL(res);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

      return { success: true, filename };
    }
  };

  window.adminBiService = adminBiService;
})(window);
