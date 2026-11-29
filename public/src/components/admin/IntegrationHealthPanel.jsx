(() => {
  const { formatDateTime, formatNumber } = window.formatters;

  function resolveProbeBadge(probe) {
    if (!probe) return { cls: 'is-off', label: 'N/A', icon: 'info' };
    const st = String(probe.status || '').toUpperCase();
    if (probe.ok === true || st === 'OK' || st === 'CONNECTED' || st === 'HEALTHY' || st === 'ACTIVE' || st === 'UP') {
      return { cls: 'is-ok', label: st || 'OK', icon: 'check-circle-2' };
    }
    if (st === 'DISABLED' || st === 'UNCONFIGURED' || st === 'NOT_CONFIGURED' || probe.configured === false || probe.enabled === false) {
      return { cls: 'is-off', label: st || 'TẮT', icon: 'info' };
    }
    if (st === 'WARN' || st === 'DEGRADED') {
      return { cls: 'is-warn', label: st, icon: 'alert-triangle' };
    }
    return { cls: 'is-error', label: st || 'LỖI', icon: 'x-circle' };
  }

  function IntegrationHealthPanel({ health, loading, onRefresh }) {
    const data = health || {};
    const probes = [
      {
        key: 'mysql',
        title: 'MySQL Database',
        icon: 'database',
        probe: data.mysql,
        detail: data.mysql?.latencyMs !== undefined ? `Độ trễ: ${data.mysql.latencyMs} ms` : (data.mysql?.message || 'Kết nối DB')
      },
      {
        key: 'payos',
        title: 'Cổng PayOS',
        icon: 'credit-card',
        probe: data.payos,
        detail: data.payos?.bankName ? `${data.payos.bankName}` : (data.payos?.enabled ? 'Đang bật tự động' : 'Chưa kích hoạt')
      },
      {
        key: 'proxyVn',
        title: 'Proxy.vn API',
        icon: 'globe',
        probe: data.proxyVn,
        detail: data.proxyVn?.defaultCategory ? `Gói: ${data.proxyVn.defaultCategory} (${data.proxyVn.defaultType || 'SOCKS5'})` : 'Chưa cấu hình'
      },
      {
        key: 'smtp',
        title: 'Email SMTP',
        icon: 'mail',
        probe: data.smtp,
        detail: data.smtp?.host ? `${data.smtp.host}:${data.smtp.port || 587}` : 'Chưa thiết lập SMTP'
      },
      {
        key: 'sse',
        title: 'SSE Realtime Bus',
        icon: 'wifi',
        probe: data.sse,
        detail: `Kết nối: ${formatNumber(data.sse?.activeClients || 0)} client`
      },
      {
        key: 'botEngine',
        title: 'Java Bot Engine',
        icon: 'cpu',
        probe: data.botEngine,
        detail: `Đang chạy: ${formatNumber(data.botEngine?.runningBots ?? data.botEngine?.activeInstances ?? 0)} bot`
      }
    ];

    return (
      <div className="admin-panel-card">
        <div className="admin-section-header">
          <div className="admin-section-title-group">
            <div className="admin-section-icon-box">
              <window.Icon name="activity" size={17} />
            </div>
            <div>
              <h3 className="admin-section-title">Sức Khỏe Tích Hợp Hệ Thống</h3>
              <span className="admin-section-sub">
                Cập nhật lúc: {data.checkedAt ? formatDateTime(data.checkedAt) : 'Chưa kiểm tra'}
              </span>
            </div>
          </div>

          {onRefresh && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onRefresh}
              disabled={loading}
            >
              <window.Icon name="refresh-cw" size={14} />
              <span>{loading ? 'Đang kiểm tra...' : 'Kiểm Tra Lại'}</span>
            </button>
          )}
        </div>

        <div className="integrations-health-grid">
          {probes.map((item) => {
            const badge = resolveProbeBadge(item.probe);
            return (
              <div key={item.key} className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name={item.icon} size={15} color="var(--apple-blue)" />
                    <span>{item.title}</span>
                  </span>
                  <span className={`integration-status-pill ${badge.cls}`}>
                    <window.Icon name={badge.icon} size={11} />
                    <span>{badge.label}</span>
                  </span>
                </div>
                <div className="integration-health-meta">{item.detail}</div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  window.IntegrationHealthPanel = IntegrationHealthPanel;
})();
