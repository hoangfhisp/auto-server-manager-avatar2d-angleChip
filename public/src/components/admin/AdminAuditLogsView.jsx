(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber } = window.formatters;
  const badges = window.adminBadges;

  function AdminAuditLogsView() {
    const table = window.useAdminTableState({
      action: 'ALL',
      targetType: 'ALL',
      from: '',
      to: '',
      limit: 25
    }, 'audit-logs');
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
                  Ghi nhận bất biến mọi thao tác quản trị & cấu hình • Tổng {formatNumber(table.total || 0)} bản ghi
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
            searchPlaceholder="Tìm email Admin, mã đối tượng, hành động..."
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
                  { value: 'USER', label: 'Người dùng' },
                  { value: 'TRANSACTION', label: 'Giao dịch' },
                  { value: 'RENTAL', label: 'Slot thuê' },
                  { value: 'VOUCHER', label: 'Mã giảm giá' },
                  { value: 'SYSTEM_SETTING', label: 'Cài đặt hệ thống' },
                  { value: 'PROXY', label: 'Proxy' },
                  { value: 'SYSTEM', label: 'Hệ thống' }
                ]
              }
            ]}
            onReset={table.resetFilters}
            onRefresh={table.triggerReload}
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
              <span>Chưa có bản ghi kiểm toán nào phù hợp.</span>
            </div>
          ) : (
            <>
              <div className={`admin-table-wrap ${table.loading ? 'is-refreshing' : ''}`}>
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Người Thực Hiện</th>
                      <th>Hành Động</th>
                      <th>Đối Tượng</th>
                      <th>IP</th>
                      <th>Thời Gian</th>
                      <th>Chi Tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.items.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      const actionLabel = badges ? badges.getAuditActionLabel(log.action) : log.action;
                      const targetLabel = badges ? badges.getTargetTypeLabel(log.targetType) : log.targetType;
                      return (
                        <React.Fragment key={log.id}>
                          <tr>
                            <td>
                              <span className="admin-cell-primary">{log.actorEmail || log.actorId || 'Hệ thống'}</span>
                              <span className="admin-cell-sub">{log.actorRole || 'SYSTEM'}</span>
                            </td>
                            <td>
                              <span className="admin-badge is-info">{actionLabel}</span>
                              <span className="admin-cell-sub">{log.action}</span>
                            </td>
                            <td>
                              <span className="admin-cell-primary">{targetLabel}</span>
                              <span className="admin-cell-sub">{log.targetId || '—'}</span>
                            </td>
                            <td>{log.ipAddress || '—'}</td>
                            <td>{formatDateTime(log.createdAt)}</td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                              >
                                <window.Icon name={isExpanded ? 'chevron-up' : 'chevron-down'} size={12} />
                                <span>{isExpanded ? 'Ẩn' : 'Xem'}</span>
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={6}>
                                <pre className="admin-json-preview">
                                  {JSON.stringify(log.metadata || {}, null, 2)}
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

              <div className="admin-mobile-list">
                {table.items.map((log) => {
                  const isExpanded = expandedLogId === log.id;
                  const actionLabel = badges ? badges.getAuditActionLabel(log.action) : log.action;
                  const targetLabel = badges ? badges.getTargetTypeLabel(log.targetType) : log.targetType;
                  return (
                    <div key={`m-${log.id}`} className="admin-mobile-card">
                      <div className="admin-mobile-card-header">
                        <div>
                          <div className="admin-cell-primary">{log.actorEmail || log.actorId || 'Hệ thống'}</div>
                          <span className="admin-cell-sub">{formatDateTime(log.createdAt)}</span>
                        </div>
                        <span className="admin-badge is-info">{actionLabel}</span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">Đối tượng</span>
                        <span>{targetLabel}: {log.targetId || '—'}</span>
                      </div>
                      <div className="admin-mobile-card-row">
                        <span className="admin-mobile-card-label">IP</span>
                        <span>{log.ipAddress || '—'}</span>
                      </div>
                      <div className="admin-mobile-card-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                        >
                          <window.Icon name={isExpanded ? 'chevron-up' : 'chevron-down'} size={12} />
                          <span>{isExpanded ? 'Ẩn chi tiết' : 'Xem chi tiết'}</span>
                        </button>
                      </div>
                      {isExpanded && (
                        <pre className="admin-json-preview">
                          {JSON.stringify(log.metadata || {}, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {window.AdminPagination && (
            <window.AdminPagination
              page={table.page}
              limit={table.limit}
              total={table.total || 0}
              onPageChange={(nextPage) => table.setPage(nextPage)}
              onLimitChange={(nextLimit) => {
                table.setLimit(nextLimit);
                table.setPage(1);
              }}
            />
          )}
        </div>
      </div>
    );
  }

  window.AdminAuditLogsView = AdminAuditLogsView;
})();
