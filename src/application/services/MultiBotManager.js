const EventEmitter = require('events');
const ProcessRegistry = require('../../infrastructure/process/ProcessRegistry');
const CrossProcessBus = require('../../infrastructure/ipc/CrossProcessBus');
const StartBotAccountUseCase = require('../use-cases/bot/StartBotAccountUseCase');
const StopBotAccountUseCase = require('../use-cases/bot/StopBotAccountUseCase');
const { DateTimeUtil } = require('../../shared/utils/dateTime');
const { formatLogTimestamp } = require('../../shared/utils/formatters');
const ProxyChecker = require('../../infrastructure/network/ProxyChecker');

/**
 * MultiBotManager (Application Layer)
 * Manages concurrent bot instances across single or multiple cPanel lsnode workers.
 * Features Cross-Worker Process Registry, Shared IPC Bus, and OS PID Liveness Verification.
 * Powered 100% by MySQL Repositories (Database-Driven, zero config.json dependency).
 */
class MultiBotManager extends EventEmitter {
  constructor(accountRepo, fileRepo, proxyRepo, settingRepo, sseEventBus) {
    super();
    this.accountRepo = accountRepo;
    this.fileRepo = fileRepo;
    this.proxyRepo = proxyRepo;
    this.settingRepo = settingRepo;
    this.sseEventBus = sseEventBus;
    this.proxyVnApiClient = null;

    this.runningBots = new Map(); // Local worker Map: accountId -> SingleBotProcess
    this.runningAutoMap = new Map(); // accountId -> active autoType (persisted across server restarts)
    this.isShuttingDown = false;
    this._inFlightStarts = new Set();
    this._pendingRestoreIds = new Set();
    this._restoreCancelled = false;
    this._restoreWaitWake = null;
    this.processRegistry = new ProcessRegistry();
    this.ipcBus = sseEventBus && sseEventBus.getIpcBus ? sseEventBus.getIpcBus() : new CrossProcessBus();

    this.startBotUseCase = new StartBotAccountUseCase(
      this,
      this.accountRepo,
      this.fileRepo,
      this.proxyRepo,
      this.settingRepo,
      this.sseEventBus
    );
    this.stopBotUseCase = new StopBotAccountUseCase(
      this,
      this.accountRepo,
      this.sseEventBus
    );

    // Listen to remote commands from other workers (e.g. Stop / Auto / Setup dispatched by Phone)
    this.ipcBus.on('remote-command', (cmd) => {
      if (!cmd || !cmd.accountId) return;
      if (this.runningBots.has(cmd.accountId)) {
        const botProcess = this.runningBots.get(cmd.accountId);
        if (cmd.action === 'stop') {
          this.stopAccount(cmd.accountId);
        } else if (cmd.action === 'auto') {
          const { autoType, action } = cmd.payload || {};
          botProcess.triggerAuto(autoType, action);
        } else if (cmd.action === 'setup') {
          const { targetCoins, upDays } = cmd.payload || {};
          botProcess.applySetup(targetCoins, upDays);
        } else if (cmd.action === 'farmSettings') {
          botProcess.applyFarmSettings(cmd.payload);
        } else if (cmd.action === 'diamondSettings') {
          botProcess.applyDiamondSettings(cmd.payload);
        } else if (cmd.action === 'fishSettings') {
          botProcess.applyFishSettings(cmd.payload);
        } else if (cmd.action === 'sellOreSettings') {
          botProcess.applySellOreSettings(cmd.payload);
        } else if (cmd.action === 'resetData') {
          botProcess.resetData();
        }
      }
    });
  }

  isAccountRunning(accountId) {
    if (!accountId) return false;
    if (this.runningBots.has(accountId) && this.runningBots.get(accountId).getStatus().running) {
      return true;
    }
    return this.processRegistry.isAccountRunning(accountId);
  }

  async getRunningAccounts() {
    let accounts = [];
    if (this.accountRepo) {
      try {
        accounts = await this.accountRepo.findAll();
      } catch (e) {}
    }
    const activeRegistry = this.processRegistry.getActiveBots();
    const runningList = [];

    for (const acc of accounts) {
      if (this.runningBots.has(acc.id) && this.runningBots.get(acc.id).getStatus().running) {
        runningList.push(acc);
      } else if (activeRegistry[acc.id] && activeRegistry[acc.id].pid && ProcessRegistry.isPidAlive(activeRegistry[acc.id].pid)) {
        runningList.push(acc);
      }
    }
    return runningList;
  }

  async getRunningBotsInFile(fileId) {
    const runningAccs = await this.getRunningAccounts();
    return runningAccs.filter(a => (a.fileId || 'file_1') === fileId);
  }

