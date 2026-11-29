const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { createTestServer } = require('./helpers/testServer');
const MockFactory = require('./helpers/mockFactory');
const User = require('../src/domain/entities/User');
const Account = require('../src/domain/entities/Account');
const AuditLog = require('../src/domain/entities/AuditLog');
const ProxyMigrationLog = require('../src/domain/entities/ProxyMigrationLog');
const AuditLogService = require('../src/application/services/AuditLogService');
const MySqlAuditLogRepository = require('../src/infrastructure/persistence/mysql/MySqlAuditLogRepository');
const MySqlProxyMigrationLogRepository = require('../src/infrastructure/persistence/mysql/MySqlProxyMigrationLogRepository');
const MySqlDataQualityRepository = require('../src/infrastructure/persistence/mysql/MySqlDataQualityRepository');
const DataQualityService = require('../src/application/services/DataQualityService');
const RmsAuditService = require('../src/application/services/RmsAuditService');
const RmsWriter = require('../src/infrastructure/storage/RmsWriter');
const AccountService = require('../src/application/services/AccountService');
const ProxyService = require('../src/application/services/ProxyService');
const ProxyLifecycleCron = require('../src/application/services/ProxyLifecycleCron');
const RentSlotUseCase = require('../src/application/use-cases/rental/RentSlotUseCase');
const { hashPassword } = require('../src/infrastructure/security/EncryptionService');

