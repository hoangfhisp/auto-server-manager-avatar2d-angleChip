(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatMoney, formatDateTime, formatNumber } = window.formatters;
  const badges = window.adminBadges;

  function AdminUsersView({ onNavigateToTransactions }) {
    const table = window.useAdminTableState({ role: 'ALL', status: 'ALL', limit: 20 }, 'users');
    const [detailModalUser, setDetailModalUser] = useState(null);
    const [adjustModalUser, setAdjustModalUser] = useState(null);
    const [openMenu, setOpenMenu] = useState(null);
    const [actionNotice, setActionNotice] = useState('');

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

    useEffect(() => {
      if (!openMenu) return undefined;
      const close = () => setOpenMenu(null);
      const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
      };
      document.addEventListener('click', close);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('click', close);
        window.removeEventListener('scroll', close, true);
        window.removeEventListener('resize', close);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [openMenu]);

    const toggleKebabMenu = (e, user, key) => {
      e.stopPropagation();
      if (openMenu && openMenu.key === key) {
        setOpenMenu(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const menuWidth = 196;
      const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
      const openUp = rect.bottom + 140 > window.innerHeight && rect.top > 150;
      const top = openUp ? rect.top - 4 : rect.bottom + 4;
      setOpenMenu({ key, user, top, left, openUp });
    };

    const handleQuickRevoke = (u) => {
      setOpenMenu(null);
      if (!window.adminUserService) return;
      const executeRevoke = async () => {
        const res = await window.adminUserService.revokeSessions(u.id, { reason: 'Admin thu hồi phiên nhanh' });
        if (res && res.success) {
          setActionNotice(`Đã thu hồi toàn bộ phiên đăng nhập của ${u.email || u.id}.`);
        } else {
          table.setError(res?.message || 'Không thể thu hồi phiên.');
        }
      };

      const confirmMsg = `Thu hồi toàn bộ phiên đăng nhập (JWT) của tài khoản ${u.email || u.id}?\nNgười dùng sẽ bị đăng xuất ngay lập tức trên tất cả thiết bị.`;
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

    const renderStatusBadge = (st) => {
      const info = badges ? badges.getStatusInfo(st || 'ACTIVE') : { label: st || 'ACTIVE', badgeClass: 'is-active' };
      return <span className={`admin-badge ${info.badgeClass}`}>{info.label}</span>;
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
                <h3 className="admin-section-title">Quản Lý Người Dùng</h3>
                <span className="admin-section-sub">
                  Tổng: {formatNumber(table.total || 0)} tài khoản • Nhấn "Chi tiết" để xem bot & giao dịch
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
                  { value: 'USER', label: 'Khách hàng (USER)' },
                  { value: 'ADMIN', label: 'Quản trị (ADMIN)' }
                ]
              },
              {
                key: 'status',
                label: 'Trạng Thái',
                value: table.filters.status || 'ALL',
                onChange: (val) => table.setFilter('status', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Trạng Thái' },
                  { value: 'ACTIVE', label: 'Hoạt động' },
                  { value: 'INACTIVE', label: 'Tạm ngưng' },
                  { value: 'BANNED', label: 'Bị khóa' }
                ]
              }
            ]}
            onReset={table.resetFilters}
            onRefresh={table.triggerReload}
            loading={table.loading}
          />

          {actionNotice && (
            <div className="admin-inline-alert is-success">
              <span className="admin-inline-alert-body">
                <window.Icon name="check-circle-2" size={15} />
                <span>{actionNotice}</span>
              </span>
            </div>
          )}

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
              <div className={`admin-table-wrap ${table.loading ? 'is-refreshing' : ''}`}>
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Người Dùng</th>
                      <th>Vai Trò</th>
                      <th>Trạng Thái</th>
                      <th>Số Dư Ví</th>
                      <th>Đăng Nhập Cuối</th>
                      <th>Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.items.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <span className="admin-cell-primary">{u.email || u.username || u.id}</span>
                          <span className="admin-cell-sub">
                            {u.phone ? `SĐT: ${u.phone}` : `ID: ${String(u.id).slice(0, 12)}...`}
                          </span>
                        </td>
                        <td>
                          <span className={`admin-badge ${u.role === 'ADMIN' ? 'is-admin' : 'is-user'}`}>
                            {u.role || 'USER'}
                          </span>
                        </td>
                        <td>{renderStatusBadge(u.status)}</td>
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
                              <span>Ví</span>
                            </button>
                            <div className="admin-kebab-wrap" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs admin-kebab-btn"
                                onClick={(e) => toggleKebabMenu(e, u, u.id)}
                                aria-label="Thêm thao tác"
                                title="Thêm thao tác"
                              >
                                <window.Icon name="more-vertical" size={13} />
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="admin-mobile-list">
                {table.items.map((u) => (
                  <div key={u.id} className="admin-mobile-card">
                    <div className="admin-mobile-card-header">
                      <div>
                        <div className="admin-cell-primary">{u.email || u.username || u.id}</div>
                        <span className="admin-cell-sub">{u.phone || `ID: ${String(u.id).slice(0, 14)}`}</span>
                      </div>
                      {renderStatusBadge(u.status)}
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
                        <span>Chi Tiết</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        onClick={() => setAdjustModalUser(u)}
                      >
                        <window.Icon name="wallet" size={12} />
                        <span>Ví</span>
                      </button>
                      <div className="admin-kebab-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs admin-kebab-btn"
                          onClick={(e) => toggleKebabMenu(e, u, `m-${u.id}`)}
                          aria-label="Thêm thao tác"
                          title="Thêm thao tác"
                        >
                          <window.Icon name="more-vertical" size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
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
            onNavigateToTransactions={(payload) => {
              setDetailModalUser(null);
              if (onNavigateToTransactions) onNavigateToTransactions(payload);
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

        {openMenu && typeof ReactDOM !== 'undefined' && ReactDOM.createPortal && document.body && ReactDOM.createPortal(
          <div
            className="admin-kebab-menu is-portal"
            ref={(el) => {
              if (!el) return;
              el.style.position = 'fixed';
              el.style.top = `${openMenu.top}px`;
              el.style.left = `${openMenu.left}px`;
              el.style.right = 'auto';
              el.style.zIndex = '10050';
              el.style.transform = openMenu.openUp ? 'translateY(-100%)' : 'none';
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {onNavigateToTransactions && (
              <>
                <button
                  type="button"
                  className="admin-kebab-item"
                  onClick={() => {
                    const targetUser = openMenu.user;
                    setOpenMenu(null);
                    onNavigateToTransactions({ userId: targetUser.id, userEmail: targetUser.email, subTab: 'explorer' });
                  }}
                >
                  <window.Icon name="credit-card" size={13} />
                  <span>Xem Giao Dịch</span>
                </button>
                <button
                  type="button"
                  className="admin-kebab-item"
                  onClick={() => {
                    const targetUser = openMenu.user;
                    setOpenMenu(null);
                    onNavigateToTransactions({ userId: targetUser.id, userEmail: targetUser.email, subTab: 'rentals' });
                  }}
                >
                  <window.Icon name="bot" size={13} />
                  <span>Xem Bot Thuê</span>
                </button>
              </>
            )}
            <button
              type="button"
              className="admin-kebab-item is-danger"
              onClick={() => handleQuickRevoke(openMenu.user)}
            >
              <window.Icon name="key-round" size={13} />
              <span>Thu Hồi Phiên JWT</span>
            </button>
          </div>,
          document.body
        )}
      </div>
    );
  }

  window.AdminUsersView = AdminUsersView;
})();
