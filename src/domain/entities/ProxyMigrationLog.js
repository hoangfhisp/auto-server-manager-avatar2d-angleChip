const { BadRequestException } = require('../errors');
const { uuidv7 } = require('../../shared/utils/uuid');

/**
 * ProxyMigrationLog Entity (Domain Layer)
 * Records every proxy reassignment across cron, manual server switch, proxy deletion, and rental renewal.
 */
class ProxyMigrationLog {
  constructor({
    id,
    accountId,
    fromProxyId = '',
    toProxyId = '',
    fromServerId = 0,
    toServerId = 0,
    isEmergency = false,
    reason = '',
    createdAt = null
  } = {}) {
    this.id = id || uuidv7();
    this.accountId = accountId ? String(accountId).trim() : '';
    this.fromProxyId = fromProxyId ? String(fromProxyId).trim() : '';
    this.toProxyId = toProxyId ? String(toProxyId).trim() : '';
    this.fromServerId = parseInt(fromServerId ?? 0, 10) === 1 ? 1 : 0;
    this.toServerId = parseInt(toServerId ?? 0, 10) === 1 ? 1 : 0;
    this.isEmergency = Boolean(isEmergency);
    this.reason = String(reason || '').trim().slice(0, 255);
    this.createdAt = createdAt ? new Date(createdAt) : new Date();
  }

  validate() {
    if (!this.accountId) {
      throw new BadRequestException('accountId không được để trống trong ProxyMigrationLog!');
    }
    if (!this.reason) {
      this.reason = 'Proxy migration';
    }
  }

  toPersistenceJson() {
    return {
      id: this.id,
      account_id: this.accountId,
      from_proxy_id: this.fromProxyId,
      to_proxy_id: this.toProxyId,
      from_server_id: this.fromServerId,
      to_server_id: this.toServerId,
      is_emergency: this.isEmergency ? 1 : 0,
      reason: this.reason,
      created_at: this.createdAt
    };
  }

  toPublicJson() {
    return {
      id: this.id,
      accountId: this.accountId,
      fromProxyId: this.fromProxyId,
      toProxyId: this.toProxyId,
      fromServerId: this.fromServerId,
      toServerId: this.toServerId,
      isEmergency: this.isEmergency,
      reason: this.reason,
      createdAt: this.createdAt ? this.createdAt.toISOString() : null
    };
  }
}

module.exports = ProxyMigrationLog;
