/**
 * GetBiOverviewUseCase (Application Layer)
 * Retrieves KPI overview metrics via BiAnalyticsService.
 */
class GetBiOverviewUseCase {
  constructor({ biAnalyticsService }) {
    this.biAnalyticsService = biAnalyticsService;
  }

  async execute(query = {}) {
    return this.biAnalyticsService.getOverview(query);
  }
}

module.exports = GetBiOverviewUseCase;