  async startAccount(accountId, options = {}) {
    if (this.isShuttingDown) {
      return { success: false, message: 'Hệ thống đang khởi động lại, không thể khởi chạy bot mới lúc này.' };
    }
    const startPromise = Promise.resolve().then(() => this.startBotUseCase.execute(accountId, options));
    this._inFlightStarts.add(startPromise);
    try {
      return await startPromise;
    } finally {
      this._inFlightStarts.delete(startPromise);
    }
  }

  async stopAccount(accountId) {
    if (accountId && this._pendingRestoreIds) {
      this._pendingRestoreIds.delete(accountId);
    }
    return this.stopBotUseCase.execute(accountId);
  }

  /**
   * Safely restarts an account's Java bot process:
   * Stops current running bot, waits for OS PID cleanup, then restarts with fresh DB config.
   * @param {string} accountId
   */
  async restartAccount(accountId) {
    if (!accountId) return;
    const isRunning = this.isAccountRunning(accountId);
    if (!isRunning) return;

    try {
      await this.stopAccount(accountId);
    } catch (e) {
      console.warn(`[MultiBotManager] Lỗi khi dừng account [${accountId}] để restart:`, e.message);
    }

    // Wait 1.2s for OS process exit and socket cleanup
    await new Promise(resolve => setTimeout(resolve, 1200));

    try {
      return await this.startAccount(accountId);
    } catch (e) {
      console.error(`[MultiBotManager] Lỗi khi khởi động lại account [${accountId}]:`, e.message);
      throw e;
    }
  }

  async stopAll() {
    this._restoreCancelled = true;
    if (this._pendingRestoreIds) {
      this._pendingRestoreIds.clear();
    }
    if (this._restoreWaitWake) {
      const wake = this._restoreWaitWake;
      this._restoreWaitWake = null;
      wake();
    }

    // 1. Stop all local processes
    for (const [accId, botProcess] of this.runningBots.entries()) {
      botProcess.stop();
      this.processRegistry.unregister(accId);
    }
    this.runningBots.clear();
    this.runningAutoMap.clear();

    // 2. Stop all remote processes in registry
    const activeBots = this.processRegistry.getActiveBots();
    for (const [accId, rec] of Object.entries(activeBots)) {
      this.ipcBus.sendCommand(accId, 'stop');
      if (rec.pid) {
        ProcessRegistry.killPid(rec.pid, true);
      }
      this.processRegistry.unregister(accId);
    }

    await this.persistRunningState();
    await this.persistAllAutoStates();

    this.sseEventBus.addLog({
      type: 'warn',
      adminOnly: true,
      text: '⏹️ Đã dừng tất cả các tiến trình bot đang chạy.'
    });

    this.sseEventBus.broadcast('bot-status-changed', {
      runningCount: 0,
      adminOnly: true
    });

    return { success: true, message: 'Đã dừng tất cả bot.' };
  }

  async persistAllAutoStates() {
    if (!this.settingRepo) return;
    try {
      const obj = {};
      for (const [accId, autoType] of this.runningAutoMap.entries()) {
        if (autoType) obj[accId] = autoType;
      }
      await this.settingRepo.set('runningAutoStates', obj);
    } catch (e) {
      console.error('Error persisting running auto states to MySQL:', e.message);
    }
  }

  async persistAutoState(accountId, autoType) {
    if (!accountId) return;
    if (autoType) {
      if (this.runningAutoMap.get(accountId) === autoType) return;
      this.runningAutoMap.set(accountId, autoType);
    } else {
      if (!this.runningAutoMap.has(accountId)) return;
      this.runningAutoMap.delete(accountId);
    }
    await this.persistAllAutoStates();
  }

  async persistRunningState() {
    if (!this.settingRepo) return;
    try {
      const runningAccs = await this.getRunningAccounts();
      const mergedIds = new Set(runningAccs.map(a => a.id));
      if (this._pendingRestoreIds && this._pendingRestoreIds.size > 0) {
        for (const pendingId of this._pendingRestoreIds) {
          mergedIds.add(pendingId);
        }
      }
      const runningIds = Array.from(mergedIds);
      await this.settingRepo.set('runningAccountIds', runningIds);
      await this.settingRepo.set('botRunningState', runningIds.length > 0);
    } catch (e) {
      console.error('Error persisting running state to MySQL:', e.message);
    }
  }

