(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber } = window.formatters;

  function DataQualityTracker({ onAuditCompleted }) {
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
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
      const res = await window.adminAuditService.runDataQuality();
      if (res && res.success) {
        setReport(res.data || res);
        if (onAuditCompleted) onAuditCompleted();
      } else {
        setError(res?.message || 'Không thể chạy kiểm tra chất lượng dữ liệu.');
      }
      setRunning(false);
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
              <h3 className="admin-section-title">Kiểm Tra Toàn Vẹn Dữ Liệu & RMS Audit</h3>
              <span className="admin-section-sub">
                4 kiểm tra toàn vẹn SQL + Đối soát RMS hàng loạt • Lần cuối: {summary.checkedAt ? formatDateTime(summary.checkedAt) : 'Chưa chạy'}
              </span>
            </div>
          </div>

          <div className="admin-toolbar-cluster">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadQuality}
              disabled={loading || running}
            >
              <window.Icon name="refresh-cw" size={14} />
              <span>Tải Lại</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleRunNow}
              disabled={running}
            >
              <window.Icon name="zap" size={14} />
              <span>{running ? 'Đang kiểm tra...' : 'Chạy Kiểm Tra Ngay'}</span>
            </button>
          </div>
        </div>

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
            <span className="dq-summary-lbl">Trạng Thái Tổng Thể</span>
            <span className="dq-summary-val">
              {loading ? 'Đang tải...' : (summary.healthy ? 'Khỏe Mạnh (0 Lỗi)' : `Phát Hiện ${formatNumber(summary.totalIssues || 0)} Vấn Đề`)}
            </span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">Lỗi SQL Integrity</span>
            <span className="dq-summary-val">{formatNumber(summary.sqlIssues || 0)}</span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">Lỗi RMS Audit</span>
            <span className="dq-summary-val">{formatNumber(summary.rmsIssues || 0)}</span>
          </div>
          <div className="dq-summary-box">
            <span className="dq-summary-lbl">RMS Đã Quét / Đồng Bộ</span>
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
                    <span className={`admin-badge ${isHealthy ? 'is-active' : 'is-banned'}`}>
                      <window.Icon name={isHealthy ? 'check-circle-2' : 'shield-alert'} size={12} />
                      <span>{isHealthy ? 'OK (0)' : `${formatNumber(issueCount)} lỗi`}</span>
                    </span>
                  </div>
                  {Array.isArray(chk.items) && chk.items.length > 0 ? (
                    <div className="dq-issue-list">
                      {chk.items.slice(0, 5).map((item, idx) => (
                        <div key={idx} className="dq-issue-item">
                          {typeof item === 'string' ? item : JSON.stringify(item)}
                        </div>
                      ))}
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
              <span className="dq-check-name">Tài Khoản Lệch RMS ({formatNumber(rmsAudit.inconsistentCount || rmsAudit.inconsistentAccounts.length)})</span>
              <span className="admin-badge is-warning">
                <window.Icon name="alert-triangle" size={12} />
                <span>Cần kiểm tra</span>
              </span>
            </div>
            <div className="dq-issue-list">
              {rmsAudit.inconsistentAccounts.slice(0, 8).map((acc, idx) => (
                <div key={acc.accountId || idx} className="dq-issue-item">
                  {acc.username || acc.accountId}: {acc.mismatches ? acc.mismatches.length : 0} sai lệch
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
