const DATASET_COLUMNS = {
  transactions: [
    'userEmail', 'accountUsername', 'typeLabel', 'statusLabel',
    'amount', 'cashAmount', 'bonusAmount', 'balanceBefore', 'balanceAfter',
    'voucherCode', 'description', 'orderCode', 'createdAt',
    'id', 'userId', 'accountId', 'actorId', 'type', 'status'
  ],
  users: [
    'email', 'phone', 'role', 'statusLabel', 'balance', 'lastLoginAt', 'createdAt', 'id', 'status'
  ],
  rentals: [
    'userEmail', 'username', 'serverName', 'rentalPlan', 'rentalStatusLabel',
    'effectivePriceMonth', 'rentalExpiresAt', 'proxyId', 'fileId', 'createdAt',
    'id', 'userId', 'serverId', 'deletedAt'
  ],
  'audit-logs': [
    'actorEmail', 'actorRole', 'actionLabel', 'targetType', 'targetId', 'ipAddress', 'createdAt', 'id', 'actorId', 'action'
  ],
  'proxy-migration-logs': [
    'accountUsername', 'fromProxyLabel', 'toProxyLabel', 'fromServerName', 'toServerName', 'isEmergency', 'reason', 'createdAt',
    'id', 'accountId', 'fromProxyId', 'toProxyId', 'fromServerId', 'toServerId'
  ],
  revenue: [
    'bucket', 'topupCash', 'topupBonus', 'rental', 'renewal', 'refund', 'adminCredit', 'adminDebit', 'netRevenue'
  ]
};

const TYPE_LABELS = {
  TOPUP: 'Nạp tiền',
  RENTAL: 'Thuê bot',
  RENEWAL: 'Gia hạn bot',
  REFUND: 'Hoàn tiền',
  ADMIN_CREDIT: 'Admin cộng tiền',
  ADMIN_DEBIT: 'Admin trừ tiền'
};

const STATUS_LABELS = {
  SUCCESS: 'Thành công',
  PENDING: 'Chờ thanh toán',
  CANCELLED: 'Đã hủy',
  FAILED: 'Thất bại',
  ACTIVE: 'Hoạt động',
  INACTIVE: 'Tạm ngưng',
  BANNED: 'Bị khóa'
};

class ExportDatasetEnricher {
  static getColumns(dataset) {
    return DATASET_COLUMNS[dataset] || [];
  }

  static hasDataset(dataset) {
    return Object.prototype.hasOwnProperty.call(DATASET_COLUMNS, dataset);
  }

  static listDatasets() {
    return Object.keys(DATASET_COLUMNS);
  }

  static async enrichRows(dataset, rawRows, { userRepo = null, accountRepo = null } = {}) {
    const rows = Array.isArray(rawRows) ? rawRows : [];
    if (rows.length === 0 || dataset === 'revenue') return rows;

    const userEmailMap = new Map();
    const accountNameMap = new Map();
    if (dataset === 'transactions' || dataset === 'rentals' || dataset === 'proxy-migration-logs') {
      if (typeof userRepo?.findAll === 'function') {
        try {
          for (const u of await userRepo.findAll()) userEmailMap.set(u.id, u.email);
        } catch (_) {}
      }
      if (typeof accountRepo?.findAll === 'function') {
        try {
          for (const a of await accountRepo.findAll(true)) accountNameMap.set(a.id, a.username);
        } catch (_) {}
      }
    }

    const now = Date.now();
    return rows.map((row) => {
      const r = { ...row };
      if (dataset === 'transactions') {
        r.userEmail = r.userEmail || (r.userId ? userEmailMap.get(r.userId) || '' : '');
        r.accountUsername = r.accountUsername || (r.accountId ? accountNameMap.get(r.accountId) || '' : '');
        r.typeLabel = TYPE_LABELS[String(r.type || '').toUpperCase()] || r.type || '';
        r.statusLabel = STATUS_LABELS[String(r.status || '').toUpperCase()] || r.status || '';
      } else if (dataset === 'users') {
        r.statusLabel = STATUS_LABELS[String(r.status || '').toUpperCase()] || r.status || '';
      } else if (dataset === 'rentals') {
        r.userEmail = r.userEmail || (r.userId ? userEmailMap.get(r.userId) || '' : '');
        const expMs = r.rentalExpiresAt ? new Date(r.rentalExpiresAt).getTime() : 0;
        r.rentalStatusLabel = r.deletedAt ? 'Đã hủy' : (expMs > now ? 'Đang thuê' : 'Hết hạn');
      } else if (dataset === 'proxy-migration-logs') {
        r.accountUsername = r.accountUsername || (r.accountId ? accountNameMap.get(r.accountId) || '' : '');
        r.fromProxyLabel = r.fromProxyLabel || r.fromProxyId || 'Direct IP';
        r.toProxyLabel = r.toProxyLabel || r.toProxyId || 'Direct IP';
        r.fromServerName = r.fromServerName || (Number(r.fromServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ');
        r.toServerName = r.toServerName || (Number(r.toServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ');
      } else if (dataset === 'audit-logs') {
        r.actionLabel = r.action || '';
      }
      return r;
    });
  }
}

module.exports = ExportDatasetEnricher;