describe('Phase 2: Audit Log, Proxy Migration Log, TX Atomicity & Data Quality', () => {
  describe('T2.1 — AuditLog Entity, Secret Redaction & Append-Only Repository', () => {
    it('recursively redacts secret keys while preserving IDs and has* boolean flags', async () => {
      const repo = MockFactory.createMockAuditLogRepo();
      const service = new AuditLogService(repo);

      await service.log({
        actorId: 'admin-1',
        actorEmail: 'admin@test.local',
        actorRole: 'ADMIN',
        action: 'CONFIG_SAVED',
        targetType: 'SYSTEM_SETTING',
        targetId: 'target-99',
        beforeState: {
          password: 'old-password-123',
          hasApiKey: true,
          tokenVersion: 3
        },
        afterState: {
          payosConfig: {
            clientId: 'cid-secret-1',
            apiKey: 'api-secret-2',
            checksumKey: 'chk-secret-3'
          },
          proxy_vn_api_key: 'proxyvn-secret-4',
          accessToken: 'jwt-access-5',
          refreshToken: 'jwt-refresh-6',
          nested: [{ token: 'nested-token-7', idempotencyKey: 'idem-keep-me' }]
        },
        metadata: {
          userId: 'user-keep-me',
          PASSWORD: 'UPPER_PASSWORD'
        }
      });

      assert.equal(repo.logs.length, 1);
      const saved = repo.logs[0];
      assert.equal(saved.actorId, 'admin-1');
      assert.equal(saved.targetId, 'target-99');
      assert.equal(saved.beforeState.hasApiKey, true);
      assert.equal(saved.beforeState.tokenVersion, 3);
      assert.equal(saved.beforeState.password, '[REDACTED]');

      const serialized = JSON.stringify(saved);
      for (const secret of [
        'old-password-123',
        'cid-secret-1',
        'api-secret-2',
        'chk-secret-3',
        'proxyvn-secret-4',
        'jwt-access-5',
        'jwt-refresh-6',
        'nested-token-7',
        'UPPER_PASSWORD'
      ]) {
        assert.ok(!serialized.includes(secret), `Expected secret [${secret}] to be redacted`);
      }
      assert.ok(serialized.includes('idem-keep-me'));
      assert.ok(serialized.includes('user-keep-me'));
    });

    it('MySqlAuditLogRepository is strictly append-only (no update/delete methods) and clamps limit 1..100', async () => {
      assert.equal(typeof MySqlAuditLogRepository.prototype.update, 'undefined');
      assert.equal(typeof MySqlAuditLogRepository.prototype.delete, 'undefined');
      assert.equal(typeof MySqlAuditLogRepository.prototype.save, 'function');
      assert.equal(typeof MySqlAuditLogRepository.prototype.query, 'function');

      const repo = MockFactory.createMockAuditLogRepo();
      const service = new AuditLogService(repo);
      const clamped = await service.query({ page: -3, limit: 9999 });
      assert.equal(clamped.page, 1);
      assert.equal(clamped.limit, 100);
    });
  });

  describe('T2.2 — ProxyMigrationLog (4 Sources), ProxyService.deleteProxy TX & ProxyController.getSystemConfig', () => {
    it('validates ProxyMigrationLog entity and MySqlProxyMigrationLogRepository contract', () => {
      const log = new ProxyMigrationLog({
        accountId: 'acc-1',
        fromProxyId: 'p-1',
        toProxyId: 'p-2',
        fromServerId: 0,
        toServerId: 1,
        isEmergency: false,
        reason: 'Test migration'
      });
      log.validate();
      const pub = log.toPublicJson();
      assert.equal(pub.accountId, 'acc-1');
      assert.equal(pub.fromProxyId, 'p-1');
      assert.equal(pub.toProxyId, 'p-2');
      assert.equal(typeof MySqlProxyMigrationLogRepository.prototype.save, 'function');
      assert.equal(typeof MySqlProxyMigrationLogRepository.prototype.query, 'function');
    });

    it('records migration logs from all 4 sources and rolls back deleteProxy cleanly on insufficient capacity', async () => {
      const accountRepo = MockFactory.createMockAccountRepo();
      accountRepo.unlinkProxy = async (proxyId) => {
        for (const a of accountRepo.accounts.values()) {
          if (a.proxyId === proxyId) a.proxyId = null;
        }
        return true;
      };
      const proxyRepo = MockFactory.createMockProxyRepo([
        { id: 'px-1', name: 'P1', host: '10.0.0.1', port: 1080, status: 'ACTIVE', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 20 * 86400 * 1000) },
        { id: 'px-2', name: 'P2', host: '10.0.0.2', port: 1080, status: 'ACTIVE', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 20 * 86400 * 1000) },
        { id: 'px-dying', name: 'Dying', host: '10.0.0.3', port: 1080, status: 'DRAINING', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 30 * 60 * 1000) }
      ]);
      proxyRepo.updateLifecycle = async (id, fields) => {
        const p = proxyRepo.proxies.get(id);
        if (p) Object.assign(p, fields);
        return true;
      };
      const fileRepo = MockFactory.createMockFileRepo();
      const settingRepo = MockFactory.createMockSettingRepo();
      const userRepo = MockFactory.createMockUserRepo([
        new User({ id: 'u-1', email: 'u1@test.local', password: 'x', balance: 500000 })
      ]);
      const transactionRepo = MockFactory.createMockTransactionRepo();
      const voucherRepo = MockFactory.createMockVoucherRepo();
      const txManager = MockFactory.createMockTransactionManager();
      const multiBotManager = MockFactory.createMockMultiBotManager(accountRepo);
      const migrationRepo = MockFactory.createMockProxyMigrationLogRepo();

      // Fill px-1 with 3 DK bots so switchServer on acc-sw (HM -> DK) must migrate to px-2
      for (let i = 1; i <= 3; i++) {
        await accountRepo.save(new Account({
          id: `dk-${i}`, userId: 'u-1', username: `dk_${i}`, serverId: 1, proxyId: 'px-1',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      await accountRepo.save(new Account({
        id: 'acc-sw', userId: 'u-1', username: 'sw_bot', serverId: 0, proxyId: 'px-1',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));

      // Source 1: AccountService.switchServer
      const accountService = new AccountService(accountRepo, fileRepo, proxyRepo, settingRepo, multiBotManager, userRepo, migrationRepo);
      await accountService.switchServer('acc-sw', 1);
      assert.equal((await accountRepo.findById('acc-sw')).proxyId, 'px-2');
      assert.ok(migrationRepo.logs.some((l) => l.accountId === 'acc-sw' && l.fromProxyId === 'px-1' && l.toProxyId === 'px-2'));

      // Source 2: ProxyLifecycleCron Phase 3 (no dbPool, uses proxyMigrationLogRepo)
      await accountRepo.save(new Account({
        id: 'acc-cron', userId: 'u-1', username: 'cron_bot', serverId: 0, proxyId: 'px-dying',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));
      const cron = new ProxyLifecycleCron({
        proxyRepo, accountRepo, multiBotManager, dbPool: null, settingRepo, proxyMigrationLogRepo: migrationRepo
      });
      await cron.runCycle();
      assert.ok(migrationRepo.logs.some((l) => l.accountId === 'acc-cron' && l.fromProxyId === 'px-dying'));

      // Source 3: ProxyService.deleteProxy atomicity (reject 400 with zero partial writes when full)
      await proxyRepo.save({ id: 'px-full-del', name: 'FullDel', host: '10.0.0.4', port: 1080, status: 'ACTIVE', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 10 * 86400 * 1000) });
      // Fill px-1 and px-2 HM slots (3 HM each)
      for (let i = 1; i <= 3; i++) {
        await accountRepo.save(new Account({ id: `hm1-${i}`, userId: 'u-1', username: `hm1_${i}`, serverId: 0, proxyId: 'px-1', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      }
      for (let i = 1; i <= 2; i++) {
        await accountRepo.save(new Account({ id: `hm2-${i}`, userId: 'u-1', username: `hm2_${i}`, serverId: 0, proxyId: 'px-2', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      }
      // px-full-del has 2 HM bots, px-2 only has 1 HM slot free -> 2nd bot stuck -> must abort BEFORE saving 1st bot!
      await accountRepo.save(new Account({ id: 'del-hm-1', userId: 'u-1', username: 'del_hm_1', serverId: 0, proxyId: 'px-full-del', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));
      await accountRepo.save(new Account({ id: 'del-hm-2', userId: 'u-1', username: 'del_hm_2', serverId: 0, proxyId: 'px-full-del', rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) }));

      const proxyService = new ProxyService(proxyRepo, accountRepo, multiBotManager, null, txManager, migrationRepo);
      await assert.rejects(() => proxyService.deleteProxy('px-full-del'), { statusCode: 400 });
      assert.equal((await accountRepo.findById('del-hm-1')).proxyId, 'px-full-del');
      assert.equal((await accountRepo.findById('del-hm-2')).proxyId, 'px-full-del');
      assert.ok(await proxyRepo.findById('px-full-del'));

      // Remove 2nd bot -> now deleteProxy succeeds and logs migration inside TX
      await accountRepo.delete('del-hm-2');
      await proxyService.deleteProxy('px-full-del');
      assert.equal(await proxyRepo.findById('px-full-del'), null);
      assert.equal((await accountRepo.findById('del-hm-1')).proxyId, 'px-2');
      assert.ok(migrationRepo.logs.some((l) => l.accountId === 'del-hm-1' && l.fromProxyId === 'px-full-del' && l.toProxyId === 'px-2'));

      // Source 4: RentSlotUseCase._moveAccountToProxy & renewSlot TX migration
      await proxyRepo.save({ id: 'px-drain-2', name: 'Drain2', host: '10.0.0.5', port: 1080, status: 'DRAINING', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 1 * 3600 * 1000) });
      await proxyRepo.save({ id: 'px-target-dk', name: 'TargetDK', host: '10.0.0.6', port: 1080, status: 'ACTIVE', isExpired: false, maxSlots: 6, expiresAt: new Date(Date.now() + 20 * 86400 * 1000) });
      const renewAcc = new Account({
        id: 'acc-renew-mig', userId: 'u-1', username: 'renew_mig', serverId: 1, proxyId: 'px-drain-2',
        rentalPlan: 'UPXU', rentalExpiresAt: new Date(Date.now() + 5 * 86400 * 1000)
      });
      await accountRepo.save(renewAcc);

      const mockAllocEngine = {
        async getAllocationRules() {
          return { plans: { UPXU: { name: 'UPXU', priceMonth: 50000 } }, durationDiscounts: { 1: 0 } };
        },
        async allocateResources() {
          return { proxyId: 'px-target-dk', fileId: 'file_1', serverId: 1, serverName: 'Diệu Kỳ' };
        }
      };
      const rentUseCase = new RentSlotUseCase(
        userRepo, accountRepo, transactionRepo, voucherRepo, mockAllocEngine, settingRepo, null, multiBotManager, proxyRepo, txManager, migrationRepo
      );
      await rentUseCase.renewSlot({ userId: 'u-1', accountId: 'acc-renew-mig', durationMonths: 1 });
      assert.ok(migrationRepo.logs.some((l) => l.accountId === 'acc-renew-mig' && l.fromProxyId === 'px-drain-2'));
    });
  });

  describe('T2.3 — Clean Architecture, RmsAuditService & DataQualityService', () => {
    it('enforces Clean Architecture: zero SQL keywords in DataQualityService.js & RmsAuditService.js', () => {
      const dqSource = fs.readFileSync(path.resolve(__dirname, '../src/application/services/DataQualityService.js'), 'utf8');
      const rmsSource = fs.readFileSync(path.resolve(__dirname, '../src/application/services/RmsAuditService.js'), 'utf8');
      for (const kw of ['SELECT ', 'FROM ', 'JOIN ', 'GROUP BY', 'INSERT INTO', 'DELETE FROM']) {
        assert.ok(!dqSource.toUpperCase().includes(kw), `DataQualityService.js must not contain SQL keyword: ${kw}`);
        assert.ok(!rmsSource.toUpperCase().includes(kw), `RmsAuditService.js must not contain SQL keyword: ${kw}`);
      }
    });

    it('RmsAuditService avoids false positives when .microemulator is missing and detects real mismatches', async () => {
      const accMissing = new Account({ id: 'acc-no-rms', username: 'nonexistent_rms_user_xyz_999', targetCoins: 500000, upDays: 3 });
      const accountRepo = MockFactory.createMockAccountRepo([accMissing]);
      const auditor = new RmsAuditService(null, null, accountRepo);

      const single = auditor.auditAccount(accMissing);
      assert.equal(single.rmsExists, false);
      assert.equal(single.isConsistent, true);
      assert.equal(single.totalMismatches, 0);

      // Stub RmsWriter.inspectRms temporarily to verify decoded.upThue and real Account field paths
      const origInspect = RmsWriter.inspectRms;
      try {
        RmsWriter.inspectRms = () => ({
          exists: true,
          files: [{ name: 'chip_Data.rs' }],
          decoded: {
            upThue: { targetCoins: 999999, upDays: 3 },
            farm: { ...accMissing.farmSettings, mode: 9 },
            diamond: { ...accMissing.diamondSettings, priorityOrder: 1 },
            fish: { ...accMissing.fishSettings, rodType: 5 },
            sellOre: { ...accMissing.sellOreSettings, zoneFrom: 1 }
          }
        });

        const mismatchReport = auditor.auditAccount(accMissing);
        assert.equal(mismatchReport.rmsExists, true);
        assert.equal(mismatchReport.isConsistent, false);
        assert.equal(mismatchReport.totalMismatches, 5);
        const fields = mismatchReport.mismatches.map((m) => m.field);
        assert.ok(fields.includes('targetCoins'));
        assert.ok(fields.includes('mode'));
        assert.ok(fields.includes('priorityOrder'));
        assert.ok(fields.includes('rodType'));
        assert.ok(fields.includes('zoneFrom'));

        const batch = await auditor.auditAllAccounts();
        assert.equal(batch.totalAccounts, 1);
        assert.equal(batch.auditedWithRmsCount, 1);
        assert.equal(batch.inconsistentCount, 1);
      } finally {
        RmsWriter.inspectRms = origInspect;
      }
    });

    it('MySqlDataQualityRepository executes all 4 SQL checks and maps anomalies accurately', async () => {
      const executedSqls = [];
      const mockDbPool = {
        async query(sqlStr) {
          executedSqls.push(sqlStr);
          const u = sqlStr.toUpperCase();
          if (u.includes('HAVING U.BALANCE <> LEDGER_SUM')) {
            return [[{ user_id: 'u-bad', email: 'bad@test.local', wallet_balance: 50000, ledger_sum: 0, discrepancy: 50000 }], []];
          }
          if (u.includes("T.TYPE = 'TOPUP'") && u.includes("T.STATUS = 'PENDING'")) {
            return [[{ id: 'tx-stale', user_id: 'u-1', order_code: 123456, amount: 50000, age_minutes: 2000 }], []];
          }
          if (u.includes('ANOMALY_TYPE')) {
            return [[{ account_id: 'acc-orp', username: 'orp', anomaly_type: 'ORPHAN_PROXY' }], []];
          }
          if (u.includes('HAVING ASSIGNED_SLOTS >')) {
            return [[{ proxy_id: 'px-over', assigned_slots: 7, max_slots: 6 }], []];
          }
          return [[], []];
        }
      };

      const dqRepo = new MySqlDataQualityRepository(mockDbPool);
      const auditRepo = MockFactory.createMockAuditLogRepo();
      const auditLogService = new AuditLogService(auditRepo);
      const mockRmsAudit = {
        async auditAllAccounts() {
          return { checkedAt: new Date().toISOString(), totalAccounts: 0, inconsistentCount: 0, totalMismatches: 0, inconsistentAccounts: [] };
        }
      };

      const dqService = new DataQualityService({
        dataQualityRepo: dqRepo,
        rmsAuditService: mockRmsAudit,
        auditLogService
      });

      const report = await dqService.runChecks({
        actor: { actorId: 'admin-1', actorEmail: 'adm@test.local', actorRole: 'ADMIN' },
        writeAuditLog: true
      });

      assert.equal(executedSqls.length, 4);
      assert.equal(report.checks.length, 4);
      assert.equal(report.summary.healthy, false);
      assert.equal(report.summary.sqlIssues, 4);
      assert.equal(report.summary.totalIssues, 4);
      assert.equal(auditRepo.logs.length, 1);
      assert.equal(auditRepo.logs[0].action, 'DATA_QUALITY_RUN');
    });
  });

  describe('Phase 2 HTTP Integration — RBAC, Audit Logs, Proxy Migration & Data Quality Endpoints', () => {
    let serverCtx;
    let adminUser;
    let normalUser;
    let adminToken;
    let userToken;
    let auditLogRepo;
    let proxyMigrationLogRepo;

    before(async () => {
      const pw = await hashPassword('Phase2SecureP@ss123!');
      adminUser = new User({ id: 'p2-adm-1', username: 'p2_adm', email: 'p2adm@test.local', password: pw, role: 'ADMIN', status: 'ACTIVE', balance: 500000 });
      normalUser = new User({ id: 'p2-usr-1', username: 'p2_usr', email: 'p2usr@test.local', password: pw, role: 'USER', status: 'ACTIVE', balance: 200000 });
      auditLogRepo = MockFactory.createMockAuditLogRepo();
      proxyMigrationLogRepo = MockFactory.createMockProxyMigrationLogRepo();
      const stubDbPool = {
        queryCount: 0,
        getPool() { return stubDbPool; },
        async query() {
          stubDbPool.queryCount++;
          return [[], []];
        }
      };

      serverCtx = await createTestServer({ auditLogRepo, proxyMigrationLogRepo, dbPool: stubDbPool });
      await serverCtx.mocks.userRepo.save(adminUser);
      await serverCtx.mocks.userRepo.save(normalUser);
      adminToken = serverCtx.createAuthToken(adminUser);
      userToken = serverCtx.createAuthToken(normalUser);
    });

    after(async () => {
      if (serverCtx) await serverCtx.stop();
    });

    it('enforces RBAC (401/403), append-only audit routes (404), limit clamping, and secret redaction over HTTP', async () => {
      const rUnauth = await serverCtx.get('/api/admin/audit-logs');
      assert.equal(rUnauth.status, 401);

      const rUser = await serverCtx.get('/api/admin/audit-logs', { Authorization: `Bearer ${userToken}` });
      assert.equal(rUser.status, 403);

      const rSave = await serverCtx.post('/api/proxies/config/system', {
        apiKey: 'http-secret-proxyvn-key-777',
        emergencySlotEnabled: true
      }, { Authorization: `Bearer ${adminToken}` });
      assert.equal(rSave.status, 200);

      const rGetCfg = await serverCtx.get('/api/proxies/config/system', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rGetCfg.status, 200);
      assert.equal(rGetCfg.json.data.emergencySlotEnabled, true);

      const rAudit = await serverCtx.get('/api/admin/audit-logs?page=1&limit=500', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rAudit.status, 200);
      assert.equal(rAudit.json.limit, 100);
      assert.ok(rAudit.json.items.length >= 1);
      assert.ok(!JSON.stringify(rAudit.json).includes('http-secret-proxyvn-key-777'));

      const rPut = await serverCtx.request('PUT', '/api/admin/audit-logs/audit-1', { action: 'X' }, { Authorization: `Bearer ${adminToken}` });
      assert.equal(rPut.status, 404);
      const rDel = await serverCtx.request('DELETE', '/api/admin/audit-logs/audit-1', null, { Authorization: `Bearer ${adminToken}` });
      assert.equal(rDel.status, 404);
    });

    it('serves GET /api/admin/proxy-migration-logs, GET /api/admin/data-quality and POST /api/admin/data-quality/run with Admin RBAC', async () => {
      const rMigUser = await serverCtx.get('/api/admin/proxy-migration-logs', { Authorization: `Bearer ${userToken}` });
      assert.equal(rMigUser.status, 403);

      const rMigAdmin = await serverCtx.get('/api/admin/proxy-migration-logs?page=1&limit=20', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rMigAdmin.status, 200);
      assert.ok(Array.isArray(rMigAdmin.json.items));

      const rDqUser = await serverCtx.get('/api/admin/data-quality', { Authorization: `Bearer ${userToken}` });
      assert.equal(rDqUser.status, 403);

      const rDqGet = await serverCtx.get('/api/admin/data-quality', { Authorization: `Bearer ${adminToken}` });
      assert.equal(rDqGet.status, 200);
      assert.ok(Array.isArray(rDqGet.json.checks));
      assert.ok(rDqGet.json.summary);

      const logsBefore = auditLogRepo.logs.length;
      const rDqRun = await serverCtx.post('/api/admin/data-quality/run', {}, { Authorization: `Bearer ${adminToken}` });
      assert.equal(rDqRun.status, 200);
      assert.ok(rDqRun.json.summary.checkedAt);
      assert.ok(auditLogRepo.logs.length > logsBefore);
    });

    it('POST /api/accounts/:id/switch-server honors { serverId: 1 } and logs migration when proxy is full on target server', async () => {
      await serverCtx.mocks.proxyRepo.save({
        id: 'proxy_2_http', name: 'P2', host: '10.0.2.2', port: 1080, status: 'ACTIVE', isExpired: false, maxSlots: 6,
        expiresAt: new Date(Date.now() + 20 * 86400 * 1000)
      });
      for (let i = 1; i <= 3; i++) {
        await serverCtx.mocks.accountRepo.save(new Account({
          id: `http-dk-${i}`, userId: normalUser.id, username: `http_dk_${i}`, serverId: 1, proxyId: 'proxy_1',
          rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
        }));
      }
      await serverCtx.mocks.accountRepo.save(new Account({
        id: 'http-sw-1', userId: normalUser.id, username: 'http_sw_1', serverId: 0, proxyId: 'proxy_1',
        rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000)
      }));

      const swRes = await serverCtx.post('/api/accounts/http-sw-1/switch-server', { serverId: 1 }, { Authorization: `Bearer ${adminToken}` });
      assert.equal(swRes.status, 200);
      assert.equal(swRes.json.data.serverId, 1);
      assert.equal(swRes.json.data.proxyId, 'proxy_2_http');
      assert.ok(proxyMigrationLogRepo.logs.some((l) => l.accountId === 'http-sw-1' && l.fromProxyId === 'proxy_1' && l.toProxyId === 'proxy_2_http'));
    });
  });
});
