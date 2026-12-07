/**
 * AppContext (State Management Layer)
 * Manages core bot state, synchronized accounts, files, proxies, and actions.
 */
const { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } = React;

const AppContext = createContext(null);

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600).toString().padStart(2, '0');
  const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function appendUniqueLogs(existing = [], incoming = [], limit = 300) {
  const merged = Array.isArray(existing) ? [...existing] : [];
  const seen = new Set(
    merged.slice(-80).map(l => `${l.timestamp || ''}|${l.accountId || ''}|${l.username || ''}|${l.text || ''}`)
  );
  for (const l of (Array.isArray(incoming) ? incoming : [])) {
    if (!l) continue;
    const key = `${l.timestamp || ''}|${l.accountId || ''}|${l.username || ''}|${l.text || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(l);
  }
  return merged.slice(-limit);
}

function mergeFetchedLogs(fetchedFromServer = [], currentLocal = [], fetchStartedAt = 0, limit = 300) {
  const base = Array.isArray(fetchedFromServer) ? [...fetchedFromServer] : [];
  const seen = new Set(
    base.map(l => `${l.timestamp || ''}|${l.accountId || ''}|${l.username || ''}|${l.text || ''}`)
  );
  for (const l of (Array.isArray(currentLocal) ? currentLocal : [])) {
    if (!l || typeof l._sseReceivedAt !== 'number' || l._sseReceivedAt < (fetchStartedAt - 1000)) {
      continue;
    }
    const key = `${l.timestamp || ''}|${l.accountId || ''}|${l.username || ''}|${l.text || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    base.push(l);
  }
  return base.slice(-limit);
}

window.AppProvider = function AppProvider({ children }) {
  const [status, setStatus] = useState(null);
  const [files, setFiles] = useState([]);
  const [proxies, setProxies] = useState([]);
  const [activeFileId, setActiveFileId] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logFilter, setLogFilter] = useState('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [uptime, setUptime] = useState(0);
  const [availableJars, setAvailableJars] = useState(['avatar_fish_build40.jar']);
  const [theme, setTheme] = useState(() => localStorage.getItem('app_theme') || 'dark');
  const [currentUser, setCurrentUser] = useState(() => window.ApiClient.getCurrentUser());
  const [isAuthenticated, setIsAuthenticated] = useState(() => !!(window.tokenManager && window.tokenManager.getAccessToken()));
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const isAdmin = Boolean(currentUser && String(currentUser.role || '').toLowerCase() === 'admin');

  const sseRef = useRef(null);
  const wsRef = useRef(null);
  const terminalRef = useRef(null);
  const lastFetchAccountsTimeRef = useRef(0);
  const initialHydratedUserIdRef = useRef(null);
  const liveRuntimeRef = useRef({});
  const broadcastChannelRef = useRef(null);
  const tabIdRef = useRef(`tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const mergeAccountsWithLiveRuntime = useCallback((fetchedAccounts = [], fetchStartedAt = 0) => {
    const now = Date.now();
    return (Array.isArray(fetchedAccounts) ? fetchedAccounts : []).map((acc) => {
      if (!acc.isRunning) {
        delete liveRuntimeRef.current[acc.id];
        return { ...acc, stats: acc.stats };
      }

      const accRunKey = acc.pid || acc.runningPid || null;
      let live = liveRuntimeRef.current[acc.id];
      if (live && live.runKey && accRunKey && live.runKey !== accRunKey) {
        delete liveRuntimeRef.current[acc.id];
        live = null;
      }

      let nextStats = acc.stats;

      if (live && live.stats) {
        const fetchedUpdatedAt = acc.stats?.statsUpdatedAt || 0;
        const liveUpdatedAt = live.stats.statsUpdatedAt || 0;
        const isLiveFresher = (liveUpdatedAt > 0 && liveUpdatedAt >= fetchedUpdatedAt) || live.statsTs >= (fetchStartedAt - 200);

        if (isLiveFresher) {
          nextStats = {
            ...(acc.stats || {}),
            ...live.stats,
            ...(acc.stats?.avatarUrl && !live.stats.avatarUrl ? { avatarUrl: acc.stats.avatarUrl } : {}),
            _receivedAt: live.stats._receivedAt || live.statsTs || now
          };
        } else if (acc.stats && live.stats.farmingCountdown === acc.stats.farmingCountdown && live.stats.sellOreTime === acc.stats.sellOreTime) {
          nextStats = {
            ...acc.stats,
            _receivedAt: live.stats._receivedAt || live.statsTs || now
          };
          liveRuntimeRef.current[acc.id] = { ...live, runKey: accRunKey || live.runKey || null, stats: nextStats, statsTs: now };
        } else if (acc.stats) {
          nextStats = { ...acc.stats, _receivedAt: now };
          liveRuntimeRef.current[acc.id] = { ...live, runKey: accRunKey || live.runKey || null, stats: nextStats, statsTs: now };
        }
      } else if (acc.stats) {
        const isFreshSnapshot = !acc.stats.statsUpdatedAt || (now - acc.stats.statsUpdatedAt) <= 10000;
        nextStats = isFreshSnapshot ? { ...acc.stats, _receivedAt: now } : { ...acc.stats };
        liveRuntimeRef.current[acc.id] = { runKey: accRunKey, stats: nextStats, statsTs: now, statsServerTs: 0 };
      }

      if (!live) {
        return { ...acc, stats: nextStats };
      }

      if (accRunKey && !live.runKey) {
        liveRuntimeRef.current[acc.id] = { ...live, runKey: accRunKey };
      }

      const nextAcc = { ...acc, stats: nextStats };
      if (live.accountState && live.accountStateTs >= (fetchStartedAt - 200)) {
        nextAcc.accountState = live.accountState;
      }
      if (live.autoState && live.autoStateTs >= (fetchStartedAt - 200)) {
        nextAcc.autoState = live.autoState;
      }
      if (live.eventState && live.eventStateTs >= (fetchStartedAt - 200)) {
        nextAcc.eventState = live.eventState;
      }
      return nextAcc;
    });
  }, []);

  // Check session via HttpOnly Cookie refresh on mount
  useEffect(() => {
    let isMounted = true;
    let textSwapTimer = null;

    async function initAuth() {
      const startTime = Date.now();
      const MIN_LOADING_TIME = 1600;

      // Chuyển sang câu thứ 2 sớm hơn (sau 250ms khi React bắt đầu),
      // vì câu thứ nhất đã hiển thị suốt thời gian tải HTML + Scripts của index.html (~1 giây)
      textSwapTimer = setTimeout(() => {
        if (!isMounted) return;
        const textEl = document.getElementById('app-loader-text');
        if (textEl) {
          textEl.classList.add('fade-swap');
          setTimeout(() => {
            if (!isMounted) return;
            textEl.textContent = 'Mong rằng đó là trải nghiệm tuyệt vời...';
            textEl.classList.remove('fade-swap');
          }, 200);
        }
      }, 250);

      const finalizeLoading = async () => {
        const elapsed = Date.now() - startTime;
        if (elapsed < MIN_LOADING_TIME) {
          await new Promise(resolve => setTimeout(resolve, MIN_LOADING_TIME - elapsed));
        }
      };

      try {
        if (window.authService) {
          const refRes = await window.authService.refresh();
          if (refRes && refRes.success && refRes.data && refRes.data.accessToken) {
            const meRes = await window.authService.getMe();
            if (isMounted && meRes && meRes.success && meRes.data) {
              const userData = meRes.data;
              const isAdmin = String(userData.role || '').toLowerCase() === 'admin';

              initialHydratedUserIdRef.current = userData.id || userData.email || 'hydrated';
              setCurrentUser(userData);
              setIsAuthenticated(true);
              window.ApiClient.setCurrentUser(userData);

              // Pre-fetch critical data in parallel so the page is 100% loaded before reveal
              const accountsFetchStartedAt = Date.now();
              const preTasks = [
                window.ApiClient.getAccounts().then(res => {
                  if (res && res.success) setAccounts(mergeAccountsWithLiveRuntime(res.accounts || [], accountsFetchStartedAt));
                }).catch(() => { }),
                window.ApiClient.getStatus().then(res => {
                  if (res && res.success) {
                    setStatus(res);
                    setActiveFileId(prev => prev || res.activeFileId || 'file_1');
                  }
                }).catch(() => { })
              ];

              if (window.billingService) {
                preTasks.push(
                  window.billingService.getBalance().then(res => {
                    if (res && res.data && typeof res.data.balance === 'number') {
                      window.__initialBalance = res.data.balance;
                    }
                  }).catch(() => { }),
                  window.billingService.getPolicy().then(res => {
                    if (res && res.data) {
                      window.__initialPolicy = res.data;
                    }
                  }).catch(() => { })
                );
              }

              if (isAdmin) {
                const logsFetchStartedAt = Date.now();
                preTasks.push(
                  window.ApiClient.getFiles().then(res => {
                    if (res && res.success) setFiles(res.files || []);
                  }).catch(() => { }),
                  window.ApiClient.getProxies().then(res => {
                    if (res && res.success) setProxies(res.proxies || []);
                  }).catch(() => { }),
                  window.ApiClient.getLogs().then(res => {
                    if (res && res.success) setLogs(prev => mergeFetchedLogs(res.logs || [], prev, logsFetchStartedAt, 300));
                  }).catch(() => { }),
                  window.ApiClient.getAvailableJars().then(res => {
                    if (res && res.success) setAvailableJars(res.jars || []);
                  }).catch(() => { })
                );
              }

              await Promise.all(preTasks);

              await finalizeLoading();
              if (!isMounted) return;
              setIsAuthLoading(false);
              return;
            }
          }
        }
      } catch (err) { }

      await finalizeLoading();
      if (isMounted) {
        setIsAuthenticated(false);
        setCurrentUser(null);
        window.ApiClient.setCurrentUser(null);
        setIsAuthLoading(false);
      }
    }

    initAuth();

    // Listen to unauthorized event
    const handleUnauthorized = () => {
      if (isMounted) {
        initialHydratedUserIdRef.current = null;
        liveRuntimeRef.current = {};
        if (sseRef.current) {
          try { sseRef.current.close(); } catch (e) {}
          sseRef.current = null;
        }
        if (wsRef.current) {
          try { wsRef.current.close(); } catch (e) {}
          wsRef.current = null;
        }
        setAccounts([]);
        setFiles([]);
        setProxies([]);
        setLogs([]);
        setStatus(null);
        setIsAuthenticated(false);
        setCurrentUser(null);
        window.ApiClient.setCurrentUser(null);
      }
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => {
      isMounted = false;
      if (textSwapTimer) clearTimeout(textSwapTimer);
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, []);

  const loginUser = useCallback((user, token) => {
    if (token && window.tokenManager) {
      window.tokenManager.setAccessToken(token);
    }
    // Clean old state immediately to prevent ghost accounts across user sessions
    liveRuntimeRef.current = {};
    setAccounts([]);
    setFiles([]);
    setProxies([]);
    setLogs([]);
    setStatus(null);
    setCurrentUser(user);
    setIsAuthenticated(true);
    if (user) window.ApiClient.setCurrentUser(user);
  }, []);

  const logoutUser = useCallback(async () => {
    initialHydratedUserIdRef.current = null;
    liveRuntimeRef.current = {};
    if (broadcastChannelRef.current) {
      try {
        broadcastChannelRef.current.postMessage({
          channel: 'avatar_realtime_v1',
          senderTabId: tabIdRef.current,
          type: 'auth:logout'
        });
      } catch (e) {}
    }
    try {
      if (window.authService) await window.authService.logout();
    } catch (e) { }
    if (sseRef.current) {
      try { sseRef.current.close(); } catch (e) {}
      sseRef.current = null;
    }
    if (wsRef.current) {
      try { wsRef.current.close(); } catch (e) {}
      wsRef.current = null;
    }
    setAccounts([]);
    setFiles([]);
    setProxies([]);
    setLogs([]);
    setStatus(null);
    setCurrentUser(null);
    setIsAuthenticated(false);
    window.ApiClient.setCurrentUser(null);
  }, []);

  // Theme Sync
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('app_theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (broadcastChannelRef.current) {
        try {
          broadcastChannelRef.current.postMessage({
            channel: 'avatar_realtime_v1',
            senderTabId: tabIdRef.current,
            type: 'theme:change',
            payload: next
          });
        } catch (e) {}
      }
      return next;
    });
  }, []);

  // Fetchers
  const fetchStatus = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await window.ApiClient.getStatus();
      if (data.success) {
        setStatus(data);
        setActiveFileId(prev => prev || data.activeFileId || 'file_1');
      }
    } catch (e) { }
  }, [isAdmin]);

  const fetchFiles = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await window.ApiClient.getFiles();
      if (data.success) {
        setFiles(data.files || []);
        setActiveFileId(prev => prev || data.activeFileId || (data.files && data.files[0] ? data.files[0].id : 'file_1'));
      }
    } catch (e) { }
  }, [isAdmin]);

  const fetchProxies = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await window.ApiClient.getProxies();
      if (data.success) {
        setProxies(data.proxies || []);
      }
    } catch (e) { }
  }, [isAdmin]);

  const fetchAccounts = useCallback(async (immediate = false) => {
    const now = Date.now();
    if (!immediate && (now - lastFetchAccountsTimeRef.current < 400)) {
      return;
    }
    lastFetchAccountsTimeRef.current = now;
    const fetchStartedAt = now;
    try {
      const data = await window.ApiClient.getAccounts();
      if (data.success) {
        setAccounts(mergeAccountsWithLiveRuntime(data.accounts || [], fetchStartedAt));
      }
    } catch (e) { }
  }, [mergeAccountsWithLiveRuntime]);

  const fetchJars = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await window.ApiClient.getAvailableJars();
      if (data.success) setAvailableJars(data.jars || []);
    } catch (e) { }
  }, [isAdmin]);

  const fetchLogs = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const fetchStartedAt = Date.now();
      const data = await window.ApiClient.getLogs();
      if (data.success) setLogs(prev => mergeFetchedLogs(data.logs || [], prev, fetchStartedAt, 300));
    } catch (e) { }
  }, [isAdmin]);

  // SSE Stream & Synchronization
  useEffect(() => {
    if (!isAuthenticated || !currentUser) return;

    const isAdmin = String(currentUser.role || '').toLowerCase() === 'admin';
    const currentKey = currentUser.id || currentUser.email || 'hydrated';
    const skipInitialBurst = Boolean(initialHydratedUserIdRef.current && initialHydratedUserIdRef.current === currentKey);
    if (skipInitialBurst) {
      initialHydratedUserIdRef.current = null;
    }

    if (!skipInitialBurst) {
      // Fetch fresh status and accounts when logging in manually or switching user
      fetchStatus();
      fetchAccounts();

      if (isAdmin) {
        fetchFiles();
        fetchProxies();
        fetchJars();
        fetchLogs();
      } else {
        setFiles([]);
        setProxies([]);
        setLogs([]);
      }
    }

    let isCancelled = false;
    let reconnectTimer = null;
    let botStatusTimer = null;
    let logFlushTimer = null;
    let pendingLogs = [];
    let hasConnectedOnce = false;
    let lastSseOwnActivityAt = Date.now();
    let lastLiveDataPushAt = Date.now();
    let activeTransport = 'none';
    window.__appSseActive = true;

    const expectedUserId = currentUser?.id ? String(currentUser.id) : '';
    const expectedRole = String(currentUser?.role || 'USER').toUpperCase();
    const tabId = tabIdRef.current;

    const bc = (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function')
      ? new window.BroadcastChannel('avatar_realtime_v1')
      : null;
    broadcastChannelRef.current = bc;

    const postCrossTab = (type, payload) => {
      if (!bc || isCancelled) return;
      try {
        bc.postMessage({
          channel: 'avatar_realtime_v1',
          senderTabId: tabId,
          userId: expectedUserId,
          role: expectedRole,
          type,
          payload
        });
      } catch (e) {}
    };

    const STATS_COMPARE_KEYS = [
      'coins', 'gold', 'lockedGold', 'targetCoins', 'earnedCoins', 'collectedHearts',
      'kcx', 'nhb', 'fishCaught', 'sharkCaught', 'fishKcx', 'farmingCountdown',
      'farmingTime', 'sellOreTime', 'farmingRemainingMs', 'sellOreRemainingMs',
      'currentZone', 'isAutoRunning', 'autoType', 'farmingStatus', 'currentAction',
      'startedAt', 'expiresAt', 'isTargetReached', 'targetReachedReason',
      'isFishMod', 'modType', 'avatarUrl'
    ];

    const handleLogEvent = (log, fromBroadcast = false) => {
      if (!log) return;
      if (!fromBroadcast) {
        log._sseReceivedAt = log._sseReceivedAt || Date.now();
        postCrossTab('log', log);
      }
      window.dispatchEvent(new CustomEvent('sse:log', { detail: log }));
      if (!logFlushTimer) {
        setLogs((prev) => appendUniqueLogs(prev, [log], 300));
        logFlushTimer = setTimeout(() => {
          logFlushTimer = null;
          if (pendingLogs.length === 0) return;
          const batch = pendingLogs;
          pendingLogs = [];
          setLogs((prev) => appendUniqueLogs(prev, batch, 300));
        }, 80);
      } else {
        pendingLogs.push(log);
      }
    };

    const handleBotStatusChanged = (payload = null, fromBroadcast = false) => {
      if (payload && payload.accountId && (payload.running === false || payload.isRunning === false)) {
        delete liveRuntimeRef.current[payload.accountId];
      }
      if (!fromBroadcast) postCrossTab('bot-status-changed', payload || { timestamp: Date.now() });
      if (botStatusTimer) clearTimeout(botStatusTimer);
      botStatusTimer = setTimeout(() => {
        fetchAccounts();
        if (isAdmin) {
          fetchStatus();
          fetchFiles();
          fetchProxies();
        }
      }, 120);
    };

    const handleProxyStatusChanged = (fromBroadcast = false) => {
      if (!fromBroadcast) postCrossTab('proxy-status-changed', { timestamp: Date.now() });
      fetchAccounts();
      if (isAdmin) {
        fetchProxies();
      }
    };

    const handleBalanceUpdated = (payload, fromBroadcast = false) => {
      if (!payload) return;
      if (!fromBroadcast) postCrossTab('balance-updated', payload);
      if (!payload.userId || String(payload.userId) === expectedUserId) {
        if (typeof payload.newBalance === 'number') {
          window.__initialBalance = payload.newBalance;
        }
        window.dispatchEvent(new CustomEvent('balance:updated', { detail: payload }));
      }
    };

    const handleBotStatsEvent = (payload, fromBroadcast = false) => {
      if (!payload || !payload.accountId || !payload.stats) return;
      const now = Date.now();
      const liveEntry = liveRuntimeRef.current[payload.accountId] || {};
      const incomingServerTs = typeof payload._serverTs === 'number' ? payload._serverTs : 0;
      if (incomingServerTs && liveEntry.statsServerTs && incomingServerTs < liveEntry.statsServerTs) {
        return;
      }

      const prevLiveStats = liveEntry.stats;
      if (
        payload.stats.statsUpdatedAt &&
        prevLiveStats?.statsUpdatedAt &&
        payload.stats.statsUpdatedAt < prevLiveStats.statsUpdatedAt
      ) {
        return;
      }

      const hasNewStatsTick =
        (payload.stats.statsUpdatedAt && payload.stats.statsUpdatedAt !== prevLiveStats?.statsUpdatedAt) ||
        payload.stats.farmingCountdown !== prevLiveStats?.farmingCountdown ||
        payload.stats.sellOreTime !== prevLiveStats?.sellOreTime;

      const receivedAt = hasNewStatsTick
        ? (payload.stats._receivedAt || now)
        : (prevLiveStats?._receivedAt || payload.stats._receivedAt || now);

      const incomingStats = { ...payload.stats, _receivedAt: receivedAt };
      const mergedStats = { ...(prevLiveStats || {}), ...incomingStats };
      const isDuplicate = Boolean(
        prevLiveStats &&
        STATS_COMPARE_KEYS.every((k) => prevLiveStats[k] === mergedStats[k])
      );

      liveRuntimeRef.current[payload.accountId] = {
        ...liveEntry,
        stats: mergedStats,
        statsTs: now,
        statsServerTs: incomingServerTs || liveEntry.statsServerTs || 0
      };

      if (!fromBroadcast) {
        postCrossTab('bot-stats', { ...payload, stats: incomingStats });
      }

      if (isDuplicate) return;

      setAccounts(prev => {
        let changed = false;
        const next = prev.map(acc => {
          if (acc.id !== payload.accountId) return acc;
          changed = true;
          return { ...acc, stats: { ...acc.stats, ...incomingStats } };
        });
        return changed ? next : prev;
      });
    };

    const handleAccountStatusEvent = (payload, fromBroadcast = false) => {
      if (!payload || !payload.accountId || !payload.state) return;
      const now = Date.now();
      const liveEntry = liveRuntimeRef.current[payload.accountId] || {};
      const incomingServerTs = typeof payload._serverTs === 'number' ? payload._serverTs : 0;
      if (incomingServerTs && liveEntry.accountStateServerTs && incomingServerTs < liveEntry.accountStateServerTs) {
        return;
      }
      if (liveEntry.accountState && JSON.stringify(liveEntry.accountState) === JSON.stringify(payload.state)) {
        return;
      }
      liveRuntimeRef.current[payload.accountId] = {
        ...liveEntry,
        accountState: payload.state,
        accountStateTs: now,
        accountStateServerTs: incomingServerTs || liveEntry.accountStateServerTs || 0
      };
      if (!fromBroadcast) postCrossTab('bot-account-status', payload);
      setAccounts(prev => prev.map(acc => (acc.id === payload.accountId ? { ...acc, accountState: payload.state } : acc)));
    };

    const handleAutoStatusEvent = (payload, fromBroadcast = false) => {
      if (!payload || !payload.accountId || !payload.autoState) return;
      const now = Date.now();
      const liveEntry = liveRuntimeRef.current[payload.accountId] || {};
      const incomingServerTs = typeof payload._serverTs === 'number' ? payload._serverTs : 0;
      if (incomingServerTs && liveEntry.autoStateServerTs && incomingServerTs < liveEntry.autoStateServerTs) {
        return;
      }
      if (liveEntry.autoState && JSON.stringify(liveEntry.autoState) === JSON.stringify(payload.autoState)) {
        return;
      }
      liveRuntimeRef.current[payload.accountId] = {
        ...liveEntry,
        autoState: payload.autoState,
        autoStateTs: now,
        autoStateServerTs: incomingServerTs || liveEntry.autoStateServerTs || 0
      };
      if (!fromBroadcast) postCrossTab('bot-auto-status', payload);
      setAccounts(prev => prev.map(acc => (acc.id === payload.accountId ? { ...acc, autoState: payload.autoState } : acc)));
    };

    const handleEventStatusEvent = (payload, fromBroadcast = false) => {
      if (!payload || !payload.accountId || !payload.eventState) return;
      const now = Date.now();
      const liveEntry = liveRuntimeRef.current[payload.accountId] || {};
      const incomingServerTs = typeof payload._serverTs === 'number' ? payload._serverTs : 0;
      if (incomingServerTs && liveEntry.eventStateServerTs && incomingServerTs < liveEntry.eventStateServerTs) {
        return;
      }
      if (liveEntry.eventState && JSON.stringify(liveEntry.eventState) === JSON.stringify(payload.eventState)) {
        return;
      }
      liveRuntimeRef.current[payload.accountId] = {
        ...liveEntry,
        eventState: payload.eventState,
        eventStateTs: now,
        eventStateServerTs: incomingServerTs || liveEntry.eventStateServerTs || 0
      };
      if (!fromBroadcast) postCrossTab('bot-event-status', payload);
      setAccounts(prev => prev.map(acc => (acc.id === payload.accountId ? { ...acc, eventState: payload.eventState } : acc)));
      window.dispatchEvent(new CustomEvent('sse:bot-event-status', { detail: payload }));
    };

    const handleClearLogsEvent = (fromBroadcast = false) => {
      if (!fromBroadcast) postCrossTab('clear-logs', { timestamp: Date.now() });
      pendingLogs = [];
      if (logFlushTimer) {
        clearTimeout(logFlushTimer);
        logFlushTimer = null;
      }
      setLogs([]);
      window.dispatchEvent(new CustomEvent('sse:clear-logs'));
    };

    if (bc) {
      bc.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || msg.channel !== 'avatar_realtime_v1' || msg.senderTabId === tabId) return;
        if (msg.type === 'theme:change' && (msg.payload === 'dark' || msg.payload === 'light')) {
          setTheme(msg.payload);
          return;
        }
        if (msg.type === 'auth:logout') {
          window.dispatchEvent(new CustomEvent('auth:unauthorized'));
          return;
        }
        if (String(msg.userId || '') !== expectedUserId || String(msg.role || '').toUpperCase() !== expectedRole) {
          return;
        }
        if (msg.type === 'log') handleLogEvent(msg.payload, true);
        else if (msg.type === 'bot-stats') handleBotStatsEvent(msg.payload, true);
        else if (msg.type === 'bot-account-status') handleAccountStatusEvent(msg.payload, true);
        else if (msg.type === 'bot-auto-status') handleAutoStatusEvent(msg.payload, true);
        else if (msg.type === 'bot-event-status') handleEventStatusEvent(msg.payload, true);
        else if (msg.type === 'bot-status-changed') handleBotStatusChanged(msg.payload, true);
        else if (msg.type === 'proxy-status-changed') handleProxyStatusChanged(true);
        else if (msg.type === 'balance-updated') handleBalanceUpdated(msg.payload, true);
        else if (msg.type === 'clear-logs') handleClearLogsEvent(true);
      };
    }

      const handleConnected = () => {
        if (hasConnectedOnce) {
          fetchAccounts();
          if (isAdmin) {
            fetchLogs();
            fetchStatus();
          }
          window.dispatchEvent(new CustomEvent('sse:reconnected'));
        }
        hasConnectedOnce = true;
      };

      const handleJreProgress = (p) => {
        if (!p) return;
        if (window.__setJreProgress) {
          window.__setJreProgress({ visible: true, percent: p.percent || 0, message: p.message || '' });
        }
        if (p.ready) {
          setTimeout(() => {
            if (window.__setJreProgress) {
              window.__setJreProgress(prev => ({ ...prev, visible: false }));
            }
            fetchStatus();
          }, 2000);
        }
      };

      const routeRealtimeEvent = (eventType, payload) => {
        lastSseOwnActivityAt = Date.now();
        if (eventType !== 'ping' && eventType !== 'connected') {
          lastLiveDataPushAt = Date.now();
        }
        if (eventType === 'connected') handleConnected();
        else if (eventType === 'log') handleLogEvent(payload, false);
        else if (eventType === 'bot-status-changed') handleBotStatusChanged(payload, false);
        else if (eventType === 'proxy-status-changed') handleProxyStatusChanged(false);
        else if (eventType === 'balance-updated') handleBalanceUpdated(payload, false);
        else if (eventType === 'bot-stats') handleBotStatsEvent(payload, false);
        else if (eventType === 'bot-account-status') handleAccountStatusEvent(payload, false);
        else if (eventType === 'bot-auto-status') handleAutoStatusEvent(payload, false);
        else if (eventType === 'bot-event-status') handleEventStatusEvent(payload, false);
        else if (eventType === 'clear-logs') handleClearLogsEvent(false);
        else if (eventType === 'jre_progress') handleJreProgress(payload);
      };

      const connectSSE = async () => {
        if (isCancelled) return;
        if (sseRef.current) {
          try { sseRef.current.close(); } catch (e) {}
          sseRef.current = null;
        }
        if (wsRef.current) {
          try { wsRef.current.close(); } catch (e) {}
          wsRef.current = null;
        }

        let ticket = '';
        try {
          const ticketRes = window.systemService && window.systemService.issueSseTicket
            ? await window.systemService.issueSseTicket()
            : null;
          ticket = ticketRes?.ticket || ticketRes?.data?.ticket || '';
        } catch (err) {
          ticket = '';
        }

        if (isCancelled) return;
        if (!ticket) {
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => connectRealtime(false), 4000);
          return;
        }

        activeTransport = 'sse';
        const es = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`);
        sseRef.current = es;
        lastSseOwnActivityAt = Date.now();

        es.onmessage = (e) => {
          lastSseOwnActivityAt = Date.now();
          try {
            const msg = JSON.parse(e.data);
            if (msg && msg.type === 'connected') handleConnected();
          } catch (err) { }
        };

        es.addEventListener('ping', () => {
          lastSseOwnActivityAt = Date.now();
        });

        ['log', 'bot-status-changed', 'proxy-status-changed', 'balance-updated', 'bot-stats', 'bot-account-status', 'bot-auto-status', 'bot-event-status', 'clear-logs', 'jre_progress'].forEach((evName) => {
          es.addEventListener(evName, (e) => {
            try {
              const payload = e.data ? JSON.parse(e.data) : {};
              routeRealtimeEvent(evName, payload);
            } catch (err) { }
          });
        });

        es.onerror = () => {
          try { es.close(); } catch (err) {}
          if (sseRef.current === es) {
            sseRef.current = null;
          }
          if (!isCancelled) {
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => connectRealtime(false), 4000);
          }
        };
      };

      const connectRealtime = async (preferSse = false) => {
        if (isCancelled) return;
        if (preferSse || typeof window === 'undefined' || typeof window.WebSocket !== 'function') {
          return connectSSE();
        }

        if (sseRef.current) {
          try { sseRef.current.close(); } catch (e) {}
          sseRef.current = null;
        }
        if (wsRef.current) {
          try { wsRef.current.close(); } catch (e) {}
          wsRef.current = null;
        }

        let ticket = '';
        try {
          const ticketRes = window.systemService && window.systemService.issueSseTicket
            ? await window.systemService.issueSseTicket()
            : null;
          ticket = ticketRes?.ticket || ticketRes?.data?.ticket || '';
        } catch (err) {
          ticket = '';
        }

        if (isCancelled) return;
        if (!ticket) {
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => connectRealtime(false), 4000);
          return;
        }

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProto}//${window.location.host}/api/ws?ticket=${encodeURIComponent(ticket)}`;
        let wsOpened = false;
        let wsConnectTimeout = null;

        try {
          const ws = new window.WebSocket(wsUrl);
          wsRef.current = ws;
          lastSseOwnActivityAt = Date.now();

          wsConnectTimeout = setTimeout(() => {
            if (!wsOpened && !isCancelled) {
              try { ws.close(); } catch (e) {}
            }
          }, 3500);

          ws.onopen = () => {
            wsOpened = true;
            activeTransport = 'ws';
            lastSseOwnActivityAt = Date.now();
            if (wsConnectTimeout) clearTimeout(wsConnectTimeout);
          };

          ws.onmessage = (e) => {
            try {
              const frame = JSON.parse(e.data);
              if (frame && frame.event) {
                routeRealtimeEvent(frame.event, frame.data);
              }
            } catch (err) {}
          };

          ws.onerror = () => {
            if (wsConnectTimeout) clearTimeout(wsConnectTimeout);
          };

          ws.onclose = () => {
            if (wsConnectTimeout) clearTimeout(wsConnectTimeout);
            if (wsRef.current === ws) {
              wsRef.current = null;
            }
            if (isCancelled) return;
            if (!wsOpened) {
              activeTransport = 'sse';
              connectSSE();
            } else {
              activeTransport = 'none';
              if (reconnectTimer) clearTimeout(reconnectTimer);
              reconnectTimer = setTimeout(() => connectRealtime(false), 3000);
            }
          };
        } catch (wsErr) {
          if (wsConnectTimeout) clearTimeout(wsConnectTimeout);
          connectSSE();
        }
      };

      connectRealtime(false);

      const startupCatchupTimer = setTimeout(() => {
        if (!isCancelled && !hasConnectedOnce && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
          fetchAccounts();
        }
      }, 5000);

      const adaptiveSyncInterval = setInterval(() => {
        if (isCancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        if (activeTransport !== 'ws' && (Date.now() - lastLiveDataPushAt > 6000)) {
          fetchAccounts();
        }
      }, 3000);

      const sseWatchdogInterval = setInterval(() => {
        if (isCancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const staleLimitMs = activeTransport === 'ws' ? 35000 : (hasConnectedOnce ? 75000 : 120000);
        if (Date.now() - lastSseOwnActivityAt > staleLimitMs) {
          if (wsRef.current) {
            try { wsRef.current.close(); } catch (e) {}
            wsRef.current = null;
          }
          if (sseRef.current) {
            try { sseRef.current.close(); } catch (e) {}
            sseRef.current = null;
          }
          lastSseOwnActivityAt = Date.now();
          connectRealtime(false);
          fetchAccounts();
        }
      }, 10000);

    // Chỉ đồng bộ dự phòng 60s/lần khi tab đang hiển thị (đã có SSE thời gian thực)
    const syncInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchStatus();
      fetchAccounts();
    }, 60000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchStatus();
        fetchAccounts();
        if (isAdmin) {
          fetchProxies();
          fetchFiles();
          fetchLogs();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      isCancelled = true;
      window.__appSseActive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (botStatusTimer) clearTimeout(botStatusTimer);
      if (logFlushTimer) clearTimeout(logFlushTimer);
      clearTimeout(startupCatchupTimer);
      clearInterval(adaptiveSyncInterval);
      clearInterval(sseWatchdogInterval);
      pendingLogs = [];
      if (bc) {
        try { bc.close(); } catch (e) {}
        if (broadcastChannelRef.current === bc) {
          broadcastChannelRef.current = null;
        }
      }
      if (wsRef.current) {
        try { wsRef.current.close(); } catch (e) {}
        wsRef.current = null;
      }
      if (sseRef.current) {
        try { sseRef.current.close(); } catch (e) {}
        sseRef.current = null;
      }
      clearInterval(syncInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAuthenticated, currentUser, fetchStatus, fetchFiles, fetchProxies, fetchAccounts, fetchLogs, fetchJars]);

  // Terminal Auto Scroll
  useEffect(() => {
    if (autoScroll && terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, autoScroll, isAuthLoading]);

  // Uptime Tick (kept as constant 0 to avoid 1s full-tree re-renders)
  const isAnyRunning = Boolean(status?.bot?.runningCount > 0 || status?.bot?.running);

  // Computations
  const activeFile = useMemo(() => {
    return files.find(f => f.id === activeFileId) || files[0] || null;
  }, [files, activeFileId]);

  const fileAccounts = useMemo(() => {
    const effectiveFileId = activeFileId || activeFile?.id || 'file_1';
    return accounts.filter(a => (a.fileId || 'file_1') === effectiveFileId);
  }, [accounts, activeFileId, activeFile]);

  const filteredLogs = useMemo(() => {
    if (!logFilter || logFilter === 'all') return logs;
    return logs.filter(l => l.username === logFilter || (l.text && l.text.includes(`[${logFilter}]`)));
  }, [logs, logFilter]);

  const runningHm = useMemo(() => {
    return fileAccounts.filter(a => a.isRunning && parseInt(a.serverId, 10) === 0).length;
  }, [fileAccounts]);

  const runningDk = useMemo(() => {
    return fileAccounts.filter(a => a.isRunning && parseInt(a.serverId, 10) === 1).length;
  }, [fileAccounts]);

  const runningTotal = runningHm + runningDk;

  // Actions
  const handleStartAccount = async (id) => {
    delete liveRuntimeRef.current[id];
    try {
      const data = await window.ApiClient.startAccount(id);
      if (!data.success && window.showAlert) window.showAlert(data.message || 'Lỗi khởi chạy nick', 'Lỗi Khởi Chạy', 'error');
    } catch (err) {
      if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
    } finally {
      fetchAccounts();
      fetchStatus();
      fetchFiles();
      fetchProxies();
    }
  };

  const handleStopAccount = async (id, username) => {
    if (!window.showConfirm) return;
    window.showConfirm(`Dừng treo tài khoản [${username}]?`, async () => {
      try {
        const data = await window.ApiClient.stopAccount(id);
        delete liveRuntimeRef.current[id];
        if (!data.success && window.showAlert) window.showAlert(data.message || 'Lỗi dừng nick', 'Lỗi', 'error');
        fetchAccounts();
        fetchStatus();
        fetchFiles();
        fetchProxies();
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleTriggerAuto = async (id, autoType = 'farm', action = 'start', maybeAction) => {
    let finalAutoType = autoType;
    let finalAction = action;

    // Phòng thủ nếu caller truyền dạng (id, username, autoType, action)
    if (maybeAction !== undefined) {
      finalAutoType = action;
      finalAction = maybeAction;
    }

    try {
      const data = await window.ApiClient.triggerAuto(id, finalAutoType, finalAction);
      if (!data.success && window.showAlert) {
        window.showAlert(data.message || 'Lỗi thực hiện lệnh Auto', 'Lỗi Auto', 'error');
      }
      fetchAccounts();
      fetchStatus();
    } catch (err) {
      if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
    }
  };

  const handleStartAllFile = async () => {
    try {
      const data = await window.ApiClient.startAllFile();
      if (!data.success && window.showAlert) window.showAlert(data.message || 'Lỗi chạy bot', 'Lỗi Khởi Chạy', 'error');
      fetchAccounts();
      fetchStatus();
      fetchFiles();
      fetchProxies();
    } catch (err) {
      if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
    }
  };

  const handleStopAll = async () => {
    if (!window.showConfirm) return;
    window.showConfirm('Dừng toàn bộ bot đang chạy?', async () => {
      try {
        const data = await window.ApiClient.stopAll();
        if (!data.success && window.showAlert) window.showAlert(data.message || 'Lỗi dừng tất cả bot', 'Lỗi', 'error');
        fetchAccounts();
        fetchStatus();
        fetchFiles();
        fetchProxies();
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleRestartAll = async () => {
    if (!window.showConfirm) return;
    window.showConfirm('Khởi động lại toàn bộ bot?', async () => {
      try {
        const data = await window.ApiClient.restartAll();
        if (!data.success && window.showAlert) window.showAlert(data.message || 'Lỗi khởi động lại', 'Lỗi Khởi Động Lại', 'error');
        setTimeout(() => {
          fetchAccounts();
          fetchStatus();
          fetchFiles();
          fetchProxies();
        }, 1800);
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleSwitchServer = async (id, username, currentServerId) => {
    const newServerId = currentServerId === 0 ? 1 : 0;
    const newServerName = newServerId === 0 ? 'Hoàn Mỹ' : 'Diệu Kỳ';
    if (!window.showConfirm) return;
    window.showConfirm(`Chuyển tài khoản [${username}] sang Server [${newServerName}]?`, async () => {
      try {
        const data = await window.ApiClient.switchAccountServer(id, newServerId);
        if (data.success) {
          fetchAccounts();
          fetchFiles();
          fetchStatus();
        } else if (window.showAlert) {
          window.showAlert(data.message || 'Lỗi đổi server', 'Lỗi Đổi Server', 'error');
        }
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleDeleteAccount = async (id, username, accountObj = null) => {
    if (!window.showConfirm) return;
    const targetAcc = accountObj || (accounts || []).find(a => a.id === id);

    // XỬ LÝ DÀNH RIÊNG CHO SLOT BOT THUÊ (HỦY SLOT HOÀN TIỀN DƯ VỀ VÍ)
    if (targetAcc && targetAcc.rentalPlan) {
      let cancelFeePercent = 10;
      try {
        if (window.rentalService && window.rentalService.getPlans) {
          const plansRes = await window.rentalService.getPlans();
          if (plansRes?.data?.cancellationFeePercent !== undefined && plansRes?.data?.cancellationFeePercent !== null) {
            const parsed = parseInt(plansRes.data.cancellationFeePercent, 10);
            if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
              cancelFeePercent = parsed;
            }
          }
        }
      } catch (e) {}

      const remainingMs = targetAcc.rentalExpiresAt ? Math.max(0, new Date(targetAcc.rentalExpiresAt).getTime() - Date.now()) : 0;
      const remainingDays = Math.floor(remainingMs / 86400000);
      const remainingHours = Math.floor((remainingMs % 86400000) / 3600000);
      const timeStr = remainingDays > 0 ? `${remainingDays} ngày ${remainingHours} giờ` : `${remainingHours} giờ`;

      const effectivePrice = targetAcc.effectivePriceMonth ?? 50000;
      const remainingSeconds = Math.round(remainingMs / 1000);
      const totalMonthSeconds = 30 * 86400;
      const grossRefund = remainingSeconds > 0 ? Math.floor((remainingSeconds / totalMonthSeconds) * effectivePrice) : 0;
      const cancelFee = Math.floor((grossRefund * cancelFeePercent) / 100);
      const netRefund = Math.max(0, grossRefund - cancelFee);

      const confirmContent = remainingMs > 0 ? (
        <div className="plan-confirm-dialog">
          <div>
            Bạn đang yêu cầu hủy Slot bot <strong>[{username || targetAcc.id}]</strong> (Gói <strong>{targetAcc.rentalPlan}</strong>).
          </div>

          <div className="plan-confirm-notice">
            <div className="plan-confirm-notice-header">
              <window.Icon name="clock" size={16} /> Thông tin thời gian & Đơn giá:
            </div>
            <div>• Thời gian còn lại: <strong>{timeStr}</strong></div>
            <div>
              • Đơn giá gói thực tế: <strong>{window.formatters.formatMoney(effectivePrice, true)}/tháng</strong>{' '}
              {window.InfoTooltip && (
                <window.InfoTooltip
                  title="Đơn giá gói thực tế là gì?"
                  text="Là đơn giá bình quân gia quyền theo số tiền bạn đã thực trả (đã trừ voucher/khuyến mãi hoặc chia đều nếu có ngày tặng miễn phí 0đ), dùng làm căn cứ hoàn tiền minh bạch."
                />
              )}
            </div>
            <div>
              • Phí hủy dịch vụ ({cancelFeePercent}%):{' '}
              {window.InfoTooltip && (
                <window.InfoTooltip
                  title="Phí hủy dịch vụ"
                  text="Phí vận hành được khấu trừ trên giá trị thời gian còn lại theo cấu hình hiện hành của hệ thống."
                />
              )}{' '}
              <strong className={cancelFeePercent > 0 ? 'plan-refund-fee-danger' : 'plan-refund-fee-free'}>
                {cancelFeePercent > 0 ? `-${window.formatters.formatMoney(cancelFee, true)}` : 'Miễn phí (0%)'}
              </strong>
            </div>
          </div>

          <div className="plan-confirm-summary">
            {cancelFeePercent > 0 && (
              <div>
                • Giá trị thời gian dư:{' '}
                <span className="plan-refund-gross">
                  {window.formatters.formatMoney(grossRefund, true)}
                </span>
              </div>
            )}
            <div>
              • TIỀN HOÀN VỀ VÍ THỰC NHẬN:{' '}
              <strong className="plan-refund-net">
                +{window.formatters.formatMoney(netRefund, true)}
              </strong>
            </div>
          </div>

          <div className="plan-confirm-footer-note">
            Sau khi hủy, tiến trình bot sẽ dừng, ghế Proxy được giải phóng và số tiền trên sẽ được cộng trực tiếp vào Số Dư Ví của bạn ngay lập tức.
          </div>
        </div>
      ) : (
        <div className="plan-confirm-dialog">
          <div>
            Slot bot <strong>[{username || targetAcc.id}]</strong> đã hết hạn thuê. Bạn có chắc muốn xóa slot này khỏi danh sách không?
          </div>
        </div>
      );

      const doCancelSlot = async () => {
        try {
          const res = await window.rentalService.cancelSlot(id);
          if (res && (res.data || res.success)) {
            setAccounts(prev => prev.filter(acc => acc.id !== id));
            if (isAdmin) {
              fetchFiles();
              fetchProxies();
            }
            window.dispatchEvent(new CustomEvent('balance:updated', { detail: res.data || res }));
            if (window.showAlert) {
              window.showAlert(res.message || 'Đã hủy slot và hoàn tiền về ví thành công!', 'Hủy Slot Thành Công', 'success');
            }
          } else {
            if (window.showAlert) {
              window.showAlert(res?.message || 'Không thể hủy slot', 'Lỗi', 'error');
            }
          }
        } catch (err) {
          if (window.showAlert) window.showAlert('Lỗi: ' + (err.response?.data?.message || err.message), 'Lỗi Hủy Slot', 'error');
        }
      };

      if (typeof window.showDialog === 'function') {
        window.showDialog({
          mode: 'confirm',
          type: 'warning',
          title: 'Xác Nhận Hủy Slot & Hoàn Tiền',
          message: confirmContent,
          confirmText: 'Xác Nhận Hủy Slot',
          cancelText: 'Giữ Lại Slot',
          onConfirm: doCancelSlot
        });
        return;
      }

      window.showConfirm(confirmContent, doCancelSlot, 'Xác Nhận Hủy Slot & Hoàn Tiền', 'warning', 'Xác Nhận Hủy Slot', 'Giữ Lại Slot');
      return;
    }

    let confirmMsg = `Bạn có chắc muốn xóa tài khoản [${username}]?`;

    if (targetAcc && targetAcc.rentalExpiresAt) {
      const remainingMs = new Date(targetAcc.rentalExpiresAt).getTime() - Date.now();
      if (remainingMs > 0) {
        const remainingDays = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
        confirmMsg = `Lưu ý: Nick [${username}] của bạn vẫn còn ${remainingDays} ngày sử dụng! Nếu xóa, bot sẽ dừng chạy và nhả slot Proxy. Bạn vẫn có thể khôi phục lại toàn bộ cấu hình cũ và cộng dồn số ngày còn dư này khi thuê lại nick tại mục Thuê Bot.\n\nBạn có chắc chắn muốn xóa không?`;
      }
    }

    window.showConfirm(confirmMsg, async () => {
      try {
        const data = await window.ApiClient.deleteAccount(id);
        if (data.success) {
          fetchAccounts();
          fetchFiles();
          fetchProxies();
          if (window.showAlert) {
            window.showAlert(`Đã xóa bot [${username}] thành công.`, 'Xóa Thành Công', 'success');
          }
        } else if (window.showAlert) {
          window.showAlert(data.message || 'Không thể xóa tài khoản', 'Lỗi Xóa Tài Khoản', 'error');
        }
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleSwitchFile = (id) => {
    if (!id || id === activeFileId) return;
    setActiveFileId(id);
    window.ApiClient.switchFile(id).catch(() => { });
  };

  const handleDeleteFile = async (id, name) => {
    if (!window.showConfirm) return;
    window.showConfirm(`Xóa File [${name}] cùng tất cả tài khoản bên trong?`, async () => {
      try {
        const data = await window.ApiClient.deleteFile(id);
        if (data.success) {
          if (window.showAlert) window.showAlert(data.message || `Đã xóa File [${name}] thành công!`, 'Thành Công', 'success');
          fetchFiles();
          fetchAccounts();
          fetchStatus();
          fetchProxies();
        } else if (window.showAlert) {
          window.showAlert(data.message || 'Lỗi xóa file', 'Lỗi Xóa File', 'error');
        }
      } catch (err) {
        if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      }
    });
  };

  const handleSaveProxy = async (payload) => {
    try {
      const data = await window.ApiClient.saveProxy(payload);
      if (data.success) {
        fetchProxies();
        return { success: true, message: data.message };
      } else {
        return data || { success: false, message: 'Lỗi lưu Proxy' };
      }
    } catch (err) {
      return { success: false, message: err.message };
    }
  };

  const handleDeleteProxy = async (id) => {
    try {
      const data = await window.ApiClient.deleteProxy(id);
      if (data && data.success) {
        fetchProxies();
        fetchAccounts();
        if (window.showAlert) window.showAlert(data.message || 'Đã xóa Proxy thành công!', 'Thành Công', 'success');
        return data;
      } else {
        if (window.showAlert) window.showAlert(data?.message || 'Lỗi xóa proxy', 'Lỗi Xóa Proxy', 'error');
        return data;
      }
    } catch (err) {
      if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
      return { success: false, message: err.message };
    }
  };

  const handleClearLogs = async () => {
    try {
      await window.ApiClient.clearLogs();
      setLogs([]);
    } catch (err) { }
  };

  const handleDownloadLogs = () => {
    let fullText = '';
    logs.forEach(l => {
      fullText += `[${l.timestamp || '--:--:--'}] ${l.text}\n`;
    });
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `avatar_bot_logs_${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInstallJre = async () => {
    try {
      const data = await window.ApiClient.installJre();
      if (data.success) {
        if (window.__setJreProgress) {
          window.__setJreProgress({ visible: true, percent: 5, message: 'Bắt đầu tải OpenJDK 17...' });
        }
      } else if (window.showAlert) {
        window.showAlert(data.message || 'Không thể cài đặt JRE', 'Lỗi Cài Đặt JRE', 'error');
      }
    } catch (err) {
      if (window.showAlert) window.showAlert('Lỗi: ' + err.message, 'Lỗi Hệ Thống', 'error');
    }
  };

  const value = {
    status,
    files,
    proxies,
    activeFileId,
    setActiveFileId,
    activeFile,
    accounts,
    fileAccounts,
    logs: filteredLogs,
    rawLogs: logs,
    logFilter,
    setLogFilter,
    autoScroll,
    setAutoScroll,
    terminalRef,
    uptime,
    formatUptime,
    availableJars,
    theme,
    setTheme,
    toggleTheme,
    runningHm,
    runningDk,
    runningTotal,
    isAnyRunning,
    currentUser,
    isAuthenticated,
    isAuthLoading,
    loginUser,
    logoutUser,
    // Fetchers
    fetchStatus,
    fetchFiles,
    fetchProxies,
    fetchAccounts,
    fetchJars,
    fetchLogs,
    // Actions
    handleStartAccount,
    handleStopAccount,
    handleTriggerAuto,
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
    handleInstallJre
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

window.useApp = function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
};
