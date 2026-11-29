(() => {
  const { formatMoney, formatNumber } = window.formatters;

  function BiKpiGrid({ overview, revenueSeries = [] }) {
    const data = overview || {};
    const sparkRevenue = (revenueSeries || []).map((pt) => Number(pt.netRevenue ?? pt.topupCash ?? 0));
    const sparkCash = (revenueSeries || []).map((pt) => Number(pt.topupCash ?? 0));
    const sparkRental = (revenueSeries || []).map((pt) => Number(pt.rental ?? 0) + Number(pt.renewal ?? 0));

    const cards = [
      {
        key: 'revenueTotal',
        label: 'Tổng Doanh Thu',
        value: formatMoney(data.revenueTotal || 0, true),
        sub: `Tiền mặt: ${formatMoney(data.cashTotal || 0, true)} | Bonus: ${formatMoney(data.bonusTotal || 0, true)}`,
        icon: 'dollar-sign',
        color: 'var(--apple-green)',
        spark: sparkRevenue,
        delta: data.deltas?.revenuePct
      },
      {
        key: 'netAdminAdjustments',
        label: 'Điều Chỉnh Ví Admin',
        value: formatMoney(data.netAdminAdjustments || 0, true),
        sub: `Dòng tiền thực nạp: ${formatMoney(data.cashTotal || 0, true)}`,
        icon: 'wallet',
        color: 'var(--apple-gold)',
        spark: sparkCash
      },
      {
        key: 'activeRentals',
        label: 'Slot Đang Thuê',
        value: formatNumber(data.activeRentals || 0),
        sub: `Sắp hết hạn: ${formatNumber(data.expiringSoon || 0)} slot`,
        icon: 'layers',
        color: 'var(--apple-blue)',
        spark: sparkRental
      },
      {
        key: 'totalUsers',
        label: 'Người Dùng Hệ Thống',
        value: formatNumber(data.totalUsers || 0),
        sub: `Đang hoạt động: ${formatNumber(data.activeUsers || 0)} user`,
        icon: 'users',
        color: 'var(--apple-purple)',
        spark: []
      },
      {
        key: 'runningBots',
        label: 'Bot Đang Chạy',
        value: `${formatNumber(data.runningBots || 0)} / ${formatNumber(data.totalBots || 0)}`,
        sub: `Tổng số tài khoản bot quản lý`,
        icon: 'bot',
        color: 'var(--apple-teal)',
        spark: []
      },
      {
        key: 'proxyUtilizationPct',
        label: 'Hiệu Suất Pool Proxy',
        value: `${Number(data.proxyUtilizationPct || 0).toFixed(1)}%`,
        sub: `Hoạt động: ${formatNumber(data.activeProxies || 0)} / ${formatNumber(data.totalProxies || 0)} proxy`,
        icon: 'server',
        color: 'var(--apple-orange)',
        spark: []
      }
    ];

    return (
      <div className="bi-kpi-grid">
        {cards.map((card) => {
          const hasDelta = card.delta !== undefined && card.delta !== null && !Number.isNaN(Number(card.delta));
          const deltaNum = Number(card.delta || 0);
          return (
            <div key={card.key} className="bi-kpi-card">
              <div className="bi-kpi-head">
                <span className="bi-kpi-label">{card.label}</span>
                <div className="bi-kpi-icon">
                  <window.Icon name={card.icon} size={15} color={card.color} />
                </div>
              </div>
              <div className="bi-kpi-val">{card.value}</div>
              <div className="bi-kpi-sub">
                <span>{card.sub}</span>
                {hasDelta && (
                  <span className={`bi-kpi-delta ${deltaNum >= 0 ? 'is-up' : 'is-down'}`}>
                    {deltaNum >= 0 ? `+${deltaNum}%` : `${deltaNum}%`}
                  </span>
                )}
              </div>
              {card.spark.length >= 2 && window.BiSparkline && (
                <window.BiSparkline values={card.spark} color={card.color} />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  window.BiKpiGrid = BiKpiGrid;
})();
