(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatMoney, formatNumber, formatDateTime } = window.formatters;
  const badges = window.adminBadges;

  const PREVIEW_LIMIT = 5;

  function AdminUserDetailModal({
    userId,
    initialUser = null,
    onClose,
    onUpdated,
    onOpenAdjustBalance,
    onNavigateToTransactions
  }) {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [activeFragTab, setActiveFragTab] = useState('settings'); // 'settings' | 'accounts' | 'transactions'
    const [selectedAccount, setSelectedAccount] = useState(null);
    const [selectedTx, setSelectedTx] = useState(null);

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
        setError(res?.message || 'Không thể tải hồ sơ người dùng.');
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
    const previewAccounts = accounts.slice(0, PREVIEW_LIMIT);
    const previewTransactions = transactions.slice(0, PREVIEW_LIMIT);

    const handleSaveChanges = async () => {
      if (!window.adminUserService || !userId) return;
      const statusChanged = nextStatus !== (user.status || 'ACTIVE');
      const roleChanged = nextRole !== (user.role || 'USER');

      if (!statusChanged && !roleChanged) {
        setNotice('Không có thay đổi nào cần lưu.');
        return;
      }

      const executeSave = async () => {
        setSubmitting(true);
        setError('');
        setNotice('');
        const reasonText = actionReason.trim() || 'Cập nhật hồ sơ người dùng';
        const msgs = [];

        if (statusChanged) {
          const resSt = await window.adminUserService.updateStatus(userId, {
            status: nextStatus,
            stopRunningBots: nextStatus !== 'ACTIVE' ? stopRunningBots : false,
            reason: reasonText
          });
          if (!resSt || !resSt.success) {
            setSubmitting(false);
            setError(resSt?.message || 'Không thể cập nhật trạng thái.');
            return;
          }
          msgs.push(`trạng thái → ${badges ? badges.getStatusInfo(nextStatus).label : nextStatus}`);
        }

        if (roleChanged) {
          const resRole = await window.adminUserService.updateRole(userId, {
            role: nextRole,
            reason: reasonText
          });
          if (!resRole || !resRole.success) {
            setSubmitting(false);
            setError(resRole?.message || 'Không thể cập nhật vai trò.');
            return;
          }
          msgs.push(`vai trò → ${nextRole}`);
        }

        setSubmitting(false);
        setNotice(`Đã lưu thay đổi (${msgs.join(', ')}).`);
        loadDetail();
        if (onUpdated) onUpdated();
      };

      const changes = [];
      if (statusChanged) {
        const stLabel = badges ? badges.getStatusInfo(nextStatus).label : nextStatus;
        changes.push(`• Trạng thái: ${user.status || 'ACTIVE'} → ${stLabel}`);
        if (nextStatus !== 'ACTIVE' && stopRunningBots) {
          changes.push('• Tự động dừng toàn bộ bot đang chạy của tài khoản này');
        }
      }
      if (roleChanged) {
        changes.push(`• Vai trò: ${user.role || 'USER'} → ${nextRole}${nextRole === 'ADMIN' ? ' (Cấp quyền Quản trị viên)' : ''}`);
      }
      const isHighRisk = (statusChanged && nextStatus !== 'ACTIVE') || (roleChanged && nextRole === 'ADMIN');
      const confirmMsg = `Tài khoản: ${user.email || userId}\n${changes.join('\n')}\nLý do: ${actionReason.trim() || 'Cập nhật hồ sơ người dùng'}`;

      if (window.showConfirm) {
        window.showConfirm(
          confirmMsg,
          executeSave,
          'Xác Nhận Cập Nhật Tài Khoản',
          isHighRisk ? 'danger' : 'warning',
          'Lưu Thay Đổi'
        );
      } else {
        executeSave();
      }
    };

    const handleRevokeSessions = async () => {
      if (!window.adminUserService || !userId) return;
      const executeRevoke = async () => {
        setSubmitting(true);
        setError('');
        setNotice('');
        const res = await window.adminUserService.revokeSessions(userId, {
          reason: actionReason.trim() || 'Thu hồi toàn bộ phiên đăng nhập'
        });
        setSubmitting(false);
        if (res && res.success) {
          setNotice(res.message || 'Đã thu hồi toàn bộ phiên đăng nhập.');
          if (onUpdated) onUpdated();
        } else {
          setError(res?.message || 'Không thể thu hồi phiên đăng nhập.');
        }
      };

      const confirmMsg = `Thu hồi toàn bộ phiên đăng nhập (JWT) của ${user.email || userId}?\nNgười dùng sẽ bị đăng xuất khỏi mọi thiết bị ngay lập tức.`;
      if (window.showConfirm) {
        window.showConfirm(
          confirmMsg,
          executeRevoke,
          'Xác Nhận Thu Hồi Phiên Đăng Nhập',
          'danger',
          'Thu Hồi Phiên'
        );
      } else {
        executeRevoke();
      }
    };

    const userStatusInfo = badges ? badges.getStatusInfo(user.status || 'ACTIVE') : { label: user.status || 'ACTIVE', badgeClass: 'is-active' };

    return (
      <window.ModalBase
        title="Hồ Sơ Người Dùng"
        subtitle={user.email ? `${user.email}${user.phone ? ` • ${user.phone}` : ''}` : `ID: ${userId}`}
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
                className="btn btn-secondary"
                onClick={() => onOpenAdjustBalance(user)}
              >
                <window.Icon name="wallet" size={14} />
                <span>Điều Chỉnh Ví</span>
              </button>
            )}
            {activeFragTab === 'settings' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveChanges}
                disabled={submitting}
              >
                <window.Icon name="save" size={14} />
                <span>{submitting ? 'Đang lưu...' : 'Lưu Cài Đặt'}</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleRevokeSessions}
              disabled={submitting}
            >
              <window.Icon name="key-round" size={14} />
              <span>Thu Hồi Phiên (Revoke JWT)</span>
            </button>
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

          <div className="admin-detail-grid">
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Số Dư Ví</span>
              <span className="admin-detail-stat-val">{formatMoney(user.balance || 0, true)}</span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Vai Trò / Trạng Thái</span>
              <span className="admin-detail-stat-val">{user.role || 'USER'} • {userStatusInfo.label}</span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Bot / Đang Thuê</span>
              <span className="admin-detail-stat-val">
                {formatNumber(stats.totalAccounts ?? accounts.length)} ({formatNumber(stats.activeRentals ?? 0)} đang thuê)
              </span>
            </div>
            <div className="admin-detail-stat">
              <span className="admin-detail-stat-lbl">Đăng Nhập Cuối</span>
              <span className="admin-detail-stat-val">
                {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Chưa ghi nhận'}
              </span>
            </div>
          </div>

          <div className="admin-frag-header">
            <div className="admin-subtabs">
              <button
                type="button"
                className={`admin-subtab-btn ${activeFragTab === 'settings' ? 'active' : ''}`}
                onClick={() => { setActiveFragTab('settings'); setSelectedAccount(null); setSelectedTx(null); }}
              >
                <window.Icon name="sliders" size={14} />
                <span>Quyền & Trạng Thái</span>
              </button>
              <button
                type="button"
                className={`admin-subtab-btn ${activeFragTab === 'accounts' ? 'active' : ''}`}
                onClick={() => { setActiveFragTab('accounts'); setSelectedTx(null); }}
              >
                <window.Icon name="bot" size={14} />
                <span>Bot ({formatNumber(accounts.length)})</span>
              </button>
              <button
                type="button"
                className={`admin-subtab-btn ${activeFragTab === 'transactions' ? 'active' : ''}`}
                onClick={() => { setActiveFragTab('transactions'); setSelectedAccount(null); }}
              >
                <window.Icon name="credit-card" size={14} />
                <span>Giao Dịch ({formatNumber(transactions.length)})</span>
              </button>
            </div>
          </div>

          {activeFragTab === 'settings' && (
            <div className="admin-detail-section">
              <div className="form-row">
                <div className="form-group">
                  <label>Trạng Thái Tài Khoản:</label>
                  <window.CustomSelect
                    value={nextStatus}
                    onChange={(val) => setNextStatus(val)}
                    options={[
                      { value: 'ACTIVE', label: 'Hoạt động (ACTIVE)' },
                      { value: 'INACTIVE', label: 'Tạm ngưng (INACTIVE)' },
                      { value: 'BANNED', label: 'Bị khóa (BANNED)' }
                    ]}
                  />
                </div>
                <div className="form-group">
                  <label>Phân Quyền (Role):</label>
                  <window.CustomSelect
                    value={nextRole}
                    onChange={(val) => setNextRole(val)}
                    options={[
                      { value: 'USER', label: 'Khách hàng (USER)' },
                      { value: 'ADMIN', label: 'Quản trị viên (ADMIN)' }
                    ]}
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Lý Do Thay Đổi (Ghi Audit Log):</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Nhập lý do thay đổi trạng thái hoặc vai trò..."
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                />
              </div>

              <div className="checkbox-group">
                <input
                  type="checkbox"
                  id="stopRunningBotsOnBan"
                  checked={stopRunningBots}
                  onChange={(e) => setStopRunningBots(e.target.checked)}
                />
                <label htmlFor="stopRunningBotsOnBan">Dừng toàn bộ bot đang chạy nếu khóa hoặc tạm ngưng tài khoản</label>
              </div>
            </div>
          )}

          {activeFragTab === 'accounts' && (
            <div className="admin-detail-section">
              <div className="admin-frag-toolbar">
                <span className="admin-cell-sub">
                  Hiển thị {formatNumber(previewAccounts.length)} / {formatNumber(accounts.length)} bot gần nhất • Nhấn để xem chi tiết
                </span>
                {onNavigateToTransactions && (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => onNavigateToTransactions({ userId: user.id || userId, userEmail: user.email, subTab: 'rentals' })}
                  >
                    <window.Icon name="external-link" size={12} />
                    <span>Mở Trang Quản Lý Thuê Bot</span>
                  </button>
                )}
              </div>

              {selectedAccount && (
                <div className="admin-subdetail-box">
                  <div className="admin-subdetail-head">
                    <strong>Bot: {selectedAccount.username || selectedAccount.id}</strong>
                    <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedAccount(null)}>
                      Đóng
                    </button>
                  </div>
                  <div className="admin-detail-grid">
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Server / Gói</span>
                      <span className="admin-detail-stat-val">
                        {selectedAccount.serverName || (Number(selectedAccount.serverId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')} • {selectedAccount.rentalPlan || '—'}
                      </span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Đơn giá hoàn/tháng</span>
                      <span className="admin-detail-stat-val">{formatMoney(selectedAccount.effectivePriceMonth || 0, true)}</span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Proxy / File Bot</span>
                      <span className="admin-detail-stat-val">
                        {selectedAccount.proxyName || selectedAccount.proxyId || 'Direct IP'} • {selectedAccount.fileId || 'Mặc định'}
                      </span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Hết hạn thuê</span>
                      <span className="admin-detail-stat-val">
                        {selectedAccount.rentalExpiresAt ? formatDateTime(selectedAccount.rentalExpiresAt) : 'Vĩnh viễn'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {loading ? (
                <span className="admin-cell-sub">Đang tải...</span>
              ) : previewAccounts.length === 0 ? (
                <span className="admin-cell-sub">Người dùng chưa có tài khoản bot nào.</span>
              ) : (
                <div className="admin-frag-list">
                  {previewAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      className={`admin-frag-item ${selectedAccount?.id === acc.id ? 'is-selected' : ''}`}
                      onClick={() => setSelectedAccount(acc)}
                    >
                      <div className="admin-frag-item-main">
                        <strong>{acc.username || acc.id}</strong>
                        <span className="admin-cell-sub">
                          Gói {acc.rentalPlan || '—'} • {acc.serverName || (Number(acc.serverId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')} • Hết hạn: {acc.rentalExpiresAt ? formatDateTime(acc.rentalExpiresAt) : '—'}
                        </span>
                      </div>
                      <span className={`admin-badge ${acc.isRunning ? 'is-active' : 'is-inactive'}`}>
                        {acc.isRunning ? 'Đang chạy' : 'Đã dừng'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeFragTab === 'transactions' && (
            <div className="admin-detail-section">
              <div className="admin-frag-toolbar">
                <span className="admin-cell-sub">
                  Hiển thị {formatNumber(previewTransactions.length)} / {formatNumber(transactions.length)} giao dịch gần nhất • Nhấn để xem chi tiết
                </span>
                {onNavigateToTransactions && (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => onNavigateToTransactions({ userId: user.id || userId, userEmail: user.email, subTab: 'explorer' })}
                  >
                    <window.Icon name="external-link" size={12} />
                    <span>Mở Trang Sổ Cái Giao Dịch</span>
                  </button>
                )}
              </div>

              {selectedTx && (
                <div className="admin-subdetail-box">
                  <div className="admin-subdetail-head">
                    <strong>Giao Dịch {selectedTx.orderCode ? `#${selectedTx.orderCode}` : String(selectedTx.id).slice(0, 12)}</strong>
                    <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedTx(null)}>
                      Đóng
                    </button>
                  </div>
                  <div className="admin-detail-grid">
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Loại / Trạng thái</span>
                      <span className="admin-detail-stat-val">
                        {badges ? badges.getTxTypeInfo(selectedTx.type).label : selectedTx.type} • {badges ? badges.getStatusInfo(selectedTx.status).label : selectedTx.status}
                      </span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Số tiền / Số dư sau</span>
                      <span className="admin-detail-stat-val">
                        {formatMoney(selectedTx.amount || 0, true)} → {formatMoney(selectedTx.balanceAfter || 0, true)}
                      </span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Mô tả chi tiết</span>
                      <span className="admin-detail-stat-val">{selectedTx.description || '—'}</span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Thời gian</span>
                      <span className="admin-detail-stat-val">{formatDateTime(selectedTx.createdAt)}</span>
                    </div>
                  </div>
                </div>
              )}

              {previewTransactions.length === 0 ? (
                <span className="admin-cell-sub">Chưa có giao dịch phát sinh.</span>
              ) : (
                <div className="admin-frag-list">
                  {previewTransactions.map((tx) => {
                    const typeInfo = badges ? badges.getTxTypeInfo(tx.type) : { label: tx.type, badgeClass: 'is-info' };
                    const moneyInfo = badges ? badges.getMoneySignAndClass(tx) : { prefix: '', absAmount: Math.abs(tx.amount || 0), colorClass: '' };
                    const stInfo = badges ? badges.getStatusInfo(tx.status || 'SUCCESS') : { label: tx.status || 'SUCCESS', badgeClass: 'is-active' };
                    return (
                      <button
                        key={tx.id}
                        type="button"
                        className={`admin-tx-frag-item ${selectedTx?.id === tx.id ? 'is-selected' : ''}`}
                        onClick={() => setSelectedTx(tx)}
                      >
                        <div className="admin-tx-frag-top">
                          <div className="admin-tx-frag-badges">
                            <span className={`admin-badge ${typeInfo.badgeClass}`}>{typeInfo.label}</span>
                            {tx.orderCode && <span className="admin-cell-mono admin-cell-sub">#{tx.orderCode}</span>}
                          </div>
                          <div className="admin-tx-frag-right">
                            <strong className={moneyInfo.colorClass}>
                              {moneyInfo.prefix}{formatMoney(moneyInfo.absAmount, true)}
                            </strong>
                            <span className={`admin-badge ${stInfo.badgeClass}`}>{stInfo.label}</span>
                          </div>
                        </div>
                        <div className="admin-tx-frag-bottom">
                          <span className="admin-tx-frag-desc">{tx.description || 'Giao dịch hệ thống'}</span>
                          <span className="admin-cell-sub">
                            Số dư: {formatMoney(tx.balanceAfter || 0, true)} • {formatDateTime(tx.createdAt)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </window.ModalBase>
    );
  }

  window.AdminUserDetailModal = AdminUserDetailModal;
})();
