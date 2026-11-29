(() => {
  const { useState } = React;
  const { formatDate } = window.formatters;

  const DATASETS = [
    { value: 'transactions', label: 'Giao Dịch Ví (Transactions)' },
    { value: 'revenue', label: 'Chuỗi Doanh Thu BI (Revenue)' },
    { value: 'users', label: 'Danh Sách Người Dùng (Users)' },
    { value: 'rentals', label: 'Slot Thuê Bot (Rentals)' },
    { value: 'audit-logs', label: 'Nhật Ký Kiểm Toán (Audit Logs)' },
    { value: 'proxy-migration-logs', label: 'Lịch Sử Điều Phối Proxy' }
  ];

  function ReportExportModal({ defaultDataset = 'transactions', defaultFilters = {}, onClose }) {
    const [dataset, setDataset] = useState(defaultDataset);
    const [fromDate, setFromDate] = useState(defaultFilters.from || '');
    const [toDate, setToDate] = useState(defaultFilters.to || '');
    const [granularity, setGranularity] = useState(defaultFilters.granularity || 'day');
    const [type, setType] = useState(defaultFilters.type || '');
    const [search, setSearch] = useState(defaultFilters.search || '');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [successMsg, setSuccessMsg] = useState('');

    const handleExport = async (e) => {
      if (e) e.preventDefault();
      setError('');
      setSuccessMsg('');
      if (!window.adminBiService) {
        setError('Dịch vụ xuất báo cáo chưa sẵn sàng.');
        return;
      }

      setLoading(true);
      const res = await window.adminBiService.exportCsv(dataset, {
        from: fromDate || undefined,
        to: toDate || undefined,
        granularity: dataset === 'revenue' ? granularity : undefined,
        type: dataset === 'transactions' && type ? type : undefined,
        search: search.trim() || undefined
      });
      setLoading(false);

      if (res && res.success) {
        setSuccessMsg(`Đã tải xuống báo cáo ${res.filename || `${dataset}.csv`} (UTF-8 BOM • ${formatDate(new Date())}).`);
      } else {
        setError(res?.message || 'Không thể xuất báo cáo CSV.');
      }
    };

    return (
      <window.ModalBase
        title="Xuất Báo Cáo CSV (UTF-8 BOM)"
        subtitle="Tải dữ liệu chuẩn Excel RFC 4180 đã chống Formula Injection"
        icon="download"
        iconColor="var(--apple-green)"
        size="md"
        zIndex={10030}
        onClose={onClose}
        footer={
          <div className="admin-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Đóng
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleExport}
              disabled={loading}
            >
              <window.Icon name="download" size={14} />
              <span>{loading ? 'Đang xuất...' : 'Tải Xuống CSV'}</span>
            </button>
          </div>
        }
      >
        <form onSubmit={handleExport} className="admin-modal-stack">
          {error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{error}</span>
              </span>
            </div>
          )}

          {successMsg && (
            <div className="admin-inline-alert is-success">
              <span className="admin-inline-alert-body">
                <window.Icon name="check-circle-2" size={15} />
                <span>{successMsg}</span>
              </span>
            </div>
          )}

          <div className="form-group">
            <label>Tập Dữ Liệu Xuất (Dataset):</label>
            <select
              className="form-control"
              value={dataset}
              onChange={(e) => setDataset(e.target.value)}
            >
              {DATASETS.map((ds) => (
                <option key={ds.value} value={ds.value}>{ds.label}</option>
              ))}
            </select>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Từ Ngày:</label>
              <input
                type="date"
                className="form-control"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>Đến Ngày:</label>
              <input
                type="date"
                className="form-control"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>

          {dataset === 'revenue' && (
            <div className="form-group">
              <label>Chu Kỳ Tổng Hợp (Granularity):</label>
              <select
                className="form-control"
                value={granularity}
                onChange={(e) => setGranularity(e.target.value)}
              >
                <option value="day">Theo Ngày (Day)</option>
                <option value="week">Theo Tuần (Week)</option>
                <option value="month">Theo Tháng (Month)</option>
              </select>
            </div>
          )}

          {dataset === 'transactions' && (
            <div className="form-group">
              <label>Loại Giao Dịch:</label>
              <select
                className="form-control"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="">Tất Cả Loại Giao Dịch</option>
                <option value="TOPUP">TOPUP (Nạp tiền)</option>
                <option value="RENTAL">RENTAL (Thuê mới)</option>
                <option value="RENEWAL">RENEWAL (Gia hạn)</option>
                <option value="REFUND">REFUND (Hoàn tiền)</option>
                <option value="ADMIN_CREDIT">ADMIN_CREDIT (Admin cộng)</option>
                <option value="ADMIN_DEBIT">ADMIN_DEBIT (Admin trừ)</option>
              </select>
            </div>
          )}

          <div className="form-group">
            <label>Từ Khóa Lọc (Tùy Chọn):</label>
            <input
              type="text"
              className="form-control"
              placeholder="Email, mã đơn hàng, hành động..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </form>
      </window.ModalBase>
    );
  }

  window.ReportExportModal = ReportExportModal;
})();
