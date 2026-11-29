/**
 * IDataQualityRepository (Domain Layer - Port)
 * Contract for database-level data integrity checks.
 */
class IDataQualityRepository {
  async checkLedgerMath() { throw new Error('Not implemented'); }
  async checkStalePendingTransactions(staleMinutes = 1440) { throw new Error('Not implemented'); }
  async checkOrphanRentals() { throw new Error('Not implemented'); }
  async checkProxyOverload() { throw new Error('Not implemented'); }
}

module.exports = IDataQualityRepository;
