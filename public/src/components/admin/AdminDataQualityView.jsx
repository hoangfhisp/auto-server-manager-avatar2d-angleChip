(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatDateTime, formatNumber, formatMoney } = window.formatters;

  function AdminDataQualityView() {
    const cachedProxyCfg = (window.__adminTabCache && window.__adminTabCache.get('dq-proxy-cfg')) || null;
    const [proxyModalOpen, setProxyModalOpen] = useState(false);
    const [proxyVnEnabled, setProxyVnEnabled] = useState(() => Boolean(cachedProxyCfg?.proxyVnEnabled));
    const [hasApiKey, setHasApiKey] = useState(() => Boolean(cachedProxyCfg?.hasApiKey));
    const [apiKey, setApiKey] = useState('');
    const [isChangingKey, setIsChangingKey] = useState(() => (cachedProxyCfg ? !cachedProxyCfg.hasApiKey : false));
    const [defaultCategory, setDefaultCategory] = useState(() => cachedProxyCfg?.defaultCategory || 'DatacenterA');
    const [defaultType, setDefaultType] = useState(() => cachedProxyCfg?.defaultType || 'SOCKS5');
    const [defaultPeriod, setDefaultPeriod] = useState(() => (cachedProxyCfg?.defaultPeriod ? String(cachedProxyCfg.defaultPeriod) : '30'));
    const [cfgSaving, setCfgSaving] = useState(false);
    const [cfgNotice, setCfgNotice] = useState(null);

    const migTable = window.useAdminTableState({ reason: 'ALL', from: '', to: '', limit: 15 }, 'proxy-migrations');

    const loadProxyConfig = useCallback(async () => {
      if (!window.proxyService) return;
      const res = await window.proxyService.getSystemConfig();
      if (res && res.success && res.data) {
        const cfg = res.data;
        if (window.__adminTabCache) {
          window.__adminTabCache.set('dq-proxy-cfg', cfg);
        }
        setProxyVnEnabled(Boolean(cfg.proxyVnEnabled));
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

    const handleSaveProxyConfig = (e) => {
      if (e) e.preventDefault();
      if (!window.proxyService) return;
      const executeSave = async () => {
        setCfgSaving(true);
        setCfgNotice(null);
        const payload = {
          proxyVnEnabled,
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
          setCfgNotice({ type: 'success', text: 'Đã lưu cấu hình tự động hóa Proxy.vn!' });
          setApiKey('');
          setProxyModalOpen(false);
          loadProxyConfig();
        } else {
          setCfgNotice({ type: 'error', text: res?.message || 'Không thể lưu cấu hình Proxy.vn.' });
        }
      };

      const autoBuyText = proxyVnEnabled
        ? 'BẬT (hệ thống có thể tự động trừ tiền mua/gia hạn qua Proxy.vn)'
        : 'TẮT';
      const keyLine = isChangingKey && apiKey.trim() ? '\nAPI Key: Cập nhật key mới' : '';
      const msg = `Tự động mua Proxy: ${autoBuyText}\nGói mặc định: ${defaultCategory} (${defaultType}) • Chu kỳ ${daysNum} ngày\nChi phí ước tính: ${formatMoney(estCost, true)}/proxy${keyLine}`;

      if (window.showConfirm) {
        window.showConfirm(msg, executeSave, 'Xác Nhận Lưu Cấu Hình Proxy.vn', 'warning', 'Lưu Cấu Hình');
      } else {
        executeSave();
      }
    };

    const closeProxyModal = () => {
      setProxyModalOpen(false);
      setApiKey('');
      setIsChangingKey(!hasApiKey);
    };

    const daysNum = Math.max(1, parseInt(defaultPeriod, 10) || 30);
    const estUnit = defaultCategory === 'DatacenterA' ? 1600 : (defaultCategory === 'PRIVATE' ? 2600 : (defaultCategory === 'US' ? 160 : 480));
    const estCost = daysNum * estUnit;

    return (
      <div className="admin-dashboard-shell">
        {window.DataQualityTracker && (
          <window.DataQualityTracker onAuditCompleted={migTable.triggerReload} />
        )}

        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="refresh-cw" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">
                  Nhật Ký Điều Phối & Di Dời Proxy ({formatNumber(migTable.total || 0)})
                </h3>
                <span className="admin-section-sub">
                  Tự động hóa Proxy.vn: <strong>{proxyVnEnabled ? 'Đang BẬT' : 'Đang TẮT'}</strong> ({defaultCategory} • {defaultType} • {defaultPeriod} ngày)
                </span>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setCfgNotice(null);
                setProxyModalOpen(true);
              }}
            >
              <window.Icon name="sliders" size={14} />
              <span>Cấu Hình Proxy.vn</span>
            </button>
          </div>

          {cfgNotice && !proxyModalOpen && (
            <div className={`admin-inline-alert ${cfgNotice.type === 'success' ? 'is-success' : 'is-error'}`}>
              <span className="admin-inline-alert-body">
                <window.Icon name={cfgNotice.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                <span>{cfgNotice.text}</span>
              </span>
            </div>
          )}

          <window.AdminFilterBar
            search={migTable.search}
            onSearchChange={(val) => {
              migTable.setSearch(val);
              migTable.setPage(1);
            }}
            searchPlaceholder="Tìm theo ID tài khoản bot..."
            showDateRange={true}
            fromDate={migTable.filters.from || ''}
            toDate={migTable.filters.to || ''}
            onFromDateChange={(val) => migTable.setFilter('from', val)}
            onToDateChange={(val) => migTable.setFilter('to', val)}
            selectFilters={[
              {
                key: 'reason',
                label: 'Nguồn Di Dời',
                value: migTable.filters.reason || 'ALL',
                onChange: (val) => migTable.setFilter('reason', val),
                options: [
                  { value: 'ALL', label: 'Tất Cả Nguồn' },
                  { value: 'thác nước', label: 'Cron Thác Nước' },
                  { value: 'Khẩn cấp', label: 'Di Tản Khẩn Cấp' },
                  { value: 'Đổi Server', label: 'Đổi Server' },
                  { value: 'Xóa Proxy', label: 'Xóa Proxy' },
                  { value: 'gia hạn', label: 'Gia Hạn / Thuê Slot' }
                ]
              }
            ]}
            onReset={migTable.resetFilters}
            onRefresh={migTable.triggerReload}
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
              <window.Icon name="refresh-cw" size={28} color="var(--text-tertiary)" />
              <span>Chưa có bản ghi điều phối Proxy nào.</span>
            </div>
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Tài Khoản Bot</th>
                      <th>Proxy Cũ → Mới</th>
                      <th>Server</th>
                      <th>Lý Do Điều Phối</th>
                      <th>Thời Gian</th>
                    </tr>
                  </thead>
                  <tbody>
                    {migTable.items.map((log) => (
                      <tr key={log.id}>
                        <td>
                          <span className="admin-cell-primary">{log.accountUsername || log.accountId}</span>
                          {log.accountUsername && <span className="admin-cell-sub">ID: {String(log.accountId).slice(0, 10)}...</span>}
                        </td>
                        <td>
                          <span className="admin-cell-primary">
                            {log.fromProxyLabel || log.fromProxyId || 'Direct IP'} → {log.toProxyLabel || log.toProxyId || 'Direct IP'}
                          </span>
                        </td>
                        <td>
                          <span className="admin-badge is-info">
                            {log.fromServerName || (Number(log.fromServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')} → {log.toServerName || (Number(log.toServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')}
                          </span>
                        </td>
                        <td>{log.reason || '—'}</td>
                        <td>{formatDateTime(log.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="admin-mobile-list">
                {migTable.items.map((log) => (
                  <div key={`m-${log.id}`} className="admin-mobile-card">
                    <div className="admin-mobile-card-header">
                      <div className="admin-cell-primary">{log.accountUsername || log.accountId}</div>
                      <span className="admin-badge is-info">
                        {log.fromServerName || (Number(log.fromServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')} → {log.toServerName || (Number(log.toServerId) === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ')}
                      </span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Proxy</span>
                      <span>{log.fromProxyLabel || log.fromProxyId || 'Direct'} → {log.toProxyLabel || log.toProxyId || 'Direct'}</span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Lý do</span>
                      <span>{log.reason || '—'}</span>
                    </div>
                    <div className="admin-mobile-card-row">
                      <span className="admin-mobile-card-label">Thời gian</span>
                      <span>{formatDateTime(log.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {window.AdminPagination && (
            <window.AdminPagination
              page={migTable.page}
              limit={migTable.limit}
              total={migTable.total || 0}
              onPageChange={(nextPage) => migTable.setPage(nextPage)}
              onLimitChange={(nextLimit) => {
                migTable.setLimit(nextLimit);
                migTable.setPage(1);
              }}
            />
          )}
        </div>

        {proxyModalOpen && (
          <window.ModalBase
            title="Cấu Hình Tự Động Hóa Proxy.vn"
            subtitle="Quản trị API Proxy.vn, tự động mua khi kín 6/6 và gia hạn khi còn bot kẹt"
            icon="cpu"
            iconColor="var(--apple-blue)"
            size="md"
            zIndex={10030}
            onClose={closeProxyModal}
            footer={
              <div className="admin-modal-footer">
                <button type="button" className="btn btn-secondary" onClick={closeProxyModal}>
                  Đóng
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSaveProxyConfig}
                  disabled={cfgSaving}
                >
                  <window.Icon name="save" size={14} />
                  <span>{cfgSaving ? 'Đang lưu...' : 'Lưu Cấu Hình'}</span>
                </button>
              </div>
            }
          >
            <form onSubmit={handleSaveProxyConfig} className="admin-modal-stack">
              {cfgNotice && (
                <div className={`admin-inline-alert ${cfgNotice.type === 'success' ? 'is-success' : 'is-error'}`}>
                  <span className="admin-inline-alert-body">
                    <window.Icon name="alert-triangle" size={15} />
                    <span>{cfgNotice.text}</span>
                  </span>
                </div>
              )}

              <div className="proxy-cfg-toggle-row">
                <input
                  type="checkbox"
                  id="dqProxyVnEnabled"
                  checked={proxyVnEnabled}
                  onChange={(e) => setProxyVnEnabled(e.target.checked)}
                />
                <label htmlFor="dqProxyVnEnabled" className="proxy-cfg-toggle-text">
                  <strong>Bật Tự Động Mua & Gia Hạn Proxy Qua Proxy.vn</strong>
                  <span>Khi TẮT, hệ thống chỉ dồn phòng thác nước miễn phí, tuyệt đối không gọi API mua mới hoặc gia hạn tốn tiền.</span>
                </label>
              </div>

              <div className="form-group">
                <label>API Key Proxy.vn:</label>
                <div className="proxy-cfg-apikey-box">
                  <div className={`proxy-cfg-apikey-status ${hasApiKey ? 'is-saved' : 'is-missing'}`}>
                    <window.Icon name={hasApiKey ? 'check-circle-2' : 'alert-circle'} size={15} />
                    <span>{hasApiKey ? 'API Key đã được lưu an toàn' : 'Chưa nhập API Key Proxy.vn'}</span>
                  </div>

                  {hasApiKey && !isChangingKey ? (
                    <div className="proxy-cfg-apikey-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setIsChangingKey(true)}
                      >
                        <window.Icon name="key" size={13} />
                        <span>Đổi API Key</span>
                      </button>
                    </div>
                  ) : (
                    <div className="proxy-cfg-apikey-input-row">
                      <input
                        type="password"
                        className="form-control"
                        placeholder={hasApiKey ? 'Nhập API Key mới để thay thế...' : 'Dán API Key từ proxy.vn...'}
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                      />
                      {hasApiKey && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setApiKey('');
                            setIsChangingKey(false);
                          }}
                        >
                          Hủy
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Loại Proxy Mặc Định:</label>
                  <window.CustomSelect
                    value={defaultCategory}
                    onChange={(val) => setDefaultCategory(val)}
                    options={[
                      { value: 'DatacenterA', label: 'Datacenter VN (1.600đ/ngày)' },
                      { value: 'VNPT', label: 'Dân Cư VNPT (480đ/ngày)' },
                      { value: 'VIETTEL', label: 'Dân Cư Viettel (480đ/ngày)' },
                      { value: 'FPT', label: 'Dân Cư FPT (480đ/ngày)' },
                      { value: 'PRIVATE', label: 'Private IPv4 (2.600đ/ngày)' },
                      { value: 'US', label: 'Datacenter US (160đ/ngày)' }
                    ]}
                  />
                </div>
                <div className="form-group">
                  <label>Giao Thức:</label>
                  <window.CustomSelect
                    value={defaultType}
                    onChange={(val) => setDefaultType(val)}
                    options={[
                      { value: 'SOCKS5', label: 'SOCKS5' },
                      { value: 'HTTP', label: 'HTTP' }
                    ]}
                  />
                </div>
                <div className="form-group">
                  <label>Chu Kỳ (Ngày):</label>
                  <input
                    type="number"
                    className="form-control"
                    min="1"
                    max="365"
                    value={defaultPeriod}
                    onChange={(e) => setDefaultPeriod(e.target.value)}
                  />
                </div>
              </div>

              <span className="admin-cell-sub">
                Ước tính chi phí mỗi IP ({daysNum} ngày): <strong>{formatMoney(estCost, true)}</strong>
              </span>
            </form>
          </window.ModalBase>
        )}
      </div>
    );
  }

  window.AdminDataQualityView = AdminDataQualityView;
})();
