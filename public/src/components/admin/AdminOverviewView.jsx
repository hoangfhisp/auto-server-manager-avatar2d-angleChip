(() => {
  const { useState, useEffect, useCallback, useMemo } = React;
  const { formatMoney, formatNumber } = window.formatters;

  function toUtc7DateStr(dateObj) {
    const utcMs = dateObj.getTime();
    const utc7 = new Date(utcMs + 7 * 3600 * 1000);
    return utc7.toISOString().slice(0, 10);
  }

  function computePresetRange(preset) {
    const now = new Date();
    const todayStr = toUtc7DateStr(now);
    const [y, m, d] = todayStr.split('-').map(Number);

    if (preset === 'today') {
      return { from: todayStr, to: todayStr, granularity: 'day', label: 'Hôm nay' };
    }
    if (preset === 'week') {
      const utc7Now = new Date(now.getTime() + 7 * 3600 * 1000);
      const dayOfWeek = utc7Now.getUTCDay(); // 0=CN..6=T7
      const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const monDate = new Date(Date.UTC(y, m - 1, d - diffToMon));
      return { from: monDate.toISOString().slice(0, 10), to: todayStr, granularity: 'day', label: 'Tuần này' };
    }
    if (preset === 'month') {
      const firstOfMonth = `${y}-${String(m).padStart(2, '0')}-01`;
      return { from: firstOfMonth, to: todayStr, granularity: 'day', label: 'Tháng này' };
    }
    if (preset === 'year') {
      return { from: `${y}-01-01`, to: todayStr, granularity: 'month', label: 'Năm nay' };
    }
    if (preset === 'all') {
      return { from: '', to: '', granularity: 'year', label: 'Tất cả' };
    }
    // Default: '30d'
    const past30 = new Date(Date.UTC(y, m - 1, d - 29));
    return { from: past30.toISOString().slice(0, 10), to: todayStr, granularity: 'day', label: '30 ngày' };
  }

  const PLAN_LABEL_MAP = {
    UPXU: 'Gói Up Xu',
    FISH: 'Gói Câu Cá',
    FULL: 'Gói Full',
    NONE: 'Nick nội bộ (Không thuê gói)'
  };

  function AdminOverviewView() {
    const chartTheme = window.useChartTheme ? window.useChartTheme() : { colors: {} };
    const cachedBi = (window.__adminTabCache && window.__adminTabCache.get('bi-overview')) || null;
    const [periodPreset, setPeriodPreset] = useState('30d');
    const initialRange = useMemo(() => computePresetRange('30d'), []);
    const [fromDate, setFromDate] = useState(initialRange.from);
    const [toDate, setToDate] = useState(initialRange.to);
    const [granularity, setGranularity] = useState(initialRange.granularity);
    const [loading, setLoading] = useState(!cachedBi);
    const [error, setError] = useState('');

    const [overview, setOverview] = useState(() => cachedBi?.overview || null);
    const [revenue, setRevenue] = useState(() => cachedBi?.revenue || null);
    const [rentals, setRentals] = useState(() => cachedBi?.rentals || null);
    const [usersBi, setUsersBi] = useState(() => cachedBi?.usersBi || null);
    const [proxiesBi, setProxiesBi] = useState(() => cachedBi?.proxiesBi || null);
    const [botsBi, setBotsBi] = useState(() => cachedBi?.botsBi || null);
    const [vouchersBi, setVouchersBi] = useState(() => cachedBi?.vouchersBi || null);

    const handlePresetChange = (nextPreset) => {
      setPeriodPreset(nextPreset);
      if (nextPreset !== 'custom') {
        const range = computePresetRange(nextPreset);
        setFromDate(range.from);
        setToDate(range.to);
        setGranularity(range.granularity);
      }
    };

    const loadAll = useCallback(async () => {
      if (!window.adminBiService) return;
      setLoading(true);
      setError('');
      const params = {
        from: fromDate || undefined,
        to: toDate || undefined,
        granularity
      };

      let nextOverview = null;
      let nextRevenue = null;
      let nextRentals = null;
      let nextUsersBi = null;
      let nextProxiesBi = null;
      let nextBotsBi = null;
      let nextVouchersBi = null;
      let errMessage = '';

      if (typeof window.adminBiService.getDashboard === 'function') {
        const dashRes = await window.adminBiService.getDashboard(params);
        if (dashRes && dashRes.success) {
          const payload = dashRes.data || dashRes;
          nextOverview = payload.overview || null;
          nextRevenue = payload.revenue || null;
          nextRentals = payload.rentals || null;
          nextUsersBi = payload.users || null;
          nextProxiesBi = payload.proxies || null;
          nextBotsBi = payload.bots || null;
          nextVouchersBi = payload.vouchers || null;
        } else {
          errMessage = dashRes?.message || '';
        }
      } else {
        const [ovRes, revRes, renRes, usrRes, prxRes, botRes, vchRes] = await Promise.all([
          window.adminBiService.getOverview(params),
          window.adminBiService.getRevenue(params),
          window.adminBiService.getRentals(params),
          window.adminBiService.getUsers(params),
          window.adminBiService.getProxies(params),
          window.adminBiService.getBots(params),
          window.adminBiService.getVouchers(params)
        ]);
        nextOverview = ovRes && ovRes.success ? (ovRes.data || ovRes) : null;
        nextRevenue = revRes && revRes.success ? (revRes.data || revRes) : null;
        nextRentals = renRes && renRes.success ? (renRes.data || renRes) : null;
        nextUsersBi = usrRes && usrRes.success ? (usrRes.data || usrRes) : null;
        nextProxiesBi = prxRes && prxRes.success ? (prxRes.data || prxRes) : null;
        nextBotsBi = botRes && botRes.success ? (botRes.data || botRes) : null;
        nextVouchersBi = vchRes && vchRes.success ? (vchRes.data || vchRes) : null;
        errMessage = ovRes?.message || '';
      }

      if (nextOverview) setOverview(nextOverview);
      else setError(errMessage || 'Không thể tải dữ liệu tổng quan BI.');

      if (nextRevenue) setRevenue(nextRevenue);
      if (nextRentals) setRentals(nextRentals);
      if (nextUsersBi) setUsersBi(nextUsersBi);
      if (nextProxiesBi) setProxiesBi(nextProxiesBi);
      if (nextBotsBi) setBotsBi(nextBotsBi);
      if (nextVouchersBi) setVouchersBi(nextVouchersBi);

      if (window.__adminTabCache && nextOverview) {
        window.__adminTabCache.set('bi-overview', {
          overview: nextOverview,
          revenue: nextRevenue,
          rentals: nextRentals,
          usersBi: nextUsersBi,
          proxiesBi: nextProxiesBi,
          botsBi: nextBotsBi,
          vouchersBi: nextVouchersBi
        });
      }

      setLoading(false);
    }, [fromDate, toDate, granularity]);

    useEffect(() => {
      loadAll();
    }, [loadAll]);

    const revenueSeries = useMemo(() => revenue?.series || [], [revenue]);

    const revenueChartData = useMemo(() => {
      if (!revenueSeries.length) return null;
      const c = chartTheme.colors || {};
      const isSingle = revenueSeries.length === 1;
      return {
        labels: revenueSeries.map((item) => item.bucket),
        datasets: [
          {
            label: 'Nạp Tiền Mặt',
            data: revenueSeries.map((item) => Number(item.topupCash || 0)),
            borderColor: c.green || '#30d158',
            backgroundColor: isSingle ? 'rgba(48, 209, 88, 0.72)' : 'rgba(48, 209, 88, 0.16)',
            tension: 0.3,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            fill: true
          },
          {
            label: 'Thuê / Gia Hạn Bot',
            data: revenueSeries.map((item) => Number(item.rental || 0) + Number(item.renewal || 0)),
            borderColor: c.blue || '#0a84ff',
            backgroundColor: isSingle ? 'rgba(10, 132, 255, 0.72)' : 'rgba(10, 132, 255, 0.14)',
            tension: 0.3,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            fill: false
          },
          {
            label: 'Hoàn Tiền',
            data: revenueSeries.map((item) => Number(item.refund || 0)),
            borderColor: c.red || '#ff453a',
            backgroundColor: isSingle ? 'rgba(255, 69, 58, 0.72)' : 'rgba(255, 69, 58, 0.14)',
            borderDash: [4, 4],
            tension: 0.3,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            fill: false
          },
          {
            label: 'Doanh Thu Ròng',
            data: revenueSeries.map((item) => Number(item.netRevenue || 0)),
            borderColor: c.gold || '#ffd60a',
            backgroundColor: isSingle ? 'rgba(255, 214, 10, 0.78)' : 'rgba(255, 214, 10, 0.14)',
            tension: 0.3,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            fill: false
          }
        ]
      };
    }, [revenueSeries, chartTheme]);

    const moneyChartOptions = useMemo(() => ({
      interaction: {
        mode: 'index',
        intersect: false
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback(value) {
              const n = Number(value || 0);
              if (Math.abs(n) >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}tr`;
              if (Math.abs(n) >= 1000) return `${Math.round(n / 1000)}k`;
              return `${n}đ`;
            }
          }
        }
      },
      plugins: {
        tooltip: {
          callbacks: {
            label(ctx) {
              const label = ctx.dataset?.label || '';
              return `${label}: ${formatMoney(ctx.parsed?.y || 0, true)}`;
            }
          }
        }
      }
    }), []);

    const rentalsPlanChartData = useMemo(() => {
      const byPlan = rentals?.byPlan || {};
      const entries = Object.entries(byPlan);
      if (!entries.length) return null;
      const c = chartTheme.colors || {};
      const palette = [c.blue || '#0a84ff', c.green || '#30d158', c.purple || '#bf5af2', c.orange || '#ff9f0a', c.teal || '#64d2ff'];
      return {
        labels: entries.map(([k]) => PLAN_LABEL_MAP[String(k || '').toUpperCase()] || k),
        datasets: [
          {
            data: entries.map(([, v]) => Number(v || 0)),
            backgroundColor: entries.map((_, idx) => palette[idx % palette.length]),
            borderWidth: 1
          }
        ]
      };
    }, [rentals, chartTheme]);

    const usersRegChartData = useMemo(() => {
      const series = usersBi?.registrationSeries || [];
      if (!series.length) return null;
      const c = chartTheme.colors || {};
      return {
        labels: series.map((s) => s.bucket),
        datasets: [
          {
            label: 'Người Dùng Đăng Ký Mới',
            data: series.map((s) => Number(s.count || 0)),
            backgroundColor: c.purple || '#bf5af2',
            borderColor: c.purple || '#bf5af2',
            borderRadius: 6
          }
        ]
      };
    }, [usersBi, chartTheme]);

    const botsStatusChartData = useMemo(() => {
      if (!botsBi) return null;
      const c = chartTheme.colors || {};
      const running = Number(botsBi.runningCount || 0);
      const stopped = Number(botsBi.stoppedCount || 0);
      const errCount = Number(botsBi.errorCount || 0);
      if (running + stopped + errCount === 0) return null;
      return {
        labels: ['Đang Chạy', 'Đã Dừng', 'Lỗi / Sự Cố'],
        datasets: [
          {
            data: [running, stopped, errCount],
            backgroundColor: [c.green || '#30d158', c.blue || '#0a84ff', c.red || '#ff453a'],
            borderWidth: 1
          }
        ]
      };
    }, [botsBi, chartTheme]);

    const periodLabel = computePresetRange(periodPreset).label;

    return (
      <div className="admin-dashboard-shell">
        <window.AdminFilterBar
          showDateRange={periodPreset === 'custom'}
          fromDate={fromDate}
          toDate={toDate}
          onFromDateChange={(val) => {
            setPeriodPreset('custom');
            setFromDate(val);
          }}
          onToDateChange={(val) => {
            setPeriodPreset('custom');
            setToDate(val);
          }}
          selectFilters={[
            {
              key: 'period',
              label: 'Khoảng Thời Gian',
              value: periodPreset,
              onChange: handlePresetChange,
              options: [
                { value: '30d', label: '30 ngày gần nhất (Theo ngày)' },
                { value: 'today', label: 'Hôm nay (Theo ngày)' },
                { value: 'week', label: 'Tuần này (Theo ngày)' },
                { value: 'month', label: 'Tháng này (Theo ngày)' },
                { value: 'year', label: 'Năm nay (Theo tháng)' },
                { value: 'all', label: 'Toàn thời gian (Theo năm)' },
                { value: 'custom', label: 'Tùy chỉnh từ ngày - đến ngày' }
              ]
            },
            ...(periodPreset === 'custom' ? [{
              key: 'granularity',
              label: 'Nhóm Biểu Đồ',
              value: granularity,
              onChange: setGranularity,
              options: [
                { value: 'day', label: 'Theo Ngày' },
                { value: 'week', label: 'Theo Tuần' },
                { value: 'month', label: 'Theo Tháng' },
                { value: 'year', label: 'Theo Năm' }
              ]
            }] : [])
          ]}
          onReset={() => handlePresetChange('30d')}
          onRefresh={loadAll}
          loading={loading}
        />

        {error && (
          <div className="admin-inline-alert is-error">
            <span className="admin-inline-alert-body">
              <window.Icon name="alert-triangle" size={15} />
              <span>{error}</span>
            </span>
          </div>
        )}

        <window.BiKpiGrid overview={overview} revenueSeries={revenueSeries} periodLabel={periodLabel} />

        <div className="bi-charts-grid">
          <div className="bi-chart-card is-wide">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="trending-up" size={17} color="var(--apple-green)" />
                <div>
                  <h3 className="bi-chart-title">
                    <span>Biểu Đồ Doanh Thu & Dòng Tiền (UTC+7)</span>
                    {window.InfoTooltip && (
                      <window.InfoTooltip
                        title="Doanh Thu Ròng là gì?"
                        text="Doanh Thu Ròng = Tiền khách nạp thực tế + Admin cộng tiền - Admin trừ tiền - Tiền hoàn trả khi hủy slot (không tính phần tiền thưởng bonus ảo khi nạp)."
                      />
                    )}
                  </h3>
                  <span className="bi-chart-subtitle">
                    Múi giờ: {revenue?.timezone || 'Asia/Ho_Chi_Minh'} • Chu kỳ: {granularity} ({fromDate || 'Đầu kỳ'} → {toDate || 'Hiện tại'})
                  </span>
                </div>
              </div>
            </div>
            <window.BiChart
              type={revenueSeries.length === 1 ? 'bar' : 'line'}
              data={revenueChartData}
              options={moneyChartOptions}
              emptyText={loading ? 'Đang tải biểu đồ doanh thu...' : 'Chưa có dữ liệu doanh thu trong khoảng thời gian đã chọn'}
            />
          </div>

          <div className="bi-chart-card">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="pie-chart" size={17} color="var(--apple-blue)" />
                <div>
                  <h3 className="bi-chart-title">
                    <span>Phân Bổ Gói Thuê Bot</span>
                    {window.InfoTooltip && (
                      <window.InfoTooltip
                        title="Biểu đồ Phân Bổ Gói Thuê Bot"
                        text="Thống kê tỷ lệ các nick bot theo từng gói thuê (Up Xu, Câu Cá, Full). Mục 'Nick nội bộ (Không thuê gói)' là tài khoản do Admin tự thêm, không gắn gói thuê."
                      />
                    )}
                  </h3>
                  <span className="bi-chart-subtitle">
                    Giữ chân: {Number(rentals?.retentionRatePct || 0).toFixed(1)}% • TB {Number(rentals?.avgDurationMonths || 0).toFixed(1)} tháng
                  </span>
                </div>
              </div>
            </div>
            <window.BiChart
              type="doughnut"
              data={rentalsPlanChartData}
              emptyText="Chưa có dữ liệu gói thuê"
            />
          </div>

          <div className="bi-chart-card">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="bot" size={17} color="var(--apple-teal)" />
                <div>
                  <h3 className="bi-chart-title">
                    <span>Trạng Thái Bot &amp; Tài Nguyên Proxy</span>
                    {window.InfoTooltip && (
                      <window.InfoTooltip
                        title="Biểu đồ Trạng Thái Bot & Proxy"
                        text="Hiển thị tỷ lệ bot Đang chạy, Đang dừng và Gặp lỗi kèm tổng RAM Java đang dùng và số slot Proxy đã lấp đầy."
                      />
                    )}
                  </h3>
                  <span className="bi-chart-subtitle">
                    RAM: {formatNumber(botsBi?.totalRamMb || 0)} MB • Slot Proxy: {formatNumber(proxiesBi?.usedSlots || 0)}/{formatNumber(proxiesBi?.totalSlots || 0)}
                  </span>
                </div>
              </div>
            </div>
            <window.BiChart
              type="doughnut"
              data={botsStatusChartData}
              emptyText="Chưa có dữ liệu trạng thái bot"
            />
          </div>

          <div className="bi-chart-card is-wide">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="users" size={17} color="var(--apple-purple)" />
                <div>
                  <h3 className="bi-chart-title">
                    <span>Đăng Ký Người Dùng Mới &amp; Hiệu Suất Voucher</span>
                    {window.InfoTooltip && (
                      <window.InfoTooltip
                        title="Biểu đồ Người Dùng & Voucher"
                        text="Theo dõi số lượng tài khoản đăng ký mới theo ngày/tháng trong kỳ đã chọn, kèm tổng số dư ví toàn hệ thống và tổng tiền giảm giá từ Voucher."
                      />
                    )}
                  </h3>
                  <span className="bi-chart-subtitle">
                    Tổng số dư ví: {formatMoney(usersBi?.totalWalletBalance || 0, true)} • Đổi voucher: {formatNumber(vouchersBi?.totalRedemptions || 0)} lượt ({formatMoney(vouchersBi?.totalDiscountAmount || 0, true)})
                  </span>
                </div>
              </div>
            </div>
            <window.BiChart
              type="bar"
              data={usersRegChartData}
              emptyText="Chưa có dữ liệu đăng ký người dùng mới"
            />
          </div>
        </div>
      </div>
    );
  }

  window.AdminOverviewView = AdminOverviewView;
})();
