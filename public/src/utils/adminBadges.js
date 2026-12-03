/**
 * Centralized Vietnamese labels & semantic badge classes for Admin Dashboard & Transaction UI.
 */
(function (window) {
  const TX_TYPE_MAP = {
    TOPUP: { label: 'Nạp tiền', badgeClass: 'is-success', isCredit: true },
    RENTAL: { label: 'Thuê bot', badgeClass: 'is-info', isCredit: false },
    RENEWAL: { label: 'Gia hạn bot', badgeClass: 'is-info', isCredit: false },
    REFUND: { label: 'Hoàn tiền', badgeClass: 'is-warning', isCredit: true },
    ADMIN_CREDIT: { label: 'Admin cộng tiền', badgeClass: 'is-success', isCredit: true },
    ADMIN_DEBIT: { label: 'Admin trừ tiền', badgeClass: 'is-danger', isCredit: false }
  };

  const STATUS_MAP = {
    SUCCESS: { label: 'Thành công', badgeClass: 'is-active' },
    PENDING: { label: 'Chờ thanh toán', badgeClass: 'is-warning' },
    CANCELLED: { label: 'Đã hủy', badgeClass: 'is-inactive' },
    FAILED: { label: 'Thất bại', badgeClass: 'is-banned' },
    ACTIVE: { label: 'Hoạt động', badgeClass: 'is-active' },
    INACTIVE: { label: 'Tạm ngưng', badgeClass: 'is-inactive' },
    BANNED: { label: 'Bị khóa', badgeClass: 'is-banned' },
    EXPIRED: { label: 'Hết hạn', badgeClass: 'is-banned' },
    DRAINING: { label: 'Đang dọn', badgeClass: 'is-warning' }
  };

  const AUDIT_ACTION_MAP = {
    ADMIN_BALANCE_ADJUSTED: 'Điều chỉnh ví người dùng',
    USER_STATUS_UPDATED: 'Cập nhật trạng thái người dùng',
    USER_ROLE_UPDATED: 'Đổi vai trò người dùng',
    USER_SESSIONS_REVOKED: 'Thu hồi phiên đăng nhập',
    RENTAL_EXTENDED: 'Gia hạn slot thuê bot',
    RENTAL_FORCE_CANCELLED: 'Hủy slot thuê bot',
    PAYOS_RECONCILED: 'Đối soát giao dịch PayOS',
    PAYOS_RECONCILED_CANCELLED: 'Hủy đơn PayOS quá hạn',
    PAYOS_STALE_PENDING_CLEANUP: 'Dọn đơn PayOS quá hạn',
    PROXY_SYSTEM_CONFIG_UPDATED: 'Cập nhật cấu hình Proxy.vn',
    RENTAL_ALLOCATION_CONFIG_UPDATED: 'Cập nhật cấu hình thuê bot',
    RENTAL_ALLOCATIONS_UPDATED: 'Cập nhật cấu hình thuê bot',
    SYSTEM_CONFIG_UPDATED: 'Cập nhật cài đặt hệ thống',
    TOPUP_SETTINGS_UPDATED: 'Cập nhật cấu hình nạp tiền',
    VOUCHER_CREATED: 'Tạo mã giảm giá',
    VOUCHER_UPDATED: 'Cập nhật mã giảm giá',
    VOUCHER_ARCHIVED: 'Lưu trữ mã giảm giá',
    VOUCHER_DELETED: 'Xóa / Lưu trữ mã giảm giá',
    DATA_QUALITY_RUN: 'Chạy kiểm tra chất lượng dữ liệu'
  };

  const TARGET_TYPE_MAP = {
    USER: 'Người dùng',
    TRANSACTION: 'Giao dịch',
    RENTAL: 'Slot thuê',
    VOUCHER: 'Mã giảm giá',
    CONFIG: 'Cấu hình',
    SYSTEM_SETTING: 'Cài đặt hệ thống',
    PROXY: 'Proxy',
    SYSTEM: 'Hệ thống',
    DATA_QUALITY: 'Chất lượng dữ liệu'
  };

  window.adminBadges = {
    getTxTypeInfo(type) {
      const key = String(type || '').toUpperCase();
      return TX_TYPE_MAP[key] || { label: type || 'Khác', badgeClass: 'is-inactive', isCredit: false };
    },
    getStatusInfo(status) {
      const key = String(status || '').toUpperCase();
      return STATUS_MAP[key] || { label: status || 'Không rõ', badgeClass: 'is-inactive' };
    },
    getAuditActionLabel(action) {
      const key = String(action || '').toUpperCase();
      return AUDIT_ACTION_MAP[key] || action || 'Thao tác hệ thống';
    },
    getTargetTypeLabel(targetType) {
      const key = String(targetType || '').toUpperCase();
      return TARGET_TYPE_MAP[key] || targetType || 'Khác';
    },
    getMoneySignAndClass(tx) {
      const amt = Number(tx?.amount || 0);
      const info = TX_TYPE_MAP[String(tx?.type || '').toUpperCase()];
      const positive = amt > 0 || (amt === 0 && Boolean(info?.isCredit));
      return {
        isPositive: positive,
        prefix: positive ? '+' : '-',
        absAmount: Math.abs(amt),
        colorClass: positive ? 'is-credit-amt' : 'is-debit-amt'
      };
    }
  };
})(window);
