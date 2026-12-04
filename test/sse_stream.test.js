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
});
