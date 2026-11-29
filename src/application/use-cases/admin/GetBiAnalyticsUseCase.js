/**
 * GetBiAnalyticsUseCase (Application Layer)
 * Delegates domain BI breakdowns and integration health probes to BiAnalyticsService.
 */
class GetBiAnalyticsUseCase {
  constructor({ biAnalyticsService }) {
    this.biAnalyticsService = biAnalyticsService;
  }

  async getRevenue(query = {}) {
    return this.biAnalyticsService.getRevenue(query);
  }

  async getRentals(query = {}) {
    return this.biAnalyticsService.getRentals(query);
  }

  async getProxies(query = {}) {
    return this.biAnalyticsService.getProxies(query);
  }

  async getUsers(query = {}) {
    return this.biAnalyticsService.getUsers(query);
  }

  async getVouchers(query = {}) {
    return this.biAnalyticsService.getVouchers(query);
  }

  async getBots(query = {}) {
    return this.biAnalyticsService.getBots(query);
  }

  async getIntegrationsHealth() {
    return this.biAnalyticsService.getIntegrationsHealth();
  }
}

module.exports = GetBiAnalyticsUseCase;
