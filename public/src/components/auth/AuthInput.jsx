/**
 * AuthInput Component (Presentation Layer - Atoms)
 * Modern floating label input with vector toggle icons.
 * Follows Dashboard Apple Liquid Glass Design System.
 */
(function (window) {
  const { useState, useId } = React;

  function AuthInput({
    type = 'text',
    name,
    label,
    value,
    onChange,
    required = false,
    autoComplete = 'off',
    error = null,
    maxLength = undefined,
    className = '',
    inputClassName = '',
    placeholder = ''
  }) {
    const { Icon } = window;
    const id = useId();
    const [focused, setFocused] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    const isPassword = type === 'password';
    const active = focused || (value !== undefined && value !== null && String(value).length > 0);
    const actualType = isPassword ? (showPassword ? 'text' : 'password') : type;

    return (
      <div className={`auth-input-wrapper ${className}`}>
        <div className={`auth-input-container ${error ? 'has-error' : ''}`}>
          <input
            id={id}
            name={name}
            type={actualType}
            className={`auth-input ${inputClassName}`}
            value={value}
            onChange={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            required={required}
            autoComplete={autoComplete}
            maxLength={maxLength}
            placeholder={focused && !value ? placeholder : ''}
          />
          <label htmlFor={id} className={`auth-label ${active ? 'active' : ''}`}>
            {label}
          </label>

          {isPassword && (
            <button
              type="button"
              className="auth-input-password-btn"
              onClick={() => setShowPassword(!showPassword)}
              tabIndex={-1}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              <Icon name={showPassword ? 'eye-off' : 'eye'} size={18} />
            </button>
          )}
        </div>

        {error && (
          <div className="auth-field-error">
            <Icon name="alert-triangle" size={13} color="var(--apple-orange)" />
            <span>{error}</span>
          </div>
        )}
      </div>
    );
  }

  function getEmailSpamUrl(email) {
    const domain = String(email || '').trim().toLowerCase().split('@')[1] || '';
    if (domain === 'gmail.com' || domain === 'googlemail.com') {
      return 'https://mail.google.com/mail/u/0/#spam';
    }
    if (domain === 'outlook.com' || domain === 'hotmail.com' || domain === 'live.com' || domain === 'msn.com') {
      return 'https://outlook.live.com/mail/0/junkemail';
    }
    if (domain === 'yahoo.com' || domain === 'yahoo.com.vn') {
      return 'https://mail.yahoo.com/d/folders/6';
    }
    if (domain === 'icloud.com' || domain === 'me.com' || domain === 'mac.com') {
      return 'https://www.icloud.com/mail';
    }
    return 'https://mail.google.com/mail/u/0/#spam';
  }

  function OtpSpamHint({ email = '' }) {
    const spamUrl = getEmailSpamUrl(email);
    return (
      <p className="auth-spam-hint">
        Không thấy mã? Vui lòng kiểm tra mục Thư rác (Spam) hoặc Quảng cáo{' '}
        <a
          href={spamUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="auth-spam-link"
        >
          tại đây
        </a>.
      </p>
    );
  }

  window.AuthInput = AuthInput;
  window.getEmailSpamUrl = getEmailSpamUrl;
  window.OtpSpamHint = OtpSpamHint;
})(window);
