(() => {
  const { useState, useEffect, useCallback, useMemo } = React;
  const { formatMoney, formatNumber } = window.formatters;

  function AdminOverviewView({ onOpenExport }) {
    const chartTheme = window.useChartTheme ? window.useChartTheme() : { colors: {} };
    const [fromDate, setFromDate] = useState('');
    const [toDate, setToDate] = useState('');
    const [granularity, setGranularity] = useState('day');
    const [loading, setLoading] = useState(true);
    const [healthLoading, setHealthLoading] = useState(false);
    const [error, setError] = useState('');

    const [overview, setOverview] = useState(null);
    const [revenue, setRevenue] = useState(null);
    const [rentals, setRentals] = useState(null);
    const [usersBi, setUsersBi] = useState(null);
    const [proxiesBi, setProxiesBi] = useState(null);
    const [botsBi, setBotsBi] = useState(null);
    const [vouchersBi, setVouchersBi] = useState(null);
    const [health, setHealth] = useState(null);

    const loadAll = useCallback(async () => {
      if (!window.adminBiService) return;
      setLoading(true);
      setError('');
      const params = {
        from: fromDate || undefined,
        to: toDate || undefined,
        granularity
      };

      const [ovRes, revRes, renRes, usrRes, prxRes, botRes, vchRes, hltRes] = await Promise.all([
        window.adminBiService.getOverview(params),
        window.adminBiService.getRevenue(params),
        window.adminBiService.getRentals(params),
        window.adminBiService.getUsers(params),
        window.adminBiService.getProxies(params),
        window.adminBiService.getBots(params),
        window.adminBiService.getVouchers(params),
        window.adminBiService.getIntegrationsHealth()
      ]);

      const failures = [];
      if (ovRes && ovRes.success) setOverview(ovRes.data || ovRes);
      else failures.push(ovRes?.message || 'overview');

      if (revRes && revRes.success) setRevenue(revRes.data || revRes);
      if (renRes && renRes.success) setRentals(renRes.data || renRes);
      if (usrRes && usrRes.success) setUsersBi(usrRes.data || usrRes);
      if (prxRes && prxRes.success) setProxiesBi(prxRes.data || prxRes);
      if (botRes && botRes.success) setBotsBi(botRes.data || botRes);
      if (vchRes && vchRes.success) setVouchersBi(vchRes.data || vchRes);
      if (hltRes && hltRes.success) setHealth(hltRes.data || hltRes);

      if (failures.length > 0 && !ovRes?.success) {
        setError(ovRes?.message || 'Không thể tải dữ liệu tổng quan BI.');
      }
      setLoading(false);
    }, [fromDate, toDate, granularity]);

    useEffect(() => {
      loadAll();
    }, [loadAll]);

    const handleRefreshHealth = async () => {
      if (!window.adminBiService) return;
      setHealthLoading(true);
      const res = await window.adminBiService.getIntegrationsHealth();
      if (res && res.success) {
        setHealth(res.data || res);
      }
      setHealthLoading(false);
    };

    const revenueSeries = useMemo(() => revenue?.series || [], [revenue]);

    const revenueChartData = useMemo(() => {
      if (!revenueSeries.length) return null;
      const c = chartTheme.colors || {};
      return {
        labels: revenueSeries.map((item) => item.bucket),
        datasets: [
          {
            label: 'Nạp Tiền Mặt',
            data: revenueSeries.map((item) => Number(item.topupCash || 0)),
            borderColor: c.green || '#30d158',
            backgroundColor: 'rgba(48, 209, 88, 0.16)',
            tension: 0.3,
            fill: true
          },
          {
            label: 'Doanh Thu Thuê/Gia Hạn',
            data: revenueSeries.map((item) => Number(item.rental || 0) + Number(item.renewal || 0)),
            borderColor: c.blue || '#0a84ff',
            backgroundColor: 'rgba(10, 132, 255, 0.14)',
            tension: 0.3,
            fill: false
          },
          {
            label: 'Doanh Thu Ròng',
            data: revenueSeries.map((item) => Number(item.netRevenue || 0)),
            borderColor: c.gold || '#ffd60a',
            backgroundColor: 'rgba(255, 214, 10, 0.14)',
            tension: 0.3,
            fill: false
          }
        ]
      };
    }, [revenueSeries, chartTheme]);

    const rentalsPlanChartData = useMemo(() => {
      const byPlan = rentals?.byPlan || {};
      const entries = Object.entries(byPlan);
      if (!entries.length) return null;
      const c = chartTheme.colors || {};
      const palette = [c.blue || '#0a84ff', c.green || '#30d158', c.purple || '#bf5af2', c.orange || '#ff9f0a', c.teal || '#64d2ff'];
      return {
        labels: entries.map(([k]) => k),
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

    return (
      <div className="admin-dashboard-shell">
        <window.AdminFilterBar
          showDateRange={true}
          fromDate={fromDate}
          toDate={toDate}
          onFromDateChange={setFromDate}
          onToDateChange={setToDate}
          onReset={() => {
            setFromDate('');
            setToDate('');
            setGranularity('day');
          }}
          onRefresh={loadAll}
          onExport={() => onOpenExport && onOpenExport('revenue', { from: fromDate, to: toDate, granularity })}
          loading={loading}
          extraActions={
            <div className="bi-granularity-group" role="group" aria-label="Chu kỳ biểu đồ">
              {[
                { key: 'day', label: 'Ngày' },
                { key: 'week', label: 'Tuần' },
                { key: 'month', label: 'Tháng' }
              ].map((g) => (
                <button
                  key={g.key}
                  type="button"
                  className={`btn btn-xs ${granularity === g.key ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setGranularity(g.key)}
                >
                  {g.label}
                </button>
              ))}
            </div>
          }
        />

        {error && (
          <div className="admin-inline-alert is-error">
            <span className="admin-inline-alert-body">
              <window.Icon name="alert-triangle" size={15} />
              <span>{error}</span>
            </span>
          </div>
        )}

        <window.BiKpiGrid overview={overview} revenueSeries={revenueSeries} />

        {/* BI Charts Grid */}
        <div className="bi-charts-grid">
          <div className="bi-chart-card is-wide">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="trending-up" size={17} color="var(--apple-green)" />
                <div>
                  <h3 className="bi-chart-title">Biểu Đồ Doanh Thu & Dòng Tiền (UTC+7)</h3>
                  <span className="bi-chart-subtitle">
                    Múi giờ: {revenue?.timezone || 'Asia/Ho_Chi_Minh'} • Chu kỳ: {granularity}
                  </span>
                </div>
              </div>
              {onOpenExport && (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => onOpenExport('revenue', { from: fromDate, to: toDate, granularity })}
                >
                  <window.Icon name="download" size={12} />
                  <span>Xuất Chuỗi Doanh Thu</span>
                </button>
              )}
            </div>
            <window.BiChart
              type="line"
              data={revenueChartData}
              emptyText={loading ? 'Đang tải biểu đồ doanh thu...' : 'Chưa có dữ liệu doanh thu trong khoảng thời gian đã chọn'}
            />
          </div>

          <div className="bi-chart-card">
            <div className="bi-chart-header">
              <div className="bi-chart-title-wrap">
                <window.Icon name="pie-chart" size={17} color="var(--apple-blue)" />
                <div>
                  <h3 className="bi-chart-title">Phân Bổ Gói Thuê Bot</h3>
                  <span className="bi-chart-subtitle">
                    Tỷ lệ giữ chân: {Number(rentals?.retentionRatePct || 0).toFixed(1)}% • TB {Number(rentals?.avgDurationMonths || 0).toFixed(1)} tháng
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
                  <h3 className="bi-chart-title">Trạng Thái Bot & Tài Nguyên Proxy</h3>
                  <span className="bi-chart-subtitle">
                    RAM cấp phát: {formatNumber(botsBi?.totalRamMb || 0)} MB • Slot Proxy: {formatNumber(proxiesBi?.usedSlots || 0)}/{formatNumber(proxiesBi?.totalSlots || 0)}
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
                  <h3 className="bi-chart-title">Đăng Ký Người Dùng Mới & Hiệu Suất Voucher</h3>
                  <span className="bi-chart-subtitle">
                    Tổng số dư ví toàn hệ thống: {formatMoney(usersBi?.totalWalletBalance || 0, true)} • Đổi voucher: {formatNumber(vouchersBi?.totalRedemptions || 0)} lượt ({formatMoney(vouchersBi?.totalDiscountAmount || 0, true)})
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

        <window.IntegrationHealthPanel
          health={health}
          loading={healthLoading}
          onRefresh={handleRefreshHealth}
        />
      </div>
    );
  }

  window.AdminOverviewView = AdminOverviewView;
})();
