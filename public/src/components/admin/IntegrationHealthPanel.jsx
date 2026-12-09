(() => {
  const { formatDateTime, formatNumber } = window.formatters;

  function formatBytes(bytes) {
    const val = Number(bytes);
    if (!Number.isFinite(val) || val < 0) return '0 B';
    if (val < 1024) return `${val} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let idx = -1;
    let scaled = val;
    while (scaled >= 1024 && idx < units.length - 1) {
      scaled /= 1024;
      idx += 1;
    }
    return `${scaled.toFixed(scaled >= 100 ? 0 : 1)} ${units[idx]}`;
  }

  function formatSpeed(bytesPerSec) {
    return `${formatBytes(bytesPerSec)}/s`;
  }

  function formatUptime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const mins = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function getUsageToneClass(percent) {
    const p = Number(percent) || 0;
    if (p >= 90) return 'is-danger';
    if (p >= 75) return 'is-warn';
    return 'is-normal';
  }

  function StackedResourceBar({ totalPercent, appPercent }) {
    const total = Math.max(0, Math.min(100, Number(totalPercent) || 0));
    const rawApp = Math.max(0, Math.min(total, Number(appPercent) || 0));
    const appWidth = rawApp > 0 ? Math.min(total, Math.max(1.5, rawApp)) : 0;
    const otherWidth = Math.max(0, total - appWidth);
    const toneClass = getUsageToneClass(total);

    return (
      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        className="integration-health-bar-svg"
        aria-hidden="true"
      >
        <rect x="0" y="0" width="100" height="6" className="bar-track" />
        {otherWidth > 0 && (
          <rect x="0" y="0" width={otherWidth} height="6" className={`bar-sys ${toneClass}`} />
        )}
        {appWidth > 0 && (
          <rect x={otherWidth} y="0" width={appWidth} height="6" className="bar-app" />
        )}
      </svg>
    );
  }

  function BatteryGaugeIcon({ percentage, isCharging }) {
    const pct = Math.max(0, Math.min(100, Number(percentage) || 0));
    const fillWidth = Math.max(1.5, (pct / 100) * 14);
    const toneClass = isCharging
      ? 'is-charging'
      : pct <= 20
        ? 'is-low'
        : pct <= 50
          ? 'is-warn'
          : 'is-good';

    return (
      <span className={`battery-gauge-wrap ${toneClass}`}>
        <svg width="22" height="12" viewBox="0 0 24 13" fill="none" aria-hidden="true">
          <rect x="1" y="1.5" width="18" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
          <path d="M20.5 4.5V8.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="3" y="3.5" width={fillWidth} height="6" rx="1" fill="currentColor" />
        </svg>
        {isCharging && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
          </svg>
        )}
      </span>
    );
  }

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

  function IntegrationHealthPanel({ health, isLive }) {
    const data = health || {};
    const sys = data.system || null;
    const battery = sys?.battery || null;
    const network = sys?.network || null;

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
      <div className="integration-health-body">
        <div className="integration-health-toolbar">
          <span className="admin-section-sub">
            Cập nhật lúc: {data.checkedAt ? formatDateTime(data.checkedAt) : 'Chưa kiểm tra'}
          </span>
          <span className={`integration-live-pill ${isLive ? 'is-live' : 'is-connecting'}`}>
            <span className="integration-live-dot" />
            <span>{isLive ? 'LIVE' : 'Đang kết nối...'}</span>
          </span>
        </div>

        {sys && (
          <div className="integration-health-section">
            <div className="integration-health-section-head">
              <div className="integration-health-section-label">Thiết Bị &amp; Tài Nguyên Hệ Thống</div>
              <div className="integration-health-legend">
                <span className="integration-legend-item">
                  <span className="legend-dot is-sys" />
                  <span>Hệ thống</span>
                </span>
                <span className="integration-legend-item">
                  <span className="legend-dot is-app" />
                  <span>Web &amp; Bot</span>
                </span>
                <span className="integration-legend-item">
                  <span className="legend-dot is-free" />
                  <span>Còn trống</span>
                </span>
              </div>
            </div>
            <div className="integrations-health-grid">
              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name="activity" size={15} color="var(--apple-blue)" />
                    <span>Thiết Bị &amp; OS</span>
                  </span>
                  <span className="integration-status-pill is-ok">{sys.arch}</span>
                </div>
                <div className="integration-health-meta">
                  <div><strong>{sys.deviceName || 'Unknown'}</strong></div>
                  <div>{sys.platform} • Node {sys.nodeVersion} • Uptime {formatUptime(sys.uptimeSeconds)}</div>
                </div>
              </div>

              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name="cpu" size={15} color="var(--apple-blue)" />
                    <span>CPU ({sys.cpu?.cores || 0} nhân)</span>
                  </span>
                  <span className="integration-health-metric">{sys.cpu?.usagePercent ?? 0}%</span>
                </div>
                <StackedResourceBar
                  totalPercent={sys.cpu?.usagePercent}
                  appPercent={sys.cpu?.appUsagePercent}
                />
                <div className="integration-health-meta">
                  <div>{sys.cpu?.model || 'Unknown CPU'}</div>
                  <div className="integration-health-meta-chunks">
                    <span className="meta-chunk">Web+Bot: {sys.cpu?.appUsagePercent ?? 0}%</span>
                    {(sys.cpu?.botUsagePercent || 0) > 0 && (
                      <span className="meta-chunk">(Node {sys.cpu?.nodeUsagePercent ?? 0}% + Bot {sys.cpu?.botUsagePercent ?? 0}%)</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name="database" size={15} color="var(--apple-blue)" />
                    <span>RAM</span>
                  </span>
                  <span className="integration-health-metric">{sys.memory?.usagePercent ?? 0}%</span>
                </div>
                <StackedResourceBar
                  totalPercent={sys.memory?.usagePercent}
                  appPercent={sys.memory?.appUsagePercent}
                />
                <div className="integration-health-meta">
                  <div className="integration-health-meta-chunks">
                    <span className="meta-chunk">{formatBytes(sys.memory?.usedBytes)} / {formatBytes(sys.memory?.totalBytes)}</span>
                    <span className="meta-chunk">• Web+Bot: {formatBytes(sys.memory?.appTotalBytes ?? sys.memory?.processRssBytes)} ({sys.memory?.appUsagePercent ?? 0}%)</span>
                  </div>
                </div>
              </div>

              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name="database" size={15} color="var(--apple-blue)" />
                    <span>Ổ Cứng</span>
                  </span>
                  <span className="integration-health-metric">{sys.disk ? `${sys.disk.usagePercent}%` : 'N/A'}</span>
                </div>
                {sys.disk && (
                  <StackedResourceBar
                    totalPercent={sys.disk.usagePercent}
                    appPercent={sys.disk.appUsagePercent}
                  />
                )}
                <div className="integration-health-meta">
                  {sys.disk ? (
                    <div className="integration-health-meta-chunks">
                      <span className="meta-chunk">{formatBytes(sys.disk.usedBytes)} / {formatBytes(sys.disk.totalBytes)}</span>
                      <span className="meta-chunk">• Website: {formatBytes(sys.disk.appBytes)}</span>
                      <span className="meta-chunk">• Trống: {formatBytes(sys.disk.availableBytes)}</span>
                    </div>
                  ) : 'Không hỗ trợ đọc dung lượng đĩa'}
                </div>
              </div>

              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    {battery?.supported ? (
                      <BatteryGaugeIcon percentage={battery.percentage} isCharging={battery.isCharging} />
                    ) : (
                      <window.Icon name="activity" size={15} color="var(--apple-green)" />
                    )}
                    <span>Pin</span>
                  </span>
                  {battery?.supported ? (
                    <span className={`integration-status-pill ${battery.isCharging ? 'is-ok' : 'is-off'}`}>
                      <span>{battery.percentage}% {battery.isCharging ? 'Sạc' : ''}</span>
                    </span>
                  ) : (
                    <span className="integration-status-pill is-ok">AC</span>
                  )}
                </div>
                <div className="integration-health-meta">
                  {battery?.supported
                    ? (battery.isCharging ? 'Đang cắm sạc — nguồn ổn định' : 'Đang sử dụng pin thiết bị')
                    : 'Nguồn điện trực tiếp (không có pin)'}
                </div>
              </div>

              <div className="integration-health-card">
                <div className="integration-health-top">
                  <span className="integration-health-name">
                    <window.Icon name="activity" size={15} color="var(--apple-blue)" />
                    <span>Tốc Độ Mạng</span>
                  </span>
                  <span className="integration-health-metric">{network?.name || 'net'}</span>
                </div>
                <div className="integration-health-meta">
                  <div>↓ {formatSpeed(network?.rxBytesPerSec || 0)} &nbsp;•&nbsp; ↑ {formatSpeed(network?.txBytesPerSec || 0)}</div>
                  <div>IP: {network?.address || '127.0.0.1'}</div>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="integration-health-section">
          <div className="integration-health-section-label">Kết Nối Dịch Vụ Tích Hợp</div>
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
      </div>
    );
  }

  window.IntegrationHealthPanel = IntegrationHealthPanel;
})();
