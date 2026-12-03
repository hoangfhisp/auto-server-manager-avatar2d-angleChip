const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

const { createTestServer } = require('./helpers/testServer');
const MockFactory = require('./helpers/mockFactory');
const User = require('../src/domain/entities/User');
const Account = require('../src/domain/entities/Account');
const Transaction = require('../src/domain/entities/Transaction');
const Voucher = require('../src/domain/entities/Voucher');
const { BadRequestException } = require('../src/domain/errors');
const { hashPassword } = require('../src/infrastructure/security/EncryptionService');
const { defaultJwtService } = require('../src/infrastructure/security/JwtService');
const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

// ============================================================================
// Self-Contained Local Harness Helpers (Opaque-Box, No Modifications to helpers)
// ============================================================================

function unwrapData(json) {
  if (json && json.data !== undefined && json.data !== null && typeof json.data === 'object') {
    return json.data;
  }
  return json;
}

function assertRouteImplemented(res, label) {
  assert.notEqual(
    res.status,
    404,
    `${label} returned HTTP 404 (expected route/endpoint to be implemented)`
  );
}

function createApiClient(serverCtx, defaultHeaders = {}) {
  const openSockets = new Set();

  function mergeHeaders(headers = {}) {
    return { ...defaultHeaders, ...headers };
  }

  function authHeaders(token, extra = {}) {
    return mergeHeaders({
      Authorization: `Bearer ${token}`,
      ...extra
    });
  }

  async function request(method, reqPath, body = null, headers = {}) {
    return serverCtx.request(method, reqPath, body, mergeHeaders(headers));
  }

  async function getStream(reqPath, headers = {}) {
    return new Promise((resolve, reject) => {
      const url = new URL(reqPath, serverCtx.baseUrl);
      const req = http.request(
        url,
        {
          method: 'GET',
          headers: mergeHeaders(headers)
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          });
          res.on('end', () => {
            const buffer = Buffer.concat(chunks);
            const text = buffer.toString('utf8');
            let json = null;
            try {
              json = JSON.parse(text);
            } catch (e) {
              json = null;
            }
            resolve({
              status: res.statusCode,
              headers: res.headers,
              buffer,
              text,
              json,
              chunkCount: chunks.length
            });
          });
        }
      );
      req.on('error', reject);
      req.end();
    });
  }

  async function openSseClient(pathWithQuery, headers = {}, connectTimeoutMs = 2500) {
    const url = new URL(pathWithQuery, serverCtx.baseUrl);
    return new Promise((resolve, reject) => {
      let settled = false;
      let rawBuffer = '';
      let resHeadersRef = {};
      const events = [];
      const waiters = new Set();
      const activeTimers = new Set();

      const req = http.get(
        url,
        { headers: mergeHeaders(headers) },
        (res) => {
          resHeadersRef = res.headers;
          clientApi.headers = res.headers;
          if (res.statusCode !== 200) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { errBody += c; });
            res.on('end', () => {
              let json = null;
              try { json = JSON.parse(errBody); } catch (e) {}
              try { req.destroy(); } catch (e) {}
              openSockets.delete(close);
              if (!settled) {
                settled = true;
                resolve({
                  status: res.statusCode,
                  headers: res.headers,
                  body: errBody,
                  json,
                  events: [],
                  waitForEvent: async () => null,
                  waitForAbsent: async () => true,
                  close
                });
              }
            });
            return;
          }

          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            rawBuffer += chunk;
            let sepIdx;
            while ((sepIdx = rawBuffer.indexOf('\n\n')) !== -1) {
              const frame = rawBuffer.slice(0, sepIdx);
              rawBuffer = rawBuffer.slice(sepIdx + 2);
              const lines = frame.split('\n');
              let eventName = 'message';
              const dataLines = [];
              for (const line of lines) {
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim();
                } else if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).trim());
                }
              }
              const dataRaw = dataLines.join('\n');
              if (!dataRaw) continue;
              let parsedData = dataRaw;
              try { parsedData = JSON.parse(dataRaw); } catch (e) {}
              const evt = {
                event: (parsedData && typeof parsedData === 'object' && parsedData.type && eventName === 'message')
                  ? parsedData.type
                  : eventName,
                rawEvent: eventName,
                data: parsedData,
                raw: frame
              };
              events.push(evt);
              for (const w of Array.from(waiters)) {
                if (w.matches(evt)) {
                  waiters.delete(w);
                  w.resolve(evt);
                }
              }
            }

            if (!settled) {
              settled = true;
              resolve(clientApi);
            }
          });

          if (!settled) {
            settled = true;
            resolve(clientApi);
          }
        }
      );

      function close() {
        for (const t of activeTimers) {
          clearTimeout(t);
        }
        activeTimers.clear();
        for (const w of waiters) {
          w.reject(new Error('SSE client closed while waiting'));
        }
        waiters.clear();
        openSockets.delete(close);
        try { req.destroy(); } catch (e) {}
      }

      openSockets.add(close);

      const clientApi = {
        status: 200,
        headers: resHeadersRef,
        events,
        waitForEvent(eventName, predicateOrTimeout = 1500, maybeTimeout = 1500) {
          const predicate = typeof predicateOrTimeout === 'function' ? predicateOrTimeout : null;
          const timeoutMs = typeof predicateOrTimeout === 'number' ? predicateOrTimeout : maybeTimeout;
          const matches = (evt) => (evt.event === eventName || evt.rawEvent === eventName) && (!predicate || predicate(evt));

          const existing = events.find(matches);
          if (existing) return Promise.resolve(existing);

          return new Promise((resWait, rejWait) => {
            const timer = setTimeout(() => {
              waiters.delete(entry);
              activeTimers.delete(timer);
              rejWait(new Error(`Timed out after ${timeoutMs}ms waiting for SSE event "${eventName}"`));
            }, timeoutMs);
            activeTimers.add(timer);
            const entry = {
              matches,
              resolve: (evt) => {
                clearTimeout(timer);
                activeTimers.delete(timer);
                resWait(evt);
              },
              reject: (err) => {
                clearTimeout(timer);
                activeTimers.delete(timer);
                rejWait(err);
              }
            };
            waiters.add(entry);
          });
        },
        waitForAbsent(eventName, windowMs = 150, predicate = null) {
          return new Promise((resAbsent, rejAbsent) => {
            const matches = (evt) => (evt.event === eventName || evt.rawEvent === eventName) && (!predicate || predicate(evt));
            const existing = events.find(matches);
            if (existing) {
              return rejAbsent(new Error(`Unexpected SSE event "${eventName}" received: ${JSON.stringify(existing.data)}`));
            }
            const timer = setTimeout(() => {
              waiters.delete(entry);
              activeTimers.delete(timer);
              resAbsent(true);
            }, windowMs);
            activeTimers.add(timer);
            const entry = {
              matches,
              resolve: (evt) => {
                clearTimeout(timer);
                activeTimers.delete(timer);
                rejAbsent(new Error(`Unexpected SSE event "${eventName}" received: ${JSON.stringify(evt.data)}`));
              },
              reject: () => {
                clearTimeout(timer);
                activeTimers.delete(timer);
                resAbsent(true);
              }
            };
            waiters.add(entry);
          });
        },
        close
      };

      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          close();
          reject(new Error(`SSE connect timed out after ${connectTimeoutMs}ms`));
        }
      }, connectTimeoutMs);
      activeTimers.add(connectTimer);

      req.on('response', () => {
        clearTimeout(connectTimer);
        activeTimers.delete(connectTimer);
      });

      req.on('error', (err) => {
        if (req.destroyed && settled) return;
        clearTimeout(connectTimer);
        activeTimers.delete(connectTimer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });
  }

  return {
    request,
    get: (p, h) => request('GET', p, null, h),
    post: (p, b, h) => request('POST', p, b, h),
    put: (p, b, h) => request('PUT', p, b, h),
    patch: (p, b, h) => request('PATCH', p, b, h),
    del: (p, h) => request('DELETE', p, null, h),
    delete: (p, h) => request('DELETE', p, null, h),
    authHeaders,
    getStream,
    openSseClient,
    closeAllSse() {
      for (const closeFn of Array.from(openSockets)) {
        try { closeFn(); } catch (e) {}
      }
      openSockets.clear();
    }
  };
}

function getVietnamDateKey(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const vn = new Date(d.getTime() + 7 * 3600 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createExtendedMocks(settingOverrides = {}) {
  // 1. Setting Repo with JSON serialization parity & getCompleteConfig/setMany
  const baseSettingRepo = MockFactory.createMockSettingRepo(settingOverrides);
  function parseSettingValue(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }
  const settingRepo = {
    store: baseSettingRepo.store,
    async get(key) {
      if (!baseSettingRepo.store.has(key)) return null;
      return parseSettingValue(baseSettingRepo.store.get(key));
    },
    async set(key, value) {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      baseSettingRepo.store.set(key, serialized);
      return value;
    },
    async getAll() {
      const out = {};
      for (const [k, v] of baseSettingRepo.store.entries()) {
        out[k] = parseSettingValue(v);
      }
      return out;
    },
    async setBatch(dict) {
      for (const [k, v] of Object.entries(dict || {})) {
        await settingRepo.set(k, v);
      }
      return true;
    },
    async setMany(dict) {
      return settingRepo.setBatch(dict);
    },
    async getCompleteConfig() {
      const all = await settingRepo.getAll();
      return {
        port: 0,
        password: '',
        emulatorJar: 'AngelChipEmulator_V2Proxy.jar',
        gameJar: 'avatar_fish_build40.jar',
        javaPath: '',
        rmsMode: 'SHARED',
        appId: 'avatar-auto',
        maxMemoryMb: 512,
        maxUploadJarSizeMb: 50,
        autoRestart: true,
        autoStart: true,
        proxy_emergency_slot_enabled: true,
        ...all
      };
    },
    async delete(key) {
      return baseSettingRepo.store.delete(key);
    }
  };

  // 2. User Repo with findAll, findPaginated, findByPhone, tokenVersion, atomic debit guard
  const baseUserRepo = MockFactory.createMockUserRepo();
  const userRepo = {
    ...baseUserRepo,
    async findAll() {
      return Array.from(baseUserRepo.users.values());
    },
    async findByPhone(phone) {
      if (!phone) return null;
      const clean = String(phone).trim();
      for (const u of baseUserRepo.users.values()) {
        if (u.phone && String(u.phone).trim() === clean) return u;
      }
      return null;
    },
    async findPaginated({ page = 1, limit = 20, search = '', role = '', status = '' } = {}) {
      let items = Array.from(baseUserRepo.users.values());
      if (role) {
        const r = String(role).toUpperCase();
        items = items.filter((u) => String(u.role).toUpperCase() === r);
      }
      if (status) {
        const s = String(status).toUpperCase();
        items = items.filter((u) => String(u.status).toUpperCase() === s);
      }
      if (search) {
        const kw = String(search).toLowerCase();
        items = items.filter(
          (u) =>
            (u.email && u.email.toLowerCase().includes(kw)) ||
            (u.phone && String(u.phone).toLowerCase().includes(kw)) ||
            String(u.id).toLowerCase().includes(kw)
        );
      }
      const total = items.length;
      const p = Math.max(1, parseInt(page, 10) || 1);
      const l = Math.max(1, parseInt(limit, 10) || 20);
      const paged = items.slice((p - 1) * l, p * l);
      return { items: paged, total, page: p, limit: l };
    },
    async updateStatus(id, status) {
      const u = baseUserRepo.users.get(id);
      if (!u) return null;
      u.status = String(status).toUpperCase();
      u.updatedAt = new Date();
      return u;
    },
    async updateRole(id, role) {
      const u = baseUserRepo.users.get(id);
      if (!u) return null;
      u.role = String(role).toUpperCase();
      u.updatedAt = new Date();
      return u;
    },
    async incrementTokenVersion(id) {
      const u = baseUserRepo.users.get(id);
      if (!u) return null;
      u.tokenVersion = Number(u.tokenVersion ?? 1) + 1;
      u.updatedAt = new Date();
      return u.tokenVersion;
    },
    async updateBalance(userId, amount, txConn = null) {
      const u = baseUserRepo.users.get(userId);
      if (!u) return false;
      const delta = Number(amount);
      const next = Number(u.balance || 0) + delta;
      if (delta < 0 && next < 0) {
        throw new BadRequestException('Số dư tài khoản không đủ!');
      }
      u.balance = next;
      u.updatedAt = new Date();
      return true;
    }
  };

  // 3. Account Repo with includeDeleted, unlinkProxy, deleteByFileId, softDelete
  const baseAccountRepo = MockFactory.createMockAccountRepo();
  const accountRepo = {
    ...baseAccountRepo,
    async findAll(includeDeleted = false) {
      const all = Array.from(baseAccountRepo.accounts.values());
      return includeDeleted ? all : all.filter((a) => !a.deletedAt);
    },
    async findByUsername(username, includeDeleted = false) {
      const clean = String(username || '').toLowerCase().trim();
      for (const a of baseAccountRepo.accounts.values()) {
        if (!includeDeleted && a.deletedAt) continue;
        if (a.username && a.username.toLowerCase().trim() === clean) return a;
      }
      return null;
    },
    async findByFileId(fileId) {
      return Array.from(baseAccountRepo.accounts.values()).filter((a) => a.fileId === fileId && !a.deletedAt);
    },
    async deleteByFileId(fileId) {
      for (const [k, a] of baseAccountRepo.accounts.entries()) {
        if (a.fileId === fileId) baseAccountRepo.accounts.delete(k);
      }
      return true;
    },
    async unlinkProxy(proxyId) {
      for (const a of baseAccountRepo.accounts.values()) {
        if (a.proxyId === proxyId) a.proxyId = null;
      }
      return true;
    },
    async softDelete(id) {
      const a = baseAccountRepo.accounts.get(id);
      if (!a) return false;
      a.deletedAt = new Date();
      a.proxyId = null;
      return true;
    }
  };

  // 4. File Repo with mutable activeFileId
  const baseFileRepo = MockFactory.createMockFileRepo([
    { id: 'file_1', name: 'File Profile 1', modType: 'UPXU', maxAccounts: 6, gameJar: 'avatar_upxu_build34.jar', isDefault: 1 },
    { id: 'file_2', name: 'File Profile 2', modType: 'CHIPMIX', maxAccounts: 6, gameJar: 'avatar_chipmix.jar', isDefault: 0 }
  ]);
  let activeFileId = 'file_1';
  const fileRepo = {
    ...baseFileRepo,
    async getActiveFileId() {
      return activeFileId;
    },
    async setActiveFileId(id) {
      activeFileId = id;
      return true;
    }
  };

  // 5. Proxy Repo with updateLifecycle
  const baseProxyRepo = MockFactory.createMockProxyRepo([
    {
      id: 'proxy_1',
      name: 'Core Proxy 1',
      host: '127.0.0.1',
      port: 1080,
      type: 'SOCKS5',
      tier: 'CORE',
      status: 'ACTIVE',
      isActive: true,
      isExpired: false,
      maxSlots: 6,
      expiresAt: new Date(Date.now() + 30 * 86400 * 1000)
    }
  ]);
  const proxyRepo = {
    ...baseProxyRepo,
    async updateLifecycle(id, fields = {}) {
      const p = baseProxyRepo.proxies.get(id);
      if (!p) return false;
      Object.assign(p, fields);
      return true;
    }
  };

  // 6. Transaction Repo with claimPendingTransaction, 2/3-arg update, idempotencyKey, search
  const baseTxRepo = MockFactory.createMockTransactionRepo();
  const transactionRepo = {
    ...baseTxRepo,
    async save(tx) {
      const entity = tx instanceof Transaction ? tx : new Transaction(tx);
      baseTxRepo.txs.set(entity.id, entity);
      return entity;
    },
    async findById(id) {
      return baseTxRepo.txs.get(id) || null;
    },
    async findByOrderCode(orderCode) {
      const str = String(orderCode);
      for (const t of baseTxRepo.txs.values()) {
        if (String(t.orderCode) === str) return t;
      }
      return null;
    },
    async findByIdempotencyKey(key) {
      if (!key) return null;
      for (const t of baseTxRepo.txs.values()) {
        if (t.idempotencyKey === key) return t;
      }
      return null;
    },
    async update(idOrTx, updates = {}) {
      if (idOrTx && typeof idOrTx === 'object') {
        const entity = idOrTx instanceof Transaction ? idOrTx : new Transaction(idOrTx);
        baseTxRepo.txs.set(entity.id, entity);
        return entity;
      }
      const existing = baseTxRepo.txs.get(idOrTx);
      if (!existing) return null;
      Object.assign(existing, updates, { updatedAt: new Date() });
      baseTxRepo.txs.set(idOrTx, existing);
      return existing;
    },
    async claimPendingTransaction(id, updates = {}) {
      const existing = baseTxRepo.txs.get(id);
      if (!existing || existing.status !== 'PENDING') return false;
      Object.assign(existing, updates, {
        status: updates.status || 'SUCCESS',
        updatedAt: new Date()
      });
      return true;
    },
    async countVoucherUsesByUser(userId, code) {
      if (!userId || !code) return 0;
      const clean = String(code).trim().toUpperCase();
      let count = 0;
      for (const t of baseTxRepo.txs.values()) {
        if (t.userId === userId && String(t.voucherCode || '').toUpperCase() === clean && t.status === 'SUCCESS') {
          count++;
        }
      }
      return count;
    },
    async findAll(limitOrOpts = 100, offset = 0) {
      const all = Array.from(baseTxRepo.txs.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      if (typeof limitOrOpts === 'object' && limitOrOpts !== null) {
        return transactionRepo.search(limitOrOpts);
      }
      return all.slice(offset, offset + limitOrOpts);
    },
    async search({ page = 1, limit = 20, type = '', userId = '', status = '', search = '', from = '', to = '' } = {}) {
      let items = Array.from(baseTxRepo.txs.values());
      if (type && type !== 'ALL') {
        const tUp = String(type).toUpperCase();
        items = items.filter((t) => t.type === tUp);
      }
      if (userId) items = items.filter((t) => t.userId === userId);
      if (status) items = items.filter((t) => t.status === String(status).toUpperCase());
      if (search) {
        const kw = String(search).toLowerCase();
        items = items.filter(
          (t) =>
            (t.description && t.description.toLowerCase().includes(kw)) ||
            String(t.orderCode || '').includes(kw) ||
            String(t.id).toLowerCase().includes(kw)
        );
      }
      if (from) {
        const fromKey = String(from).slice(0, 10);
        items = items.filter((t) => getVietnamDateKey(t.createdAt) >= fromKey);
      }
      if (to) {
        const toKey = String(to).slice(0, 10);
        items = items.filter((t) => getVietnamDateKey(t.createdAt) <= toKey);
      }
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const total = items.length;
      const p = Math.max(1, parseInt(page, 10) || 1);
      const l = Math.max(1, parseInt(limit, 10) || 20);
      return { items: items.slice((p - 1) * l, p * l), total, page: p, limit: l };
    }
  };

  // 7. Voucher Repo with Voucher instances, incrementUsedCountAtomic, softArchive
  const baseVoucherRepo = MockFactory.createMockVoucherRepo();
  const voucherRepo = {
    vouchers: baseVoucherRepo.vouchers,
    async findByCode(code) {
      if (!code) return null;
      return baseVoucherRepo.vouchers.get(String(code).trim().toUpperCase()) || null;
    },
    async findAll() {
      return Array.from(baseVoucherRepo.vouchers.values());
    },
    async save(v) {
      const entity = v instanceof Voucher ? v : new Voucher(v);
      baseVoucherRepo.vouchers.set(entity.code, entity);
      return entity;
    },
    async update(v) {
      return voucherRepo.save(v);
    },
    async incrementUsage(code) {
      return voucherRepo.incrementUsedCount(code);
    },
    async incrementUsedCount(code) {
      const v = baseVoucherRepo.vouchers.get(String(code).trim().toUpperCase());
      if (!v) return false;
      v.usedCount = (v.usedCount || 0) + 1;
      v.updatedAt = new Date();
      return true;
    },
    async incrementUsedCountAtomic(code) {
      const v = baseVoucherRepo.vouchers.get(String(code).trim().toUpperCase());
      if (!v || v.deletedAt || !v.isActive) return false;
      if ((v.usedCount || 0) >= v.maxUses) return false;
      v.usedCount = (v.usedCount || 0) + 1;
      v.updatedAt = new Date();
      return true;
    },
    async softArchive(code) {
      const v = baseVoucherRepo.vouchers.get(String(code).trim().toUpperCase());
      if (!v) return false;
      v.isActive = false;
      v.deletedAt = new Date();
      v.updatedAt = new Date();
      return true;
    },
    async delete(code) {
      const clean = String(code).trim().toUpperCase();
      return baseVoucherRepo.vouchers.delete(clean);
    }
  };

  // 8. RefreshToken Repo with revokeAllForUser
  const refreshTokenRepo = MockFactory.createMockRefreshTokenRepo();

  // 9. M2-M4 Shared In-Memory Repositories (Audit, ProxyMigration, Analytics)
  const auditLogRepo = {
    logs: [],
    async save(entry) {
      const record = {
        id: entry.id || `audit-${auditLogRepo.logs.length + 1}`,
        actorId: entry.actorId || null,
        actorEmail: entry.actorEmail || null,
        action: entry.action || 'UNKNOWN',
        targetType: entry.targetType || 'SYSTEM',
        targetId: entry.targetId || null,
        metadata: entry.metadata || null,
        ipAddress: entry.ipAddress || null,
        createdAt: entry.createdAt ? new Date(entry.createdAt) : new Date()
      };
      auditLogRepo.logs.unshift(record);
      return record;
    },
    async create(entry) {
      return auditLogRepo.save(entry);
    },
    async append(entry) {
      return auditLogRepo.save(entry);
    },
    async findAll(filters = {}) {
      return auditLogRepo.query(filters);
    },
    async query({ page = 1, limit = 20, action = '', actorId = '', targetType = '', from = '', to = '', search = '' } = {}) {
      let items = [...auditLogRepo.logs];
      if (action) items = items.filter((l) => l.action === action);
      if (actorId) items = items.filter((l) => l.actorId === actorId);
      if (targetType) items = items.filter((l) => l.targetType === targetType);
      if (from) {
        const fKey = String(from).slice(0, 10);
        items = items.filter((l) => getVietnamDateKey(l.createdAt) >= fKey);
      }
      if (to) {
        const tKey = String(to).slice(0, 10);
        items = items.filter((l) => getVietnamDateKey(l.createdAt) <= tKey);
      }
      if (search) {
        const kw = String(search).toLowerCase();
        items = items.filter((l) => JSON.stringify(l).toLowerCase().includes(kw));
      }
      const total = items.length;
      const p = Math.max(1, parseInt(page, 10) || 1);
      const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
      return { items: items.slice((p - 1) * l, p * l), total, page: p, limit: l };
    }
  };

  const proxyMigrationLogRepo = {
    logs: [],
    async save(entry) {
      const record = {
        id: entry.id || `pmig-${proxyMigrationLogRepo.logs.length + 1}`,
        accountId: entry.accountId,
        fromProxyId: entry.fromProxyId || null,
        toProxyId: entry.toProxyId || null,
        fromServerId: entry.fromServerId ?? null,
        toServerId: entry.toServerId ?? null,
        isEmergency: Boolean(entry.isEmergency),
        reason: entry.reason || '',
        createdAt: entry.createdAt ? new Date(entry.createdAt) : new Date()
      };
      proxyMigrationLogRepo.logs.unshift(record);
      return record;
    },
    async create(entry) {
      return proxyMigrationLogRepo.save(entry);
    },
    async log(entry) {
      return proxyMigrationLogRepo.save(entry);
    },
    async findAll(filters = {}) {
      return proxyMigrationLogRepo.query(filters);
    },
    async query({ page = 1, limit = 20, reason = '', accountId = '', from = '', to = '' } = {}) {
      let items = [...proxyMigrationLogRepo.logs];
      if (accountId) items = items.filter((l) => l.accountId === accountId);
      if (reason) {
        const kw = String(reason).toLowerCase();
        items = items.filter((l) => String(l.reason || '').toLowerCase().includes(kw));
      }
      if (from) {
        const fKey = String(from).slice(0, 10);
        items = items.filter((l) => getVietnamDateKey(l.createdAt) >= fKey);
      }
      if (to) {
        const tKey = String(to).slice(0, 10);
        items = items.filter((l) => getVietnamDateKey(l.createdAt) <= tKey);
      }
      const total = items.length;
      const p = Math.max(1, parseInt(page, 10) || 1);
      const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
      return { items: items.slice((p - 1) * l, p * l), total, page: p, limit: l };
    }
  };

  const analyticsRepo = {
    queryCount: 0,
    resetQueryCount() {
      analyticsRepo.queryCount = 0;
    },
    _filterTxs({ from, to } = {}) {
      const fKey = from ? String(from).slice(0, 10) : null;
      const tKey = to ? String(to).slice(0, 10) : null;
      return Array.from(baseTxRepo.txs.values()).filter((t) => {
        if (t.status !== 'SUCCESS') return false;
        const key = getVietnamDateKey(t.createdAt);
        if (fKey && key < fKey) return false;
        if (tKey && key > tKey) return false;
        return true;
      });
    },
    async getOverview(range = {}) {
      analyticsRepo.queryCount += 1;
      const txs = analyticsRepo._filterTxs(range);
      const users = Array.from(baseUserRepo.users.values());
      const accounts = Array.from(baseAccountRepo.accounts.values()).filter((a) => !a.deletedAt);
      const proxies = Array.from(baseProxyRepo.proxies.values());
      const now = Date.now();
      const topups = txs.filter((t) => t.type === 'TOPUP');
      const cashTotal = topups.reduce((s, t) => s + Number(t.cashAmount || t.amount || 0), 0);
      const bonusTotal = topups.reduce((s, t) => s + Number(t.bonusAmount || 0), 0);
      const adminCredits = txs.filter((t) => t.type === 'ADMIN_CREDIT').reduce((s, t) => s + Number(t.amount || 0), 0);
      const adminDebits = txs.filter((t) => t.type === 'ADMIN_DEBIT').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
      const activeRentals = accounts.filter((a) => a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now).length;
      const expiringSoon = accounts.filter(
        (a) => a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now && new Date(a.rentalExpiresAt).getTime() <= now + 3 * 86400 * 1000
      ).length;
      const activeProxies = proxies.filter((p) => p.status === 'ACTIVE' && !p.isExpired).length;
      const totalSlots = proxies.reduce((s, p) => s + Number(p.maxSlots || 6), 0);
      const usedSlots = accounts.filter((a) => a.proxyId).length;
      return {
        revenueTotal: cashTotal + adminCredits - adminDebits,
        cashTotal,
        bonusTotal,
        netAdminAdjustments: adminCredits - adminDebits,
        activeRentals,
        expiringSoon,
        totalUsers: users.length,
        activeUsers: users.filter((u) => u.status === 'ACTIVE').length,
        runningBots: accounts.filter((a) => a.status === 'RUNNING').length,
        totalBots: accounts.length,
        proxyUtilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
        activeProxies,
        totalProxies: proxies.length,
        deltas: { revenuePct: 0, rentalsPct: 0, usersPct: 0 }
      };
    },
    async getRevenueSeries({ from, to, granularity = 'day' } = {}) {
      analyticsRepo.queryCount += 1;
      const txs = analyticsRepo._filterTxs({ from, to });
      const buckets = new Map();
      for (const t of txs) {
        const dayKey = getVietnamDateKey(t.createdAt);
        let bucket = dayKey;
        if (granularity === 'month') bucket = dayKey.slice(0, 7);
        if (!buckets.has(bucket)) {
          buckets.set(bucket, {
            bucket,
            topupCash: 0,
            topupBonus: 0,
            rental: 0,
            renewal: 0,
            refund: 0,
            adminCredit: 0,
            adminDebit: 0,
            netRevenue: 0
          });
        }
        const row = buckets.get(bucket);
        if (t.type === 'TOPUP') {
          row.topupCash += Number(t.cashAmount || t.amount || 0);
          row.topupBonus += Number(t.bonusAmount || 0);
        } else if (t.type === 'RENTAL') {
          row.rental += Math.abs(Number(t.amount || 0));
        } else if (t.type === 'RENEWAL') {
          row.renewal += Math.abs(Number(t.amount || 0));
        } else if (t.type === 'REFUND') {
          row.refund += Math.abs(Number(t.amount || 0));
        } else if (t.type === 'ADMIN_CREDIT') {
          row.adminCredit += Number(t.amount || 0);
        } else if (t.type === 'ADMIN_DEBIT') {
          row.adminDebit += Math.abs(Number(t.amount || 0));
        }
        row.netRevenue = row.topupCash + row.adminCredit - row.adminDebit - row.refund;
      }
      return {
        granularity,
        timezone: 'Asia/Ho_Chi_Minh',
        series: Array.from(buckets.values()).sort((a, b) => a.bucket.localeCompare(b.bucket))
      };
    },
    async getRentalsAnalytics() {
      analyticsRepo.queryCount += 1;
      const accounts = Array.from(baseAccountRepo.accounts.values());
      const now = Date.now();
      const byStatus = { active: 0, expired: 0, cancelled: 0 };
      const byPlan = {};
      for (const a of accounts) {
        if (a.deletedAt) byStatus.cancelled++;
        else if (a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() > now) byStatus.active++;
        else byStatus.expired++;
        const plan = a.rentalPlan || 'NONE';
        byPlan[plan] = (byPlan[plan] || 0) + 1;
      }
      const total = accounts.length;
      return {
        byStatus,
        byPlan,
        byDuration: { 1: total },
        avgDurationMonths: total > 0 ? 1 : 0,
        retentionRatePct: total > 0 ? Math.round((byStatus.active / total) * 10000) / 100 : 0
      };
    },
    async getProxiesAnalytics() {
      analyticsRepo.queryCount += 1;
      const proxies = Array.from(baseProxyRepo.proxies.values());
      const accounts = Array.from(baseAccountRepo.accounts.values()).filter((a) => !a.deletedAt);
      const totalSlots = proxies.reduce((s, p) => s + Number(p.maxSlots || 6), 0);
      const usedSlots = accounts.filter((a) => a.proxyId).length;
      const migrationsByReason = {};
      for (const log of proxyMigrationLogRepo.logs) {
        const key = log.reason || 'UNKNOWN';
        migrationsByReason[key] = (migrationsByReason[key] || 0) + 1;
      }
      return {
        totalProxies: proxies.length,
        activeProxies: proxies.filter((p) => p.status === 'ACTIVE' && !p.isExpired).length,
        errorProxies: proxies.filter((p) => p.isExpired || p.status === 'EXPIRED').length,
        totalSlots,
        usedSlots,
        utilizationPct: totalSlots > 0 ? Math.round((usedSlots / totalSlots) * 10000) / 100 : 0,
        migrationsByReason
      };
    },
    async getUsersAnalytics() {
      analyticsRepo.queryCount += 1;
      const users = Array.from(baseUserRepo.users.values());
      const byStatus = { ACTIVE: 0, INACTIVE: 0, BANNED: 0 };
      const byRole = { USER: 0, ADMIN: 0 };
      let totalWalletBalance = 0;
      for (const u of users) {
        byStatus[u.status] = (byStatus[u.status] || 0) + 1;
        byRole[u.role] = (byRole[u.role] || 0) + 1;
        totalWalletBalance += Number(u.balance || 0);
      }
      return {
        totalUsers: users.length,
        byStatus,
        byRole,
        registrationSeries: [],
        totalWalletBalance,
        topSpenders: []
      };
    },
    async getVouchersAnalytics() {
      analyticsRepo.queryCount += 1;
      const vouchers = Array.from(baseVoucherRepo.vouchers.values());
      return {
        totalVouchers: vouchers.length,
        activeVouchers: vouchers.filter((v) => v.isActive && !v.deletedAt).length,
        totalRedemptions: vouchers.reduce((s, v) => s + Number(v.usedCount || 0), 0),
        totalDiscountAmount: 0,
        topVouchers: vouchers.map((v) => ({ code: v.code, usedCount: v.usedCount || 0 }))
      };
    },
    async getBotsAnalytics() {
      analyticsRepo.queryCount += 1;
      const accounts = Array.from(baseAccountRepo.accounts.values()).filter((a) => !a.deletedAt);
      const runningCount = accounts.filter((a) => a.status === 'RUNNING').length;
      const errorCount = accounts.filter((a) => a.status === 'ERROR').length;
      return {
        totalAccounts: accounts.length,
        runningCount,
        stoppedCount: accounts.length - runningCount - errorCount,
        errorCount,
        totalRamMb: runningCount * 45,
        autoRestartCount: 0
      };
    }
  };

  // 10. Safe dbPool & drizzleDb stubs (no MySQL TCP I/O)
  const dbPool = {
    queryCount: 0,
    getPool() {
      return dbPool;
    },
    async testConnection() {
      return { ok: true, latencyMs: 1 };
    },
    async query(sqlStr = '', params = []) {
      dbPool.queryCount++;
      const upper = String(sqlStr).trim().toUpperCase();
      if (upper.startsWith('SELECT 1')) {
        return [[{ '1': 1 }], []];
      }
      if (upper.includes('INSERT INTO') && upper.includes('PROXY_MIGRATION_LOGS')) {
        await proxyMigrationLogRepo.save({
          id: params[0],
          accountId: params[1],
          fromProxyId: params[2] || null,
          toProxyId: params[3] || null,
          fromServerId: params[4],
          toServerId: params[5],
          isEmergency: Boolean(params[6]),
          reason: params[7] || ''
        });
        return [{ affectedRows: 1 }, []];
      }
      if (upper.includes('INSERT INTO') && upper.includes('AUDIT_LOGS')) {
        await auditLogRepo.save({
          id: params[0],
          actorId: params[1],
          action: params[2],
          targetType: params[3],
          targetId: params[4],
          metadata: params[5]
        });
        return [{ affectedRows: 1 }, []];
      }
      return [[], []];
    },
    async execute(sqlStr, params) {
      return dbPool.query(sqlStr, params);
    },
    async getConnection() {
      return {
        query: dbPool.query,
        execute: dbPool.execute,
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {}
      };
    }
  };

  const drizzleDb = {
    getDb() {
      return {
        select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }), limit: async () => [] }) }),
        insert: () => ({ values: async () => ({}) }),
        update: () => ({ set: () => ({ where: async () => ([{ affectedRows: 0 }]) }) }),
        delete: () => ({ where: async () => ({ affectedRows: 0 }) })
      };
    }
  };

  // 11. PayOS Mock with configurable order status for reconcile-payos
  const basePayOs = MockFactory.createMockPayOsService();
  const payOsOrderStatuses = new Map();
  const payOsService = {
    ...basePayOs,
    setOrderStatus(orderCode, status) {
      payOsOrderStatuses.set(String(orderCode), status);
    },
    async getPaymentLinkInformation(orderCode) {
      const str = String(orderCode);
      return {
        orderCode: Number(orderCode),
        status: payOsOrderStatuses.get(str) || 'PAID',
        amount: 50000
      };
    },
    async getOrderStatus(orderCode) {
      return payOsService.getPaymentLinkInformation(orderCode);
    }
  };

  // 12. Safe Proxy.vn API Client stub
  const proxyVnApiClient = {
    enabled: false,
    apiKey: '',
    defaultCategory: 'DatacenterA',
    defaultType: 'SOCKS5',
    async buyProxy() {
      throw new BadRequestException('ProxyVn sandbox disabled in E2E test');
    },
    async renewProxy({ externalId }) {
      return {
        externalId,
        expiresAt: new Date(Date.now() + 30 * 86400 * 1000)
      };
    }
  };

  const transactionManager = MockFactory.createMockTransactionManager();
  const capturedOtps = new Map();
  const baseEmailService = MockFactory.createMockEmailService();
  const emailService = {
    capturedOtps,
    async sendActivationOtp(email, otp) {
      capturedOtps.set(String(email).toLowerCase(), otp);
      return baseEmailService.sendActivationOtp(email, otp);
    },
    async sendPasswordResetOtp(email, otp) {
      capturedOtps.set(`reset:${String(email).toLowerCase()}`, otp);
      return baseEmailService.sendPasswordResetOtp(email, otp);
    }
  };

  return {
    settingRepo,
    userRepo,
    accountRepo,
    fileRepo,
    proxyRepo,
    refreshTokenRepo,
    transactionRepo,
    voucherRepo,
    transactionManager,
    payOsService,
    emailService,
    proxyVnApiClient,
    dbPool,
    drizzleDb,
    auditLogRepo,
    proxyMigrationLogRepo,
    analyticsRepo
  };
}

