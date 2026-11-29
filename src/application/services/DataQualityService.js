/**
 * DataQualityService (Application Layer)
 * Orchestrates 4 DB integrity checks via IDataQualityRepository and batch RMS audit via RmsAuditService.
 * Strictly zero raw SQL in Application Layer (Clean Architecture).
 */
class DataQualityService {
  constructor({ dataQualityRepo, rmsAuditService = null, auditLogService = null, accountRepo = null }) {
    this.dataQualityRepo = dataQualityRepo;
    this.rmsAuditService = rmsAuditService;
    this.auditLogService = auditLogService;
    this.accountRepo = accountRepo;
    this.lastReport = null;
  }

  async getLatestReport() {
    if (this.lastReport) {
      return this.lastReport;
    }
    return this.runChecks({ writeAuditLog: false });
  }

  async runChecks({ staleMinutes = 1440, actor = null, writeAuditLog = true } = {}) {
    const [
      ledgerIssues,
      stalePendingIssues,
      orphanRentalIssues,
      proxyOverloadIssues,
      rmsAudit
    ] = await Promise.all([
      this.dataQualityRepo ? this.dataQualityRepo.checkLedgerMath() : [],
      this.dataQualityRepo ? this.dataQualityRepo.checkStalePendingTransactions(staleMinutes) : [],
      this.dataQualityRepo ? this.dataQualityRepo.checkOrphanRentals() : [],
      this.dataQualityRepo ? this.dataQualityRepo.checkProxyOverload() : [],
      this.rmsAuditService && typeof this.rmsAuditService.auditAllAccounts === 'function'
        ? this.rmsAuditService.auditAllAccounts()
        : Promise.resolve({
            checkedAt: new Date().toISOString(),
            totalAccounts: 0,
            auditedWithRmsCount: 0,
            skippedNoRmsCount: 0,
            consistentCount: 0,
            inconsistentCount: 0,
            totalMismatches: 0,
            inconsistentAccounts: [],
            recentErrors: []
          })
    ]);

    const safeLedger = Array.isArray(ledgerIssues) ? ledgerIssues : [];
    const safeStale = Array.isArray(stalePendingIssues) ? stalePendingIssues : [];
    const safeOrphan = Array.isArray(orphanRentalIssues) ? orphanRentalIssues : [];
    const safeOverload = Array.isArray(proxyOverloadIssues) ? proxyOverloadIssues : [];

    const checks = [
      {
        key: 'ledger_balance_mismatch',
        name: 'Đối soát số dư ví & sổ cái giao dịch',
        status: safeLedger.length === 0 ? 'PASS' : 'FAIL',
        count: safeLedger.length,
        items: safeLedger
      },
      {
        key: 'stale_payos_pending',
        name: 'Đơn nạp PayOS PENDING quá hạn',
        status: safeStale.length === 0 ? 'PASS' : 'FAIL',
        count: safeStale.length,
        items: safeStale
      },
      {
        key: 'orphan_rentals',
        name: 'Tài khoản thuê mồ côi / gắn Proxy hết hạn',
        status: safeOrphan.length === 0 ? 'PASS' : 'FAIL',
        count: safeOrphan.length,
        items: safeOrphan
      },
      {
        key: 'proxy_overload',
        name: 'Proxy quá tải giới hạn slot (6/6, 3 HM + 3 DK)',
        status: safeOverload.length === 0 ? 'PASS' : 'FAIL',
        count: safeOverload.length,
        items: safeOverload
      }
    ];

    const sqlIssues = safeLedger.length + safeStale.length + safeOrphan.length + safeOverload.length;
    const rmsIssues = Number(rmsAudit?.inconsistentCount || 0);
    const totalIssues = sqlIssues + rmsIssues;
    const checkedAt = new Date().toISOString();

    const report = {
      checks,
      rmsAudit,
      summary: {
        totalIssues,
        sqlIssues,
        rmsIssues,
        healthy: totalIssues === 0,
        checkedAt
      }
    };

    this.lastReport = report;

    if (writeAuditLog && this.auditLogService && typeof this.auditLogService.log === 'function') {
      await this.auditLogService.log({
        actorId: actor?.actorId || null,
        actorEmail: actor?.actorEmail || null,
        actorRole: actor?.actorRole || null,
        action: 'DATA_QUALITY_RUN',
        targetType: 'SYSTEM',
        targetId: 'data-quality',
        metadata: {
          summary: report.summary,
          checkCounts: checks.map((c) => ({ key: c.key, status: c.status, count: c.count }))
        },
        ipAddress: actor?.ipAddress || null
      });
    }

    return report;
  }
}

module.exports = DataQualityService;
