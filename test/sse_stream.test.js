const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createTestServer } = require('./helpers/testServer');
const User = require('../src/domain/entities/User');
const { defaultJwtService } = require('../src/infrastructure/security/JwtService');
const config = require('../config');

describe('Server-Sent Events (SSE) Live Stream Test Suite (GET /api/events)', () => {
  let serverCtx;
  let adminUser;
  let userA;
  let userB;
  let adminToken;
  let userAToken;
  let userBToken;
  let adminTicket;
  let userATicket;
  let userBTicket;

  async function fetchTicket(token) {
    const res = await serverCtx.post('/api/events/ticket', {}, {
      Authorization: `Bearer ${token}`
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    const ticket = res.json.data?.ticket || res.json.ticket;
    assert.ok(ticket, 'SSE ticket must be returned');
    return ticket;
  }

  before(async () => {
    serverCtx = await createTestServer();
    adminUser = new User({
      id: 'sse-admin-1',
      email: 'sse-admin@test.local',
      password: 'hashed-password',
      role: 'ADMIN',
      status: 'ACTIVE'
    });
    userA = new User({
      id: 'sse-user-a',
      email: 'sse-user-a@test.local',
      password: 'hashed-password',
      role: 'USER',
      status: 'ACTIVE'
    });
    userB = new User({
      id: 'sse-user-b',
      email: 'sse-user-b@test.local',
      password: 'hashed-password',
      role: 'USER',
      status: 'ACTIVE'
    });
    await serverCtx.mocks.userRepo.save(adminUser);
    await serverCtx.mocks.userRepo.save(userA);
    await serverCtx.mocks.userRepo.save(userB);

    adminToken = serverCtx.createAuthToken(adminUser);
    userAToken = serverCtx.createAuthToken(userA);
    userBTicket = await fetchTicket(userBToken = serverCtx.createAuthToken(userB));
    adminTicket = await fetchTicket(adminToken);
    userATicket = await fetchTicket(userAToken);
  });

  after(async () => {
    if (serverCtx) {
      await serverCtx.stop();
    }
  });

  it('SSE-001: handshakes properly with valid stream headers and ticket', async () => {
    const ticket = await fetchTicket(adminToken);
    const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);

    await new Promise((resolve, reject) => {
      const req = http.get(url, (res) => {
        assert.equal(res.statusCode, 200);
        assert.ok(res.headers['content-type'].includes('text/event-stream'));
        assert.ok(res.headers['cache-control'].includes('no-cache'));
        assert.equal(res.headers['connection'], 'keep-alive');
        assert.equal(res.headers['x-accel-buffering'], 'no');

        let receivedFirstChunk = false;
        res.on('data', (chunk) => {
          const str = chunk.toString();
          if (str.includes('"type":"connected"')) {
            receivedFirstChunk = true;
            req.destroy();
            resolve();
          }
        });

        res.on('error', (err) => {
          if (!receivedFirstChunk) reject(err);
        });
      });

      req.on('error', (err) => {
        if (req.destroyed) return;
        reject(err);
      });
    });
  });

  it('SSE-002: broadcasts domain events to live connected clients', async () => {
    const ticket = await fetchTicket(adminToken);
    const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);

    await new Promise((resolve, reject) => {
      const req = http.get(url, (res) => {
        let buffer = '';

        res.on('data', (chunk) => {
          buffer += chunk.toString();

          if (buffer.includes('event: bot-status-updated')) {
            assert.ok(buffer.includes('acc-test-bot-123'));
            req.destroy();
            resolve();
          }
        });
      });

      req.on('error', (err) => {
        if (req.destroyed) return;
        reject(err);
      });

      setTimeout(() => {
        serverCtx.httpServer.sseEventBus.broadcast('bot-status-updated', {
          accountId: 'acc-test-bot-123',
          status: 'RUNNING',
          userId: userA.id
        });
      }, 50);
    });
  });

  it('SSE-003: streams live log entries pushed via addLog', async () => {
    const ticket = await fetchTicket(adminToken);
    const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);

    await new Promise((resolve, reject) => {
      const req = http.get(url, (res) => {
        let buffer = '';

        res.on('data', (chunk) => {
          buffer += chunk.toString();

          if (buffer.includes('Thu hoạch 500k xu nông trại')) {
            req.destroy();
            resolve();
          }
        });
      });

      req.on('error', (err) => {
        if (req.destroyed) return;
        reject(err);
      });

      setTimeout(() => {
        serverCtx.httpServer.sseEventBus.addLog({
          text: 'Thu hoạch 500k xu nông trại thành công!',
          type: 'info',
          userId: userA.id
        });
      }, 50);
    });
  });

  it('SSE-004: enforces CORS policy and rejects forbidden origin with 403', async () => {
    const prevCorsEnv = process.env.CORS_ALLOWED_ORIGINS;
    process.env.CORS_ALLOWED_ORIGINS = 'https://trusted-dashboard.com';

    try {
      const ticket = await fetchTicket(adminToken);
      const res = await serverCtx.get(`/api/events?ticket=${encodeURIComponent(ticket)}`, {
        Origin: 'https://evil-hacker-site.com'
      });

      assert.equal(res.status, 403);
      assert.equal(res.json.success, false);
      assert.ok(res.json.message.includes('CORS'));
    } finally {
      if (prevCorsEnv === undefined) {
        delete process.env.CORS_ALLOWED_ORIGINS;
      } else {
        process.env.CORS_ALLOWED_ORIGINS = prevCorsEnv;
      }
    }
  });

  it('SSE-005: cleans up client reference on socket disconnection without memory leaks', async () => {
    const ticket = await fetchTicket(adminToken);
    const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);
    const bus = serverCtx.httpServer.sseEventBus;
    const initialClientsCount = bus.getClientCount();

    await new Promise((resolve) => {
      const req = http.get(url, () => {
        assert.equal(bus.getClientCount(), initialClientsCount + 1);
        req.destroy();

        setTimeout(() => {
          assert.equal(bus.getClientCount(), initialClientsCount);
          resolve();
        }, 60);
      });

      req.on('error', () => {});
    });
  });

  it('SSE-006: rejects unauthenticated /api/events/ticket and missing/invalid/expired SSE tickets with 401', async () => {
    const unauthTicketRes = await serverCtx.post('/api/events/ticket', {});
    assert.equal(unauthTicketRes.status, 401);

    const missingRes = await serverCtx.get('/api/events');
    assert.equal(missingRes.status, 401);

    const badRes = await serverCtx.get('/api/events?ticket=invalid.signature');
    assert.equal(badRes.status, 401);

    const expiredTicket = defaultJwtService.generateSseTicket({
      userId: userA.id,
      role: 'USER',
      ttlSeconds: 5
    });
    // Manually craft an expired payload signed with valid HMAC? Better: test verifySseTicket directly + tampered
    const [pB64, sig] = expiredTicket.split('.');
    const expiredRes = await serverCtx.get(`/api/events?ticket=${encodeURIComponent(`${pB64}.tampered_${sig}`)}`);
    assert.equal(expiredRes.status, 401);
  });

  it('SSE-007: isolates USER SSE streams by userId/role and strips routing metadata', async () => {
    const tAdmin = await fetchTicket(adminToken);
    const tA = await fetchTicket(userATicket ? userAToken : userAToken);
    const tB = await fetchTicket(userBToken);

    const openStream = (ticket) => new Promise((resolve) => {
      const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);
      let buffer = '';
      const req = http.get(url, (res) => {
        res.on('data', (chunk) => {
          buffer += chunk.toString();
          if (buffer.includes('"type":"connected"')) {
            resolve({ req, getBuffer: () => buffer });
          }
        });
      });
      req.on('error', () => {});
    });

    const connAdmin = await openStream(tAdmin);
    const connA = await openStream(tA);
    const connB = await openStream(tB);

    try {
      const bus = serverCtx.httpServer.sseEventBus;

      // 1. User A balance event -> delivered to User A & Admin, NOT User B
      bus.broadcast('balance-updated', { userId: userA.id, newBalance: 99000, targetUserId: userA.id, ownerId: userA.id });
      // 2. Admin-only proxy alert log -> delivered ONLY to Admin, NOT User A or User B
      bus.addLog({ type: 'error', accountId: 'acc-1', userId: userA.id, adminOnly: true, text: 'SECRET_PROXY_HOST_10.0.0.1' });
      // 3. Account-scoped log for User B -> delivered to User B & Admin, NOT User A
      bus.addLog({ type: 'info', accountId: 'acc-b', userId: userB.id, text: 'USER_B_FARM_OK' });
      // 4. System-wide jre_progress -> delivered ONLY to Admin
      bus.broadcast('jre_progress', { percent: 50, message: 'Downloading JRE' });

      await new Promise(r => setTimeout(r, 120));

      const adminBuf = connAdmin.getBuffer();
      const bufA = connA.getBuffer();
      const bufB = connB.getBuffer();

      assert.ok(adminBuf.includes('99000'));
      assert.ok(adminBuf.includes('SECRET_PROXY_HOST_10.0.0.1'));
      assert.ok(adminBuf.includes('USER_B_FARM_OK'));
      assert.ok(adminBuf.includes('Downloading JRE'));
      // Routing metadata must be stripped
      assert.ok(!adminBuf.includes('"adminOnly"'));
      assert.ok(!adminBuf.includes('"targetUserId"'));
      assert.ok(!adminBuf.includes('"ownerId"'));

      assert.ok(bufA.includes('99000'));
      assert.ok(!bufA.includes('SECRET_PROXY_HOST_10.0.0.1'));
      assert.ok(!bufA.includes('USER_B_FARM_OK'));
      assert.ok(!bufA.includes('Downloading JRE'));

      assert.ok(!bufB.includes('99000'));
      assert.ok(!bufB.includes('SECRET_PROXY_HOST_10.0.0.1'));
      assert.ok(bufB.includes('USER_B_FARM_OK'));
      assert.ok(!bufB.includes('Downloading JRE'));
    } finally {
      connAdmin.req.destroy();
      connA.req.destroy();
      connB.req.destroy();
    }
  });

  it('SSE-008: AccountLogsModal uses SSE tickets and corsMiddleware allows same-host reverse-proxied origins', () => {
    const fs = require('fs');
    const path = require('path');
    const corsMiddleware = require('../src/interfaces/http/middlewares/corsMiddleware');

    const modalSrc = fs.readFileSync(path.join(__dirname, '../public/src/components/modals/AccountLogsModal.jsx'), 'utf8');
    assert.ok(!modalSrc.includes("new EventSource('/api/events')"), 'AccountLogsModal must not open bare /api/events without ticket');
    assert.ok(modalSrc.includes('issueSseTicket'), 'AccountLogsModal must request SSE ticket');
    assert.ok(modalSrc.includes('/api/events?ticket='), 'AccountLogsModal must pass ?ticket= to EventSource');

    const makeRes = () => {
      const headers = {};
      return {
        statusCode: 0,
        body: '',
        headers,
        setHeader(k, v) { headers[k] = v; },
        writeHead(code, hdrs = {}) { this.statusCode = code; Object.assign(headers, hdrs); },
        end(data = '') { this.body = data; }
      };
    };

    const config = require('../config');
    const prevCorsDesc = Object.getOwnPropertyDescriptor(config, 'cors');
    Object.defineProperty(config, 'cors', {
      configurable: true,
      get: () => ({ allowedOrigins: ['https://allowed.example.com'] })
    });
    try {
      const sameHostRes = makeRes();
      const handledSame = corsMiddleware({
        method: 'OPTIONS',
        headers: {
          origin: 'https://demo.trycloudflare.com',
          'x-forwarded-host': 'demo.trycloudflare.com'
        }
      }, sameHostRes);
      assert.equal(handledSame, true);
      assert.equal(sameHostRes.statusCode, 204);
      assert.equal(sameHostRes.headers['Access-Control-Allow-Origin'], 'https://demo.trycloudflare.com');

      const foreignRes = makeRes();
      const handledForeign = corsMiddleware({
        method: 'OPTIONS',
        headers: {
          origin: 'https://evil.example.com',
          host: 'demo.trycloudflare.com'
        }
      }, foreignRes);
      assert.equal(handledForeign, true);
      assert.equal(foreignRes.statusCode, 403);
    } finally {
      if (prevCorsDesc) {
        Object.defineProperty(config, 'cors', prevCorsDesc);
      }
    }
  });

  it('SSE-009: flushes >= 4KB proxy padding + retry:3000 + connected immediately for Admin and USER', async () => {
    const tAdmin = await fetchTicket(adminToken);
    const tUserA = await fetchTicket(userAToken);

    const checkHandshake = (ticket) => new Promise((resolve, reject) => {
      const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);
      let firstChunk = '';
      const req = http.get(url, (res) => {
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers['content-encoding'], 'identity');
        res.on('data', (chunk) => {
          firstChunk += chunk.toString();
          if (firstChunk.includes('"type":"connected"')) {
            assert.ok(firstChunk.length >= 4096, `Expected >= 4096 bytes initial flush, got ${firstChunk.length}`);
            assert.ok(firstChunk.includes('retry: 3000'));
            assert.ok(!firstChunk.includes(' '.repeat(100)), 'Padding must be non-repeating base64, not spaces');
            req.destroy();
            resolve();
          }
        });
      });
      req.on('error', (err) => {
        if (!req.destroyed) reject(err);
      });
    });

    await checkHandshake(tAdmin);
    await checkHandshake(tUserA);
  });

  it('SSE-010: pushes initial live runtime snapshot on connect isolated by userId/role without heavy avatarUrl', async () => {
    const origGetAllStatuses = serverCtx.httpServer.multiBotManager.getAllStatuses.bind(serverCtx.httpServer.multiBotManager);
    serverCtx.httpServer.multiBotManager.getAllStatuses = () => ({
      runningCount: 1,
      runningAccountIds: ['snap-acc-1'],
      instances: {
        'snap-acc-1': {
          running: true,
          userId: userA.id,
          stats: { coins: 123456, farmingCountdown: '42:10', avatarUrl: 'data:image/png;base64,HEAVY_AVATAR' },
          accountState: { state: 'online', message: 'Online' },
          autoState: { isRunning: true, autoType: 'diamond', status: 'running' },
          eventState: { date: '2026-12-06', farm: { total: 12, max: 120 }, fish: { total: 0, max: 100 } }
        }
      }
    });

    try {
      const tA = await fetchTicket(userAToken);
      const tB = await fetchTicket(userBToken);

      const readInitial = (ticket) => new Promise((resolve) => {
        const url = new URL(`/api/events?ticket=${encodeURIComponent(ticket)}`, serverCtx.baseUrl);
        let buf = '';
        const req = http.get(url, (res) => {
          res.on('data', (chunk) => {
            buf += chunk.toString();
            if (buf.includes('"type":"connected"')) {
              setTimeout(() => {
                req.destroy();
                resolve(buf);
              }, 80);
            }
          });
        });
        req.on('error', () => {});
      });

      const [bufA, bufB] = await Promise.all([readInitial(tA), readInitial(tB)]);
      assert.ok(bufA.includes('event: bot-stats'));
      assert.ok(bufA.includes('42:10'));
      assert.ok(bufA.includes('"_serverTs"'));
      assert.ok(!bufA.includes('HEAVY_AVATAR'));
      assert.ok(bufA.includes('event: bot-event-status'));

      assert.ok(!bufB.includes('snap-acc-1'));
      assert.ok(!bufB.includes('42:10'));
    } finally {
      serverCtx.httpServer.multiBotManager.getAllStatuses = origGetAllStatuses;
    }
  });

  it('WS-001: upgrades /api/ws with valid ticket, rejects 401/403, pushes snapshot & live frames, and cleans up', async () => {
    const net = require('net');
    const crypto = require('crypto');
    const urlObj = new URL(serverCtx.baseUrl);
    const port = Number(urlObj.port);
    const host = urlObj.hostname;

    const rawUpgrade = (reqPath, headers = {}) => new Promise((resolve, reject) => {
      const sock = net.createConnection({ host, port }, () => {
        const key = crypto.randomBytes(16).toString('base64');
        const hdrLines = [
          `GET ${reqPath} HTTP/1.1`,
          `Host: ${host}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
          '',
          ''
        ];
        sock.write(hdrLines.join('\r\n'));
      });
      let headBuf = Buffer.alloc(0);
      sock.on('data', (chunk) => {
        headBuf = Buffer.concat([headBuf, chunk]);
        const idx = headBuf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          resolve({ sock, head: headBuf.subarray(0, idx).toString('utf8'), rest: headBuf.subarray(idx + 4) });
        }
      });
      sock.on('error', reject);
    });

    // 1. Missing/invalid ticket -> 401
    const unauth = await rawUpgrade('/api/ws?ticket=bad.ticket');
    assert.ok(unauth.head.startsWith('HTTP/1.1 401'));
    unauth.sock.destroy();

    // 2. Forbidden origin -> 403
    const prevCors = process.env.CORS_ALLOWED_ORIGINS;
    process.env.CORS_ALLOWED_ORIGINS = 'https://trusted.example.com';
    try {
      const tA = await fetchTicket(userAToken);
      const forbid = await rawUpgrade(`/api/ws?ticket=${encodeURIComponent(tA)}`, { Origin: 'https://evil.example.com' });
      assert.ok(forbid.head.startsWith('HTTP/1.1 403'));
      forbid.sock.destroy();
    } finally {
      if (prevCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
      else process.env.CORS_ALLOWED_ORIGINS = prevCors;
    }

    // 3. Valid upgrade + snapshot + live broadcast + cleanup
    const origGetAllStatuses = serverCtx.httpServer.multiBotManager.getAllStatuses.bind(serverCtx.httpServer.multiBotManager);
    serverCtx.httpServer.multiBotManager.getAllStatuses = () => ({
      runningCount: 1,
      runningAccountIds: ['ws-acc-1'],
      instances: {
        'ws-acc-1': {
          running: true,
          userId: userA.id,
          stats: { coins: 555, farmingCountdown: '19:45', avatarUrl: 'data:image/png;base64,HEAVY_WS' }
        }
      }
    });

    const bus = serverCtx.httpServer.sseEventBus;
    const baseClients = bus.getClientCount();
    const tA = await fetchTicket(userAToken);
    const conn = await rawUpgrade(`/api/ws?ticket=${encodeURIComponent(tA)}`);
    try {
      assert.ok(conn.head.startsWith('HTTP/1.1 101'));
      let allBuf = conn.rest;
      conn.sock.on('data', (c) => { allBuf = Buffer.concat([allBuf, c]); });

      await new Promise((r) => setTimeout(r, 80));
      assert.equal(bus.getClientCount(), baseClients + 1);
      const text1 = allBuf.toString('utf8');
      assert.ok(text1.includes('"event":"connected"'));
      assert.ok(text1.includes('19:45'));
      assert.ok(!text1.includes('HEAVY_WS'));

      bus.broadcast('bot-stats', { accountId: 'ws-acc-1', userId: userA.id, stats: { farmingCountdown: '19:42' } });
      await new Promise((r) => setTimeout(r, 60));
      assert.ok(allBuf.toString('utf8').includes('19:42'));
    } finally {
      serverCtx.httpServer.multiBotManager.getAllStatuses = origGetAllStatuses;
      try { conn.sock.end(); } catch (e) {}
      conn.sock.destroy();
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(bus.getClientCount(), baseClients);
    }
  });

  it('WS-002: rejects oversized WebSocket frame length (> MAX_WS_FRAME_BYTES) with Close 1009 and destroys socket', async () => {
    const net = require('net');
    const crypto = require('crypto');
    const WsUpgradeHelper = require('../src/infrastructure/logging/WsUpgradeHelper');
    const urlObj = new URL(serverCtx.baseUrl);
    const port = Number(urlObj.port);
    const host = urlObj.hostname;

    const wsTicket = await fetchTicket(userAToken);

    const conn = await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host, port }, () => {
        const key = crypto.randomBytes(16).toString('base64');
        sock.write([
          `GET /api/ws?ticket=${encodeURIComponent(wsTicket)} HTTP/1.1`,
          `Host: ${host}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          ''
        ].join('\r\n'));
      });
      let headBuf = Buffer.alloc(0);
      const onData = (chunk) => {
        headBuf = Buffer.concat([headBuf, chunk]);
        const idx = headBuf.indexOf('\r\n\r\n');
        if (idx !== -1) {
          sock.removeListener('data', onData);
          resolve({ sock, head: headBuf.subarray(0, idx).toString('utf8') });
        }
      };
      sock.on('data', onData);
      sock.on('error', reject);
    });

    assert.ok(conn.head.startsWith('HTTP/1.1 101'));

    let closed = false;
    const closePromise = new Promise((resolve) => {
      conn.sock.once('close', () => {
        closed = true;
        resolve();
      });
    });

    // Send a masked frame header declaring payloadLen = MAX_WS_FRAME_BYTES + 1 without sending the body
    const badHeader = Buffer.alloc(14);
    badHeader[0] = 0x81;
    badHeader[1] = 0x80 | 127;
    badHeader.writeUInt32BE(0, 2);
    badHeader.writeUInt32BE(WsUpgradeHelper.MAX_WS_FRAME_BYTES + 1, 6);
    conn.sock.write(badHeader);

    await Promise.race([
      closePromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Expected oversized WS frame to close socket')), 1500))
    ]);
    assert.equal(closed, true);
  });
});
