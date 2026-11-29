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
    onExport,
    loading = false,
    extraActions = null
  }) {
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
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                />
              </div>
            </div>
          )}

          {selectFilters.map((sf) => (
            <div key={sf.key} className="admin-filter-field">
              <label className="admin-filter-label">{sf.label}</label>
              <select
                className="form-control"
                value={sf.value}
                onChange={(e) => sf.onChange(e.target.value)}
              >
                {(sf.options || []).map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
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
            {onReset && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onReset}
                title="Đặt lại bộ lọc"
              >
                <window.Icon name="rotate-ccw" size={13} />
                <span>Đặt Lại</span>
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onRefresh}
                disabled={loading}
              >
                <window.Icon name="refresh-cw" size={13} />
                <span>{loading ? 'Đang tải...' : 'Làm Mới'}</span>
              </button>
            )}
            {onExport && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onExport}
              >
                <window.Icon name="download" size={13} />
                <span>Xuất CSV</span>
              </button>
            )}
            {extraActions}
          </div>
        </div>
      </div>
    );
  }

  window.AdminFilterBar = AdminFilterBar;
})();
