(() => {
  const { formatMoney, formatNumber } = window.formatters;

  function BiKpiGrid({ overview, revenueSeries = [], periodLabel = '30 ngày' }) {
    const data = overview || {};
    const sparkRevenue = (revenueSeries || []).map((pt) => Number(pt.netRevenue ?? pt.topupCash ?? 0));
    const sparkRental = (revenueSeries || []).map((pt) => Number(pt.rental ?? 0) + Number(pt.renewal ?? 0));

    const cards = [
      {
        key: 'revenueTotal',
        label: 'Tổng Doanh Thu',
        tooltip: 'Tổng tiền nạp thực tế cộng điều chỉnh ví Admin trong kỳ đã chọn. Các dòng bên dưới phân tách rõ tiền nạp, tiền khách thuê/gia hạn bot, thưởng nạp và hoàn tiền.',
        value: formatMoney(data.revenueTotal || 0, true),
        icon: 'dollar-sign',
        color: 'var(--apple-green)',
        spark: sparkRevenue,
        delta: data.deltas?.revenuePct,
        breakdown: [
          { lbl: 'Tiền nạp thực', val: formatMoney(data.cashTotal || 0, true) },
          { lbl: 'Khách thuê / gia hạn', val: formatMoney((data.rentalRevenue || 0) + (data.renewalRevenue || 0), true) },
          { lbl: 'Thưởng / Giảm nạp', val: formatMoney(data.bonusTotal || 0, true) },
          { lbl: 'Hoàn tiền', val: formatMoney(data.refundTotal || 0, true) }
        ]
      },
      {
        key: 'activeRentals',
        label: 'Slot Thuê Bot',
        tooltip: 'Tổng số slot bot đang còn hạn thuê và tình trạng vận hành thực tế (đang chạy, đang dừng, sắp hết hạn <= 3 ngày, đã hết hạn hoặc chờ gia hạn).',
        value: formatNumber(data.activeRentals || 0),
        icon: 'layers',
        color: 'var(--apple-blue)',
        spark: sparkRental,
        breakdown: [
          { lbl: 'Đang chạy / Dừng', val: `${formatNumber(data.runningRentals || 0)} / ${formatNumber(data.stoppedRentals || 0)}` },
          { lbl: 'Sắp hết hạn (<= 3n)', val: `${formatNumber(data.expiringSoon || 0)} slot` },
          { lbl: 'Đã hết hạn', val: `${formatNumber(data.expiredRentals || 0)} slot` },
          { lbl: 'Chờ gia hạn (<= 3n)', val: `${formatNumber(data.gracePendingRentals || 0)} slot` }
        ]
      },
      {
        key: 'totalUsers',
        label: 'Người Dùng Hệ Thống',
        tooltip: 'Tổng tài khoản đã đăng ký trên hệ thống kèm phân loại tài khoản đã kích hoạt, người đang thuê bot và lượt đăng ký mới trong kỳ.',
        value: formatNumber(data.totalUsers || 0),
        icon: 'users',
        color: 'var(--apple-purple)',
        spark: [],
        breakdown: [
          { lbl: 'Đã kích hoạt', val: formatNumber(data.activeUsers || 0) },
          { lbl: 'Đang thuê bot', val: formatNumber(data.usersWithActiveRentals || 0) },
          { lbl: `Đăng ký mới (${periodLabel})`, val: formatNumber(data.newUsersInRange || 0) },
          { lbl: 'Bị khóa', val: formatNumber(data.bannedUsers || 0) }
        ]
      },
      {
        key: 'proxyUtilizationPct',
        label: 'Bot & Pool Proxy',
        tooltip: 'Tỷ lệ lấp đầy slot trên toàn bộ Proxy khả dụng (tối đa 6 bot/proxy: 3 Hoàn Mỹ + 3 Diệu Kỳ) và số bot đang chạy trên tổng số tài khoản.',
        value: `${Number(data.proxyUtilizationPct || 0).toFixed(1)}%`,
        icon: 'server',
        color: 'var(--apple-orange)',
        spark: [],
        breakdown: [
          { lbl: 'Bot chạy / Tổng bot', val: `${formatNumber(data.runningBots || 0)} / ${formatNumber(data.totalBots || 0)}` },
          { lbl: 'Proxy Active / Draining', val: `${formatNumber(data.activeProxies || 0)} / ${formatNumber(data.drainingProxies || 0)}` },
          { lbl: 'Proxy Hết hạn', val: formatNumber(data.expiredProxies || 0) },
          { lbl: 'Slot dùng / Tổng', val: `${formatNumber(data.usedSlots || 0)} / ${formatNumber(data.totalSlots || 0)}` }
        ]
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
                <span className="bi-kpi-label-wrap">
                  <span className="bi-kpi-label">{card.label}</span>
                  {window.InfoTooltip && <window.InfoTooltip title={card.label} text={card.tooltip} />}
                </span>
                <div className="bi-kpi-icon">
                  <window.Icon name={card.icon} size={15} color={card.color} />
                </div>
              </div>

              <div className="bi-kpi-val-row">
                <div className="bi-kpi-val">{card.value}</div>
                {hasDelta && (
                  <span className={`bi-kpi-delta ${deltaNum >= 0 ? 'is-up' : 'is-down'}`}>
                    {deltaNum >= 0 ? `+${deltaNum}%` : `${deltaNum}%`}
                  </span>
                )}
              </div>

              <div className="bi-kpi-breakdown">
                {card.breakdown.map((row) => (
                  <div key={row.lbl} className="bi-kpi-breakdown-row">
                    <span className="bi-kpi-breakdown-lbl">{row.lbl}</span>
                    <span className="bi-kpi-breakdown-val">{row.val}</span>
                  </div>
                ))}
              </div>

              {card.spark.length >= 2 && window.BiSparkline && (
                <div className="bi-kpi-spark-wrap">
                  <window.BiSparkline values={card.spark} color={card.color} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  window.BiKpiGrid = BiKpiGrid;
})();
