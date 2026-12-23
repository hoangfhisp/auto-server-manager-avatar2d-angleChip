const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const AuthService = require('../src/application/services/AuthService');
const BotController = require('../src/interfaces/http/controllers/BotController');
const AccountController = require('../src/interfaces/http/controllers/AccountController');
const SingleBotProcess = require('../src/infrastructure/process/SingleBotProcess');
const RmsWriter = require('../src/infrastructure/storage/RmsWriter');
const SaveAccountRequestDto = require('../src/application/dtos/account/SaveAccountRequestDto');
const CancelSlotUseCase = require('../src/application/use-cases/rental/CancelSlotUseCase');
const os = require('os');
const fs = require('fs');
const { defaultOtpCache } = require('../src/infrastructure/cache/OtpCache');
const CrossProcessBus = require('../src/infrastructure/ipc/CrossProcessBus');
const { collectSystemTelemetry, createBatteryReader } = require('../src/shared/utils/systemTelemetry');
const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');
const Voucher = require('../src/domain/entities/Voucher');
const MySqlAccountRepository = require('../src/infrastructure/persistence/mysql/MySqlAccountRepository');
const AuthController = require('../src/interfaces/http/controllers/AuthController');

describe('Security Hardening & Bug Fixes', () => {
  it('AuthService.refresh() updates lastLoginAt on token rotation', async () => {
    let lastLoginUpdatedFor = null;
    const fakeUser = {
      id: 'user-1',
      email: 'u@example.com',
      role: 'USER',
      status: 'ACTIVE',
      tokenVersion: 1,
      isActive: () => true
    };
    const authService = new AuthService(
      {
        findById: async () => fakeUser,
        updateLastLogin: async (id) => { lastLoginUpdatedFor = id; }
      },
      {
        verifyRefreshToken: () => ({ sub: 'user-1' }),
        generateAccessToken: () => 'access-new',
        generateRefreshToken: () => 'refresh-new'
      },
      { sendActivationOtp: async () => {} },
      null
    );

    const res = await authService.refresh('old-refresh');
    assert.equal(lastLoginUpdatedFor, 'user-1');
    assert.ok(res.user.lastLoginAt);
  });

  it('BotController.triggerAuto & SingleBotProcess.triggerAuto block newline injection and unknown autoType', async () => {
    let sentStatus = 0;
    let sentBody = null;
    const sendJson = (_res, code, body) => { sentStatus = code; sentBody = body; };
    const controller = new BotController(
      { triggerAuto: () => { throw new Error('Should not reach manager'); } },
      { findById: async () => ({ id: 'acc-1', userId: 'u1', rentalPlan: 'UPXU', isRentalExpired: () => false }) },
      {},
      {}
    );

    await controller.triggerAuto(
      { url: '/api/accounts/acc-1/auto', user: { sub: 'u1', role: 'USER' } },
      {},
      sendJson,
      async () => ({ autoType: 'farm\nSTART_AUTO diamond', action: 'start' })
    );
    assert.equal(sentStatus, 400);
    assert.equal(sentBody.success, false);

    // SingleBotProcess defense-in-depth
    const writes = [];
    const fakeProc = Object.create(SingleBotProcess.prototype);
    fakeProc.account = { username: 'tester', rentalPlan: 'UPXU', allowedFeatures: ['farm', 'upThue'] };
    fakeProc.child = { stdin: { destroyed: false, write: (d) => writes.push(d) } };
    fakeProc.emitLog = () => {};
    assert.equal(fakeProc.triggerAuto('farm\nSTART_AUTO diamond', 'start'), false);
    assert.equal(fakeProc.triggerAuto('diamond', 'start'), false);
    assert.equal(writes.length, 0);
  });

  it('BotController.getStatus isolates instances for non-ADMIN users', async () => {
    let payload = null;
    const controller = new BotController(
      {
        getAllStatuses: () => ({
          runningCount: 2,
          runningAccountIds: ['a1', 'a2'],
          instances: {
            a1: { accountId: 'a1', userId: 'u1', running: true },
            a2: { accountId: 'a2', userId: 'u2', running: true }
          }
        })
      },
      {},
      {},
      {}
    );

    await controller.getStatus(
      { user: { sub: 'u1', role: 'USER' } },
      {},
      (_res, _code, body) => { payload = body; }
    );
    assert.deepEqual(payload.bot.runningAccountIds, ['a1']);
    assert.equal(Object.keys(payload.bot.instances).length, 1);
    assert.equal(payload.system, undefined);
  });

  it('CrossProcessBus.getAccountLogs & AccountController.getAccountLogs do not leak cross-tenant logs by username', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpb-test-'));
    const bus = new CrossProcessBus(tmpDir);
    try {
      bus.publishLog({ accountId: 'acc-victim', userId: 'victim', username: 'sharedname', text: 'secret log' });

      assert.deepEqual(bus.getAccountLogs('acc-attacker', 'sharedname'), []);

      let body = null;
      const ctrl = new AccountController(
        { getAccountById: async () => ({ id: 'acc-attacker', userId: 'attacker', username: 'sharedname' }) },
        bus,
        {}
      );
      await ctrl.getAccountLogs(
        { url: '/api/accounts/acc-attacker/logs', user: { sub: 'attacker', role: 'USER' } },
        {},
        (_res, _code, b) => { body = b; },
        'acc-attacker'
      );
      assert.equal((body.logs || body.data || []).length, 0);
    } finally {
      bus.destroy();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('RmsWriter & SaveAccountRequestDto block path traversal in username', () => {
    const dto = new SaveAccountRequestDto({ username: '../victim', password: '123', serverId: 0, fileId: 'file_1' });
    assert.throws(() => dto.validate());

    assert.equal(RmsWriter._sanitizeName('../victim/a'), '___victim_a');
    assert.throws(() => RmsWriter._assertInsideDir('/tmp/suite-1', '/tmp/suite-1/../suite-2/chip_Data.rs'));
  });

  it('CancelSlotUseCase prevents concurrent double-refund via softDeleteIfActive', async () => {
    let deleted = false;
    let balanceCredited = 0;
    const future = new Date(Date.now() + 15 * 86400000);
    const useCase = new CancelSlotUseCase({
      userRepo: {
        findByIdForUpdate: async () => ({ id: 'u1', balance: 0 }),
        updateBalance: async (_id, amt) => { balanceCredited += amt; }
      },
      accountRepo: {
        findById: async () => ({
          id: 'acc-1',
          userId: 'u1',
          username: 'bot1',
          rentalPlan: 'UPXU',
          rentalExpiresAt: future,
          effectivePriceMonth: 30000,
          isDeleted: () => false
        }),
        softDeleteIfActive: async () => {
          if (deleted) return false;
          deleted = true;
          return true;
        }
      },
      transactionRepo: { save: async () => {} },
      transactionManager: { withTransaction: async (fn) => fn({}) }
    });

    const r1 = await useCase.execute('acc-1', 'u1');
    assert.ok(r1.refundAmount > 0);
    await assert.rejects(() => useCase.execute('acc-1', 'u1'));
    assert.equal(balanceCredited, r1.refundAmount);
  });

  it('OtpCache.generateCode returns 6-digit numeric string', () => {
    const code = defaultOtpCache.generateCode();
    assert.match(code, /^\d{6}$/);
  });

  it('collectSystemTelemetry returns valid cpu, memory, and network structure', async () => {
    const data = await collectSystemTelemetry();
    assert.ok(data.cpu.cores >= 1);
    assert.equal(typeof data.cpu.usagePercent, 'number');
    assert.ok(data.memory.totalBytes > 0);
  });

  it('createBatteryReader preserves valid cache on transient failure and uses short retry backoff', async () => {
    let now = 10000;
    let calls = 0;
    const responses = [
      { supported: false, percentage: null, isCharging: false, status: 'AC' },
      { supported: true, percentage: 47, isCharging: true, status: 'CHARGING' },
      { supported: false, percentage: null, isCharging: false, status: 'AC' },
      { supported: true, percentage: 52, isCharging: true, status: 'CHARGING' }
    ];
    const readBattery = createBatteryReader(async () => responses[calls++], {
      nowFn: () => now,
      successTtlMs: 30000,
      retryBackoffMs: [3000, 10000, 30000]
    });

    // 1. Initial cold-start failure -> retries after 3s (not 30s)
    readBattery();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 1);
    assert.equal(readBattery().supported, false);

    now += 2999;
    readBattery();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 1);

    // 2. Retry at +3s succeeds -> cached for 30s
    now += 1;
    readBattery();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 2);
    assert.equal(readBattery().supported, true);
    assert.equal(readBattery().percentage, 47);

    // 3. After 30s TTL, transient failure must NOT overwrite valid cached battery
    now += 30000;
    readBattery();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 3);
    assert.equal(readBattery().supported, true);
    assert.equal(readBattery().percentage, 47);

    // 4. Recovers at +3s retry with new percentage
    now += 3000;
    readBattery();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 4);
    assert.equal(readBattery().percentage, 52);
  });

  it('Java engine recovery logic executes cleanly via --selftest and BotIpcProtocol handles [TẠM KHÓA], [LOGIN_ATTEMPT], and disconnected status', () => {
    const fs = require('fs');
    const path = require('path');
    const { execFileSync } = require('child_process');
    const BotIpcProtocol = require('../src/infrastructure/process/BotIpcProtocol');
    const JavaDetector = require('../src/infrastructure/process/JavaDetector');

    const parsedTempLock = BotIpcProtocol.parseLine(
      '⚠️ [TẠM KHÓA]: Bạn bị khóa ongame vì nhập mã pin sai quá nhiều lần. Thời gian khóa dự kiến 5:54 - 18/12/2026 (OK) -> Đã đăng xuất, tự động vào lại lúc 05:59...',
      'stdout',
      { username: 'hoangphambmt123', proxyId: 'px1' }
    );
    assert.equal(parsedTempLock.logType, 'warn');
    assert.equal(parsedTempLock.loginWatchdogAction, 'clear');
    assert.equal(parsedTempLock.accountStatusUpdate, null);

    const parsedSilentRetry = BotIpcProtocol.parseLine('[LOGIN_ATTEMPT]: {"retry":true}', 'stdout', { username: 'ol236', proxyId: 'px1' });
    assert.equal(parsedSilentRetry.handledSpecialPacket, true);
    assert.equal(parsedSilentRetry.loginWatchdogAction, 'reset');
    assert.equal(parsedSilentRetry.shouldCheckProxyHealth, true);

    const parsedFirstLogin = BotIpcProtocol.parseLine('[LOGIN_ATTEMPT]: {"retry":false}', 'stdout', { username: 'ol236', proxyId: 'px1' });
    assert.equal(parsedFirstLogin.handledSpecialPacket, true);
    assert.equal(parsedFirstLogin.loginWatchdogAction, 'reset');
    assert.equal(parsedFirstLogin.shouldCheckProxyHealth, false);

    const parsedLogout = BotIpcProtocol.parseLine(
      '[ACCOUNT_STATUS]: {"state":"disconnected","message":"Bị đăng xuất khỏi nhân vật, đang đăng nhập lại sau 20s..."}',
      'stdout',
      { username: 'ol236' }
    );
    assert.equal(parsedLogout.handledSpecialPacket, true);
    assert.equal(parsedLogout.accountStatusUpdate?.state, 'disconnected');

    // Stale/cached [PLAYER_STATS] must never flip disconnected/maintenance/offline back to online
    for (const nonConnectState of ['disconnected', 'maintenance', 'offline']) {
      const statsDuringNonOnline = BotIpcProtocol.parseLine(
        '[PLAYER_STATS]: {"coins":13791540,"isAutoRunning":true,"autoType":"diamond"}',
        'stdout',
        {
          username: 'hoangbmt023',
          accountState: { state: nonConnectState, isError: false, isMaintenance: nonConnectState === 'maintenance' },
          playerStats: { coins: 13791540 }
        }
      );
      assert.equal(statsDuringNonOnline.accountStatusUpdate, null, `PLAYER_STATS must not overwrite ${nonConnectState} state`);
    }

    // Startup/connecting states still infer online when fresh positive coins arrive, but NOT from stale currentStats when parsed.coins === 0
    const statsConnectingFresh = BotIpcProtocol.parseLine(
      '[PLAYER_STATS]: {"coins":500000}',
      'stdout',
      { username: 'ol236', accountState: { state: 'connecting', isError: false }, playerStats: { coins: 0 } }
    );
    assert.equal(statsConnectingFresh.accountStatusUpdate?.state, 'online');

    const statsConnectingZero = BotIpcProtocol.parseLine(
      '[PLAYER_STATS]: {"coins":0}',
      'stdout',
      { username: 'ol236', accountState: { state: 'connecting', isError: false }, playerStats: { coins: 500000 } }
    );
    assert.equal(statsConnectingZero.accountStatusUpdate, null);

    const rootDir = path.resolve(__dirname, '..');
    const srcDir = path.join(rootDir, 'java-engine', 'src');
    const binDir = path.join(rootDir, 'java-engine', 'bin');
    const launcherClass = path.join(binDir, 'AvatarHeadlessLauncher.class');
    const adapterClass = path.join(binDir, 'AvatarModAdapter.class');
    const minClassMtime = (fs.existsSync(launcherClass) && fs.existsSync(adapterClass))
      ? Math.min(fs.statSync(launcherClass).mtimeMs, fs.statSync(adapterClass).mtimeMs)
      : 0;
    const maxSrcMtime = Math.max(
      ...fs.readdirSync(srcDir)
        .filter((f) => f.endsWith('.java'))
        .map((f) => fs.statSync(path.join(srcDir, f)).mtimeMs)
    );
    if (minClassMtime === 0 || maxSrcMtime > minClassMtime) {
      execFileSync(process.execPath, [path.join(rootDir, 'java-engine', 'build.js')], { cwd: rootDir, stdio: 'pipe' });
    }
    const javaBin = JavaDetector.findJavaExecutable() || 'java';
    const out = execFileSync(javaBin, ['-cp', binDir, 'AvatarHeadlessLauncher', '--selftest'], { cwd: rootDir, encoding: 'utf8' });
    assert.match(out, /SELFTEST_OK/);
  });

  it('MultiBotManager preserves pending restores in runningAccountIds and cancels pending launches on stopAll()', async () => {
    const MultiBotManager = require('../src/application/services/MultiBotManager');
    const origStagger = process.env.BOT_RESUME_STAGGER_MS;
    process.env.BOT_RESUME_STAGGER_MS = '120';

    try {
      const store = new Map([
        ['autoStart', true],
        ['runningAccountIds', ['acc-1', 'acc-2', 'acc-3']],
        ['botRunningState', true]
      ]);
      const settingRepo = {
        get: async (k) => store.get(k),
        set: async (k, v) => { store.set(k, v); }
      };
      const accountRepo = {
        findAll: async () => [
          { id: 'acc-1', username: 'u1' },
          { id: 'acc-2', username: 'u2' },
          { id: 'acc-3', username: 'u3' }
        ]
      };
      const sseBus = {
        getIpcBus: () => ({ on: () => {}, sendCommand: () => {} }),
        addLog: () => {},
        broadcast: () => {}
      };
      const mgr = new MultiBotManager(accountRepo, null, null, settingRepo, sseBus);
      mgr.processRegistry = {
        getBot: () => null,
        getActiveBots: () => ({}),
        isAccountRunning: () => false,
        unregister: () => {}
      };

      const started = [];
      let persistedAfterFirst = null;
      mgr.startAccount = async (id) => {
        started.push(id);
        mgr.runningBots.set(id, {
          stop: () => {},
          getStatus: () => ({ running: true })
        });
        await mgr.persistRunningState();
        if (id === 'acc-1') {
          persistedAfterFirst = [...(store.get('runningAccountIds') || [])];
        }
        return { success: true };
      };

      // Start staggered resume and call stopAll() while acc-2 is waiting
      const resumePromise = mgr.resumePreviousRunningBots();
      await new Promise((r) => setTimeout(r, 30));
      assert.deepStrictEqual(started, ['acc-1']);
      assert.deepStrictEqual(persistedAfterFirst.sort(), ['acc-1', 'acc-2', 'acc-3']);

      await mgr.stopAll();
      await resumePromise;

      assert.deepStrictEqual(started, ['acc-1']);
      assert.deepStrictEqual(store.get('runningAccountIds'), []);
      assert.equal(store.get('botRunningState'), false);
    } finally {
      if (origStagger === undefined) {
        delete process.env.BOT_RESUME_STAGGER_MS;
      } else {
        process.env.BOT_RESUME_STAGGER_MS = origStagger;
      }
    }
  });

  it('BillingUseCase.scheduleNextPendingSweep schedules 0 timers when idle and arms 1 timer when PENDING exists', async () => {
    const txs = [];
    const billing = new BillingUseCase(
      { findById: async () => ({ id: 'u1', balance: 0 }) },
      { search: async () => ({ items: txs }) },
      null
    );

    const idleRes = await billing.scheduleNextPendingSweep();
    assert.equal(idleRes.scheduled, false);
    assert.equal(billing._pendingSweepTimer, null);

    txs.push({ id: 'tx1', type: 'TOPUP', status: 'PENDING', orderCode: 123456, createdAt: new Date() });
    const armedRes = await billing.scheduleNextPendingSweep();
    assert.equal(armedRes.scheduled, true);
    assert.ok(billing._pendingSweepTimer);

    billing.stopPendingSweepTimer();
    assert.equal(billing._pendingSweepTimer, null);
  });

  it('Voucher.assertApplicable enforces startsAt, applicablePlans, applicableActions, and minDurationMonths', () => {
    const futureVoucher = new Voucher({
      code: 'FUTURE10',
      discountPercent: 10,
      startsAt: new Date(Date.now() + 3600000)
    });
    assert.throws(() => futureVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: 1 }));

    const scopedVoucher = new Voucher({
      code: 'FULL3M',
      discountPercent: 20,
      applicablePlans: 'FULL',
      applicableActions: 'RENTAL',
      minDurationMonths: 3,
      minOrder: 30000
    });
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'UPXU', action: 'RENTAL', durationMonths: 3, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: null, action: 'RENTAL', durationMonths: 3, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENEWAL', durationMonths: 3, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: null, durationMonths: 3, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: 1, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: null, orderAmount: 50000 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: 3, orderAmount: 0 }));
    assert.throws(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: 3, orderAmount: 10000 }));
    assert.doesNotThrow(() => scopedVoucher.assertApplicable({ plan: 'FULL', action: 'RENTAL', durationMonths: 3, orderAmount: 50000 }));
  });

  it('MySqlAccountRepository.softDeleteIfActive uses _getDb and standard Date cleanly', async () => {
    let whereCalled = false;
    const fakeDrizzle = {
      getDb: () => ({
        update: () => ({
          set: () => ({
            where: async () => {
              whereCalled = true;
              return [{ affectedRows: 1 }];
            }
          })
        })
      })
    };
    const repo = new MySqlAccountRepository(null, fakeDrizzle);
    const ok = await repo.softDeleteIfActive('acc-1', { deletedAt: new Date(), rentalExpiresAt: new Date() });
    assert.equal(ok, true);
    assert.equal(whereCalled, true);
  });

  it('BillingUseCase applies exponential backoff on settlement errors and uses findOldestPendingPayOsOrder', async () => {
    const oldestCreated = new Date(Date.now() - 20 * 60 * 1000);
    const billing = new BillingUseCase(
      { findById: async () => ({ id: 'u1', balance: 0 }) },
      {
        findOldestPendingPayOsOrder: async () => ({ id: 'tx-old', type: 'TOPUP', status: 'PENDING', orderCode: 999, createdAt: oldestCreated }),
        findStalePendingPayOsOrders: async () => [{ id: 'tx-old', userId: 'u1', type: 'TOPUP', status: 'PENDING', orderCode: 999, createdAt: oldestCreated }]
      },
      null,
      null,
      { getPaymentLinkInformation: async () => ({ status: 'PAID' }) }
    );
    billing.verifyAndCompletePayOsOrder = async () => { throw new Error('DB transient error'); };

    const cleanupRes = await billing.cleanupStalePendingPayOsOrders({ maxAgeMinutes: 15 });
    assert.equal(cleanupRes.errors.length, 1);

    billing._pendingSweepFailures = 2;
    const sched = await billing.scheduleNextPendingSweep({ maxAgeMinutes: 15 });
    assert.equal(sched.scheduled, true);
    assert.ok(sched.targetMs >= Date.now() + 55000);
    billing.stopPendingSweepTimer();
  });

  it('AuthController._getClientIp ignores X-Forwarded-For from untrusted direct callers', () => {
    const ctrl = new AuthController({});
    const directReq = { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '203.0.113.10' } };
    assert.equal(ctrl._getClientIp(directReq), '203.0.113.10');

    const proxiedReq = { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '127.0.0.1' } };
    assert.equal(ctrl._getClientIp(proxiedReq), '1.2.3.4');
  });

  it('BillingUseCase.scheduleNextPendingSweep does not clear a timer armed while its DB query was in flight', async () => {
    let resolveQuery;
    const billing = new BillingUseCase(
      { findById: async () => ({ id: 'u1', balance: 0 }) },
      {
        findOldestPendingPayOsOrder: () => new Promise((r) => { resolveQuery = r; })
      },
      null
    );
    const sweepPromise = billing.scheduleNextPendingSweep({ maxAgeMinutes: 15 });
    billing.schedulePendingSweepAt(Date.now() + 60000);
    assert.ok(billing._pendingSweepTimer);

    resolveQuery(null);
    const res = await sweepPromise;
    assert.equal(res.skippedRace, true);
    assert.ok(billing._pendingSweepTimer, 'Newer timer must remain armed');
    billing.stopPendingSweepTimer();
  });

  it('BotController.getStatus preserves full status for password sessions while isolating JWT USER', async () => {
    let payload = null;
    const controller = new BotController(
      {
        getAllStatuses: () => ({
          runningCount: 1,
          runningAccountIds: ['a1'],
          instances: { a1: { accountId: 'a1', userId: 'u1', running: true } }
        })
      },
      null,
      { findAll: async () => [] },
      { getActiveFileId: async () => 'file_1' },
      { getCompleteConfig: async () => ({}), get: async () => null }
    );

    await controller.getStatus(
      { isPasswordSession: true },
      {},
      (_res, _code, body) => { payload = body; }
    );
    assert.ok(payload.system);
    assert.ok(payload.java);
    assert.ok(payload.files);
  });
});
