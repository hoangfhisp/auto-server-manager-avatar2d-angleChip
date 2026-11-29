(() => {
  const { useState } = React;
  const { formatMoney, formatDateTime } = window.formatters;

  function AdminRentalActionModal({ rental, initialMode = 'extend', onClose, onSaved }) {
    const [mode, setMode] = useState(initialMode); // 'extend' | 'force-cancel'
    const [days, setDays] = useState('30');
    const [refundAmount, setRefundAmount] = useState('0');
    const [reason, setReason] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const accountId = rental?.id || rental?.accountId;

    const handleSubmit = async (e) => {
      if (e) e.preventDefault();
      setError('');

      if (!accountId) {
        setError('Thiếu ID slot/tài khoản thuê bot.');
        return;
      }
      if (!reason.trim()) {
        setError('Vui lòng nhập lý do thao tác.');
        return;
      }
      if (!window.adminLedgerService) {
        setError('Dịch vụ quản lý thuê bot chưa sẵn sàng.');
        return;
      }

      if (mode === 'extend') {
        const parsedDays = parseInt(days, 10);
        if (!parsedDays || Number.isNaN(parsedDays) || parsedDays <= 0) {
          setError('Số ngày gia hạn phải lớn hơn 0.');
          return;
        }
        setLoading(true);
        const res = await window.adminLedgerService.extendRental(accountId, {
          days: parsedDays,
          reason: reason.trim()
        });
        setLoading(false);
        if (res && res.success) {
          if (onSaved) onSaved(res.data || res);
          if (onClose) onClose();
        } else {
          setError(res?.message || 'Không thể gia hạn slot thuê bot.');
        }
      } else {
        const parsedRefund = parseInt(refundAmount || '0', 10);
        if (Number.isNaN(parsedRefund) || parsedRefund < 0) {
          setError('Số tiền hoàn không được âm.');
          return;
        }
        setLoading(true);
        const res = await window.adminLedgerService.forceCancelRental(accountId, {
          refundAmount: parsedRefund,
          reason: reason.trim()
        });
        setLoading(false);
        if (res && res.success) {
          if (onSaved) onSaved(res.data || res);
          if (onClose) onClose();
        } else {
          setError(res?.message || 'Không thể cưỡng chế hủy slot thuê bot.');
        }
      }
    };

    return (
      <window.ModalBase
        title={mode === 'extend' ? 'Gia Hạn Slot Thuê Bot' : 'Cưỡng Chế Hủy Slot Thuê Bot'}
        subtitle={rental ? `Bot: ${rental.username || accountId} • Gói: ${rental.rentalPlan || rental.planKey || 'N/A'}` : ''}
        icon={mode === 'extend' ? 'clock' : 'shield-alert'}
        iconColor={mode === 'extend' ? 'var(--apple-blue)' : 'var(--apple-red)'}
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
              className={`btn ${mode === 'force-cancel' ? 'btn-danger' : 'btn-primary'}`}
              onClick={handleSubmit}
              disabled={loading}
            >
              <window.Icon name="check" size={14} />
              <span>{loading ? 'Đang xử lý...' : (mode === 'extend' ? 'Xác Nhận Gia Hạn' : 'Xác Nhận Hủy Slot')}</span>
            </button>
          </div>
        }
      >
        <form onSubmit={handleSubmit} className="admin-modal-stack">
          {error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{error}</span>
              </span>
            </div>
          )}

          <div className="admin-subtabs">
            <button
              type="button"
              className={`admin-subtab-btn ${mode === 'extend' ? 'active' : ''}`}
              onClick={() => setMode('extend')}
            >
              <window.Icon name="clock" size={14} />
              <span>Gia Hạn Ngày Thuê</span>
            </button>
            <button
              type="button"
              className={`admin-subtab-btn ${mode === 'force-cancel' ? 'active' : ''}`}
              onClick={() => setMode('force-cancel')}
            >
              <window.Icon name="x-circle" size={14} />
              <span>Cưỡng Chế Hủy & Hoàn Tiền</span>
            </button>
          </div>

          {rental && (
            <div className="admin-detail-grid">
              <div className="admin-detail-stat">
                <span className="admin-detail-stat-lbl">Khách Hàng</span>
                <span className="admin-detail-stat-val">{rental.userEmail || rental.ownerEmail || rental.userId || '—'}</span>
              </div>
              <div className="admin-detail-stat">
                <span className="admin-detail-stat-lbl">Hết Hạn Hiện Tại</span>
                <span className="admin-detail-stat-val">
                  {rental.rentalExpiresAt ? formatDateTime(rental.rentalExpiresAt) : '—'}
                </span>
              </div>
            </div>
          )}

          {mode === 'extend' ? (
            <div className="form-group">
              <label>Số Ngày Gia Hạn Thêm:</label>
              <input
                type="number"
                className="form-control"
                min="1"
                max="3650"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                autoFocus
              />
            </div>
          ) : (
            <div className="form-group">
              <label>Số Tiền Hoàn Về Ví Khách (VNĐ — Đặt 0 Nếu Không Hoàn):</label>
              <input
                type="number"
                className="form-control"
                min="0"
                step="1000"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                autoFocus
              />
              <span className="admin-cell-sub">
                Hoàn dự kiến: {formatMoney(parseInt(refundAmount || '0', 10) || 0, true)}
              </span>
            </div>
          )}

          <div className="form-group">
            <label>Lý Do Thực Hiện (Bắt Buộc):</label>
            <input
              type="text"
              className="form-control"
              placeholder={mode === 'extend' ? 'VD: Bù ngày bảo trì máy chủ...' : 'VD: Thu hồi slot vi phạm chính sách...'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </form>
      </window.ModalBase>
    );
  }

  window.AdminRentalActionModal = AdminRentalActionModal;
})();
