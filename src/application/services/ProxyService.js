const ProxyChecker = require('../../infrastructure/network/ProxyChecker');
const ProxyMapper = require('../mappers/ProxyMapper');
const ServerLimitRule = require('../../domain/rules/ServerLimitRule');
const { NotFoundException, BadRequestException } = require('../../domain/errors');

/**
 * ProxyService (Application Layer)
 * Manages CRUD operations and Live/Expired Health Checks for Proxies.
 * Multi-table delete uses MySQL Transaction; Single-table operations bypass transaction.
 */
class ProxyService {
  constructor(proxyRepo, accountRepo, multiBotManager, sseEventBus = null, transactionManager = null, proxyMigrationLogRepo = null) {
    this.proxyRepo = proxyRepo;
    this.accountRepo = accountRepo;
    this.multiBotManager = multiBotManager;
    this.sseEventBus = sseEventBus || (multiBotManager ? multiBotManager.sseEventBus : null);
    this.transactionManager = transactionManager;
    this.proxyMigrationLogRepo = proxyMigrationLogRepo;
  }

  broadcastChange() {
    if (this.sseEventBus) {
      try {
        this.sseEventBus.broadcast('proxy-status-changed', { timestamp: Date.now(), adminOnly: true });
      } catch (e) {}
    }
  }

  async getProxies() {
    const proxies = await this.proxyRepo.findAll();
    const accounts = await this.accountRepo.findAll();
    const runningStatuses = this.multiBotManager ? this.multiBotManager.getAllStatuses() : { instances: {} };

    return proxies.map(p => {
      const assignedAccounts = accounts.filter(a => a.proxyId === p.id);
      const onlineCount = assignedAccounts.filter(a => {
        const r = runningStatuses.instances[a.id];
        return Boolean(r && r.running);
      }).length;
      const countHM = assignedAccounts.filter(a => parseInt(a.serverId, 10) === 0).length;
      const countDK = assignedAccounts.filter(a => parseInt(a.serverId, 10) === 1).length;

      const dto = ProxyMapper.toResponseDto(p);
      return {
        ...dto,
        totalAssigned: assignedAccounts.length,
        onlineCount,
        countHM,
        countDK,
        maxOnline: p.maxSlots || 6
      };
    });
  }

  async getProxyById(id) {
    const proxy = await this.proxyRepo.findById(id);
    if (!proxy) {
      throw new NotFoundException(`Không tìm thấy Proxy với ID [${id}]!`);
    }
    const accounts = await this.accountRepo.findAll();
    const runningStatuses = this.multiBotManager ? this.multiBotManager.getAllStatuses() : { instances: {} };
    const assignedAccounts = accounts.filter(a => a.proxyId === proxy.id);
    const onlineCount = assignedAccounts.filter(a => {
      const r = runningStatuses.instances[a.id];
      return Boolean(r && r.running);
    }).length;

    const dto = ProxyMapper.toResponseDto(proxy);
    return {
      ...dto,
      totalAssigned: assignedAccounts.length,
      onlineCount,
      maxOnline: 6
    };
  }

  async saveProxy(data) {
    const existing = data.id ? await this.proxyRepo.findById(data.id) : null;
    const proxyEntity = ProxyMapper.toEntityFromSaveDto(data, existing);
    proxyEntity.validate();

    // Live health check before saving
    const testResult = await ProxyChecker.testProxy(proxyEntity.toJSON(), 3500);
    if (testResult.isExpired) {
      throw new BadRequestException(
        `Không thể lưu Proxy: Kiểm tra kết nối thất bại (${testResult.message || 'Proxy không phản hồi, từ chối hoặc hết hạn'})!`,
        'PROXY_CONNECTION_FAILED'
      );
    }
    proxyEntity.markActive(testResult.latencyMs);

    // Single table operation (proxies) -> NO transaction needed
    const saved = await this.proxyRepo.save(proxyEntity);
    this.broadcastChange();

    // Tự động khởi động lại tất cả bot đang chạy trên proxy này nếu IP hoặc Port bị thay đổi
    if (existing && (existing.host !== saved.host || existing.port !== saved.port)) {
      await ProxyChecker.restartBotsOnProxy({
        proxy: saved,
        multiBotManager: this.multiBotManager,
        accountRepo: this.accountRepo
      });
    }

    return {
      proxy: ProxyMapper.toResponseDto(saved),
      testResult
    };
  }

