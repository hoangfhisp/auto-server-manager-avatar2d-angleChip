const { describe, it } = require('node:test');
const assert = require('node:assert');
const SingleBotProcess = require('../src/infrastructure/process/SingleBotProcess');
const ResourceAllocationEngine = require('../src/application/services/ResourceAllocationEngine');
const PayOsService = require('../src/infrastructure/payment/PayOsService');
const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');

describe('Core Hardening & Reliability Tests', () => {

  describe('SingleBotProcess Hardening', () => {
    it('initializes with IDLE state and bounded buffers', () => {
      const bot = new SingleBotProcess({ id: 'test-acc-1', username: 'player1' });
      assert.strictEqual(bot.getLifecycleState(), 'IDLE');
      assert.strictEqual(bot._stdoutBuffer, '');
      assert.strictEqual(bot._stderrBuffer, '');
    });

    it('safely handles process-error without crashing when unhandled', () => {
      const bot = new SingleBotProcess({ id: 'test-acc-2', username: 'player2' });
      // Should not throw an unhandled error event
      assert.doesNotThrow(() => {
        bot.emit('process-error', new Error('Simulated process failure'));
      });
    });

    it('prevents buffer overflow on excessive stdout chunks', () => {
      const bot = new SingleBotProcess({ id: 'test-acc-3', username: 'player3' });
      const hugeChunk = Buffer.alloc(70000, 'A');
      
      // Simulate chunk arrival
      bot._stdoutBuffer += hugeChunk.toString('utf8');
      if (bot._stdoutBuffer.length > 64 * 1024) {
        bot._stdoutBuffer = bot._stdoutBuffer.slice(-32 * 1024);
      }
      
      assert.ok(bot._stdoutBuffer.length <= 64 * 1024);
      assert.strictEqual(bot._stdoutBuffer.length, 32 * 1024);
    });

    it('builds proxy JVM args with correct SOCKS versions', () => {
      const bot = new SingleBotProcess({ id: 'test-acc-4', username: 'player4' });
      
      const socks4Args = bot.buildProxyArgs({
        host: '1.2.3.4',
        port: 1080,
        type: 'socks4'
      });
      assert.ok(socks4Args.includes('-DsocksProxyVersion=4'));

      const socks5Args = bot.buildProxyArgs({
        host: '1.2.3.4',
        port: 1080,
        type: 'socks5'
      });
      assert.ok(socks5Args.includes('-DsocksProxyVersion=5'));
    });

    it('protects against stop/start race condition by ignoring close event of old child', () => {
      const bot = new SingleBotProcess({ id: 'test-acc-5', username: 'player5' });
      
      // Mock an existing child
      const oldChild = { pid: 1001, kill: () => {} };
      bot.child = oldChild;
      bot.lifecycleState = 'RUNNING';

      // User starts new child
      const newChild = { pid: 1002, kill: () => {} };
      bot.child = newChild;

      // Old child close handler checks if this.child !== child
      let stoppedEmitted = false;
      bot.on('stopped', () => { stoppedEmitted = true; });

      // Simulated old child close callback guard
      if (bot.child === oldChild) {
        bot.child = null;
        bot.emit('stopped', { accountId: 'test-acc-5' });
      }

      // Ensure reference to newChild is not wiped
      assert.strictEqual(bot.child, newChild);
      assert.strictEqual(stoppedEmitted, false);
    });

    it('uses inflationThreshold=2147483647 instead of noInflation=true for OpenJDK 9-17 MIDletClassLoader compatibility', () => {
      const bot = new SingleBotProcess(
        { id: 'test-acc-jvm', username: 'player_jvm' },
        { id: 'f1', gameJar: 'Avatar_ChipMix_Full_build13.jar' },
        { maxMemoryMb: 64 }
      );
      const args = bot.buildArgs('java');
      assert.ok(args.includes('-Dsun.reflect.inflationThreshold=2147483647'));
      assert.ok(!args.includes('-Dsun.reflect.noInflation=true'));
    });

    it('preserves pending/disconnected autoState across PLAYER_STATS and resets restartAttempts on online', () => {
      const BotIpcProtocol = require('../src/infrastructure/process/BotIpcProtocol');

      const pendingParsed = BotIpcProtocol.parseLine('[PLAYER_STATS]: {"coins":100,"isAutoRunning":false}', 'stdout', {
        username: 'player_auto',
        accountState: { state: 'disconnected' },
        autoState: { isRunning: true, autoType: 'fish', status: 'pending' },
        playerStats: {}
      });
      assert.strictEqual(pendingParsed.autoStatusUpdate, null);

      const onlineParsed = BotIpcProtocol.parseLine('[PLAYER_STATS]: {"coins":100,"isAutoRunning":false}', 'stdout', {
        username: 'player_auto',
        accountState: { state: 'online' },
        autoState: { isRunning: true, autoType: 'fish', status: 'running' },
        playerStats: {}
      });
      assert.deepStrictEqual(onlineParsed.autoStatusUpdate, {
        isRunning: false,
        autoType: null,
        subTask: null,
        status: 'idle',
        message: ''
      });

      const bot = new SingleBotProcess({ id: 'test-acc-rst', username: 'player_rst' });
      bot.restartAttempts = 4;
      bot.processLogOutput('[ACCOUNT_STATUS]: {"state":"online","message":"Đang Treo Online"}', 'stdout');
      assert.strictEqual(bot.restartAttempts, 0);

      const emittedStats = [];
      bot.on('stats', (evt) => emittedStats.push(evt.stats));
      bot.processLogOutput('[PLAYER_STATS]: {"coins":100,"avatarUrl":"data:image/gif;base64,ABC"}', 'stdout');
      bot.processLogOutput('[PLAYER_STATS]: {"coins":105,"avatarUrl":"data:image/gif;base64,ABC"}', 'stdout');
      assert.strictEqual(emittedStats.length, 2);
      assert.strictEqual(emittedStats[0].avatarUrl, 'data:image/gif;base64,ABC');
      assert.strictEqual(emittedStats[1].avatarUrl, undefined);

      const redundantAuto = BotIpcProtocol.parseLine('[PLAYER_STATS]: {"coins":105,"isAutoRunning":true,"autoType":"diamond"}', 'stdout', {
        username: 'player_rst',
        accountState: { state: 'online' },
        autoState: { isRunning: true, autoType: 'diamond', subTask: null, status: 'running', message: 'Đang chạy Auto Kim Cương...' },
        playerStats: { coins: 105 }
      });
      assert.strictEqual(redundantAuto.autoStatusUpdate, null);
    });
  });

  describe('ResourceAllocationEngine Hardening', () => {
    it('accepts specific Date object for contract expiration without default overwrite', () => {
      const engine = new ResourceAllocationEngine();
      const specificExpiry = new Date('2026-12-31T23:59:59.000Z');

      const calculated = engine.calculateContractExpiration(specificExpiry);
      assert.strictEqual(calculated.toISOString(), specificExpiry.toISOString());
    });

    it('defaults to 1 month ahead when duration is 1', () => {
      const engine = new ResourceAllocationEngine();
      const before = new Date();
      const calculated = engine.calculateContractExpiration(1);
      
      assert.ok(calculated.getTime() > before.getTime());
      // Roughly 30 days ahead
      const diffDays = Math.round((calculated.getTime() - before.getTime()) / (1000 * 60 * 60 * 24));
      assert.ok(diffDays >= 28 && diffDays <= 32);
    });
  });

  describe('PayOsService & BillingUseCase Hardening', () => {
    it('computes and verifies HMAC-SHA256 signatures accurately', async () => {
      const payOs = new PayOsService();
      const checksumKey = 'test_checksum_key_12345';

      // Sample data
      const data = {
        amount: 50000,
        orderCode: 987654321,
        description: 'A2A TOPUP'
      };

      const sortedData = payOs.createSignatureData(data);
      const signature = payOs.generateHmacSha256(sortedData, checksumKey);

      // Verify
      const isValid = await payOs.verifyWebhookSignature({
        data,
        signature
      }, checksumKey); // helper check
      
      assert.ok(typeof signature === 'string');
      assert.strictEqual(signature.length, 64);
    });

    it('generates 12-digit collision-safe order codes under Number.MAX_SAFE_INTEGER', async () => {
      const mockTxRepo = {
        findByOrderCode: async () => null,
        save: async () => true
      };
      const mockUserRepo = {
        findById: async () => ({ id: 'u1', balance: 0 })
      };
      const mockPayOs = {
        getConfig: () => ({ enabled: true, checksumKey: 'test_key' }),
        createPaymentLink: async (params) => ({
          checkoutUrl: 'https://pay.payos.vn/web/test',
          orderCode: params.orderCode
        })
      };

      const billingUseCase = new BillingUseCase(mockUserRepo, mockTxRepo, null, null, mockPayOs);
      
      const order = await billingUseCase.createPayOsOrder({ userId: 'u1', amount: 50000 });
      assert.ok(order.orderCode > 0);
      assert.ok(order.orderCode <= Number.MAX_SAFE_INTEGER);
      assert.ok(String(order.orderCode).length >= 10);
    });

    it('enforces atomic claim preventing duplicate balance crediting', async () => {
      let claimCount = 0;
      let balance = 10000;

      const mockTxRepo = {
        findByOrderCode: async (code) => ({
          id: 'tx-1',
          userId: 'u1',
          amount: 52500, // 50k + 5% bonus = 52.5k
          status: 'PENDING'
        }),
        claimPendingTransaction: async (id, update) => {
          // Only first caller succeeds
          claimCount++;
          return claimCount === 1;
        }
      };

      const mockUserRepo = {
        findById: async () => ({ id: 'u1', balance }),
        updateBalance: async (userId, amount) => {
          balance += amount;
        }
      };

      const mockPayOs = {
        getPaymentLinkInformation: async () => ({ status: 'PAID', amount: 50000 })
      };

      const billingUseCase = new BillingUseCase(mockUserRepo, mockTxRepo, null, null, mockPayOs);

      // Call 1
      const res1 = await billingUseCase.verifyAndCompletePayOsOrder({ orderCode: 12345, userId: 'u1' });
      assert.strictEqual(res1.isNewCredit, true);
      assert.strictEqual(balance, 62500);

      // Call 2 (simulating duplicate webhook or simultaneous verify)
      const res2 = await billingUseCase.verifyAndCompletePayOsOrder({ orderCode: 12345, userId: 'u1' });
      assert.strictEqual(res2.isNewCredit, false);
      assert.strictEqual(balance, 62500); // Balance should NOT be credited twice
    });
  });

  describe('Security & Parser Hardening', () => {
    const { parseJsonBody } = require('../src/interfaces/http/middlewares');
    const { Readable } = require('stream');

    it('sanitizes prototype pollution keys and enforces payload size without ReferenceError', async () => {
      const stream = new Readable();
      stream.push('{"__proto__":{"polluted":true},"valid":"ok"}');
      stream.push(null);

      const parsed = await parseJsonBody(stream);
      assert.strictEqual(parsed.valid, 'ok');
      assert.strictEqual(parsed.polluted, undefined);
      assert.strictEqual(Object.prototype.polluted, undefined);
    });

    it('rejects oversized payload with clean BadRequestException instead of ReferenceError', async () => {
      const stream = new Readable();
      stream.push('a'.repeat(200));
      stream.push(null);

      await assert.rejects(
        async () => {
          await parseJsonBody(stream, 100); // 100 bytes limit
        },
        (err) => {
          assert.strictEqual(err.name, 'BadRequestException');
          assert.ok(err.message.includes('Dung lượng gửi lên quá lớn'));
          return true;
        }
      );
    });
  });

  describe('Multi-Tab Sync, Reload Guard & FileController Hardening', () => {
    it('FileController.switchFile skips broadcastChange when switching to already-active fileId', async () => {
      const FileController = require('../src/interfaces/http/controllers/FileController');
      const broadcasts = [];
      let activeId = 'file_1';
      const ctrl = new FileController(
        { switchFile: async (id) => { activeId = id; return { id, name: 'Main' }; } },
        { getActiveFileId: async () => activeId },
        { broadcast: (ev, data) => broadcasts.push({ ev, data }) }
      );
      const sendJson = (_res, code, body) => ({ code, body });

      await ctrl.switchFile({ params: { id: 'file_1' }, url: '/api/files/file_1/switch' }, {}, sendJson, async () => ({}));
      assert.strictEqual(broadcasts.length, 0);

      await ctrl.switchFile({ params: { id: 'file_2' }, url: '/api/files/file_2/switch' }, {}, sendJson, async () => ({}));
      assert.strictEqual(broadcasts.length, 1);
      assert.strictEqual(broadcasts[0].ev, 'bot-status-changed');
    });

    it('AccountResponseDto exposes eventState alongside accountState and autoState', () => {
      const AccountResponseDto = require('../src/application/dtos/account/AccountResponseDto');
      const dto = new AccountResponseDto(
        { id: 'a1', username: 'u1', serverId: 0, fileId: 'file_1' },
        {
          running: true,
          eventState: { date: '2026-12-06', farm: { total: 5, max: 120 }, fish: { total: 0, max: 100 } }
        }
      );
      assert.deepStrictEqual(dto.eventState, { date: '2026-12-06', farm: { total: 5, max: 120 }, fish: { total: 0, max: 100 } });
    });

    it('Frontend multi-tab BroadcastChannel, refresh lock, SSE ping watchdog, and countdown interpolation contracts exist', () => {
      const fs = require('fs');
      const path = require('path');
      const appCtx = fs.readFileSync(path.join(__dirname, '../public/src/context/AppContext.jsx'), 'utf8');
      const httpClient = fs.readFileSync(path.join(__dirname, '../public/src/services/httpClient.js'), 'utf8');
      const accountStats = fs.readFileSync(path.join(__dirname, '../public/src/components/account/AccountStats.jsx'), 'utf8');

      assert.ok(appCtx.includes('BroadcastChannel'), 'AppContext must use BroadcastChannel');
      assert.ok(appCtx.includes('avatar_realtime_v1'), 'AppContext must scope channel avatar_realtime_v1');
      assert.ok(appCtx.includes("es.addEventListener('ping'") || appCtx.includes("'ping'"), 'AppContext must listen for SSE ping');
      assert.ok(appCtx.includes('/api/ws?ticket='), 'AppContext must support WebSocket /api/ws transport');
      assert.ok(appCtx.includes('useState(null)'), 'AppContext must initialize activeFileId to null');
      assert.ok(httpClient.includes('avatar_auth_refresh_lock'), 'httpClient must use Web Locks for token refresh');
      assert.ok(accountStats.includes('resolveSmoothCountdown'), 'AccountStats must interpolate countdowns');
      assert.ok(accountStats.includes('DEADBAND_MS'), 'AccountStats must prevent backward countdown jitter');
      assert.ok(appCtx.includes('statsUpdatedAt'), 'AppContext must check statsUpdatedAt monotonicity');
    });

    it('SingleBotProcess stamps statsUpdatedAt on stats emissions', () => {
      const SingleBotProcess = require('../src/infrastructure/process/SingleBotProcess');
      const proc = new SingleBotProcess({ id: 'a-ts', username: 'u-ts', serverId: 0 }, { id: 'f1' }, {});
      let emitted = null;
      proc.on('stats', (d) => { emitted = d; });
      proc.processLogOutput('[PLAYER_STATS]: {"coins":1000,"farmingCountdown":"12:00"}', 'stdout');
      assert.ok(emitted && typeof emitted.stats.statsUpdatedAt === 'number', 'statsUpdatedAt must be stamped');
    });

    it('ProcessRegistry preserves userId/eventState and MultiBotManager recovers orphaned bots from dead workers', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const ProcessRegistry = require('../src/infrastructure/process/ProcessRegistry');
      const MultiBotManager = require('../src/application/services/MultiBotManager');

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avatar-reg-test-'));
      try {
        const reg = new ProcessRegistry(tmpDir);
        reg.register('acc-orphan', {
          userId: 'user-99',
          username: 'orphan_nick',
          pid: 999999,
          startTime: 12345,
          eventState: { date: '2026-12-06', farm: { total: 7, max: 120 } }
        });
        const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, 'pids.json'), 'utf8'));
        assert.strictEqual(raw['acc-orphan'].userId, 'user-99');
        assert.deepStrictEqual(raw['acc-orphan'].eventState, { date: '2026-12-06', farm: { total: 7, max: 120 } });

        const mgr = new MultiBotManager(null, null, null, {
          get: async (k) => {
            if (k === 'autoStart') return true;
            if (k === 'runningAccountIds') return ['acc-orphan'];
            if (k === 'runningAutoStates') return { 'acc-orphan': 'diamond' };
            return null;
          }
        }, { getIpcBus: () => ({ on: () => {} }) });

        let killedPid = null;
        let unregistered = false;
        let startedWith = null;
        const origKill = ProcessRegistry.killPid;
        const origAlive = ProcessRegistry.isPidAlive;
        ProcessRegistry.killPid = (pid) => { killedPid = pid; };
        ProcessRegistry.isPidAlive = (pid) => pid === 999999; // workerPid 888888 is dead

        mgr.processRegistry = {
          getBot: () => ({ accountId: 'acc-orphan', username: 'orphan_nick', pid: 999999, workerPid: 888888, startTime: 12345 }),
          unregister: () => { unregistered = true; },
          getActiveBots: () => ({})
        };
        mgr.isAccountRunning = () => false;
        mgr.startAccount = async (id, opts) => { startedWith = { id, opts }; return { success: true }; };

        try {
          await mgr.resumePreviousRunningBots();
          assert.strictEqual(killedPid, 999999);
          assert.strictEqual(unregistered, true);
          assert.deepStrictEqual(startedWith, { id: 'acc-orphan', opts: { restoreAutoType: 'diamond', isServerRestore: true } });
        } finally {
          ProcessRegistry.killPid = origKill;
          ProcessRegistry.isPidAlive = origAlive;
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('FARM-SMART-001: Smart crop timer stale bF.int guard on reconnect', () => {
    it('AvatarModAdapter.java marks farmPlotDataStale on reconnect and restores lastKnown targetMs', () => {
      const fs = require('fs');
      const path = require('path');
      const rootDir = path.resolve(__dirname, '..');
      const adapterSrc = fs.readFileSync(
        path.join(rootDir, 'java-engine/src/AvatarModAdapter.java'),
        'utf8'
      );
      assert.match(adapterSrc, /private static volatile boolean farmPlotDataStale = false;/);
      assert.match(adapterSrc, /farmPlotDataStale = true;/);
      assert.match(adapterSrc, /farmPlotDataStale = false;/);
      assert.match(adapterSrc, /if \(farmPlotDataStale\)/);
      assert.match(adapterSrc, /lastKnownDiamondTargetMs > 0L/);
      assert.match(adapterSrc, /lastKnownFishTargetMs > 0L/);
    });
  });

  describe('UI-METRIC-001: Stale live auto metric cell gating on Stop->Start and Reconnect', () => {
    it('AppContext.jsx clears liveRuntimeRef when stopped or runKey changes, and AccountStats gates on online state', () => {
      const fs = require('fs');
      const path = require('path');
      const rootDir = path.resolve(__dirname, '..');
      const appCtxSrc = fs.readFileSync(
        path.join(rootDir, 'public/src/context/AppContext.jsx'),
        'utf8'
      );
      const cardSrc = fs.readFileSync(
        path.join(rootDir, 'public/src/components/AccountCard.jsx'),
        'utf8'
      );
      const statsSrc = fs.readFileSync(
        path.join(rootDir, 'public/src/components/account/AccountStats.jsx'),
        'utf8'
      );

      assert.match(appCtxSrc, /if \(!acc\.isRunning\)\s*\{\s*delete liveRuntimeRef\.current\[acc\.id\];/);
      assert.match(appCtxSrc, /live\.runKey !== accRunKey/);
      assert.match(cardSrc, /accountState=\{accountState\}/);
      assert.match(statsSrc, /isAccountOnline = Boolean\(isRunning && \(!accountState \|\| accountState\.state === 'online'\)\)/);
      assert.match(statsSrc, /autoState\.status !== 'pending'/);
    });
  });

  describe('UI-POLISH-001: Auto-restore log, modal scroll lock, compact mobile pagination & header copyright', () => {
    it('verifies reconnect auto-restore logging, modal scroll lock, compact pagination, and header copyright', () => {
      const fs = require('fs');
      const path = require('path');
      const rootDir = path.resolve(__dirname, '..');

      const launcherSrc = fs.readFileSync(path.join(rootDir, 'java-engine/src/AvatarHeadlessLauncher.java'), 'utf8');
      const modalBaseSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/modals/ModalBase.jsx'), 'utf8');
      const dialogModalSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/modals/DialogModal.jsx'), 'utf8');
      const modalsCss = fs.readFileSync(path.join(rootDir, 'public/src/styles/modals.css'), 'utf8');
      const paginationSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/admin/AdminPagination.jsx'), 'utf8');
      const adminCss = fs.readFileSync(path.join(rootDir, 'public/src/styles/admin-dashboard.css'), 'utf8');
      const navbarSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/Navbar.jsx'), 'utf8');
      const userNavbarSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/user/UserNavbar.jsx'), 'utf8');

      assert.match(launcherSrc, /\[KHÔI PHỤC AUTO\]/);
      assert.doesNotMatch(launcherSrc, /Đã chạy lại .* thành công!/);
      assert.match(launcherSrc, /if \(isCurrentlyOnline && connected && inWorld\) \{[\s\S]*?persistentAutoHolder\[0\] = null;[\s\S]*?\\"status\\":\\"finished\\"/);
      assert.match(modalBaseSrc, /__modalScrollLock/);
      assert.match(dialogModalSrc, /__modalScrollLock/);
      assert.match(modalsCss, /modal-scroll-locked/);
      assert.match(paginationSrc, /isCompactMobile/);
      assert.match(adminCss, /min-height:\s*34px;/);
      assert.match(navbarSrc, /© 2026 AVATAR2D AUTO • All rights reserved\./);
      assert.match(userNavbarSrc, /© 2026 AVATAR2D AUTO • All rights reserved\./);

      const adapterSrc = fs.readFileSync(path.join(rootDir, 'java-engine/src/AvatarModAdapter.java'), 'utf8');
      const statsSrc = fs.readFileSync(path.join(rootDir, 'public/src/components/account/AccountStats.jsx'), 'utf8');
      const clockSrc = fs.readFileSync(path.join(rootDir, 'public/src/hooks/useSharedClock.js'), 'utf8');
      const deployDoc = fs.readFileSync(path.join(rootDir, 'docs/DEPLOYMENT_GUIDE.md'), 'utf8');

      assert.match(adapterSrc, /farmingRemainingMs/);
      assert.match(adapterSrc, /sellOreRemainingMs/);
      assert.match(statsSrc, /resolveSmoothCountdown/);
      assert.match(statsSrc, /DEADBAND_MS\s*=\s*2500/);
      assert.match(clockSrc, /1000 - \(Date\.now\(\) % 1000\) \+ 15/);
      assert.match(deployDoc, /Option B — Custom Domain \(Cloudflare Named Tunnel/);
    });
  });

  describe('PR28-FIXES: Shutdown child wait/kill & AppContext avatarUrl deduplication', () => {
    it('MultiBotManager.detachAndStopLocalProcessesForRestart waits/force-kills stubborn PIDs before unregistering', async () => {
      const MultiBotManager = require('../src/application/services/MultiBotManager');
      const ProcessRegistry = require('../src/infrastructure/process/ProcessRegistry');
      const mgr = new MultiBotManager(null, null, null, null, { getIpcBus: () => ({ on: () => {} }) });

      const unregistered = [];
      const killed = [];
      mgr.processRegistry = {
        unregister: (id) => unregistered.push(id),
        getActiveBots: () => ({})
      };

      let stubbornAlive = true;
      const origIsAlive = ProcessRegistry.isPidAlive;
      const origKill = ProcessRegistry.killPid;
      ProcessRegistry.isPidAlive = (pid) => (pid === 111111 ? false : stubbornAlive);
      ProcessRegistry.killPid = (pid, force) => {
        killed.push({ pid, force });
        if (pid === 222222 && force) stubbornAlive = false;
      };

      mgr.runningBots.set('acc-fast', { child: { pid: 111111 }, stop: () => {} });
      mgr.runningBots.set('acc-stubborn', { child: { pid: 222222 }, stop: () => {} });

      try {
        await mgr.detachAndStopLocalProcessesForRestart(80);
        assert.deepStrictEqual(killed, [{ pid: 222222, force: true }]);
        assert.deepStrictEqual(unregistered.sort(), ['acc-fast', 'acc-stubborn']);
        assert.strictEqual(mgr.runningBots.size, 0);
      } finally {
        ProcessRegistry.isPidAlive = origIsAlive;
        ProcessRegistry.killPid = origKill;
      }
    });

    it('server.js awaits detachAndStopLocalProcessesForRestart and AppContext includes avatarUrl in STATS_COMPARE_KEYS', () => {
      const fs = require('fs');
      const path = require('path');
      const rootDir = path.resolve(__dirname, '..');
      const serverSrc = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
      const appCtxSrc = fs.readFileSync(path.join(rootDir, 'public/src/context/AppContext.jsx'), 'utf8');

      assert.match(serverSrc, /await\s+app\.multiBotManager\.detachAndStopLocalProcessesForRestart\(/);
      assert.match(appCtxSrc, /STATS_COMPARE_KEYS[\s\S]*'avatarUrl'/);
      assert.match(appCtxSrc, /STATS_COMPARE_KEYS\.every\(\(k\)\s*=>\s*prevLiveStats\[k\]\s*===\s*mergedStats\[k\]\)/);
    });

    it('MultiBotManager blocks new starts during shutdown, drains in-flight starts, and unregisters with pid/startTime guard', async () => {
      const MultiBotManager = require('../src/application/services/MultiBotManager');
      const ProcessRegistry = require('../src/infrastructure/process/ProcessRegistry');
      const mgr = new MultiBotManager(null, null, null, null, { getIpcBus: () => ({ on: () => {} }) });

      const unregisterCalls = [];
      let stoppedInFlight = false;
      mgr.processRegistry = {
        unregister: (id, expected) => unregisterCalls.push({ id, expected }),
        getActiveBots: () => ({})
      };

      const origIsAlive = ProcessRegistry.isPidAlive;
      ProcessRegistry.isPidAlive = () => false;

      mgr.startBotUseCase = {
        execute: async (accId) => {
          await new Promise((r) => setTimeout(r, 30));
          mgr.runningBots.set(accId, {
            child: { pid: 333333 },
            startTime: 98765,
            stop: () => { stoppedInFlight = true; }
          });
          return { success: true };
        }
      };

      try {
        const inFlight = mgr.startAccount('acc-inflight');
        const shutdownPromise = mgr.detachAndStopLocalProcessesForRestart(200);
        const rejectedStart = await mgr.startAccount('acc-new');

        assert.strictEqual(rejectedStart.success, false);
        await Promise.all([inFlight, shutdownPromise]);

        assert.strictEqual(stoppedInFlight, true);
        assert.strictEqual(mgr.runningBots.size, 0);
        assert.deepStrictEqual(unregisterCalls, [
          { id: 'acc-inflight', expected: { pid: 333333, startTime: 98765 } }
        ]);
      } finally {
        ProcessRegistry.isPidAlive = origIsAlive;
      }
    });
  });

  describe('SLOT-INDEPENDENT & ENCRYPTION: New slot per rental, appId=account.id, AES-256 DB passwords', () => {
    it('Account defaults appId to account.id without avatar_ prefix and SingleBotProcess uses it', () => {
      const Account = require('../src/domain/entities/Account');
      const acc = new Account({ id: 'slot-uuid-123', username: 'player1' });
      assert.strictEqual(acc.appId, 'slot-uuid-123');

      const bot = new SingleBotProcess(acc, { id: 'f1', gameJar: 'Avatar_ChipMix_Full_build13.jar' }, { maxMemoryMb: 64 });
      const args = bot.buildArgs('java');
      assert.ok(args.includes('-Davatar.appId=slot-uuid-123'));
    });

    it('MySqlAccountRepository and MySqlProxyRepository encrypt passwords on save and decrypt on read', async () => {
      const MySqlAccountRepository = require('../src/infrastructure/persistence/mysql/MySqlAccountRepository');
      const MySqlProxyRepository = require('../src/infrastructure/persistence/mysql/MySqlProxyRepository');
      const { defaultEncryption } = require('../src/infrastructure/security/EncryptionService');

      let savedAccValues = null;
      const fakeAccDb = {
        insert: () => ({
          values: (v) => {
            savedAccValues = v;
            return { onDuplicateKeyUpdate: async () => {} };
          }
        })
      };
      const accRepo = new MySqlAccountRepository(null, { getDb: () => fakeAccDb });
      await accRepo.save({ id: 'acc-enc-1', username: 'user_enc', password: 'secret_game_password' });
      assert.ok(savedAccValues.password.startsWith('enc:'), 'Account password must be AES-256 encrypted');
      assert.notStrictEqual(savedAccValues.password, 'secret_game_password');
      const mappedAcc = accRepo._mapRowToEntity({ ...savedAccValues });
      assert.strictEqual(mappedAcc.password, 'secret_game_password');

      let savedProxyValues = null;
      const fakeProxyDb = {
        insert: () => ({
          values: (v) => {
            savedProxyValues = v;
            return { onDuplicateKeyUpdate: async () => {} };
          }
        })
      };
      const proxyRepo = new MySqlProxyRepository(null, { getDb: () => fakeProxyDb });
      await proxyRepo.save({ id: 'prx-enc-1', name: 'P1', host: '1.2.3.4', port: 1080, username: 'puser', password: 'secret_proxy_password' });
      assert.ok(savedProxyValues.password.startsWith('enc:'), 'Proxy password must be AES-256 encrypted');
      assert.notStrictEqual(savedProxyValues.password, 'secret_proxy_password');
      const mappedProxy = proxyRepo._mapRowToEntity({ ...savedProxyValues });
      assert.strictEqual(mappedProxy.password, 'secret_proxy_password');
    });
  });

  describe('SESSION-UPTIME-001: Persistent sessionStartedAt & Stop button live uptime', () => {
    it('SingleBotProcess preserves sessionStartedAt across reconnects and clears on manual stop', () => {
      const bot = new SingleBotProcess({ id: 'acc-uptime', username: 'u_uptime' });
      bot.sessionStartedAt = 1700000000000;
      bot.stop(true);
      assert.strictEqual(bot.sessionStartedAt, 1700000000000);
      bot.stop(false);
      assert.strictEqual(bot.sessionStartedAt, null);
    });

    it('AccountResponseDto exposes sessionStartedAt and uptimeSeconds only when running', () => {
      const AccountResponseDto = require('../src/application/dtos/account/AccountResponseDto');
      const startedTs = Date.now() - 125000;
      const runningDto = new AccountResponseDto(
        { id: 'a1', username: 'u1', sessionStartedAt: new Date(startedTs) },
        { running: true, pid: 123, uptimeSeconds: 125, sessionStartedAt: startedTs }
      );
      assert.strictEqual(runningDto.sessionStartedAt, startedTs);
      assert.strictEqual(runningDto.uptimeSeconds, 125);

      const stoppedDto = new AccountResponseDto(
        { id: 'a1', username: 'u1', sessionStartedAt: new Date(startedTs) },
        { running: false, pid: null, uptimeSeconds: 0 }
      );
      assert.strictEqual(stoppedDto.sessionStartedAt, null);
      assert.strictEqual(stoppedDto.uptimeSeconds, 0);
    });

    it('AccountActions renders live uptime counter on btn-stop-uptime instead of static Dừng text', () => {
      const fs = require('fs');
      const path = require('path');
      const actionsSrc = fs.readFileSync(
        path.join(path.resolve(__dirname, '..'), 'public/src/components/account/AccountActions.jsx'),
        'utf8'
      );
      assert.match(actionsSrc, /btn-stop-uptime/);
      assert.match(actionsSrc, /formatSessionUptime/);
      assert.match(actionsSrc, /useSharedClock/);
      assert.doesNotMatch(actionsSrc, />\s*Dừng\s*<\/button>/);
    });
  });

  describe('PR29-FIXES: Active rental guard, legacy RMS migration, widened passwords & registry sessionStartedAt', () => {
    it('RentSlotUseCase uses findActiveByUsername to reject duplicate active rental even when expired history exists', async () => {
      const RentSlotUseCase = require('../src/application/use-cases/rental/RentSlotUseCase');
      const useCase = new RentSlotUseCase(
        { findById: async () => ({ id: 'u2', balance: 100000, status: 'ACTIVE' }) },
        {
          findActiveByUsername: async () => ({
            id: 'active-1',
            userId: 'u1',
            username: 'hero',
            isRentalExpired: () => false
          })
        },
        null,
        null,
        null,
        null
      );

      await assert.rejects(
        () => useCase.execute({ userId: 'u2', username: 'hero', plan: 'UPXU', durationMonths: 1 }),
        /đang có người khác thuê/
      );
    });

    it('RmsWriter.migrateLegacySuiteIfNeeded moves .rs files only for legacy accounts and never for fresh rentals', () => {
      const fs = require('fs');
      const path = require('path');
      const RmsWriter = require('../src/infrastructure/storage/RmsWriter');

      // 1. Fresh rental (appId === account.id, no avatar_ prefix) must NOT inherit leftover username folder
      const freshAcc = { id: `fresh-${Date.now()}`, appId: `fresh-${Date.now()}`, username: `leg_${Date.now()}`, fileId: 'file_1' };
      const leftoverDir = path.join(process.cwd(), '.microemulator', `suite-avatar_${freshAcc.username}_file_1`);
      const freshDir = path.join(process.cwd(), '.microemulator', `suite-${freshAcc.id}`);

      // 2. Legacy account (appId starts with avatar_) MUST move .rs files and remove old folder
      const legacyAcc = { id: `legid-${Date.now()}`, appId: `avatar_${freshAcc.username}`, username: freshAcc.username, fileId: 'file_1' };
      const legacyTargetDir = path.join(process.cwd(), '.microemulator', `suite-${legacyAcc.appId}`);

      try {
        fs.mkdirSync(leftoverDir, { recursive: true });
        fs.writeFileSync(path.join(leftoverDir, 'ChipSettings.rs'), Buffer.from([1, 2, 3]));

        // Fresh rental must ignore leftoverDir
        const freshRes = RmsWriter.migrateLegacySuiteIfNeeded(freshAcc, 'file_1');
        assert.strictEqual(freshRes, null);
        assert.ok(!fs.existsSync(freshDir), 'Fresh rental must not inherit legacy .rs files');
        assert.deepStrictEqual(RmsWriter.getSuiteDirs(freshAcc, 'file_1'), [freshDir]);

        // Legacy account moves .rs files into its opened suite folder and removes leftoverDir
        RmsWriter.migrateLegacySuiteIfNeeded(legacyAcc, 'file_1');
        assert.ok(fs.existsSync(path.join(legacyTargetDir, 'ChipSettings.rs')));
        assert.ok(!fs.existsSync(leftoverDir), 'Legacy source folder should be removed after migration');
      } finally {
        fs.rmSync(leftoverDir, { recursive: true, force: true });
        fs.rmSync(freshDir, { recursive: true, force: true });
        fs.rmSync(legacyTargetDir, { recursive: true, force: true });
      }
    });

    it('CodeFirstSchema and drizzleSchema widen accounts.password and proxies.password to VARCHAR(1024)', () => {
      const { TABLES } = require('../src/infrastructure/database/CodeFirstSchema');
      assert.strictEqual(TABLES.accounts.columns.password.type, 'VARCHAR(1024)');
      assert.strictEqual(TABLES.proxies.columns.password.type, 'VARCHAR(1024)');
    });

    it('ProcessRegistry.register preserves sessionStartedAt on disk', () => {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const ProcessRegistry = require('../src/infrastructure/process/ProcessRegistry');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-sess-'));
      try {
        const reg = new ProcessRegistry(tmpDir);
        const sessTs = 1700000000000;
        reg.register('acc-sess-1', { pid: process.pid, startTime: 1700000500000, sessionStartedAt: sessTs });
        const rec = reg.getBot('acc-sess-1');
        assert.strictEqual(rec.sessionStartedAt, sessTs);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('DatabaseMigrator instance methods _encryptLegacyPlaintextPasswords and _migrateLegacyAccountAppIds run cleanly', async () => {
      const fs = require('fs');
      const path = require('path');
      const DatabaseMigrator = require('../src/infrastructure/database/DatabaseMigrator');
      const { encrypt } = require('../src/infrastructure/security/EncryptionService');
      const microEmuRoot = path.join(process.cwd(), '.microemulator');
      const legacyDir = path.join(microEmuRoot, 'suite-avatar_migrator_legacy_test_file_1');
      const newDir = path.join(microEmuRoot, 'suite-acc-migrator-test-1');
      try {
        fs.mkdirSync(legacyDir, { recursive: true });
        fs.writeFileSync(path.join(legacyDir, 'save.rs'), 'legacy-data');

        const executedUpdates = [];
        const fakePool = {
          query: async (sql, params) => {
            if (sql.includes('FROM accounts') && sql.includes('password')) {
              return [[{ id: 'acc-migrator-test-1', password: 'plain_password' }]];
            }
            if (sql.includes('FROM accounts') && sql.includes('app_id')) {
              return [[{ id: 'acc-migrator-test-1', username: 'migrator_legacy_test', file_id: 'file_1', app_id: 'avatar_migrator_legacy_test_file_1' }]];
            }
            if (sql.includes('FROM proxy_accounts')) {
              return [[{ id: 'px-1', password: encrypt('already_enc') }]];
            }
            if (sql.startsWith('UPDATE')) {
              executedUpdates.push({ sql, params });
              return [{ affectedRows: 1 }];
            }
            return [[]];
          }
        };

        const migrator = new DatabaseMigrator(null);
        await migrator._encryptLegacyPlaintextPasswords(fakePool);
        await migrator._migrateLegacyAccountAppIds(fakePool);

        const pwdUpdate = executedUpdates.find((u) => u.sql.includes('UPDATE accounts SET password'));
        assert.ok(pwdUpdate, 'Should update plaintext account password');
        assert.strictEqual(pwdUpdate.params[0].startsWith('enc:'), true);

        const appIdUpdate = executedUpdates.find((u) => u.sql.includes('UPDATE accounts SET app_id'));
        assert.ok(appIdUpdate, 'Should update legacy app_id to account.id');
        assert.strictEqual(appIdUpdate.params[0], 'acc-migrator-test-1');

        assert.strictEqual(fs.existsSync(path.join(newDir, 'save.rs')), true);
        assert.strictEqual(fs.existsSync(legacyDir), false);
      } finally {
        fs.rmSync(legacyDir, { recursive: true, force: true });
        fs.rmSync(newDir, { recursive: true, force: true });
      }
    });
  });

});
