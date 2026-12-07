/**
 * ModalBase Component (Presentation Layer / Modals)
 * Reusable Porsche & Apple Minimalist Liquid Glass Modal Container
 * Portal-rendered directly onto document.body to prevent stacking context & clipping issues.
 */
if (typeof window !== 'undefined' && !window.__modalScrollLock) {
  window.__modalScrollLock = (() => {
    let lockCount = 0;
    let savedScrollY = 0;
    return {
      lock() {
        if (typeof document === 'undefined') return;
        if (lockCount === 0) {
          savedScrollY = window.scrollY || window.pageYOffset || 0;
          document.documentElement.classList.add('modal-scroll-locked');
          document.body.classList.add('modal-scroll-locked');
          document.body.style.top = `-${savedScrollY}px`;
        }
        lockCount += 1;
      },
      unlock() {
        if (typeof document === 'undefined' || lockCount <= 0) return;
        lockCount -= 1;
        if (lockCount === 0) {
          document.documentElement.classList.remove('modal-scroll-locked');
          document.body.classList.remove('modal-scroll-locked');
          document.body.style.top = '';
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  })();
}

window.ModalBase = function ModalBase({
  title,
  subtitle,
  icon = 'settings',
  iconColor = 'var(--apple-blue)',
  size = 'md', // sm (480px), md (640px), lg (800px), xl (960px)
  onClose,
  children,
  footer,
  className = '',
  zIndex = 9999
}) {
  const mouseDownOnOverlayRef = React.useRef(false);

  React.useEffect(() => {
    if (window.__modalScrollLock) {
      window.__modalScrollLock.lock();
      return () => window.__modalScrollLock.unlock();
    }
    return undefined;
  }, []);

  const modalContent = (
    <div
      className="modal-overlay"
      style={{ zIndex }}
      onMouseDown={(e) => {
        mouseDownOnOverlayRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && mouseDownOnOverlayRef.current && onClose) {
          onClose();
        }
        mouseDownOnOverlayRef.current = false;
      }}
    >
      <div
        className={`modal-card modal-size-${size} ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <div className="modal-icon-badge">
              <window.Icon name={icon} size={18} color={iconColor} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3>{title}</h3>
              {subtitle && <span className="modal-subtitle">{subtitle}</span>}
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              className="btn-close"
              onClick={onClose}
              title="Đóng"
            >
              <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>&times;</span>
            </button>
          )}
        </div>

        <div className="modal-body">
          {children}
        </div>

        {footer && (
          <div className="modal-footer">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof ReactDOM !== 'undefined' && ReactDOM.createPortal && document.body) {
    return ReactDOM.createPortal(modalContent, document.body);
  }
  return modalContent;
};