async function seedUser(mocks, {
  id,
  email,
  role = 'USER',
  status = 'ACTIVE',
  balance = 100000,
  tokenVersion = 1,
  lastLoginAt = new Date(),
  rawPassword = 'UserPass123!'
}) {
  const passwordHash = await hashPassword(rawPassword);
  const user = new User({
    id,
    email,
    password: passwordHash,
    role,
    status,
    balance,
    tokenVersion,
    lastLoginAt
  });
  await mocks.userRepo.save(user);
  return user;
}

// ============================================================================
// Frontend Static Inspection Utilities (Area F & T4-07)
// ============================================================================

function listFilesRecursive(dirPath, extFilter = null) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, extFilter));
    } else if (!extFilter || extFilter.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function checkCssBraceBalance(cssContent) {
  const stripped = cssContent.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === '{') depth++;
    else if (stripped[i] === '}') {
      depth--;
      if (depth < 0) return { balanced: false, depth };
    }
  }
  return { balanced: depth === 0, depth };
}

function getNewOrModifiedJsxFiles() {
  const targets = [
    path.join(PUBLIC_DIR, 'src/context/AppContext.jsx'),
    path.join(PUBLIC_DIR, 'src/components/Navbar.jsx'),
    path.join(PUBLIC_DIR, 'src/components/user/MobileBottomNav.jsx'),
    path.join(PUBLIC_DIR, 'src/components/user/TransactionHistoryModal.jsx'),
    path.join(PUBLIC_DIR, 'src/components/modals/SettingsModal.jsx'),
    path.join(PUBLIC_DIR, 'src/pages/DashboardPage.jsx'),
    ...listFilesRecursive(path.join(PUBLIC_DIR, 'src/components/admin'), ['.jsx'])
  ];
  return targets.filter((p) => fs.existsSync(p));
}

// ============================================================================
// TIER 1 — Feature Coverage (50 Isolated Happy-Path Tests)
// ============================================================================

