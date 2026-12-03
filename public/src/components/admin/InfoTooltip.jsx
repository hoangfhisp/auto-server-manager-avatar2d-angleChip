(() => {
  const { useState, useEffect, useRef } = React;

  function InfoTooltip({ text = '', title = 'Giải thích' }) {
    const [open, setOpen] = useState(false);
    const wrapRef = useRef(null);

    useEffect(() => {
      if (!open) return undefined;
      const handleOutside = (e) => {
        if (wrapRef.current && !wrapRef.current.contains(e.target)) {
          setOpen(false);
        }
      };
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('touchstart', handleOutside);
      return () => {
        document.removeEventListener('mousedown', handleOutside);
        document.removeEventListener('touchstart', handleOutside);
      };
    }, [open]);

    if (!text) return null;

    return (
      <span
        ref={wrapRef}
        className={`info-tooltip-wrap ${open ? 'is-open' : ''}`}
      >
        <button
          type="button"
          className="info-tooltip-btn"
          aria-label={title}
          title={text}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((prev) => !prev);
          }}
        >
          <window.Icon name="help-circle" size={13} />
        </button>
        <span className="info-tooltip-popover" role="tooltip">
          {title && <strong className="info-tooltip-title">{title}</strong>}
          <span className="info-tooltip-body">{text}</span>
        </span>
      </span>
    );
  }

  window.InfoTooltip = InfoTooltip;
})();
