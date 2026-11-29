const { BadRequestException } = require('../../../domain/errors');
const { DateTimeUtil } = require('../../../shared/utils/dateTime');

const DATASET_COLUMNS = {
  transactions: [
    'id', 'userId', 'accountId', 'actorId', 'orderCode', 'type',
    'amount', 'cashAmount', 'bonusAmount', 'balanceBefore', 'balanceAfter',
    'voucherCode', 'status', 'description', 'createdAt'
  ],
  users: [
    'id', 'email', 'phone', 'role', 'status', 'balance', 'lastLoginAt', 'createdAt'
  ],
  rentals: [
    'id', 'userId', 'username', 'serverId', 'serverName', 'fileId',
    'proxyId', 'rentalPlan', 'effectivePriceMonth', 'rentalExpiresAt', 'deletedAt', 'createdAt'
  ],
  'audit-logs': [
    'id', 'actorId', 'actorEmail', 'actorRole', 'action', 'targetType', 'targetId', 'ipAddress', 'createdAt'
  ],
  'proxy-migration-logs': [
    'id', 'accountId', 'fromProxyId', 'toProxyId', 'fromServerId', 'toServerId', 'isEmergency', 'reason', 'createdAt'
  ],
  revenue: [
    'bucket', 'topupCash', 'topupBonus', 'rental', 'renewal', 'refund', 'adminCredit', 'adminDebit', 'netRevenue'
  ]
};

const VALID_DATASETS = new Set(Object.keys(DATASET_COLUMNS));

/**
 * ExportReportUseCase (Application Layer)
 * Validates export dataset/format/date bounds and streams CSV via CsvFormatter.
 * Strictly zero SQL in Application Layer.
 */
class ExportReportUseCase {
  constructor({
    analyticsRepo = null,
    biAnalyticsService = null,
    transactionRepo = null,
    userRepo = null,
    accountRepo = null,
    auditLogRepo = null,
    proxyMigrationLogRepo = null,
    csvFormatter
  }) {
    this.analyticsRepo = analyticsRepo;
    this.biAnalyticsService = biAnalyticsService;
    this.transactionRepo = transactionRepo;
    this.userRepo = userRepo;
    this.accountRepo = accountRepo;
    this.auditLogRepo = auditLogRepo;
    this.proxyMigrationLogRepo = proxyMigrationLogRepo;
    this.csvFormatter = csvFormatter;
  }

  async prepareExport({ dataset, format = 'csv', from, to, type, search, granularity = 'day' } = {}) {
    const cleanDataset = String(dataset || '').trim().toLowerCase();
    if (!VALID_DATASETS.has(cleanDataset)) {
      throw new BadRequestException(`Dataset không hợp lệ: "${dataset}". Chấp nhận: ${Array.from(VALID_DATASETS).join(', ')}`);
    }

    const cleanFormat = String(format || 'csv').trim().toLowerCase();
    if (cleanFormat !== 'csv') {
      throw new BadRequestException(`Định dạng xuất không được hỗ trợ: "${format}". Chỉ hỗ trợ format=csv`);
    }

    let range;
    try {
      range = DateTimeUtil.parseUtc7Range({ from, to });
    } catch (err) {
      throw new BadRequestException(err.message || 'Tham số thời gian không hợp lệ!');
    }

    const cleanGranularity = granularity === undefined ? 'day' : String(granularity).trim().toLowerCase();
    if (cleanDataset === 'revenue' && !['day', 'week', 'month'].includes(cleanGranularity)) {
      throw new BadRequestException('Tham số granularity chỉ chấp nhận: day, week, month!');
    }

    const filters = {
      from: range.fromParam || undefined,
      to: range.toParam || undefined,
      type: type ? String(type).trim() : undefined,
      search: search ? String(search).trim() : undefined,
      granularity: ['day', 'week', 'month'].includes(cleanGranularity) ? cleanGranularity : 'day'
    };

    const rows = await this._loadRows(cleanDataset, filters);
    const columns = DATASET_COLUMNS[cleanDataset];
    const dateStamp = DateTimeUtil.toUtc7DayKey(new Date());
    const filename = `${cleanDataset}-${dateStamp}.csv`;

    return {
      dataset: cleanDataset,
      format: cleanFormat,
      filename,
      columns,
      stream: this.csvFormatter.createStream(columns, rows)
    };
  }

