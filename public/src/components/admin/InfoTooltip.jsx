(() => {
  const { useState, useEffect, useRef } = React;

  function InfoTooltip({ text = '', title = 'Giải thích' }) {
    const [open, setOpen] = useState(false);
    const wrapRef = useRef(null);
    const btnRef = useRef(null);
    const popoverRef = useRef(null);

    useEffect(() => {
      if (!open) return undefined;

      const updatePosition = () => {
        const btn = btnRef.current;
        const pop = popoverRef.current;
        if (!btn || !pop) return;
        const rect = btn.getBoundingClientRect();
        const popRect = pop.getBoundingClientRect();
        const pad = 8;
        const left = Math.max(pad, Math.min(window.innerWidth - popRect.width - pad, rect.left + rect.width / 2 - popRect.width / 2));
        let top = rect.top - popRect.height - pad;
        if (top < pad) {
          top = rect.bottom + pad;
        }
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
      };

      updatePosition();

      const handleOutside = (e) => {
        if (wrapRef.current && wrapRef.current.contains(e.target)) return;
        if (popoverRef.current && popoverRef.current.contains(e.target)) return;
        setOpen(false);
      };
      const handleScrollOrResize = () => setOpen(false);

      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('touchstart', handleOutside);
      window.addEventListener('scroll', handleScrollOrResize, true);
      window.addEventListener('resize', handleScrollOrResize);
      return () => {
        document.removeEventListener('mousedown', handleOutside);
        document.removeEventListener('touchstart', handleOutside);
        window.removeEventListener('scroll', handleScrollOrResize, true);
        window.removeEventListener('resize', handleScrollOrResize);
      };
    }, [open, text, title]);

    if (!text) return null;

    const popoverNode = open && typeof document !== 'undefined' && window.ReactDOM?.createPortal
      ? window.ReactDOM.createPortal(
          <span ref={popoverRef} className="info-tooltip-popover info-tooltip-portal is-visible" role="tooltip">
            {title && <strong className="info-tooltip-title">{title}</strong>}
            <span className="info-tooltip-body">{text}</span>
          </span>,
          document.body
        )
      : null;

    return (
      <span
        ref={wrapRef}
        className={`info-tooltip-wrap ${open ? 'is-open' : ''}`}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        <button
          ref={btnRef}
          type="button"
          className="info-tooltip-btn"
          aria-label={title}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((prev) => !prev);
          }}
        >
          <window.Icon name="help-circle" size={13} />
        </button>
        {popoverNode}
      </span>
    );
  }

  window.InfoTooltip = InfoTooltip;
})();
