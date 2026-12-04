/**
 * RentalSetupModal Component (Presentation Layer / Modals)
 * Porsche & Apple Minimalist Liquid Glass Rental Configuration:
 * - Unified single screen for targetCoins + upDays
 * - Footer: [Hủy] — [Reset] — [Lưu Cài Đặt]
 */
const { useState: useRentalState } = React;

window.RentalSetupModal = function RentalSetupModal({
  account,
  onClose,
  onAccountUpdated
}) {
  if (!account) return null;

  const [targetCoinsInput, setTargetCoinsInput] = useRentalState(account.targetCoins ? String(account.targetCoins) : '');
  const [upDaysInput, setUpDaysInput] = useRentalState(account.upDays ? String(account.upDays) : '');
  const [isSubmitting, setIsSubmitting] = useRentalState(false);
  const [isResetting, setIsResetting] = useRentalState(false);
  const [feedback, setFeedback] = useRentalState(null);
  const [fieldErrors, setFieldErrors] = useRentalState({});

  const clearFieldError = (f) => {
    setFieldErrors((prev) => {
      if (!prev || !prev[f]) return prev;
      const next = { ...prev };
      delete next[f];
      return next;
    });
  };

  const showFeedback = (msg, type = 'success') => {
    setFeedback({ msg, type });
    setTimeout(() => setFeedback(null), 3500);
  };

  const { formatNumber } = window.formatters;

  const handleSaveSetup = async (e) => {
    if (e) e.preventDefault();
    const coinsVal = targetCoinsInput === '' ? 0 : Number(targetCoinsInput);
    const daysVal = upDaysInput === '' ? 0 : Number(upDaysInput);

    const nextErrors = {};
    if (Number.isNaN(coinsVal) || coinsVal < 0 || !Number.isInteger(coinsVal)) {
      nextErrors.targetCoins = 'Số xu mục tiêu phải là số nguyên >= 0!';
    }
    if (Number.isNaN(daysVal) || daysVal < 0 || !Number.isInteger(daysVal)) {
      nextErrors.upDays = 'Số ngày up phải là số nguyên >= 0!';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});

    try {
      setIsSubmitting(true);
      const res = await window.ApiClient.updateAccountSetup(account.id, {
        targetCoins: coinsVal,
        upDays: daysVal
      });
      if (res && res.success) {
        if (onAccountUpdated) onAccountUpdated();
        if (onClose) onClose();
      } else if (res?.errors && typeof res.errors === 'object') {
        setFieldErrors(res.errors);
      } else {
        showFeedback(res?.message || 'Lỗi lưu cài đặt Úp Thuê', 'error');
      }
    } catch (err) {
      showFeedback('Lỗi: ' + err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetClick = () => {
    const executeReset = async () => {
      try {
        setIsSubmitting(true);
        setIsResetting(true);
        const res = await window.ApiClient.resetAccountData(account.id);
        if (res && res.success) {
          if (window.showAlert) {
            window.showAlert('Đã đặt lại dữ liệu Up Thuê thành công!', 'Thành Công', 'success');
          }
          if (onAccountUpdated) onAccountUpdated();
          if (onClose) onClose();
        } else {
          showFeedback(res?.message || 'Lỗi reset dữ liệu', 'error');
        }
      } catch (err) {
        showFeedback('Lỗi: ' + err.message, 'error');
      } finally {
        setIsResetting(false);
        setIsSubmitting(false);
      }
    };

    const msg = `Xác nhận reset số liệu úp thuê của [${account.username}]?\nThao tác này sẽ đặt lại ngày bắt đầu về hôm nay, cập nhật mốc xu ban đầu theo số dư hiện tại và đưa số xu đã cày / số tim thu hoạch về 0.`;
    if (window.showConfirm) {
      window.showConfirm(msg, executeReset, 'Xác Nhận Reset Dữ Liệu Úp Thuê', 'danger', 'Xác Nhận Reset');
    } else {
      executeReset();
    }
  };

  return (
    <window.ModalBase
      title={`Cài Đặt Úp Thuê: ${account.username}`}
      subtitle={`Máy chủ ${account.serverName || 'Hoàn Mỹ'} • Mục tiêu xu & thời hạn ngày up`}
      icon="dollar-sign"
      iconColor="var(--apple-green)"
      size="sm"
      onClose={onClose}
      footer={
        <div className="rental-setup-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Hủy
          </button>
          <div className="rental-setup-footer-right">
            <button type="button" className="btn btn-danger" onClick={handleResetClick} disabled={isSubmitting}>
              <window.Icon name="refresh" size={14} />
              <span>{isResetting ? 'Đang reset...' : 'Reset'}</span>
            </button>
            <button type="submit" form="rental-setup-form" className="btn btn-primary" disabled={isSubmitting}>
              <window.Icon name="check" size={14} />
              <span>{isSubmitting && !isResetting ? 'Đang lưu...' : 'Lưu Cài Đặt'}</span>
            </button>
          </div>
        </div>
      }
    >
      {feedback && (
        <div className={`alert alert-${feedback.type === 'error' ? 'danger' : 'success'} rental-setup-alert`}>
          {feedback.msg}
        </div>
      )}

      <form id="rental-setup-form" onSubmit={handleSaveSetup} className="modal-form-stack">
        <div className="form-group">
          <label>Số xu mục tiêu cần up:</label>
          <input
            type="number"
            className={`form-control ${fieldErrors.targetCoins ? 'input-error' : ''}`}
            placeholder="Nhập số xu (VD: 5000000)"
            value={targetCoinsInput}
            onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
            onChange={(e) => {
              setTargetCoinsInput(e.target.value);
              clearFieldError('targetCoins');
            }}
            min="0"
            step="1000"
            autoFocus
          />
          {fieldErrors.targetCoins && (
            <div className="field-error-msg">
              <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
              <span>{fieldErrors.targetCoins}</span>
            </div>
          )}
          <small className="form-helper-blue">
            {Number(targetCoinsInput) > 0 ? `Đang đặt: ${formatNumber(targetCoinsInput)} Xu` : 'Đặt 0 để không giới hạn xu'}
          </small>
        </div>

        <div className="form-group">
          <label>Số ngày up (Thời hạn):</label>
          <input
            type="number"
            className={`form-control ${fieldErrors.upDays ? 'input-error' : ''}`}
            placeholder="Nhập số ngày (VD: 30)"
            value={upDaysInput}
            onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
            onChange={(e) => {
              setUpDaysInput(e.target.value);
              clearFieldError('upDays');
            }}
            min="0"
          />
          {fieldErrors.upDays && (
            <div className="field-error-msg">
              <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
              <span>{fieldErrors.upDays}</span>
            </div>
          )}
          <small className="form-helper-blue">
            {Number(upDaysInput) > 0 ? `Thời hạn: ${upDaysInput} ngày` : 'Thời hạn: Vĩnh viễn (0)'}
          </small>
        </div>
      </form>
    </window.ModalBase>
  );
};