  /**
   * Delete Proxy: Modifies 2 tables (accounts, proxies)
   * Tự động di tản (Evacuate) các nick còn hạn sang Proxy ACTIVE khác.
   * Nếu không đủ chỗ dồn thì CHẶN ĐỨNG lệnh xóa để bảo vệ tài khoản của khách.
   */
  async deleteProxy(id) {
    const allAccounts = await this.accountRepo.findAll();
    const accountsOnProxy = allAccounts.filter(a => a.proxyId === id);
    const isExpiredFn = (a) => (typeof a.isRentalExpired === 'function'
      ? a.isRentalExpired()
      : Boolean(a.rentalExpiresAt && new Date(a.rentalExpiresAt).getTime() < Date.now()));
    const livingBots = accountsOnProxy.filter(a => !isExpiredFn(a));

    // 1. Pre-compute full evacuation plan in memory BEFORE any DB write or bot restart
    const plannedMoves = [];
    if (livingBots.length > 0) {
      const allProxies = await this.proxyRepo.findAll();
      const now = Date.now();
      const availableProxies = allProxies.filter(p => {
        if (p.id === id || p.status !== 'ACTIVE' || p.isExpired) return false;
        if (p.expiresAt && new Date(p.expiresAt).getTime() <= now + 2 * 3600 * 1000) return false;
        return true;
      });

      const stuckBots = [];
      const simulatedProxyByAccId = new Map(allAccounts.map(a => [a.id, a.proxyId]));

      for (const bot of livingBots) {
        const sId = parseInt(bot.serverId, 10) === 1 ? 1 : 0;
        const targetProxy = availableProxies.find(p => {
          const botsOnP = allAccounts.filter(a => simulatedProxyByAccId.get(a.id) === p.id && !isExpiredFn(a));
          if (botsOnP.length >= ServerLimitRule.MAX_PER_PROXY) return false;
          const sameServer = botsOnP.filter(a => (parseInt(a.serverId, 10) === 1 ? 1 : 0) === sId).length;
          return sameServer < ServerLimitRule.MAX_PER_SERVER;
        });

        if (targetProxy) {
          simulatedProxyByAccId.set(bot.id, targetProxy.id);
          plannedMoves.push({
            bot,
            fromProxyId: id,
            targetProxy,
            wasRunning: Boolean(this.multiBotManager && this.multiBotManager.isAccountRunning(bot.id))
          });
        } else {
          stuckBots.push(bot);
        }
      }

      // Nếu còn bất kỳ nick nào không thể di tản do thiếu chỗ trống trên các Proxy khác -> Hủy trước khi ghi DB
      if (stuckBots.length > 0) {
        throw new BadRequestException(
          `❌ Không thể xóa Proxy này! Hiện còn ${stuckBots.length} tài khoản thuê còn hạn hoạt động nhưng các Proxy ACTIVE khác không đủ slot trống để di tản (Tối đa 6 nick/proxy, 3 nick/server). Vui lòng thêm Proxy mới trước khi xóa!`
        );
      }
    }

    // 2. Dừng các nick đã hết hạn còn sót lại trên proxy này nếu đang chạy
    const runningAccounts = this.multiBotManager && typeof this.multiBotManager.getRunningAccounts === 'function'
      ? await this.multiBotManager.getRunningAccounts()
      : [];
    const runningOnProxy = runningAccounts.filter(a => a.proxyId === id && isExpiredFn(a));
    for (const acc of runningOnProxy) {
      try {
        await this.multiBotManager.stopAccount(acc.id);
      } catch (e) {}
    }

    // 3. MULTI-TABLE ATOMIC OPERATION (accounts, proxy_migration_logs, proxies) -> Transaction
    const executeDbDeletes = async (conn = null) => {
      for (const move of plannedMoves) {
        console.log(`🚀 [deleteProxy Evacuate] Di tản nick [${move.bot.username}] từ Proxy [${move.fromProxyId}] sang Proxy [${move.targetProxy.id}]...`);
        move.bot.proxyId = move.targetProxy.id;
        move.bot.isEmergencySlot = false;
        await this.accountRepo.save(move.bot, conn);

        if (this.proxyMigrationLogRepo && typeof this.proxyMigrationLogRepo.save === 'function') {
          await this.proxyMigrationLogRepo.save({
            accountId: move.bot.id,
            fromProxyId: move.fromProxyId,
            toProxyId: move.targetProxy.id,
            fromServerId: move.bot.serverId,
            toServerId: move.bot.serverId,
            isEmergency: false,
            reason: 'Di tản tự động khi xóa Proxy'
          }, conn);
        }
      }

      if (typeof this.accountRepo.unlinkProxy === 'function') {
        await this.accountRepo.unlinkProxy(id, conn);
      } else {
        const movedIds = new Set(plannedMoves.map(m => m.bot.id));
        const remainingOnProxy = allAccounts.filter(a => a.proxyId === id && !movedIds.has(a.id));
        for (const rem of remainingOnProxy) {
          rem.proxyId = null;
          await this.accountRepo.save(rem, conn);
        }
      }

      return await this.proxyRepo.delete(id, conn);
    };

    const result = this.transactionManager
      ? await this.transactionManager.withTransaction(executeDbDeletes)
      : await executeDbDeletes(null);

    // 4. Post-commit only: staggered restarts for evacuated running bots & SSE broadcast
    let deleteEvacuateStaggerMs = 0;
    for (const move of plannedMoves) {
      if (move.wasRunning && this.multiBotManager) {
        const thisDelay = deleteEvacuateStaggerMs;
        deleteEvacuateStaggerMs += 3500;
        const timer = setTimeout(async () => {
          try {
            if (typeof this.multiBotManager.restartAccount === 'function') {
              await this.multiBotManager.restartAccount(move.bot.id);
            } else {
              await this.multiBotManager.stopAccount(move.bot.id);
              await this.multiBotManager.startAccount(move.bot.id);
            }
          } catch (e) {}
        }, thisDelay);
        if (timer.unref) timer.unref();
      }
    }

    this.broadcastChange();
    return result;
  }