  async resumePreviousRunningBots() {
    if (!this.settingRepo) return;
    try {
      const autoStart = await this.settingRepo.get('autoStart');
      if (autoStart === false || autoStart === 'false') return;

      const savedRunningIds = (await this.settingRepo.get('runningAccountIds')) || [];
      const idList = Array.isArray(savedRunningIds) ? savedRunningIds : [];

      if (idList.length === 0) {
        const activeAccId = await this.settingRepo.get('activeAccountId');
        const botState = await this.settingRepo.get('botRunningState');
        if (activeAccId && botState) {
          idList.push(activeAccId);
        }
      }

      if (idList.length === 0) {
        console.log('⏹️ Không có nick nào đang ở trạng thái treo trước đó.');
        return;
      }

      // Khôi phục danh sách Auto đang chạy trước khi server tắt/lỗi
      let savedAutoStates = {};
      try {
        const rawAutoStates = await this.settingRepo.get('runningAutoStates');
        if (rawAutoStates && typeof rawAutoStates === 'object') {
          savedAutoStates = rawAutoStates;
          for (const [accId, autoType] of Object.entries(savedAutoStates)) {
            if (autoType) this.runningAutoMap.set(accId, autoType);
          }
        }
      } catch (e) {}

      const staggerMs = Math.max(0, Number(process.env.BOT_RESUME_STAGGER_MS ?? 2500));
      let resumedCount = 0;
      this._restoreCancelled = false;
      this._pendingRestoreIds = new Set(idList);
      console.log(`🤖 Tự động khôi phục treo ${idList.length} tài khoản Avatar từ MySQL...`);
      try {
        for (const accId of idList) {
          if (this.isShuttingDown || this._restoreCancelled) break;
          if (!this._pendingRestoreIds.has(accId)) continue;
          try {
            const regBot = this.processRegistry.getBot(accId);
            if (
              regBot &&
              regBot.pid &&
              regBot.workerPid &&
              regBot.workerPid !== process.pid &&
              !ProcessRegistry.isPidAlive(regBot.workerPid)
            ) {
              console.warn(`⚠️ [MultiBotManager] Phát hiện tiến trình bot mồ côi [${regBot.username || accId}] (PID ${regBot.pid}, worker cũ ${regBot.workerPid} đã tắt). Đang thu hồi để khởi chạy lại...`);
              ProcessRegistry.killPid(regBot.pid, true);
              this.processRegistry.unregister(accId, { pid: regBot.pid, startTime: regBot.startTime });
              await new Promise(resolve => setTimeout(resolve, 300));
              if (this.isShuttingDown || this._restoreCancelled) break;
              if (!this._pendingRestoreIds.has(accId)) continue;
            }
            if (!this.isAccountRunning(accId)) {
              if (resumedCount > 0 && staggerMs > 0) {
                await new Promise((resolve) => {
                  let timer = null;
                  const done = () => {
                    if (timer) {
                      clearTimeout(timer);
                      timer = null;
                    }
                    if (this._restoreWaitWake === done) {
                      this._restoreWaitWake = null;
                    }
                    resolve();
                  };
                  this._restoreWaitWake = done;
                  timer = setTimeout(done, staggerMs);
                });
                if (this.isShuttingDown || this._restoreCancelled) break;
                if (!this._pendingRestoreIds.has(accId)) continue;
              }
              const restoreAutoType = savedAutoStates[accId] || null;
              await this.startAccount(accId, { restoreAutoType, isServerRestore: true });
              resumedCount++;
            }
          } catch (err) {
            console.error(`❌ Không thể khôi phục tài khoản [${accId}]:`, err.message);
          } finally {
            this._pendingRestoreIds.delete(accId);
          }
        }
      } finally {
        this._pendingRestoreIds.clear();
        this._restoreWaitWake = null;
      }
    } catch (err) {
      console.error('Error in resumePreviousRunningBots:', err.message);
    }
  }

