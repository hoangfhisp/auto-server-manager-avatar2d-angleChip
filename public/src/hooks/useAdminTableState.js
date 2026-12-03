/**
 * useAdminTableState (Frontend Hook)
 * Manages pagination, search, filters, items, loading, error, reload counter, and optional SWR tab cache.
 */
window.__adminTabCache = window.__adminTabCache || new Map();

window.useAdminTableState = function useAdminTableState(initialFilters = {}, cacheKey = '') {
  const { useState, useCallback, useRef } = React;
  const initialRef = useRef(initialFilters || {});
  const cached = cacheKey ? window.__adminTabCache.get(cacheKey) : null;

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(initialFilters.limit || 20);
  const [search, setSearch] = useState(initialFilters.search || '');
  const [filters, setFilters] = useState(() => ({ ...(initialFilters || {}) }));
  const [items, setItemsState] = useState(() => (Array.isArray(cached?.items) ? cached.items : []));
  const [total, setTotalState] = useState(() => (typeof cached?.total === 'number' ? cached.total : 0));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  const setItems = useCallback((nextItems) => {
    setItemsState(nextItems);
    if (cacheKey) {
      const prev = window.__adminTabCache.get(cacheKey) || {};
      window.__adminTabCache.set(cacheKey, { ...prev, items: Array.isArray(nextItems) ? nextItems : [] });
    }
  }, [cacheKey]);

  const setTotal = useCallback((nextTotal) => {
    setTotalState(nextTotal);
    if (cacheKey) {
      const prev = window.__adminTabCache.get(cacheKey) || {};
      window.__adminTabCache.set(cacheKey, { ...prev, total: Number(nextTotal || 0) });
    }
  }, [cacheKey]);

  const setFilter = useCallback((key, value) => {
    setFilters(prev => ({ ...prev, [key]: value }));
    setPage(1);
  }, []);

  const resetFilters = useCallback(() => {
    const base = { ...(initialRef.current || {}) };
    setFilters(base);
    setSearch(base.search || '');
    setPage(1);
  }, []);

  const triggerReload = useCallback(() => {
    setReload(n => n + 1);
  }, []);

  return {
    page,
    setPage,
    limit,
    setLimit,
    search,
    setSearch,
    filters,
    setFilter,
    resetFilters,
    items,
    setItems,
    total,
    setTotal,
    loading,
    setLoading,
    error,
    setError,
    reload,
    triggerReload
  };
};
