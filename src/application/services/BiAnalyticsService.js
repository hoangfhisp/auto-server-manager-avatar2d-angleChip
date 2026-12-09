const config = require('../../../config');
const { BadRequestException } = require('../../domain/errors');
const { DateTimeUtil } = require('../../shared/utils/dateTime');
const { collectSystemTelemetry } = require('../../shared/utils/systemTelemetry');

const ALLOWED_GRANULARITIES = new Set(['day', 'week', 'month', 'year']);

/**
 * BiAnalyticsService (Application Layer)
 * Orchestrates BI analytics validation, caching, and sanitized subsystem health checks.
 * Strictly zero database query strings in Application Layer.
 */
class BiAnalyticsService {
  constructor({
    analyticsRepo,
    analyticsCache = null,
    dbPool = null,
    settingRepo = null,
    payOsService = null,
    proxyVnApiClient = null,
    emailService = null,
    sseEventBus = null,
    multiBotManager = null
  }) {
    this.analyticsRepo = analyticsRepo;
    this.analyticsCache = analyticsCache;
    this.dbPool = dbPool;
    this.settingRepo = settingRepo;
    this.payOsService = payOsService;
    this.proxyVnApiClient = proxyVnApiClient;
    this.emailService = emailService;
    this.sseEventBus = sseEventBus;
    this.multiBotManager = multiBotManager;
  }

  _parseParams(query = {}, { validateGranularity = false } = {}) {
    const startInput = query.from;
    const endInput = query.to;
    let range;
    try {
      range = DateTimeUtil.parseUtc7Range({ from: startInput, to: endInput });
    } catch (err) {
      throw new BadRequestException(err.message || 'Tham số thời gian không hợp lệ!');
    }

    let granularity = 'day';
    if (validateGranularity && query.granularity !== undefined) {
      const rawGran = String(query.granularity).trim().toLowerCase();
      if (!ALLOWED_GRANULARITIES.has(rawGran)) {
        throw new BadRequestException('Tham số granularity chỉ chấp nhận: day, week, month, year!');
      }
      granularity = rawGran;
    }

    const forceRefresh = query.refresh === true || query.refresh === 'true' || query.refresh === '1';
    return {
      fromBound: range.fromParam || undefined,
      toBound: range.toParam || undefined,
      granularity,
      forceRefresh
    };
  }

  async _cached(cacheKey, forceRefresh, loaderFn) {
    if (!this.analyticsCache) {
      return loaderFn();
    }
    return this.analyticsCache.getOrSet(cacheKey, loaderFn, { forceRefresh });
  }

  _cachedRange(metric, query, repoMethod) {
    const { fromBound, toBound, forceRefresh } = this._parseParams(query);
    const key = `bi:${metric}:${fromBound || 'all'}:${toBound || 'all'}`;
    return this._cached(key, forceRefresh, () => repoMethod.call(this.analyticsRepo, { from: fromBound, to: toBound }));
  }

  async getOverview(query = {}) {
    const { fromBound, toBound, forceRefresh } = this._parseParams(query);
    return this._cached(`bi:overview:${fromBound || 'all'}:${toBound || 'all'}`, forceRefresh, async () => {
      const result = await this.analyticsRepo.getOverview({ from: fromBound, to: toBound });
      const liveStatuses = this._safeProbe(() => this.multiBotManager?.getAllStatuses?.(), null);
      const liveRunning = Number(liveStatuses?.runningCount || 0);
      if (result && liveRunning > 0) {
        const runningBots = Number(result.runningBots || 0) === 0 ? liveRunning : Number(result.runningBots);
        const activeRentals = Number(result.activeRentals || 0);
        const runningRentals = Number(result.runningRentals || 0) === 0 ? Math.min(activeRentals, liveRunning) : Number(result.runningRentals);
        return {
          ...result,
          runningBots,
          runningRentals,
          stoppedRentals: Math.max(0, activeRentals - runningRentals)
        };
      }
      return result;
    });
  }

  getRevenue(query = {}) {
    const { fromBound, toBound, granularity, forceRefresh } = this._parseParams(query, { validateGranularity: true });
    return this._cached(`bi:revenue:${fromBound || 'all'}:${toBound || 'all'}:${granularity}`, forceRefresh, () =>
      this.analyticsRepo.getRevenueSeries({ from: fromBound, to: toBound, granularity })
    );
  }

  getRentals(query = {}) { return this._cachedRange('rentals', query, this.analyticsRepo.getRentalsAnalytics); }
  getProxies(query = {}) { return this._cachedRange('proxies', query, this.analyticsRepo.getProxiesAnalytics); }
  getUsers(query = {}) { return this._cachedRange('users', query, this.analyticsRepo.getUsersAnalytics); }
  getVouchers(query = {}) { return this._cachedRange('vouchers', query, this.analyticsRepo.getVouchersAnalytics); }

  async getBots(query = {}) {
    const { forceRefresh } = this._parseParams(query);
    return this._cached('bi:bots:all', forceRefresh, async () => {
      const result = await this.analyticsRepo.getBotsAnalytics();
      const liveStatuses = this._safeProbe(() => this.multiBotManager?.getAllStatuses?.(), null);
      if (result && Number(result.runningCount || 0) === 0 && Number(liveStatuses?.runningCount || 0) > 0) {
        const runningCount = Number(liveStatuses.runningCount);
        const total = Number(result.totalAccounts || 0);
        const errCount = Number(result.errorCount || 0);
        return { ...result, runningCount, stoppedCount: Math.max(0, total - runningCount - errCount), totalRamMb: runningCount * 45 };
      }
      return result;
    });
  }

