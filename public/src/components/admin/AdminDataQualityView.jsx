(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber, formatMoney } = window.formatters;

  function AdminDataQualityView({ onOpenExport }) {
    // --- Relocated Proxy.vn System Config ---
    const [proxyVnEnabled, setProxyVnEnabled] = useState(false);
    const [emergencySlotEnabled, setEmergencySlotEnabled] = useState(true);
    const [hasApiKey, setHasApiKey] = useState(false);
    const [apiKey, setApiKey] = useState('');
    const [isChangingKey, setIsChangingKey] = useState(false);
    const [defaultCategory, setDefaultCategory] = useState('DatacenterA');
    const [defaultType, setDefaultType] = useState('SOCKS5');
    const [defaultPeriod, setDefaultPeriod] = useState('30');
    const [cfgSaving, setCfgSaving] = useState(false);
    const [cfgNotice, setCfgNotice] = useState(null);

    // --- Proxy Migration Logs (#4) ---
    const migTable = window.useAdminTableState({ reason: 'ALL', from: '', to: '', limit: 15 });

    const loadProxyConfig = useCallback(async () => {
      if (!window.proxyService) return;
      const res = await window.proxyService.getSystemConfig();
      if (res && res.success && res.data) {
        const cfg = res.data;
        setProxyVnEnabled(Boolean(cfg.proxyVnEnabled));
        setEmergencySlotEnabled(Boolean(cfg.emergencySlotEnabled ?? true));
        setHasApiKey(Boolean(cfg.hasApiKey));
        setIsChangingKey(!cfg.hasApiKey);
        setDefaultCategory(cfg.defaultCategory || 'DatacenterA');
        setDefaultType(cfg.defaultType || 'SOCKS5');
        setDefaultPeriod(cfg.defaultPeriod ? String(cfg.defaultPeriod) : '30');
      }
    }, []);

    const loadMigrationLogs = useCallback(async () => {
      if (!window.adminAuditService) return;
      migTable.setLoading(true);
      migTable.setError(null);
      const res = await window.adminAuditService.listProxyMigrationLogs({
        page: migTable.page,
        limit: migTable.limit,
        reason: migTable.filters.reason !== 'ALL' ? migTable.filters.reason : undefined,
        from: migTable.filters.from || undefined,
        to: migTable.filters.to || undefined,
        accountId: migTable.search.trim() || undefined
      });
      if (res && res.success) {
        const data = res.data || res;
        migTable.setItems(data.items || []);
        migTable.setTotal(Number(data.total ?? (data.items ? data.items.length : 0)));
      } else {
        migTable.setItems([]);
        migTable.setTotal(0);
        migTable.setError(res?.message || 'Không thể tải lịch sử điều phối Proxy.');
      }
      migTable.setLoading(false);
    }, [
      migTable.page,
      migTable.limit,
      migTable.search,
      migTable.filters.reason,
      migTable.filters.from,
      migTable.filters.to,
      migTable.reload
    ]);

    useEffect(() => {
      loadProxyConfig();
    }, [loadProxyConfig]);

    useEffect(() => {
      loadMigrationLogs();
    }, [loadMigrationLogs]);

    const handleSaveProxyConfig = async (e) => {
      if (e) e.preventDefault();
      if (!window.proxyService) return;
      setCfgSaving(true);
      setCfgNotice(null);
      const payload = {
        proxyVnEnabled,
        emergencySlotEnabled,
        defaultCategory,
        defaultType,
        defaultPeriod: parseInt(defaultPeriod, 10) || 30
      };
      if (isChangingKey && apiKey.trim()) {
        payload.apiKey = apiKey.trim();
      }
      const res = await window.proxyService.saveSystemConfig(payload);
      setCfgSaving(false);
      if (res && res.success) {
        setCfgNotice({ type: 'success', text: 'Đã lưu cấu hình Proxy.vn & Emergency Slot thành công!' });
        setApiKey('');
        loadProxyConfig();
      } else {
        setCfgNotice({ type: 'error', text: res?.message || 'Không thể lưu cấu hình Proxy.vn.' });
      }
    };

    const migTotalPages = Math.max(1, Math.ceil((migTable.total || 0) / migTable.limit));
    const daysNum = Math.max(1, parseInt(defaultPeriod, 10) || 30);
    const estUnit = defaultCategory === 'DatacenterA' ? 1600 : (defaultCategory === 'PRIVATE' ? 2600 : (defaultCategory === 'US' ? 160 : 480));
    const estCost = daysNum * estUnit;

    return (
      <div className="admin-dashboard-shell">
        {/* 1. Data Quality & RMS Audit Tracker */}
        {window.DataQualityTracker && (
          <window.DataQualityTracker onAuditCompleted={migTable.triggerReload} />
        )}

        {/* 2. Relocated Proxy.vn Auto-Provisioning & Emergency Slot Config */}
        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="cpu" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">Cấu Hình Tự Động Hóa Proxy.vn & Emergency Slot</h3>
                <span className="admin-section-sub">
                  Quản trị API Proxy.vn, tự động mua IP khi kín 6/6 và chế độ cấp phát slot khẩn cấp
                </span>
              </div>
            </div>
          </div>

          {cfgNotice && (
            <div className={`admin-inline-alert ${cfgNotice.type === 'success' ? 'is-success' : 'is-error'}`}>
              <span className="admin-inline-alert-body">
                <window.Icon name={cfgNotice.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                <span>{cfgNotice.text}</span>
              </span>
            </div>
          )}

          <form onSubmit={handleSaveProxyConfig} className="admin-modal-stack">
            <div className="proxy-cfg-toggle-list">
              <div className="proxy-cfg-toggle-row">
                <input
                  type="checkbox"
                  id="dqProxyVnEnabled"
                  checked={proxyVnEnabled}
                  onChange={(e) => setProxyVnEnabled(e.target.checked)}
                />
                <label htmlFor="dqProxyVnEnabled" className="proxy-cfg-toggle-text">
                  <strong>Bật Tự Động Mua Proxy Mới Qua Proxy.vn Khi Đầy Pool</strong>
                  <span>Khi toàn bộ Proxy đạt 6/6 bot, hệ thống tự động mua thêm Proxy mới từ API Proxy.vn.</span>
                </label>
              </div>

              <div className="proxy-cfg-toggle-row">
                <input
                  type="checkbox"
                  id="dqEmergencySlotEnabled"
                  checked={emergencySlotEnabled}
                  onChange={(e) => setEmergencySlotEnabled(e.target.checked)}
                />
                <label htmlFor="dqEmergencySlotEnabled" className="proxy-cfg-toggle-text">
                  <strong>Bật Cơ Chế Dự Phòng Slot Khẩn Cấp (emergencySlotEnabled)</strong>
                  <span>Cho phép phân bổ vào slot khẩn cấp tạm thời và tự động di dời khi Proxy chính sẵn sàng.</span>
                </label>
              </div>
            </div>

            <div className="proxy-cfg-grid">
              <div className="form-group">
                <label>Gói Proxy Mặc Định:</label>
                <select
                  className="form-control"
                  value={defaultCategory}
                  onChange={(e) => setDefaultCategory(e.target.value)}
                >
                  <option value="DatacenterA">DatacenterA (Private)</option>
                  <option value="DatacenterB">DatacenterB (Share 1)</option>
                  <option value="DatacenterC">DatacenterC (Share 3)</option>
                  <option value="Viettel">Dân cư Viettel</option>
                  <option value="FPT">Dân cư FPT</option>
                  <option value="VNPT">Dân cư VNPT</option>
                  <option value="PRIVATE">Dân cư Private</option>
                  <option value="US">Datacenter US</option>
                </select>
              </div>

              <div className="form-group">
                <label>Giao Thức Mặc Định:</label>
                <select
                  className="form-control"
                  value={defaultType}
                  onChange={(e) => setDefaultType(e.target.value)}
                >
                  <option value="SOCKS5">SOCKS5</option>
                  <option value="HTTP">HTTP / HTTPS</option>
                </select>
              </div>

              <div className="form-group">
                <label>Thời Hạn Tự Động Mua (Ngày):</label>
                <input
                  type="number"
                  className="form-control"
                  min="1"
                  max="365"
                  value={defaultPeriod}
                  onChange={(e) => setDefaultPeriod(e.target.value)}
                />
                <span className="admin-cell-sub">Ước tính: {formatMoney(estCost, true)} ({daysNum} ngày)</span>
              </div>
            </div>

            <div className="form-group">
              <label>API Key Proxy.vn:</label>
              {hasApiKey && !isChangingKey ? (
                <div className="proxy-key-status-row">
                  <div className="proxy-key-status-badge is-connected">
                    <window.Icon name="check-circle" size={15} color="var(--apple-green)" />
                    <span>Đã cấu hình API Key Proxy.vn</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setIsChangingKey(true)}
                  >
                    <window.Icon name="edit" size={12} />
                    <span>Đổi API Key</span>
                  </button>
                </div>
              ) : (
                <div className="rental-input-unit-row">
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Nhập API Key mới từ https://proxy.vn"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  {hasApiKey && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setIsChangingKey(false);
                        setApiKey('');
                      }}
                    >
                      Hủy
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="admin-modal-footer">
              <button type="submit" className="btn btn-primary" disabled={cfgSaving}>
                <window.Icon name="check" size={14} />
                <span>{cfgSaving ? 'Đang lưu...' : 'Lưu Cấu Hình Proxy.vn'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* 3. Proxy Migration Logs (#4) */}
        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="server" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">Nhật Ký Điều Phối & Di Dời Proxy ({formatNumber(migTable.total || 0)})</h3>
                <span className="admin-section-sub">
                  Theo dõi 4 nguồn di dời: Cron hết hạn, đổi server, xóa proxy và thuê slot mới
                </span>
              </div>
            </div>
          </div>

          <window.AdminFilterBar
            search={migTable.search}
            onSearchChange={(val) => {
              migTable.setSearch(val);
              migTable.setPage(1);
            }}
            searchPlaceholder="Tìm theo Account ID..."
            showDateRange={true}
            fromDate={migTable.filters.from || ''}
            toDate={migTable.filters.to || ''}
            onFromDateChange={(val) => migTable.setFilter('from', val)}
            onToDateChange={(val) => migTable.setFilter('to', val)}
            selectFilters={[
              {
                key: 'reason',
                label: 'Nguyên Nhân',
                value: migTable.filters.reason || 'ALL',
                onChange: (val) => migTable.setFilter('reason', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Nguyên Nhân' },
                  { value: 'PROXY_EXPIRED', label: 'PROXY_EXPIRED' },
                  { value: 'PROXY_DELETED', label: 'PROXY_DELETED' },
                  { value: 'SERVER_SWITCH', label: 'SERVER_SWITCH' },
                  { value: 'RENTAL_ASSIGN', label: 'RENTAL_ASSIGN' },
                  { value: 'EMERGENCY_REBALANCE', label: 'EMERGENCY_REBALANCE' }
                ]
              }
            ]}
            onReset={migTable.resetFilters}
            onRefresh={migTable.triggerReload}
            onExport={() => onOpenExport && onOpenExport('proxy-migration-logs', {
              from: migTable.filters.from,
              to: migTable.filters.to,
              search: migTable.search
            })}
            loading={migTable.loading}
          />

          {migTable.error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{migTable.error}</span>
              </span>
            </div>
          )}

          {migTable.items.length === 0 && !migTable.loading ? (
            <div className="admin-empty-box">
              <window.Icon name="server" size={26} color="var(--text-tertiary)" />
              <span>Chưa có nhật ký di dời proxy nào.</span>
            </div>
          ) : (
            <>
              {/* Desktop Table (#4) */}
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Thời Gian</th>
                      <th>Tài Khoản Bot</th>
                      <th>Proxy Cũ → Mới</th>
                      <th>Server Game</th>
                      <th>Nguyên Nhân</th>
                      <th>Loại Slot</th>
                    </tr>
                  </thead>
                  <tbody>
                    {migTable.items.map((log) => (
                      <tr key={log.id}>
                        <td>{formatDateTime(log.createdAt)}</td>
                        <td className="admin-cell-mono">{log.accountId}</td>
                        <td className="admin-cell-mono">
                          {log.fromProxyId || 'Direct'} → {log.toProxyId || 'Direct'}
                        </td>
                        <td>
                          {log.fromServerId ?? '—'} → {log.toServerId ?? '—'}
                        </td>
                        <td>
                          <span className="admin-badge is-info">{log.reason}</span>
                        </td>
                        <td>
                          <span className={`admin-badge ${log.isEmergency ? 'is-warning' : 'is-active'}`}>
                            {log.isEmergency ? 'Emergency' : 'Standard'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards < 768px (#4) */}
              <div className="admin-mobile-list">
                {migTable.items.map((log) => (
                  <div key={log.id} className="admin-mobile-card">
                    <div className="admin-mobile-card-header">
                      <div>
                        <div className="admin-cell-primary admin-cell-mono">{log.accountId}</div>
                        <span className="admin-cell-sub">{formatDateTime(log.createdAt)}</span>
                      </div>
                      <span className="admin-badge is-info">{log.reason}</span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Proxy</span>
                      <span className="admin-cell-mono">{log.fromProxyId || 'Direct'} → {log.toProxyId || 'Direct'}</span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Server</span>
                      <span>{log.fromServerId ?? '—'} → {log.toServerId ?? '—'}</span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Chế độ</span>
                      <span className={`admin-badge ${log.isEmergency ? 'is-warning' : 'is-active'}`}>
                        {log.isEmergency ? 'Emergency Slot' : 'Standard'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="admin-pagination">
            <span className="admin-pagination-info">
              Trang {migTable.page} / {migTotalPages} • Tổng {formatNumber(migTable.total || 0)} bản ghi
            </span>
            <div className="admin-pagination-controls">
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={migTable.page <= 1}
                onClick={() => migTable.setPage((p) => Math.max(1, p - 1))}
              >
                <window.Icon name="chevron-left" size={13} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={migTable.page >= migTotalPages}
                onClick={() => migTable.setPage((p) => Math.min(migTotalPages, p + 1))}
              >
                <window.Icon name="chevron-right" size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  window.AdminDataQualityView = AdminDataQualityView;
})();
