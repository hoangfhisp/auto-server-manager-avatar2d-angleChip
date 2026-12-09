/**
 * DashboardPage Component (Pages Layer)
 * Porsche & Apple Minimalist Split-Layout (Sidebar on Left, Accounts on Right)
 * Cleaned & decoupled with useApp, useModals, and useCapacityLimits.
 */
window.DashboardPage = function DashboardPage() {
  const {
    status,
    files,
    proxies,
    activeFileId,
    activeFile,
    fileAccounts,
    accounts,
    logs,
    logFilter,
    setLogFilter,
    autoScroll,
    setAutoScroll,
    terminalRef,
    theme,
    toggleTheme,
    runningHm,
    runningDk,
    runningTotal,
    availableJars,
    fetchJars,
    fetchProxies,
    fetchAccounts,
    fetchFiles,
    handleStartAccount,
    handleStopAccount,
    handleStartAllFile,
    handleStopAll,
    handleRestartAll,
    handleSwitchServer,
    handleDeleteAccount,
    handleSwitchFile,
    handleDeleteFile,
    handleSaveProxy,
    handleDeleteProxy,
    handleClearLogs,
    handleDownloadLogs,
    handleInstallJre,
    handleTriggerAuto,
    currentUser,
    logoutUser
  } = window.useApp();

  const {
    accountModal,
    setAccountModal,
    openAccountModal,
    fileModal,
    setFileModal,
    openFileModal,
    proxyModal,
    setProxyModal,
    openProxyModal,
    settingsModal,
    setSettingsModal,
    openSettingsModal,
    setupModal,
    setSetupModal,
    openSetupModal,
    jreProgress
  } = window.useModals();

  const parseDashboardUrlParams = React.useCallback((searchStr) => {
    const sp = new URLSearchParams(searchStr || '');
    const view = sp.get('view');
    const sec = sp.get('section');
    const sub = sp.get('sub');
    const file = sp.get('file');
    return {
      view: ['management', 'admin', 'account'].includes(view) ? view : 'management',
      section: ['overview', 'users', 'transactions', 'data-quality', 'audit-logs'].includes(sec) ? sec : 'overview',
      sub: ['explorer', 'rentals', 'config', 'vouchers'].includes(sub) ? sub : 'explorer',
      file: file || ''
    };
  }, []);

  const initialUrlParams = React.useMemo(() => {
    if (typeof window === 'undefined') return { view: 'management', section: 'overview', sub: 'explorer', file: '' };
    return parseDashboardUrlParams(window.location.search);
  }, [parseDashboardUrlParams]);

  const [renewAccount, setRenewAccount] = React.useState(null);
  const [activeView, setActiveView] = React.useState(initialUrlParams.view);
  const [adminSection, setAdminSection] = React.useState(initialUrlParams.section);
  const [adminSubTab, setAdminSubTab] = React.useState(initialUrlParams.sub);
  const [txUserFilter, setTxUserFilter] = React.useState(null);
  const [exportModalState, setExportModalState] = React.useState(null);
  const [healthModalOpen, setHealthModalOpen] = React.useState(false);
  const [healthData, setHealthData] = React.useState(null);
  const [healthLoading, setHealthLoading] = React.useState(false);
  const [healthAlertDismissed, setHealthAlertDismissed] = React.useState(false);
  const urlFileRestoredRef = React.useRef(false);
  const hasSyncedUrlRef = React.useRef(false);
  const isHandlingPopStateRef = React.useRef(false);
  const [isMobile, setIsMobile] = React.useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 768 : false));

  // Restore ?file=<fileId> once files and server activeFileId load
  React.useEffect(() => {
    if (urlFileRestoredRef.current || !activeFileId || !initialUrlParams.file || !Array.isArray(files) || files.length === 0) return;
    const match = files.find((f) => f.id === initialUrlParams.file);
    urlFileRestoredRef.current = true;
    if (match && match.id !== activeFileId && handleSwitchFile) {
      handleSwitchFile(match.id);
    }
  }, [files, activeFileId, handleSwitchFile, initialUrlParams.file]);

  // Sync active view, bot file tab, admin section & sub-tab to URL query params (F5 + Back/Forward safe)
  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const currentSp = new URLSearchParams(window.location.search || '');
    const sp = new URLSearchParams(window.location.search || '');
    sp.set('view', activeView);
    if (activeView === 'admin') {
      sp.set('section', adminSection);
      if (adminSection === 'transactions') sp.set('sub', adminSubTab);
      else sp.delete('sub');
    } else {
      sp.delete('section');
      sp.delete('sub');
    }
    if (activeView === 'management' && activeFileId) {
      sp.set('file', activeFileId);
    } else {
      sp.delete('file');
    }
    const nextUrl = `${window.location.pathname}?${sp.toString()}${window.location.hash || ''}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;

    if (isHandlingPopStateRef.current) {
      isHandlingPopStateRef.current = false;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
      return;
    }

    if (nextUrl === currentUrl) {
      hasSyncedUrlRef.current = true;
      return;
    }

    const isInitialFileHydration = activeView === 'management' && !currentSp.get('file') && Boolean(activeFileId) && (currentSp.get('view') || 'management') === 'management';
    if (!hasSyncedUrlRef.current || isInitialFileHydration || !window.history.pushState) {
      window.history.replaceState(null, '', nextUrl);
      hasSyncedUrlRef.current = true;
    } else {
      window.history.pushState({ view: activeView, section: adminSection, sub: adminSubTab, file: activeView === 'management' ? activeFileId : '' }, '', nextUrl);
    }
  }, [activeView, adminSection, adminSubTab, activeFileId]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPopState = () => {
      const parsed = parseDashboardUrlParams(window.location.search);
      isHandlingPopStateRef.current = true;
      setActiveView(parsed.view);
      setAdminSection(parsed.section);
      setAdminSubTab(parsed.sub);
      if (parsed.view === 'management' && parsed.file && parsed.file !== activeFileId && handleSwitchFile) {
        handleSwitchFile(parsed.file);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [parseDashboardUrlParams, activeFileId, handleSwitchFile]);

  const [healthLive, setHealthLive] = React.useState(false);
  const lastHealthFetchRef = React.useRef(0);
  const HEALTH_CACHE_TTL_MS = 60000;

  const loadHealthStatus = React.useCallback(async (force = false) => {
    if (!window.adminBiService?.getIntegrationsHealth) return;
    if (!force && lastHealthFetchRef.current > 0 && (Date.now() - lastHealthFetchRef.current < HEALTH_CACHE_TTL_MS)) {
      return;
    }
    setHealthLoading(true);
    const res = await window.adminBiService.getIntegrationsHealth();
    if (res && res.success) {
      setHealthData(res.data || res);
      lastHealthFetchRef.current = Date.now();
    }
    setHealthLoading(false);
  }, []);

  React.useEffect(() => {
    if (activeView === 'admin') {
      loadHealthStatus(false);
    }
  }, [activeView, loadHealthStatus]);

  // On-demand WebSocket stream: only connects while Sức Khỏe Tích Hợp Hệ Thống modal is open,
  // with an automatic 2s HTTP polling fallback if WS is blocked or server hasn't restarted yet.
  React.useEffect(() => {
    if (!healthModalOpen || activeView !== 'admin') {
      setHealthLive(false);
      return undefined;
    }
    let cancelled = false;
    let ws = null;
    let pollTimer = null;
    let wsGotMessage = false;

    const startFallbackPolling = () => {
      if (cancelled || pollTimer) return;
      const pollOnce = async () => {
        if (cancelled) return;
        try {
          const res = await window.adminBiService?.getIntegrationsHealth?.();
          if (!cancelled) {
            if (res && res.success) {
              setHealthData(res.data || res);
              setHealthLive(true);
              lastHealthFetchRef.current = Date.now();
            } else {
              setHealthLive(false);
            }
          }
        } catch (_) {
          if (!cancelled) setHealthLive(false);
        }
      };
      pollOnce();
      pollTimer = setInterval(pollOnce, 2000);
    };

    const wsGuardTimer = setTimeout(() => {
      if (!cancelled && !wsGotMessage) {
        startFallbackPolling();
      }
    }, 2500);

    if (typeof WebSocket !== 'undefined') {
      (async () => {
        try {
          const ticketRes = await window.systemService?.issueSseTicket?.();
          const ticket = ticketRes?.data?.ticket || ticketRes?.ticket;
          if (!ticket || cancelled) {
            startFallbackPolling();
            return;
          }
          const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          const wsUrl = `${proto}//${window.location.host}/api/ws?ticket=${encodeURIComponent(ticket)}&channel=health`;
          ws = new WebSocket(wsUrl);
          ws.onmessage = (event) => {
            if (cancelled) return;
            try {
              const payload = JSON.parse(event.data);
              if (payload && payload.event === 'integrations-health' && payload.data) {
                wsGotMessage = true;
                if (pollTimer) {
                  clearInterval(pollTimer);
                  pollTimer = null;
                }
                setHealthData(payload.data);
                setHealthLive(true);
                lastHealthFetchRef.current = Date.now();
              }
            } catch (_) {
              // Ignore malformed frame
            }
          };
          ws.onerror = () => {
            if (!cancelled) {
              setHealthLive(false);
              startFallbackPolling();
            }
          };
          ws.onclose = () => {
            if (!cancelled) {
              setHealthLive(false);
              startFallbackPolling();
            }
          };
        } catch (_) {
          startFallbackPolling();
        }
      })();
    } else {
      startFallbackPolling();
    }

    return () => {
      cancelled = true;
      clearTimeout(wsGuardTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (ws) {
        try { ws.close(); } catch (_) {}
      }
      setHealthLive(false);
    };
  }, [healthModalOpen, activeView]);

  const healthIssues = React.useMemo(() => {
    if (!healthData) return [];
    const keys = [
      { k: 'mysql', name: 'MySQL Database' },
      { k: 'payos', name: 'Cổng PayOS' },
      { k: 'proxyVn', name: 'Proxy.vn API' },
      { k: 'smtp', name: 'Email SMTP' },
      { k: 'sse', name: 'SSE Realtime Bus' },
      { k: 'botEngine', name: 'Java Bot Engine' }
    ];
    return keys.filter(({ k }) => {
      const p = healthData[k];
      if (!p) return false;
      const st = String(p.status || '').toUpperCase();
      return st === 'DOWN' || st === 'ERROR' || st === 'DEGRADED';
    });
  }, [healthData]);

  React.useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (!mobile) {
        setActiveView((prev) => (prev === 'account' ? 'management' : prev));
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const ADMIN_MOBILE_TABS = React.useMemo(() => [
    { id: 'management', label: 'Bot', icon: 'bot', size: 19 },
    { id: 'admin', label: 'Admin', icon: 'bar-chart-2', size: 19 },
    { id: 'account', label: 'Tài Khoản', icon: 'user', size: 19 }
  ], []);

  const handleOpenExport = React.useCallback((dataset = 'transactions', filters = {}) => {
    setExportModalState({ dataset, filters });
  }, []);

  const {
    maxHmTotal,
    maxDkTotal,
    maxAccountsTotal,
    fileMaxAccounts,
    fileMaxHm,
    fileMaxDk,
    totalHmCount,
    totalDkCount,
    expiredProxies,
    getSlotCapacity
  } = window.useCapacityLimits(accounts, fileAccounts, proxies, activeFile);

  const isAnyRunning = Boolean(status?.bot?.runningCount > 0 || status?.bot?.running);

  // Per-IP Slot & Search States
  const [activeIpSlot, setActiveIpSlot] = React.useState('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [ipDropdownOpen, setIpDropdownOpen] = React.useState(false);
  const [rmsModal, setRmsModal] = React.useState({ open: false, account: null });
  const [selectedLogAccount, setSelectedLogAccount] = React.useState(null);
  const searchWrapperRef = React.useRef(null);
  const ipDropdownRef = React.useRef(null);


  const handleInspectRms = (account) => {
    setRmsModal({ open: true, account });
  };

  // Close dropdowns on outside click
  React.useEffect(() => {
    function handleClickOutside(event) {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(event.target)) {
        setSearchOpen(false);
      }
      if (ipDropdownRef.current && !ipDropdownRef.current.contains(event.target)) {
        setIpDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  // Validate activeIpSlot if proxy was removed
  React.useEffect(() => {
    if (activeIpSlot !== 'all' && activeIpSlot !== 'direct') {
      const exists = (proxies || []).some(p => p.id === activeIpSlot);
      if (!exists) {
        setActiveIpSlot('all');
      }
    }
  }, [proxies, activeIpSlot]);

  // Filter accounts for current active IP tab
  const displayedAccounts = (fileAccounts || []).filter(a => {
    if (activeIpSlot === 'all') return true;
    if (activeIpSlot === 'direct') return !a.proxyId || a.proxyId === '';
    return a.proxyId === activeIpSlot;
  });

  // Global Search results across ALL files
  const searchResults = (accounts || []).filter(a => {
    if (!searchQuery.trim()) return false;
    const q = searchQuery.toLowerCase().trim();
    const u = (a.username || '').toLowerCase();
    const n = (a.note || '').toLowerCase();
    const f = (files || []).find(file => file.id === a.fileId)?.name?.toLowerCase() || '';
    return u.includes(q) || n.includes(q) || f.includes(q);
  });

  const handleSelectSearchAccount = (acc) => {
    const targetSlot = acc.proxyId ? acc.proxyId : 'direct';
    setSearchOpen(false);
    setSearchQuery('');

    if (acc.fileId && acc.fileId !== activeFileId) {
      handleSwitchFile(acc.fileId);
    }

    setActiveIpSlot(targetSlot);

    setTimeout(() => {
      const el = document.getElementById(`acc-card-${acc.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 250);
  };

  const slotCapacityAll = getSlotCapacity('all');
  const slotCapacityDirect = getSlotCapacity('direct');
  const currentSlotCapacity = getSlotCapacity(activeIpSlot);

  return (
    <div className="app-container">
      {/* 1. Header / Navbar */}
      <window.Navbar
        isAnyRunning={isAnyRunning}
        runningCount={status?.bot?.runningCount || 0}
        status={status}
        theme={theme}
        toggleTheme={toggleTheme}
        isAdminView={activeView === 'admin'}
        onOpenAdmin={() => setActiveView((prev) => (prev === 'admin' ? 'management' : 'admin'))}
        onOpenSettings={openSettingsModal}
        currentUser={currentUser}
        onLogout={logoutUser}
      />

      {/* 2A. Admin BI & Management View */}
      {activeView === 'admin' && (
        <main className="dashboard-grid">
          {window.AdminNavigationBar && (
            <window.AdminNavigationBar
              activeSection={adminSection}
              onSelectSection={setAdminSection}
              onOpenExport={() => handleOpenExport('transactions', {})}
              onOpenHealth={() => setHealthModalOpen(true)}
              healthHasAlert={healthIssues.length > 0}
              healthIssueCount={healthIssues.length}
            />
          )}

          {window.AdminMobileDrawer && (
            <window.AdminMobileDrawer
              activeSection={adminSection}
              onSelectSection={setAdminSection}
              onOpenExport={() => handleOpenExport('transactions', {})}
              onOpenHealth={() => setHealthModalOpen(true)}
              healthHasAlert={healthIssues.length > 0}
            />
          )}

          {healthIssues.length > 0 && !healthAlertDismissed && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={16} />
                <span>
                  Cảnh báo sức khỏe hệ thống: <strong>{healthIssues.map((i) => i.name).join(', ')}</strong> đang gặp sự cố.
                </span>
              </span>
              <div className="admin-toolbar-cluster">
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => setHealthModalOpen(true)}
                >
                  Xem chi tiết
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => setHealthAlertDismissed(true)}
                >
                  Ẩn
                </button>
              </div>
            </div>
          )}

          {adminSection === 'overview' && window.AdminOverviewView && (
            <window.AdminOverviewView />
          )}
          {adminSection === 'users' && window.AdminUsersView && (
            <window.AdminUsersView
              onNavigateToTransactions={({ userId, userEmail, subTab }) => {
                setTxUserFilter({ userId, userEmail });
                setAdminSubTab(subTab || 'explorer');
                setAdminSection('transactions');
              }}
            />
          )}
          {adminSection === 'transactions' && window.AdminTransactionsView && (
            <window.AdminTransactionsView
              initialSubTab={adminSubTab}
              onSubTabChange={setAdminSubTab}
              initialUserFilter={txUserFilter}
              onClearInitialUserFilter={() => setTxUserFilter(null)}
            />
          )}
          {adminSection === 'data-quality' && window.AdminDataQualityView && (
            <window.AdminDataQualityView />
          )}
          {adminSection === 'audit-logs' && window.AdminAuditLogsView && (
            <window.AdminAuditLogsView />
          )}

          {healthModalOpen && window.IntegrationHealthPanel && (
            <window.ModalBase
              title="Sức Khỏe Tích Hợp Hệ Thống"
              subtitle="Theo dõi kết nối MySQL, PayOS, Proxy.vn, SMTP, SSE và Java Bot Engine"
              icon="activity"
              iconColor="var(--apple-green)"
              size="lg"
              zIndex={10025}
              onClose={() => setHealthModalOpen(false)}
              footer={
                <div className="admin-modal-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setHealthModalOpen(false)}>
                    Đóng
                  </button>
                </div>
              }
            >
              <window.IntegrationHealthPanel
                health={healthData}
                isLive={healthLive}
              />
            </window.ModalBase>
          )}
        </main>
      )}

      {/* 2B. Mobile Account Tab (hosts Cài Đặt Hệ Thống on < 768px) */}
      {isMobile && activeView === 'account' && (
        <main className="dashboard-grid">
          <section className="user-account-section">
            <div className="user-account-card">
              <div className="user-account-header">
                <div className="user-account-avatar-lg">
                  {(currentUser?.email || 'A')[0].toUpperCase()}
                </div>
                <div className="user-account-meta">
                  <h3 className="user-account-email">{currentUser?.email || 'Quản Trị Viên'}</h3>
                  <span className="badge-cpanel user-account-role">Admin CPanel</span>
                </div>
              </div>

              <div className="user-account-details-grid">
                <div className="user-account-detail-box">
                  <span className="user-account-detail-lbl">Bot Đang Chạy</span>
                  <strong className="user-account-detail-val">
                    {window.formatters.formatNumber(runningTotal || 0)} / {window.formatters.formatNumber((accounts || []).length)}
                  </strong>
                </div>
                <div className="user-account-detail-box">
                  <span className="user-account-detail-lbl">Proxy Pool</span>
                  <strong className="user-account-detail-val">
                    {window.formatters.formatNumber((proxies || []).length)} proxy
                  </strong>
                </div>
              </div>

              <div className="user-account-actions-list">
                <button
                  type="button"
                  className="user-account-action-row"
                  onClick={openSettingsModal}
                >
                  <div className="user-account-action-left">
                    <div className="user-account-action-icon blue">
                      <window.Icon name="settings" size={18} />
                    </div>
                    <div className="user-account-action-text">
                      <strong>Cài Đặt Hệ Thống</strong>
                      <span>Port, RAM, JAR, RMS & Mật khẩu Web</span>
                    </div>
                  </div>
                  <window.Icon name="arrow-right" size={16} color="var(--text-tertiary)" />
                </button>

                <button
                  type="button"
                  className="user-account-action-row"
                  onClick={() => setActiveView('admin')}
                >
                  <div className="user-account-action-left">
                    <div className="user-account-action-icon blue">
                      <window.Icon name="bar-chart-2" size={18} />
                    </div>
                    <div className="user-account-action-text">
                      <strong>Mở Admin Dashboard & BI</strong>
                      <span>Phân tích doanh thu, người dùng & dữ liệu</span>
                    </div>
                  </div>
                  <window.Icon name="arrow-right" size={16} color="var(--text-tertiary)" />
                </button>

                <div className="user-account-action-row theme-toggle-row">
                  <div className="user-account-action-left">
                    <div className="user-account-action-icon purple">
                      <window.Icon name={theme === 'dark' ? 'moon' : 'sun'} size={18} />
                    </div>
                    <div className="user-account-action-text">
                      <strong>Giao Diện Hệ Thống</strong>
                      <span>Chế độ {theme === 'dark' ? 'Tối (Dark Mode)' : 'Sáng (Light Mode)'}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm user-account-theme-btn"
                    onClick={toggleTheme}
                  >
                    <window.Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
                    <span>{theme === 'dark' ? 'Bật Sáng' : 'Bật Tối'}</span>
                  </button>
                </div>

                {logoutUser && (
                  <button
                    type="button"
                    className="user-account-action-row logout-row"
                    onClick={logoutUser}
                  >
                    <div className="user-account-action-left">
                      <div className="user-account-action-icon red">
                        <window.Icon name="log-out" size={18} />
                      </div>
                      <div className="user-account-action-text">
                        <strong className="text-danger">Đăng Xuất Khỏi Tài Khoản</strong>
                        <span>Thoát phiên làm việc an toàn</span>
                      </div>
                    </div>
                    <window.Icon name="arrow-right" size={16} color="var(--apple-red)" />
                  </button>
                )}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* 2C. Bot Management Main Content Grid */}
      {(activeView === 'management' || (!isMobile && activeView === 'account')) && (
      <main className="dashboard-grid">

        {/* JRE Missing Alert Banner */}
        {status?.java && !status.java.available && (
          <section className="alert-banner">
            <div className="alert-banner-top alert-banner-top-center">
              <div className="alert-banner-icon-wrap">
                <window.Icon name="alert" size={22} color="var(--apple-orange)" />
              </div>
              <div className="alert-banner-content">
                <div className="alert-banner-header">
                  <h4>Chưa phát hiện Java Runtime trên máy chủ</h4>
                </div>
                <p>Hệ thống hỗ trợ tự động tải và giải nén bản Portable OpenJDK 17 tương thích với hosting.</p>
              </div>
            </div>
            <div className="alert-banner-actions">
              <button className="btn btn-primary btn-sm" onClick={handleInstallJre}>
                <window.Icon name="zap" size={14} /> Tự động cài Portable Java ngay
              </button>
            </div>
          </section>
        )}

        {/* JRE Installation Progress */}
        {jreProgress.visible && (
          <div className="progress-container">
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${jreProgress.percent}%` }}></div>
            </div>
            <span className="progress-text">{jreProgress.message || 'Đang cài đặt Java...'}</span>
          </div>
        )}

        {/* Live Terminal Console (macOS Window) */}
        <window.TerminalConsole
          logs={logs}
          accounts={accounts}
          logFilter={logFilter}
          setLogFilter={setLogFilter}
          autoScroll={autoScroll}
          setAutoScroll={setAutoScroll}
          terminalRef={terminalRef}
          isAnyRunning={isAnyRunning}
          onStartAllFile={handleStartAllFile}
          onStopAll={handleStopAll}
          onRestartAll={handleRestartAll}
          onClearLogs={handleClearLogs}
          onDownloadLogs={handleDownloadLogs}
        />

        {/* Expired Proxies Alert Banner */}
        {expiredProxies.length > 0 && (
          <section className="alert-banner alert-banner-danger">
            <div className="alert-banner-top alert-banner-top-start">
              <div className="alert-banner-icon-wrap">
                <window.Icon name="shield" size={22} color="var(--apple-red)" />
              </div>
              <div className="alert-banner-content">
                <div className="alert-banner-header">
                  <h4>CẢNH BÁO: Phát hiện {expiredProxies.length} Proxy đã HẾT HẠN hoặc LỖI XÁC THỰC!</h4>
                </div>
                <p>
                  Danh sách proxy hết hạn: <strong>{expiredProxies.map(p => `${p.name} (${p.host}:${p.port})`).join(', ')}</strong>.
                  <br />
                  Các tài khoản gán proxy này sẽ không thể đăng nhập hoặc đã bị ngắt kết nối an toàn.
                </p>
              </div>
            </div>
            <div className="alert-banner-actions">
              <button
                className="btn btn-danger btn-sm"
                onClick={() => openProxyModal('expired')}
              >
                <window.Icon name="globe" size={14} /> Quản Lý Proxy Hết Hạn
              </button>
            </div>
          </section>
        )}

        {/* 3. 2-COLUMN SPLIT LAYOUT: LEFT SIDEBAR (File & Control) + RIGHT PANE (Accounts Grid) */}
        <section className="accounts-split-layout">
          {/* Left Sidebar Pane */}
          <aside className="accounts-sidebar-pane">
            <div className="sidebar-header">
              <div className="sidebar-title-group">
                <div className="sidebar-icon-box">
                  <window.Icon name="layers" size={18} />
                </div>
                <div>
                  <h3>Hồ Sơ & Quản Lý</h3>
                  <span className="sidebar-sub">Chọn File hồ sơ hoặc tạo mới</span>
                </div>
              </div>
            </div>

            {/* Quick Management Actions */}
            <div className="sidebar-actions">
              <button
                className="btn btn-primary btn-sm btn-block"
                onClick={() => openAccountModal(null)}
              >
                <window.Icon name="plus" size={14} /> Thêm Tài Khoản
              </button>
              <div className="sidebar-btn-grid">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => openFileModal(null)}
                >
                  <window.Icon name="folder" size={14} /> File {files?.length > 0 && `(${files.length})`}
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => openProxyModal('all')}
                >
                  <window.Icon name="globe" size={14} /> Proxy {proxies?.length > 0 && `(${proxies.length})`}
                </button>
              </div>
            </div>

            {/* File Profiles Vertical List */}
            <div className="sidebar-file-list-wrap">
              <span className="sidebar-section-lbl">DANH SÁCH FILE BOT</span>
              <window.FileTabsBar
                files={files}
                activeFileId={activeFileId}
                onSwitchFile={handleSwitchFile}
              />
            </div>

            {/* Real-time Server Limit Counters */}
            <window.ServerLimitBanner
              runningHm={runningHm}
              runningDk={runningDk}
              runningTotal={runningTotal}
              maxHm={maxHmTotal}
              maxDk={maxDkTotal}
              maxTotal={maxAccountsTotal}
            />
          </aside>

          {/* Right Main Pane: Accounts Grid */}
          <div className="accounts-main-pane">
            <div className="main-pane-header">
              <div className="main-pane-title-group">
                <div className="sidebar-icon-box">
                  <window.Icon name="users" size={18} />
                </div>
                <div>
                  <h3 className="main-pane-title">
                    {activeFile?.name || 'File Bot'}
                  </h3>
                  <span className="sidebar-sub main-pane-sub">
                    <span className="main-pane-mod-badge">
                      <window.Icon
                        name={activeFile?.modType === 'chipmix' ? 'zap' : activeFile?.modType === 'fish' ? 'fish' : 'gem'}
                        size={12}
                        color={activeFile?.modType === 'chipmix' ? 'var(--apple-purple)' : activeFile?.modType === 'fish' ? 'var(--apple-teal)' : 'var(--apple-blue)'}
                      />
                      <span>{activeFile?.modType === 'chipmix' ? 'Bản ChipMix Full' : activeFile?.modType === 'fish' ? 'Auto Câu Cá' : 'Auto Kim Cương'}</span>
                    </span>
                    <span>•</span>
                    <span>Tổng: <strong className="text-primary">{fileAccounts.length}/{fileMaxAccounts}</strong> nick</span>
                    <span>•</span>
                    <span className="badge-server-quota hm">
                      HM: {totalHmCount}/{fileMaxHm}
                    </span>
                    <span>|</span>
                    <span className="badge-server-quota dk">
                      DK: {totalDkCount}/{fileMaxDk}
                    </span>
                  </span>
                </div>
              </div>

              {/* Header Search & IP Dropdown Selector */}
              <div className="main-pane-tools-cluster">
                {/* 1. Global Search Box */}
                <div className="main-search-wrapper" ref={searchWrapperRef}>
                  <div className="main-search-box">
                    <window.Icon name="search" size={16} color="var(--text-tertiary)" />
                    <input
                      type="text"
                      className="main-search-input"
                      placeholder="Tìm tài khoản, mô tả..."
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSearchOpen(Boolean(e.target.value.trim()));
                      }}
                      onFocus={() => {
                        if (searchQuery.trim()) setSearchOpen(true);
                      }}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="search-clear-btn"
                        onClick={() => {
                          setSearchQuery('');
                          setSearchOpen(false);
                        }}
                        title="Xóa tìm kiếm"
                      >
                        <window.Icon name="x" size={12} />
                      </button>
                    )}
                  </div>

                  {searchOpen && (
                    <div className="search-dropdown-menu">
                      <div className="search-dropdown-header">
                        <span>KẾT QUẢ TÌM KIẾM TOÀN CỤC ({searchResults.length})</span>
                        <span className="search-dropdown-hint">Nhấp để nhảy tới nick</span>
                      </div>
                      {searchResults.length === 0 ? (
                        <div className="search-no-result">Không tìm thấy tài khoản nào khớp "{searchQuery}"</div>
                      ) : (
                        searchResults.map(acc => {
                          const p = (proxies || []).find(x => x.id === acc.proxyId);
                          const tabName = p ? p.name : 'IP Mặc định';
                          const sName = acc.serverId === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ';
                          const fileObj = (files || []).find(f => f.id === acc.fileId);
                          return (
                            <div
                              key={acc.id}
                              className="search-result-item"
                              onClick={() => handleSelectSearchAccount(acc)}
                            >
                              <div className="search-result-user">
                                <window.Icon name="user" size={13} color="var(--apple-blue)" />
                                <strong className="text-primary">{acc.username}</strong>
                                <span className={`badge-server-sm ${acc.serverId === 1 ? 'dk' : 'hm'}`}>
                                  {sName}
                                </span>
                                <span className="badge-file-sm" title={`File hồ sơ: ${fileObj ? fileObj.name : 'Mặc định'}`}>
                                  <window.Icon name="folder" size={10} />
                                  {fileObj ? fileObj.name : 'File'}
                                </span>
                                <span className="badge-ip-slot" title={`Tab mạng: ${tabName}`}>
                                  <window.Icon name={p ? 'shield' : 'globe'} size={10} />
                                  {tabName}
                                </span>
                                {acc.isRunning && (
                                  <span className="badge-online-dot" title="Đang online"></span>
                                )}
                              </div>
                              {acc.note && <div className="search-result-note">{acc.note}</div>}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Dropdown Selector to Switch IP Tabs */}
                <div className="ip-selector-dropdown-wrapper" ref={ipDropdownRef}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm ip-dropdown-btn"
                    onClick={() => setIpDropdownOpen(!ipDropdownOpen)}
                  >
                    <window.Icon name="globe" size={15} color="var(--apple-blue)" />
                    <span className="ip-btn-title">{currentSlotCapacity.label}</span>
                    <span className="ip-btn-badge" title="[Online file này / Slot còn lại toàn server]">
                      {currentSlotCapacity.badgeCount}
                    </span>
                    <window.Icon name="chevronDown" size={12} color="var(--text-tertiary)" />
                  </button>

                  {ipDropdownOpen && (
                    <div className="ip-dropdown-menu">
                      <div className="ip-dropdown-header">CHỌN TAB IP QUẢN LÝ (6 NICK/IP TOÀN SERVER)</div>

                      {/* 1. Tất Cả IP */}
                      <div
                        className={`ip-dropdown-item all-item ${activeIpSlot === 'all' ? 'selected' : ''}`}
                        onClick={() => {
                          setActiveIpSlot('all');
                          setIpDropdownOpen(false);
                        }}
                      >
                        <div className="ip-item-title">
                          <strong className="ip-item-title-all">Tất Cả IP (Toàn Bộ Nick)</strong>
                          <span className="ip-item-count">{slotCapacityAll.badgeCount} slot</span>
                        </div>
                        <div className="ip-item-sub">
                          <span>File này: {slotCapacityAll.fileTotal} nick ({slotCapacityAll.fileRunning} Online)</span> • <span>Server còn: {slotCapacityAll.serverRemaining} slot trống</span>
                        </div>
                      </div>

                      {/* 2. IP Mặc Định */}
                      <div
                        className={`ip-dropdown-item ${activeIpSlot === 'direct' ? 'selected' : ''}`}
                        onClick={() => {
                          setActiveIpSlot('direct');
                          setIpDropdownOpen(false);
                        }}
                      >
                        <div className="ip-item-title">
                          <strong>IP Mặc định (Direct IP)</strong>
                          <span className="ip-item-count">{slotCapacityDirect.badgeCount} slot</span>
                        </div>
                        <div className="ip-item-sub">
                          <span>File này: {slotCapacityDirect.fileTotal} nick (HM: {slotCapacityDirect.directHm}/3 • DK: {slotCapacityDirect.directDk}/3)</span>
                          <span>|</span>
                          <span className={slotCapacityDirect.serverRemaining > 0 ? 'ip-item-status-avail' : 'ip-item-status-full'}>
                            Toàn server: {slotCapacityDirect.globalRunning}/6 Online (Còn {slotCapacityDirect.serverRemaining} slot)
                          </span>
                        </div>
                      </div>

                      {/* 3. Proxies */}
                      {(proxies || []).map(p => {
                        const slot = getSlotCapacity(p.id);
                        return (
                          <div
                            key={p.id}
                            className={`ip-dropdown-item ${activeIpSlot === p.id ? 'selected' : ''}`}
                            onClick={() => {
                              setActiveIpSlot(p.id);
                              setIpDropdownOpen(false);
                            }}
                          >
                            <div className="ip-item-title">
                              <strong className="ip-item-title-proxy">{p.name}</strong>
                              <span className="ip-item-count">{slot.badgeCount} slot</span>
                            </div>
                            <div className="ip-item-sub">
                              <span>File này: {slot.fileTotal} nick (HM: {slot.pHm}/3 • DK: {slot.pDk}/3)</span>
                              <span>|</span>
                              <span className={slot.serverRemaining > 0 ? 'ip-item-status-avail' : 'ip-item-status-full'}>
                                Toàn server: {slot.globalRunning}/6 Online (Còn {slot.serverRemaining} slot)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Accounts Grid */}
            <window.AccountsGrid
              accounts={displayedAccounts}
              proxies={proxies}
              files={files}
              activeFile={activeFile}
              activeIpSlot={activeIpSlot}
              onStartAccount={handleStartAccount}
              onStopAccount={handleStopAccount}
              onSwitchServer={handleSwitchServer}
              onOpenEditAccount={(acc) => openAccountModal(acc)}
              onDeleteAccount={handleDeleteAccount}
              onOpenSetup={openSetupModal}
              onTriggerAuto={handleTriggerAuto}
              onInspectRms={handleInspectRms}
              onOpenLogs={(acc) => setSelectedLogAccount(acc)}
              onRenewAccount={(acc) => setRenewAccount(acc)}
            />
          </div>
        </section>
      </main>
      )}

      {/* Mobile Bottom Dock (3 icon-only tabs: Bot Management / Admin Dashboard / Tài Khoản) */}
      {window.MobileBottomNav && (
        <window.MobileBottomNav
          activeTab={activeView}
          onSelectTab={(tabId) => setActiveView(tabId)}
          customTabs={ADMIN_MOBILE_TABS}
          currentUserEmail={currentUser?.email || ''}
        />
      )}

      {/* Modals Layer */}
      {accountModal.open && (
        <window.AccountModal
          account={accountModal.editing}
          files={files}
          proxies={proxies}
          activeFileId={activeFileId}
          defaultIpSlot={activeIpSlot === 'all' ? 1 : parseInt(activeIpSlot, 10)}
          onClose={() => setAccountModal({ open: false, editing: null })}
          onSaved={(targetFileId) => {
            setAccountModal({ open: false, editing: null });
            if (targetFileId) handleSwitchFile(targetFileId);
            fetchAccounts();
            fetchFiles();
            fetchProxies();
          }}
        />
      )}

      {fileModal.open && (
        <window.FileModal
          file={fileModal.editing}
          files={files}
          activeFileId={activeFileId}
          availableJars={availableJars}
          fetchJars={fetchJars}
          onSwitchFile={handleSwitchFile}
          onDeleteFile={handleDeleteFile}
          onClose={() => setFileModal({ open: false, editing: null })}
          onSaved={() => {
            setFileModal({ open: false, editing: null });
            fetchFiles();
            fetchAccounts();
          }}
        />
      )}

      {proxyModal?.open && (
        <window.ProxyModal
          proxies={proxies}
          initialFilter={proxyModal.initialFilter || 'all'}
          onClose={() => setProxyModal({ open: false, initialFilter: 'all' })}
          onSaveProxy={handleSaveProxy}
          onDeleteProxy={handleDeleteProxy}
          onRefreshProxies={fetchProxies}
        />
      )}

      {settingsModal.open && (
        <window.SettingsModal
          config={settingsModal.config}
          theme={theme}
          setTheme={window.useApp().setTheme}
          onClose={() => setSettingsModal({ open: false, config: null })}
          onSaved={(newPass) => {
            if (newPass) window.ApiClient.setAuthToken(newPass);
            setSettingsModal({ open: false, config: null });
            window.useApp().fetchStatus();
          }}
        />
      )}

      {setupModal?.open && (
        <window.AccountSetupModal
          account={accounts.find(a => a.id === setupModal.account?.id) || setupModal.account}
          allAccounts={accounts}
          files={files}
          activeFile={activeFile}
          initialFeature={setupModal.activeTab}
          onClose={() => setSetupModal({ open: false, account: null, activeTab: 'upThue' })}
          onAccountUpdated={fetchAccounts}
        />
      )}

      {rmsModal.open && (
        <window.RmsInspectorModal
          isOpen={rmsModal.open}
          account={accounts.find(a => a.id === rmsModal.account?.id) || rmsModal.account}
          onClose={() => setRmsModal({ open: false, account: null })}
        />
      )}

      {selectedLogAccount && window.AccountLogsModal && (
        <window.AccountLogsModal
          account={accounts.find(a => a.id === selectedLogAccount.id) || selectedLogAccount}
          isAdmin={true}
          onClose={() => setSelectedLogAccount(null)}
        />
      )}

      {renewAccount && window.RentSlotModal && (
        <window.RentSlotModal
          currentBalance={999999999}
          accountToRenew={renewAccount}
          onClose={() => setRenewAccount(null)}
          onRented={() => {
            fetchAccounts();
          }}
        />
      )}

      {exportModalState && window.ReportExportModal && (
        <window.ReportExportModal
          defaultDataset={exportModalState.dataset}
          defaultFilters={exportModalState.filters}
          onClose={() => setExportModalState(null)}
        />
      )}
    </div>
  );
};
