(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber } = window.formatters;

  function AdminAuditLogsView({ onOpenExport }) {
    const table = window.useAdminTableState({
      action: 'ALL',
      targetType: 'ALL',
      from: '',
      to: '',
      limit: 25
    });
    const [expandedLogId, setExpandedLogId] = useState(null);

    const loadLogs = useCallback(async () => {
      if (!window.adminAuditService) return;
      table.setLoading(true);
      table.setError(null);
      const res = await window.adminAuditService.listAuditLogs({
        page: table.page,
        limit: table.limit,
        search: table.search || undefined,
        action: table.filters.action !== 'ALL' ? table.filters.action : undefined,
        targetType: table.filters.targetType !== 'ALL' ? table.filters.targetType : undefined,
        from: table.filters.from || undefined,
        to: table.filters.to || undefined
      });
      if (res && res.success) {
        const data = res.data || res;
        table.setItems(data.items || []);
        table.setTotal(Number(data.total ?? (data.items ? data.items.length : 0)));
      } else {
        table.setItems([]);
        table.setTotal(0);
        table.setError(res?.message || 'Không thể tải nhật ký kiểm toán hệ thống.');
      }
      table.setLoading(false);
    }, [
      table.page,
      table.limit,
      table.search,
      table.filters.action,
      table.filters.targetType,
      table.filters.from,
      table.filters.to,
      table.reload
    ]);

    useEffect(() => {
      loadLogs();
    }, [loadLogs]);

    const totalPages = Math.max(1, Math.ceil((table.total || 0) / table.limit));

    return (
      <div className="admin-dashboard-shell">
        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="file-text" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">Nhật Ký Kiểm Toán (Audit Logs)</h3>
                <span className="admin-section-sub">
                  Ghi nhận bất biến (Append-only) mọi thao tác quản trị và cấu hình • Tổng {formatNumber(table.total || 0)} bản ghi
                </span>
              </div>
            </div>
          </div>

          <window.AdminFilterBar
            search={table.search}
            onSearchChange={(val) => {
              table.setSearch(val);
              table.setPage(1);
            }}
            searchPlaceholder="Tìm actor email, targetId, action..."
            showDateRange={true}
            fromDate={table.filters.from || ''}
            toDate={table.filters.to || ''}
            onFromDateChange={(val) => table.setFilter('from', val)}
            onToDateChange={(val) => table.setFilter('to', val)}
            selectFilters={[
              {
                key: 'targetType',
                label: 'Đối Tượng',
                value: table.filters.targetType || 'ALL',
                onChange: (val) => table.setFilter('targetType', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Đối Tượng' },
                  { value: 'USER', label: 'USER' },
                  { value: 'TRANSACTION', label: 'TRANSACTION' },
                  { value: 'RENTAL', label: 'RENTAL' },
                  { value: 'VOUCHER', label: 'VOUCHER' },
                  { value: 'CONFIG', label: 'CONFIG' },
                  { value: 'PROXY', label: 'PROXY' },
                  { value: 'DATA_QUALITY', label: 'DATA_QUALITY' }
                ]
              }
            ]}
            onReset={table.resetFilters}
            onRefresh={table.triggerReload}
            onExport={() => onOpenExport && onOpenExport('audit-logs', {
              from: table.filters.from,
              to: table.filters.to,
              search: table.search
            })}
            loading={table.loading}
          />

          {table.error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{table.error}</span>
              </span>
            </div>
          )}

          {table.items.length === 0 && !table.loading ? (
            <div className="admin-empty-box">
              <window.Icon name="file-text" size={28} color="var(--text-tertiary)" />
              <span>Chưa có bản ghi nhật ký nào khớp bộ lọc.</span>
            </div>
          ) : (
            <>
              {/* Desktop Table (#5) */}
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Thời Gian</th>
                      <th>Quản Trị Viên</th>
                      <th>Hành Động</th>
                      <th>Đối Tượng</th>
                      <th>IP</th>
                      <th>Chi Tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.items.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      return (
                        <React.Fragment key={log.id}>
                          <tr>
                            <td>{formatDateTime(log.createdAt)}</td>
                            <td>
                              <span className="admin-cell-primary">{log.actorEmail || log.actorId || 'SYSTEM'}</span>
                              <span className="admin-cell-sub">{log.actorRole || 'SYSTEM'}</span>
                            </td>
                            <td>
                              <span className="admin-badge is-info">{log.action}</span>
                            </td>
                            <td>
                              <span className="admin-cell-primary">{log.targetType || '—'}</span>
                              {log.targetId && <span className="admin-cell-sub admin-cell-mono">{log.targetId}</span>}
                            </td>
                            <td className="admin-cell-mono">{log.ipAddress || '—'}</td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                              >
                                <window.Icon name={isExpanded ? 'chevronUp' : 'eye'} size={12} />
                                <span>{isExpanded ? 'Ẩn JSON' : 'Xem Diff'}</span>
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan="6">
                                <pre className="admin-json-pre">
                                  {JSON.stringify({
                                    beforeState: log.beforeState || null,
                                    afterState: log.afterState || null,
                                    metadata: log.metadata || null
                                  }, null, 2)}
                                </pre>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards < 768px (#5) */}
              <div className="admin-mobile-list">
                {table.items.map((log) => {
                  const isExpanded = expandedLogId === log.id;
                  return (
                    <div key={log.id} className="admin-mobile-card">
                      <div className="admin-mobile-card-header">
                        <div>
                          <div className="admin-cell-primary">{log.actorEmail || log.actorId || 'SYSTEM'}</div>
                          <span className="admin-cell-sub">{formatDateTime(log.createdAt)}</span>
                        </div>
                        <span className="admin-badge is-info">{log.action}</span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Đối tượng</span>
                        <span>{log.targetType || '—'} {log.targetId ? `(${log.targetId})` : ''}</span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Địa chỉ IP</span>
                        <span className="admin-cell-mono">{log.ipAddress || '—'}</span>
                      </div>
                      {isExpanded && (
                        <pre className="admin-json-pre">
                          {JSON.stringify({
                            beforeState: log.beforeState || null,
                            afterState: log.afterState || null,
                            metadata: log.metadata || null
                          }, null, 2)}
                        </pre>
                      )}
                      <div className="admin-mobile-card-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                        >
                          <window.Icon name={isExpanded ? 'chevronUp' : 'eye'} size={12} />
                          <span>{isExpanded ? 'Ẩn Diff' : 'Xem Diff'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="admin-pagination">
            <span className="admin-pagination-info">
              Trang {table.page} / {totalPages} • Tổng {formatNumber(table.total || 0)} bản ghi
            </span>
            <div className="admin-pagination-controls">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page <= 1}
                onClick={() => table.setPage(1)}
              >
                <window.Icon name="chevrons-left" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page <= 1}
                onClick={() => table.setPage((p) => Math.max(1, p - 1))}
              >
                <window.Icon name="chevron-left" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page >= totalPages}
                onClick={() => table.setPage((p) => Math.min(totalPages, p + 1))}
              >
                <window.Icon name="chevron-right" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page >= totalPages}
                onClick={() => table.setPage(totalPages)}
              >
                <window.Icon name="chevrons-right" size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  window.AdminAuditLogsView = AdminAuditLogsView;
})();
