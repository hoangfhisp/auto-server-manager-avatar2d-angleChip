const EventEmitter = require('events');
const CrossProcessBus = require('../ipc/CrossProcessBus');
const config = require('../../../config');

/**
 * SseEventBus (Infrastructure Layer)
 * Manages Server-Sent Events (SSE) clients and broadcasts logs and status events.
 * Fully synchronized with CrossProcessBus for multi-worker (cPanel / LiteSpeed) environments.
 */
class SseEventBus extends EventEmitter {
  constructor(crossProcessBus = null) {
    super();
    this.clients = new Set();
    this.ipcBus = crossProcessBus || new CrossProcessBus();

    // Listen to remote events published by other worker processes
    this.ipcBus.on('remote-event', (eventRecord) => {
      if (eventRecord && eventRecord.eventType && eventRecord.data !== undefined) {
        this.broadcastLocal(eventRecord.eventType, eventRecord.data);
      }
    });

    // Periodic heartbeat to keep connections alive
    this.heartbeatInterval = setInterval(() => {
      this.broadcastLocal('ping', { time: Date.now() });
    }, 25000);
    if (this.heartbeatInterval.unref) {
      this.heartbeatInterval.unref();
    }
  }

  destroy() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    for (const client of this.clients) {
      try {
        if (client && client.res && typeof client.res.end === 'function') {
          client.res.end();
        } else if (client && typeof client.end === 'function') {
          client.end();
        }
      } catch (e) {}
    }
    this.clients.clear();
    if (this.ipcBus && typeof this.ipcBus.destroy === 'function') {
      this.ipcBus.destroy();
    }
  }

  getIpcBus() {
    return this.ipcBus;
  }

  addClient(res, req = null, clientMeta = {}) {
    let allowedOrigin = '*';
    const requestOrigin = req?.headers?.origin;
    const testCorsOverride = process.env.NODE_ENV === 'test' && process.env.CORS_ALLOWED_ORIGINS
      ? process.env.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    const allowedOrigins = testCorsOverride || config?.cors?.allowedOrigins || ['*'];

    if (requestOrigin) {
      let isSameHost = false;
      try {
        const reqHostHeader = (req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim().toLowerCase();
        const originHost = new URL(requestOrigin).host.toLowerCase();
        if (reqHostHeader && originHost === reqHostHeader) {
          isSameHost = true;
        }
      } catch (e) {}

      if (
        isSameHost ||
        allowedOrigins.includes(requestOrigin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(requestOrigin)
      ) {
        allowedOrigin = requestOrigin;
      } else if (allowedOrigins.includes('*')) {
        allowedOrigin = '*';
      } else {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: false, message: 'CORS policy: SSE origin not allowed' }));
        return;
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': allowedOrigin
    });

    res.write(`data: ${JSON.stringify({ type: 'connected', message: 'SSE Live Stream Connected', workerPid: process.pid })}\n\n`);

    const client = {
      res,
      userId: clientMeta?.userId ? String(clientMeta.userId) : null,
      role: String(clientMeta?.role || 'USER').toUpperCase()
    };
    this.clients.add(client);

    res.on('close', () => {
      this.clients.delete(client);
    });
  }

  addLog(entry) {
    // 1. Publish to shared disk and broadcast to remote workers
    const formatted = this.ipcBus.publishLog(entry);
    const ownerUserId = formatted.userId ?? entry?.userId ?? entry?.targetUserId ?? entry?.ownerId ?? null;
    const isAdminOnly = Boolean(formatted.adminOnly ?? entry?.adminOnly);
    const logEvent = {
      ...formatted,
      ...(ownerUserId ? { userId: String(ownerUserId) } : {}),
      ...(isAdminOnly ? { adminOnly: true } : {})
    };
    // 2. Broadcast immediately to local worker's connected SSE clients (filtered by userId/role)
    this.broadcastLocal('log', logEvent);
    this.emit('log', logEvent);
  }

  getLogs() {
    return this.ipcBus.getLogs();
  }

  getAccountLogs(accountId, username = null) {
    return this.ipcBus.getAccountLogs ? this.ipcBus.getAccountLogs(accountId, username) : [];
  }

  clearAccountLogs(accountId, username = null) {
    if (this.ipcBus.clearAccountLogs) {
      this.ipcBus.clearAccountLogs(accountId, username);
    }
  }

  clearLogs() {
    this.ipcBus.clearLogs();
    this.broadcastLocal('clear-logs', { success: true });
  }

  _shouldDeliverToClient(client, eventType, data) {
    if (eventType === 'ping' || eventType === 'connected') {
      return true;
    }

    const role = String(client?.role || '').toUpperCase();
    if (role === 'ADMIN') {
      return true;
    }

    // Non-admin USER filtering (fail-closed)
    if (data && data.adminOnly === true) {
      return false;
    }
    if (eventType === 'clear-logs' || eventType === 'jre_progress') {
      return false;
    }

    const ownerId = data?.targetUserId || data?.ownerId || data?.userId || null;
    if (!ownerId || !client?.userId) {
      return false;
    }

    return String(ownerId) === String(client.userId);
  }

  _sanitizePayload(data) {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const { adminOnly, targetUserId, ownerId, ...clean } = data;
      return clean;
    }
    return data;
  }

  /**
   * Broadcast only to clients connected directly to this worker process
   */
  broadcastLocal(eventType, data) {
    const sanitized = this._sanitizePayload(data);
    const payload = `event: ${eventType}\ndata: ${JSON.stringify(sanitized)}\n\n`;
    for (const client of this.clients) {
      if (!this._shouldDeliverToClient(client, eventType, data)) {
        continue;
      }
      try {
        const targetRes = client.res || client;
        targetRes.write(payload);
      } catch (err) {
        this.clients.delete(client);
      }
    }
  }

  /**
   * Broadcast locally AND publish to all other workers
   */
  broadcast(eventType, data) {
    this.broadcastLocal(eventType, data);
    this.ipcBus.publishEvent(eventType, data);
  }

  getClientCount() {
    return this.clients.size;
  }
}

module.exports = SseEventBus;