  async testProxy(id) {
    const proxy = await this.proxyRepo.findById(id);
    if (!proxy) {
      throw new NotFoundException(`Không tìm thấy Proxy với ID [${id}]!`);
    }

    const result = await ProxyChecker.testProxy(proxy.toJSON(), 2500, 3, 200);
    if (result.isExpired) {
      proxy.markFailed(true, result.message || 'Kiểm tra kết nối thất bại!');
    } else {
      proxy.markActive(result.latencyMs);
    }

    // Single table update (proxies) -> NO transaction needed
    await this.proxyRepo.save(proxy);
    this.broadcastChange();

    return result;
  }

  async testAllProxies() {
    const proxies = await this.proxyRepo.findAll();

    const results = await Promise.all(proxies.map(async (p) => {
      try {
        const res = await ProxyChecker.testProxy(p.toJSON(), 2500, 3, 200);
        if (res.isExpired) {
          p.markFailed(true, res.message || 'Không thể kết nối!');
        } else {
          p.markActive(res.latencyMs);
        }
        await this.proxyRepo.save(p);
        return { id: p.id, name: p.name, ...res };
      } catch (e) {
        p.markFailed(true, e.message || 'Lỗi kiểm tra!');
        await this.proxyRepo.save(p);
        return { id: p.id, name: p.name, isExpired: true, message: e.message };
      }
    }));

    this.broadcastChange();
    return results;
  }

  async rotateProxy(id, proxyVnApiClient) {
    const proxy = await this.proxyRepo.findById(id);
    if (!proxy) {
      throw new NotFoundException(`Không tìm thấy Proxy với ID [${id}]!`);
    }
    const res = await ProxyChecker.rotateProxyWithCooldown({
      proxy,
      proxyVnApiClient,
      proxyRepo: this.proxyRepo,
      multiBotManager: this.multiBotManager,
      accountRepo: this.accountRepo
    });
    this.broadcastChange();
    return res;
  }
}

module.exports = ProxyService;
