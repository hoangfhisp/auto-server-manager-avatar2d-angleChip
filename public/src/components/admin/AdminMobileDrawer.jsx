(() => {
  const MOBILE_SECTIONS = [
    { id: 'overview', label: 'Tổng Quan BI', icon: 'bar-chart-2' },
    { id: 'users', label: 'Người Dùng', icon: 'users' },
    { id: 'transactions', label: 'Giao Dịch & Thuê', icon: 'credit-card' },
    { id: 'data-quality', label: 'Dữ Liệu & Proxy', icon: 'database' },
    { id: 'audit-logs', label: 'Audit Logs', icon: 'file-text' }
  ];

  function AdminMobileDrawer({
    activeSection = 'overview',
    onSelectSection,
    onOpenExport,
    onOpenHealth,
    healthHasAlert = false
  }) {
    return (
      <div className="admin-mobile-drawer">
        <div className="admin-mobile-drawer-head">
          <div className="admin-mobile-drawer-title">
            <window.Icon name="sliders" size={15} color="var(--apple-blue)" />
            <span>Admin BI & Quản Trị</span>
          </div>
          <div className="admin-toolbar-cluster">
            {onOpenHealth && (
              <button
                type="button"
                className={`btn btn-sm admin-health-trigger ${healthHasAlert ? 'btn-danger-outline is-alert' : 'btn-secondary'}`}
                onClick={onOpenHealth}
                aria-label="Sức khỏe hệ thống"
              >
                <window.Icon name="activity" size={13} />
                <span className={`admin-health-dot ${healthHasAlert ? 'is-alert' : 'is-ok'}`} />
              </button>
            )}
            {onOpenExport && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onOpenExport}
              >
                <window.Icon name="download" size={13} />
                <span>CSV</span>
              </button>
            )}
          </div>
        </div>

        <div className="admin-mobile-chips" role="tablist">
          {MOBILE_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              className={`admin-mobile-chip ${activeSection === sec.id ? 'active' : ''}`}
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
