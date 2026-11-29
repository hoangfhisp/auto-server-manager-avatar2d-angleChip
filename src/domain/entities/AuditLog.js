const { BadRequestException } = require('../errors');
const { uuidv7 } = require('../../shared/utils/uuid');

const EXACT_SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'passwordhash',
  'apikey',
  'checksumkey',
  'clientid',
  'secret',
  'privatekey',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'tokenhash',
  'token',
  'pin',
  'authorization',
  'cookie',
  'jwt'
]);

const SENSITIVE_SUFFIX_REGEX = /(password|passwd|pwd|apikey|checksumkey|clientid|secret|privatekey|accesstoken|refreshtoken|idtoken|authtoken|tokenhash)$/;

function isSensitiveKey(key) {
  const norm = String(key || '').toLowerCase().replace(/[_-]/g, '');
  if (!norm) return false;
  if (EXACT_SENSITIVE_KEYS.has(norm)) return true;
  return SENSITIVE_SUFFIX_REGEX.test(norm);
}

/**
 * Recursively clones and redacts sensitive fields from audit payloads.
 * Preserves IDs (actorId, targetId, userId, idempotencyKey, tokenVersion) and boolean `has*` flags.
 */
function redactSensitiveData(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value !== 'object') return value;

  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const norm = String(k).toLowerCase().replace(/[_-]/g, '');
    if (typeof v === 'boolean' && norm.startsWith('has')) {
      out[k] = v;
    } else if (isSensitiveKey(k)) {
      out[k] = v === null || v === undefined || v === '' ? v : '[REDACTED]';
    } else {
      out[k] = redactSensitiveData(v, seen);
    }
  }
  return out;
}

/**
 * AuditLog Entity (Domain Layer)
 * Immutable, append-only security and admin activity log entry.
 */
class AuditLog {
  constructor({
    id,
    actorId = null,
    actorEmail = null,
    actorRole = null,
    action,
    targetType = null,
    targetId = null,
    beforeState = null,
    afterState = null,
    metadata = null,
    ipAddress = null,
    createdAt = null
  } = {}) {
    this.id = id || uuidv7();
    this.actorId = actorId || null;
    this.actorEmail = actorEmail || null;
    this.actorRole = actorRole ? String(actorRole).toUpperCase() : null;
    this.action = String(action || '').trim();
    this.targetType = targetType ? String(targetType).trim() : null;
    this.targetId = targetId !== undefined && targetId !== null ? String(targetId) : null;
    this.beforeState = beforeState !== undefined && beforeState !== null ? redactSensitiveData(beforeState) : null;
    this.afterState = afterState !== undefined && afterState !== null ? redactSensitiveData(afterState) : null;
    this.metadata = metadata !== undefined && metadata !== null ? redactSensitiveData(metadata) : null;
    this.ipAddress = ipAddress ? String(ipAddress).slice(0, 64) : null;
    this.createdAt = createdAt ? new Date(createdAt) : new Date();
  }

  validate() {
    if (!this.action) {
      throw new BadRequestException('action không được để trống trong AuditLog!');
    }
    if (this.action.length > 100) {
      throw new BadRequestException('action trong AuditLog không được vượt quá 100 ký tự!');
    }
  }

  toPersistenceJson() {
    return {
      id: this.id,
      actor_id: this.actorId,
      actor_email: this.actorEmail,
      actor_role: this.actorRole,
      action: this.action,
      target_type: this.targetType,
      target_id: this.targetId,
      before_state: this.beforeState,
      after_state: this.afterState,
      metadata: this.metadata,
      ip_address: this.ipAddress,
      created_at: this.createdAt
    };
  }

  toPublicJson() {
    return {
      id: this.id,
      actorId: this.actorId,
      actorEmail: this.actorEmail,
      actorRole: this.actorRole,
      action: this.action,
      targetType: this.targetType,
      targetId: this.targetId,
      beforeState: this.beforeState,
      afterState: this.afterState,
      metadata: this.metadata,
      ipAddress: this.ipAddress,
      createdAt: this.createdAt ? this.createdAt.toISOString() : null
    };
  }
}

AuditLog.redactSensitiveData = redactSensitiveData;

module.exports = AuditLog;
