/**
 * Reusable CustomSelect dropdown component (CSS-based, Portal overflow-safe, crash-proof on mobile)
 * Exposed on window.CustomSelect for shared use across Manager, Setup Modals, and Admin Dashboard.
 */
(() => {
  const { useState, useRef, useEffect, useCallback } = React;

  function CustomSelect({
    value,
    onChange,
    options = [],
    placeholder = 'Chọn một tùy chọn...',
    compact = false,
    disabled = false,
    className = '',
    ariaLabel
  }) {
    const [isOpen, setIsOpen] = useState(false);
    const wrapperRef = useRef(null);
    const menuRef = useRef(null);
    const rafRef = useRef(0);

    const updateMenuPosition = useCallback(() => {
      if (!wrapperRef.current || !menuRef.current) return;
      const rect = wrapperRef.current.getBoundingClientRect();
      const viewportH = window.innerHeight || document.documentElement.clientHeight;
      const viewportW = window.innerWidth || document.documentElement.clientWidth;
      const spaceBelow = viewportH - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const shouldDropUp = spaceBelow < 210 && spaceAbove > spaceBelow;

      const menuEl = menuRef.current;
      menuEl.classList.toggle('drop-up', shouldDropUp);
      menuEl.classList.toggle('drop-down', !shouldDropUp);

      const minW = Math.max(rect.width, compact ? 150 : rect.width);
      const maxLeft = Math.max(8, viewportW - minW - 8);
      const leftPos = Math.min(Math.max(8, rect.left), maxLeft);
      const availHeight = Math.max(120, Math.min(260, shouldDropUp ? spaceAbove : spaceBelow));

      menuEl.style.left = `${leftPos}px`;
      menuEl.style.width = `${Math.min(minW, viewportW - 16)}px`;
      menuEl.style.maxHeight = `${availHeight}px`;

      if (shouldDropUp) {
        menuEl.style.top = 'auto';
        menuEl.style.bottom = `${Math.max(8, viewportH - rect.top + 4)}px`;
      } else {
        menuEl.style.bottom = 'auto';
        menuEl.style.top = `${Math.min(viewportH - 40, rect.bottom + 4)}px`;
      }
    }, [compact]);

    const handleToggle = () => {
      if (disabled) return;
      setIsOpen((prev) => !prev);
    };

    useEffect(() => {
      if (!isOpen) return undefined;
      updateMenuPosition();

      const handleOutside = (event) => {
        if (
          wrapperRef.current && !wrapperRef.current.contains(event.target) &&
          (!menuRef.current || !menuRef.current.contains(event.target))
        ) {
          setIsOpen(false);
        }
      };

      const scheduleReposition = (event) => {
        if (event && event.type === 'scroll' && event.target && menuRef.current) {
          if (event.target === menuRef.current || menuRef.current.contains(event.target)) {
            return;
          }
        }
        if (rafRef.current) return;
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = 0;
          updateMenuPosition();
        });
      };

      document.addEventListener('pointerdown', handleOutside);
      window.addEventListener('resize', scheduleReposition);
      window.addEventListener('scroll', scheduleReposition, true);
      return () => {
        document.removeEventListener('pointerdown', handleOutside);
        window.removeEventListener('resize', scheduleReposition);
        window.removeEventListener('scroll', scheduleReposition, true);
        if (rafRef.current) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = 0;
        }
      };
    }, [isOpen, updateMenuPosition]);

    const selectedOption = options.find((opt) => opt.value === value || String(opt.value) === String(value));

    const menuNode = isOpen && !disabled ? (
      <div
        ref={menuRef}
        className="custom-select-menu is-portal drop-down"
      >
        {options.map((opt) => {
          const isSelected = opt.value === value || String(opt.value) === String(value);
          return (
            <div
              key={String(opt.value)}
              className={`custom-select-item ${isSelected ? 'selected' : ''} ${opt.disabled ? 'disabled' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                if (opt.disabled) return;
                if (onChange) onChange(opt.value);
                setIsOpen(false);
              }}
            >
              <div className="select-item-main">
                <div className="select-item-title-box">
                  {opt.isExpired && (
                    <span className="select-badge-expired">HẾT HẠN</span>
                  )}
                  <span className="select-item-title">{opt.label}</span>
                </div>
                {opt.badge && !opt.isExpired && (
                  <span className="select-badge-online">{opt.badge}</span>
                )}
              </div>
              {opt.sub && (
                <div className="select-item-sub">
                  {opt.sub} {opt.disabled ? '• (Không thể chọn)' : ''}
                </div>
              )}
            </div>
          );
        })}
      </div>
    ) : null;

    return (
      <div
        className={`custom-select-wrapper ${isOpen ? 'is-open' : ''} ${compact ? 'is-compact' : ''} ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
        ref={wrapperRef}
      >
        <div
          className={`custom-select-control ${isOpen ? 'open' : ''} ${selectedOption?.isExpired ? 'is-expired' : ''}`}
          onClick={handleToggle}
          tabIndex={disabled ? -1 : 0}
          role="combobox"
          aria-expanded={isOpen}
          aria-label={ariaLabel || placeholder}
          aria-disabled={disabled}
          onKeyDown={(e) => {
            if (disabled) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleToggle();
            } else if (e.key === 'Escape') {
              setIsOpen(false);
            }
          }}
        >
          <div
            className="custom-select-value"
            title={selectedOption ? `${selectedOption.label} ${selectedOption.sub ? `(${selectedOption.sub})` : ''}` : placeholder}
          >
            {selectedOption ? (
              <React.Fragment>
                {selectedOption.isExpired && (
                  <span className="select-badge-expired">HẾT HẠN</span>
                )}
                <span className="select-value-text">{selectedOption.label}</span>
                {selectedOption.sub && (
                  <span className="select-value-sub">({selectedOption.sub})</span>
                )}
              </React.Fragment>
            ) : (
              <span className="select-placeholder">{placeholder}</span>
            )}
          </div>
          <div className="custom-select-arrow">
            <window.Icon name="chevronDown" size={13} color="var(--text-tertiary)" />
          </div>
        </div>

        {menuNode && (typeof ReactDOM !== 'undefined' && ReactDOM.createPortal && document.body
          ? ReactDOM.createPortal(menuNode, document.body)
          : menuNode)}
      </div>
    );
  }

  window.CustomSelect = CustomSelect;
})();
