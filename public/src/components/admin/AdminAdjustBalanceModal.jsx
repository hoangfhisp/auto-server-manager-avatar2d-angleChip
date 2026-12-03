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
    const [direction, setDirection] = useState('CREDIT');
    const [rawAmount, setRawAmount] = useState('');
    const [reason, setReason] = useState('');
    const [revealAdminIdentity, setRevealAdminIdentity] = useState(true);
    const [idempotencyKey, setIdempotencyKey] = useState(() => makeIdempotencyKey(user?.id));
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
      const nextInitial = user?.balance != null && !Number.isNaN(Number(user.balance))
        ? Number(user.balance)
        : null;
      setLiveBalance(nextInitial);
      setIdempotencyKey(makeIdempotencyKey(user?.id));

      if (!user?.id || !window.adminUserService || typeof window.adminUserService.getUserDetail !== 'function') {
        setBalanceLoading(false);
        return;
      }

      let cancelled = false;
      if (nextInitial === null) setBalanceLoading(true);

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

      return () => { cancelled = true; };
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
        setError('Vui lòng nhập lý do điều chỉnh ví.');
        return;
      }
      if (!window.adminLedgerService) {
        setError('Dịch vụ điều chỉnh ví chưa sẵn sàng.');
        return;
      }

      const executeAdjust = async () => {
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
          setError(res?.message || 'Không thể điều chỉnh ví.');
        }
      };

      const isDebit = direction === 'DEBIT';
      const userLabel = user.email || user.username || user.id;
      const absAmountText = formatMoney(Math.abs(signedDelta), true);
      const balanceLine = hasKnownBalance
        ? `Số dư: ${formatMoney(numericBalance, true)} → ${formatMoney(balanceAfter, true)}`
        : 'Số dư sau giao dịch sẽ được cập nhật trực tiếp';
      const confirmMsg = `Tài khoản: ${userLabel}\nThao tác: ${isDebit ? 'TRỪ TIỀN (-' : 'CỘNG TIỀN (+'}${absAmountText})\n${balanceLine}\nLý do: ${reason.trim()}`;

      if (window.showConfirm) {
        window.showConfirm(
          confirmMsg,
          executeAdjust,
          isDebit ? 'Xác Nhận Trừ Tiền Ví' : 'Xác Nhận Cộng Tiền Ví',
          isDebit ? 'danger' : 'warning',
          isDebit ? 'Xác Nhận Trừ Tiền' : 'Xác Nhận Cộng Tiền'
        );
      } else {
        executeAdjust();
      }
    };

    return (
      <window.ModalBase
        title="Điều Chỉnh Ví"
        subtitle={user ? `${user.email || user.username || user.id}` : 'Cộng / trừ số dư ví an toàn'}
        icon="wallet"
        iconColor="var(--apple-gold)"
        size="md"
        zIndex={10030}
        onClose={onClose}
        footer={
          <div className="admin-modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Hủy
            </button>
            <button
              type="button"
              className={`btn ${direction === 'DEBIT' ? 'btn-danger' : 'btn-primary'}`}
              onClick={handleSubmit}
              disabled={loading || !signedDelta || isInsufficient}
            >
              <window.Icon name="check" size={14} />
              <span>{loading ? 'Đang xử lý...' : 'Lưu Điều Chỉnh'}</span>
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

          <div className="admin-balance-preview">
            <div className="admin-balance-col">
              <span className="admin-balance-lbl">Số Dư Hiện Tại</span>
              <span className="admin-balance-val">
                {balanceLoading
                  ? 'Đang tải...'
                  : (hasKnownBalance ? formatMoney(numericBalance, true) : 'Chờ đồng bộ')}
              </span>
            </div>
            <window.Icon name="arrow-right" size={18} color="var(--text-tertiary)" />
            <div className="admin-balance-col is-right">
              <span className="admin-balance-lbl">Số Dư Sau Giao Dịch</span>
              <span className={`admin-balance-val ${isInsufficient ? 'is-negative' : (signedDelta > 0 ? 'is-positive' : (signedDelta < 0 ? 'is-negative' : ''))}`}>
                {balanceLoading
                  ? 'Đang tải...'
                  : (hasKnownBalance ? formatMoney(balanceAfter, true) : 'Chờ đồng bộ')}
              </span>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Thao Tác:</label>
              <window.CustomSelect
                value={direction}
                onChange={(val) => setDirection(val)}
                options={[
                  { value: 'CREDIT', label: '+ Cộng Tiền Vào Ví' },
                  { value: 'DEBIT', label: '- Trừ Tiền Khỏi Ví' }
                ]}
              />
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
            <label>Lý Do (Bắt Buộc):</label>
            <input
              type="text"
              className="form-control"
              placeholder="VD: Bồi hoàn bảo trì / Thu hồi giao dịch lỗi..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="proxy-cfg-toggle-row">
            <input
              type="checkbox"
              id="revealAdminIdentityToggle"
              checked={revealAdminIdentity}
              onChange={(e) => setRevealAdminIdentity(e.target.checked)}
            />
            <label htmlFor="revealAdminIdentityToggle" className="proxy-cfg-toggle-text">
              <strong>Hiện email Admin trong lịch sử giao dịch của khách</strong>
              <span>Tắt nếu muốn ghi nhận dưới dạng điều chỉnh từ hệ thống.</span>
            </label>
          </div>

          <div className="admin-advanced-box">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => setShowAdvanced((p) => !p)}
            >
              <window.Icon name={showAdvanced ? 'chevron-up' : 'chevron-down'} size={13} />
              <span>Tùy chọn nâng cao (Chống gửi trùng)</span>
            </button>
            {window.InfoTooltip && (
              <window.InfoTooltip
                title="Khóa Chống Gửi Trùng (Idempotency)"
                text="Hệ thống tự sinh mã duy nhất mỗi lần mở hộp thoại. Nếu mạng lag khiến lệnh gửi đi 2 lần cùng một mã, tiền sẽ chỉ cộng/trừ đúng 1 lần duy nhất."
              />
            )}
          </div>

          {showAdvanced && (
            <div className="form-group">
              <label>Mã Chống Gửi Trùng (Tự Động):</label>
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
                  title="Sinh mã mới"
                >
                  <window.Icon name="refresh-cw" size={13} />
                </button>
              </div>
            </div>
          )}
        </form>
      </window.ModalBase>
    );
  }

  window.AdminAdjustBalanceModal = AdminAdjustBalanceModal;
})();
