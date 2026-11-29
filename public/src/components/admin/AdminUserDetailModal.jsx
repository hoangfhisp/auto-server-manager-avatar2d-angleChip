(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatMoney, formatNumber, formatDateTime } = window.formatters;

  function AdminUserDetailModal({ userId, initialUser = null, onClose, onUpdated, onOpenAdjustBalance }) {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const [nextStatus, setNextStatus] = useState(initialUser?.status || 'ACTIVE');
    const [stopRunningBots, setStopRunningBots] = useState(true);
    const [nextRole, setNextRole] = useState(initialUser?.role || 'USER');
    const [actionReason, setActionReason] = useState('');

    const loadDetail = useCallback(async () => {
      if (!userId || !window.adminUserService) return;
      setLoading(true);
      setError('');
      const res = await window.adminUserService.getUserDetail(userId);
      if (res && res.success) {
        const data = res.data || res;
        setDetail(data);
        if (data.user) {
          setNextStatus(data.user.status || 'ACTIVE');
          setNextRole(data.user.role || 'USER');
        }
      } else {
        setError(res?.message || 'Không thể tải hồ sơ 360° người dùng.');
      }
      setLoading(false);
    }, [userId]);

    useEffect(() => {
      loadDetail();
    }, [loadDetail]);

    const user = detail?.user || initialUser || {};
    const accounts = detail?.accounts || [];
    const transactions = detail?.transactions || [];
    const stats = detail?.stats || {};

    const handleUpdateStatus = async () => {
      if (!window.adminUserService || !userId) return;
      setSubmitting(true);
      setError('');
      setNotice('');
      const res = await window.adminUserService.updateStatus(userId, {
        status: nextStatus,
        stopRunningBots: nextStatus !== 'ACTIVE' ? stopRunningBots : false,
        reason: actionReason.trim() || `Cập nhật trạng thái thành ${nextStatus}`
      });
      setSubmitting(false);
      if (res && res.success) {
        setNotice(`Đã cập nhật trạng thái người dùng thành ${nextStatus}.`);
        loadDetail();
        if (onUpdated) onUpdated();
      } else {
        setError(res?.message || 'Không thể cập nhật trạng thái.');
      }
    };

    const handleUpdateRole = async () => {
      if (!window.adminUserService || !userId) return;
      setSubmitting(true);
      setError('');
      setNotice('');
      const res = await window.adminUserService.updateRole(userId, {
        role: nextRole,
        reason: actionReason.trim() || `Cập nhật vai trò thành ${nextRole}`
      });
      setSubmitting(false);
      if (res && res.success) {
        setNotice(`Đã cập nhật vai trò người dùng thành ${nextRole}.`);
        loadDetail();
        if (onUpdated) onUpdated();
      } else {
        setError(res?.message || 'Không thể cập nhật vai trò.');
      }
    };

    const handleRevokeSessions = async () => {
      if (!window.adminUserService || !userId) return;
      setSubmitting(true);
      setError('');
      setNotice('');
      const res = await window.adminUserService.revokeSessions(userId, {
        reason: actionReason.trim() || 'Thu hồi toàn bộ phiên đăng nhập'
      });
      setSubmitting(false);
      if (res && res.success) {
        setNotice(res.message || 'Đã thu hồi toàn bộ phiên đăng nhập của người dùng.');
        if (onUpdated) onUpdated();
      } else {
        setError(res?.message || 'Không thể thu hồi phiên đăng nhập.');
      }
    };

    return (
      <window.ModalBase
        title={`Hồ Sơ Người Dùng 360°`}
        subtitle={user.email ? `${user.email} (ID: ${user.id || userId})` : `User ID: ${userId}`}
        icon="user"
        iconColor="var(--apple-blue)"
        size="xl"
        zIndex={10020}
        onClose={onClose}
        footer={
          <div className="admin-modal-footer">
            {onOpenAdjustBalance && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenAdjustBalance(user)}
              >
                <window.Icon name="wallet" size={14} />
                <span>Điều Chỉnh Số Dư</span>
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Đóng
            </button>
          </div>
        }
      >
        <div className="admin-modal-stack">
          {error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{error}</span>
              </span>
            </div>
          )}

          {notice && (
            <div className="admin-inline-alert is-success">
              <span className="admin-inline-alert-body">
                <window.Icon name="check-circle-2" size={15} />
                <span>{notice}</span>
              </span>
            </div>
          )}

          {/* Top Stats */}
          <div className="admin-detail-grid">
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Số Dư Ví</span>
              <span className="admin-detail-stat-val">{formatMoney(user.balance || 0, true)}</span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Vai Trò / Trạng Thái</span>
              <span className="admin-detail-stat-val">{user.role || 'USER'} / {user.status || 'ACTIVE'}</span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Tổng Bot / Đang Thuê</span>
              <span className="admin-detail-stat-val">
                {formatNumber(stats.totalAccounts ?? accounts.length)} ({formatNumber(stats.activeRentals ?? 0)} active)
              </span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Đăng Nhập Cuối</span>
              <span className="admin-detail-stat-val">
                {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Chưa ghi nhận'}
              </span>
            </div>
          </div>

          {/* Admin Actions Section */}
          <div className="admin-detail-section">
            <span className="admin-detail-section-title">Quản Trị Tài Khoản & Bảo Mật</span>

            <div className="form-group">
              <label>Lý Do Thực Hiện Tác Vụ (Ghi Audit Log):</label>
              <input
                type="text"
                className="form-control"
                placeholder="Nhập lý do thay đổi trạng thái, vai trò hoặc thu hồi phiên..."
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
              />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Trạng Thái Tài Khoản:</label>
                <div className="rental-input-unit-row">
                  <select
                    className="form-control"
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value)}
                  >
                    <option value="ACTIVE">ACTIVE (Hoạt động)</option>
                    <option value="INACTIVE">INACTIVE (Tạm khóa)</option>
                    <option value="BANNED">BANNED (Cấm vĩnh viễn)</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleUpdateStatus}
                    disabled={submitting}
                  >
                    <window.Icon name={nextStatus === 'ACTIVE' ? 'user-check' : 'user-x'} size={13} />
                    <span>Lưu</span>
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label>Phân Quyền (Role):</label>
                <div className="rental-input-unit-row">
                  <select
                    className="form-control"
                    value={nextRole}
                    onChange={(e) => setNextRole(e.target.value)}
                  >
                    <option value="USER">USER</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleUpdateRole}
                    disabled={submitting}
                  >
                    <window.Icon name="shield" size={13} />
                    <span>Đổi Role</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="admin-section-header">
              <div className="checkbox-group">
                <input
                  type="checkbox"
                  id="stopRunningBotsOnBan"
                  checked={stopRunningBots}
                  onChange={(e) => setStopRunningBots(e.target.checked)}
                />
                <label htmlFor="stopRunningBotsOnBan">Dừng toàn bộ bot đang chạy nếu khóa/cấm tài khoản</label>
              </div>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleRevokeSessions}
                disabled={submitting}
              >
                <window.Icon name="key-round" size={13} />
                <span>Thu Hồi Phiên (Revoke JWT)</span>
              </button>
            </div>
          </div>

          {/* Bot Accounts Summary */}
          <div className="admin-detail-section">
            <span className="admin-detail-section-title">Danh Sách Bot ({formatNumber(accounts.length)})</span>
            {loading ? (
              <span className="admin-cell-sub">Đang tải dữ liệu...</span>
            ) : accounts.length === 0 ? (
              <span className="admin-cell-sub">Người dùng chưa có tài khoản bot nào.</span>
            ) : (
              <>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Tài Khoản</th>
                        <th>Gói</th>
                        <th>Trạng Thái</th>
                        <th>Hết Hạn</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.slice(0, 10).map((acc) => (
                        <tr key={acc.id}>
                          <td>{acc.username || acc.id}</td>
                          <td>{acc.rentalPlan || acc.planKey || '—'}</td>
                          <td>{acc.isRunning ? 'Đang chạy' : (acc.rentalStatus || 'Đã dừng')}</td>
                          <td>{acc.rentalExpiresAt ? formatDateTime(acc.rentalExpiresAt) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards < 768px */}
                <div className="admin-mobile-list">
                  {accounts.slice(0, 10).map((acc) => (
                    <div key={`m-acc-${acc.id}`} className="admin-mobile-card">
                      <div className="admin-mobile-card-header">
                        <div className="admin-cell-primary">{acc.username || acc.id}</div>
                        <span className={`admin-badge ${acc.isRunning ? 'is-active' : 'is-inactive'}`}>
                          {acc.isRunning ? 'Đang chạy' : (acc.rentalStatus || 'Đã dừng')}
                        </span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Gói</span>
                        <span>{acc.rentalPlan || acc.planKey || '—'}</span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Hết hạn</span>
                        <span>{acc.rentalExpiresAt ? formatDateTime(acc.rentalExpiresAt) : '—'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Recent Transactions */}
          <div className="admin-detail-section">
            <span className="admin-detail-section-title">Giao Dịch Gần Đây ({formatNumber(transactions.length)})</span>
            {transactions.length === 0 ? (
              <span className="admin-cell-sub">Chưa có giao dịch phát sinh.</span>
            ) : (
              <>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Loại</th>
                        <th>Số Tiền</th>
                        <th>Trạng Thái</th>
                        <th>Thời Gian</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.slice(0, 10).map((tx) => (
                        <tr key={tx.id}>
                          <td>{tx.type}</td>
                          <td>{formatMoney(tx.amount || 0, true)}</td>
                          <td>{tx.status || 'SUCCESS'}</td>
                          <td>{formatDateTime(tx.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards < 768px */}
                <div className="admin-mobile-list">
                  {transactions.slice(0, 10).map((tx) => (
                    <div key={`m-tx-${tx.id}`} className="admin-mobile-card">
                      <div className="admin-mobile-card-header">
                        <span className="admin-badge is-info">{tx.type}</span>
                        <span className={`admin-badge ${tx.status === 'FAILED' ? 'is-failed' : (tx.status === 'PENDING' ? 'is-pending' : 'is-active')}`}>
                          {tx.status || 'SUCCESS'}
                        </span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Số tiền</span>
                        <strong>{formatMoney(tx.amount || 0, true)}</strong>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Thời gian</span>
                        <span>{formatDateTime(tx.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </window.ModalBase>
    );
  }

  window.AdminUserDetailModal = AdminUserDetailModal;
})();
