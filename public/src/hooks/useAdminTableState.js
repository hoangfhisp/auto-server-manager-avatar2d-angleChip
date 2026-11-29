/**
 * useAdminTableState (Frontend Hook)
 * Manages pagination, search, filters, items, loading, error, and reload counter for Admin tables.
 */
window.useAdminTableState = function useAdminTableState(initialFilters = {}) {
  const { useState, useCallback, useRef } = React;
  const initialRef = useRef(initialFilters || {});

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(initialFilters.limit || 20);
  const [search, setSearch] = useState(initialFilters.search || '');
  const [filters, setFilters] = useState(() => ({ ...(initialFilters || {}) }));
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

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
