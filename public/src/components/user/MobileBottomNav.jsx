/**
 * MobileBottomNav Component (Presentation Layer)
 * iPhone-style Liquid Glass Floating Bottom Navigation Bar:
 * - Supports customTabs while preserving 3 default User tabs: Quản Lý (bot), Nạp Tiền (wallet), Tài Khoản (user)
 * - Liquid Glass blur, specular sheen edge, and glowing active pill indicator
 * - Safe area inset bottom handling to prevent overlap with browser search/home bars
 * - Strictly CSS classes, zero inline styles
 */
const DEFAULT_USER_TABS = [
  {
    id: 'management',
    label: 'Quản Lý',
    icon: 'bot',
    size: 20
  },
  {
    id: 'topup',
    label: 'Nạp Tiền',
    icon: 'wallet',
    size: 20
  },
  {
    id: 'account',
    label: 'Tài Khoản',
    icon: 'user',
    size: 20
  }
];

window.MobileBottomNav = function MobileBottomNav({
  activeTab = 'management',
  onSelectTab,
  customTabs = null,
  currentUserEmail = ''
}) {
  const tabs = Array.isArray(customTabs) && customTabs.length > 0
    ? customTabs
    : DEFAULT_USER_TABS;
  const avatarChar = currentUserEmail ? String(currentUserEmail).trim()[0]?.toUpperCase() : '';
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTab));

  return (
    <nav className="mobile-bottom-nav" aria-label="Thanh điều hướng di động">
      <div
        className="mobile-nav-pill-container"
        data-count={tabs.length}
        data-active-index={activeIndex}
      >
        <span className="mobile-nav-glass-indicator" aria-hidden="true" />
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const showAvatar = tab.id === 'account' && avatarChar;
          return (
            <button
              key={tab.id}
              type="button"
              className={`mobile-nav-item ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab && onSelectTab(tab.id)}
              aria-label={tab.label}
              aria-current={isActive ? 'page' : undefined}
              title={tab.label}
            >
              <div className="mobile-nav-icon-wrap">
                {showAvatar ? (
                  <span className="mobile-nav-avatar">{avatarChar}</span>
                ) : (
                  <window.Icon name={tab.icon} size={tab.size || 20} />
                )}
              </div>
              <span className="mobile-nav-label">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
