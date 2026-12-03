/**
 * SellOreSetupModal Component (Presentation Layer / Modals)
 * Porsche & Apple Minimalist Liquid Glass Auto Bán Đá (Sell Ore / Jewel)
 */
const { useState: useSellOreState } = React;

window.SellOreSetupModal = function SellOreSetupModal({
  account,
  allAccounts = [],
  accounts = [],
  onClose,
  onAccountUpdated
}) {
  if (!account) return null;

  const defaultSellOre = {
    sellIntervalMinutes: 15,
    delayMs: 100,
    zoneFrom: 20,
    zoneTo: 79,
    resetTimeOnNhb: true,
    resetTimeOnKcx: false,
    dropNhbIfFailed: true,
    dropKcxIfFailed: true
  };

  const [sellOreState, setSellOreState] = useSellOreState({
    ...defaultSellOre,
    ...(account.sellOreSettings || {})
  });

  const currentUser = window.ApiClient?.getCurrentUser ? window.ApiClient.getCurrentUser() : null;
  const isAdmin = currentUser && String(currentUser.role || '').toLowerCase() === 'admin';

  const accountList = (allAccounts && allAccounts.length > 0) ? allAccounts : (accounts || []);
  const otherAccounts = accountList
    .filter(a => a && a.id !== account.id)
    .filter(a => {
      if (isAdmin && !account.isUserView) return true;
      if (account.userId && a.userId) return a.userId === account.userId;
      return true;
    });
  const [copyFromId, setCopyFromId] = useSellOreState(otherAccounts.length > 0 ? otherAccounts[0].id : '');

  React.useEffect(() => {
    if (otherAccounts.length > 0) {
      if (!copyFromId || !otherAccounts.some(a => a.id === copyFromId)) {
        setCopyFromId(otherAccounts[0].id);
      }
    } else {
      setCopyFromId('');
    }
  }, [allAccounts, accounts, account.id]);

  const [isSubmitting, setIsSubmitting] = useSellOreState(false);
  const [feedback, setFeedback] = useSellOreState(null);

  const showFeedback = (msg, type = 'success') => {
    setFeedback({ msg, type });
    setTimeout(() => setFeedback(null), 3500);
  };

  const handleSaveSellOre = async (e) => {
    if (e) e.preventDefault();
    try {
      setIsSubmitting(true);
      const payload = {
        sellOreSettings: {
          sellIntervalMinutes: Math.max(1, parseInt(sellOreState.sellIntervalMinutes, 10) || 15),
          delayMs: Math.max(1, parseInt(sellOreState.delayMs, 10) || 100),
          zoneFrom: Math.max(0, parseInt(sellOreState.zoneFrom, 10) || 20),
          zoneTo: Math.max(0, parseInt(sellOreState.zoneTo, 10) || 79),
          resetTimeOnNhb: Boolean(sellOreState.resetTimeOnNhb),
          resetTimeOnKcx: Boolean(sellOreState.resetTimeOnKcx),
          dropNhbIfFailed: Boolean(sellOreState.dropNhbIfFailed),
          dropKcxIfFailed: Boolean(sellOreState.dropKcxIfFailed)
        }
      };

      const res = await window.ApiClient.updateAccountSetup(account.id, payload);
      if (res.success) {
        if (res.account && res.account.sellOreSettings) {
          setSellOreState({
            ...defaultSellOre,
            ...res.account.sellOreSettings
          });
        }
        if (onAccountUpdated) onAccountUpdated();
        if (onClose) onClose();
      } else {
        showFeedback(res.message || 'Lỗi lưu cài đặt Auto Bán Đá', 'error');
      }
    } catch (err) {
      showFeedback('Lỗi: ' + err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyFromOther = () => {
    if (!copyFromId) return;
    const sourceAcc = accountList.find(a => a.id === copyFromId);
    if (sourceAcc && sourceAcc.sellOreSettings) {
      setSellOreState({ ...defaultSellOre, ...sourceAcc.sellOreSettings });
      showFeedback(`Đã sao chép cấu hình Auto Bán Đá từ [${sourceAcc.username}]!`, 'success');
    } else if (sourceAcc) {
      setSellOreState({ ...defaultSellOre });
      showFeedback(`Đã nạp cấu hình mặc định từ [${sourceAcc.username}]!`, 'success');
    }
  };

  return (
    <window.ModalBase
      title={`Cài Đặt Auto Bán đá: ${account.username}`}
      subtitle={`Máy chủ ${account.serverName || 'Hoàn Mỹ'} • Tùy chỉnh khu vực bán, thời gian & xử lý khoáng sản`}
      icon="hard-drive"
      iconColor="var(--apple-orange)"
      size="md"
      onClose={onClose}
      footer={
        <div className="modal-actions-between">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Đóng
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isSubmitting}
            onClick={handleSaveSellOre}
          >
            <window.Icon name="check" size={14} />
            {isSubmitting ? 'Đang lưu...' : 'Lưu Cài Đặt Bán Đá'}
          </button>
        </div>
      }
    >
      {/* Feedback Alert */}
      {feedback && (
        <div className={`alert alert-${feedback.type === 'error' ? 'danger' : 'success'}`}>
          {feedback.msg}
        </div>
      )}

      <form onSubmit={handleSaveSellOre} className="modal-form-stack">
        {/* Toolbar: Copy from other */}
        {otherAccounts.length > 0 && (
          <div className="farm-copy-bar">
            <div style={{ fontSize: '0.82rem', color: 'var(--apple-orange)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <window.Icon name="copy" size={14} />
              <strong>Sao Chép Cài Đặt Từ Nick Khác:</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, justifyContent: 'flex-end', minWidth: '240px' }}>
              <div style={{ flex: 1, maxWidth: '240px' }}>
                <window.CustomSelect
                  compact={true}
                  value={copyFromId}
                  onChange={(val) => setCopyFromId(val)}
                  options={otherAccounts.map(a => ({
                    value: a.id,
                    label: `${a.username} (${a.serverName || 'Hoàn Mỹ'})`
                  }))}
                />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleCopyFromOther}
                title="Sao chép cài đặt"
              >
                <window.Icon name="download" size={12} /> Sao Chép
              </button>
            </div>
          </div>
        )}

        {/* Section 1: Thời Gian & Quãng Nghỉ */}
        <div className="farm-section-card">
          <div className="farm-sec-header">
            <window.Icon name="clock" size={14} /> 1. Thời Gian Bán & Quãng Nghỉ
          </div>
          <div className="form-grid-2col">
            <div className="form-group" style={{ margin: 0 }}>
              <label>Thời gian bán (phút):</label>
              <input
                type="number"
                min="1"
                max="720"
                className="form-control"
                value={sellOreState.sellIntervalMinutes}
                onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
                onChange={(e) => setSellOreState({ ...sellOreState, sellIntervalMinutes: e.target.value })}
              />
              <small className="form-helper-text">
                Mặc định: 15 phút
              </small>
            </div>

            <div className="form-group" style={{ margin: 0 }}>
              <label>Quãng nghỉ (ms):</label>
              <input
                type="number"
                min="10"
                max="10000"
                step="10"
                className="form-control"
                value={sellOreState.delayMs}
                onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
                onChange={(e) => setSellOreState({ ...sellOreState, delayMs: e.target.value })}
              />
              <small className="form-helper-text">
                Mặc định: 100ms
              </small>
            </div>
          </div>
        </div>

        {/* Section 2: Khu Vực Bán Đá */}
        <div className="farm-section-card">
          <div className="farm-sec-header">
            <window.Icon name="map-pin" size={14} /> 2. Khu Vực Bán Đá (Thợ Kim Hoàn)
          </div>
          <div className="form-grid-2col">
            <div className="form-group" style={{ margin: 0 }}>
              <label>Khu bán từ khu:</label>
              <input
                type="number"
                min="0"
                max="200"
                className="form-control"
                value={sellOreState.zoneFrom}
                onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
                onChange={(e) => setSellOreState({ ...sellOreState, zoneFrom: e.target.value })}
              />
              <small className="form-helper-text">
                Mặc định: Khu 20
              </small>
            </div>

            <div className="form-group" style={{ margin: 0 }}>
              <label>Đến khu:</label>
              <input
                type="number"
                min="0"
                max="200"
                className="form-control"
                value={sellOreState.zoneTo}
                onFocus={(e) => { if (e.target.value === '0') e.target.select(); }}
                onChange={(e) => setSellOreState({ ...sellOreState, zoneTo: e.target.value })}
              />
              <small className="form-helper-text">
                Mặc định: Khu 79
              </small>
            </div>
          </div>
        </div>

        {/* Section 3: Tùy Chọn Bán & Reset Time */}
        <div className="farm-section-card">
          <div className="farm-sec-header">
            <window.Icon name="zap" size={14} /> 3. Tùy Chọn Bán & Reset Thời Gian
          </div>
          <div className="farm-checkboxes-grid">
            <label className="farm-checkbox-item">
              <input
                type="checkbox"
                checked={sellOreState.resetTimeOnNhb}
                onChange={(e) => setSellOreState({ ...sellOreState, resetTimeOnNhb: e.target.checked })}
              />
              <span>Reset time khi bán được NHB</span>
            </label>

            <label className="farm-checkbox-item">
              <input
                type="checkbox"
                checked={sellOreState.resetTimeOnKcx}
                onChange={(e) => setSellOreState({ ...sellOreState, resetTimeOnKcx: e.target.checked })}
              />
              <span>Reset time khi bán được KCX</span>
            </label>

            <label className="farm-checkbox-item">
              <input
                type="checkbox"
                checked={sellOreState.dropNhbIfFailed}
                onChange={(e) => setSellOreState({ ...sellOreState, dropNhbIfFailed: e.target.checked })}
              />
              <span>Bỏ NHB nếu không bán được</span>
            </label>

            <label className="farm-checkbox-item">
              <input
                type="checkbox"
                checked={sellOreState.dropKcxIfFailed}
                onChange={(e) => setSellOreState({ ...sellOreState, dropKcxIfFailed: e.target.checked })}
              />
              <span>Bỏ KCX nếu không bán được</span>
            </label>
          </div>
        </div>
      </form>
    </window.ModalBase>
  );
};
