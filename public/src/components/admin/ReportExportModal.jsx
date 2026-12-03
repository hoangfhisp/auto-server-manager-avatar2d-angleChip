(() => {
  const { useState } = React;
  const { formatDate } = window.formatters;

  const DATASETS = [
    { value: 'transactions', label: 'Giao Dịch Ví (Transactions)', placeholder: 'Email khách, mã đơn hàng, mô tả...' },
    { value: 'revenue', label: 'Chuỗi Doanh Thu BI (Revenue)', placeholder: 'Không cần từ khóa (lọc theo ngày & chu kỳ)' },
    { value: 'users', label: 'Danh Sách Người Dùng (Users)', placeholder: 'Email, số điện thoại...' },
    { value: 'rentals', label: 'Slot Thuê Bot (Rentals)', placeholder: 'Tên tài khoản bot, tên gói...' },
    { value: 'audit-logs', label: 'Nhật Ký Kiểm Toán (Audit Logs)', placeholder: 'Email Admin, hành động, đối tượng...' },
    { value: 'proxy-migration-logs', label: 'Lịch Sử Điều Phối Proxy', placeholder: 'Lý do di dời, tên tài khoản...' }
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

    const activeDatasetMeta = DATASETS.find((d) => d.value === dataset) || DATASETS[0];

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
        title="Xuất Báo Cáo CSV"
        subtitle="File CSV đã gồm cột tên người dùng, tài khoản bot, proxy và trạng thái tiếng Việt dễ đọc"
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
            <label>Chọn Loại Dữ Liệu Xuất:</label>
            <window.CustomSelect
              value={dataset}
              onChange={(val) => setDataset(val)}
              options={DATASETS}
            />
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
              <label>Chu Kỳ Tổng Hợp:</label>
              <window.CustomSelect
                value={granularity}
                onChange={(val) => setGranularity(val)}
                options={[
                  { value: 'day', label: 'Theo Ngày' },
                  { value: 'week', label: 'Theo Tuần' },
                  { value: 'month', label: 'Theo Tháng' },
                  { value: 'year', label: 'Theo Năm' }
                ]}
              />
            </div>
          )}

          {dataset === 'transactions' && (
            <div className="form-group">
              <label>Loại Giao Dịch:</label>
              <window.CustomSelect
                value={type}
                onChange={(val) => setType(val)}
                options={[
                  { value: '', label: 'Tất Cả Loại Giao Dịch' },
                  { value: 'TOPUP', label: 'Nạp tiền (TOPUP)' },
                  { value: 'RENTAL', label: 'Thuê bot mới (RENTAL)' },
                  { value: 'RENEWAL', label: 'Gia hạn bot (RENEWAL)' },
                  { value: 'REFUND', label: 'Hoàn tiền hủy gói (REFUND)' },
                  { value: 'ADMIN_CREDIT', label: 'Admin cộng tiền (ADMIN_CREDIT)' },
                  { value: 'ADMIN_DEBIT', label: 'Admin trừ tiền (ADMIN_DEBIT)' }
                ]}
              />
            </div>
          )}

          {dataset !== 'revenue' && (
            <div className="form-group">
              <label>
                <span>Từ Khóa Lọc (Tùy Chọn)</span>
                {window.InfoTooltip && (
                  <window.InfoTooltip
                    title="Từ khóa lọc là gì?"
                    text="Nhập một phần email, tên tài khoản bot, mã đơn hàng hoặc lý do để chỉ xuất các dòng khớp với từ khóa đó. Để trống nếu muốn xuất toàn bộ."
                  />
                )}
              </label>
              <input
                type="text"
                className="form-control"
                placeholder={activeDatasetMeta.placeholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          )}
        </form>
      </window.ModalBase>
    );
  }

  window.ReportExportModal = ReportExportModal;
})();
