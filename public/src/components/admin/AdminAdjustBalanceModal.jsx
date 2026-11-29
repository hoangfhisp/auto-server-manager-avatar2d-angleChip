(() => {
  const { useState, useEffect, useMemo } = React;
  const { formatMoney } = window.formatters;

  function makeIdempotencyKey(userId) {
    return `adm-adj-${userId || 'u'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function AdminAdjustBalanceModal({ user, onClose, onSaved }) {
    const initialKnownBalance = user?.balance != null && !Number.isNaN(Number(user.balance))
      ? Number(user.balance)
      : null;

    const [liveBalance, setLiveBalance] = useState(initialKnownBalance);
    const [balanceLoading, setBalanceLoading] = useState(Boolean(user?.id && initialKnownBalance === null));
    const [direction, setDirection] = useState('CREDIT'); // 'CREDIT' | 'DEBIT'
    const [rawAmount, setRawAmount] = useState('');
    const [reason, setReason] = useState('');
    const [revealAdminIdentity, setRevealAdminIdentity] = useState(true);
    const [idempotencyKey, setIdempotencyKey] = useState(() => makeIdempotencyKey(user?.id));
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
      const nextInitial = user?.balance != null && !Number.isNaN(Number(user.balance))
        ? Number(user.balance)
        : null;
      setLiveBalance(nextInitial);

      if (!user?.id || !window.adminUserService || typeof window.adminUserService.getUserDetail !== 'function') {
        setBalanceLoading(false);
        return;
      }

      let cancelled = false;
      if (nextInitial === null) {
        setBalanceLoading(true);
      }

      window.adminUserService.getUserDetail(user.id)
        .then((res) => {
          if (cancelled) return;
          if (res && res.success) {
            const fetchedBalance = res.data?.user?.balance ?? res.user?.balance;
            if (fetchedBalance != null && !Number.isNaN(Number(fetchedBalance))) {
              setLiveBalance(Number(fetchedBalance));
            }
          }
          setBalanceLoading(false);
        })
        .catch(() => {
          if (!cancelled) setBalanceLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }, [user?.id, user?.balance]);

    const signedDelta = useMemo(() => {
      const parsed = parseInt(rawAmount, 10);
      if (!parsed || Number.isNaN(parsed) || parsed <= 0) return 0;
      return direction === 'DEBIT' ? -parsed : parsed;
    }, [direction, rawAmount]);

    const hasKnownBalance = liveBalance !== null && liveBalance !== undefined && !Number.isNaN(Number(liveBalance));
    const numericBalance = hasKnownBalance ? Number(liveBalance) : null;
    const balanceAfter = hasKnownBalance ? numericBalance + signedDelta : null;
    const isInsufficient = hasKnownBalance && balanceAfter < 0;

    const handleSubmit = async (e) => {
      if (e) e.preventDefault();
      setError('');

      if (!user?.id) {
        setError('Thiếu thông tin người dùng cần điều chỉnh.');
        return;
      }
      if (!signedDelta) {
        setError('Vui lòng nhập số tiền hợp lệ lớn hơn 0.');
        return;
      }
      if (isInsufficient) {
        setError('Số dư sau khi trừ không được âm.');
        return;
      }
      if (!reason.trim()) {
        setError('Vui lòng nhập lý do điều chỉnh số dư.');
        return;
      }
      if (!window.adminLedgerService) {
        setError('Dịch vụ điều chỉnh ví chưa sẵn sàng.');
        return;
      }

      setLoading(true);
      const res = await window.adminLedgerService.adjustBalance({
        userId: user.id,
        amount: signedDelta,
        reason: reason.trim(),
        revealAdminIdentity,
        idempotencyKey: idempotencyKey.trim() || makeIdempotencyKey(user.id)
      });
      setLoading(false);

      if (res && res.success) {
        if (onSaved) onSaved(res.data || res);
        if (onClose) onClose();
      } else {
        setError(res?.message || 'Không thể điều chỉnh số dư ví.');
      }
    };

    return (
      <window.ModalBase
        title="Điều Chỉnh Số Dư Ví Người Dùng"
        subtitle={user ? `${user.email || user.username || user.id} (ID: ${user.id})` : 'Giao dịch nguyên tử ACID'}
        icon="wallet"
        iconColor="var(--apple-gold)"
        size="md"
        zIndex={10030}
        onClose={onClose}
        footer={
          <div className="admin-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Hủy Bỏ
            </button>
            <button
              type="button"
              className={`btn ${direction === 'DEBIT' ? 'btn-danger' : 'btn-primary'}`}
              onClick={handleSubmit}
              disabled={loading || !signedDelta || isInsufficient}
            >
              <window.Icon name="check" size={14} />
              <span>{loading ? 'Đang xử lý...' : 'Xác Nhận Điều Chỉnh'}</span>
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

          {/* Balance Before -> After Preview */}
          <div className="admin-balance-preview">
            <div className="admin-balance-col">
              <span className="admin-balance-lbl">Số Dư Hiện Tại</span>
              <span className="admin-balance-val">
                {balanceLoading
                  ? 'Đang tải...'
                  : (hasKnownBalance ? formatMoney(numericBalance, true) : 'Không rõ (chờ đồng bộ)')}
              </span>
            </div>
            <window.Icon name="arrow-right" size={18} color="var(--text-tertiary)" />
            <div className="admin-balance-col is-right">
              <span className="admin-balance-lbl">Số Dư Dự Kiến Sau Giao Dịch</span>
              <span className={`admin-balance-val ${isInsufficient ? 'is-negative' : (signedDelta > 0 ? 'is-positive' : (signedDelta < 0 ? 'is-negative' : ''))}`}>
                {balanceLoading
                  ? 'Đang tải...'
                  : (hasKnownBalance ? formatMoney(balanceAfter, true) : 'Không rõ (chờ đồng bộ)')}
              </span>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Loại Điều Chỉnh:</label>
              <select
                className="form-control"
                value={direction}
                onChange={(e) => setDirection(e.target.value)}
              >
                <option value="CREDIT">Cộng Tiền (+ ADMIN_CREDIT)</option>
                <option value="DEBIT">Trừ Tiền (- ADMIN_DEBIT)</option>
              </select>
            </div>
            <div className="form-group">
              <label>Số Tiền (VNĐ):</label>
              <input
                type="number"
                className="form-control"
                min="1"
                step="1000"
                placeholder="VD: 50000"
                value={rawAmount}
                onChange={(e) => setRawAmount(e.target.value)}
                autoFocus
              />
            </div>
          </div>

          <div className="form-group">
            <label>Lý Do Điều Chỉnh (Bắt Buộc):</label>
            <input
              type="text"
              className="form-control"
              placeholder="VD: Bồi hoàn sự cố bảo trì / Thu hồi giao dịch lỗi..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label>Khóa Idempotency (Chống Gửi Trùng):</label>
            <div className="rental-input-unit-row">
              <input
                type="text"
                className="form-control"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIdempotencyKey(makeIdempotencyKey(user?.id))}
                title="Tạo khóa mới"
              >
                <window.Icon name="refresh-cw" size={13} />
              </button>
            </div>
          </div>

          <div className="proxy-cfg-toggle-row">
            <input
              type="checkbox"
              id="revealAdminIdentityToggle"
              checked={revealAdminIdentity}
              onChange={(e) => setRevealAdminIdentity(e.target.checked)}
            />
            <label htmlFor="revealAdminIdentityToggle" className="proxy-cfg-toggle-text">
              <strong>Hiển thị danh tính Admin trong lịch sử giao dịch của User</strong>
              <span>Khi bật, người dùng sẽ thấy email quản trị viên thực hiện lệnh điều chỉnh này.</span>
            </label>
          </div>
        </form>
      </window.ModalBase>
    );
  }

  window.AdminAdjustBalanceModal = AdminAdjustBalanceModal;
})();
