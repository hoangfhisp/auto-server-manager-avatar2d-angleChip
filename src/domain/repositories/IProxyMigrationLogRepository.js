/**
 * IProxyMigrationLogRepository (Domain Layer - Port)
 * Contract for recording and querying proxy migration events.
 */
class IProxyMigrationLogRepository {
  async save(logEntry, connection = null) { throw new Error('Not implemented'); }
  async query(filters = {}) { throw new Error('Not implemented'); }
}

module.exports = IProxyMigrationLogRepository;
