const AuditLog = require('../../domain/entities/AuditLog');

/**
 * AuditLogService (Application Layer)
 * Coordinates append-only audit logging with mandatory recursive secret redaction
 * before persistence (protects both MySQL and in-memory test repositories).
 */
class AuditLogService {
  constructor(auditLogRepo) {
    this.auditLogRepo = auditLogRepo;
  }

  async log(entry = {}, connection = null) {
    if (!this.auditLogRepo) return null;
    try {
      const entity = entry instanceof AuditLog
        ? entry
        : new AuditLog({
            ...entry,
            action: entry.action || 'UNKNOWN'
          });
      entity.validate();

      const payload = entity.toPublicJson();
      if (typeof this.auditLogRepo.save === 'function') {
        return await this.auditLogRepo.save(payload, connection);
      }
      if (typeof this.auditLogRepo.create === 'function') {
        return await this.auditLogRepo.create(payload, connection);
      }
      if (typeof this.auditLogRepo.append === 'function') {
        return await this.auditLogRepo.append(payload, connection);
      }
      return null;
    } catch (err) {
      console.warn('[AuditLogService] Không thể ghi audit log:', err.message);
      return null;
    }
  }

  async query(filters = {}) {
    const p = Math.max(1, parseInt(filters.page, 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(filters.limit, 10) || 20));
    const normalized = {
      ...filters,
      page: p,
      limit: l
    };

    if (!this.auditLogRepo) {
      return { items: [], total: 0, page: p, limit: l };
    }
    if (typeof this.auditLogRepo.query === 'function') {
      const res = await this.auditLogRepo.query(normalized);
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        total: Number(res?.total ?? 0),
        page: p,
        limit: Math.min(100, Math.max(1, Number(res?.limit ?? l)))
      };
    }
    if (typeof this.auditLogRepo.findAll === 'function') {
      const res = await this.auditLogRepo.findAll(normalized);
      if (Array.isArray(res)) {
        const sliced = res.slice((p - 1) * l, p * l);
        return { items: sliced, total: res.length, page: p, limit: l };
      }
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        total: Number(res?.total ?? 0),
        page: p,
        limit: Math.min(100, Math.max(1, Number(res?.limit ?? l)))
      };
    }
    return { items: [], total: 0, page: p, limit: l };
  }

  async getAuditLogs(filters = {}) {
    return this.query(filters);
  }
}

module.exports = AuditLogService;
