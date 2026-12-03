(() => {
  function AdminFilterBar({
    search = '',
    onSearchChange,
    searchPlaceholder = 'Tìm kiếm...',
    showDateRange = false,
    fromDate = '',
    toDate = '',
    onFromDateChange,
    onToDateChange,
    selectFilters = [],
    onReset,
    onRefresh,
    loading = false,
    extraActions = null
  }) {
    const [localSearch, setLocalSearch] = React.useState(search || '');
    const debounceRef = React.useRef(null);
    const onSearchChangeRef = React.useRef(onSearchChange);
    onSearchChangeRef.current = onSearchChange;

    React.useEffect(() => {
      setLocalSearch(search || '');
    }, [search]);

    React.useEffect(() => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    }, []);

    const handleSearchInputChange = (val) => {
      setLocalSearch(val);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (val === '') {
        if (onSearchChangeRef.current) onSearchChangeRef.current('');
        return;
      }
      debounceRef.current = setTimeout(() => {
        if (onSearchChangeRef.current) onSearchChangeRef.current(val);
      }, 300);
    };

    const handleSearchKeyDown = (e) => {
      if (e.key === 'Enter') {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        if (onSearchChangeRef.current) onSearchChangeRef.current(localSearch);
      }
    };

    const handleUnifiedRefresh = () => {
      if (onRefresh) onRefresh();
    };

    return (
      <div className="admin-filter-bar">
        <div className="admin-filter-row">
          {onSearchChange && (
            <div className="admin-filter-field is-search">
              <label className="admin-filter-label">Tìm Kiếm</label>
              <div className="admin-filter-input-wrap">
                <span className="admin-filter-input-icon">
                  <window.Icon name="search" size={14} />
                </span>
                <input
                  type="text"
                  className="form-control admin-filter-input-with-icon"
                  placeholder={searchPlaceholder}
                  value={localSearch}
                  onChange={(e) => handleSearchInputChange(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
              </div>
            </div>
          )}

          {selectFilters.map((sf) => (
            <div key={sf.key} className="admin-filter-field">
              <label className="admin-filter-label">{sf.label}</label>
              <window.CustomSelect
                compact={true}
                value={sf.value}
                onChange={(val) => sf.onChange(val)}
                options={sf.options || []}
              />
            </div>
          ))}

          {showDateRange && (
            <>
              <div className="admin-filter-field">
                <label className="admin-filter-label">Từ Ngày</label>
                <input
                  type="date"
                  className="form-control"
                  value={fromDate}
                  onChange={(e) => onFromDateChange && onFromDateChange(e.target.value)}
                />
              </div>
              <div className="admin-filter-field">
                <label className="admin-filter-label">Đến Ngày</label>
                <input
                  type="date"
                  className="form-control"
                  value={toDate}
                  onChange={(e) => onToDateChange && onToDateChange(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="admin-filter-actions">
            {extraActions}
            {(onRefresh || onReset) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleUnifiedRefresh}
                disabled={loading}
                title="Làm mới dữ liệu"
              >
                <window.Icon name="refresh-cw" size={13} />
                <span>{loading ? 'Đang tải...' : 'Làm Mới'}</span>
              </button>
            )}
            {onReset && (
              <button
                type="button"
                className="btn btn-secondary btn-sm admin-filter-reset-icon"
                onClick={onReset}
                title="Đặt lại toàn bộ bộ lọc"
                aria-label="Đặt lại bộ lọc"
              >
                <window.Icon name="rotate-ccw" size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  window.AdminFilterBar = AdminFilterBar;
})();
