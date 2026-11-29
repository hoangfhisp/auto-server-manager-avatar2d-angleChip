/**
 * IAuditLogRepository (Domain Layer - Port)
 * Append-only contract for Admin & Security Audit Logs (no update or delete).
 */
class IAuditLogRepository {
  async save(auditLog, connection = null) { throw new Error('Not implemented'); }
  async findById(id, connection = null) { throw new Error('Not implemented'); }
  async query(filters = {}) { throw new Error('Not implemented'); }
}

module.exports = IAuditLogRepository;
