(() => {
  const { formatNumber } = window.formatters;

  function buildPageNumbers(currentPage, totalPages, isCompact = false) {
    if (isCompact && totalPages > 5) {
      if (currentPage <= 2) {
        return [1, 2, 'ellipsis-right', totalPages];
      }
      if (currentPage >= totalPages - 1) {
        return [1, 'ellipsis-left', totalPages - 1, totalPages];
      }
      return [1, 'ellipsis-left', currentPage, 'ellipsis-right', totalPages];
    }
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages = [1];
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    if (start > 2) pages.push('ellipsis-left');
    for (let i = start; i <= end; i += 1) {
      pages.push(i);
    }
    if (end < totalPages - 1) pages.push('ellipsis-right');
    pages.push(totalPages);
    return pages;
  }

  function AdminPagination({
    page = 1,
    limit = 20,
    total = 0,
    onPageChange,
    onLimitChange
  }) {
    const [isCompactMobile, setIsCompactMobile] = React.useState(() =>
      typeof window !== 'undefined' ? window.innerWidth <= 640 : false
    );

    React.useEffect(() => {
      if (typeof window === 'undefined') return undefined;
      const onResize = () => setIsCompactMobile(window.innerWidth <= 640);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    const safeLimit = Math.max(1, Number(limit) || 20);
    const totalPages = Math.max(1, Math.ceil((Number(total) || 0) / safeLimit));
    const currentPage = Math.min(totalPages, Math.max(1, Number(page) || 1));
    const pageItems = buildPageNumbers(currentPage, totalPages, isCompactMobile);

    return (
      <div className="admin-pagination">
        <div className="admin-pagination-meta">
          <span>
            Trang <strong>{currentPage}</strong> / {totalPages} • Tổng {formatNumber(total || 0)} dòng
          </span>
          {onLimitChange && (
            <window.CustomSelect
              compact={true}
              className="admin-pagination-limit"
              ariaLabel="Số dòng mỗi trang"
              value={safeLimit}
              onChange={(val) => onLimitChange(Number(val))}
              options={[
                { value: 15, label: '15 / trang' },
                { value: 20, label: '20 / trang' },
                { value: 35, label: '35 / trang' },
                { value: 50, label: '50 / trang' }
              ]}
            />
          )}
        </div>

        <div className="admin-pagination-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm admin-page-btn"
            disabled={currentPage <= 1}
            onClick={() => onPageChange && onPageChange(1)}
            title="Trang đầu"
            aria-label="Trang đầu"
          >
            «
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm admin-page-btn"
            disabled={currentPage <= 1}
            onClick={() => onPageChange && onPageChange(currentPage - 1)}
            title="Trang trước"
            aria-label="Trang trước"
          >
            ‹
          </button>

          {pageItems.map((item) => {
            if (typeof item === 'string') {
              return (
                <span key={item} className="admin-page-ellipsis">
                  ...
                </span>
              );
            }
            return (
              <button
                key={item}
                type="button"
                className={`btn btn-sm admin-page-btn ${item === currentPage ? 'btn-primary is-current' : 'btn-secondary'}`}
                onClick={() => onPageChange && onPageChange(item)}
              >
                {item}
              </button>
            );
          })}

          <button
            type="button"
            className="btn btn-secondary btn-sm admin-page-btn"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange && onPageChange(currentPage + 1)}
            title="Trang sau"
            aria-label="Trang sau"
          >
            ›
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm admin-page-btn"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange && onPageChange(totalPages)}
            title="Trang cuối"
            aria-label="Trang cuối"
          >
            »
          </button>
        </div>
      </div>
    );
  }

  window.AdminPagination = AdminPagination;
})();
