/**
 * SettingsModal Component (Presentation Layer / Modals)
 * Porsche & Apple Precision System Configuration (Theme, App ID, Port, RMS, RAM, JAR, Auto, Password)
 */
const { useState: useSettingsModalState } = React;

window.SettingsModal = function SettingsModal({ config, theme = 'dark', setTheme, onClose, onSaved }) {
  const [appId, setAppId] = useSettingsModalState(config?.appId || 'avatar_main');
  const [port, setPort] = useSettingsModalState(config?.port || 3001);
  const [rmsMode, setRmsMode] = useSettingsModalState(config?.rmsMode || 'file');
  const [maxMemory, setMaxMemory] = useSettingsModalState(config?.maxMemoryMb || 256);
  const [maxUploadJarSize, setMaxUploadJarSize] = useSettingsModalState(config?.maxUploadJarSizeMb || 10);
  const [autoRestart, setAutoRestart] = useSettingsModalState(Boolean(config?.autoRestart));
  const [autoStart, setAutoStart] = useSettingsModalState(Boolean(config?.autoStart));
  const [password, setPassword] = useSettingsModalState('');
  const [showPassword, setShowPassword] = useSettingsModalState(false);
  const [selectedTheme, setSelectedTheme] = useSettingsModalState(theme || 'dark');
  const [fieldErrors, setFieldErrors] = useSettingsModalState({});

  const clearFieldError = (f) => {
    setFieldErrors(prev => {
      if (!prev || !prev[f]) return prev;
      const next = { ...prev };
      delete next[f];
      return next;
    });
  };

  const handleThemeChange = (newTheme) => {
    setSelectedTheme(newTheme);
    if (setTheme) {
      setTheme(newTheme);
    }
  };

  const handleSubmitSystem = async (e) => {
    e.preventDefault();

    const feErrors = {};
    const portNum = parseInt(port, 10);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      feErrors.port = `Cổng Port [${port || ''}] không hợp lệ (1 - 65535)!`;
    }
    const memNum = parseInt(maxMemory, 10);
    const uploadNum = parseInt(maxUploadJarSize, 10);
    if (isNaN(uploadNum) || uploadNum < 1 || uploadNum > 500) {
      feErrors.maxUploadJarSize = 'Giới hạn dung lượng tải lên JAR phải từ 1MB đến 500MB!';
    }

    if (Object.keys(feErrors).length > 0) {
      setFieldErrors(feErrors);
      return;
    }

    setFieldErrors({});

    const payload = {
      appId: appId.trim(),
      port: portNum || 3001,
      rmsMode,
      maxMemoryMb: memNum || 512,
      maxUploadJarSizeMb: uploadNum || 10,
      autoRestart,
      autoStart
    };

    if (password) {
      payload.password = password;
    }

    try {
      const data = await window.ApiClient.saveConfig(payload);
      if (data.success) {
        onSaved(password);
      } else {
        if (data.errors && typeof data.errors === 'object') {
          setFieldErrors(data.errors);
        } else {
          setFieldErrors({ appId: data.message || 'Lỗi lưu cấu hình' });
        }
      }
    } catch (err) {
      setFieldErrors({ appId: 'Lỗi hệ thống: ' + err.message });
    }
  };

  const jarError = fieldErrors.maxUploadJarSize || fieldErrors.maxUploadJarSizeMb;

  return (
    <window.ModalBase
      title="Cài Đặt Hệ Thống"
      subtitle="Quản trị cấu hình server, bộ nhớ, RMS, giao diện và bảo mật"
      icon="settings"
      iconColor="var(--apple-blue)"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Đóng</button>
          <button type="button" className="btn btn-primary" onClick={handleSubmitSystem}>
            <window.Icon name="check" size={14} /> Lưu Cài Đặt Hệ Thống
          </button>
        </>
      }
    >
      <form onSubmit={handleSubmitSystem} className="modal-form-stack">
        {/* Theme Selector */}
        <div className="form-group farm-section-card settings-theme-card">
          <label className="settings-theme-label">
            <window.Icon name="sun" size={14} color="var(--apple-blue)" />
            <span>Chế Độ Giao Diện (Theme):</span>
          </label>
          <div className="segmented-control settings-theme-segmented">
            <button
              type="button"
              className={`btn ${selectedTheme === 'dark' ? 'active btn-primary' : ''}`}
              onClick={() => handleThemeChange('dark')}
            >
              <window.Icon name="moon" size={14} /> Chế Độ Tối (Dark)
            </button>
            <button
              type="button"
              className={`btn ${selectedTheme === 'light' ? 'active btn-primary' : ''}`}
              onClick={() => handleThemeChange('light')}
            >
              <window.Icon name="sun" size={14} /> Chế Độ Sáng (Light)
            </button>
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label>Tên Hồ Sơ / App ID (Lưu RMS):</label>
            <input
              type="text"
              className={`form-control ${fieldErrors.appId ? 'input-error' : ''}`}
              value={appId}
              onChange={e => {
                setAppId(e.target.value);
                clearFieldError('appId');
              }}
            />
            {fieldErrors.appId && (
              <div className="field-error-msg">
                <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
                <span>{fieldErrors.appId}</span>
              </div>
            )}
          </div>
          <div className="form-group">
            <label>Cổng Port Web Dashboard:</label>
            <input
              type="number"
              className={`form-control ${fieldErrors.port ? 'input-error' : ''}`}
              value={port}
              onChange={e => {
                setPort(e.target.value);
                clearFieldError('port');
              }}
              min="1"
              max="65535"
              placeholder="3001"
            />
            {fieldErrors.port && (
              <div className="field-error-msg">
                <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
                <span>{fieldErrors.port}</span>
              </div>
            )}
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label>Chế độ lưu RMS:</label>
            <window.CustomSelect
              value={rmsMode}
              onChange={(val) => setRmsMode(val)}
              options={[
                { value: 'file', label: 'Lưu vào File (Khuyên dùng để giữ nick)' },
                { value: 'memory', label: 'Lưu vào RAM (Xóa khi tắt bot)' }
              ]}
            />
          </div>
          <div className="form-group">
            <label>Giới hạn RAM (MB):</label>
            <input
              type="number"
              className={`form-control ${fieldErrors.maxMemory ? 'input-error' : ''}`}
              value={maxMemory}
              onChange={e => {
                setMaxMemory(e.target.value);
                clearFieldError('maxMemory');
              }}
              min="64"
              max="8192"
            />
            {fieldErrors.maxMemory && (
              <div className="field-error-msg">
                <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
                <span>{fieldErrors.maxMemory}</span>
              </div>
            )}
          </div>
          <div className="form-group">
            <label>Giới hạn tải lên JAR (MB):</label>
            <input
              type="number"
              className={`form-control ${jarError ? 'input-error' : ''}`}
              value={maxUploadJarSize}
              onChange={e => {
                setMaxUploadJarSize(e.target.value);
                clearFieldError('maxUploadJarSize');
                clearFieldError('maxUploadJarSizeMb');
              }}
              min="1"
              max="500"
              placeholder="10"
            />
            {jarError && (
              <div className="field-error-msg">
                <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
                <span>{jarError}</span>
              </div>
            )}
          </div>
        </div>

        <div className="form-row">
          <div className="checkbox-group">
            <input
              type="checkbox"
              id="modalAutoRestart"
              checked={autoRestart}
              onChange={e => setAutoRestart(e.target.checked)}
            />
            <label htmlFor="modalAutoRestart" className="settings-checkbox-label">
              Tự khởi động lại khi bot bị crash
            </label>
          </div>
          <div className="checkbox-group">
            <input
              type="checkbox"
              id="modalAutoStart"
              checked={autoStart}
              onChange={e => setAutoStart(e.target.checked)}
            />
            <label htmlFor="modalAutoStart" className="settings-checkbox-label">
              Tự khôi phục treo bot khi khởi động web
            </label>
          </div>
        </div>

        <hr className="divider settings-divider" />
        <div className="form-group">
          <label>
            <window.Icon name="shield" size={14} color="var(--apple-blue)" />
            <span>Mật khẩu đăng nhập Web (Để trống nếu không đặt mật khẩu):</span>
          </label>
          <div className="settings-password-wrap">
            <input
              type={showPassword ? 'text' : 'password'}
              className={`form-control settings-password-input ${fieldErrors.password ? 'input-error' : ''}`}
              placeholder="Nhập mật khẩu mới bảo vệ web"
              value={password}
              onChange={e => {
                setPassword(e.target.value);
                clearFieldError('password');
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className={`settings-password-toggle ${showPassword ? 'is-visible' : ''}`}
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              tabIndex={-1}
            >
              <window.Icon name={showPassword ? 'eye-off' : 'eye'} size={16} />
            </button>
          </div>
          {fieldErrors.password && (
            <div className="field-error-msg">
              <window.Icon name="alert-circle" size={13} color="var(--apple-red)" />
              <span>{fieldErrors.password}</span>
            </div>
          )}
        </div>

        <hr className="divider settings-divider" />
        {/* System Infrastructure Status (PayOS .env & Proxy Allocation Security) */}
        <div className="farm-section-card payos-env-card">
          <div className="payos-env-header">
            <span className="sidebar-section-lbl">HẠ TẦNG PAYOS (.ENV) & BẢO MẬT PROXY MÁY CHỦ</span>
          </div>
          <div className="payos-env-box">
            <div className="payos-env-row">
              <span className="payos-env-status-lbl">Webhook PayOS:</span>
              <code className="payos-env-webhook">{window.location.origin}/api/billing/payos-webhook</code>
            </div>
            <div className="payos-env-row">
              <span className="payos-env-status-lbl">Phân bổ Proxy:</span>
              <strong>Best-Fit 6/6 (3 Hoàn Mỹ + 3 Diệu Kỳ) • Fail-Closed SOCKS5</strong>
            </div>
          </div>
          <div className="payos-env-note">
            <window.Icon name="info" size={14} color="var(--apple-blue)" />
            <span>
              Khóa bảo mật PayOS (<code>PAYOS_CLIENT_ID</code>, <code>PAYOS_API_KEY</code>, <code>PAYOS_CHECKSUM_KEY</code>) được đọc trực tiếp từ file <code>.env</code> trên máy chủ.
            </span>
          </div>
        </div>
      </form>
    </window.ModalBase>
  );
};
