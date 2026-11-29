/**
 * IAnalyticsRepository (Domain Layer - Port)
 * Contract for Business Intelligence aggregations and dataset export queries.
 */
class IAnalyticsRepository {
  async getOverview(range = {}) {
    throw new Error('Not implemented');
  }

  async getRevenueSeries(options = {}) {
    throw new Error('Not implemented');
  }

  async getRentalsAnalytics(range = {}) {
    throw new Error('Not implemented');
  }

  async getProxiesAnalytics(range = {}) {
    throw new Error('Not implemented');
  }

  async getUsersAnalytics(range = {}) {
    throw new Error('Not implemented');
  }

  async getVouchersAnalytics(range = {}) {
    throw new Error('Not implemented');
  }

  async getBotsAnalytics(range = {}) {
    throw new Error('Not implemented');
  }

  async getExportRows(dataset, filters = {}) {
    throw new Error('Not implemented');
  }
}

module.exports = IAnalyticsRepository;
