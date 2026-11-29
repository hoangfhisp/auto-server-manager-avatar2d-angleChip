(() => {
  const { useState } = React;

  const MOBILE_SECTIONS = [
    { id: 'overview', label: 'Tổng Quan BI', icon: 'bar-chart-2' },
    { id: 'users', label: 'Người Dùng', icon: 'users' },
    { id: 'transactions', label: 'Giao Dịch & Thuê Bot', icon: 'credit-card' },
    { id: 'data-quality', label: 'Dữ Liệu & Proxy', icon: 'database' },
    { id: 'audit-logs', label: 'Audit Logs', icon: 'file-text' }
  ];

  function AdminMobileDrawer({
    activeSection = 'overview',
    onSelectSection,
    onBackToBots,
    onOpenExport
  }) {
    const [showQuickActions, setShowQuickActions] = useState(false);

    return (
      <div className="admin-mobile-drawer">
        <div className="admin-mobile-drawer-head">
          <div className="admin-mobile-drawer-title">
            <window.Icon name="sliders" size={15} color="var(--apple-blue)" />
            <span>Admin BI & Quản Trị</span>
          </div>
          <div className="admin-toolbar-cluster">
            {onOpenExport && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onOpenExport}
              >
                <window.Icon name="download" size={13} />
                <span>CSV</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowQuickActions((prev) => !prev)}
            >
              <window.Icon name={showQuickActions ? 'chevronUp' : 'chevronDown'} size={13} />
            </button>
          </div>
        </div>

        {showQuickActions && onBackToBots && (
          <div className="admin-inline-alert is-info">
            <span className="admin-inline-alert-body">
              <window.Icon name="bot" size={14} />
              <span>Chế độ quản trị hệ thống</span>
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={onBackToBots}
            >
              <window.Icon name="arrow-left" size={12} /> Về Bot Manager
            </button>
          </div>
        )}

        <div className="admin-mobile-scroll-tabs" role="tablist" aria-label="Phân hệ Admin">
          {MOBILE_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={activeSection === sec.id}
              className={`admin-mobile-tab-btn ${activeSection === sec.id ? 'active' : ''}`}
              onClick={() => onSelectSection && onSelectSection(sec.id)}
            >
              <window.Icon name={sec.icon} size={13} />
              <span>{sec.label}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  window.AdminMobileDrawer = AdminMobileDrawer;
})();
