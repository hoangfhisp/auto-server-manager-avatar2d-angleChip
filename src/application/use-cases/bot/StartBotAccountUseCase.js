const SingleBotProcess = require('../../../infrastructure/process/SingleBotProcess');
const JavaDetector = require('../../../infrastructure/process/JavaDetector');
const ServerLimitRule = require('../../../domain/rules/ServerLimitRule');
const ProxyChecker = require('../../../infrastructure/network/ProxyChecker');
const ProcessRegistry = require('../../../infrastructure/process/ProcessRegistry');
const { BadRequestException, NotFoundException } = require('../../../domain/errors');
const { formatLogTimestamp } = require('../../../shared/utils/formatters');

/**
 * StartBotAccountUseCase (Application Layer - Use Case)
 * Encapsulates validation, quota checking, proxy testing, and instantiation
 * of a bot process for a single game account.
 * Powered 100% by MySQL Repositories (Database-Driven, zero config.json dependency).
 */
class StartBotAccountUseCase {
  constructor(multiBotManager, accountRepo, fileRepo, proxyRepo, settingRepo, sseEventBus) {
    this.multiBotManager = multiBotManager;
    this.accountRepo = accountRepo;
    this.fileRepo = fileRepo;
    this.proxyRepo = proxyRepo;
    this.settingRepo = settingRepo;
    this.sseEventBus = sseEventBus;
    this.startingLocks = new Set();
    this.allocationEngine = null;
  }

  setAllocationEngine(engine) {
    this.allocationEngine = engine;
  }