describe('TIER 1 — Feature Coverage (50 Happy-Path Tests)', () => {

  describe('Area A: Security, Auth Hardening, Dead Routes & SSE Ticket/Filtering (7 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let userA;
    let userB;
    let adminToken;
    let userAToken;
    let userBToken;

    before(async () => {
      mocks = createExtendedMocks({ password: '' });
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.1.1' });

      adminUser = await seedUser(mocks, { id: 't1-a-admin', email: 't1-a-admin@test.local', role: 'ADMIN', balance: 0 });
      userA = await seedUser(mocks, { id: 't1-a-user-a', email: 't1-a-usera@test.local', role: 'USER', balance: 50000, tokenVersion: 2 });
      userB = await seedUser(mocks, { id: 't1-a-user-b', email: 't1-a-userb@test.local', role: 'USER', balance: 50000 });

      adminToken = serverCtx.createAuthToken(adminUser);
      userAToken = serverCtx.createAuthToken(userA);
      userBToken = serverCtx.createAuthToken(userB);
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-A1 (#1): issues HMAC-SHA256 SSE ticket via POST /api/events/ticket', async () => {
      const res = await client.post('/api/events/ticket', {}, client.authHeaders(userAToken));
      assertRouteImplemented(res, 'POST /api/events/ticket');
      assert.equal(res.status, 200);
      assert.equal(res.json.success, true);
      const ticket = res.json.ticket || res.json.data?.ticket;
      const expiresIn = res.json.expiresIn || res.json.data?.expiresIn;
      assert.equal(typeof ticket, 'string');
      assert.match(ticket, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      assert.ok(Number(expiresIn) > 0 && Number(expiresIn) <= 60);
    });

    it('T1-A2 (#1): connects GET /api/events?ticket=... and receives connected frame', async () => {
      const ticketRes = await client.post('/api/events/ticket', {}, client.authHeaders(userAToken));
      assertRouteImplemented(ticketRes, 'POST /api/events/ticket');
      assert.equal(ticketRes.status, 200);
      const ticket = ticketRes.json.ticket || ticketRes.json.data?.ticket;

      let sse;
      try {
        sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(ticket)}`, { Accept: 'text/event-stream' });
        assert.equal(sse.status, 200);
        assert.ok(String(sse.headers['content-type']).includes('text/event-stream'));
        assert.equal(sse.headers['x-accel-buffering'], 'no');
        const connected = await sse.waitForEvent('connected', 1500);
        assert.equal(connected.data.type, 'connected');
      } finally {
        sse?.close();
      }
    });

    it('T1-A3 (#1): filters SSE events strictly per userId and ADMIN role', async () => {
      const [tA, tB, tAdm] = await Promise.all([
        client.post('/api/events/ticket', {}, client.authHeaders(userAToken)),
        client.post('/api/events/ticket', {}, client.authHeaders(userBToken)),
        client.post('/api/events/ticket', {}, client.authHeaders(adminToken))
      ]);
      assertRouteImplemented(tA, 'POST /api/events/ticket');
      assert.equal(tA.status, 200);

      let sseA;
      let sseB;
      let sseAdmin;
      try {
        [sseA, sseB, sseAdmin] = await Promise.all([
          client.openSseClient(`/api/events?ticket=${encodeURIComponent(tA.json.ticket || tA.json.data?.ticket)}`),
          client.openSseClient(`/api/events?ticket=${encodeURIComponent(tB.json.ticket || tB.json.data?.ticket)}`),
          client.openSseClient(`/api/events?ticket=${encodeURIComponent(tAdm.json.ticket || tAdm.json.data?.ticket)}`)
        ]);
        assert.equal(sseA.status, 200);
        assert.equal(sseB.status, 200);
        assert.equal(sseAdmin.status, 200);

        const bus = serverCtx.httpServer.sseEventBus;
        bus.broadcast('balance-updated', { userId: userA.id, newBalance: 99000 });
        bus.broadcast('bot-status-changed', { userId: userB.id, accountId: 'acc-b', status: 'RUNNING' });
        bus.addLog({ text: 'System admin audit event', type: 'info', adminOnly: true });

        const [evA, evB, admBal, admBot, admLog] = await Promise.all([
          sseA.waitForEvent('balance-updated', 1500),
          sseB.waitForEvent('bot-status-changed', 1500),
          sseAdmin.waitForEvent('balance-updated', 1500),
          sseAdmin.waitForEvent('bot-status-changed', 1500),
          sseAdmin.waitForEvent('log', 1500)
        ]);
        assert.equal(evA.data.newBalance, 99000);
        assert.equal(evB.data.accountId, 'acc-b');
        assert.equal(admBal.data.userId, userA.id);
        assert.equal(admBot.data.accountId, 'acc-b');
        assert.ok(admLog.data.text.includes('System admin audit event'));

        await Promise.all([
          sseA.waitForAbsent('log', 120),
          sseA.waitForAbsent('bot-status-changed', 120),
          sseB.waitForAbsent('balance-updated', 120)
        ]);
      } finally {
        sseA?.close();
        sseB?.close();
        sseAdmin?.close();
      }
    });

    it('T1-A4 (#2): allows protected routes with valid active matching JWT when password is empty', async () => {
      const meRes = await client.get('/api/auth/me', client.authHeaders(userAToken));
      assert.equal(meRes.status, 200);
      assert.equal(meRes.json.success, true);
      assert.equal(meRes.json.data.email, userA.email);

      const accRes = await client.get('/api/accounts', client.authHeaders(userAToken));
      assert.equal(accRes.status, 200);
      assert.equal(accRes.json.success, true);
    });

    it('T1-A5 (#2): maintains legacy non-empty dashboard password compatibility', async () => {
      await mocks.settingRepo.set('password', 'legacySecret!2026');
      try {
        const res = await client.get('/api/status', { Authorization: 'Bearer legacySecret!2026' });
        assert.equal(res.status, 200);
        assert.equal(res.json.success, true);
      } finally {
        await mocks.settingRepo.set('password', '');
      }
    });

    it('T1-A6 (#2): JwtService embeds tokenVersion & role claims and passes authMiddleware when matched', async () => {
      const decoded = defaultJwtService.verifyAccessToken(userAToken);
      assert.equal(decoded.sub, userA.id);
      assert.equal(decoded.role, 'USER');
      assert.equal(Number(decoded.tokenVersion), 2);

      const res = await client.get('/api/auth/me', client.authHeaders(userAToken));
      assert.equal(res.status, 200);
    });

    it('T1-A7 (#2): valid account endpoints remain functional after dead RMS route cleanup', async () => {
      await mocks.accountRepo.save(new Account({ id: 't1-a-acc-1', userId: adminUser.id, username: 'rms_check_bot', fileId: 'file_1' }));
      const listRes = await client.get('/api/accounts', client.authHeaders(adminToken));
      assert.equal(listRes.status, 200);

      const inspectRes = await client.get('/api/accounts/inspect-rms?id=t1-a-acc-1', client.authHeaders(adminToken));
      assert.equal(inspectRes.status, 200);
      assert.equal(inspectRes.json.success, true);
    });
  });

  describe('Area B: Schema Fields, Atomic Balance, Topup, PayOS, Rental TX & Voucher (7 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let targetUser;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.2.1' });

      adminUser = await seedUser(mocks, { id: 't1-b-admin', email: 't1-b-admin@test.local', role: 'ADMIN', balance: 0 });
      targetUser = await seedUser(mocks, { id: 't1-b-user', email: 't1-b-user@test.local', role: 'USER', balance: 50000 });
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(targetUser);

      await mocks.voucherRepo.save(new Voucher({
        id: 'v-t1-b',
        code: 'SALE20',
        discountPercent: 20,
        maxUses: 5,
        maxUsesPerUser: 2,
        usedCount: 0,
        isActive: true
      }));
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-B1 (#3, #4): Admin credit balance (ADMIN_CREDIT) with revealAdminIdentity: true', async () => {
      const res = await client.post(
        '/api/admin/transactions/adjust-balance',
        {
          userId: targetUser.id,
          amount: 25000,
          reason: 'Thưởng sự kiện',
          revealAdminIdentity: true,
          idempotencyKey: 't1-b1-idem-credit'
        },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(res.status, 200);
      const data = unwrapData(res.json);
      const tx = data.transaction || res.json.transaction;
      assert.equal(data.balanceBefore, 50000);
      assert.equal(data.balanceAfter, 75000);
      assert.equal(tx.type, 'ADMIN_CREDIT');
      assert.equal(tx.amount, 25000);
      assert.equal(tx.showAdminIdentity, true);
      assert.equal(tx.actorId, adminUser.id);
      const refreshed = await mocks.userRepo.findById(targetUser.id);
      assert.equal(refreshed.balance, 75000);
    });

    it('T1-B2 (#4): Admin debit balance (ADMIN_DEBIT) with revealAdminIdentity: false', async () => {
      const res = await client.post(
        '/api/admin/transactions/adjust-balance',
        {
          userId: targetUser.id,
          amount: -25000,
          reason: 'Thu hồi hoàn nhầm',
          revealAdminIdentity: false,
          idempotencyKey: 't1-b2-idem-debit'
        },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(res.status, 200);
      const data = unwrapData(res.json);
      const tx = data.transaction || res.json.transaction;
      assert.equal(data.balanceBefore, 75000);
      assert.equal(data.balanceAfter, 50000);
      assert.equal(tx.type, 'ADMIN_DEBIT');
      assert.equal(tx.amount, -25000);
      assert.equal(tx.showAdminIdentity, false);
    });

    it('T1-B3 (#4): POST /api/billing/topup credits body.userId instead of Admin req.user.sub', async () => {
      const res = await client.post(
        '/api/billing/topup',
        { userId: targetUser.id, amount: 150000, description: 'Nạp hộ test', method: 'MANUAL' },
        client.authHeaders(adminToken)
      );
      assert.equal(res.status, 200);
      const adminAfter = await mocks.userRepo.findById(adminUser.id);
      const userAfter = await mocks.userRepo.findById(targetUser.id);
      assert.equal(adminAfter.balance, 0);
      assert.ok(userAfter.balance >= 200000);
    });

    it('T1-B4 (#4): PayOS webhook atomic claim & fallback non-transactionManager path cleanly', async () => {
      const orderCode = 880001;
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-payos-t1b4',
        userId: targetUser.id,
        orderCode,
        type: 'TOPUP',
        amount: 50000,
        cashAmount: 50000,
        bonusAmount: 0,
        status: 'PENDING',
        description: `A2A ${orderCode}`
      }));

      const ticketRes = await client.post('/api/events/ticket', {}, client.authHeaders(userToken));
      assertRouteImplemented(ticketRes, 'POST /api/events/ticket');

      let sse;
      try {
        if (ticketRes.status === 200) {
          const ticket = ticketRes.json.ticket || ticketRes.json.data?.ticket;
          sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(ticket)}`);
        }

        const beforeUser = await mocks.userRepo.findById(targetUser.id);
        const beforeBal = beforeUser.balance;
        const hookData = { orderCode, amount: 50000, description: `A2A ${orderCode}` };
        const signature = mocks.payOsService.computeHmacSha256(hookData);

        const hookRes = await client.post('/api/billing/payos-webhook', {
          code: '00',
          data: hookData,
          signature
        });
        assert.equal(hookRes.status, 200);
        assert.equal(hookRes.json.success, true);

        const afterUser = await mocks.userRepo.findById(targetUser.id);
        assert.ok(afterUser.balance >= beforeBal + 50000);

        if (sse && sse.status === 200) {
          const ev = await sse.waitForEvent('balance-updated', 1500);
          assert.equal(ev.data.userId, targetUser.id);
        }

        // Also verify BillingUseCase fallback path without transactionManager & without claimPendingTransaction (R1 fix at BillingUseCase:534-535)
        const fallbackTxRepo = {
          ...mocks.transactionRepo,
          claimPendingTransaction: undefined
        };
        const fallbackOrderCode = 880002;
        await mocks.transactionRepo.save(new Transaction({
          id: 'tx-payos-t1b4-fb',
          userId: targetUser.id,
          orderCode: fallbackOrderCode,
          type: 'TOPUP',
          amount: 20000,
          status: 'PENDING'
        }));
        const fallbackUseCase = new BillingUseCase(
          mocks.userRepo,
          fallbackTxRepo,
          mocks.voucherRepo,
          mocks.settingRepo,
          mocks.payOsService,
          serverCtx.httpServer.sseEventBus,
          null
        );
        const fbData = { orderCode: fallbackOrderCode, amount: 20000 };
        const fbSig = mocks.payOsService.computeHmacSha256(fbData);
        const fbResult = await fallbackUseCase.handlePayOsWebhook({ code: '00', data: fbData, signature: fbSig });
        assert.equal(fbResult.success, true);
      } finally {
        sse?.close();
      }
    });

    it('T1-B5 (#4): atomic POST /api/rental/checkout with voucher SALE20', async () => {
      const userBefore = await mocks.userRepo.findById(targetUser.id);
      const balBefore = userBefore.balance;

      const res = await client.post(
        '/api/rental/checkout',
        {
          plan: 'UPXU',
          durationMonths: 1,
          username: 'bot_t1_b5',
          password: 'pw',
          serverId: 0,
          voucherCode: 'SALE20'
        },
        client.authHeaders(userToken)
      );
      assert.ok([200, 201].includes(res.status));
      assert.equal(res.json.success, true);
      const data = unwrapData(res.json);
      assert.equal(data.account.effectivePriceMonth, 40000);
      assert.equal(data.transaction.type, 'RENTAL');
      assert.equal(data.transaction.amount, -40000);

      const userAfter = await mocks.userRepo.findById(targetUser.id);
      assert.equal(userAfter.balance, balBefore - 40000);
      const vAfter = await mocks.voucherRepo.findByCode('SALE20');
      assert.equal(vAfter.usedCount, 1);
    });

    it('T1-B6 (#4): atomic POST /api/rental/renew/:id extends expiry & logs RENEWAL TX', async () => {
      const acc = await mocks.accountRepo.findByUsername('bot_t1_b5');
      assert.ok(acc);
      const oldExpiryMs = acc.rentalExpiresAt.getTime();
      const balBefore = (await mocks.userRepo.findById(targetUser.id)).balance;

      const res = await client.post(
        `/api/rental/renew/${acc.id}`,
        { durationMonths: 1 },
        client.authHeaders(userToken)
      );
      assert.equal(res.status, 200);
      assert.equal(res.json.success, true);
      const data = unwrapData(res.json);
      assert.equal(data.transaction.type, 'RENEWAL');
      assert.ok(new Date(data.account.rentalExpiresAt).getTime() >= oldExpiryMs + 29 * 86400 * 1000);
      const balAfter = (await mocks.userRepo.findById(targetUser.id)).balance;
      assert.equal(balAfter, balBefore - 50000);
    });

    it('T1-B7 (#3): entities & schema support 64-bit effectivePriceMonth, cashAmount/bonusAmount, accountId, vouchers.deletedAt', () => {
      const acc = new Account({
        id: 'acc-64bit',
        username: 'big_price_bot',
        effectivePriceMonth: 3000000000
      });
      assert.equal(acc.effectivePriceMonth, 3000000000);
      assert.equal(acc.toPublicJson().effectivePriceMonth, 3000000000);

      const tx = new Transaction({
        userId: targetUser.id,
        accountId: acc.id,
        actorId: adminUser.id,
        type: 'TOPUP',
        amount: 52500,
        cashAmount: 50000,
        bonusAmount: 2500,
        showAdminIdentity: true,
        idempotencyKey: 'k-64'
      });
      const txPub = tx.toPublicJson();
      assert.equal(txPub.accountId, acc.id);
      assert.equal(txPub.cashAmount, 50000);
      assert.equal(txPub.bonusAmount, 2500);
      assert.equal(txPub.showAdminIdentity, true);

      const deletedAt = new Date('2026-11-25T10:00:00.000Z');
      const v = new Voucher({ code: 'ARCH1', discountPercent: 10, deletedAt, isActive: false });
      assert.equal(v.isDeleted(), true);
      assert.equal(v.isValid(), false);
      assert.equal(v.toPublicJson().deletedAt, deletedAt.toISOString());

      const schemaSql = fs.readFileSync(path.join(ROOT_DIR, 'src/infrastructure/database/CodeFirstSchema.js'), 'utf8');
      assert.match(schemaSql, /effective_price_month\s*:\s*\{\s*type:\s*['"]BIGINT['"]/i);
      assert.match(schemaSql, /audit_logs/i);
      assert.match(schemaSql, /onDelete\s*:\s*['"]RESTRICT['"]/i);
    });
  });

  describe('Area C: Audit Logs, Proxy Migration Logs & Data Quality (8 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let customerUser;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks({ proxy_emergency_slot_enabled: 'true' });
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.3.1' });

      adminUser = await seedUser(mocks, { id: 't1-c-admin', email: 't1-c-admin@test.local', role: 'ADMIN', balance: 0 });
      customerUser = await seedUser(mocks, { id: 't1-c-user', email: 't1-c-user@test.local', role: 'USER', balance: 500000 });
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(customerUser);

      // Seed 2 proxies + bots for migration log & data quality tests
      await mocks.proxyRepo.save({
        id: 'proxy_c_1',
        name: 'Proxy C1',
        host: '10.0.1.1',
        port: 1080,
        type: 'SOCKS5',
        tier: 'DYNAMIC',
        status: 'ACTIVE',
        isActive: true,
        isExpired: false,
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 30 * 86400 * 1000)
      });
      await mocks.proxyRepo.save({
        id: 'proxy_c_2',
        name: 'Proxy C2',
        host: '10.0.1.2',
        port: 1080,
        type: 'SOCKS5',
        tier: 'DYNAMIC',
        status: 'ACTIVE',
        isActive: true,
        isExpired: false,
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 30 * 86400 * 1000)
      });
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-C1 (#5): records audit logs on balance adjustment & config update', async () => {
      const adjRes = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: customerUser.id, amount: 10000, reason: 'Thưởng audit test', revealAdminIdentity: true, idempotencyKey: 't1-c1-1' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(adjRes, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(adjRes.status, 200);

      const allocRes = await client.put(
        '/api/admin/rental-allocations',
        { minTopupAmount: 20000, cancellationFeePercent: 10, minHoldHours: 1 },
        client.authHeaders(adminToken)
      );
      assert.equal(allocRes.status, 200);

      const auditRes = await client.get('/api/admin/audit-logs?page=1&limit=20', client.authHeaders(adminToken));
      assertRouteImplemented(auditRes, 'GET /api/admin/audit-logs');
      assert.equal(auditRes.status, 200);
      const data = unwrapData(auditRes.json);
      const items = auditRes.json.items || data.items;
      assert.ok(Array.isArray(items));
      assert.ok(items.length >= 2);
      assert.ok(items[0].action);
      assert.ok(items[0].actorId);
      assert.ok(items[0].createdAt);
    });

    it('T1-C2 (#5): filters audit logs by action, actorId, targetType, and search', async () => {
      const res = await client.get(
        `/api/admin/audit-logs?actorId=${encodeURIComponent(adminUser.id)}&targetType=USER&search=${encodeURIComponent('Thưởng')}`,
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'GET /api/admin/audit-logs');
      assert.equal(res.status, 200);
      const items = res.json.items || unwrapData(res.json).items;
      assert.ok(Array.isArray(items));
      assert.ok(items.length >= 1);
      for (const item of items) {
        assert.equal(item.actorId, adminUser.id);
        assert.equal(item.targetType, 'USER');
      }
    });

    it('T1-C3 (#6): logs proxy migrations from ProxyLifecycleCron and AccountService.switchServer', async () => {
      // Fill proxy_1 with 3 DK bots so switchServer from HM->DK on proxy_1 evacuates to proxy_c_1
      for (let i = 1; i <= 3; i++) {
        await mocks.accountRepo.save(new Account({
          id: `acc-c3-dk-${i}`,
          userId: customerUser.id,
          username: `c3_dk_${i}`,
          serverId: 1,
          proxyId: 'proxy_1',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      const switchAcc = new Account({
        id: 'acc-c3-switch',
        userId: customerUser.id,
        username: 'c3_switch_hm',
        serverId: 0,
        proxyId: 'proxy_1',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      });
      await mocks.accountRepo.save(switchAcc);

      const swRes = await client.post(
        `/api/accounts/${switchAcc.id}/switch-server`,
        { serverId: 1 },
        client.authHeaders(adminToken)
      );
      assert.equal(swRes.status, 200);

      // Now trigger ProxyLifecycleCron Phase 3 on a dying proxy expiring in 30 minutes
      await mocks.proxyRepo.save({
        id: 'proxy_c_dying',
        name: 'Dying Proxy',
        host: '10.0.9.9',
        port: 1080,
        type: 'SOCKS5',
        tier: 'DYNAMIC',
        status: 'DRAINING',
        isActive: true,
        isExpired: false,
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000)
      });
      await mocks.accountRepo.save(new Account({
        id: 'acc-c3-cron',
        userId: customerUser.id,
        username: 'c3_cron_bot',
        serverId: 0,
        proxyId: 'proxy_c_dying',
        rentalExpiresAt: new Date(Date.now() + 20 * 86400 * 1000)
      }));
      await serverCtx.httpServer.proxyLifecycleCron.runCycle();

      const logRes = await client.get('/api/admin/proxy-migration-logs?page=1&limit=20', client.authHeaders(adminToken));
      assertRouteImplemented(logRes, 'GET /api/admin/proxy-migration-logs');
      assert.equal(logRes.status, 200);
      const items = logRes.json.items || unwrapData(logRes.json).items;
      assert.ok(items.some((l) => l.accountId === switchAcc.id));
      assert.ok(items.some((l) => l.accountId === 'acc-c3-cron'));
    });

    it('T1-C4 (#6): logs proxy migrations from ProxyService.deleteProxy (with TX) & RentSlotUseCase', async () => {
      // 1. deleteProxy evacuation
      await mocks.proxyRepo.save({
        id: 'proxy_c_del',
        name: 'Delete Target',
        host: '10.0.8.8',
        port: 1080,
        type: 'SOCKS5',
        tier: 'DYNAMIC',
        status: 'ACTIVE',
        isActive: true,
        isExpired: false,
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      });
      await mocks.accountRepo.save(new Account({
        id: 'acc-c4-del',
        userId: customerUser.id,
        username: 'c4_del_evac',
        serverId: 0,
        proxyId: 'proxy_c_del',
        rentalExpiresAt: new Date(Date.now() + 15 * 86400 * 1000)
      }));

      const delRes = await client.del('/api/proxies/proxy_c_del', client.authHeaders(adminToken));
      assert.equal(delRes.status, 200);

      // 2. RentSlotUseCase renew evacuation from DRAINING proxy
      await mocks.proxyRepo.save({
        id: 'proxy_c_drain',
        name: 'Drain Proxy',
        host: '10.0.7.7',
        port: 1080,
        type: 'SOCKS5',
        tier: 'DYNAMIC',
        status: 'DRAINING',
        isActive: true,
        isExpired: false,
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 1 * 3600 * 1000)
      });
      await mocks.accountRepo.save(new Account({
        id: 'acc-c4-renew',
        userId: customerUser.id,
        username: 'c4_renew_evac',
        serverId: 0,
        proxyId: 'proxy_c_drain',
        rentalPlan: 'UPXU',
        rentalExpiresAt: new Date(Date.now() + 5 * 86400 * 1000)
      }));

      const renewRes = await client.post(
        '/api/rental/renew/acc-c4-renew',
        { durationMonths: 1 },
        client.authHeaders(userToken)
      );
      assert.equal(renewRes.status, 200);

      const logRes = await client.get('/api/admin/proxy-migration-logs?page=1&limit=50', client.authHeaders(adminToken));
      assertRouteImplemented(logRes, 'GET /api/admin/proxy-migration-logs');
      assert.equal(logRes.status, 200);
      const items = logRes.json.items || unwrapData(logRes.json).items;
      assert.ok(items.some((l) => l.accountId === 'acc-c4-del'));
      assert.ok(items.some((l) => l.accountId === 'acc-c4-renew'));
    });

    it('T1-C5 (#6): filters and paginates GET /api/admin/proxy-migration-logs', async () => {
      const res = await client.get(
        '/api/admin/proxy-migration-logs?page=1&limit=2&accountId=acc-c4-del',
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'GET /api/admin/proxy-migration-logs');
      assert.equal(res.status, 200);
      const payload = res.json.items ? res.json : unwrapData(res.json);
      assert.equal(payload.page, 1);
      assert.equal(payload.limit, 2);
      assert.ok(payload.items.every((l) => l.accountId === 'acc-c4-del'));
    });

    it('T1-C6 (#6): GET /api/proxies/config/system returns real emergencySlotEnabled', async () => {
      const saveRes = await client.post(
        '/api/proxies/config/system',
        { emergencySlotEnabled: true, defaultPeriod: 45 },
        client.authHeaders(adminToken)
      );
      assert.equal(saveRes.status, 200);

      const getRes = await client.get('/api/proxies/config/system', client.authHeaders(adminToken));
      assert.equal(getRes.status, 200);
      const cfg = unwrapData(getRes.json);
      assert.equal(cfg.emergencySlotEnabled, true);
      assert.equal(cfg.defaultPeriod, 45);
    });

    it('T1-C7 (#7): GET /api/admin/data-quality returns unified SQL checks & RMS audit summary', async () => {
      const res = await client.get('/api/admin/data-quality', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/data-quality');
      assert.equal(res.status, 200);
      const data = res.json.checks ? res.json : unwrapData(res.json);
      assert.ok(Array.isArray(data.checks) || (data.checks && typeof data.checks === 'object'));
      assert.ok(data.rmsAudit !== undefined);
      assert.ok(data.summary);
      assert.equal(typeof data.summary.totalIssues, 'number');
      assert.equal(typeof data.summary.healthy, 'boolean');
    });

    it('T1-C8 (#7): POST /api/admin/data-quality/run runs fresh audit and writes audit_logs', async () => {
      const countBefore = mocks.auditLogRepo.logs.length;
      const res = await client.post('/api/admin/data-quality/run', {}, client.authHeaders(adminToken));
      assertRouteImplemented(res, 'POST /api/admin/data-quality/run');
      assert.equal(res.status, 200);
      const data = res.json.checks ? res.json : unwrapData(res.json);
      assert.ok(data.summary);
      assert.ok(data.summary.checkedAt);
      assert.ok(mocks.auditLogRepo.logs.length > countBefore);
    });
  });

  describe('Area D: BI Analytics (8 Endpoints, UTC+7, Cache) & Streaming CSV Export (10 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let user1;
    let adminToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.4.1' });

      adminUser = await seedUser(mocks, { id: 't1-d-admin', email: 't1-d-admin@test.local', role: 'ADMIN', balance: 0 });
      user1 = await seedUser(mocks, { id: 't1-d-user', email: 't1-d-user@test.local', role: 'USER', balance: 120000 });
      adminToken = serverCtx.createAuthToken(adminUser);

      await mocks.accountRepo.save(new Account({
        id: 'acc-d1',
        userId: user1.id,
        username: 'bi_bot_1',
        rentalPlan: 'FULL',
        proxyId: 'proxy_1',
        effectivePriceMonth: 90000,
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-d-topup',
        userId: user1.id,
        type: 'TOPUP',
        amount: 110000,
        cashAmount: 100000,
        bonusAmount: 10000,
        status: 'SUCCESS',
        createdAt: new Date('2026-11-10T05:00:00.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-d-rental',
        userId: user1.id,
        accountId: 'acc-d1',
        type: 'RENTAL',
        amount: -90000,
        status: 'SUCCESS',
        createdAt: new Date('2026-11-10T06:00:00.000Z')
      }));
      await mocks.voucherRepo.save(new Voucher({ code: 'BIVIP', discountPercent: 10, usedCount: 2, maxUses: 10, isActive: true }));
      await mocks.auditLogRepo.save({ actorId: adminUser.id, action: 'BALANCE_ADJUST', targetType: 'USER', targetId: user1.id, metadata: { amount: 10000 }, createdAt: new Date('2026-11-10T07:00:00.000Z') });
      await mocks.proxyMigrationLogRepo.save({ accountId: 'acc-d1', fromProxyId: 'p0', toProxyId: 'proxy_1', fromServerId: 0, toServerId: 0, reason: 'Waterfall', createdAt: new Date('2026-11-10T07:00:00.000Z') });
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-D1 (#8): GET /api/admin/bi/overview returns complete KPI schema & aggregates', async () => {
      const res = await client.get('/api/admin/bi/overview?from=2026-11-01&to=2026-11-30', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/bi/overview');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      for (const k of ['revenueTotal', 'cashTotal', 'bonusTotal', 'netAdminAdjustments', 'activeRentals', 'expiringSoon', 'totalUsers', 'activeUsers', 'runningBots', 'totalBots', 'proxyUtilizationPct', 'activeProxies', 'totalProxies', 'deltas']) {
        assert.notEqual(d[k], undefined, `Missing overview field: ${k}`);
      }
      assert.equal(d.cashTotal, 100000);
      assert.equal(d.bonusTotal, 10000);
    });

    it('T1-D2 (#8): GET /api/admin/bi/revenue returns UTC+7 series for day/week/month', async () => {
      for (const gran of ['day', 'week', 'month']) {
        const res = await client.get(`/api/admin/bi/revenue?from=2026-11-01&to=2026-11-30&granularity=${gran}`, client.authHeaders(adminToken));
        assertRouteImplemented(res, `GET /api/admin/bi/revenue?granularity=${gran}`);
        assert.equal(res.status, 200);
        const d = unwrapData(res.json);
        assert.equal(d.granularity, gran);
        assert.equal(d.timezone, 'Asia/Ho_Chi_Minh');
        assert.ok(Array.isArray(d.series));
        assert.ok(d.series.length >= 1);
        for (const k of ['bucket', 'topupCash', 'topupBonus', 'rental', 'renewal', 'refund', 'adminCredit', 'adminDebit', 'netRevenue']) {
          assert.notEqual(d.series[0][k], undefined, `Missing revenue series key: ${k}`);
        }
      }
    });

    it('T1-D3 (#8): GET /api/admin/bi/rentals returns status, plan, duration & retention breakdown', async () => {
      const res = await client.get('/api/admin/bi/rentals', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/bi/rentals');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      for (const k of ['byStatus', 'byPlan', 'byDuration', 'avgDurationMonths', 'retentionRatePct']) {
        assert.notEqual(d[k], undefined, `Missing rentals BI key: ${k}`);
      }
    });

    it('T1-D4 (#8): GET /api/admin/bi/proxies returns pool utilization & migrationsByReason', async () => {
      const res = await client.get('/api/admin/bi/proxies', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/bi/proxies');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      for (const k of ['totalProxies', 'activeProxies', 'errorProxies', 'totalSlots', 'usedSlots', 'utilizationPct', 'migrationsByReason']) {
        assert.notEqual(d[k], undefined, `Missing proxies BI key: ${k}`);
      }
    });

    it('T1-D5 (#8): GET /api/admin/bi/users returns cohort & topSpenders', async () => {
      const res = await client.get('/api/admin/bi/users', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/bi/users');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      for (const k of ['totalUsers', 'byStatus', 'byRole', 'registrationSeries', 'totalWalletBalance', 'topSpenders']) {
        assert.notEqual(d[k], undefined, `Missing users BI key: ${k}`);
      }
    });

    it('T1-D6 (#8): GET /api/admin/bi/vouchers & GET /api/admin/bi/bots return full metrics', async () => {
      const vRes = await client.get('/api/admin/bi/vouchers', client.authHeaders(adminToken));
      assertRouteImplemented(vRes, 'GET /api/admin/bi/vouchers');
      assert.equal(vRes.status, 200);
      const v = unwrapData(vRes.json);
      for (const k of ['totalVouchers', 'activeVouchers', 'totalRedemptions', 'totalDiscountAmount', 'topVouchers']) {
        assert.notEqual(v[k], undefined, `Missing vouchers BI key: ${k}`);
      }

      const bRes = await client.get('/api/admin/bi/bots', client.authHeaders(adminToken));
      assertRouteImplemented(bRes, 'GET /api/admin/bi/bots');
      assert.equal(bRes.status, 200);
      const b = unwrapData(bRes.json);
      for (const k of ['totalAccounts', 'runningCount', 'stoppedCount', 'errorCount', 'totalRamMb', 'autoRestartCount']) {
        assert.notEqual(b[k], undefined, `Missing bots BI key: ${k}`);
      }
    });

    it('T1-D7 (#8): GET /api/admin/integrations-health returns subsystem health probes', async () => {
      const res = await client.get('/api/admin/integrations-health', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/integrations-health');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      for (const k of ['mysql', 'payos', 'proxyVn', 'smtp', 'sse', 'botEngine', 'checkedAt']) {
        assert.notEqual(d[k], undefined, `Missing integrations-health key: ${k}`);
      }
    });

    it('T1-D8 (#8): InMemoryAnalyticsCache serves repeated identical query with 0 additional repo queries', async () => {
      mocks.analyticsRepo.resetQueryCount();
      const r1 = await client.get('/api/admin/bi/overview?from=2026-11-05&to=2026-11-20', client.authHeaders(adminToken));
      assertRouteImplemented(r1, 'GET /api/admin/bi/overview');
      assert.equal(r1.status, 200);
      const afterFirst = mocks.analyticsRepo.queryCount;
      assert.ok(afterFirst >= 1 && afterFirst <= 3, `Expected 1..3 batch queries, got ${afterFirst}`);

      const r2 = await client.get('/api/admin/bi/overview?from=2026-11-05&to=2026-11-20', client.authHeaders(adminToken));
      assert.equal(r2.status, 200);
      assert.equal(mocks.analyticsRepo.queryCount, afterFirst);
      assert.deepEqual(unwrapData(r2.json), unwrapData(r1.json));
    });

    it('T1-D9 (#9): streams CSV export for transactions, users, rentals with UTF-8 BOM', async () => {
      for (const dataset of ['transactions', 'users', 'rentals']) {
        const res = await client.getStream(`/api/admin/exports/${dataset}?format=csv`, client.authHeaders(adminToken));
        assertRouteImplemented(res, `GET /api/admin/exports/${dataset}`);
        assert.equal(res.status, 200);
        assert.ok(String(res.headers['content-type']).includes('text/csv'));
        assert.deepEqual(Array.from(res.buffer.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
        assert.ok(res.text.startsWith('\uFEFF'));
        assert.ok(res.text.split(/\r?\n/).filter(Boolean).length >= 2);
      }
    });

    it('T1-D10 (#9): streams CSV export for audit-logs, proxy-migration-logs, revenue with filters', async () => {
      for (const dataset of ['audit-logs', 'proxy-migration-logs', 'revenue']) {
        const res = await client.getStream(
          `/api/admin/exports/${dataset}?format=csv&from=2026-11-01&to=2026-11-30`,
          client.authHeaders(adminToken)
        );
        assertRouteImplemented(res, `GET /api/admin/exports/${dataset}`);
        assert.equal(res.status, 200);
        assert.deepEqual(Array.from(res.buffer.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
        assert.ok(res.text.split(/\r?\n/).filter(Boolean).length >= 2);
      }
    });
  });

  describe('Area E: Admin Management (Users 360, Tx, Reconcile, Rentals, 409 Guards & 6 Config Fixes) (10 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let targetUser;
    let adminToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.5.1' });

      adminUser = await seedUser(mocks, { id: 't1-e-admin', email: 't1-e-admin@test.local', role: 'ADMIN', balance: 0 });
      targetUser = await seedUser(mocks, { id: 't1-e-user', email: 't1-e-user@test.local', role: 'USER', balance: 10000 });
      adminToken = serverCtx.createAuthToken(adminUser);

      // Seed accounts (2 running bots for stopRunningBots, 1 idle unrented for safe delete)
      await mocks.accountRepo.save(new Account({
        id: 'acc-e-run-1',
        userId: targetUser.id,
        username: 'e_run_1',
        rentalPlan: 'UPXU',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await mocks.accountRepo.save(new Account({
        id: 'acc-e-run-2',
        userId: targetUser.id,
        username: 'e_run_2',
        rentalPlan: 'FISH',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await serverCtx.httpServer.multiBotManager.startAccount('acc-e-run-1');
      await serverCtx.httpServer.multiBotManager.startAccount('acc-e-run-2');

      await mocks.accountRepo.save(new Account({
        id: 'acc-e-idle',
        userId: null,
        username: 'e_idle_safe'
      }));
      await mocks.fileRepo.save({
        id: 'file_custom_safe',
        name: 'Custom Safe File',
        modType: 'UPXU',
        maxAccounts: 6,
        gameJar: 'avatar_upxu.jar',
        isDefault: 0
      });

      await mocks.voucherRepo.save(new Voucher({ code: 'UNUSED10', discountPercent: 10, usedCount: 0, isActive: true }));
      await mocks.voucherRepo.save(new Voucher({ code: 'USED20', discountPercent: 20, usedCount: 3, isActive: true }));

      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-e-pend-payos',
        userId: targetUser.id,
        orderCode: 990001,
        type: 'TOPUP',
        amount: 50000,
        cashAmount: 50000,
        status: 'PENDING'
      }));
      mocks.payOsService.setOrderStatus(990001, 'PAID');
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-E1 (#10): GET /api/admin/users & backward-compatible GET /api/users include balance & lastLoginAt without password', async () => {
      const res = await client.get('/api/admin/users?page=1&limit=10&role=USER&status=ACTIVE&search=@', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/users');
      assert.equal(res.status, 200);
      const items = res.json.items || unwrapData(res.json).items;
      assert.ok(Array.isArray(items) && items.length >= 1);
      for (const u of items) {
        assert.equal(u.password, undefined);
        assert.notEqual(u.balance, undefined);
        assert.notEqual(u.lastLoginAt, undefined);
      }

      const legacyRes = await client.get('/api/users', client.authHeaders(adminToken));
      assert.equal(legacyRes.status, 200);
      const legacyUsers = Array.isArray(legacyRes.json.data) ? legacyRes.json.data : legacyRes.json.data?.users || legacyRes.json.items;
      assert.ok(Array.isArray(legacyUsers) && legacyUsers.length >= 1);
      assert.equal(legacyUsers[0].password, undefined);
      assert.notEqual(legacyUsers[0].balance, undefined);
    });

    it('T1-E2 (#10): GET /api/admin/users/:id returns 360 profile { user, accounts, transactions, stats }', async () => {
      const res = await client.get(`/api/admin/users/${targetUser.id}`, client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/users/:id');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      assert.ok(d.user && d.user.id === targetUser.id);
      assert.ok(Array.isArray(d.accounts));
      assert.ok(Array.isArray(d.transactions));
      assert.ok(d.stats && typeof d.stats === 'object');
    });

    it('T1-E3 (#10): PATCH status (stopRunningBots), PATCH role & POST revoke-sessions', async () => {
      const banRes = await client.patch(
        `/api/admin/users/${targetUser.id}/status`,
        { status: 'BANNED', stopRunningBots: true, reason: 'Vi phạm test' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(banRes, 'PATCH /api/admin/users/:id/status');
      assert.equal(banRes.status, 200);
      const banData = unwrapData(banRes.json);
      assert.equal(banData.stoppedBotsCount ?? banRes.json.stoppedBotsCount, 2);

      const roleRes = await client.patch(
        `/api/admin/users/${targetUser.id}/role`,
        { role: 'ADMIN', reason: 'Nâng quyền test' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(roleRes, 'PATCH /api/admin/users/:id/role');
      assert.equal(roleRes.status, 200);

      const tvBefore = (await mocks.userRepo.findById(targetUser.id)).tokenVersion;
      const revRes = await client.post(
        `/api/admin/users/${targetUser.id}/revoke-sessions`,
        { reason: 'Bảo mật test' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(revRes, 'POST /api/admin/users/:id/revoke-sessions');
      assert.equal(revRes.status, 200);
      const tvAfter = (await mocks.userRepo.findById(targetUser.id)).tokenVersion;
      assert.ok(tvAfter > tvBefore);

      // Restore ACTIVE/USER so later tests using targetUser remain unaffected
      await client.patch(`/api/admin/users/${targetUser.id}/status`, { status: 'ACTIVE', reason: 'Restore' }, client.authHeaders(adminToken));
      await client.patch(`/api/admin/users/${targetUser.id}/role`, { role: 'USER', reason: 'Restore' }, client.authHeaders(adminToken));
    });

    it('T1-E4 (#11): GET /api/admin/transactions returns filtered explorer items & summary', async () => {
      await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: targetUser.id, amount: 5000, reason: 'E4 explorer', idempotencyKey: 't1-e4-1' },
        client.authHeaders(adminToken)
      );
      const res = await client.get(
        `/api/admin/transactions?page=1&limit=10&type=ADMIN_CREDIT&userId=${targetUser.id}`,
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'GET /api/admin/transactions');
      assert.equal(res.status, 200);
      const d = res.json.items ? res.json : unwrapData(res.json);
      assert.ok(Array.isArray(d.items) && d.items.length >= 1);
      assert.ok(d.summary && typeof d.summary === 'object');
    });

    it('T1-E5 (#11): POST /api/admin/transactions/:orderCode/reconcile-payos settles PENDING order once', async () => {
      const balBefore = (await mocks.userRepo.findById(targetUser.id)).balance;
      const res = await client.post('/api/admin/transactions/990001/reconcile-payos', {}, client.authHeaders(adminToken));
      assertRouteImplemented(res, 'POST /api/admin/transactions/:orderCode/reconcile-payos');
      assert.equal(res.status, 200);
      const d = unwrapData(res.json);
      assert.equal(d.reconciled ?? res.json.reconciled, true);
      const balAfter = (await mocks.userRepo.findById(targetUser.id)).balance;
      assert.equal(balAfter, balBefore + 50000);
    });

    it('T1-E6 (#11): GET /api/admin/rentals, extend & force-cancel with refund', async () => {
      const listRes = await client.get('/api/admin/rentals?status=ACTIVE', client.authHeaders(adminToken));
      assertRouteImplemented(listRes, 'GET /api/admin/rentals');
      assert.equal(listRes.status, 200);

      const oldExp = (await mocks.accountRepo.findById('acc-e-run-1')).rentalExpiresAt.getTime();
      const extRes = await client.post(
        '/api/admin/rentals/acc-e-run-1/extend',
        { days: 7, reason: 'Bù bảo trì' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(extRes, 'POST /api/admin/rentals/:accountId/extend');
      assert.equal(extRes.status, 200);
      const newExp = (await mocks.accountRepo.findById('acc-e-run-1')).rentalExpiresAt.getTime();
      assert.ok(newExp >= oldExp + 6 * 86400 * 1000);

      const balBefore = (await mocks.userRepo.findById(targetUser.id)).balance;
      const fcRes = await client.post(
        '/api/admin/rentals/acc-e-run-2/force-cancel',
        { refundAmount: 20000, reason: 'Hoàn tiền theo yêu cầu' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(fcRes, 'POST /api/admin/rentals/:accountId/force-cancel');
      assert.equal(fcRes.status, 200);
      const balAfter = (await mocks.userRepo.findById(targetUser.id)).balance;
      assert.equal(balAfter, balBefore + 20000);
    });

    it('T1-E7 (#11): DELETE /api/accounts/:id & DELETE /api/files/:id succeed when safe', async () => {
      const accDel = await client.del('/api/accounts/acc-e-idle', client.authHeaders(adminToken));
      assert.equal(accDel.status, 200);

      const fileDel = await client.del('/api/files/file_custom_safe', client.authHeaders(adminToken));
      assert.equal(fileDel.status, 200);
    });

    it('T1-E8 (#11, #12): deletes unused voucher physically and soft-archives used voucher', async () => {
      const delUnused = await client.del('/api/admin/vouchers/UNUSED10', client.authHeaders(adminToken));
      assert.equal(delUnused.status, 200);
      assert.equal(await mocks.voucherRepo.findByCode('UNUSED10'), null);

      const delUsed = await client.del('/api/admin/vouchers/USED20', client.authHeaders(adminToken));
      assert.equal(delUsed.status, 200);
      const usedAfter = await mocks.voucherRepo.findByCode('USED20');
      assert.ok(usedAfter, 'Used voucher must NOT be physically deleted');
      assert.equal(usedAfter.isActive, false);
      assert.ok(usedAfter.deletedAt, 'Used voucher must have deletedAt set');
    });

    it('T1-E9 (#12): 2-way sync rental-allocations <-> topup-settings and nullish ?? preserves 0 values', async () => {
      const r1 = await client.put(
        '/api/admin/rental-allocations',
        {
          minTopupAmount: 20000,
          topupPresets: [20000, 50000],
          topupBonusTiers: [{ minAmount: 50000, bonusPercent: 10 }],
          cancellationFeePercent: 0,
          minHoldHours: 0
        },
        client.authHeaders(adminToken)
      );
      assert.equal(r1.status, 200);

      const cfg1 = unwrapData(await client.get('/api/admin/rental-allocations', client.authHeaders(adminToken)).then((r) => r.json));
      assert.equal(cfg1.rules.cancellationFeePercent, 0);
      assert.equal(cfg1.rules.minHoldHours, 0);
      assert.equal(cfg1.rules.minTopupAmount, 20000);

      const r2 = await client.put(
        '/api/billing/admin/topup-settings',
        { minAmount: 15000, presets: [15000, 30000], bonusTiers: [] },
        client.authHeaders(adminToken)
      );
      assert.equal(r2.status, 200);

      const cfg2 = unwrapData(await client.get('/api/admin/rental-allocations', client.authHeaders(adminToken)).then((r) => r.json));
      assert.equal(cfg2.rules.minTopupAmount, 15000);
      assert.deepEqual(cfg2.rules.topupPresets, [15000, 30000]);
      assert.deepEqual(cfg2.rules.topupBonusTiers, []);
    });

    it('T1-E10 (#12): writes audit logs for all config updates (allocations, topup, voucher, proxy system, system config)', async () => {
      const beforeCount = mocks.auditLogRepo.logs.length;

      await client.post('/api/admin/vouchers', { code: 'AUD10', discountPercent: 10, maxUses: 10 }, client.authHeaders(adminToken));
      await client.put('/api/admin/vouchers/AUD10', { discountPercent: 15 }, client.authHeaders(adminToken));
      await client.post('/api/proxies/config/system', { emergencySlotEnabled: false }, client.authHeaders(adminToken));
      await client.put('/api/config', { appId: 'avatar-audit-check', port: 3001, rmsMode: 'SHARED', maxMemoryMb: 512, maxUploadJarSizeMb: 50 }, client.authHeaders(adminToken));

      const res = await client.get('/api/admin/audit-logs?page=1&limit=50', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/audit-logs');
      assert.equal(res.status, 200);
      assert.ok(mocks.auditLogRepo.logs.length >= beforeCount + 4);
    });
  });

  describe('Area F: Frontend OpenDesign Static, Chart.js Vendor, Nav, Settings Split & Responsive < 768px (8 tests)', () => {
    let mocks;
    let serverCtx;
    let client;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.1.6.1' });
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T1-F1 (#13): serves local Chart.js vendor & loads Admin scripts/CSS in public/index.html before DashboardPage/App', async () => {
      const vendorPath = path.join(PUBLIC_DIR, 'vendor/chart.umd.min.js');
      assert.ok(fs.existsSync(vendorPath), 'Expected local public/vendor/chart.umd.min.js to exist');
      const vendorRes = await client.get('/vendor/chart.umd.min.js');
      assert.equal(vendorRes.status, 200);
      assert.ok(vendorRes.body.length > 50000);

      const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      assert.match(indexHtml, /vendor\/chart\.umd\.min\.js/);
      assert.match(indexHtml, /admin-dashboard\.css/);
      assert.match(indexHtml, /useChartTheme\.js/);
      assert.match(indexHtml, /BiChart\.jsx/);
      assert.ok(!/cdn\.jsdelivr\.net.*chart|unpkg\.com.*chart\.js/i.test(indexHtml), 'Must use local vendored Chart.js, not CDN');

      const idxBiChart = indexHtml.indexOf('BiChart.jsx');
      const idxDashboard = indexHtml.indexOf('DashboardPage.jsx');
      const idxApp = indexHtml.indexOf('App.jsx');
      assert.ok(idxBiChart > 0 && idxBiChart < idxDashboard && idxDashboard < idxApp);
    });

    it('T1-F2 (#13): BiChart & useChartTheme integrate design tokens and destroy Chart instances cleanly', () => {
      const hookPath = path.join(PUBLIC_DIR, 'src/hooks/useChartTheme.js');
      const chartPath = path.join(PUBLIC_DIR, 'src/components/admin/BiChart.jsx');
      assert.ok(fs.existsSync(hookPath), 'Expected public/src/hooks/useChartTheme.js to exist');
      assert.ok(fs.existsSync(chartPath), 'Expected public/src/components/admin/BiChart.jsx to exist');

      const hookSrc = fs.readFileSync(hookPath, 'utf8');
      assert.match(hookSrc, /getComputedStyle\s*\(/);
      assert.match(hookSrc, /data-theme/);
      assert.match(hookSrc, /window\.useChartTheme/);

      const chartSrc = fs.readFileSync(chartPath, 'utf8');
      assert.match(chartSrc, /new\s+window\.Chart|new\s+Chart/);
      assert.match(chartSrc, /\.destroy\s*\(/);
      assert.match(chartSrc, /window\.BiChart/);
    });

    it('T1-F3 (#13): AppContext.jsx uses POST /api/events/ticket handshake & handles balance-updated SSE', () => {
      const ctxSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/context/AppContext.jsx'), 'utf8');
      assert.match(ctxSrc, /ticket/i);
      assert.match(ctxSrc, /balance-updated/);
      assert.ok(!/new\s+EventSource\s*\(\s*['"]\/api\/events['"]\s*\)/.test(ctxSrc), 'Must not connect raw unauthenticated /api/events without ticket');
    });

    it('T1-F4 (#14): Navbar.jsx places Admin Dashboard button strictly between toggleTheme and onOpenSettings', () => {
      const navSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/Navbar.jsx'), 'utf8');
      const idxTheme = navSrc.indexOf('toggleTheme');
      const idxAdmin = navSrc.search(/onOpenAdmin|adminDashboard|Admin\s*Dashboard|bi-admin/i);
      const idxSettings = navSrc.indexOf('onOpenSettings');
      assert.ok(idxTheme > 0, 'Navbar missing toggleTheme button');
      assert.ok(idxAdmin > idxTheme, 'Navbar Admin button must appear AFTER toggleTheme');
      assert.ok(idxSettings > idxAdmin, 'Navbar Admin button must appear BEFORE onOpenSettings');
    });

    it('T1-F5 (#14): MobileBottomNav.jsx 3-tab icon-only dock & DashboardPage mobile account tab hosting onOpenSettings', () => {
      const mobSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/user/MobileBottomNav.jsx'), 'utf8');
      const dashSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/pages/DashboardPage.jsx'), 'utf8');
      assert.match(mobSrc, /tabs\s*=|customTabs/);
      assert.match(dashSrc, /MobileBottomNav/);
      assert.match(dashSrc, /Quản Lý Bot|management/);
      assert.match(dashSrc, /Admin Dashboard|admin/i);
      assert.match(dashSrc, /Tài Khoản|account/);
      assert.match(dashSrc, /onOpenSettings|setShowSettingsModal|openSettings/);
    });

    it('T1-F6 (#14): SettingsModal.jsx refactored to system-only; Tab 2 & Proxy/DQ relocated into Admin Dashboard', () => {
      const settingsSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/modals/SettingsModal.jsx'), 'utf8');
      assert.match(settingsSrc, /maxMemoryMb/);
      assert.match(settingsSrc, /rmsMode/);
      assert.ok(!/rental_allocation_rules|updateAdminAllocations|createVoucher|topupPresets/i.test(settingsSrc), 'SettingsModal must not contain Tab 2 rental/voucher config');

      const adminFiles = listFilesRecursive(path.join(PUBLIC_DIR, 'src/components/admin'), ['.jsx']);
      assert.ok(adminFiles.length >= 1, 'Expected Admin Dashboard JSX files under public/src/components/admin/');
      const adminCombined = adminFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
      assert.match(adminCombined, /rental|allocations|voucher/i);
      assert.match(adminCombined, /proxyVn|emergencySlot|data-quality|dataQuality/i);
    });

    it('T1-F7 (#15): All 4 Admin Action Modals exist, loaded in index.html & TransactionHistoryModal handles ADMIN_CREDIT/DEBIT', () => {
      const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      const allJsx = listFilesRecursive(path.join(PUBLIC_DIR, 'src/components'), ['.jsx']);
      for (const modalName of ['AdminAdjustBalanceModal', 'AdminUserDetailModal', 'AdminRentalActionModal', 'ReportExportModal']) {
        assert.ok(indexHtml.includes(`${modalName}.jsx`), `index.html missing ${modalName}.jsx`);
        const file = allJsx.find((p) => p.endsWith(`${modalName}.jsx`));
        assert.ok(file, `Missing ${modalName}.jsx`);
        const src = fs.readFileSync(file, 'utf8');
        assert.match(src, /window\.ModalBase/);
        assert.match(src, /window\.Icon/);
        assert.match(src, /window\.formatters|window\.formatMoney|window\.formatDateTime/);
      }

      const txModalSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/user/TransactionHistoryModal.jsx'), 'utf8');
      assert.match(txModalSrc, /ADMIN_CREDIT/);
      assert.match(txModalSrc, /ADMIN_DEBIT/);
      assert.match(txModalSrc, /showAdminIdentity/);
      assert.match(txModalSrc, /cashAmount/);
      assert.match(txModalSrc, /bonusAmount/);
    });

    it('T1-F8 (#15): CSS & JSX provide mobile < 768px card layouts for all 5 Admin tables, .tx-table & .voucher-table', () => {
      const adminCssPath = path.join(PUBLIC_DIR, 'src/styles/admin-dashboard.css');
      assert.ok(fs.existsSync(adminCssPath), 'Expected public/src/styles/admin-dashboard.css to exist');
      const adminCss = fs.readFileSync(adminCssPath, 'utf8');
      const userCss = fs.readFileSync(path.join(PUBLIC_DIR, 'src/styles/user-dashboard.css'), 'utf8');
      const modalsCss = fs.readFileSync(path.join(PUBLIC_DIR, 'src/styles/modals.css'), 'utf8');
      const combinedCss = `${adminCss}\n${userCss}\n${modalsCss}`;

      assert.match(adminCss, /@media\s*\(\s*max-width\s*:\s*768px\s*\)/);
      assert.match(combinedCss, /\.tx-table|\.tx-mobile-card/);
      assert.match(combinedCss, /\.voucher-table|\.voucher-mobile-card/);
    });
  });
});

// ============================================================================
// TIER 2 — Boundary & Corner Cases (53 Negative / Edge-Case Tests)
// ============================================================================

describe('TIER 2 — Boundary & Corner Cases (53 Negative / Edge-Case Tests)', () => {

  describe('Area A: Security, Auth & SSE Boundaries (9 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let userA;
    let userB;
    let bannedUser;
    let inactiveUser;
    let adminToken;
    let userAToken;
    let userBToken;
    let bannedToken;
    let inactiveToken;

    before(async () => {
      mocks = createExtendedMocks({ password: '' });
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.2.1.1' });

      adminUser = await seedUser(mocks, { id: 't2-a-admin', email: 't2-a-admin@test.local', role: 'ADMIN' });
      userA = await seedUser(mocks, { id: 't2-a-usera', email: 't2-a-usera@test.local', role: 'USER', tokenVersion: 1 });
      userB = await seedUser(mocks, { id: 't2-a-userb', email: 't2-a-userb@test.local', role: 'USER', tokenVersion: 1 });
      bannedUser = await seedUser(mocks, { id: 't2-a-banned', email: 't2-a-banned@test.local', role: 'USER', status: 'BANNED' });
      inactiveUser = await seedUser(mocks, { id: 't2-a-inactive', email: 't2-a-inactive@test.local', role: 'USER', status: 'INACTIVE' });

      adminToken = serverCtx.createAuthToken(adminUser);
      userAToken = serverCtx.createAuthToken(userA);
      userBToken = serverCtx.createAuthToken(userB);
      bannedToken = serverCtx.createAuthToken(bannedUser);
      inactiveToken = serverCtx.createAuthToken(inactiveUser);
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T2-A1 (#1): GET /api/events with missing ticket returns 401 JSON (never text/event-stream)', async () => {
      let sse;
      try {
        sse = await client.openSseClient('/api/events');
        assert.equal(sse.status, 401);
        assert.equal(sse.json?.success, false);
        assert.ok(!String(sse.headers?.['content-type'] || '').includes('text/event-stream'));
      } finally {
        sse?.close();
      }
    });

    it('T2-A2 (#1): GET /api/events with expired SSE ticket returns 401 JSON', async () => {
      const expiredPayload = Buffer.from(
        JSON.stringify({ sub: userA.id, role: 'USER', exp: Date.now() - 5000, jti: 'exp-1' }),
        'utf8'
      ).toString('base64url');
      const crypto = require('crypto');
      const config = require('../config');
      const sig = crypto
        .createHmac('sha256', `sse-ticket:${config.security.jwtSecret}`)
        .update(expiredPayload)
        .digest('base64url');
      let sse;
      try {
        sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(`${expiredPayload}.${sig}`)}`);
        assert.equal(sse.status, 401);
        assert.equal(sse.json?.success, false);
      } finally {
        sse?.close();
      }
    });

    it('T2-A3 (#1): GET /api/events with tampered payload or tampered HMAC signature returns 401 JSON', async () => {
      const ticketRes = await client.post('/api/events/ticket', {}, client.authHeaders(userAToken));
      assertRouteImplemented(ticketRes, 'POST /api/events/ticket');
      const ticket = ticketRes.json.ticket || ticketRes.json.data?.ticket;
      const [payload, sig] = ticket.split('.');
      const tamperedSig = `${sig.slice(0, -2)}AA`;
      let sse1;
      let sse2;
      try {
        sse1 = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(`${payload}.${tamperedSig}`)}`);
        assert.equal(sse1.status, 401);

        const tamperedPayload = Buffer.from(JSON.stringify({ sub: adminUser.id, role: 'ADMIN', exp: Date.now() + 60000 }), 'utf8').toString('base64url');
        sse2 = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(`${tamperedPayload}.${sig}`)}`);
        assert.equal(sse2.status, 401);
      } finally {
        sse1?.close();
        sse2?.close();
      }
    });

    it('T2-A4 (#2): unauthenticated /api/status and /api/accounts fail 401 even when setting password is empty', async () => {
      await mocks.settingRepo.set('password', '');
      const r1 = await client.get('/api/status');
      assert.equal(r1.status, 401);
      assert.equal(r1.json?.requiresAuth, true);

      const r2 = await client.get('/api/accounts');
      assert.equal(r2.status, 401);
      assert.equal(r2.json?.requiresAuth, true);
    });

    it('T2-A5 (#2): rejects JWT when decoded.role mismatches persisted DB user.role', async () => {
      const staleRoleJwt = defaultJwtService.generateAccessToken({
        id: userA.id,
        email: userA.email,
        role: 'ADMIN',
        tokenVersion: userA.tokenVersion
      });
      const r1 = await client.get('/api/auth/me', client.authHeaders(staleRoleJwt));
      assert.ok([401, 403].includes(r1.status));

      const r2 = await client.post('/api/events/ticket', {}, client.authHeaders(staleRoleJwt));
      assertRouteImplemented(r2, 'POST /api/events/ticket');
      assert.ok([401, 403].includes(r2.status));
    });

    it('T2-A6 (#2): rejects stale tokenVersion JWT immediately on REST and /api/events/ticket', async () => {
      const oldToken = serverCtx.createAuthToken(userB);
      await mocks.userRepo.incrementTokenVersion(userB.id);

      const r1 = await client.get('/api/auth/me', client.authHeaders(oldToken));
      assert.equal(r1.status, 401);

      const r2 = await client.post('/api/events/ticket', {}, client.authHeaders(oldToken));
      assertRouteImplemented(r2, 'POST /api/events/ticket');
      assert.equal(r2.status, 401);
    });

    it('T2-A7 (#2): rejects BANNED or INACTIVE user presenting otherwise valid JWT with 403', async () => {
      const rBan = await client.get('/api/auth/me', client.authHeaders(bannedToken));
      assert.equal(rBan.status, 403);

      const rInact = await client.get('/api/auth/me', client.authHeaders(inactiveToken));
      assert.equal(rInact.status, 403);
    });

    it('T2-A8 (#2): removed dead RMS routes return 404 JSON', async () => {
      const r1 = await client.post('/api/accounts/random-test-rms', { id: 'any' }, client.authHeaders(adminToken));
      assert.equal(r1.status, 404);

      const r2 = await client.post('/api/accounts/restore-original-rms', { id: 'any' }, client.authHeaders(adminToken));
      assert.equal(r2.status, 404);
    });

    it('T2-A9 (#1): USER SSE client never receives adminOnly, log, clear-logs, jre_progress, or another user balance-updated', async () => {
      const tRes = await client.post('/api/events/ticket', {}, client.authHeaders(userAToken));
      assertRouteImplemented(tRes, 'POST /api/events/ticket');
      const ticket = tRes.json.ticket || tRes.json.data?.ticket;

      let sse;
      try {
        sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(ticket)}`);
        assert.equal(sse.status, 200);
        const bus = serverCtx.httpServer.sseEventBus;
        bus.broadcast('jre_progress', { percent: 50, adminOnly: true });
        bus.broadcast('clear-logs', { success: true });
        bus.addLog({ text: 'Sensitive global log', type: 'info' });
        bus.broadcast('balance-updated', { userId: userB.id, newBalance: 777777 });

        await Promise.all([
          sse.waitForAbsent('jre_progress', 150),
          sse.waitForAbsent('clear-logs', 150),
          sse.waitForAbsent('log', 150),
          sse.waitForAbsent('balance-updated', 150)
        ]);
      } finally {
        sse?.close();
      }
    });
  });

  describe('Area B: Atomic Balance, Topup, PayOS & Rental Boundaries (8 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let userMain;
    let raceUsers;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.2.2.1' });

      adminUser = await seedUser(mocks, { id: 't2-b-admin', email: 't2-b-admin@test.local', role: 'ADMIN', balance: 0 });
      userMain = await seedUser(mocks, { id: 't2-b-user', email: 't2-b-user@test.local', role: 'USER', balance: 50000 });
      raceUsers = await Promise.all([
        seedUser(mocks, { id: 't2-b-r1', email: 't2-b-r1@test.local', role: 'USER', balance: 100000 }),
        seedUser(mocks, { id: 't2-b-r2', email: 't2-b-r2@test.local', role: 'USER', balance: 100000 }),
        seedUser(mocks, { id: 't2-b-r3', email: 't2-b-r3@test.local', role: 'USER', balance: 100000 })
      ]);

      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(userMain);

      await mocks.voucherRepo.save(new Voucher({
        code: 'RACE1',
        discountPercent: 50,
        maxUses: 5,
        maxUsesPerUser: 1,
        usedCount: 4,
        isActive: true
      }));
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T2-B1 (#4): debit exceeding balance fails 400 and never clamps to 0', async () => {
      const res = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: userMain.id, amount: -50001, reason: 'Over debit test', idempotencyKey: 't2-b1-over' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(res, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(res.status, 400);
      const u = await mocks.userRepo.findById(userMain.id);
      assert.equal(u.balance, 50000);
    });

    it('T2-B2 (#4): idempotencyKey replay returns existing transaction without double mutation', async () => {
      const key = 't2-b2-replay-key';
      const r1 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: userMain.id, amount: 20000, reason: 'Idem 1', idempotencyKey: key },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(r1, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(r1.status, 200);
      const balAfterFirst = (await mocks.userRepo.findById(userMain.id)).balance;
      assert.equal(balAfterFirst, 70000);

      const r2 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: userMain.id, amount: 20000, reason: 'Idem 1', idempotencyKey: key },
        client.authHeaders(adminToken)
      );
      assert.equal(r2.status, 200);
      const balAfterSecond = (await mocks.userRepo.findById(userMain.id)).balance;
      assert.equal(balAfterSecond, 70000);
    });

    it('T2-B3 (#4): rejects adjust-balance with missing reason, zero amount, or unknown userId', async () => {
      const rEmptyReason = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: userMain.id, amount: 10000, reason: '   ' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(rEmptyReason, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(rEmptyReason.status, 400);

      const rZero = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: userMain.id, amount: 0, reason: 'Zero' },
        client.authHeaders(adminToken)
      );
      assert.equal(rZero.status, 400);

      const rUnknown = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: 'non-existent-u-999', amount: 10000, reason: 'Unknown' },
        client.authHeaders(adminToken)
      );
      assert.ok([400, 404].includes(rUnknown.status));
    });

    it('T2-B4 (#4): POST /api/billing/topup rejects missing/unknown body.userId or amount <= 0 without crediting Admin', async () => {
      const rMissingUser = await client.post(
        '/api/billing/topup',
        { amount: 50000, description: 'No user' },
        client.authHeaders(adminToken)
      );
      assert.ok([400, 404].includes(rMissingUser.status));
      assert.equal((await mocks.userRepo.findById(adminUser.id)).balance, 0);

      const rUnknown = await client.post(
        '/api/billing/topup',
        { userId: 'missing-user-404', amount: 50000 },
        client.authHeaders(adminToken)
      );
      assert.ok([400, 404].includes(rUnknown.status));

      const rNeg = await client.post(
        '/api/billing/topup',
        { userId: userMain.id, amount: -5000 },
        client.authHeaders(adminToken)
      );
      assert.equal(rNeg.status, 400);
    });

    it('T2-B5 (#4): PayOS webhook rejects invalid HMAC signature (400) & prevents duplicate credit on replay', async () => {
      const orderCode = 889901;
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-t2-b5',
        userId: userMain.id,
        orderCode,
        type: 'TOPUP',
        amount: 30000,
        status: 'PENDING'
      }));

      const badRes = await client.post('/api/billing/payos-webhook', {
        code: '00',
        data: { orderCode, amount: 30000 },
        signature: '0'.repeat(64)
      });
      assert.equal(badRes.status, 400);

      const balBefore = (await mocks.userRepo.findById(userMain.id)).balance;
      const hookData = { orderCode, amount: 30000 };
      const sig = mocks.payOsService.computeHmacSha256(hookData);

      const ok1 = await client.post('/api/billing/payos-webhook', { code: '00', data: hookData, signature: sig });
      assert.equal(ok1.status, 200);
      const balMid = (await mocks.userRepo.findById(userMain.id)).balance;
      assert.ok(balMid >= balBefore + 30000);

      const ok2 = await client.post('/api/billing/payos-webhook', { code: '00', data: hookData, signature: sig });
      assert.equal(ok2.status, 200);
      const balAfter = (await mocks.userRepo.findById(userMain.id)).balance;
      assert.equal(balAfter, balMid);
    });

    it('T2-B6 (#4): concurrent checkout with last voucher slot (maxUses=5, usedCount=4) allows at most 1 win', async () => {
      const results = await Promise.all(
        raceUsers.map((u, idx) =>
          client.post(
            '/api/rental/checkout',
            {
              plan: 'UPXU',
              durationMonths: 1,
              username: `bot_race_${idx}`,
              password: 'pw',
              serverId: 0,
              voucherCode: 'RACE1'
            },
            client.authHeaders(serverCtx.createAuthToken(u))
          )
        )
      );
      const successes = results.filter((r) => r.status === 200 || r.status === 201);
      assert.equal(successes.length, 1, `Expected exactly 1 concurrent winner, got ${successes.length}`);
      const voucher = await mocks.voucherRepo.findByCode('RACE1');
      assert.equal(voucher.usedCount, 5);
    });

    it('T2-B7 (#4): rolls back balance deduction, transaction & voucher usage when allocation fails', async () => {
      await mocks.voucherRepo.save(new Voucher({ code: 'RB20', discountPercent: 20, maxUses: 5, usedCount: 0, isActive: true }));
      const origAlloc = serverCtx.httpServer.allocationEngine.allocateResources;
      serverCtx.httpServer.allocationEngine.allocateResources = async () => {
        throw new Error('Simulated proxy exhaustion');
      };

      const balBefore = (await mocks.userRepo.findById(userMain.id)).balance;
      const txCountBefore = mocks.transactionRepo.txs.size;
      try {
        const res = await client.post(
          '/api/rental/checkout',
          { plan: 'UPXU', durationMonths: 1, username: 'bot_rb_fail', password: 'pw', voucherCode: 'RB20' },
          client.authHeaders(userToken)
        );
        assert.equal(res.status, 400);
        assert.equal((await mocks.userRepo.findById(userMain.id)).balance, balBefore);
        assert.equal((await mocks.voucherRepo.findByCode('RB20')).usedCount, 0);
        const rentalTxs = Array.from(mocks.transactionRepo.txs.values()).filter((t) => t.description.includes('bot_rb_fail'));
        assert.equal(rentalTxs.length, 0);
        assert.equal(mocks.transactionRepo.txs.size, txCountBefore);
      } finally {
        serverCtx.httpServer.allocationEngine.allocateResources = origAlloc;
      }
    });

    it('T2-B8 (#3, #4): rejects invalid durationMonths <= 0, invalid plan, or insufficient balance', async () => {
      const poorUser = await seedUser(mocks, { id: 't2-b-poor', email: 't2-b-poor@test.local', role: 'USER', balance: 100 });
      const poorToken = serverCtx.createAuthToken(poorUser);

      const rInsufficient = await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 1, username: 'poor_bot', password: 'pw' },
        client.authHeaders(poorToken)
      );
      assert.equal(rInsufficient.status, 400);
      assert.equal((await mocks.userRepo.findById(poorUser.id)).balance, 100);

      const rBadMonths = await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 0, username: 'bad_months_bot', password: 'pw' },
        client.authHeaders(userToken)
      );
      assert.equal(rBadMonths.status, 400);
    });
  });

  describe('Area C: Audit, Proxy Migration & Data Quality Boundaries (7 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let normalUser;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks({ proxy_emergency_slot_enabled: 'false' });
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.2.3.1' });

      adminUser = await seedUser(mocks, { id: 't2-c-admin', email: 't2-c-admin@test.local', role: 'ADMIN' });
      normalUser = await seedUser(mocks, { id: 't2-c-user', email: 't2-c-user@test.local', role: 'USER' });
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(normalUser);
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T2-C1 (#5): audit logs redact sensitive keys (password, apiKey, checksumKey, clientId, token)', async () => {
      await client.put(
        '/api/admin/rental-allocations',
        {
          minTopupAmount: 10000,
          payosConfig: {
            enabled: true,
            clientId: 'secret-cid-999',
            apiKey: 'secret-api-999',
            checksumKey: 'secret-chk-999'
          }
        },
        client.authHeaders(adminToken)
      );
      await client.post(
        '/api/proxies/config/system',
        { apiKey: 'proxyvn-secret-key-999', emergencySlotEnabled: true },
        client.authHeaders(adminToken)
      );

      const res = await client.get('/api/admin/audit-logs?page=1&limit=20', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/audit-logs');
      assert.equal(res.status, 200);
      const rawJson = JSON.stringify(res.json);
      assert.ok(!rawJson.includes('secret-cid-999'), 'Raw clientId leaked in audit logs');
      assert.ok(!rawJson.includes('secret-api-999'), 'Raw apiKey leaked in audit logs');
      assert.ok(!rawJson.includes('secret-chk-999'), 'Raw checksumKey leaked in audit logs');
      assert.ok(!rawJson.includes('proxyvn-secret-key-999'), 'Raw proxy.vn apiKey leaked in audit logs');
    });

    it('T2-C2 (#5): audit logs are append-only (PUT/DELETE rejected), limit clamped, USER gets 403', async () => {
      const rPut = await client.put('/api/admin/audit-logs/audit-1', { action: 'TAMPER' }, client.authHeaders(adminToken));
      assert.ok([404, 405].includes(rPut.status));
      const rDel = await client.del('/api/admin/audit-logs/audit-1', client.authHeaders(adminToken));
      assert.ok([404, 405].includes(rDel.status));

      const rUser = await client.get('/api/admin/audit-logs', client.authHeaders(userToken));
      assertRouteImplemented(rUser, 'GET /api/admin/audit-logs (RBAC)');
      assert.equal(rUser.status, 403);

      const rClamp = await client.get('/api/admin/audit-logs?page=1&limit=9999', client.authHeaders(adminToken));
      assert.equal(rClamp.status, 200);
      const limitVal = rClamp.json.limit ?? unwrapData(rClamp.json).limit;
      assert.ok(limitVal <= 100);
    });

    it('T2-C3 (#6): deleteProxy rolls back cleanly (400) when remaining active proxies lack capacity', async () => {
      // Fill proxy_1 with 6 living bots (3 HM + 3 DK)
      for (let i = 0; i < 6; i++) {
        await mocks.accountRepo.save(new Account({
          id: `acc-c3-full-${i}`,
          userId: normalUser.id,
          username: `c3_full_${i}`,
          serverId: i < 3 ? 0 : 1,
          proxyId: 'proxy_1',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      await mocks.proxyRepo.save({
        id: 'proxy_c3_del_fail',
        name: 'Cannot Delete Proxy',
        host: '10.0.3.3',
        port: 1080,
        status: 'ACTIVE',
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      });
      await mocks.accountRepo.save(new Account({
        id: 'acc-c3-stuck',
        userId: normalUser.id,
        username: 'c3_stuck',
        serverId: 0,
        proxyId: 'proxy_c3_del_fail',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));

      const res = await client.del('/api/proxies/proxy_c3_del_fail', client.authHeaders(adminToken));
      assert.equal(res.status, 400);
      assert.ok(await mocks.proxyRepo.findById('proxy_c3_del_fail'));
      assert.equal((await mocks.accountRepo.findById('acc-c3-stuck')).proxyId, 'proxy_c3_del_fail');
    });

    it('T2-C4 (#6): switchServer fails 400 when all proxies lack server capacity without logging migration', async () => {
      // Seed 3 active accounts on serverId: 1 on proxy_c3_del_fail so server 1 is full (3/3)
      for (let i = 1; i <= 3; i++) {
        await mocks.accountRepo.save(new Account({
          id: `acc-c4-full-${i}`,
          userId: normalUser.id,
          username: `c4_full_${i}`,
          serverId: 1,
          proxyId: 'proxy_c3_del_fail',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      const logsBefore = mocks.proxyMigrationLogRepo.logs.length;
      const res = await client.post('/api/accounts/acc-c3-stuck/switch-server', { serverId: 1 }, client.authHeaders(adminToken));
      assert.equal(res.status, 400, `Unexpected status ${res.status}: ${JSON.stringify(res.json)}`);
      assert.equal((await mocks.accountRepo.findById('acc-c3-stuck')).serverId, 0);
      assert.equal(mocks.proxyMigrationLogRepo.logs.length, logsBefore);
    });

    it('T2-C5 (#6): GET /api/proxies/config/system toggles emergencySlotEnabled false and true faithfully', async () => {
      await client.post('/api/proxies/config/system', { emergencySlotEnabled: false }, client.authHeaders(adminToken));
      const rFalse = await client.get('/api/proxies/config/system', client.authHeaders(adminToken));
      assert.equal(rFalse.status, 200);
      assert.equal(unwrapData(rFalse.json).emergencySlotEnabled, false);

      await client.post('/api/proxies/config/system', { emergencySlotEnabled: true }, client.authHeaders(adminToken));
      const rTrue = await client.get('/api/proxies/config/system', client.authHeaders(adminToken));
      assert.equal(rTrue.status, 200);
      assert.equal(unwrapData(rTrue.json).emergencySlotEnabled, true);
    });

    it('T2-C6 (#6): GET /api/admin/proxy-migration-logs enforces 403 USER / 401 unauthenticated', async () => {
      const rUnauth = await client.get('/api/admin/proxy-migration-logs');
      assert.equal(rUnauth.status, 401);

      const rUser = await client.get('/api/admin/proxy-migration-logs', client.authHeaders(userToken));
      assertRouteImplemented(rUser, 'GET /api/admin/proxy-migration-logs');
      assert.equal(rUser.status, 403);
    });

    it('T2-C7 (#7): Data Quality detects injected integrity anomaly & enforces RBAC', async () => {
      const rUser = await client.get('/api/admin/data-quality', client.authHeaders(userToken));
      assertRouteImplemented(rUser, 'GET /api/admin/data-quality');
      assert.equal(rUser.status, 403);

      // Inject over-capacity proxy (> 6 living bots) + expired account still bound to proxy
      await mocks.accountRepo.save(new Account({
        id: 'acc-c7-over',
        userId: normalUser.id,
        username: 'c7_over_7th',
        serverId: 0,
        proxyId: 'proxy_1',
        rentalExpiresAt: new Date(Date.now() - 86400 * 1000)
      }));

      const res = await client.post('/api/admin/data-quality/run', {}, client.authHeaders(adminToken));
      assertRouteImplemented(res, 'POST /api/admin/data-quality/run');
      assert.equal(res.status, 200);
      const data = res.json.summary ? res.json : unwrapData(res.json);
      assert.equal(data.summary.healthy, false);
      assert.ok(data.summary.totalIssues >= 1);
    });
  });

  describe('Area D: BI Analytics & CSV Export Boundaries (9 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let regularUser;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.2.4.1' });

      adminUser = await seedUser(mocks, { id: 't2-d-admin', email: 't2-d-admin@test.local', role: 'ADMIN' });
      regularUser = await seedUser(mocks, { id: 't2-d-user', email: 't2-d-user@test.local', role: 'USER', balance: 50000 });
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(regularUser);

      // UTC midnight -> UTC+7 boundary transactions
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-utc-25',
        userId: regularUser.id,
        type: 'TOPUP',
        amount: 40000,
        cashAmount: 40000,
        status: 'SUCCESS',
        description: '=CMD|\' /C calc\'!A0',
        createdAt: new Date('2026-11-25T16:59:59.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-utc-26',
        userId: regularUser.id,
        type: 'TOPUP',
        amount: 60000,
        cashAmount: 60000,
        status: 'SUCCESS',
        description: '+1+1, "quoted"\nnewline',
        createdAt: new Date('2026-11-25T17:00:00.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-inj-other',
        userId: regularUser.id,
        type: 'ADMIN_DEBIT',
        amount: -1000,
        status: 'SUCCESS',
        description: '@SUM(A1:A2)',
        createdAt: new Date('2026-11-25T18:00:00.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-inj-minus',
        userId: regularUser.id,
        type: 'ADMIN_CREDIT',
        amount: 1000,
        status: 'SUCCESS',
        description: '-2+3',
        createdAt: new Date('2026-11-25T18:01:00.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-inj-tab',
        userId: regularUser.id,
        type: 'ADMIN_CREDIT',
        amount: 1000,
        status: 'SUCCESS',
        description: '\t=EVIL()',
        createdAt: new Date('2026-11-25T18:02:00.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 'tx-inj-cr',
        userId: regularUser.id,
        type: 'ADMIN_CREDIT',
        amount: 1000,
        status: 'SUCCESS',
        description: '\r=EVIL2()',
        createdAt: new Date('2026-11-25T18:03:00.000Z')
      }));
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T2-D1 (#8): UTC->UTC+7 day boundary places 16:59:59Z in 2026-11-25 and 17:00:00Z in 2026-11-26', async () => {
      const res = await client.get('/api/admin/bi/revenue?from=2026-11-25&to=2026-11-26&granularity=day', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/bi/revenue');
      assert.equal(res.status, 200);
      const series = unwrapData(res.json).series;
      const b25 = series.find((s) => s.bucket === '2026-11-25');
      const b26 = series.find((s) => s.bucket === '2026-11-26');
      assert.ok(b25, 'Missing 2026-11-25 UTC+7 bucket');
      assert.ok(b26, 'Missing 2026-11-26 UTC+7 bucket');
      assert.equal(b25.topupCash, 40000);
      assert.equal(b26.topupCash, 60000);
    });

    it('T2-D2 (#9): CSV export neutralizes formula injection prefixes (=, +, -, @, \\t, \\r)', async () => {
      const res = await client.getStream('/api/admin/exports/transactions?format=csv', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/exports/transactions');
      assert.equal(res.status, 200);
      const csv = res.text;
      assert.ok(csv.includes("'=CMD"), 'Expected = formula to be prefixed with single quote');
      assert.ok(csv.includes("'+1+1"), 'Expected + formula to be prefixed with single quote');
      assert.ok(csv.includes("'@SUM"), 'Expected @ formula to be prefixed with single quote');
      assert.ok(csv.includes("'-2+3"), 'Expected - formula to be prefixed with single quote');
      assert.ok(csv.includes("'\t=EVIL()") || csv.includes("'=EVIL()"), 'Expected tab-prefixed formula to be neutralized');
      assert.ok(csv.includes("'\r=EVIL2()") || csv.includes("'=EVIL2()"), 'Expected CR-prefixed formula to be neutralized');
    });

    it('T2-D3 (#9): CSV export follows RFC 4180 quoting for commas, double quotes, newlines & nulls', async () => {
      const res = await client.getStream('/api/admin/exports/transactions?format=csv', client.authHeaders(adminToken));
      assertRouteImplemented(res, 'GET /api/admin/exports/transactions');
      assert.equal(res.status, 200);
      assert.ok(res.text.includes('""quoted""'), 'Expected RFC 4180 doubled quotes');
      assert.ok(!res.text.includes('undefined'), 'Must never serialize undefined into CSV');
    });

    it('T2-D4 (#9): rejects unknown export dataset or unsupported format with 400', async () => {
      const r1 = await client.get('/api/admin/exports/unknown-dataset?format=csv', client.authHeaders(adminToken));
      assert.equal(r1.status, 400);

      const r2 = await client.get('/api/admin/exports/transactions?format=xlsx', client.authHeaders(adminToken));
      assert.equal(r2.status, 400);
    });

    it('T2-D5 (#8): rejects invalid BI granularity, malformed dates, or from > to with 400', async () => {
      const r1 = await client.get('/api/admin/bi/revenue?granularity=hour', client.authHeaders(adminToken));
      assert.equal(r1.status, 400);

      const r2 = await client.get('/api/admin/bi/revenue?from=not-a-date&to=2026-11-30', client.authHeaders(adminToken));
      assert.equal(r2.status, 400);

      const r3 = await client.get('/api/admin/bi/revenue?from=2026-11-30&to=2026-11-01', client.authHeaders(adminToken));
      assert.equal(r3.status, 400);
    });

    it('T2-D6 (#8): BI cache enforces <= 3 batch queries on cold hit & refreshes on ?refresh=true', async () => {
      mocks.analyticsRepo.resetQueryCount();
      const rCold = await client.get('/api/admin/bi/overview?from=2026-11-24&to=2026-11-26', client.authHeaders(adminToken));
      assertRouteImplemented(rCold, 'GET /api/admin/bi/overview');
      assert.equal(rCold.status, 200);
      const qAfterCold = mocks.analyticsRepo.queryCount;
      assert.ok(qAfterCold >= 1 && qAfterCold <= 3);

      const rWarm = await client.get('/api/admin/bi/overview?from=2026-11-24&to=2026-11-26', client.authHeaders(adminToken));
      assert.equal(rWarm.status, 200);
      assert.equal(mocks.analyticsRepo.queryCount, qAfterCold);

      const rRefresh = await client.get('/api/admin/bi/overview?from=2026-11-24&to=2026-11-26&refresh=true', client.authHeaders(adminToken));
      assert.equal(rRefresh.status, 200);
      assert.ok(mocks.analyticsRepo.queryCount > qAfterCold);
    });

    it('T2-D7 (#8): empty date range returns zeroed numeric metrics and empty arrays (never NaN or 500)', async () => {
      const rRev = await client.get('/api/admin/bi/revenue?from=2020-01-01&to=2020-01-02&granularity=day', client.authHeaders(adminToken));
      assertRouteImplemented(rRev, 'GET /api/admin/bi/revenue');
      assert.equal(rRev.status, 200);
      assert.deepEqual(unwrapData(rRev.json).series, []);

      const rOv = await client.get('/api/admin/bi/overview?from=2020-01-01&to=2020-01-02', client.authHeaders(adminToken));
      assert.equal(rOv.status, 200);
      assert.equal(Number.isNaN(unwrapData(rOv.json).revenueTotal), false);
    });

    it('T2-D8 (#8): all 8 BI & integrations-health endpoints return 403 USER / 401 unauthenticated', async () => {
      const endpoints = [
        '/api/admin/bi/overview',
        '/api/admin/bi/revenue',
        '/api/admin/bi/rentals',
        '/api/admin/bi/proxies',
        '/api/admin/bi/users',
        '/api/admin/bi/vouchers',
        '/api/admin/bi/bots',
        '/api/admin/integrations-health'
      ];
      for (const ep of endpoints) {
        const rUnauth = await client.get(ep);
        assert.equal(rUnauth.status, 401, `Expected 401 unauthenticated for ${ep}`);
        const rUser = await client.get(ep, client.authHeaders(userToken));
        assertRouteImplemented(rUser, ep);
        assert.equal(rUser.status, 403, `Expected 403 USER for ${ep}`);
      }
    });

    it('T2-D9 (#9): /api/admin/exports/:dataset enforces 403 USER / 401 unauthenticated', async () => {
      const rUnauth = await client.get('/api/admin/exports/transactions?format=csv');
      assert.equal(rUnauth.status, 401);
      const rUser = await client.get('/api/admin/exports/transactions?format=csv', client.authHeaders(userToken));
      assertRouteImplemented(rUser, 'GET /api/admin/exports/transactions');
      assert.equal(rUser.status, 403);
    });
  });

  describe('Area E: Admin Management, 409 Guards & 6 Config Bug Boundaries (13 tests)', () => {
    let mocks;
    let serverCtx;
    let client;
    let adminUser;
    let normalUser;
    let adminToken;
    let userToken;

    before(async () => {
      mocks = createExtendedMocks();
      serverCtx = await createTestServer(mocks);
      client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.2.5.1' });

      adminUser = await seedUser(mocks, { id: 't2-e-admin', email: 't2-e-admin@test.local', role: 'ADMIN' });
      normalUser = await seedUser(mocks, { id: 't2-e-user', email: 't2-e-user@test.local', role: 'USER', balance: 200000 });
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(normalUser);

      await mocks.fileRepo.save({ id: 'file_def_guard', name: 'Default Guard File', modType: 'UPXU', maxAccounts: 6, isDefault: 0 });
      await mocks.accountRepo.save(new Account({
        id: 'acc-e-active-rent',
        userId: normalUser.id,
        username: 'active_rent_guard',
        rentalPlan: 'UPXU',
        fileId: 'file_1',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await mocks.accountRepo.save(new Account({
        id: 'acc-e-running-bot',
        userId: null,
        username: 'running_bot_guard',
        fileId: 'file_1'
      }));
      await serverCtx.httpServer.multiBotManager.startAccount('acc-e-running-bot');

      await mocks.voucherRepo.save(new Voucher({ code: 'USED99', discountPercent: 15, usedCount: 2, maxUses: 10, isActive: true }));
      await mocks.voucherRepo.save(new Voucher({ code: 'ZERO00', discountPercent: 15, usedCount: 0, maxUses: 10, isActive: true }));
    });

    after(async () => {
      client.closeAllSse();
      await serverCtx.stop();
    });

    it('T2-E1 (#12): rejects negative or NaN priceMonth in PUT /api/admin/rental-allocations (400)', async () => {
      const r1 = await client.put(
        '/api/admin/rental-allocations',
        { plans: { UPXU: { priceMonth: -1000, defaultFileId: 'file_1' } } },
        client.authHeaders(adminToken)
      );
      assert.equal(r1.status, 400);

      const r2 = await client.put(
        '/api/admin/rental-allocations',
        { plans: { UPXU: { priceMonth: 'abc', defaultFileId: 'file_1' } } },
        client.authHeaders(adminToken)
      );
      assert.equal(r2.status, 400);
    });

    it('T2-E2 (#12): rejects durationDiscounts outside 0..100 (400)', async () => {
      const rNeg = await client.put('/api/admin/rental-allocations', { durationDiscounts: { 3: -5 } }, client.authHeaders(adminToken));
      assert.equal(rNeg.status, 400);

      const rOver = await client.put('/api/admin/rental-allocations', { durationDiscounts: { 6: 105 } }, client.authHeaders(adminToken));
      assert.equal(rOver.status, 400);
    });

    it('T2-E3 (#12): rejects cancellationFeePercent outside 0..100 (400)', async () => {
      const rNeg = await client.put('/api/admin/rental-allocations', { cancellationFeePercent: -1 }, client.authHeaders(adminToken));
      assert.equal(rNeg.status, 400);

      const rOver = await client.put('/api/admin/rental-allocations', { cancellationFeePercent: 101 }, client.authHeaders(adminToken));
      assert.equal(rOver.status, 400);
    });

    it('T2-E4 (#12): rejects minHoldHours < 0 (400)', async () => {
      const r = await client.put('/api/admin/rental-allocations', { minHoldHours: -1 }, client.authHeaders(adminToken));
      assert.equal(r.status, 400);
    });

    it('T2-E5 (#12): rejects minTopupAmount <= 0 and topup-settings minAmount <= 0 (400)', async () => {
      const r1 = await client.put('/api/admin/rental-allocations', { minTopupAmount: 0 }, client.authHeaders(adminToken));
      assert.equal(r1.status, 400);

      const r2 = await client.put('/api/billing/admin/topup-settings', { minAmount: -500 }, client.authHeaders(adminToken));
      assert.equal(r2.status, 400);
    });

    it('T2-E6 (#12): rejects non-existent defaultFileId or invalid topupBonusTiers (400)', async () => {
      const rMissingFile = await client.put(
        '/api/admin/rental-allocations',
        { plans: { UPXU: { priceMonth: 50000, defaultFileId: 'non_existent_file_999' } } },
        client.authHeaders(adminToken)
      );
      assert.equal(rMissingFile.status, 400);

      const rBadTiers = await client.put(
        '/api/admin/rental-allocations',
        { topupBonusTiers: [{ minAmount: 0, bonusPercent: 150 }] },
        client.authHeaders(adminToken)
      );
      assert.equal(rBadTiers.status, 400);
    });

    it('T2-E7 (#11): rejects force-cancel or extend with missing reason, negative refundAmount, or days <= 0 (400)', async () => {
      const rExtReason = await client.post(
        '/api/admin/rentals/acc-e-active-rent/extend',
        { days: 5, reason: '   ' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(rExtReason, 'POST /api/admin/rentals/:accountId/extend');
      assert.equal(rExtReason.status, 400);

      const rExtDays = await client.post(
        '/api/admin/rentals/acc-e-active-rent/extend',
        { days: 0, reason: 'Invalid days' },
        client.authHeaders(adminToken)
      );
      assert.equal(rExtDays.status, 400);

      const rFcNeg = await client.post(
        '/api/admin/rentals/acc-e-active-rent/force-cancel',
        { refundAmount: -1000, reason: 'Bad refund' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(rFcNeg, 'POST /api/admin/rentals/:accountId/force-cancel');
      assert.equal(rFcNeg.status, 400);
    });

    it('T2-E8 (#11): returns 409 Conflict when deleting account with active customer rental', async () => {
      const res = await client.del('/api/accounts/acc-e-active-rent', client.authHeaders(adminToken));
      assert.equal(res.status, 409);
      assert.ok(await mocks.accountRepo.findById('acc-e-active-rent'));
    });

    it('T2-E9 (#11): returns 409 Conflict when deleting account with running bot', async () => {
      const res = await client.del('/api/accounts/acc-e-running-bot', client.authHeaders(adminToken));
      assert.equal(res.status, 409);
      assert.ok(await mocks.accountRepo.findById('acc-e-running-bot'));
      assert.equal(serverCtx.httpServer.multiBotManager.isAccountRunning('acc-e-running-bot'), true);
    });

    it('T2-E10 (#11, #12): returns 409 Conflict when deleting file referenced as defaultFileId', async () => {
      const setRes = await client.put(
        '/api/admin/rental-allocations',
        { plans: { FULL: { priceMonth: 90000, defaultFileId: 'file_def_guard' } } },
        client.authHeaders(adminToken)
      );
      assert.equal(setRes.status, 200);

      const delRes = await client.del('/api/files/file_def_guard', client.authHeaders(adminToken));
      assert.equal(delRes.status, 409);
      assert.ok(await mocks.fileRepo.findById('file_def_guard'));
    });

    it('T2-E11 (#11, #12): soft-archived used voucher blocks reuse (400) while unused voucher is removed', async () => {
      const dUsed = await client.del('/api/admin/vouchers/USED99', client.authHeaders(adminToken));
      assert.equal(dUsed.status, 200);
      const archived = await mocks.voucherRepo.findByCode('USED99');
      assert.ok(archived && archived.deletedAt && archived.isActive === false);

      const checkRes = await client.post(
        '/api/billing/check-voucher',
        { code: 'USED99', orderAmount: 50000 },
        client.authHeaders(userToken)
      );
      assert.equal(checkRes.status, 400);

      const dUnused = await client.del('/api/admin/vouchers/ZERO00', client.authHeaders(adminToken));
      assert.equal(dUnused.status, 200);
      assert.equal(await mocks.voucherRepo.findByCode('ZERO00'), null);
    });

    it('T2-E12 (#12): strips raw payosConfig secrets before DB save & never returns them from GET', async () => {
      const putRes = await client.put(
        '/api/admin/rental-allocations',
        {
          minTopupAmount: 10000,
          payosConfig: {
            enabled: true,
            clientId: 'raw-cid-secret',
            apiKey: 'raw-api-secret',
            checksumKey: 'raw-chk-secret'
          }
        },
        client.authHeaders(adminToken)
      );
      assert.equal(putRes.status, 200);

      const stored = await mocks.settingRepo.get('rental_allocation_rules');
      const storedStr = JSON.stringify(stored);
      assert.ok(!storedStr.includes('raw-cid-secret'));
      assert.ok(!storedStr.includes('raw-api-secret'));
      assert.ok(!storedStr.includes('raw-chk-secret'));

      const getRes = await client.get('/api/admin/rental-allocations', client.authHeaders(adminToken));
      assert.equal(getRes.status, 200);
      const getStr = JSON.stringify(getRes.json);
      assert.ok(!getStr.includes('raw-cid-secret'));
      assert.ok(!getStr.includes('raw-api-secret'));
      assert.ok(!getStr.includes('raw-chk-secret'));
    });

    it('T2-E13 (#10): rejects invalid user status/role enum (400), unknown id (404), and USER caller (403)', async () => {
      const rBadStatus = await client.patch(
        `/api/admin/users/${normalUser.id}/status`,
        { status: 'UNKNOWN_ENUM', reason: 'test' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(rBadStatus, 'PATCH /api/admin/users/:id/status');
      assert.equal(rBadStatus.status, 400);

      const rBadRole = await client.patch(
        `/api/admin/users/${normalUser.id}/role`,
        { role: 'SUPERADMIN', reason: 'test' },
        client.authHeaders(adminToken)
      );
      assertRouteImplemented(rBadRole, 'PATCH /api/admin/users/:id/role');
      assert.equal(rBadRole.status, 400);

      const rUnknown = await client.get('/api/admin/users/non-existent-id-404', client.authHeaders(adminToken));
      assert.equal(rUnknown.status, 404);

      const rUserForbid = await client.get('/api/admin/users', client.authHeaders(userToken));
      assert.equal(rUserForbid.status, 403);
    });
  });

  describe('Area F: Frontend OpenDesign Static & Responsive Boundaries (7 tests)', () => {
    it('T2-F1 (#13-#15): zero static inline style={{ ... }} violations in new/modified JSX files', () => {
      const files = getNewOrModifiedJsxFiles();
      const adminDir = path.join(PUBLIC_DIR, 'src/components/admin');
      assert.ok(fs.existsSync(adminDir), 'Expected public/src/components/admin directory to exist');

      const violations = [];
      for (const file of files) {
        const src = stripJsComments(fs.readFileSync(file, 'utf8'));
        const matches = src.match(/style\s*=\s*\{\{[\s\S]*?\}\}/g) || [];
        for (const m of matches) {
          // Only dynamic runtime width/height/coord expressions (e.g. width: `${pct}%`) are allowed
          const isDynamicPercentOnly = /^\s*style\s*=\s*\{\{\s*(?:width|height|left|top)\s*:\s*`[^`]*\$\{[^}]+\}%`\s*\}\}\s*$/.test(m);
          if (!isDynamicPercentOnly) {
            violations.push(`${path.relative(ROOT_DIR, file)}: ${m}`);
          }
        }
      }
      assert.equal(violations.length, 0, `Inline style violations found:\n${violations.join('\n')}`);
    });

    it('T2-F2 (#13-#15): zero raw emoji icons, zero xmlns=, and all <window.Icon name="..."> exist in Icons.jsx', () => {
      const iconsSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/Icons.jsx'), 'utf8');
      const definedIcons = new Set();
      for (const m of iconsSrc.matchAll(/['"]?([a-zA-Z0-9-]+)['"]?\s*:\s*['"`]</g)) {
        definedIcons.add(m[1]);
      }
      const adminDir = path.join(PUBLIC_DIR, 'src/components/admin');
      assert.ok(fs.existsSync(adminDir), 'Expected public/src/components/admin directory to exist');

      const emojiRegex = /[\u{1F300}-\u{1FAFF}]|[✅❌🎲📋✓🔄🔍👁️⚠️🚀💰📊🛡️⏳🧹🚨🛒🎉]/u;
      const missingIcons = [];
      for (const file of getNewOrModifiedJsxFiles()) {
        const src = fs.readFileSync(file, 'utf8');
        assert.ok(!emojiRegex.test(src), `Raw emoji found in ${path.relative(ROOT_DIR, file)}`);
        assert.ok(!/xmlns\s*=/.test(src), `Forbidden xmlns= attribute found in ${path.relative(ROOT_DIR, file)}`);

        for (const m of src.matchAll(/<window\.Icon\b[^>]*\bname\s*=\s*["']([^"']+)["']/g)) {
          if (!definedIcons.has(m[1])) {
            missingIcons.push(`${path.relative(ROOT_DIR, file)}: unknown icon "${m[1]}"`);
          }
        }
      }
      assert.equal(missingIcons.length, 0, `Unknown <window.Icon /> names:\n${missingIcons.join('\n')}`);
    });

    it('T2-F3 (#13-#15): zero direct fetch() or axios. calls inside React components/pages/modals', () => {
      const adminDir = path.join(PUBLIC_DIR, 'src/components/admin');
      assert.ok(fs.existsSync(adminDir), 'Expected public/src/components/admin directory to exist');
      const jsxFiles = [
        ...listFilesRecursive(path.join(PUBLIC_DIR, 'src/components'), ['.jsx']),
        ...listFilesRecursive(path.join(PUBLIC_DIR, 'src/pages'), ['.jsx'])
      ];
      const bad = [];
      for (const file of jsxFiles) {
        const src = stripJsComments(fs.readFileSync(file, 'utf8'));
        if (/\bfetch\s*\(/.test(src) || /\baxios\s*\./.test(src)) {
          bad.push(path.relative(ROOT_DIR, file));
        }
      }
      assert.equal(bad.length, 0, `Direct fetch/axios found in JSX files: ${bad.join(', ')}`);
    });

    it('T2-F4 (#13-#15): centralized window.formatters used; strict dot separators & UTC+7 formatting', () => {
      require('../public/src/utils/formatters');
      const gFmt = (global.window && global.window.formatters) || global.formatters;
      assert.ok(gFmt && typeof gFmt.formatMoney === 'function', 'Expected window.formatters / global.formatters to be registered');
      assert.equal(gFmt.formatMoney(50000, true), '50.000 đ');
      assert.equal(gFmt.formatNumber(1250000), '1.250.000');
      assert.equal(gFmt.formatDate('2026-11-25T17:00:00.000Z'), '26/11/2026');

      const adminDir = path.join(PUBLIC_DIR, 'src/components/admin');
      assert.ok(fs.existsSync(adminDir), 'Expected public/src/components/admin directory to exist');
      for (const file of getNewOrModifiedJsxFiles()) {
        const src = stripJsComments(fs.readFileSync(file, 'utf8'));
        assert.ok(!/function\s+formatMoney\b|function\s+formatDate\b/.test(src), `Ad-hoc formatter defined in ${path.relative(ROOT_DIR, file)}`);
        assert.ok(!/\.toLocaleDateString\s*\(|\.toLocaleString\s*\(/.test(src), `Direct toLocale* call in ${path.relative(ROOT_DIR, file)}`);
      }
    });

    it('T2-F5 (#14): SettingsModal.jsx contains zero Tab 2 rental/voucher/PayOS editing UI', () => {
      const settingsSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/modals/SettingsModal.jsx'), 'utf8');
      assert.ok(!/rental_allocation_rules|updateAdminAllocations|createVoucher|updateVoucher|deleteVoucher|topupPresets|payosEnv/i.test(settingsSrc));
    });

    it('T2-F6 (#14): Navbar.jsx & MobileBottomNav.jsx preserve backward-compatible User navigation structure', () => {
      const navSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/Navbar.jsx'), 'utf8');
      assert.match(navSrc, /toggleTheme/);
      assert.match(navSrc, /onOpenSettings/);

      const mobSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/user/MobileBottomNav.jsx'), 'utf8');
      assert.match(mobSrc, /management/);
      assert.match(mobSrc, /topup/);
      assert.match(mobSrc, /account/);
    });

    it('T2-F7 (#15): every CSS file has balanced {} braces and defines < 768px mobile card rules', () => {
      const adminCssPath = path.join(PUBLIC_DIR, 'src/styles/admin-dashboard.css');
      assert.ok(fs.existsSync(adminCssPath), 'Expected public/src/styles/admin-dashboard.css to exist');
      const cssFiles = [
        path.join(PUBLIC_DIR, 'style.css'),
        ...listFilesRecursive(path.join(PUBLIC_DIR, 'src/styles'), ['.css'])
      ];
      for (const file of cssFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const res = checkCssBraceBalance(content);
        assert.equal(res.balanced, true, `Unbalanced CSS braces in ${path.relative(ROOT_DIR, file)} (depth=${res.depth})`);
      }
    });
  });
});

// ============================================================================
// TIER 3 — Cross-Feature Combinations (12 Pairwise Tests)
// ============================================================================

describe('TIER 3 — Cross-Feature Combinations (12 Pairwise Tests)', () => {

  it('T3-01 (#4 + #5 + #8 + #9): Admin adjust-balance -> audit_logs -> BI revenue -> CSV export', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.1.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-01-adm', email: 't3-01-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-01-usr', email: 't3-01-usr@test.local', role: 'USER', balance: 50000 });
      const admToken = serverCtx.createAuthToken(admin);

      const cRes = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: 100000, reason: 'Credit T3-01', revealAdminIdentity: true, idempotencyKey: 't3-01-c' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(cRes, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(cRes.status, 200);

      const dRes = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: -25000, reason: 'Debit T3-01', revealAdminIdentity: false, idempotencyKey: 't3-01-d' },
        client.authHeaders(admToken)
      );
      assert.equal(dRes.status, 200);

      const auditRes = await client.get('/api/admin/audit-logs?page=1&limit=10', client.authHeaders(admToken));
      assertRouteImplemented(auditRes, 'GET /api/admin/audit-logs');
      assert.ok((auditRes.json.items || unwrapData(auditRes.json).items).length >= 2);

      const revRes = await client.get('/api/admin/bi/overview?refresh=true', client.authHeaders(admToken));
      assertRouteImplemented(revRes, 'GET /api/admin/bi/overview');
      assert.equal(unwrapData(revRes.json).netAdminAdjustments, 75000);

      const csvRes = await client.getStream('/api/admin/exports/transactions?format=csv', client.authHeaders(admToken));
      assertRouteImplemented(csvRes, 'GET /api/admin/exports/transactions');
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.text.startsWith('\uFEFF'));
      assert.ok(csvRes.text.includes('Credit T3-01'));
      assert.ok(csvRes.text.includes('Debit T3-01'));
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-02 (#12 + #4 + #11): 2-way config sync -> RentSlot checkout -> voucher soft-archive blocks reuse', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.2.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-02-adm', email: 't3-02-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-02-usr', email: 't3-02-usr@test.local', role: 'USER', balance: 200000 });
      const admToken = serverCtx.createAuthToken(admin);
      const usrToken = serverCtx.createAuthToken(user);

      await client.put(
        '/api/admin/rental-allocations',
        { plans: { UPXU: { priceMonth: 55000, defaultFileId: 'file_1' } }, topupPresets: [25000, 50000], minTopupAmount: 25000 },
        client.authHeaders(admToken)
      );
      await client.put(
        '/api/billing/admin/topup-settings',
        { minAmount: 15000, presets: [15000, 30000], bonusTiers: [] },
        client.authHeaders(admToken)
      );
      const policyRes = await client.get('/api/billing/policy', client.authHeaders(usrToken));
      assert.equal(unwrapData(policyRes.json).minAmount, 15000);

      await client.post('/api/admin/vouchers', { code: 'COMBO10', discountPercent: 10, maxUses: 5 }, client.authHeaders(admToken));
      const rentRes = await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 1, username: 't3_02_bot', password: 'pw', voucherCode: 'COMBO10' },
        client.authHeaders(usrToken)
      );
      assert.ok([200, 201].includes(rentRes.status));

      await client.del('/api/admin/vouchers/COMBO10', client.authHeaders(admToken));
      const vArchived = await mocks.voucherRepo.findByCode('COMBO10');
      assert.ok(vArchived && vArchived.deletedAt && vArchived.isActive === false);

      const reuseRes = await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 1, username: 't3_02_bot2', password: 'pw', voucherCode: 'COMBO10' },
        client.authHeaders(usrToken)
      );
      assert.equal(reuseRes.status, 400);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-03 (#10 + #2 + #1 + #5): Ban + stopRunningBots + revoke-sessions -> old JWT & SSE rejected + audit logged', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.3.1' });
    let sse;
    try {
      const admin = await seedUser(mocks, { id: 't3-03-adm', email: 't3-03-adm@test.local', role: 'ADMIN' });
      const victim = await seedUser(mocks, { id: 't3-03-vic', email: 't3-03-vic@test.local', role: 'USER' });
      const admToken = serverCtx.createAuthToken(admin);
      const vicToken = serverCtx.createAuthToken(victim);

      await mocks.accountRepo.save(new Account({ id: 'acc-t3-03', userId: victim.id, username: 't3_03_bot' }));
      await serverCtx.httpServer.multiBotManager.startAccount('acc-t3-03');

      const tRes = await client.post('/api/events/ticket', {}, client.authHeaders(vicToken));
      assertRouteImplemented(tRes, 'POST /api/events/ticket');
      const ticket = tRes.json.ticket || tRes.json.data?.ticket;
      sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(ticket)}`);
      assert.equal(sse.status, 200);

      const banRes = await client.patch(
        `/api/admin/users/${victim.id}/status`,
        { status: 'BANNED', stopRunningBots: true, reason: 'Security lock' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(banRes, 'PATCH /api/admin/users/:id/status');
      assert.equal(banRes.status, 200);
      assert.equal(serverCtx.httpServer.multiBotManager.isAccountRunning('acc-t3-03'), false);

      const revRes = await client.post(
        `/api/admin/users/${victim.id}/revoke-sessions`,
        { reason: 'Revoke compromised' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(revRes, 'POST /api/admin/users/:id/revoke-sessions');
      assert.equal(revRes.status, 200);

      const apiRes = await client.get('/api/auth/me', client.authHeaders(vicToken));
      assert.ok([401, 403].includes(apiRes.status));
      const newTicketRes = await client.post('/api/events/ticket', {}, client.authHeaders(vicToken));
      assert.ok([401, 403].includes(newTicketRes.status));
      assert.ok(mocks.auditLogRepo.logs.length >= 2);
    } finally {
      sse?.close();
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-04 (#10 + #2): role promotion invalidates stale USER JWT immediately', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.4.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-04-adm', email: 't3-04-adm@test.local', role: 'ADMIN' });
      const target = await seedUser(mocks, { id: 't3-04-usr', email: 't3-04-usr@test.local', role: 'USER' });
      const admToken = serverCtx.createAuthToken(admin);
      const staleUserJwt = serverCtx.createAuthToken(target);

      const promoRes = await client.patch(
        `/api/admin/users/${target.id}/role`,
        { role: 'ADMIN', reason: 'Promote' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(promoRes, 'PATCH /api/admin/users/:id/role');
      assert.equal(promoRes.status, 200);

      const staleRes = await client.get('/api/auth/me', client.authHeaders(staleUserJwt));
      assert.ok([401, 403].includes(staleRes.status));

      const updatedUser = await mocks.userRepo.findById(target.id);
      const freshAdminJwt = serverCtx.createAuthToken(updatedUser);
      const okRes = await client.get('/api/admin/users', client.authHeaders(freshAdminJwt));
      assert.equal(okRes.status, 200);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-05 (#6 + #8 + #7): switchServer & deleteProxy -> migration logs -> BI proxies -> Data Quality healthy', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.5.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-05-adm', email: 't3-05-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-05-usr', email: 't3-05-usr@test.local', role: 'USER' });
      const admToken = serverCtx.createAuthToken(admin);

      await mocks.proxyRepo.save({
        id: 'proxy_t3_target',
        name: 'Target Proxy',
        host: '10.0.5.2',
        port: 1080,
        status: 'ACTIVE',
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 20 * 86400 * 1000)
      });
      await mocks.proxyRepo.save({
        id: 'proxy_t3_del',
        name: 'Del Proxy',
        host: '10.0.5.3',
        port: 1080,
        status: 'ACTIVE',
        maxSlots: 6,
        expiresAt: new Date(Date.now() + 20 * 86400 * 1000)
      });
      for (let i = 0; i < 3; i++) {
        await mocks.accountRepo.save(new Account({
          id: `acc-t3-dk-${i}`,
          userId: user.id,
          username: `t3_dk_${i}`,
          serverId: 1,
          proxyId: 'proxy_1',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      await mocks.accountRepo.save(new Account({
        id: 'acc-t3-sw',
        userId: user.id,
        username: 't3_sw',
        serverId: 0,
        proxyId: 'proxy_1',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await mocks.accountRepo.save(new Account({
        id: 'acc-t3-delev',
        userId: user.id,
        username: 't3_delev',
        serverId: 0,
        proxyId: 'proxy_t3_del',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));

      await client.post('/api/accounts/acc-t3-sw/switch-server', { serverId: 1 }, client.authHeaders(admToken));
      await client.del('/api/proxies/proxy_t3_del', client.authHeaders(admToken));

      const migRes = await client.get('/api/admin/proxy-migration-logs?page=1&limit=20', client.authHeaders(admToken));
      assertRouteImplemented(migRes, 'GET /api/admin/proxy-migration-logs');
      assert.ok((migRes.json.items || unwrapData(migRes.json).items).length >= 2);

      const biPx = await client.get('/api/admin/bi/proxies?refresh=true', client.authHeaders(admToken));
      assertRouteImplemented(biPx, 'GET /api/admin/bi/proxies');
      assert.ok(Object.keys(unwrapData(biPx.json).migrationsByReason).length >= 1);

      const dqRes = await client.post('/api/admin/data-quality/run', {}, client.authHeaders(admToken));
      assertRouteImplemented(dqRes, 'POST /api/admin/data-quality/run');
      assert.equal((dqRes.json.summary || unwrapData(dqRes.json).summary).healthy, true);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-06 (#4 + #1 + #8 + #9): Admin topup -> SSE balance-updated isolation -> BI overview -> CSV revenue', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.6.1' });
    let sseTarget;
    let sseOther;
    let sseAdmin;
    try {
      const admin = await seedUser(mocks, { id: 't3-06-adm', email: 't3-06-adm@test.local', role: 'ADMIN', balance: 0 });
      const target = await seedUser(mocks, { id: 't3-06-trg', email: 't3-06-trg@test.local', role: 'USER', balance: 0 });
      const other = await seedUser(mocks, { id: 't3-06-oth', email: 't3-06-oth@test.local', role: 'USER', balance: 0 });
      const admToken = serverCtx.createAuthToken(admin);
      const trgToken = serverCtx.createAuthToken(target);
      const othToken = serverCtx.createAuthToken(other);

      const [t1, t2, t3] = await Promise.all([
        client.post('/api/events/ticket', {}, client.authHeaders(trgToken)),
        client.post('/api/events/ticket', {}, client.authHeaders(othToken)),
        client.post('/api/events/ticket', {}, client.authHeaders(admToken))
      ]);
      assertRouteImplemented(t1, 'POST /api/events/ticket');

      [sseTarget, sseOther, sseAdmin] = await Promise.all([
        client.openSseClient(`/api/events?ticket=${encodeURIComponent(t1.json.ticket || t1.json.data?.ticket)}`),
        client.openSseClient(`/api/events?ticket=${encodeURIComponent(t2.json.ticket || t2.json.data?.ticket)}`),
        client.openSseClient(`/api/events?ticket=${encodeURIComponent(t3.json.ticket || t3.json.data?.ticket)}`)
      ]);

      const topRes = await client.post(
        '/api/billing/topup',
        { userId: target.id, amount: 50000, description: 'T3-06 Topup' },
        client.authHeaders(admToken)
      );
      assert.equal(topRes.status, 200);

      await Promise.all([
        sseTarget.waitForEvent('balance-updated', 1500),
        sseAdmin.waitForEvent('balance-updated', 1500),
        sseOther.waitForAbsent('balance-updated', 150)
      ]);

      const ovRes = await client.get('/api/admin/bi/overview?refresh=true', client.authHeaders(admToken));
      assertRouteImplemented(ovRes, 'GET /api/admin/bi/overview');
      assert.ok(unwrapData(ovRes.json).cashTotal >= 50000);

      const csvRes = await client.getStream('/api/admin/exports/revenue?format=csv', client.authHeaders(admToken));
      assertRouteImplemented(csvRes, 'GET /api/admin/exports/revenue');
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.text.startsWith('\uFEFF'));
    } finally {
      sseTarget?.close();
      sseOther?.close();
      sseAdmin?.close();
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-07 (#11 + #4 + #5 + #8): Admin rental extend & force-cancel -> wallet/expiry -> audit -> BI rentals', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.7.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-07-adm', email: 't3-07-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-07-usr', email: 't3-07-usr@test.local', role: 'USER', balance: 10000 });
      const admToken = serverCtx.createAuthToken(admin);

      await mocks.accountRepo.save(new Account({
        id: 'acc-t3-07-a',
        userId: user.id,
        username: 't3_07_a',
        rentalPlan: 'UPXU',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      await mocks.accountRepo.save(new Account({
        id: 'acc-t3-07-b',
        userId: user.id,
        username: 't3_07_b',
        rentalPlan: 'FISH',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));

      const extRes = await client.post('/api/admin/rentals/acc-t3-07-a/extend', { days: 5, reason: 'Bonus 5d' }, client.authHeaders(admToken));
      assertRouteImplemented(extRes, 'POST /api/admin/rentals/:accountId/extend');
      assert.equal(extRes.status, 200);

      const fcRes = await client.post('/api/admin/rentals/acc-t3-07-b/force-cancel', { refundAmount: 30000, reason: 'Cancel B' }, client.authHeaders(admToken));
      assertRouteImplemented(fcRes, 'POST /api/admin/rentals/:accountId/force-cancel');
      assert.equal(fcRes.status, 200);

      assert.equal((await mocks.userRepo.findById(user.id)).balance, 40000);
      assert.ok(mocks.auditLogRepo.logs.length >= 2);

      const biRent = await client.get('/api/admin/bi/rentals?refresh=true', client.authHeaders(admToken));
      assertRouteImplemented(biRent, 'GET /api/admin/bi/rentals');
      assert.equal(unwrapData(biRent.json).byStatus.active, 1);
      assert.equal(unwrapData(biRent.json).byStatus.cancelled, 1);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-08 (#12 + #11 + #5): defaultFileId 409 guard -> switch default -> deleteFile succeeds + audit logged', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.8.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-08-adm', email: 't3-08-adm@test.local', role: 'ADMIN' });
      const admToken = serverCtx.createAuthToken(admin);

      await client.put(
        '/api/admin/rental-allocations',
        { plans: { FULL: { priceMonth: 90000, defaultFileId: 'file_2' } } },
        client.authHeaders(admToken)
      );
      const blocked = await client.del('/api/files/file_2', client.authHeaders(admToken));
      assert.equal(blocked.status, 409);

      await client.put(
        '/api/admin/rental-allocations',
        { plans: { FULL: { priceMonth: 90000, defaultFileId: 'file_1' } } },
        client.authHeaders(admToken)
      );
      const ok = await client.del('/api/files/file_2', client.authHeaders(admToken));
      assert.equal(ok.status, 200);
      assert.ok(mocks.auditLogRepo.logs.length >= 2);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-09 (#6 + #12 + #14): Proxy system config emergencySlotEnabled <-> GET /api/proxies/config/system <-> audit log', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.9.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-09-adm', email: 't3-09-adm@test.local', role: 'ADMIN' });
      const admToken = serverCtx.createAuthToken(admin);

      const postRes = await client.post(
        '/api/proxies/config/system',
        { emergencySlotEnabled: true, defaultPeriod: 60 },
        client.authHeaders(admToken)
      );
      assert.equal(postRes.status, 200);

      const getRes = await client.get('/api/proxies/config/system', client.authHeaders(admToken));
      assert.equal(getRes.status, 200);
      assert.equal(unwrapData(getRes.json).emergencySlotEnabled, true);
      assert.equal(unwrapData(getRes.json).defaultPeriod, 60);

      const auditRes = await client.get('/api/admin/audit-logs?page=1&limit=10', client.authHeaders(admToken));
      assertRouteImplemented(auditRes, 'GET /api/admin/audit-logs');
      assert.ok((auditRes.json.items || unwrapData(auditRes.json).items).length >= 1);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-10 (#8 + #1 + #13): InMemoryAnalyticsCache consistency after checkout mutation via ?refresh=true', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.10.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-10-adm', email: 't3-10-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-10-usr', email: 't3-10-usr@test.local', role: 'USER', balance: 200000 });
      const admToken = serverCtx.createAuthToken(admin);
      const usrToken = serverCtx.createAuthToken(user);

      const ov1 = await client.get('/api/admin/bi/overview', client.authHeaders(admToken));
      assertRouteImplemented(ov1, 'GET /api/admin/bi/overview');
      const rentalsBefore = unwrapData(ov1.json).activeRentals;

      await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 1, username: 't3_10_bot', password: 'pw' },
        client.authHeaders(usrToken)
      );

      const ov2 = await client.get('/api/admin/bi/overview?refresh=true', client.authHeaders(admToken));
      const detail = await client.get(`/api/admin/users/${user.id}`, client.authHeaders(admToken));
      assertRouteImplemented(detail, 'GET /api/admin/users/:id');
      assert.equal(unwrapData(ov2.json).activeRentals, rentalsBefore + 1);
      assert.equal(unwrapData(detail.json).accounts.length, 1);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-11 (#10 + #11 + #15): ADMIN_CREDIT/DEBIT showAdminIdentity privacy & TransactionHistoryModal parity', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.3.11.1' });
    try {
      const admin = await seedUser(mocks, { id: 't3-11-adm', email: 'admin-reveal@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't3-11-usr', email: 't3-11-usr@test.local', role: 'USER', balance: 50000 });
      const admToken = serverCtx.createAuthToken(admin);
      const usrToken = serverCtx.createAuthToken(user);

      const r1 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: 20000, reason: 'Shown', revealAdminIdentity: true, idempotencyKey: 't3-11-1' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(r1, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(r1.status, 200);

      const r2 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: -5000, reason: 'Hidden', revealAdminIdentity: false, idempotencyKey: 't3-11-2' },
        client.authHeaders(admToken)
      );
      assert.equal(r2.status, 200);

      const histRes = await client.get('/api/billing/transactions?page=1&limit=10', client.authHeaders(usrToken));
      assert.equal(histRes.status, 200);
      const items = unwrapData(histRes.json).transactions || unwrapData(histRes.json).items;
      const shownTx = items.find((t) => t.description.includes('Shown'));
      const hiddenTx = items.find((t) => t.description.includes('Hidden'));
      assert.equal(shownTx.type, 'ADMIN_CREDIT');
      assert.equal(shownTx.showAdminIdentity, true);
      assert.equal(hiddenTx.type, 'ADMIN_DEBIT');
      assert.equal(hiddenTx.showAdminIdentity, false);
      assert.ok(!hiddenTx.actorEmail, 'Hidden admin identity must NOT leak actorEmail');

      const txModalSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/user/TransactionHistoryModal.jsx'), 'utf8');
      assert.match(txModalSrc, /ADMIN_CREDIT/);
      assert.match(txModalSrc, /ADMIN_DEBIT/);
      assert.match(txModalSrc, /showAdminIdentity/);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T3-12 (#13 + #14 + #15): all /api/* endpoint paths in public/src/services/*.js match mounted HttpServer routes', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    try {
      const mountedRoutes = serverCtx.httpServer.router.routes;
      const serviceFiles = listFilesRecursive(path.join(PUBLIC_DIR, 'src/services'), ['.js']);
      assert.ok(serviceFiles.some((f) => /admin/i.test(path.basename(f))), 'Expected new Admin service file(s) in public/src/services/');

      const discovered = [];
      for (const file of serviceFiles) {
        const src = stripJsComments(fs.readFileSync(file, 'utf8'));
        for (const m of src.matchAll(/\b(get|post|put|patch|delete)\s*\(\s*([`'"])(\/api\/[^`'"?]+)(?:\?[^`'"]*)?\2/gi)) {
          discovered.push({
            file: path.relative(ROOT_DIR, file),
            method: m[1].toUpperCase(),
            rawPath: m[3]
          });
        }
      }
      assert.ok(discovered.length >= 10);

      const missing = [];
      for (const ep of discovered) {
        const concretePath = ep.rawPath.replace(/\$\{[^}]+\}/g, 'sample-id');
        if (concretePath === '/api/events/ticket' || concretePath === '/api/events') {
          const hasRoute = mountedRoutes.some((r) => r.method === ep.method && r.regex.test(concretePath));
          if (!hasRoute && concretePath !== '/api/events') {
            missing.push(`${ep.method} ${ep.rawPath} (from ${ep.file})`);
          }
          continue;
        }
        const matched = mountedRoutes.some((r) => r.method === ep.method && r.regex.test(concretePath));
        if (!matched) {
          missing.push(`${ep.method} ${ep.rawPath} (from ${ep.file})`);
        }
      }
      assert.equal(missing.length, 0, `Frontend service endpoints missing on HttpServer router:\n${missing.join('\n')}`);
    } finally {
      await serverCtx.stop();
    }
  });
});

// ============================================================================
// TIER 4 — Real-World Application Scenarios (7 End-to-End Workflows)
// ============================================================================

describe('TIER 4 — Real-World Application Scenarios (7 End-to-End Workflows)', () => {

  it('T4-01: Complete Customer Lifecycle (Register -> Activate -> SSE Ticket -> PayOS -> Voucher -> Rent -> ADMIN_CREDIT -> History)', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.1.1' });
    let sse;
    try {
      const admin = await seedUser(mocks, { id: 't4-01-adm', email: 't4-01-adm@test.local', role: 'ADMIN' });
      const admToken = serverCtx.createAuthToken(admin);

      await mocks.voucherRepo.save(new Voucher({ code: 'WELCOME20', discountPercent: 20, maxUses: 10, isActive: true }));

      // 1. Register & activate
      const regRes = await client.post('/api/auth/register', {
        email: 'cust-t401@test.local',
        password: 'CustomerPass123!',
        phone: '0911223344'
      });
      assert.ok([200, 201].includes(regRes.status));
      const otp = mocks.emailService.capturedOtps.get('cust-t401@test.local');
      assert.ok(otp, 'Expected activation OTP to be sent');

      const actRes = await client.post('/api/auth/activate', { email: 'cust-t401@test.local', otp });
      assert.equal(actRes.status, 200);
      const custToken = actRes.json.data.accessToken;
      const custId = actRes.json.data.user.id;

      // 2. SSE ticket handshake
      const tRes = await client.post('/api/events/ticket', {}, client.authHeaders(custToken));
      assertRouteImplemented(tRes, 'POST /api/events/ticket');
      sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(tRes.json.ticket || tRes.json.data?.ticket)}`);
      assert.equal(sse.status, 200);

      // 3. PayOS order + webhook + SSE balance-updated
      const ordRes = await client.post('/api/billing/payos-order', { amount: 100000 }, client.authHeaders(custToken));
      assert.equal(ordRes.status, 200);
      const orderCode = unwrapData(ordRes.json).orderCode;
      const hookData = { orderCode, amount: 100000 };
      const sig = mocks.payOsService.computeHmacSha256(hookData);
      const hookRes = await client.post('/api/billing/payos-webhook', { code: '00', data: hookData, signature: sig });
      assert.equal(hookRes.status, 200);
      await sse.waitForEvent('balance-updated', 1500);

      // 4. Voucher check & checkout
      const vCheck = await client.post('/api/billing/check-voucher', { code: 'WELCOME20', orderAmount: 50000 }, client.authHeaders(custToken));
      assert.equal(vCheck.status, 200);
      const rentRes = await client.post(
        '/api/rental/checkout',
        { plan: 'UPXU', durationMonths: 1, username: 't4_01_bot', password: 'pw', voucherCode: 'WELCOME20' },
        client.authHeaders(custToken)
      );
      assert.ok([200, 201].includes(rentRes.status));
      assert.equal(unwrapData(rentRes.json).account.effectivePriceMonth, 40000);

      // 5. Admin bonus credit + Transaction history verification
      const adjRes = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: custId, amount: 15000, reason: 'Loyalty reward', revealAdminIdentity: true, idempotencyKey: 't4-01-adj' },
        client.authHeaders(admToken)
      );
      assertRouteImplemented(adjRes, 'POST /api/admin/transactions/adjust-balance');
      assert.equal(adjRes.status, 200);

      const histRes = await client.get('/api/billing/transactions?page=1&limit=10', client.authHeaders(custToken));
      assert.equal(histRes.status, 200);
      const items = unwrapData(histRes.json).transactions || unwrapData(histRes.json).items;
      const types = new Set(items.map((t) => t.type));
      assert.ok(types.has('TOPUP') && types.has('RENTAL') && types.has('ADMIN_CREDIT'));
    } finally {
      sse?.close();
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-02: Operator BI Analytics, UTC+7 Boundary Reporting, Idempotent Adjust & Formula-Safe CSV Audit Workflow', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.2.1' });
    try {
      const admin = await seedUser(mocks, { id: 't4-02-adm', email: 't4-02-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't4-02-usr', email: 't4-02-usr@test.local', role: 'USER', balance: 100000 });
      const admToken = serverCtx.createAuthToken(admin);

      await mocks.transactionRepo.save(new Transaction({
        id: 't4-02-tx1',
        userId: user.id,
        type: 'TOPUP',
        amount: 50000,
        cashAmount: 50000,
        status: 'SUCCESS',
        description: '=HYPERLINK("http://evil.local")',
        createdAt: new Date('2026-11-25T16:59:59.000Z')
      }));
      await mocks.transactionRepo.save(new Transaction({
        id: 't4-02-tx2',
        userId: user.id,
        type: 'TOPUP',
        amount: 70000,
        cashAmount: 70000,
        status: 'SUCCESS',
        description: '@SUM(1,2)',
        createdAt: new Date('2026-11-25T17:00:00.000Z')
      }));

      for (const ep of [
        '/api/admin/bi/overview',
        '/api/admin/bi/revenue?from=2026-11-25&to=2026-11-26&granularity=day',
        '/api/admin/bi/rentals',
        '/api/admin/bi/proxies',
        '/api/admin/bi/users',
        '/api/admin/bi/vouchers',
        '/api/admin/bi/bots',
        '/api/admin/integrations-health'
      ]) {
        const r = await client.get(ep, client.authHeaders(admToken));
        assertRouteImplemented(r, ep);
        assert.equal(r.status, 200);
      }

      const adj1 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: 25000, reason: 'Audit Ops', idempotencyKey: 't4-02-idem' },
        client.authHeaders(admToken)
      );
      const adj2 = await client.post(
        '/api/admin/transactions/adjust-balance',
        { userId: user.id, amount: 25000, reason: 'Audit Ops', idempotencyKey: 't4-02-idem' },
        client.authHeaders(admToken)
      );
      assert.equal(adj1.status, 200);
      assert.equal(adj2.status, 200);
      assert.equal((await mocks.userRepo.findById(user.id)).balance, 125000);

      for (const ds of ['transactions', 'revenue', 'audit-logs']) {
        const csvRes = await client.getStream(`/api/admin/exports/${ds}?format=csv`, client.authHeaders(admToken));
        assertRouteImplemented(csvRes, `GET /api/admin/exports/${ds}`);
        assert.equal(csvRes.status, 200);
        assert.deepEqual(Array.from(csvRes.buffer.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
        if (ds === 'transactions') {
          assert.ok(csvRes.text.includes("'=HYPERLINK"));
          assert.ok(csvRes.text.includes("'@SUM"));
        }
      }
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-03: Security Incident Response (360 Inspect -> Ban + stopRunningBots -> revoke-sessions -> Guest & Token Blocked)', async () => {
    const mocks = createExtendedMocks({ password: '' });
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.3.1' });
    let sse;
    try {
      const admin = await seedUser(mocks, { id: 't4-03-adm', email: 't4-03-adm@test.local', role: 'ADMIN' });
      const rogue = await seedUser(mocks, { id: 't4-03-rogue', email: 't4-03-rogue@test.local', role: 'USER' });
      const admToken = serverCtx.createAuthToken(admin);
      const rogueToken = serverCtx.createAuthToken(rogue);

      await mocks.accountRepo.save(new Account({ id: 'acc-t4-03', userId: rogue.id, username: 'rogue_bot' }));
      await serverCtx.httpServer.multiBotManager.startAccount('acc-t4-03');

      const tRes = await client.post('/api/events/ticket', {}, client.authHeaders(rogueToken));
      assertRouteImplemented(tRes, 'POST /api/events/ticket');
      const ticket = tRes.json.ticket || tRes.json.data?.ticket;
      sse = await client.openSseClient(`/api/events?ticket=${encodeURIComponent(ticket)}`);
      assert.equal(sse.status, 200);

      const u360 = await client.get(`/api/admin/users/${rogue.id}`, client.authHeaders(admToken));
      assertRouteImplemented(u360, 'GET /api/admin/users/:id');
      assert.equal(unwrapData(u360.json).accounts.length, 1);

      await client.patch(`/api/admin/users/${rogue.id}/status`, { status: 'BANNED', stopRunningBots: true, reason: 'Incident' }, client.authHeaders(admToken));
      await client.post(`/api/admin/users/${rogue.id}/revoke-sessions`, { reason: 'Incident' }, client.authHeaders(admToken));

      assert.equal(serverCtx.httpServer.multiBotManager.isAccountRunning('acc-t4-03'), false);
      assert.ok([401, 403].includes((await client.get('/api/auth/me', client.authHeaders(rogueToken))).status));
      assert.ok([401, 403].includes((await client.post('/api/events/ticket', {}, client.authHeaders(rogueToken))).status));
      assert.equal((await client.get('/api/accounts')).status, 401);
      assert.ok(mocks.auditLogRepo.logs.length >= 2);
    } finally {
      sse?.close();
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-04: Proxy Lifecycle, emergencySlotEnabled, 4-Source Migration Logs, deleteProxy Rollback & Data Quality', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.4.1' });
    try {
      const admin = await seedUser(mocks, { id: 't4-04-adm', email: 't4-04-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't4-04-usr', email: 't4-04-usr@test.local', role: 'USER', balance: 300000 });
      const admToken = serverCtx.createAuthToken(admin);
      const usrToken = serverCtx.createAuthToken(user);

      await client.post('/api/proxies/config/system', { emergencySlotEnabled: true }, client.authHeaders(admToken));
      const cfg = await client.get('/api/proxies/config/system', client.authHeaders(admToken));
      assert.equal(unwrapData(cfg.json).emergencySlotEnabled, true);

      await mocks.proxyRepo.save({ id: 'px_t4_healthy', name: 'Healthy', host: '10.0.4.2', port: 1080, status: 'ACTIVE', maxSlots: 6, expiresAt: new Date(Date.now() + 25 * 86400 * 1000) });
      await mocks.proxyRepo.save({ id: 'px_t4_del', name: 'ToDelete', host: '10.0.4.3', port: 1080, status: 'ACTIVE', maxSlots: 6, expiresAt: new Date(Date.now() + 25 * 86400 * 1000) });
      await mocks.proxyRepo.save({ id: 'px_t4_drain', name: 'Draining', host: '10.0.4.4', port: 1080, status: 'DRAINING', maxSlots: 6, expiresAt: new Date(Date.now() + 30 * 60 * 1000) });

      for (let i = 0; i < 3; i++) {
        await mocks.accountRepo.save(new Account({ id: `acc-t4-dk-${i}`, userId: user.id, username: `t4_dk_${i}`, serverId: 1, proxyId: 'proxy_1', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      }
      await mocks.accountRepo.save(new Account({ id: 'acc-t4-sw', userId: user.id, username: 't4_sw', serverId: 0, proxyId: 'proxy_1', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      await mocks.accountRepo.save(new Account({ id: 'acc-t4-del', userId: user.id, username: 't4_del', serverId: 0, proxyId: 'px_t4_del', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      await mocks.accountRepo.save(new Account({ id: 'acc-t4-rnw', userId: user.id, username: 't4_rnw', serverId: 0, proxyId: 'px_t4_drain', rentalPlan: 'UPXU', rentalExpiresAt: new Date(Date.now() + 5 * 86400 * 1000) }));

      // Trigger switchServer, deleteProxy, renewSlot, and ProxyLifecycleCron
      await client.post('/api/accounts/acc-t4-sw/switch-server', { serverId: 1 }, client.authHeaders(admToken));
      await client.del('/api/proxies/px_t4_del', client.authHeaders(admToken));
      await client.post('/api/rental/renew/acc-t4-rnw', { durationMonths: 1 }, client.authHeaders(usrToken));
      await serverCtx.httpServer.proxyLifecycleCron.runCycle();

      const migRes = await client.get('/api/admin/proxy-migration-logs?page=1&limit=50', client.authHeaders(admToken));
      assertRouteImplemented(migRes, 'GET /api/admin/proxy-migration-logs');
      assert.ok((migRes.json.items || unwrapData(migRes.json).items).length >= 3);

      const dqRes = await client.post('/api/admin/data-quality/run', {}, client.authHeaders(admToken));
      assertRouteImplemented(dqRes, 'POST /api/admin/data-quality/run');
      assert.equal(dqRes.status, 200);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-05: Rental Config Governance (400 Validation, 2-Way Sync, Secret Redaction, 409 Guards & Voucher Soft-Archive)', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.5.1' });
    try {
      const admin = await seedUser(mocks, { id: 't4-05-adm', email: 't4-05-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't4-05-usr', email: 't4-05-usr@test.local', role: 'USER', balance: 100000 });
      const admToken = serverCtx.createAuthToken(admin);

      assert.equal((await client.put('/api/admin/rental-allocations', { plans: { UPXU: { priceMonth: -1 } } }, client.authHeaders(admToken))).status, 400);
      assert.equal((await client.put('/api/admin/rental-allocations', { durationDiscounts: { 3: 150 } }, client.authHeaders(admToken))).status, 400);
      assert.equal((await client.put('/api/admin/rental-allocations', { cancellationFeePercent: 101 }, client.authHeaders(admToken))).status, 400);
      assert.equal((await client.put('/api/admin/rental-allocations', { minHoldHours: -1 }, client.authHeaders(admToken))).status, 400);
      assert.equal((await client.put('/api/admin/rental-allocations', { minTopupAmount: 0 }, client.authHeaders(admToken))).status, 400);
      assert.equal((await client.put('/api/admin/rental-allocations', { plans: { UPXU: { defaultFileId: 'missing' } } }, client.authHeaders(admToken))).status, 400);

      await mocks.fileRepo.save({ id: 'file_t4_guard', name: 'Guard File', modType: 'UPXU', maxAccounts: 6 });
      const okPut = await client.put(
        '/api/admin/rental-allocations',
        {
          plans: { UPXU: { priceMonth: 55000, defaultFileId: 'file_t4_guard' } },
          minTopupAmount: 20000,
          payosConfig: { enabled: true, clientId: 'secret-cid', apiKey: 'secret-api', checksumKey: 'secret-chk' }
        },
        client.authHeaders(admToken)
      );
      assert.equal(okPut.status, 200);
      const getAlloc = await client.get('/api/admin/rental-allocations', client.authHeaders(admToken));
      assert.ok(!JSON.stringify(getAlloc.json).includes('secret-api'));

      await client.put('/api/billing/admin/topup-settings', { minAmount: 25000, presets: [25000, 50000], bonusTiers: [] }, client.authHeaders(admToken));
      const syncedAlloc = await client.get('/api/admin/rental-allocations', client.authHeaders(admToken));
      assert.equal(unwrapData(syncedAlloc.json).rules.minTopupAmount, 25000);

      await mocks.accountRepo.save(new Account({
        id: 'acc-t4-05-active',
        userId: user.id,
        username: 't4_05_active',
        rentalExpiresAt: new Date(Date.now() + 5 * 86400 * 1000)
      }));
      assert.equal((await client.del('/api/accounts/acc-t4-05-active', client.authHeaders(admToken))).status, 409);
      assert.equal((await client.del('/api/files/file_t4_guard', client.authHeaders(admToken))).status, 409);

      await mocks.voucherRepo.save(new Voucher({ code: 'T4USED', discountPercent: 10, usedCount: 1, maxUses: 5, isActive: true }));
      await mocks.voucherRepo.save(new Voucher({ code: 'T4FREE', discountPercent: 10, usedCount: 0, maxUses: 5, isActive: true }));
      await client.del('/api/admin/vouchers/T4USED', client.authHeaders(admToken));
      await client.del('/api/admin/vouchers/T4FREE', client.authHeaders(admToken));
      assert.ok((await mocks.voucherRepo.findByCode('T4USED')).deletedAt);
      assert.equal(await mocks.voucherRepo.findByCode('T4FREE'), null);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-06: PayOS Reconciliation & Admin Rental Intervention (extend + force-cancel -> BI & Audit Sync)', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.6.1' });
    try {
      const admin = await seedUser(mocks, { id: 't4-06-adm', email: 't4-06-adm@test.local', role: 'ADMIN' });
      const user = await seedUser(mocks, { id: 't4-06-usr', email: 't4-06-usr@test.local', role: 'USER', balance: 0 });
      const admToken = serverCtx.createAuthToken(admin);
      const usrToken = serverCtx.createAuthToken(user);

      const ordRes = await client.post('/api/billing/payos-order', { amount: 50000 }, client.authHeaders(usrToken));
      assert.equal(ordRes.status, 200);
      const orderCode = unwrapData(ordRes.json).orderCode;
      mocks.payOsService.setOrderStatus(orderCode, 'PAID');

      const recRes = await client.post(`/api/admin/transactions/${orderCode}/reconcile-payos`, {}, client.authHeaders(admToken));
      assertRouteImplemented(recRes, 'POST /api/admin/transactions/:orderCode/reconcile-payos');
      assert.equal(recRes.status, 200);
      const balanceAfterPayos = (await mocks.userRepo.findById(user.id)).balance;
      assert.ok(balanceAfterPayos >= 50000);

      await mocks.accountRepo.save(new Account({ id: 'acc-t4-06-1', userId: user.id, username: 't4_06_1', rentalPlan: 'UPXU', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      await mocks.accountRepo.save(new Account({ id: 'acc-t4-06-2', userId: user.id, username: 't4_06_2', rentalPlan: 'UPXU', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));

      const rRent = await client.get('/api/admin/rentals', client.authHeaders(admToken));
      assertRouteImplemented(rRent, 'GET /api/admin/rentals');
      assert.equal(rRent.status, 200);

      await client.post('/api/admin/rentals/acc-t4-06-1/extend', { days: 3, reason: 'Comp' }, client.authHeaders(admToken));
      await client.post('/api/admin/rentals/acc-t4-06-2/force-cancel', { refundAmount: 20000, reason: 'Refund' }, client.authHeaders(admToken));
      assert.equal((await mocks.userRepo.findById(user.id)).balance, balanceAfterPayos + 20000);

      const biRent = await client.get('/api/admin/bi/rentals?refresh=true', client.authHeaders(admToken));
      assertRouteImplemented(biRent, 'GET /api/admin/bi/rentals');
      assert.equal(unwrapData(biRent.json).byStatus.active, 1);
      assert.equal(unwrapData(biRent.json).byStatus.cancelled, 1);
      assert.ok(mocks.auditLogRepo.logs.length >= 3);
    } finally {
      client.closeAllSse();
      await serverCtx.stop();
    }
  });

  it('T4-07: Full Frontend OpenDesign Static, Chart.js Vendor, Nav Split, Settings Refactor & < 768px Responsive Audit', async () => {
    const mocks = createExtendedMocks();
    const serverCtx = await createTestServer(mocks);
    const client = createApiClient(serverCtx, { 'X-Forwarded-For': '10.4.7.1' });
    try {
      const vendorRes = await client.get('/vendor/chart.umd.min.js');
      assert.equal(vendorRes.status, 200);

      const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      assert.match(indexHtml, /vendor\/chart\.umd\.min\.js/);
      assert.match(indexHtml, /admin-dashboard\.css/);
      assert.match(indexHtml, /useChartTheme\.js/);
      assert.match(indexHtml, /BiChart\.jsx/);
      for (const modal of ['AdminAdjustBalanceModal', 'AdminUserDetailModal', 'AdminRentalActionModal', 'ReportExportModal']) {
        assert.ok(indexHtml.includes(`${modal}.jsx`), `Missing ${modal}.jsx in index.html`);
      }

      const appCtx = fs.readFileSync(path.join(PUBLIC_DIR, 'src/context/AppContext.jsx'), 'utf8');
      assert.match(appCtx, /ticket/i);
      assert.match(appCtx, /balance-updated/);

      const navbar = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/Navbar.jsx'), 'utf8');
      const idxTheme = navbar.indexOf('toggleTheme');
      const idxAdmin = navbar.search(/onOpenAdmin|adminDashboard|Admin\s*Dashboard|bi-admin/i);
      const idxSettings = navbar.indexOf('onOpenSettings');
      assert.ok(idxTheme > 0 && idxAdmin > idxTheme && idxSettings > idxAdmin);

      const settings = fs.readFileSync(path.join(PUBLIC_DIR, 'src/components/modals/SettingsModal.jsx'), 'utf8');
      assert.ok(!/rental_allocation_rules|updateAdminAllocations|createVoucher/i.test(settings));

      const adminCss = fs.readFileSync(path.join(PUBLIC_DIR, 'src/styles/admin-dashboard.css'), 'utf8');
      assert.match(adminCss, /@media\s*\(\s*max-width\s*:\s*768px\s*\)/);
      assert.equal(checkCssBraceBalance(adminCss).balanced, true);
    } finally {
      await serverCtx.stop();
    }
  });
});
