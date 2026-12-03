const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const { DateTimeUtil } = require('../src/shared/utils/dateTime');
const InMemoryAnalyticsCache = require('../src/application/services/InMemoryAnalyticsCache');
const BiAnalyticsService = require('../src/application/services/BiAnalyticsService');
const MySqlAnalyticsRepository = require('../src/infrastructure/persistence/mysql/MySqlAnalyticsRepository');
const CsvFormatter = require('../src/infrastructure/export/CsvFormatter');
const ExportReportUseCase = require('../src/application/use-cases/admin/ExportReportUseCase');
const User = require('../src/domain/entities/User');
const Transaction = require('../src/domain/entities/Transaction');
const Account = require('../src/domain/entities/Account');
const { hashPassword } = require('../src/infrastructure/security/EncryptionService');
const { createTestServer } = require('./helpers/testServer');
const MockFactory = require('./helpers/mockFactory');

function requestRaw(baseUrl, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const req = http.request(url, { method: 'GET', headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, buffer, text, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Phase 3 (M3): BI Analytics, UTC+7 Timeseries, Cache, Health & Streaming CSV Export', () => {
  describe('T3.1a — DateTimeUtil UTC+7 Boundaries & Timeseries Bucketing', () => {
    it('validates strict calendar dates and rejects malformed inputs', () => {
      assert.equal(DateTimeUtil.VN_TZ, 'Asia/Ho_Chi_Minh');
      assert.equal(DateTimeUtil.isValidDateInput('2026-11-25'), true);
      assert.equal(DateTimeUtil.isValidDateInput('2026-11-25T17:00:00.000Z'), true);
      assert.equal(DateTimeUtil.isValidDateInput('not-a-date'), false);
      assert.equal(DateTimeUtil.isValidDateInput('2026-02-31'), false);
      assert.equal(DateTimeUtil.isValidDateInput('2026-13-01'), false);
      assert.equal(DateTimeUtil.isValidDateInput(''), false);
    });

    it('parses YYYY-MM-DD start/end bounds in Asia/Ho_Chi_Minh (UTC+7) and rejects from > to', () => {
      const range = DateTimeUtil.parseUtc7Range({ from: '2026-11-25', to: '2026-11-25' });
      assert.equal(range.fromDate.toISOString(), '2026-11-24T17:00:00.000Z');
      assert.equal(range.toDate.toISOString(), '2026-11-25T16:59:59.999Z');
      assert.equal(range.fromKey, '2026-11-25');
      assert.equal(range.toKey, '2026-11-25');

      assert.throws(() => DateTimeUtil.parseUtc7Range({ from: '2026-02-31', to: '2026-11-30' }), { statusCode: 400 });
      assert.throws(() => DateTimeUtil.parseUtc7Range({ from: '2026-11-30', to: '2026-11-01' }), { statusCode: 400 });
    });

    it('buckets UTC timestamps into UTC+7 day, ISO week, and month keys', () => {
      assert.equal(DateTimeUtil.toUtc7DayKey('2026-11-25T16:59:59.000Z'), '2026-11-25');
      assert.equal(DateTimeUtil.toUtc7DayKey('2026-11-25T17:00:00.000Z'), '2026-11-26');
      assert.equal(DateTimeUtil.toUtc7WeekKey('2026-11-25T17:00:00.000Z'), '2026-W48');
      assert.equal(DateTimeUtil.toUtc7MonthKey('2026-11-30T17:00:00.000Z'), '2026-12');
    });
  });

  describe('T3.1b — InMemoryAnalyticsCache TTL, Bypass & Bounded Eviction', () => {
    it('caches warm hits, expires after TTL, supports forceRefresh & prefix invalidation', async () => {
      const cache = new InMemoryAnalyticsCache({ defaultTtlMs: 60000, maxEntries: 3 });
      try {
        let calls = 0;
        const loader = async () => ({ count: ++calls });

        const v1 = await cache.getOrSet('bi:overview:a', loader);
        const v2 = await cache.getOrSet('bi:overview:a', loader);
        assert.equal(v1.count, 1);
        assert.equal(v2.count, 1);

        const v3 = await cache.getOrSet('bi:overview:a', loader, { forceRefresh: true });
        assert.equal(v3.count, 2);

        cache.set('bi:revenue:1', { x: 1 }, 15);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(cache.get('bi:revenue:1'), null);

        cache.set('bi:users:1', { u: 1 });
        cache.set('bi:users:2', { u: 2 });
        cache.set('bi:bots:1', { b: 1 });
        cache.set('bi:extra:1', { e: 1 }); // evicts oldest when maxEntries=3
        assert.equal(cache.size(), 3);

        cache.invalidatePrefix('bi:users:');
        assert.equal(cache.get('bi:users:1'), null);
        assert.equal(cache.get('bi:users:2'), null);
      } finally {
        cache.destroy();
      }
    });
  });

  describe('T3.1c — MySqlAnalyticsRepository Parameterized SQL & <= 3 Query Budget', () => {
    it('executes <= 3 parameterized queries per endpoint using DATE_ADD(..., INTERVAL 7 HOUR)', async () => {
      const captured = [];
      const mockPool = {
        async query(sqlStr, params = []) {
          captured.push({ sql: sqlStr, params });
          const u = sqlStr.toUpperCase();
          if (u.includes('AS CASHTOTAL')) {
            return [[{ cashTotal: 150000, bonusTotal: 15000, adminCredits: 25000, adminDebits: 5000 }], []];
          }
          if (u.includes('AS TOTALUSERS') && u.includes('AS ACTIVERENTALS')) {
            return [[{ totalUsers: 10, activeUsers: 8, totalBots: 5, activeRentals: 4, expiringSoon: 1, usedSlots: 4 }], []];
          }
          if (u.includes('AS TOTALPROXIES') && !u.includes('ERRORPROXIES')) {
            return [[{ totalProxies: 3, activeProxies: 2, totalSlots: 18 }], []];
          }
          if (u.includes('AS TOPUPCASH')) {
            return [[{ bucket: '2026-11-26', topupCash: 60000, topupBonus: 0, rental: 0, renewal: 0, refund: 0, adminCredit: 0, adminDebit: 0 }], []];
          }
          if (u.includes('AS RENTALSTATUS')) {
            return [[{ rentalStatus: 'active', rentalPlan: 'FULL', cnt: 3 }], []];
          }
          if (u.includes('AS DURATIONMONTHS')) {
            return [[{ durationMonths: 1, cnt: 3 }], []];
          }
          if (u.includes('ERRORPROXIES')) {
            return [[{ totalProxies: 3, activeProxies: 2, errorProxies: 1, totalSlots: 18 }], []];
          }
          if (u.includes('AS USEDSLOTS') && u.includes('FROM ACCOUNTS')) {
            return [[{ usedSlots: 6 }], []];
          }
          if (u.includes('PROXY_MIGRATION_LOGS')) {
            return [[{ reason: 'Waterfall', cnt: 2 }], []];
          }
          if (u.includes('AS WALLETBALANCE')) {
            return [[{ status: 'ACTIVE', role: 'USER', cnt: 5, walletBalance: 250000 }], []];
          }
          if (u.includes('FROM USERS U')) {
            return [[{ bucket: '2026-11-25', count: 5 }], []];
          }
          if (u.includes('AS TOTALSPENT')) {
            return [[{ userId: 'u-1', email: 'u1@test.local', totalSpent: 90000 }], []];
          }
          if (u.includes('FROM VOUCHERS')) {
            return [[{ code: 'VIP10', discountPercent: 10, discountAmount: 0, usedCount: 4, maxUses: 10, isActive: 1, deletedAt: null }], []];
          }
          if (u.includes('AS REDEMPTIONS')) {
            return [[{ redemptions: 4 }], []];
          }
          if (u.includes('AS TOTALACCOUNTS')) {
            return [[{ totalAccounts: 5 }], []];
          }
          return [[], []];
        }
      };

      const repo = new MySqlAnalyticsRepository(mockPool);

      const ov = await repo.getOverview({ from: '2026-11-25', to: '2026-11-26' });
      assert.equal(captured.length, 3);
      assert.equal(ov.revenueTotal, 170000);
      assert.equal(ov.netAdminAdjustments, 20000);
      assert.ok(captured[0].params[0] instanceof Date);
      assert.equal(captured[0].params[0].toISOString(), '2026-11-24T17:00:00.000Z');
      assert.equal(captured[0].params[1].toISOString(), '2026-11-26T16:59:59.999Z');

      for (const [gran, expectedFmt] of [['day', '%Y-%m-%d'], ['week', '%x-W%v'], ['month', '%Y-%m']]) {
        captured.length = 0;
        const rev = await repo.getRevenueSeries({ from: '2026-11-25', to: '2026-11-26', granularity: gran });
        assert.equal(captured.length, 1);
        assert.ok(captured[0].sql.includes('DATE_ADD(t.created_at, INTERVAL 7 HOUR)'));
        assert.ok(captured[0].sql.includes(expectedFmt));
        assert.equal(rev.timezone, 'Asia/Ho_Chi_Minh');
        assert.equal(rev.series[0].netRevenue, 60000);
      }

      for (const fn of [
        () => repo.getRentalsAnalytics(),
        () => repo.getProxiesAnalytics(),
        () => repo.getUsersAnalytics(),
        () => repo.getVouchersAnalytics(),
        () => repo.getBotsAnalytics()
      ]) {
        captured.length = 0;
        await fn();
        assert.ok(captured.length >= 1 && captured.length <= 3);
      }

      // Export SQL never selects user/account password columns
      captured.length = 0;
      await repo.getExportRows('users', { search: 'admin' });
      assert.ok(!captured[0].sql.toLowerCase().includes('password'));
      captured.length = 0;
      await repo.getExportRows('rentals', {});
      assert.ok(!captured[0].sql.toLowerCase().includes('password'));
    });
  });

  describe('T3.3 — CsvFormatter UTF-8 BOM, RFC 4180 & Formula Injection Guard', () => {
    it('escapes formula injection strings while preserving finite negative numbers and RFC 4180 quoting', async () => {
      assert.equal(CsvFormatter.formatCell('=CMD|calc'), "'=CMD|calc");
      assert.equal(CsvFormatter.formatCell('+1+1'), "'+1+1");
      assert.equal(CsvFormatter.formatCell('-2+3'), "'-2+3");
      assert.equal(CsvFormatter.formatCell('@SUM(A1)'), "'@SUM(A1)");
      assert.equal(CsvFormatter.formatCell('\t=EVIL()'), "'\t=EVIL()");
      assert.equal(CsvFormatter.formatCell('\r=EVIL2()'), "\"'\r=EVIL2()\"");
      assert.equal(CsvFormatter.formatCell(-90000), '-90000');
      assert.equal(CsvFormatter.formatCell(null), '');
      assert.equal(CsvFormatter.formatCell(undefined), '');
      assert.equal(CsvFormatter.formatCell('a, "b"\nc'), '"a, ""b""\nc"');

      const formatter = new CsvFormatter();
      async function* largeRows() {
        for (let i = 1; i <= 250; i++) {
          yield { id: `row-${i}`, amount: i === 2 ? -50000 : i * 1000, note: i === 1 ? '=1+1' : null };
        }
      }
      const stream = formatter.createStream(['id', 'amount', 'note'], largeRows(), 50);
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      assert.ok(chunks.length >= 3, 'Expected chunked streaming output');
      const fullBuf = Buffer.concat(chunks);
      assert.deepEqual(Array.from(fullBuf.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
      const lines = fullBuf.toString('utf8').split('\r\n').filter(Boolean);
      assert.equal(lines.length, 251);
      assert.ok(lines[1].includes("'=1+1"));
      assert.ok(lines[2].includes(',-50000,'));
    });
  });

  describe('Phase 3 HTTP Integration — BI Endpoints, Health Secret Guard, Export Alias & RBAC', () => {
    let serverCtx;
    let analyticsRepo;
    let adminToken;
    let userToken;

    before(async () => {
      const pw = await hashPassword('Phase3SecureP@ss123!');
      const adminUser = new User({ id: 'p3-adm-1', email: 'p3adm@test.local', password: pw, role: 'ADMIN', status: 'ACTIVE', balance: 0 });
      const normalUser = new User({ id: 'p3-usr-1', email: 'p3usr@test.local', password: pw, role: 'USER', status: 'ACTIVE', balance: 100000 });
      analyticsRepo = MockFactory.createMockAnalyticsRepo({
        overview: { revenueTotal: 500000, cashTotal: 500000 },
        revenueSeries: [{ bucket: '2026-11-26', topupCash: 500000, topupBonus: 0, rental: 0, renewal: 0, refund: 0, adminCredit: 0, adminDebit: 0, netRevenue: 500000 }]
      });

      const settingRepo = MockFactory.createMockSettingRepo({
        payos_client_id: 'SECRET_CLIENT_ID_999',
        payos_api_key: 'SECRET_PAYOS_API_KEY_999',
        payos_checksum_key: 'SECRET_PAYOS_CHK_999',
        proxy_vn_api_key: 'SECRET_PROXYVN_KEY_999'
      });

      const proxyVnApiClient = {
        enabled: true,
        apiKey: 'SECRET_PROXYVN_KEY_999',
        baseUrl: 'https://proxy.vn/apiv2',
        defaultCategory: 'DatacenterA',
        defaultType: 'SOCKS5'
      };

      const payOsService = {
        ...MockFactory.createMockPayOsService('SECRET_PAYOS_CHK_999'),
        getConfig() {
          return {
            enabled: true,
            clientId: 'SECRET_CLIENT_ID_999',
            apiKey: 'SECRET_PAYOS_API_KEY_999',
            checksumKey: 'SECRET_PAYOS_CHK_999',
            bankName: 'MBBank'
          };
        }
      };

      serverCtx = await createTestServer({
        settingRepo,
        analyticsRepo,
        proxyVnApiClient,
        payOsService,
        emailService: MockFactory.createMockEmailService()
      });

      await serverCtx.mocks.userRepo.save(adminUser);
      await serverCtx.mocks.userRepo.save(normalUser);
      await serverCtx.mocks.accountRepo.save(new Account({ id: 'p3-acc-1', userId: normalUser.id, username: 'p3_bot', rentalPlan: 'UPXU' }));
      await serverCtx.mocks.transactionRepo.save(new Transaction({
        id: 'p3-tx-1', userId: normalUser.id, type: 'TOPUP', amount: 500000, cashAmount: 500000, status: 'SUCCESS', description: '=HYPERLINK("http://evil")'
      }));

      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(normalUser);
    });

    after(async () => {
      http.globalAgent.destroy();
      if (serverCtx) await serverCtx.stop();
    });

    it('enforces RBAC (401/403), cache hit (0 queries), ?refresh=true bypass, and 400 validation across BI endpoints', async () => {
      const rUnauth = await serverCtx.get('/api/admin/bi/overview');
      assert.equal(rUnauth.status, 401);

      const rUser = await serverCtx.get('/api/admin/bi/overview', { Authorization: `Bearer ${userToken}` });
      assert.equal(rUser.status, 403);

      analyticsRepo.resetQueryCount();
      const r1 = await serverCtx.get('/api/admin/bi/overview?from=2026-11-01&to=2026-11-30', { Authorization: `Bearer ${adminToken}` });
      assert.equal(r1.status, 200);
      assert.equal(analyticsRepo.queryCount, 1);

      const r2 = await serverCtx.get('/api/admin/bi/overview?from=2026-11-01&to=2026-11-30', { Authorization: `Bearer ${adminToken}` });
      assert.equal(r2.status, 200);
      assert.equal(analyticsRepo.queryCount, 1);

      const r3 = await serverCtx.get('/api/admin/bi/overview?from=2026-11-01&to=2026-11-30&refresh=true', { Authorization: `Bearer ${adminToken}` });
      assert.equal(r3.status, 200);
      assert.equal(analyticsRepo.queryCount, 2);

      const rBadGran = await serverCtx.get('/api/admin/bi/revenue?granularity=minute', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rBadGran.status, 400);

      const rBadDate = await serverCtx.get('/api/admin/bi/revenue?from=2026-02-31', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rBadDate.status, 400);
    });

    it('GET /api/admin/integrations-health returns sanitized subsystem statuses with zero secret leakage', async () => {
      const res = await serverCtx.get('/api/admin/integrations-health', { Authorization: `Bearer ${adminToken}` });
      assert.equal(res.status, 200);
      const d = res.json.data;
      for (const k of ['mysql', 'payos', 'proxyVn', 'smtp', 'sse', 'botEngine', 'checkedAt']) {
        assert.notEqual(d[k], undefined, `Missing ${k}`);
      }
      const raw = JSON.stringify(res.json);
      for (const secret of ['SECRET_CLIENT_ID_999', 'SECRET_PAYOS_API_KEY_999', 'SECRET_PAYOS_CHK_999', 'SECRET_PROXYVN_KEY_999']) {
        assert.ok(!raw.includes(secret), `Secret leaked in integrations-health: ${secret}`);
      }
    });

    it('supports both /api/admin/exports/:dataset and /api/admin/bi/export?dataset=... and validates before headers', async () => {
      const r1 = await requestRaw(serverCtx.baseUrl, '/api/admin/exports/transactions?format=csv', { Authorization: `Bearer ${adminToken}` });
      assert.equal(r1.status, 200);
      assert.ok(String(r1.headers['content-type']).includes('text/csv'));
      assert.deepEqual(Array.from(r1.buffer.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
      assert.ok(r1.text.includes("'=HYPERLINK"));

      const r2 = await requestRaw(serverCtx.baseUrl, '/api/admin/bi/export?dataset=users&format=csv', { Authorization: `Bearer ${adminToken}` });
      assert.equal(r2.status, 200);
      assert.deepEqual(Array.from(r2.buffer.subarray(0, 3)), [0xef, 0xbb, 0xbf]);
      assert.ok(!r2.text.includes('Phase3SecureP@ss123!'));

      const rBad = await serverCtx.get('/api/admin/exports/invalid-ds?format=csv', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rBad.status, 400);
      assert.equal(rBad.json.success, false);
    });

    it('preserves sub-day ISO range precision, isolates same-day cache keys, and rejects empty granularity', async () => {
      const receivedArgs = [];
      const spyCache = new InMemoryAnalyticsCache({ defaultTtlMs: 60000, maxEntries: 50 });
      try {
        const spyRepo = {
          async getOverview(args) {
            receivedArgs.push(args);
            return { revenueTotal: receivedArgs.length * 100 };
          }
        };
        const svc = new BiAnalyticsService({ analyticsRepo: spyRepo, analyticsCache: spyCache });

        const rA = await svc.getOverview({ from: '2026-11-25T01:00:00Z', to: '2026-11-25T02:00:00Z' });
        const rB = await svc.getOverview({ from: '2026-11-25T10:00:00Z', to: '2026-11-25T12:00:00Z' });
        assert.equal(receivedArgs.length, 2);
        assert.equal(rA.revenueTotal, 100);
        assert.equal(rB.revenueTotal, 200);
        assert.equal(receivedArgs[0].from, '2026-11-25T01:00:00.000Z');
        assert.equal(receivedArgs[1].from, '2026-11-25T10:00:00.000Z');

        // Date-only still keeps YYYY-MM-DD keys
        const dateRange = DateTimeUtil.parseUtc7Range({ from: '2026-11-25', to: '2026-11-25' });
        assert.equal(dateRange.fromParam, '2026-11-25');
        assert.equal(dateRange.toParam, '2026-11-25');
      } finally {
        spyCache.destroy();
      }

      // MySqlAnalyticsRepository binds exact 1ms ISO bounds without 48h expansion
      const sqlParams = [];
      const exactRepo = new MySqlAnalyticsRepository({
        async query(sqlStr, params = []) {
          sqlParams.push({ sql: sqlStr, params });
          return [[], []];
        }
      });
      await exactRepo.getOverview({ from: '2026-11-25T16:59:59.999Z', to: '2026-11-25T17:00:00.000Z' });
      assert.equal(sqlParams[0].params[0].toISOString(), '2026-11-25T16:59:59.999Z');
      assert.equal(sqlParams[0].params[1].toISOString(), '2026-11-25T17:00:00.000Z');

      // Empty granularity='' rejected with 400; omitted defaults to 'day' with 200
      const rEmptyRev = await serverCtx.get('/api/admin/bi/revenue?granularity=', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rEmptyRev.status, 400);
      const rSpaceRev = await serverCtx.get('/api/admin/bi/revenue?granularity=%20%20', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rSpaceRev.status, 400);
      const rEmptyExport = await serverCtx.get('/api/admin/exports/revenue?format=csv&granularity=', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rEmptyExport.status, 400);
      const rEmptyAlias = await serverCtx.get('/api/admin/bi/export?dataset=revenue&format=csv&granularity=', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rEmptyAlias.status, 400);

      const rDefaultRev = await serverCtx.get('/api/admin/bi/revenue', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rDefaultRev.status, 200);
      assert.equal(rDefaultRev.json.data.granularity, 'day');
    });

    it('ExportReportUseCase fallback _filterInMemory filters by type and exact sub-day ISO bounds', async () => {
      const txRepo = MockFactory.createMockTransactionRepo();
      await txRepo.save(new Transaction({
        id: 'exp-tx-1', userId: 'u1', type: 'TOPUP', amount: 50000, status: 'SUCCESS',
        createdAt: new Date('2026-11-25T01:30:00.000Z')
      }));
      await txRepo.save(new Transaction({
        id: 'exp-tx-2', userId: 'u1', type: 'RENTAL', amount: -30000, status: 'SUCCESS',
        createdAt: new Date('2026-11-25T01:45:00.000Z')
      }));
      await txRepo.save(new Transaction({
        id: 'exp-tx-3', userId: 'u1', type: 'TOPUP', amount: 70000, status: 'SUCCESS',
        createdAt: new Date('2026-11-25T10:30:00.000Z')
      }));

      const uc = new ExportReportUseCase({
        analyticsRepo: null,
        transactionRepo: txRepo,
        csvFormatter: new CsvFormatter()
      });

      const resType = await uc.prepareExport({ dataset: 'transactions', type: 'TOPUP' });
      const chunks1 = [];
      for await (const c of resType.stream) chunks1.push(c);
      const csv1 = Buffer.concat(chunks1).toString('utf8');
      assert.ok(csv1.includes('exp-tx-1'));
      assert.ok(csv1.includes('exp-tx-3'));
      assert.ok(!csv1.includes('exp-tx-2'), 'RENTAL row must be excluded when type=TOPUP');

      const resWindow = await uc.prepareExport({
        dataset: 'transactions',
        from: '2026-11-25T01:00:00Z',
        to: '2026-11-25T02:00:00Z',
        type: 'TOPUP'
      });
      const chunks2 = [];
      for await (const c of resWindow.stream) chunks2.push(c);
      const csv2 = Buffer.concat(chunks2).toString('utf8');
      assert.ok(csv2.includes('exp-tx-1'));
      assert.ok(!csv2.includes('exp-tx-3'), '10:30Z row must be excluded from 01:00Z..02:00Z window');
    });

    it('getIntegrationsHealth sanitizes MySQL errors and isolates null/throwing probes without crashing', async () => {
      const crashCtx = await createTestServer({
        dbPool: {
          async testConnection() {
            throw new Error('Access denied for user root:SECRET_DB_PASS_123@10.0.0.9');
          }
        },
        payOsService: {
          getConfig() { return null; }
        },
        emailService: {
          isTransporterReady() { throw new Error('SMTP_SECRET_CRASH'); }
        },
        sseEventBus: {
          getClientCount() { throw new Error('SSE_CRASH'); }
        },
        multiBotManager: {
          getAllStatuses() { throw new Error('BOT_ENGINE_CRASH'); }
        }
      });
      try {
        const pw = await hashPassword('HealthProbeP@ss123!');
        const adm = new User({ id: 'hp-adm-1', email: 'hpadm@test.local', password: pw, role: 'ADMIN', status: 'ACTIVE' });
        await crashCtx.mocks.userRepo.save(adm);
        const token = crashCtx.createAuthToken(adm);

        const res1 = await crashCtx.get('/api/admin/integrations-health', { Authorization: `Bearer ${token}` });
        assert.equal(res1.status, 200);
        const raw1 = JSON.stringify(res1.json);
        assert.ok(!raw1.includes('SECRET_DB_PASS_123'));
        assert.ok(!raw1.includes('10.0.0.9'));
        assert.equal(res1.json.data.mysql.status, 'DOWN');
        assert.equal(res1.json.data.mysql.ok, false);
        assert.equal(res1.json.data.mysql.message, 'MySQL connection failed');
        assert.equal(res1.json.data.smtp.status, 'DOWN');
        assert.equal(res1.json.data.smtp.ok, false);
        assert.equal(res1.json.data.sse.status, 'DOWN');
        assert.equal(res1.json.data.sse.ok, false);
        assert.equal(res1.json.data.botEngine.status, 'DOWN');
        assert.equal(res1.json.data.botEngine.ok, false);

        // Also verify throwing payOsService.getConfig() and non-throwing failed dbPool message
        const svcThrow = new BiAnalyticsService({
          analyticsRepo: MockFactory.createMockAnalyticsRepo(),
          dbPool: { async testConnection() { return { ok: false, message: 'Host SECRET_HOST_99 blocked' }; } },
          payOsService: { getConfig() { throw new Error('PAYOS_SECRET_CRASH'); } }
        });
        const health2 = await svcThrow.getIntegrationsHealth();
        assert.equal(health2.mysql.message, 'MySQL connection failed');
        assert.ok(!JSON.stringify(health2).includes('SECRET_HOST_99'));
        assert.equal(health2.payos.status, 'DOWN');
        assert.equal(health2.payos.ok, false);
      } finally {
        await crashCtx.stop();
      }
    });
  });

  describe('Clean Architecture & File-Size Compliance (M3)', () => {
    it('enforces zero SQL keywords in Application Layer and < 220 lines per new M3 file', () => {
      const appFiles = [
        'src/application/services/InMemoryAnalyticsCache.js',
        'src/application/services/BiAnalyticsService.js',
        'src/application/use-cases/admin/GetBiOverviewUseCase.js',
        'src/application/use-cases/admin/GetBiAnalyticsUseCase.js',
        'src/application/use-cases/admin/ExportReportUseCase.js'
      ];
      const allM3Files = [
        ...appFiles,
        'src/interfaces/http/controllers/AdminBiController.js',
        'src/interfaces/http/routes/adminBiRoutes.js',
        'src/infrastructure/export/CsvFormatter.js'
      ];

      for (const rel of appFiles) {
        const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
        for (const kw of ['SELECT ', 'FROM ', 'JOIN ', 'GROUP BY', 'INSERT INTO', 'DELETE FROM', 'UPDATE ']) {
          assert.ok(!src.toUpperCase().includes(kw), `${rel} must not contain SQL keyword: ${kw}`);
        }
      }

      for (const rel of allM3Files) {
        const lines = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8').split(/\r?\n/).length;
        assert.ok(lines < 220, `${rel} exceeds 220 lines (${lines})`);
      }

      // ExportReportUseCase constructor sanity check
      assert.equal(typeof ExportReportUseCase, 'function');
    });
  });
});

describe('Phase 4 (M4): Admin Management, 409 Delete Guards, 6 Config Fixes & Clean Architecture', () => {
  const UserResponseDto = require('../src/application/dtos/auth/UserResponseDto');
  const Voucher = require('../src/domain/entities/Voucher');
  const ManageRentalAllocationsUseCase = require('../src/application/use-cases/admin/ManageRentalAllocationsUseCase');
  const AdminRentalManagementUseCase = require('../src/application/use-cases/admin/AdminRentalManagementUseCase');
  const AdminTransactionUseCase = require('../src/application/use-cases/admin/AdminTransactionUseCase');
  const AdminUserManagementUseCase = require('../src/application/use-cases/admin/AdminUserManagementUseCase');
  const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');
  const AccountService = require('../src/application/services/AccountService');
  const FileProfileService = require('../src/application/services/FileProfileService');
  const MySqlVoucherRepository = require('../src/infrastructure/persistence/mysql/MySqlVoucherRepository');

  it('T4.1a — UserResponseDto includes numeric balance and lastLoginAt without password', () => {
    const dto1 = new UserResponseDto({
      id: 'u1',
      email: 'u1@test.local',
      phone: '0900000001',
      role: 'USER',
      status: 'ACTIVE',
      balance: 125000,
      lastLoginAt: '2026-11-28T10:00:00.000Z',
      createdAt: '2026-11-28T09:00:00.000Z',
      password: 'hashed-secret-never-exposed'
    });
    assert.equal(dto1.balance, 125000);
    assert.equal(dto1.lastLoginAt, '2026-11-28T10:00:00.000Z');
    assert.equal(dto1.password, undefined);

    const dto2 = new UserResponseDto({ id: 'u2', email: 'u2@test.local', balance: 0 });
    assert.equal(dto2.balance, 0);
    assert.equal(dto2.lastLoginAt, null);
  });

  it('T4.1b — AdminUserManagementUseCase works with MockFactory fallback (list, detail, status+stopRunningBots, role, revoke)', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'adm-1', email: 'adm@test.local', password: 'h', role: 'ADMIN', status: 'ACTIVE', balance: 0 }),
      new User({ id: 'usr-1', email: 'usr@test.local', password: 'h', role: 'USER', status: 'ACTIVE', balance: 50000 })
    ]);
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'a-1', userId: 'usr-1', username: 'bot_1', rentalPlan: 'UPXU', rentalExpiresAt: new Date(Date.now() + 86400000) })
    ]);
    const transactionRepo = MockFactory.createMockTransactionRepo();
    const refreshTokenRepo = MockFactory.createMockRefreshTokenRepo();
    const multiBotManager = MockFactory.createMockMultiBotManager(accountRepo);
    await multiBotManager.startAccount('a-1');
    const auditLogRepo = MockFactory.createMockAuditLogRepo();

    const uc = new AdminUserManagementUseCase({
      userRepo,
      accountRepo,
      transactionRepo,
      refreshTokenRepo,
      multiBotManager,
      auditLogService: { async log(e) { return auditLogRepo.save(e); } }
    });

    const listed = await uc.listUsers({ page: 1, limit: 10, role: 'USER', status: 'ACTIVE', search: 'usr@' });
    assert.equal(listed.total, 1);
    assert.equal(listed.items[0].role, 'USER');
    assert.equal(listed.items[0].balance, 50000);
    assert.equal(listed.items[0].password, undefined);

    const detail = await uc.getUserDetail('usr-1');
    assert.equal(detail.user.id, 'usr-1');
    assert.equal(detail.accounts.length, 1);
    assert.equal(detail.stats.runningBots, 1);

    const banned = await uc.updateStatus({ userId: 'usr-1', status: 'BANNED', stopRunningBots: true, reason: 'Abuse' });
    assert.equal(banned.stoppedBotsCount, 1);
    assert.equal(multiBotManager.isAccountRunning('a-1'), false);

    const promoted = await uc.updateRole({ userId: 'usr-1', role: 'ADMIN', reason: 'Promote' });
    assert.equal(promoted.user.role, 'ADMIN');

    const revoked = await uc.revokeSessions({ userId: 'usr-1', reason: 'Security' });
    assert.equal(revoked.revoked, true);
    assert.equal((await userRepo.findById('usr-1')).tokenVersion, 2);
    assert.equal(auditLogRepo.logs.length, 3);
  });

  it('T4.2 — AdminTransactionUseCase computes summary on fallback & reconciles PayOS order idempotently', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-tx-1', email: 'utx@test.local', password: 'h', balance: 10000 })
    ]);
    const txRepo = MockFactory.createMockTransactionRepo();
    await txRepo.save(new Transaction({
      id: 'tx-p1',
      userId: 'u-tx-1',
      orderCode: 777001,
      type: 'TOPUP',
      amount: 52500,
      cashAmount: 50000,
      bonusAmount: 2500,
      status: 'PENDING'
    }));
    const payOsService = {
      async getPaymentLinkInformation(orderCode) {
        return { orderCode: Number(orderCode), status: 'PAID', amount: 50000 };
      }
    };
    const emitted = [];
    const uc = new AdminTransactionUseCase({
      transactionRepo: txRepo,
      userRepo,
      payOsService,
      transactionManager: MockFactory.createMockTransactionManager(),
      sseEventBus: { broadcast: (ev, data) => emitted.push({ ev, data }) }
    });

    const r1 = await uc.reconcilePayos({ orderCode: 777001 });
    assert.equal(r1.reconciled, true);
    assert.equal((await userRepo.findById('u-tx-1')).balance, 62500);
    assert.equal(emitted.length, 1);

    // Second reconcile must be a no-op (reconciled: false)
    const r2 = await uc.reconcilePayos({ orderCode: 777001 });
    assert.equal(r2.reconciled, false);
    assert.equal((await userRepo.findById('u-tx-1')).balance, 62500);

    const list = await uc.listTransactions({ page: 1, limit: 10, userId: 'u-tx-1' });
    assert.equal(list.total, 1);
    assert.equal(list.items[0].userEmail, 'utx@test.local');
    assert.equal(list.summary.successCount, 1);
  });

  it('T4.3 — AdminRentalManagementUseCase supports all 4 force-cancel modes (NO_REFUND, PRO_RATA, FULL_REFUND, CUSTOM) & extend', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-rent-1', email: 'urent@test.local', password: 'h', balance: 0 })
    ]);
    const now = Date.now();
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'acc-nr', userId: 'u-rent-1', username: 'nr_bot', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) }),
      new Account({ id: 'acc-pr', userId: 'u-rent-1', username: 'pr_bot', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) }),
      new Account({ id: 'acc-fr', userId: 'u-rent-1', username: 'fr_bot', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) }),
      new Account({ id: 'acc-cu', userId: 'u-rent-1', username: 'cu_bot', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) })
    ]);
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_allocation_rules: JSON.stringify({ cancellationFeePercent: 10 })
    });
    const settingParsed = {
      async get(k) {
        const raw = await settingRepo.get(k);
        try { return JSON.parse(raw); } catch (e) { return raw; }
      }
    };
    const uc = new AdminRentalManagementUseCase({
      accountRepo,
      userRepo,
      transactionRepo: txRepo,
      settingRepo: settingParsed,
      multiBotManager: MockFactory.createMockMultiBotManager(accountRepo),
      transactionManager: MockFactory.createMockTransactionManager()
    });

    const nr = await uc.forceCancelRental({ accountId: 'acc-nr', mode: 'NO_REFUND', reason: 'No refund' });
    assert.equal(nr.refundAmount, 0);
    assert.equal(nr.refundTransaction, null);

    const pr = await uc.forceCancelRental({ accountId: 'acc-pr', mode: 'PRO_RATA', applyCancellationFee: true, reason: 'Pro rata' });
    assert.ok(pr.refundAmount >= 26000 && pr.refundAmount <= 28000);

    const fr = await uc.forceCancelRental({ accountId: 'acc-fr', mode: 'FULL_REFUND', reason: 'Full refund' });
    assert.ok(fr.refundAmount >= 29500 && fr.refundAmount <= 30500);

    const cu = await uc.forceCancelRental({ accountId: 'acc-cu', refundAmount: 12000, reason: 'Custom' });
    assert.equal(cu.mode, 'CUSTOM');
    assert.equal(cu.refundAmount, 12000);

    const listCancelled = await uc.listRentals({ status: 'CANCELLED' });
    assert.equal(listCancelled.total, 4);
  });

  it('T4.4a — Account.calculateRefundAmount & ManageRentalAllocationsUseCase preserve 0 values via ?? and strip payosConfig secrets', async () => {
    const freeAcc = new Account({
      id: 'acc-zero',
      userId: 'u1',
      username: 'free_bot',
      rentalPlan: 'UPXU',
      effectivePriceMonth: 0,
      rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
    });
    assert.equal(freeAcc.calculateRefundAmount(), 0);

    const store = new Map();
    const settingRepo = {
      async get(k) { return store.has(k) ? JSON.parse(store.get(k)) : null; },
      async set(k, v) { store.set(k, JSON.stringify(v)); return v; }
    };
    const voucherRepo = MockFactory.createMockVoucherRepo();
    const fileRepo = MockFactory.createMockFileRepo([{ id: 'file_1', name: 'F1', modType: 'UPXU', maxAccounts: 6 }]);
    const proxyRepo = MockFactory.createMockProxyRepo();
    const auditLogRepo = MockFactory.createMockAuditLogRepo();
    const auditLogService = { async log(e) { return auditLogRepo.save(e); } };

    const manageUc = new ManageRentalAllocationsUseCase(settingRepo, voucherRepo, fileRepo, proxyRepo, null, auditLogService);
    const savedRules = await manageUc.updateAllocationRules({
      plans: { UPXU: { priceMonth: 0, defaultFileId: 'file_1' } },
      cancellationFeePercent: 0,
      minHoldHours: 0,
      topupBonusTiers: [],
      payosConfig: { enabled: true, clientId: 'CID_RAW', apiKey: 'API_RAW', checksumKey: 'CHK_RAW' }
    });
    assert.equal(savedRules.plans.UPXU.priceMonth, 0);
    assert.equal(savedRules.cancellationFeePercent, 0);
    assert.equal(savedRules.minHoldHours, 0);
    assert.ok(!JSON.stringify(store.get('rental_allocation_rules')).includes('API_RAW'));
    assert.ok(!JSON.stringify(auditLogRepo.logs).includes('CHK_RAW'));

    const billingUc = new BillingUseCase(
      MockFactory.createMockUserRepo(),
      MockFactory.createMockTransactionRepo(),
      voucherRepo,
      settingRepo,
      null,
      null,
      null,
      null,
      auditLogService
    );
    await billingUc.updateTopupSettings({ minAmount: 25000, presets: [25000, 50000], bonusTiers: [] }, { actorId: 'adm-1' });
    const cfg = await manageUc.getAllocationConfig();
    assert.equal(cfg.rules.minTopupAmount, 25000);
    assert.equal(cfg.rules.cancellationFeePercent, 0);
    assert.equal(cfg.rules.minHoldHours, 0);
    assert.equal(auditLogRepo.logs.some(l => l.action === 'TOPUP_SETTINGS_UPDATED'), true);

    // Voucher soft-archive prevents re-creation & reuse
    await voucherRepo.save(new Voucher({ code: 'ARCH1', discountPercent: 10, usedCount: 2, maxUses: 10, isActive: true }));
    const delRes = await manageUc.deleteVoucher('ARCH1');
    assert.equal(delRes.archived, true);
    await assert.rejects(() => manageUc.createVoucher({ code: 'ARCH1', discountPercent: 15 }), /lưu trữ|tồn tại/);
  });

  it('T4.4b — 409 Conflict guards on AccountService.deleteAccount & FileProfileService.deleteFile + MySqlVoucherRepository.softArchive', async () => {
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'acc-run', username: 'running_bot', fileId: 'file_2' }),
      new Account({ id: 'acc-rent', userId: 'u1', username: 'rent_bot', fileId: 'file_2', rentalExpiresAt: new Date(Date.now() + 86400000) })
    ]);
    const fileRepo = MockFactory.createMockFileRepo([
      { id: 'file_1', name: 'F1', modType: 'UPXU', maxAccounts: 6 },
      { id: 'file_2', name: 'F2', modType: 'UPXU', maxAccounts: 6 }
    ]);
    const settingRepo = {
      async get(k) {
        if (k === 'rental_allocation_rules') return { plans: { UPXU: { defaultFileId: 'file_2' } } };
        return null;
      },
      async set() {}
    };
    const mbm = MockFactory.createMockMultiBotManager(accountRepo);
    await mbm.startAccount('acc-run');

    const accSvc = new AccountService(accountRepo, fileRepo, MockFactory.createMockProxyRepo(), settingRepo, mbm);
    await assert.rejects(() => accSvc.deleteAccount('acc-run'), (e) => e.statusCode === 409);
    assert.equal(mbm.isAccountRunning('acc-run'), true);
    await assert.rejects(() => accSvc.deleteAccount('acc-rent'), (e) => e.statusCode === 409);

    const fileSvc = new FileProfileService(fileRepo, accountRepo, settingRepo, mbm, MockFactory.createMockTransactionManager());
    await assert.rejects(() => fileSvc.deleteFile('file_2'), (e) => e.statusCode === 409);

    // MySqlVoucherRepository.softArchive unit check via mock DrizzleDb
    let capturedSet = null;
    const voucherRepo = new MySqlVoucherRepository(null, {
      getDb() {
        return {
          update() {
            return {
              set(vals) {
                capturedSet = vals;
                return { where: async () => ([{ affectedRows: 1 }]) };
              }
            };
          }
        };
      }
    });
    const archived = await voucherRepo.softArchive('used10');
    assert.equal(archived, true);
    assert.equal(capturedSet.isActive, false);
    assert.ok(capturedSet.deletedAt instanceof Date);
  });

  it('T4.5 — Remediation Regressions: Voucher NaN, PayOS underpayment 409, defaultFileId empty/null, CUSTOM null refund, SystemController string rules & float/key/re-archive', async () => {
    const CancelSlotUseCase = require('../src/application/use-cases/rental/CancelSlotUseCase');
    const SystemController = require('../src/interfaces/http/controllers/SystemController');

    // 1. Voucher NaN / non-numeric rejection on create & update without corrupting existing voucher
    const vRepo = MockFactory.createMockVoucherRepo();
    const sStore = new Map();
    const sRepo = {
      async get(k) { return sStore.has(k) ? JSON.parse(sStore.get(k)) : null; },
      async set(k, v) { sStore.set(k, JSON.stringify(v)); return v; }
    };
    const fRepo = MockFactory.createMockFileRepo([
      { id: 'file_1', name: 'F1', modType: 'UPXU', maxAccounts: 6 },
      { id: 'file_2', name: 'F2', modType: 'UPXU', maxAccounts: 6 }
    ]);
    const manageUc = new ManageRentalAllocationsUseCase(sRepo, vRepo, fRepo, MockFactory.createMockProxyRepo());

    for (const badPayload of [
      { code: 'BAD1', discountPercent: 'abc' },
      { code: 'BAD2', discountPercent: Infinity },
      { code: 'BAD3', discountPercent: true },
      { code: 'BAD4', discountPercent: null },
      { code: 'BAD5', discountAmount: 'xyz' },
      { code: 'BAD6', discountPercent: 10, maxDiscount: 'abc' },
      { code: 'BAD7', discountPercent: 10, minOrderAmount: false },
      { code: 'BAD8', discountPercent: 10, maxUses: 'abc' },
      { code: 'BAD9', discountPercent: 10, maxUses: 0 },
      { code: 'BAD10', discountPercent: 10, maxUsesPerUser: 'abc' }
    ]) {
      await assert.rejects(() => manageUc.createVoucher(badPayload), (e) => e.statusCode === 400);
    }

    const okVoucher = await manageUc.createVoucher({ code: 'OK10', discountPercent: 10 });
    assert.equal(okVoucher.maxUses, 100);
    assert.equal(okVoucher.maxUsesPerUser, 1);

    await assert.rejects(() => manageUc.updateVoucher('OK10', { discountPercent: 'abc' }), (e) => e.statusCode === 400);
    await assert.rejects(() => manageUc.updateVoucher('OK10', { maxUses: null }), (e) => e.statusCode === 400);
    assert.equal((await vRepo.findByCode('OK10')).discountPercent, 10);

    // 2. Partial gateway payment underpayment throws 409 ConflictException & never credits user
    const txUserRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-under', email: 'under@test.local', password: 'h', balance: 0 })
    ]);
    const txRepoUnder = MockFactory.createMockTransactionRepo();
    await txRepoUnder.save(new Transaction({
      id: 'tx-under-1', userId: 'u-under', orderCode: 888001, type: 'TOPUP',
      amount: 50000, cashAmount: 50000, bonusAmount: 0, status: 'PENDING'
    }));
    await txRepoUnder.save(new Transaction({
      id: 'tx-under-2', userId: 'u-under', orderCode: 888002, type: 'TOPUP',
      amount: 50000, status: 'PENDING'
    }));
    const txUcUnder = new AdminTransactionUseCase({
      transactionRepo: txRepoUnder,
      userRepo: txUserRepo,
      payOsService: { async getPaymentLinkInformation(oc) { return { orderCode: oc, status: 'PAID', amount: 10000 }; } },
      transactionManager: MockFactory.createMockTransactionManager()
    });
    await assert.rejects(() => txUcUnder.reconcilePayos({ orderCode: 888001 }), (e) => e.statusCode === 409);
    await assert.rejects(() => txUcUnder.reconcilePayos({ orderCode: 888002 }), (e) => e.statusCode === 409);
    assert.equal((await txUserRepo.findById('u-under')).balance, 0);
    assert.equal((await txRepoUnder.findByOrderCode(888001)).status, 'PENDING');

    // 3. defaultFileId "" / null / whitespace / non-string rejected with 400 & preserves existing defaultFileId
    await manageUc.updateAllocationRules({ plans: { UPXU: { priceMonth: 50000, defaultFileId: 'file_2' } } });
    for (const badFileId of ['', '   ', null, 123, true]) {
      await assert.rejects(
        () => manageUc.updateAllocationRules({ plans: { UPXU: { priceMonth: 55000, defaultFileId: badFileId } } }),
        (e) => e.statusCode === 400
      );
    }
    const partialSaved = await manageUc.updateAllocationRules({ plans: { UPXU: { priceMonth: 58000 } } });
    assert.equal(partialSaved.plans.UPXU.defaultFileId, 'file_2');
    assert.equal(partialSaved.plans.UPXU.priceMonth, 58000);

    // 4. forceCancelRental rejects null/""/boolean/missing refundAmount in CUSTOM mode, keeps { reason } -> NO_REFUND
    const fcAccRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'acc-fc-1', userId: 'u-under', username: 'fc_1', rentalPlan: 'UPXU', effectivePriceMonth: 50000, rentalExpiresAt: new Date(Date.now() + 86400000) }),
      new Account({ id: 'acc-fc-2', userId: 'u-under', username: 'fc_2', rentalPlan: 'UPXU', effectivePriceMonth: 50000, rentalExpiresAt: new Date(Date.now() + 86400000) })
    ]);
    const fcUc = new AdminRentalManagementUseCase({
      accountRepo: fcAccRepo, userRepo: txUserRepo, transactionRepo: txRepoUnder,
      multiBotManager: MockFactory.createMockMultiBotManager(fcAccRepo),
      transactionManager: MockFactory.createMockTransactionManager()
    });
    for (const badPayload of [
      { accountId: 'acc-fc-1', mode: 'CUSTOM', refundAmount: null, reason: 'Null custom' },
      { accountId: 'acc-fc-1', mode: 'CUSTOM', refundAmount: '', reason: 'Empty custom' },
      { accountId: 'acc-fc-1', mode: 'CUSTOM', refundAmount: true, reason: 'Bool custom' },
      { accountId: 'acc-fc-1', mode: 'CUSTOM', reason: 'Missing custom' },
      { accountId: 'acc-fc-1', refundAmount: null, reason: 'Null implicit' }
    ]) {
      await assert.rejects(() => fcUc.forceCancelRental(badPayload), (e) => e.statusCode === 400);
    }
    const defaultNoRefund = await fcUc.forceCancelRental({ accountId: 'acc-fc-2', reason: 'Default mode' });
    assert.equal(defaultNoRefund.mode, 'NO_REFUND');
    assert.equal(defaultNoRefund.refundAmount, 0);

    // 5. SystemController.getConfig strips payosConfig secrets even when rental_allocation_rules is string-encoded
    const sysCtrl = new SystemController({
      async getCompleteConfig() {
        return {
          password: 'pw',
          rental_allocation_rules: JSON.stringify({
            payosConfig: { enabled: true, clientId: 'STR_CID', apiKey: 'STR_API', checksumKey: 'STR_CHK' }
          })
        };
      }
    });
    let sysBody = null;
    await sysCtrl.getConfig({}, {}, (res, code, body) => { sysBody = body; });
    const rawSys = JSON.stringify(sysBody);
    assert.ok(!rawSys.includes('STR_CID') && !rawSys.includes('STR_API') && !rawSys.includes('STR_CHK'));

    // 6. Float cancellationFeePercent in CancelSlotUseCase, trimmed durationDiscounts keys, 404 on repeat deleteVoucher
    const cAccRepo = MockFactory.createMockAccountRepo([
      new Account({
        id: 'acc-float-1', userId: 'u-under', username: 'float_1', rentalPlan: 'UPXU',
        effectivePriceMonth: 60000, createdAt: new Date(Date.now() - 3 * 3600 * 1000),
        rentalExpiresAt: new Date(Date.now() + 15 * 86400 * 1000)
      })
    ]);
    const cancelUc = new CancelSlotUseCase({
      accountRepo: cAccRepo,
      userRepo: txUserRepo,
      transactionRepo: txRepoUnder,
      settingRepo: { async get(k) { return k === 'rental_allocation_rules' ? { cancellationFeePercent: 5.5, minHoldHours: 1 } : null; } }
    });
    const cancelRes = await cancelUc.execute('acc-float-1', 'u-under', 'USER');
    assert.equal(cancelRes.cancelFeePercent, 5.5);

    const discSaved = await manageUc.updateAllocationRules({ durationDiscounts: { ' 3 ': 15 } });
    assert.equal(discSaved.durationDiscounts['3'], 15);
    assert.equal(Object.prototype.hasOwnProperty.call(discSaved.durationDiscounts, ' 3 '), false);
    await assert.rejects(() => manageUc.updateAllocationRules({ durationDiscounts: { '3abc': 15 } }), (e) => e.statusCode === 400);

    await vRepo.save(new Voucher({ code: 'ARCH2', discountPercent: 10, usedCount: 1, maxUses: 5, isActive: true }));
    const firstDel = await manageUc.deleteVoucher('ARCH2');
    assert.equal(firstDel.archived, true);
    await assert.rejects(() => manageUc.deleteVoucher('ARCH2'), (e) => e.statusCode === 404);
  });

  it('T4.6 — BillingUseCase PayOS String/NaN Coercion Regression (verifyAndCompletePayOsOrder & handlePayOsWebhook)', async () => {
    const uRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-coerce-1', email: 'coerce1@test.local', password: 'h', balance: 0 }),
      new User({ id: 'u-coerce-2', email: 'coerce2@test.local', password: 'h', balance: 0 }),
      new User({ id: 'u-coerce-3', email: 'coerce3@test.local', password: 'h', balance: 0 })
    ]);
    let claimCalls = 0;
    const baseTxRepo = MockFactory.createMockTransactionRepo();
    const txRepo = {
      ...baseTxRepo,
      async claimPendingTransaction(id, updates, conn) {
        claimCalls += 1;
        return baseTxRepo.claimPendingTransaction(id, updates, conn);
      }
    };

    // Pending orders for string amount ("50000") & hostile amounts ("abc", NaN, null, booleans, objects, <= 0)
    await txRepo.save(new Transaction({
      id: 'tx-verify-str', userId: 'u-coerce-1', orderCode: 991001, type: 'TOPUP',
      amount: 52500, cashAmount: 50000, bonusAmount: 2500, status: 'PENDING'
    }));
    await txRepo.save(new Transaction({
      id: 'tx-verify-bad', userId: 'u-coerce-1', orderCode: 991002, type: 'TOPUP',
      amount: 52500, cashAmount: 50000, bonusAmount: 2500, status: 'PENDING'
    }));
    await txRepo.save(new Transaction({
      id: 'tx-hook-str', userId: 'u-coerce-2', orderCode: 991003, type: 'TOPUP',
      amount: 52500, cashAmount: 50000, bonusAmount: 2500, status: 'PENDING'
    }));
    await txRepo.save(new Transaction({
      id: 'tx-hook-bad', userId: 'u-coerce-2', orderCode: 991004, type: 'TOPUP',
      amount: 52500, cashAmount: 50000, bonusAmount: 2500, status: 'PENDING'
    }));
    // Legacy mock without cashAmount
    await txRepo.save({
      id: 'tx-legacy-no-cash', userId: 'u-coerce-3', orderCode: 991005, type: 'TOPUP',
      amount: 20000, status: 'PENDING'
    });

    let mockGatewayResponse = { orderCode: 991001, status: 'PAID', amount: '50000' };
    const payOsService = {
      async verifyWebhookSignature() { return true; },
      async getPaymentLinkInformation() { return mockGatewayResponse; }
    };

    const billingUc = new BillingUseCase(
      uRepo,
      txRepo,
      MockFactory.createMockVoucherRepo(),
      null,
      payOsService,
      null,
      MockFactory.createMockTransactionManager()
    );

    // 1. verifyAndCompletePayOsOrder with string "50000" -> credits 52500 (never "500002500")
    const verifyOk = await billingUc.verifyAndCompletePayOsOrder({ orderCode: 991001, userId: 'u-coerce-1' });
    assert.equal(verifyOk.isNewCredit, true);
    assert.equal(verifyOk.amount, 50000);
    assert.equal(verifyOk.finalCredit, 52500);
    assert.equal((await uRepo.findById('u-coerce-1')).balance, 52500);

    // 2. verifyAndCompletePayOsOrder rejects hostile/NaN/non-numeric amounts BEFORE claimPendingTransaction
    const claimsBeforeVerifyBad = claimCalls;
    for (const badAmount of ['abc', NaN, Infinity, -Infinity, null, undefined, true, false, '', '   ', {}, [50000], 0, -5000]) {
      mockGatewayResponse = { orderCode: 991002, status: 'PAID', amount: badAmount };
      await assert.rejects(
        () => billingUc.verifyAndCompletePayOsOrder({ orderCode: 991002, userId: 'u-coerce-1' }),
        (e) => e.statusCode === 400
      );
    }
    mockGatewayResponse = { orderCode: 991002, status: 'PAID', amount: 10000 };
    await assert.rejects(
      () => billingUc.verifyAndCompletePayOsOrder({ orderCode: 991002, userId: 'u-coerce-1' }),
      (e) => e.statusCode === 409
    );
    assert.equal(claimCalls, claimsBeforeVerifyBad);
    assert.equal((await txRepo.findByOrderCode(991002)).status, 'PENDING');
    assert.equal((await uRepo.findById('u-coerce-1')).balance, 52500);

    // 3. handlePayOsWebhook with string "50000" -> credits 52500 (never "500002500")
    const hookOk = await billingUc.handlePayOsWebhook({
      code: '00',
      data: { orderCode: 991003, amount: '50000' },
      signature: 'sig'
    });
    assert.equal(hookOk.success, true);
    assert.equal((await uRepo.findById('u-coerce-2')).balance, 52500);
    const settledHookTx = await txRepo.findByOrderCode(991003);
    assert.equal(settledHookTx.cashAmount, 50000);
    assert.equal(settledHookTx.amount, 52500);

    // 4. handlePayOsWebhook rejects hostile/NaN/non-numeric amounts BEFORE claimPendingTransaction
    const claimsBeforeHookBad = claimCalls;
    for (const badAmount of ['abc', NaN, Infinity, -Infinity, null, undefined, true, false, '', '   ', {}, [50000], 0, -5000]) {
      const resBad = await billingUc.handlePayOsWebhook({
        code: '00',
        data: { orderCode: 991004, amount: badAmount },
        signature: 'sig'
      });
      assert.equal(resBad.success, false);
    }
    assert.equal(claimCalls, claimsBeforeHookBad);
    assert.equal((await txRepo.findByOrderCode(991004)).status, 'PENDING');
    assert.equal((await uRepo.findById('u-coerce-2')).balance, 52500);

    // 5. Legacy mock without tx.cashAmount remains compatible
    mockGatewayResponse = { orderCode: 991005, status: 'PAID', amount: 20000 };
    const legacyRes = await billingUc.verifyAndCompletePayOsOrder({ orderCode: 991005, userId: 'u-coerce-3' });
    assert.equal(legacyRes.isNewCredit, true);
    assert.equal(legacyRes.finalCredit, 20000);
    assert.equal((await uRepo.findById('u-coerce-3')).balance, 20000);
  });

  it('Clean Architecture & File-Size Compliance (M4)', () => {
    const appFiles = [
      'src/application/services/RentalAllocationConfigValidator.js',
      'src/application/use-cases/admin/ManageRentalAllocationsUseCase.js',
      'src/application/use-cases/admin/AdminUserManagementUseCase.js',
      'src/application/use-cases/admin/AdminTransactionUseCase.js',
      'src/application/use-cases/admin/AdminRentalManagementUseCase.js',
      'src/application/use-cases/rental/CancelSlotUseCase.js'
    ];
    const allM4SmallFiles = [
      ...appFiles,
      'src/domain/entities/Voucher.js',
      'src/domain/repositories/IVoucherRepository.js',
      'src/interfaces/http/controllers/AdminUserController.js',
      'src/interfaces/http/controllers/AdminBillingController.js',
      'src/interfaces/http/controllers/SystemController.js',
      'src/interfaces/http/routes/adminUserRoutes.js',
      'src/interfaces/http/routes/adminBillingRoutes.js'
    ];

    for (const rel of appFiles) {
      const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
      for (const kw of ['SELECT ', 'FROM ', 'JOIN ', 'GROUP BY', 'INSERT INTO', 'DELETE FROM', 'UPDATE ']) {
        const re = new RegExp(`\\b${kw.trim().replace(/\s+/g, '\\s+')}(?=\\s)`, 'i');
        assert.ok(!re.test(src), `${rel} must not contain SQL keyword: ${kw}`);
      }
    }
    for (const rel of allM4SmallFiles) {
      const lines = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8').split(/\r?\n/).length;
      assert.ok(lines < 220, `${rel} exceeds 220 lines (${lines})`);
    }
  });
});