  _safeProbe(fn, fallback) {
    try { return fn(); } catch (_) { return fallback; }
  }

  async _probeMysql() {
    const started = Date.now();
    try {
      if (this.dbPool && typeof this.dbPool.testConnection === 'function') {
        const res = await this.dbPool.testConnection();
        const ok = Boolean(res && (res.ok === true || res.success === true));
        return {
          status: ok ? 'UP' : 'DOWN',
          ok,
          configured: true,
          latencyMs: res?.latencyMs ?? Math.max(1, Date.now() - started),
          message: ok ? 'MySQL connection OK' : 'MySQL connection failed'
        };
      }
      return { status: this.dbPool ? 'UNKNOWN' : 'DOWN', ok: false, configured: Boolean(this.dbPool), latencyMs: null };
    } catch (_) {
      return { status: 'DOWN', ok: false, configured: Boolean(this.dbPool), latencyMs: Date.now() - started, message: 'MySQL connection failed' };
    }
  }

  async getIntegrationsHealth() {
    const [mysql, settings] = await Promise.all([
      this._probeMysql(),
      this.settingRepo && typeof this.settingRepo.getAll === 'function'
        ? this.settingRepo.getAll().catch(() => ({}))
        : Promise.resolve({})
    ]);

    const payos = this._safeProbe(() => {
      const raw = typeof this.payOsService?.getConfig === 'function' ? this.payOsService.getConfig() : (config.payos || {});
      const cfg = raw && typeof raw === 'object' ? raw : {};
      const configured = Boolean((cfg.clientId && cfg.apiKey && cfg.checksumKey) || (settings.payos_client_id && settings.payos_api_key && settings.payos_checksum_key));
      const enabled = Boolean(cfg.enabled);
      return { status: enabled ? 'UP' : (configured ? 'CONFIGURED' : 'DISABLED'), ok: enabled, enabled, configured, bankName: cfg.bankName || config.payment?.bankName || '' };
    }, { status: 'DOWN', ok: false, enabled: false, configured: false, bankName: '' });

    const proxyVn = this._safeProbe(() => {
      const enabled = settings.proxy_vn_enabled !== undefined
        ? (settings.proxy_vn_enabled === true || settings.proxy_vn_enabled === 'true')
        : Boolean(this.proxyVnApiClient?.enabled);
      const configured = Boolean(this.proxyVnApiClient?.apiKey || settings.proxy_vn_api_key);
      return {
        status: enabled && configured ? 'UP' : (enabled ? 'UNCONFIGURED' : 'DISABLED'),
        ok: Boolean(enabled && configured),
        enabled,
        configured,
        baseUrl: this.proxyVnApiClient?.baseUrl || config.proxyVn?.baseUrl || 'https://proxy.vn/apiv2',
        defaultCategory: this.proxyVnApiClient?.defaultCategory || 'DatacenterA',
        defaultType: this.proxyVnApiClient?.defaultType || 'SOCKS5'
      };
    }, { status: 'DOWN', ok: false, enabled: false, configured: false });

    const smtp = this._safeProbe(() => {
      const ready = typeof this.emailService?.isTransporterReady === 'function'
        ? Boolean(this.emailService.isTransporterReady())
        : Boolean(this.emailService?.isConfigured || (config.email?.user && config.email?.pass));
      return { status: ready ? 'UP' : 'UNCONFIGURED', ok: ready, configured: ready, host: config.email?.host || (ready ? 'smtp.gmail.com' : ''), port: Number(config.email?.port || 587) };
    }, { status: 'DOWN', ok: false, configured: false, host: '', port: Number(config.email?.port || 587) });

    const sse = this._safeProbe(() => {
      const activeClients = typeof this.sseEventBus?.getClientCount === 'function'
        ? this.sseEventBus.getClientCount()
        : (this.sseEventBus?.clients?.size ?? 0);
      const up = Boolean(this.sseEventBus);
      return { status: up ? 'UP' : 'DOWN', ok: up, activeClients: Number(activeClients || 0), heartbeatActive: Boolean(this.sseEventBus?.heartbeatInterval) };
    }, { status: 'DOWN', ok: false, activeClients: 0, heartbeatActive: false });

    const botEngine = this._safeProbe(() => {
      const raw = this.multiBotManager?.getAllStatuses?.();
      const s = raw && typeof raw === 'object' ? raw : {};
      const up = Boolean(this.multiBotManager);
      return { status: up ? 'UP' : 'DOWN', ok: up, runningBots: Number(s.runningCount || 0), activeInstances: Array.isArray(s.runningAccountIds) ? s.runningAccountIds.length : 0 };
    }, { status: 'DOWN', ok: false, runningBots: 0, activeInstances: 0 });

    const rawStatuses = this._safeProbe(() => this.multiBotManager?.getAllStatuses?.(), {});
    const instancesMap = rawStatuses?.instances && typeof rawStatuses.instances === 'object'
      ? rawStatuses.instances
      : (rawStatuses && typeof rawStatuses === 'object' ? rawStatuses : {});
    const botPids = Object.values(instancesMap)
      .filter((rec) => rec && rec.running && Number.isInteger(Number(rec.pid)) && Number(rec.pid) > 0)
      .map((rec) => Number(rec.pid));

    const system = await collectSystemTelemetry({ botPids }).catch(() => null);

    return { mysql, payos, proxyVn, smtp, sse, botEngine, system, checkedAt: DateTimeUtil.formatIso(new Date()) };
  }
}

module.exports = BiAnalyticsService;
