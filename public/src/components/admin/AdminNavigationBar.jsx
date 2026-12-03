(() => {
  const ADMIN_SECTIONS = [
    { id: 'overview', label: 'Tổng Quan BI', icon: 'bar-chart-2' },
    { id: 'users', label: 'Người Dùng', icon: 'users' },
    { id: 'transactions', label: 'Giao Dịch & Thuê Bot', icon: 'credit-card' },
    { id: 'data-quality', label: 'Dữ Liệu & Proxy', icon: 'database' },
    { id: 'audit-logs', label: 'Nhật Ký Audit', icon: 'file-text' }
  ];

  function AdminNavigationBar({
    activeSection = 'overview',
    onSelectSection,
    onOpenExport,
    onOpenHealth,
    healthHasAlert = false,
    healthIssueCount = 0
  }) {
    return (
      <nav className="admin-nav-bar" aria-label="Điều hướng Admin Dashboard">
        <div className="admin-nav-tabs">
          {ADMIN_SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              className={`admin-nav-tab ${activeSection === sec.id ? 'active' : ''}`}
              onClick={() => onSelectSection && onSelectSection(sec.id)}
            >
              <window.Icon name={sec.icon} size={15} />
              <span>{sec.label}</span>
            </button>
          ))}
        </div>

        <div className="admin-nav-actions">
          {onOpenHealth && (
            <button
              type="button"
              className={`btn btn-sm admin-health-trigger ${healthHasAlert ? 'btn-danger-outline is-alert' : 'btn-secondary'}`}
              onClick={onOpenHealth}
              title={healthHasAlert ? `Có ${healthIssueCount} cảnh báo sức khỏe hệ thống` : 'Sức khỏe tích hợp hệ thống'}
              aria-label="Sức khỏe hệ thống"
            >
              <window.Icon name="activity" size={14} />
              <span className="admin-health-btn-label">Hệ Thống</span>
              <span className={`admin-health-dot ${healthHasAlert ? 'is-alert' : 'is-ok'}`} />
            </button>
          )}
          {onOpenExport && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onOpenExport}
            >
              <window.Icon name="download" size={14} />
              <span>Xuất Báo Cáo CSV</span>
            </button>
          )}
        </div>
      </nav>
    );
  }

  window.AdminNavigationBar = AdminNavigationBar;
})();
