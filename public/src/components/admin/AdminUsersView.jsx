(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatMoney, formatDateTime, formatNumber } = window.formatters;

  function AdminUsersView({ onOpenExport }) {
    const table = window.useAdminTableState({ role: 'ALL', status: 'ALL', limit: 20 });
    const [detailModalUser, setDetailModalUser] = useState(null);
    const [adjustModalUser, setAdjustModalUser] = useState(null);

    const loadUsers = useCallback(async () => {
      if (!window.adminUserService) return;
      table.setLoading(true);
      table.setError(null);
      const res = await window.adminUserService.listUsers({
        page: table.page,
        limit: table.limit,
        search: table.search || undefined,
        role: table.filters.role !== 'ALL' ? table.filters.role : undefined,
        status: table.filters.status !== 'ALL' ? table.filters.status : undefined
      });
      if (res && res.success) {
        const data = res.data || res;
        table.setItems(data.items || []);
        table.setTotal(Number(data.total ?? (data.items ? data.items.length : 0)));
      } else {
        table.setItems([]);
        table.setTotal(0);
        table.setError(res?.message || 'Không thể tải danh sách người dùng.');
      }
      table.setLoading(false);
    }, [table.page, table.limit, table.search, table.filters.role, table.filters.status, table.reload]);

    useEffect(() => {
      loadUsers();
    }, [loadUsers]);

    const totalPages = Math.max(1, Math.ceil((table.total || 0) / table.limit));

    const getStatusBadgeClass = (st) => {
      const upper = String(st || '').toUpperCase();
      if (upper === 'ACTIVE') return 'is-active';
      if (upper === 'BANNED') return 'is-banned';
      return 'is-inactive';
    };

    return (
      <div className="admin-dashboard-shell">
        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="users" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">Quản Lý Người Dùng 360°</h3>
                <span className="admin-section-sub">
                  Tổng số: {formatNumber(table.total || 0)} tài khoản • Xem hồ sơ, khóa/mở, thu hồi JWT và điều chỉnh số dư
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
            searchPlaceholder="Tìm theo email, số điện thoại, ID..."
            selectFilters={[
              {
                key: 'role',
                label: 'Vai Trò',
                value: table.filters.role || 'ALL',
                onChange: (val) => table.setFilter('role', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Vai Trò' },
                  { value: 'USER', label: 'USER' },
                  { value: 'ADMIN', label: 'ADMIN' }
                ]
              },
              {
                key: 'status',
                label: 'Trạng Thái',
                value: table.filters.status || 'ALL',
                onChange: (val) => table.setFilter('status', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Trạng Thái' },
                  { value: 'ACTIVE', label: 'ACTIVE' },
                  { value: 'INACTIVE', label: 'INACTIVE' },
                  { value: 'BANNED', label: 'BANNED' }
                ]
              }
            ]}
            onReset={table.resetFilters}
            onRefresh={table.triggerReload}
            onExport={() => onOpenExport && onOpenExport('users', { search: table.search })}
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
              <window.Icon name="users" size={28} color="var(--text-tertiary)" />
              <span>Chưa có người dùng phù hợp với bộ lọc hiện tại.</span>
            </div>
          ) : (
            <>
              {/* Desktop Table (#1) */}
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Người Dùng</th>
                      <th>Vai Trò</th>
                      <th>Trạng Thái</th>
                      <th>Số Dư Ví</th>
                      <th>Đăng Nhập Cuối</th>
                      <th>Hành Động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.items.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <span className="admin-cell-primary">{u.email || u.username || u.id}</span>
                          <span className="admin-cell-sub">
                            ID: {u.id}{u.phone ? ` • SĐT: ${u.phone}` : ''}
                          </span>
                        </td>
                        <td>
                          <span className={`admin-badge ${u.role === 'ADMIN' ? 'is-admin' : 'is-user'}`}>
                            {u.role || 'USER'}
                          </span>
                        </td>
                        <td>
                          <span className={`admin-badge ${getStatusBadgeClass(u.status)}`}>
                            {u.status || 'ACTIVE'}
                          </span>
                        </td>
                        <td>
                          <strong>{formatMoney(u.balance || 0, true)}</strong>
                        </td>
                        <td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}</td>
                        <td>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => setDetailModalUser(u)}
                            >
                              <window.Icon name="eye" size={12} />
                              <span>Chi Tiết</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              onClick={() => setAdjustModalUser(u)}
                            >
                              <window.Icon name="wallet" size={12} />
                              <span>Điều Chỉnh Ví</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards < 768px (#1) */}
              <div className="admin-mobile-list">
                {table.items.map((u) => (
                  <div key={u.id} className="admin-mobile-card">
                    <div className="admin-mobile-card-header">
                      <div>
                        <div className="admin-cell-primary">{u.email || u.username || u.id}</div>
                        <span className="admin-cell-sub">ID: {u.id}{u.phone ? ` • ${u.phone}` : ''}</span>
                      </div>
                      <span className={`admin-badge ${getStatusBadgeClass(u.status)}`}>
                        {u.status || 'ACTIVE'}
                      </span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Vai trò</span>
                      <span className={`admin-badge ${u.role === 'ADMIN' ? 'is-admin' : 'is-user'}`}>
                        {u.role || 'USER'}
                      </span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Số dư ví</span>
                      <strong>{formatMoney(u.balance || 0, true)}</strong>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Đăng nhập cuối</span>
                      <span>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}</span>
                    </div>
                    <div className="admin-mobile-card-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => setDetailModalUser(u)}
                      >
                        <window.Icon name="eye" size={12} />
                        <span>Chi Tiết 360°</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        onClick={() => setAdjustModalUser(u)}
                      >
                        <window.Icon name="wallet" size={12} />
                        <span>Điều Chỉnh Ví</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Pagination */}
          <div className="admin-pagination">
            <span className="admin-pagination-info">
              Trang {table.page} / {totalPages} • Tổng {formatNumber(table.total || 0)} mục
            </span>
            <div className="admin-pagination-controls">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page <= 1}
                onClick={() => table.setPage(1)}
                title="Trang đầu"
              >
                <window.Icon name="chevrons-left" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page <= 1}
                onClick={() => table.setPage((p) => Math.max(1, p - 1))}
                title="Trang trước"
              >
                <window.Icon name="chevron-left" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page >= totalPages}
                onClick={() => table.setPage((p) => Math.min(totalPages, p + 1))}
                title="Trang sau"
              >
                <window.Icon name="chevron-right" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={table.page >= totalPages}
                onClick={() => table.setPage(totalPages)}
                title="Trang cuối"
              >
                <window.Icon name="chevrons-right" size={13} />
              </button>
            </div>
          </div>
        </div>

        {detailModalUser && window.AdminUserDetailModal && (
          <window.AdminUserDetailModal
            userId={detailModalUser.id}
            initialUser={detailModalUser}
            onClose={() => setDetailModalUser(null)}
            onUpdated={table.triggerReload}
            onOpenAdjustBalance={(u) => {
              setDetailModalUser(null);
              setAdjustModalUser(u);
            }}
          />
        )}

        {adjustModalUser && window.AdminAdjustBalanceModal && (
          <window.AdminAdjustBalanceModal
            user={adjustModalUser}
            onClose={() => setAdjustModalUser(null)}
            onSaved={table.triggerReload}
          />
        )}
      </div>
    );
  }

  window.AdminUsersView = AdminUsersView;
})();
