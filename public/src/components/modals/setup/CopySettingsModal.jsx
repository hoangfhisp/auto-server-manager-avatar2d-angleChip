/**
 * CopySettingsModal Component (Presentation Layer / Modals)
 * Centralized modal to copy allowed setup configurations from another account.
 */
window.CopySettingsModal = function CopySettingsModal({
  account,
  allAccounts = [],
  accounts = [],
  files = [],
  activeFile = null,
  onClose,
  onAccountUpdated
}) {
  if (!account) return null;

  const { useState, useEffect, useMemo } = React;
  const { formatNumber } = window.formatters;

  const DEFAULT_FARM = {
    mode: 0,
    animal: 3,
    fish: 2,
    harvestHearts: true,
    dailyAttendance: true,
    deliverOrders: true,
    hatchDragon: true,
    trainDragon: true,
    noBuyWithGold: true,
    buyMilkWithGold: false,
    upgradeStarfruit: true,
    feedBaby: false,
    upgradeBaby: false,
    maxStarfruitLevel: 10,
    sellProducts: '-1',
    sellThreshold: 100,
    sellQuantity: 50,
    backupSeeds: '',
    replaceSeedThreshold: 0,
    backupDishes: ''
  };

  const DEFAULT_FISH = {
    mapType: 0,
    rodType: 0,
    sellFishType: 0,
    autoBuyTicket: true,
    backToFarm: true,
    farmIntervalMinutes: 30,
    harvestOnTime: true,
    sellKcx: false,
    sellKcxThreshold: 5,
    excludeFish: ''
  };

  const DEFAULT_DIAMOND = {
    sellOreOnFull: true,
    autoFarm: true,
    autoDropKcx: false,
    autoDropNhb: false,
    farmIntervalMinutes: 60,
    harvestOnTime: true,
    priorityOrder: 6
  };

  const DEFAULT_SELL_ORE = {
    sellIntervalMinutes: 15,
    delayMs: 100,
    zoneFrom: 20,
    zoneTo: 79,
    resetTimeOnNhb: true,
    resetTimeOnKcx: false,
    dropNhbIfFailed: true,
    dropKcxIfFailed: true
  };

  const currentUser = window.ApiClient?.getCurrentUser ? window.ApiClient.getCurrentUser() : null;
  const isAdmin = currentUser && String(currentUser.role || '').toLowerCase() === 'admin';

  const accountList = (allAccounts && allAccounts.length > 0) ? allAccounts : (accounts || []);
  const otherAccounts = useMemo(() => {
    return accountList
      .filter((a) => a && a.id !== account.id)
      .filter((a) => {
        if (isAdmin && !account.isUserView) return true;
        if (account.userId && a.userId) return a.userId === account.userId;
        return true;
      });
  }, [accountList, account.id, account.isUserView, account.userId, isAdmin]);

  const [copyFromId, setCopyFromId] = useState(() => (otherAccounts.length > 0 ? otherAccounts[0].id : ''));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (otherAccounts.length > 0) {
      if (!copyFromId || !otherAccounts.some((a) => a.id === copyFromId)) {
        setCopyFromId(otherAccounts[0].id);
      }
    } else if (copyFromId) {
      setCopyFromId('');
    }
  }, [otherAccounts, copyFromId]);

  const availableOptions = useMemo(() => {
    const file = (files || []).find((f) => f.id === account.fileId) || activeFile;
    const modType = String(
      file?.modType || ((file?.gameJar && file.gameJar.toLowerCase().includes('fish')) ? 'fish' : 'upxu')
    ).toLowerCase();
    const isFishMod = modType === 'fish';

    let planFeatures = null;
    if (account.rentalPlan) {
      if (account.allowedFeatures && Array.isArray(account.allowedFeatures)) {
        planFeatures = account.allowedFeatures;
      } else if (account.rentalPlan === 'FULL') {
        planFeatures = ['farm', 'fish', 'diamond', 'sellOre', 'upThue'];
      } else if (account.rentalPlan === 'FISH') {
        planFeatures = ['fish', 'upThue'];
      } else {
        planFeatures = ['farm', 'upThue'];
      }
    }

    const canUse = (feat) => !planFeatures || planFeatures.includes(feat);
    const allowUpThue = canUse('upThue');
    const allowFarm = canUse('farm');
    const allowFish = account.rentalPlan ? canUse('fish') : (canUse('fish') && (modType === 'chipmix' || isFishMod));
    const allowDiamond = account.rentalPlan ? canUse('diamond') : (canUse('diamond') && (modType === 'chipmix' || !isFishMod));
    const allowSellOre = canUse('sellOre');

    const opts = [];
    if (allowUpThue) {
      opts.push({
        key: 'upThue',
        label: 'Cài Đặt Úp Thuê',
        desc: 'Số xu mục tiêu & thời hạn ngày up',
        icon: 'coins',
        color: 'var(--apple-green)'
      });
    }
    if (allowFarm) {
      opts.push({
        key: 'farm',
        label: 'Cài Đặt Auto Farm',
        desc: 'Cơ chế nông trại, vật nuôi, bán nông sản, dự bị',
        icon: 'sprout',
        color: 'var(--apple-green)'
      });
    }
    if (allowFish) {
      opts.push({
        key: 'fish',
        label: 'Cài Đặt Auto Câu cá',
        desc: 'Bản đồ câu, cần câu, tự về farm & bán KCX',
        icon: 'fish',
        color: 'var(--apple-blue)'
      });
    }
    if (allowDiamond) {
      opts.push({
        key: 'diamond',
        label: 'Cài Đặt Auto KC',
        desc: 'Đào khoáng sản, ưu tiên màu & tự về farm',
        icon: 'gem',
        color: 'var(--apple-purple)'
      });
    }
    if (allowSellOre) {
      opts.push({
        key: 'sellOre',
        label: 'Cài Đặt Auto Bán đá',
        desc: 'Khu vực bán, thời gian nghỉ & xử lý NHB/KCX',
        icon: 'rock',
        color: 'var(--apple-orange)'
      });
    }
    return opts;
  }, [account.fileId, account.rentalPlan, account.allowedFeatures, files, activeFile]);

  const [selectedKeys, setSelectedKeys] = useState(() => availableOptions.map((o) => o.key));

  useEffect(() => {
    const allowedSet = new Set(availableOptions.map((o) => o.key));
    setSelectedKeys((prev) => {
      const filtered = prev.filter((k) => allowedSet.has(k));
      return filtered.length > 0 ? filtered : availableOptions.map((o) => o.key);
    });
  }, [availableOptions]);

  const sourceAcc = useMemo(() => {
    return otherAccounts.find((a) => a.id === copyFromId) || null;
  }, [otherAccounts, copyFromId]);

  const toggleKey = (key) => {
    setSelectedKeys((prev) => (
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    ));
  };

  const allSelected = availableOptions.length > 0 && selectedKeys.length === availableOptions.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedKeys([]);
    } else {
      setSelectedKeys(availableOptions.map((o) => o.key));
    }
  };

  const getSourceStatusText = (key) => {
    if (!sourceAcc) return '';
    if (key === 'upThue') {
      return `${formatNumber(sourceAcc.targetCoins || 0)} Xu • ${sourceAcc.upDays || 0} ngày`;
    }
    const fieldMap = {
      farm: 'farmSettings',
      fish: 'fishSettings',
      diamond: 'diamondSettings',
      sellOre: 'sellOreSettings'
    };
    const obj = sourceAcc[fieldMap[key]];
    const hasCustom = obj && typeof obj === 'object' && Object.keys(obj).length > 0;
    return hasCustom ? 'Đã tùy chỉnh' : 'Mặc định';
  };

  const handleCopyAndSave = () => {
    setFeedback(null);
    if (!sourceAcc) {
      setFeedback({ msg: 'Vui lòng chọn tài khoản nguồn để sao chép.', type: 'error' });
      return;
    }
    if (selectedKeys.length === 0) {
      setFeedback({ msg: 'Vui lòng chọn ít nhất 1 mục cài đặt để sao chép.', type: 'error' });
      return;
    }

    const payload = {};
    if (selectedKeys.includes('upThue')) {
      payload.targetCoins = Math.max(0, Number(sourceAcc.targetCoins || 0));
      payload.upDays = Math.max(0, Number(sourceAcc.upDays || 0));
    }
    if (selectedKeys.includes('farm')) {
      payload.farmSettings = { ...DEFAULT_FARM, ...(sourceAcc.farmSettings || {}) };
    }
    if (selectedKeys.includes('fish')) {
      payload.fishSettings = { ...DEFAULT_FISH, ...(sourceAcc.fishSettings || {}) };
    }
    if (selectedKeys.includes('diamond')) {
      payload.diamondSettings = { ...DEFAULT_DIAMOND, ...(sourceAcc.diamondSettings || {}) };
    }
    if (selectedKeys.includes('sellOre')) {
      payload.sellOreSettings = { ...DEFAULT_SELL_ORE, ...(sourceAcc.sellOreSettings || {}) };
    }

    const executeSave = async () => {
      try {
        setIsSubmitting(true);
        const res = await window.ApiClient.updateAccountSetup(account.id, payload);
        if (res && res.success) {
          if (window.showAlert) {
            window.showAlert(
              `Đã sao chép ${selectedKeys.length} mục cài đặt từ [${sourceAcc.username}] sang [${account.username}]!`,
              'Sao Chép Thành Công',
              'success'
            );
          }
          if (onAccountUpdated) onAccountUpdated();
          if (onClose) onClose();
        } else {
          setFeedback({ msg: res?.message || 'Không thể sao chép cài đặt.', type: 'error' });
        }
      } catch (err) {
        setFeedback({ msg: 'Lỗi: ' + err.message, type: 'error' });
      } finally {
        setIsSubmitting(false);
      }
    };

    const selectedLabels = availableOptions
      .filter((o) => selectedKeys.includes(o.key))
      .map((o) => `• ${o.label}`)
      .join('\n');
    const confirmMsg = `Sao chép cài đặt từ [${sourceAcc.username}] sang [${account.username}]?\n${selectedLabels}`;

    if (window.showConfirm) {
      window.showConfirm(
        confirmMsg,
        executeSave,
        'Xác Nhận Sao Chép Cài Đặt',
        'warning',
        'Sao Chép & Lưu'
      );
    } else {
      executeSave();
    }
  };

  return (
    <window.ModalBase
      title={`Sao Chép Cài Đặt: ${account.username}`}
      subtitle={`Máy chủ ${account.serverName || 'Hoàn Mỹ'}${account.rentalPlan ? ` • Gói ${account.rentalPlanName || account.rentalPlan}` : ' • Nick Nội Bộ'}`}
      icon="copy"
      iconColor="var(--apple-blue)"
      size="md"
      onClose={onClose}
      footer={
        <div className="copy-settings-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Đóng
          </button>
          {otherAccounts.length > 0 && availableOptions.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSubmitting || !sourceAcc || selectedKeys.length === 0}
              onClick={handleCopyAndSave}
            >
              <window.Icon name="copy" size={14} />
              <span>{isSubmitting ? 'Đang sao chép...' : 'Sao Chép & Lưu'}</span>
            </button>
          )}
        </div>
      }
    >
      {feedback && (
        <div className={`alert alert-${feedback.type === 'error' ? 'danger' : 'success'} copy-settings-alert`}>
          {feedback.msg}
        </div>
      )}

      {otherAccounts.length === 0 ? (
        <div className="copy-settings-empty">
          <window.Icon name="users" size={28} color="var(--text-tertiary)" />
          <strong>Chưa có tài khoản khác để sao chép</strong>
          <span>Cần ít nhất 2 tài khoản trong phạm vi quản lý để sao chép cấu hình.</span>
        </div>
      ) : (
        <div className="copy-settings-stack">
          <div className="form-group">
            <label>Chọn tài khoản nguồn để sao chép:</label>
            <window.CustomSelect
              value={copyFromId}
              onChange={(val) => setCopyFromId(val)}
              options={otherAccounts.map((a) => ({
                value: a.id,
                label: `${a.username || a.id} (${a.serverName || 'Hoàn Mỹ'}${a.rentalPlan ? ` • ${a.rentalPlan}` : ''})`
              }))}
            />
          </div>

          <div className="copy-settings-section">
            <div className="copy-settings-list-header">
              <span>Chọn cài đặt cần sao chép ({selectedKeys.length}/{availableOptions.length}):</span>
              {availableOptions.length > 1 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-xs copy-settings-toggle-all"
                  onClick={handleToggleAll}
                >
                  {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                </button>
              )}
            </div>

            <div className="copy-settings-list">
              {availableOptions.map((opt) => {
                const isChecked = selectedKeys.includes(opt.key);
                const statusText = getSourceStatusText(opt.key);
                const isCustomized = statusText !== 'Mặc định';
                return (
                  <label
                    key={opt.key}
                    className={`copy-settings-item ${isChecked ? 'is-checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleKey(opt.key)}
                    />
                    <div className="copy-settings-item-icon">
                      <window.Icon name={opt.icon} size={16} color={opt.color} />
                    </div>
                    <div className="copy-settings-item-body">
                      <div className="copy-settings-item-top">
                        <strong>{opt.label}</strong>
                        {statusText && (
                          <span className={`copy-settings-status-pill ${isCustomized ? 'is-custom' : ''}`}>
                            {statusText}
                          </span>
                        )}
                      </div>
                      <span className="copy-settings-item-desc">{opt.desc}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </window.ModalBase>
  );
};