  async _loadRows(dataset, filters) {
    if (typeof this.analyticsRepo?.getExportRows === 'function') {
      const repoRows = await this.analyticsRepo.getExportRows(dataset, filters);
      if (Array.isArray(repoRows)) {
        return repoRows;
      }
    }

    if (dataset === 'revenue') {
      const rev = this.biAnalyticsService
        ? await this.biAnalyticsService.getRevenue(filters)
        : await this.analyticsRepo.getRevenueSeries(filters);
      return Array.isArray(rev?.series) ? rev.series : [];
    }

    if (dataset === 'transactions') {
      if (typeof this.transactionRepo?.search === 'function') {
        const res = await this.transactionRepo.search({ page: 1, limit: 50000, ...filters });
        return Array.isArray(res?.items) ? res.items : [];
      }
      const list = typeof this.transactionRepo?.findAll === 'function'
        ? await this.transactionRepo.findAll(50000, 0)
        : (this.transactionRepo?.txs instanceof Map ? Array.from(this.transactionRepo.txs.values()) : []);
      return this._filterInMemory(list, filters, (t) => [t.description, t.id, t.orderCode], true);
    }

    if (dataset === 'users') {
      const list = typeof this.userRepo?.findAll === 'function' ? await this.userRepo.findAll() : [];
      return this._filterInMemory(list, filters, (u) => [u.email, u.phone, u.id]);
    }

    if (dataset === 'rentals') {
      const list = typeof this.accountRepo?.findAll === 'function' ? await this.accountRepo.findAll(true) : [];
      return this._filterInMemory(list, filters, (a) => [a.username, a.id, a.rentalPlan]);
    }

    if (dataset === 'audit-logs') {
      if (typeof this.auditLogRepo?.query === 'function') {
        const res = await this.auditLogRepo.query({ page: 1, limit: 50000, ...filters });
        return Array.isArray(res?.items) ? res.items : [];
      }
      return [];
    }

    if (dataset === 'proxy-migration-logs') {
      if (typeof this.proxyMigrationLogRepo?.query === 'function') {
        const res = await this.proxyMigrationLogRepo.query({ page: 1, limit: 50000, ...filters });
        return Array.isArray(res?.items) ? res.items : [];
      }
      return [];
    }

    return [];
  }

  _filterInMemory(items, filters, searchFieldsFn, applyTypeFilter = false) {
    let out = Array.isArray(items) ? [...items] : [];
    const { fromDate, toDate } = (Boolean(filters.from) || Boolean(filters.to))
      ? DateTimeUtil.parseUtc7Range({ from: filters.from, to: filters.to })
      : { fromDate: null, toDate: null };
    if (fromDate) {
      const fromMs = fromDate.getTime();
      out = out.filter((item) => new Date(item.createdAt || new Date()).getTime() >= fromMs);
    }
    if (toDate) {
      const toMs = toDate.getTime();
      out = out.filter((item) => new Date(item.createdAt || new Date()).getTime() <= toMs);
    }
    if (applyTypeFilter && filters.type && String(filters.type).trim().toUpperCase() !== 'ALL') {
      const targetType = String(filters.type).trim().toUpperCase();
      out = out.filter((item) => String(item.type || '').toUpperCase() === targetType);
    }
    if (filters.search) {
      const kw = filters.search.toLowerCase();
      out = out.filter((item) => searchFieldsFn(item).some((v) => v && String(v).toLowerCase().includes(kw)));
    }
    return out;
  }
}

module.exports = ExportReportUseCase;