  applySetupToBot(accountId, targetCoins, upDays) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.applySetup(targetCoins, upDays);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'setup', { targetCoins, upDays });
    }
    return false;
  }

  applyFarmSettingsToBot(accountId, farmSettings) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.applyFarmSettings(farmSettings);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'farmSettings', farmSettings);
    }
    return false;
  }

  applyDiamondSettingsToBot(accountId, diamondSettings) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.applyDiamondSettings(diamondSettings);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'diamondSettings', diamondSettings);
    }
    return false;
  }

  applyFishSettingsToBot(accountId, fishSettings) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.applyFishSettings(fishSettings);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'fishSettings', fishSettings);
    }
    return false;
  }

  applySellOreSettingsToBot(accountId, sellOreSettings) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.applySellOreSettings(sellOreSettings);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'sellOreSettings', sellOreSettings);
    }
    return false;
  }

  triggerAuto(accountId, autoType = 'farm', action = 'start') {
    let friendlyName = 'Auto Farm';
    if (autoType === 'diamond' || autoType === 'kc') friendlyName = 'Auto Kim Cương';
    else if (autoType === 'fish') friendlyName = 'Auto Câu Cá';
    else if (autoType === 'sell_ore' || autoType === 'banda' || autoType === 'stone') friendlyName = 'Auto Bán Đá';

    let ok = false;
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      ok = botProcess.triggerAuto(autoType, action);
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      ok = this.ipcBus.sendCommand(accountId, 'auto', { autoType, action });
    } else {
      return {
        success: false,
        message: 'Tài khoản chưa được bật (Hãy Treo Bot trước khi kích hoạt Auto)!'
      };
    }

    if (ok) {
      this.persistAutoState(accountId, action === 'start' ? autoType : null).catch(() => {});
    }

    return {
      success: ok,
      message: ok 
        ? (action === 'start' ? `Đã gửi lệnh bật [${friendlyName}]` : `Đã gửi lệnh dừng Auto`)
        : `Không thể gửi lệnh Auto đến bot.`
    };
  }

  resetBotData(accountId) {
    if (this.runningBots.has(accountId)) {
      const botProcess = this.runningBots.get(accountId);
      return botProcess.resetData();
    } else if (this.processRegistry.isAccountRunning(accountId)) {
      return this.ipcBus.sendCommand(accountId, 'resetData');
    }
    return false;
  }

  setProxyVnApiClient(client) {
    this.proxyVnApiClient = client;
  }

  setAllocationEngine(engine) {
    this.allocationEngine = engine;
    if (this.startBotUseCase && typeof this.startBotUseCase.setAllocationEngine === 'function') {
      this.startBotUseCase.setAllocationEngine(engine);
    }
  }

  async markProxyExpired(proxyId, reason, accountId = null) {
    if (!proxyId) return;

    let proxy = null;
    let isActuallyExpired = false;
    if (this.proxyRepo) {
      try {
        proxy = await this.proxyRepo.findById(proxyId);
        if (proxy && proxy.expiresAt) {
          isActuallyExpired = new Date(proxy.expiresAt).getTime() <= Date.now();
        } else if (proxy && proxy.isExpired) {
          isActuallyExpired = true;
        }

        if (isActuallyExpired) {
          await this.proxyRepo.updateStatus(proxyId, false, true);
        } else if (proxy) {
          // Proxy còn hạn dùng nhưng lỗi mạng: chỉ tăng failCount, KHÔNG gán cờ EXPIRED
          proxy.failCount = (proxy.failCount || 0) + 1;
          await this.proxyRepo.save(proxy);
        }
      } catch (e) {
        console.error('Error updating expired proxy in MySQL:', e.message);
      }
    }

    const proxyName = proxy ? proxy.name : proxyId;
    const proxyHost = proxy ? `${proxy.host}:${proxy.port}` : '';

    if (isActuallyExpired) {
      if (this.sseEventBus) {
        let username = '';
        let ownerUserId = null;
        if (accountId && this.accountRepo) {
          try {
            const acc = await this.accountRepo.findById(accountId);
            if (acc) {
              username = acc.username;
              ownerUserId = acc.userId || null;
            }
          } catch (e) {}
        }
        this.sseEventBus.broadcast('bot-status-changed', {
          type: 'proxy-expired',
          proxyId,
          reason,
          ...(ownerUserId ? { userId: ownerUserId } : { adminOnly: true })
        });
        this.sseEventBus.addLog({
          timestamp: formatLogTimestamp(),
          type: 'error',
          accountId: accountId,
          username,
          adminOnly: true,
          text: `🛑 [PROXY ALERT]: Proxy [${proxyName}] (${proxyHost}) ĐÃ HẾT HẠN THỰC SỰ (${reason})! Đã đánh dấu cờ hết hạn.`
        });
      }
    } else {
      // Vẫn còn hạn dùng -> Thử kích hoạt đổi IP tự động nếu có thể
      let rotated = false;
      if (this.proxyVnApiClient && proxy && proxy.externalId) {
        try {
          const rotRes = await ProxyChecker.rotateProxyWithCooldown({
            proxy,
            proxyVnApiClient: this.proxyVnApiClient,
            proxyRepo: this.proxyRepo,
            multiBotManager: this,
            accountRepo: this.accountRepo
          });
          rotated = Boolean(rotRes && rotRes.rotated);
        } catch (rotErr) {
          console.warn(`[MultiBotManager] Lỗi xoay IP proxy [${proxyName}]:`, rotErr.message);
        }
      }

      if (this.sseEventBus) {
        this.sseEventBus.addLog({
          timestamp: formatLogTimestamp(),
          type: 'warn',
          accountId: accountId,
          username: '',
          adminOnly: true,
          text: `⚠️ [PROXY RECOVERY]: Proxy [${proxyName}] mất kết nối (${reason}) nhưng còn hạn dùng! ${rotated ? 'Đã tự động xoay IP mới thành công.' : 'Giữ nguyên trạng thái để thử lại, không hủy proxy.'}`
        });
      }
    }
  }

  getAllStatuses() {
    const statuses = {};
    const activeBots = this.processRegistry.getActiveBots();

    // 1. Fill from active process registry
    for (const [accId, rec] of Object.entries(activeBots)) {
      const sessionAnchor = rec.sessionStartedAt || rec.startTime;
      const uptimeSec = sessionAnchor ? Math.max(0, Math.floor((Date.now() - sessionAnchor) / 1000)) : 0;
      statuses[accId] = {
        running: true,
        userId: rec.userId || null,
        pid: rec.pid,
        workerPid: rec.workerPid,
        sessionStartedAt: sessionAnchor || null,
        uptimeSeconds: uptimeSec,
        accountState: rec.accountState || { state: 'online', message: 'Đang Treo Online', isError: false },
        autoState: rec.autoState || { isRunning: false, autoType: null, status: 'idle', message: '' },
        eventState: rec.eventState || null,
        stats: rec.stats || {
          coins: 0,
          gold: 0,
          lockedGold: 0,
          targetCoins: 0,
          earnedCoins: 0,
          collectedHearts: 0,
          startedAt: '--',
          expiresAt: 'Vĩnh viễn'
        }
      };
    }

    // 2. Overlay live local instances if any
    for (const [accId, botProcess] of this.runningBots.entries()) {
      statuses[accId] = botProcess.getStatus();
    }

    const runningAccountIds = Object.keys(statuses).filter(id => statuses[id].running);

    return {
      runningCount: runningAccountIds.length,
      runningAccountIds,
      instances: statuses
    };
  }

  async detachAndStopLocalProcessesForRestart(timeoutMs = 2000) {
    this.isShuttingDown = true;

    if (this._inFlightStarts.size > 0) {
      const drainBudgetMs = Math.min(timeoutMs, 1000);
      await Promise.race([
        Promise.allSettled(Array.from(this._inFlightStarts)),
        new Promise((resolve) => setTimeout(resolve, drainBudgetMs))
      ]);
    }

    const waitForPidExit = (pid, child, maxWaitMs) => {
      if (!pid || !ProcessRegistry.isPidAlive(pid)) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        let settled = false;
        const finish = (exited) => {
          if (settled) return;
          settled = true;
          clearInterval(pollTimer);
          clearTimeout(deadlineTimer);
          if (child && typeof child.removeListener === 'function') {
            child.removeListener('exit', onExit);
            child.removeListener('close', onExit);
          }
          resolve(exited);
        };
        const onExit = () => finish(true);
        if (child && typeof child.once === 'function') {
          child.once('exit', onExit);
          child.once('close', onExit);
        }
        const pollTimer = setInterval(() => {
          if (!ProcessRegistry.isPidAlive(pid)) {
            finish(true);
          }
        }, 100);
        const deadlineTimer = setTimeout(() => {
          finish(!ProcessRegistry.isPidAlive(pid));
        }, maxWaitMs);
      });
    };

    while (this.runningBots.size > 0) {
      const entries = Array.from(this.runningBots.entries()).map(([accId, botProcess]) => ({
        accId,
        botProcess,
        pid: botProcess?.child?.pid || null,
        startTime: botProcess?.startTime || null,
        child: botProcess?.child || null
      }));

      for (const entry of entries) {
        if (this.runningBots.get(entry.accId) === entry.botProcess) {
          this.runningBots.delete(entry.accId);
        }
        try {
          entry.botProcess.stop(true);
        } catch (e) {}
      }

      await Promise.all(entries.map((entry) => waitForPidExit(entry.pid, entry.child, timeoutMs)));

      for (const entry of entries) {
        if (entry.pid && ProcessRegistry.isPidAlive(entry.pid)) {
          ProcessRegistry.killPid(entry.pid, true);
          await waitForPidExit(entry.pid, entry.child, 200);
        }
        if (!entry.pid || !ProcessRegistry.isPidAlive(entry.pid)) {
          this.processRegistry.unregister(entry.accId, {
            pid: entry.pid,
            startTime: entry.startTime
          });
        }
      }
    }
  }
}

module.exports = MultiBotManager;
