(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber, formatMoney } = window.formatters;

  function formatAgeLabel(ageMinutes) {
    const mins = Number(ageMinutes || 0);
    if (mins < 60) return `${mins} phút`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} giờ`;
    const days = Math.floor(hours / 24);
    return `${days} ngày`;
  }

  function DataQualityTracker({ onAuditCompleted }) {
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [busyActionKey, setBusyActionKey] = useState('');
    const [notice, setNotice] = useState(null);
    const [error, setError] = useState('');

    const loadQuality = useCallback(async () => {
      if (!window.adminAuditService) return;
      setLoading(true);
      setError('');
      const res = await window.adminAuditService.getDataQuality();
      if (res && res.success) {
        setReport(res.data || res);
      } else {
        setError(res?.message || 'Không thể tải báo cáo chất lượng dữ liệu.');
      }
      setLoading(false);
    }, []);

    useEffect(() => {
      loadQuality();
    }, [loadQuality]);

    const handleRunNow = async () => {
      if (!window.adminAuditService) return;
      setRunning(true);
      setError('');
      setNotice(null);
      const res = await window.adminAuditService.runDataQuality();
      if (res && res.success) {
        setReport(res.data || res);
        if (onAuditCompleted) onAuditCompleted();
      } else {
        setError(res?.message || 'Không thể chạy kiểm tra chất lượng dữ liệu.');
      }
      setRunning(false);
    };

    const handleCleanupPayos = () => {
      if (!window.adminAuditService?.cleanupStalePayos) return;
      const executeCleanup = async () => {
        setBusyActionKey('cleanup-payos');
        setError('');
        const res = await window.adminAuditService.cleanupStalePayos(30);
        setBusyActionKey('');
        if (res && res.success) {
          setNotice({ type: 'success', text: res.message || 'Đã đối soát và dọn các đơn PayOS quá hạn.' });
          loadQuality();
        } else {
          setError(res?.message || 'Không thể dọn đơn PayOS quá hạn.');
        }
      };

      const msg = 'Hệ thống sẽ đối soát hàng loạt toàn bộ đơn PayOS đang treo quá 30 phút (cộng tiền nếu đã thanh toán, hoặc hủy nếu quá hạn).\nBạn có muốn tiếp tục?';
      if (window.showConfirm) {
        window.showConfirm(msg, executeCleanup, 'Xác Nhận Dọn Đơn PayOS Quá Hạn', 'warning', 'Dọn Đơn Ngay');
      } else {
        executeCleanup();
      }
    };

    const handleReconcileOrder = (orderCode) => {
      if (!window.adminLedgerService?.reconcilePayos) return;
      const executeReconcile = async () => {
        setBusyActionKey(`payos-${orderCode}`);
        setError('');
        const res = await window.adminLedgerService.reconcilePayos(orderCode);
        setBusyActionKey('');
        if (res && res.success) {
          setNotice({ type: 'success', text: `Đã đối soát đơn #${orderCode}.` });
          loadQuality();
        } else {
          setError(res?.message || `Không thể đối soát đơn #${orderCode}.`);
        }
      };

      const msg = `Đối soát đơn PayOS #${orderCode}?\nHệ thống sẽ cập nhật trạng thái đơn và cộng tiền nếu cổng PayOS xác nhận đã thanh toán.`;
      if (window.showConfirm) {
        window.showConfirm(msg, executeReconcile, 'Xác Nhận Đối Soát PayOS', 'warning', 'Đối Soát Ngay');
      } else {
        executeReconcile();
      }
    };

    const handleFixRms = (accountId, username) => {
      if (!window.rmsService?.fixRms) return;
      const executeFix = async () => {
        setBusyActionKey(`rms-${accountId}`);
        setError('');
        const res = await window.rmsService.fixRms(accountId);
        setBusyActionKey('');
        if (res && res.success) {
          setNotice({ type: 'success', text: `Đã đồng bộ lại file RMS cho tài khoản ${username || accountId}.` });
          handleRunNow();
        } else {
          setError(res?.message || `Không thể đồng bộ RMS cho ${username || accountId}.`);
        }
      };

      const msg = `Ghi đè file cấu hình RMS (.rs) trên máy chủ và đẩy lại xuống bot cho tài khoản [${username || accountId}]?\nTiếp tục thao tác?`;
      if (window.showConfirm) {
        window.showConfirm(msg, executeFix, 'Xác Nhận Đồng Bộ File RMS', 'warning', 'Đồng Bộ RMS');
      } else {
        executeFix();
      }
    };

    const renderReadableIssueItem = (chkKey, item, idx) => {
      if (typeof item === 'string') {
        return <div key={idx} className="dq-readable-item">{item}</div>;
      }
      if (chkKey === 'stale_payos_pending') {
        const orderCode = item.order_code || item.orderCode;
        return (
          <div key={item.id || orderCode || idx} className="dq-readable-item">
            <div className="dq-readable-main">
              <strong>Đơn #{orderCode} • {formatMoney(item.amount || 0, true)}</strong>
              <span className="admin-cell-sub">
                Tạo lúc {item.created_at ? formatDateTime(item.created_at) : '—'} • Chờ {formatAgeLabel(item.age_minutes)}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={busyActionKey === `payos-${orderCode}`}
              onClick={() => handleReconcileOrder(orderCode)}
            >
              <window.Icon name="refresh-cw" size={12} />
              <span>{busyActionKey === `payos-${orderCode}` ? 'Đang kiểm...' : 'Đối soát'}</span>
            </button>
          </div>
        );
      }
      if (chkKey === 'ledger_balance_mismatch') {
        return (
          <div key={item.user_id || idx} className="dq-readable-item">
            <div className="dq-readable-main">
              <strong>{item.email || item.user_id}</strong>
              <span className="admin-cell-sub">
                Ví: {formatMoney(item.balance || 0, true)} • Sổ cái: {formatMoney(item.ledger_sum || 0, true)}
              </span>
            </div>
          </div>
        );
      }
      if (chkKey === 'orphan_rentals' || chkKey === 'proxy_overload') {
        return (
          <div key={item.id || item.proxy_id || idx} className="dq-readable-item">
            <div className="dq-readable-main">
              <strong>{item.username || item.proxy_name || item.id || item.proxy_id}</strong>
              <span className="admin-cell-sub">
                {item.reason || item.status || (item.bot_count !== undefined ? `${item.bot_count} bot đang gắn` : 'Cần kiểm tra phân bổ')}
              </span>
            </div>
          </div>
        );
      }
      return (
        <div key={idx} className="dq-readable-item">
          <span>{item.username || item.email || item.id || 'Bất thường dữ liệu'}</span>
        </div>
      );
    };

    const summary = report?.summary || {};
    const checks = report?.checks || [];
    const rmsAudit = report?.rmsAudit || {};

    return (
      <div className="admin-panel-card">
        <div className="admin-section-header">
          <div className="admin-section-title-group">
            <div className="admin-section-icon-box">
              <window.Icon name="shield-check" size={17} />
            </div>
            <div>
              <h3 className="admin-section-title">Kiểm Tra Toàn Vẹn Dữ Liệu & RMS</h3>
              <span className="admin-section-sub">
                Đối soát sổ cái, đơn PayOS quá hạn & đồng bộ RMS game • Lần cuối: {summary.checkedAt ? formatDateTime(summary.checkedAt) : 'Chưa chạy'}
              </span>
            </div>
          </div>

          <div className="admin-toolbar-cluster">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleRunNow}
              disabled={running || loading}
            >
              <window.Icon name="zap" size={14} />
              <span>{running ? 'Đang kiểm tra...' : 'Kiểm Tra Ngay'}</span>
            </button>
          </div>
        </div>

        {notice && (
          <div className={`admin-inline-alert ${notice.type === 'success' ? 'is-success' : 'is-error'}`}>
            <span className="admin-inline-alert-body">
              <window.Icon name={notice.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
              <span>{notice.text}</span>
            </span>
          </div>
        )}

        {error && (
          <div className="admin-inline-alert is-error">
            <span className="admin-inline-alert-body">
              <window.Icon name="alert-triangle" size={15} />
              <span>{error}</span>
            </span>
          </div>
        )}

        <div className="dq-summary-strip">
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">Tổng Quan</span>
            <span className="dq-summary-val">
              {loading ? 'Đang tải...' : (summary.healthy ? 'Khỏe Mạnh (0 Lỗi)' : `${formatNumber(summary.totalIssues || 0)} Vấn Đề`)}
            </span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">Lỗi Dữ Liệu SQL</span>
            <span className="dq-summary-val">{formatNumber(summary.sqlIssues || 0)}</span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">Tài Khoản Lệch RMS</span>
            <span className="dq-summary-val">{formatNumber(summary.rmsIssues || 0)}</span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">RMS Khớp / Đã Quét</span>
            <span className="dq-summary-val">
              {formatNumber(rmsAudit.consistentCount || 0)} / {formatNumber(rmsAudit.auditedWithRmsCount || 0)}
            </span>
          </div>
        </div>

        {checks.length > 0 && (
          <div className="dq-checks-grid">
            {checks.map((chk) => {
              const issueCount = Number(chk.count || 0);
              const isHealthy = issueCount === 0 && chk.status !== 'FAIL' && chk.status !== 'ERROR';
              return (
                <div key={chk.key || chk.name} className={`dq-check-card ${isHealthy ? '' : 'has-issues'}`}>
                  <div className="dq-check-head">
                    <span className="dq-check-name">{chk.name || chk.key}</span>
                    <div className="admin-toolbar-cluster">
                      {chk.key === 'stale_payos_pending' && issueCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          disabled={busyActionKey === 'cleanup-payos'}
                          onClick={handleCleanupPayos}
                        >
                          <window.Icon name="check-circle-2" size={12} />
                          <span>{busyActionKey === 'cleanup-payos' ? 'Đang dọn...' : 'Dọn & Đối Soát'}</span>
                        </button>
                      )}
                      <span className={`admin-badge ${isHealthy ? 'is-active' : 'is-banned'}`}>
                        <window.Icon name={isHealthy ? 'check-circle-2' : 'shield-alert'} size={12} />
                        <span>{isHealthy ? 'OK (0)' : `${formatNumber(issueCount)} lỗi`}</span>
                      </span>
                    </div>
                  </div>
                  {Array.isArray(chk.items) && chk.items.length > 0 ? (
                    <div className="dq-issue-list">
                      {chk.items.slice(0, 8).map((item, idx) => renderReadableIssueItem(chk.key, item, idx))}
                    </div>
                  ) : (
                    <span className="admin-cell-sub">Không phát hiện bất thường dữ liệu.</span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {Array.isArray(rmsAudit.inconsistentAccounts) && rmsAudit.inconsistentAccounts.length > 0 && (
          <div className="dq-check-card has-issues">
            <div className="dq-check-head">
              <span className="dq-check-name">
                Tài Khoản Lệch RMS ({formatNumber(rmsAudit.inconsistentCount || rmsAudit.inconsistentAccounts.length)})
              </span>
              <span className="admin-badge is-warning">
                <window.Icon name="alert-triangle" size={12} />
                <span>Web ≠ Game .rs</span>
              </span>
            </div>
            <div className="dq-issue-list">
              {rmsAudit.inconsistentAccounts.slice(0, 10).map((acc, idx) => (
                <div key={acc.accountId || idx} className="dq-readable-item">
                  <div className="dq-readable-main">
                    <strong>{acc.username || acc.accountId}</strong>
                    <span className="admin-cell-sub">
                      {acc.mismatches ? `${acc.mismatches.length} trường lệch (${acc.mismatches.slice(0, 2).map((m) => m.label).join(', ')})` : 'Lệch cấu hình'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={busyActionKey === `rms-${acc.accountId}`}
                    onClick={() => handleFixRms(acc.accountId, acc.username)}
                  >
                    <window.Icon name="refresh-cw" size={12} />
                    <span>{busyActionKey === `rms-${acc.accountId}` ? 'Đang đồng bộ...' : 'Đồng Bộ RMS'}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  window.DataQualityTracker = DataQualityTracker;
})();