  async execute(accountId, options = {}) {
    if (this.multiBotManager.isShuttingDown) {
      return { success: false, message: 'Hệ thống đang khởi động lại, không thể khởi chạy bot mới lúc này.' };
    }
    if (this.startingLocks.has(accountId)) {
      return { success: true, message: `Tài khoản đang trong tiến trình khởi chạy, xin chờ...` };
    }
    if (this.multiBotManager.isAccountRunning(accountId)) {
      return { success: true, message: `Tài khoản đang chạy rồi.` };
    }
    this.startingLocks.add(accountId);

    try {
      // 1. Fetch Account directly from MySQL
      const account = await this.accountRepo.findById(accountId);
      if (!account) {
        throw new NotFoundException(`Không tìm thấy tài khoản với ID [${accountId}]!`);
      }

      if (account.isEmptySlot && account.isEmptySlot()) {
        throw new BadRequestException('Slot bot này đang để trống, chưa có thông tin đăng nhập! Vui lòng bấm "Đổi Nick Úp" hoặc "Gắn Nick" trước khi chạy.');
      }

      // 2. Fetch File Profile directly from MySQL
      const fileId = account.fileId || (await this.fileRepo.getActiveFileId()) || 'file_1';
      const fileProfile = await this.fileRepo.findById(fileId);
      if (!fileProfile) {
        throw new NotFoundException(`Không tìm thấy cấu hình File/Profile cho tài khoản này!`);
      }

      // 3. Cross-worker check: if already running in local RAM or on OS, return idempotent success
      if (this.multiBotManager.isAccountRunning(accountId)) {
        return { success: true, message: `Tài khoản [${account.username}] đang chạy rồi.` };
      }

      // 4. Check server / file limits
      const allRunning = await this.multiBotManager.getRunningAccounts();
      const otherRunning = allRunning.filter(a => a.id !== accountId);

      // 4.1 Chặn chạy đồng thời nếu nick game đang chạy ở Slot khác (Lựa chọn 2.B)
      if (account.username && account.username.trim()) {
        const cleanUser = account.username.trim().toLowerCase();
        const conflictSlot = otherRunning.find(r =>
          r.username && r.username.trim().toLowerCase() === cleanUser
        );
        if (conflictSlot) {
          throw new BadRequestException(
            `Tài khoản game [${account.username.trim()}] hiện đang được treo tại một Slot khác trên hệ thống. Vui lòng tắt bot ở Slot kia trước khi bật!`
          );
        }

        for (const startingId of this.startingLocks) {
          if (startingId !== accountId) {
            const startingAcc = await this.accountRepo.findById(startingId);
            if (startingAcc && startingAcc.username && startingAcc.username.trim().toLowerCase() === cleanUser) {
              throw new BadRequestException(
                `Tài khoản game [${account.username.trim()}] đang trong quá trình khởi chạy tại một Slot khác. Vui lòng đợi hoặc tắt bot ở Slot kia!`
              );
            }
          }
        }
      }

      // 5. Check rental expiration
      if (account.isRentalExpired()) {
        throw new BadRequestException(`Tài khoản bot [${account.username}] đã hết hạn thuê! Vui lòng gia hạn để tiếp tục chạy.`);
      }

      const ownerUserId = account.userId || null;
      const isCustomerRental = Boolean(account.rentalPlan);
      let proxy = null;

      // 5.1 ĐẢM BẢO PROXY SỐNG KHẢ DỤNG QUA RESOURCE ALLOCATION ENGINE (CLEAN ARCHITECTURE)
      if (this.allocationEngine) {
        const proxyCheck = await this.allocationEngine.ensureHealthyProxyForBot(account, otherRunning);
        if (proxyCheck.changed) {
          this.sseEventBus?.broadcast?.('proxy-status-changed', { accountId: account.id, proxyId: proxyCheck.proxy?.id, userId: ownerUserId });
          this.sseEventBus?.broadcast?.('bot-status-changed', { accountId: account.id, userId: ownerUserId });
          if (proxyCheck.reason && this.sseEventBus?.addLog) {
            this.sseEventBus.addLog({
              type: 'info',
              accountId: account.id,
              username: account.username,
              userId: ownerUserId,
              text: `🔄 ${proxyCheck.reason}`
            });
          }
        }
        if (proxyCheck.waitMessage) {
          throw new BadRequestException(proxyCheck.waitMessage);
        }
        if (proxyCheck.error && isCustomerRental) {
          throw new BadRequestException(proxyCheck.error);
        }
        proxy = proxyCheck.proxy;
      } else {
        proxy = account.proxyId ? await this.proxyRepo.findById(account.proxyId) : null;
      }

      if (isCustomerRental && (!account.proxyId || !proxy)) {
        throw new BadRequestException(`[SECURITY BLOCK] Tài khoản thuê của khách [${account.username}] bắt buộc phải có Proxy khả dụng để bảo vệ IP máy chủ!`);
      }

      ServerLimitRule.validateCanRun(otherRunning, account, proxy, fileProfile?.maxAccounts || 6);
      if (proxy) {
        ServerLimitRule.validateProxyLimit(otherRunning, account, proxy);
      }

    // 6. Fetch Global System Settings from MySQL
    const config = await this.settingRepo.getCompleteConfig();

    // 7. Locate Java runtime
    const javaBin = JavaDetector.findJavaExecutable(config.javaPath);
    if (!javaBin) {
      throw new Error('Không tìm thấy Java runtime. Vui lòng cài đặt Java hoặc Portable JRE!');
    }

    // Attach dynamic allowedFeatures based on rentalPlan
    if (account.rentalPlan && !account.allowedFeatures) {
      try {
        const rules = await this.settingRepo.get('rental_allocation_rules');
        const plan = rules?.plans?.[account.rentalPlan];
        if (plan && Array.isArray(plan.features)) {
          account.allowedFeatures = plan.features;
        }
      } catch (e) {}
    }

    // Xóa cờ pendingReset trong Database ngay khi chuẩn bị chạy bot (chỉ chạy 1 lần duy nhất)
    if (account.pendingReset) {
      const needReset = true;
      account.pendingReset = false;
      await this.accountRepo.save(account);
      account.pendingReset = needReset; // Truyền cờ sang SingleBotProcess cho phiên chạy này
    }

    // 8. Instantiate SingleBotProcess with injected Proxy entity
    const botProcess = new SingleBotProcess(account, fileProfile, config, proxy);
    const rawSessionStartedAt = (options && options.restoreSessionStartedAt)
      ? Number(options.restoreSessionStartedAt)
      : ((options && options.isServerRestore && account.sessionStartedAt)
        ? new Date(account.sessionStartedAt).getTime()
        : Date.now());
    const sessionStartedAtMs = Number.isFinite(rawSessionStartedAt) && rawSessionStartedAt > 0
      ? rawSessionStartedAt
      : Date.now();
    botProcess.sessionStartedAt = sessionStartedAtMs;
    if (options && options.restoreAutoType) {
      botProcess.autoState = {
        isRunning: true,
        autoType: options.restoreAutoType,
        status: 'running',
        message: `Khôi phục ${botProcess.getFriendlyName(options.restoreAutoType)}...`
      };
    }

    botProcess.on('log', (entry) => {
      this.sseEventBus.addLog({ ...entry, userId: entry?.userId ?? ownerUserId });
    });

    botProcess.on('stats', (data) => {
      this.multiBotManager.processRegistry.update(accountId, { stats: data.stats });
      this.sseEventBus.broadcast('bot-stats', { ...data, userId: ownerUserId });
    });

    botProcess.on('account-status', (data) => {
      this.multiBotManager.processRegistry.update(accountId, { accountState: data.state });
      this.sseEventBus.broadcast('bot-account-status', { ...data, userId: ownerUserId });
    });

    botProcess.on('auto-status', (data) => {
      this.multiBotManager.processRegistry.update(accountId, { autoState: data.autoState });
      this.sseEventBus.broadcast('bot-auto-status', { ...data, userId: ownerUserId });
      if (data.autoState) {
        if (data.autoState.isRunning && data.autoState.autoType && !data.autoState.subTask) {
          this.multiBotManager.persistAutoState(accountId, data.autoState.autoType).catch(() => {});
        } else if (data.autoState.status === 'finished' || data.autoState.finished || (!data.autoState.isRunning && data.autoState.status === 'idle')) {
          this.multiBotManager.persistAutoState(accountId, null).catch(() => {});
        }
      }
    });

    botProcess.on('event-status', (data) => {
      this.multiBotManager.processRegistry.update(accountId, { eventState: data.eventState });
      this.sseEventBus.broadcast('bot-event-status', { ...data, userId: ownerUserId });
    });

    botProcess.on('proxy-expired', async ({ proxyId, reason }) => {
      await this.multiBotManager.markProxyExpired(proxyId, reason, accountId);
    });

    botProcess.on('process-error', (errData) => {
      this.sseEventBus.addLog({
        timestamp: formatLogTimestamp(),
        type: 'error',
        accountId,
        username: account.username,
        userId: ownerUserId,
        text: `❌ Lỗi tiến trình bot: ${errData.error?.message || errData.error}`
      });
    });

    botProcess.on('error', (errData) => {
      // Guard against unhandled error event crashes in Node.js
      console.warn(`[StartBotAccountUseCase] Bot process error event [${accountId}]:`, errData);
    });

    botProcess.on('stopped', async ({ accountId: stoppedId, wasManual, isTargetReached, isPermanentError }) => {
      this.multiBotManager.processRegistry.unregister(stoppedId);
      if (wasManual || isTargetReached || isPermanentError) {
        this.multiBotManager.runningBots.delete(stoppedId);
        if (this.accountRepo && typeof this.accountRepo.updateSessionStartedAt === 'function') {
          this.accountRepo.updateSessionStartedAt(stoppedId, null).catch(() => {});
        }
        await this.multiBotManager.persistRunningState();
      }
      const runningCount = (await this.multiBotManager.getRunningAccounts()).length;
      this.sseEventBus.broadcast('bot-status-changed', {
        accountId: stoppedId,
        userId: ownerUserId,
        running: false,
        runningCount
      });
    });

      // Double check before spawning in case a process was already attached or shutdown began
      if (this.multiBotManager.isShuttingDown) {
        return { success: false, message: 'Hệ thống đang khởi động lại, đã hủy khởi chạy bot.' };
      }
      if (this.multiBotManager.isAccountRunning(accountId)) {
        return { success: true, message: `Tài khoản [${account.username}] đang chạy rồi.` };
      }

      // Terminate any stale zombie process registered for this account before spawning a new one
      const activeBots = this.multiBotManager.processRegistry.getActiveBots();
      if (activeBots[accountId] && activeBots[accountId].pid && ProcessRegistry.isPidAlive(activeBots[accountId].pid)) {
        try {
          ProcessRegistry.killPid(activeBots[accountId].pid, true);
        } catch (e) {}
      }

      const started = botProcess.start(javaBin);
      if (started && botProcess.child && botProcess.child.pid) {
        this.multiBotManager.runningBots.set(accountId, botProcess);

        // Register with Shared Process Registry on disk
        this.multiBotManager.processRegistry.register(accountId, {
          userId: ownerUserId,
          username: account.username,
          serverId: account.serverId !== undefined ? account.serverId : 0,
          serverName: account.serverName || '',
          fileId: fileId,
          pid: botProcess.child.pid,
          startTime: botProcess.startTime || Date.now(),
          sessionStartedAt: sessionStartedAtMs,
          stats: botProcess.playerStats,
          accountState: botProcess.accountState,
          autoState: botProcess.autoState,
          eventState: botProcess.eventState || null
        });

        if (this.accountRepo && typeof this.accountRepo.updateSessionStartedAt === 'function') {
          this.accountRepo.updateSessionStartedAt(accountId, new Date(sessionStartedAtMs)).catch(() => {});
        }
        await this.multiBotManager.persistRunningState();
        const runningCount = (await this.multiBotManager.getRunningAccounts()).length;
        this.sseEventBus.broadcast('bot-status-changed', {
          accountId,
          userId: ownerUserId,
          running: true,
          runningCount
        });
      }

      return {
        success: started,
        message: started ? `Đã bắt đầu treo tài khoản [${account.username}]!` : 'Không thể khởi chạy bot.'
      };
    } finally {
      this.startingLocks.delete(accountId);
    }
  }


}

module.exports = StartBotAccountUseCase;
