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
    onBackToBots,
    onOpenExport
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
          {onBackToBots && (
            <button
              type="button"
              className="admin-nav-tab is-back"
              onClick={onBackToBots}
            >
              <window.Icon name="arrow-left" size={15} />
              <span>Quay Lại Bot</span>
            </button>
          )}
        </div>

        <div className="admin-nav-actions">
          {onOpenExport && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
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
