(() => {
  const { useState, useEffect, useCallback } = React;
  const { formatMoney, formatDateTime, formatNumber } = window.formatters;

  const ALL_AVAILABLE_FEATURES = [
    { key: 'farm', label: 'Auto Farm', icon: 'sprout' },
    { key: 'fish', label: 'Auto Câu cá', icon: 'fish' },
    { key: 'diamond', label: 'Auto KC', icon: 'gem' },
    { key: 'sellOre', label: 'Auto Bán đá', icon: 'rock' },
    { key: 'upThue', label: 'Cài đặt Úp thuê', icon: 'coins' }
  ];

  function AdminTransactionsView({ onOpenExport }) {
    const [subTab, setSubTab] = useState('explorer'); // 'explorer' | 'config' | 'vouchers'

    // --- Sub-tab 1a: Transactions Explorer (#2) ---
    const txTable = window.useAdminTableState({ type: 'ALL', status: 'ALL', from: '', to: '', limit: 15 });
    const [reconcilingCode, setReconcilingCode] = useState(null);
    const [txNotice, setTxNotice] = useState(null);
    const [adjustTargetUser, setAdjustTargetUser] = useState(null);

    // --- Sub-tab 1b: Rentals Explorer (#3) ---
    const rentalTable = window.useAdminTableState({ status: 'ALL', limit: 15 });
    const [rentalActionModal, setRentalActionModal] = useState(null); // { rental, mode }

    // --- Sub-tab 2 & 3: Rental Allocation Rules, PayOS Status & Vouchers ---
    const [allocationRules, setAllocationRules] = useState(null);
    const [availableFiles, setAvailableFiles] = useState([]);
    const [vouchers, setVouchers] = useState([]);
    const [payosEnv, setPayosEnv] = useState(null);
    const [configLoading, setConfigLoading] = useState(false);
    const [configSaving, setConfigSaving] = useState(false);
    const [configFeedback, setConfigFeedback] = useState(null);

    const [newMonthNumber, setNewMonthNumber] = useState(2);
    const [newMonthDiscount, setNewMonthDiscount] = useState(5);
    const [newBonusMinAmount, setNewBonusMinAmount] = useState(100000);
    const [newBonusPercent, setNewBonusPercent] = useState(5);
    const [newPresetAmount, setNewPresetAmount] = useState(50000);

    // Voucher CRUD states
    const [newVoucherCode, setNewVoucherCode] = useState('');
    const [newVoucherDiscountType, setNewVoucherDiscountType] = useState('PERCENT');
    const [newVoucherValue, setNewVoucherValue] = useState(15);
    const [newVoucherMaxDiscount, setNewVoucherMaxDiscount] = useState(0);
    const [newVoucherMaxUsesPerUser, setNewVoucherMaxUsesPerUser] = useState(1);
    const [newVoucherMaxUses, setNewVoucherMaxUses] = useState(100);
    const [editingVoucherCode, setEditingVoucherCode] = useState(null);
    const [voucherFeedback, setVoucherFeedback] = useState(null);

    const loadTransactions = useCallback(async () => {
      if (!window.adminLedgerService) return;
      txTable.setLoading(true);
      txTable.setError(null);
      const res = await window.adminLedgerService.listTransactions({
        page: txTable.page,
        limit: txTable.limit,
        search: txTable.search || undefined,
        type: txTable.filters.type !== 'ALL' ? txTable.filters.type : undefined,
        status: txTable.filters.status !== 'ALL' ? txTable.filters.status : undefined,
        from: txTable.filters.from || undefined,
        to: txTable.filters.to || undefined
      });
      if (res && res.success) {
        const data = res.data || res;
        txTable.setItems(data.items || []);
        txTable.setTotal(Number(data.total ?? (data.items ? data.items.length : 0)));
      } else {
        txTable.setItems([]);
        txTable.setTotal(0);
        txTable.setError(res?.message || 'Không thể tải danh sách giao dịch.');
      }
      txTable.setLoading(false);
    }, [
      txTable.page,
      txTable.limit,
      txTable.search,
      txTable.filters.type,
      txTable.filters.status,
      txTable.filters.from,
      txTable.filters.to,
      txTable.reload
    ]);

    const loadRentals = useCallback(async () => {
      if (!window.adminLedgerService) return;
      rentalTable.setLoading(true);
      rentalTable.setError(null);
      const res = await window.adminLedgerService.listRentals({
        page: rentalTable.page,
        limit: rentalTable.limit,
        search: rentalTable.search || undefined,
        status: rentalTable.filters.status !== 'ALL' ? rentalTable.filters.status : undefined
      });
      if (res && res.success) {
        const data = res.data || res;
        rentalTable.setItems(data.items || []);
        rentalTable.setTotal(Number(data.total ?? (data.items ? data.items.length : 0)));
      } else {
        rentalTable.setItems([]);
        rentalTable.setTotal(0);
        rentalTable.setError(res?.message || 'Không thể tải danh sách slot thuê bot.');
      }
      rentalTable.setLoading(false);
    }, [
      rentalTable.page,
      rentalTable.limit,
      rentalTable.search,
      rentalTable.filters.status,
      rentalTable.reload
    ]);

    const loadAllocationConfig = useCallback(async () => {
      if (!window.rentalService) return;
      setConfigLoading(true);
      const res = await window.rentalService.getAdminAllocations();
      if (res && res.success && res.data) {
        setAllocationRules(res.data.rules || null);
        setAvailableFiles(res.data.availableFiles || []);
        setVouchers(res.data.vouchers || []);
        setPayosEnv(res.data.payosEnv || null);
      } else {
        setConfigFeedback({
          type: 'error',
          text: res?.message || 'Không thể tải cấu hình phân bổ thuê bot.'
        });
      }
      setConfigLoading(false);
    }, []);

    useEffect(() => {
      if (subTab === 'explorer') {
        loadTransactions();
        loadRentals();
      }
    }, [subTab, loadTransactions, loadRentals]);

    useEffect(() => {
      loadAllocationConfig();
    }, [loadAllocationConfig]);

    const handleReconcilePayos = async (orderCode) => {
      if (!orderCode || !window.adminLedgerService) return;
      setReconcilingCode(orderCode);
      setTxNotice(null);
      const res = await window.adminLedgerService.reconcilePayos(orderCode);
      setReconcilingCode(null);
      if (res && res.success) {
        setTxNotice({
          type: 'success',
          text: res.message || `Đối soát đơn #${orderCode} thành công!`
        });
        txTable.triggerReload();
      } else {
        setTxNotice({
          type: 'error',
          text: res?.message || `Đối soát đơn #${orderCode} thất bại.`
        });
      }
    };

    const handleTogglePlanFeature = (planKey, featureKey) => {
      setAllocationRules((prev) => {
        if (!prev) return prev;
        const currentFeatures = prev.plans?.[planKey]?.features || (
          planKey === 'FULL'
            ? ['farm', 'fish', 'diamond', 'sellOre', 'upThue']
            : (planKey === 'FISH' ? ['fish', 'upThue'] : ['farm', 'upThue'])
        );
        const newFeatures = currentFeatures.includes(featureKey)
          ? currentFeatures.filter((f) => f !== featureKey)
          : [...currentFeatures, featureKey];
        return {
          ...prev,
          plans: {
            ...prev.plans,
            [planKey]: {
              ...prev.plans[planKey],
              features: newFeatures
            }
          }
        };
      });
    };

    const handleSaveRentalRules = async () => {
      if (!window.rentalService || !allocationRules) return;
      setConfigSaving(true);
      setConfigFeedback(null);
      const res = await window.rentalService.updateAdminAllocations(allocationRules);
      setConfigSaving(false);
      if (res && res.success) {
        setConfigFeedback({
          type: 'success',
          text: 'Đã lưu cấu hình phân bổ, bảng giá thuê bot và chính sách nạp tiền!'
        });
        if (res.data?.rules) setAllocationRules(res.data.rules);
      } else {
        setConfigFeedback({
          type: 'error',
          text: res?.message || 'Không thể lưu cấu hình phân bổ!'
        });
      }
    };

    const handleAddDurationDiscount = () => {
      const m = parseInt(newMonthNumber, 10);
      const d = parseInt(newMonthDiscount, 10);
      if (!m || m <= 0) return;
      setAllocationRules((prev) => ({
        ...prev,
        durationDiscounts: {
          ...(prev?.durationDiscounts || {}),
          [m]: Number.isNaN(d) ? 0 : Math.min(100, Math.max(0, d))
        }
      }));
    };

    const handleDeleteDurationDiscount = (monthKey) => {
      setAllocationRules((prev) => {
        const next = { ...(prev?.durationDiscounts || {}) };
        delete next[monthKey];
        return { ...prev, durationDiscounts: next };
      });
    };

    const handleAddBonusTier = () => {
      const min = parseInt(newBonusMinAmount, 10);
      const pct = parseInt(newBonusPercent, 10);
      if (!min || min <= 0 || !pct || pct <= 0) return;
      setAllocationRules((prev) => {
        const current = prev?.topupBonusTiers || [];
        const updated = current.filter((t) => t.minAmount !== min);
        updated.push({
          minAmount: min,
          bonusPercent: Math.min(100, pct),
          desc: `Nạp từ ${formatMoney(min)}đ tặng ${pct}%`
        });
        updated.sort((a, b) => a.minAmount - b.minAmount);
        return { ...prev, topupBonusTiers: updated };
      });
    };

    const handleDeleteBonusTier = (minAmount) => {
      setAllocationRules((prev) => ({
        ...prev,
        topupBonusTiers: (prev?.topupBonusTiers || []).filter((t) => t.minAmount !== minAmount)
      }));
    };

    const handleAddTopupPreset = () => {
      const val = parseInt(newPresetAmount, 10);
      if (!val || val < 1000) return;
      const current = allocationRules?.topupPresets || [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000];
      if (current.includes(val)) return;
      const updated = [...current, val].sort((a, b) => a - b);
      setAllocationRules((prev) => ({ ...prev, topupPresets: updated }));
    };

    const handleDeleteTopupPreset = (amountToDelete) => {
      const current = allocationRules?.topupPresets || [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000];
      const updated = current.filter((a) => a !== amountToDelete);
      setAllocationRules((prev) => ({ ...prev, topupPresets: updated }));
    };

    const handleMinTopupChange = (minVal) => {
      const val = parseInt(minVal, 10);
      setAllocationRules((prev) => ({ ...prev, minTopupAmount: val || 10000 }));
    };

    const handleStartEditVoucher = (v) => {
      setEditingVoucherCode(v.code);
      setNewVoucherCode(v.code);
      const isPct = (v.discountPercent > 0) || (!v.discountAmount);
      setNewVoucherDiscountType(isPct ? 'PERCENT' : 'FIXED');
      setNewVoucherValue(isPct ? v.discountPercent : v.discountAmount);
      setNewVoucherMaxDiscount(v.maxDiscountAmount || 0);
      setNewVoucherMaxUsesPerUser(v.maxUsesPerUser || 1);
      setNewVoucherMaxUses(v.maxUses || 100);
    };

    const handleCancelEditVoucher = () => {
      setEditingVoucherCode(null);
      setNewVoucherCode('');
      setNewVoucherDiscountType('PERCENT');
      setNewVoucherValue(15);
      setNewVoucherMaxDiscount(0);
      setNewVoucherMaxUsesPerUser(1);
      setNewVoucherMaxUses(100);
    };

    const handleSaveVoucher = async () => {
      if (!newVoucherCode.trim() || !window.rentalService) return;
      setVoucherFeedback(null);
      const isPercent = newVoucherDiscountType === 'PERCENT';
      const numVal = parseInt(newVoucherValue, 10) || 0;
      const maxDisc = isPercent ? (parseInt(newVoucherMaxDiscount, 10) || 0) : 0;
      const payload = {
        code: newVoucherCode.trim().toUpperCase(),
        discountPercent: isPercent ? numVal : 0,
        discountAmount: !isPercent ? numVal : 0,
        maxDiscountAmount: maxDisc,
        maxUses: parseInt(newVoucherMaxUses, 10) || 100,
        maxUsesPerUser: parseInt(newVoucherMaxUsesPerUser, 10) || 1
      };

      if (editingVoucherCode) {
        const res = await window.rentalService.updateVoucher(editingVoucherCode, payload);
        if (res && res.success && res.data) {
          setVouchers((prev) => prev.map((v) => (v.code === editingVoucherCode ? res.data : v)));
          handleCancelEditVoucher();
          setVoucherFeedback({ type: 'success', text: `Đã cập nhật voucher ${payload.code}.` });
        } else {
          setVoucherFeedback({ type: 'error', text: res?.message || 'Không thể cập nhật voucher.' });
        }
      } else {
        const res = await window.rentalService.createVoucher(payload);
        if (res && res.success && res.data) {
          setVouchers((prev) => [res.data, ...prev]);
          handleCancelEditVoucher();
          setVoucherFeedback({ type: 'success', text: `Đã tạo voucher ${payload.code}.` });
        } else {
          setVoucherFeedback({ type: 'error', text: res?.message || 'Không thể tạo voucher.' });
        }
      }
    };

    const handleDeleteVoucher = (code) => {
      const executeDelete = async () => {
        if (!window.rentalService) return;
        setVoucherFeedback(null);
        const res = await window.rentalService.deleteVoucher(code);
        if (res && res.success) {
          setVouchers((prev) => prev.filter((v) => v.code !== code));
          setVoucherFeedback({ type: 'success', text: res.message || `Đã xóa/lưu trữ voucher ${code}.` });
        } else {
          setVoucherFeedback({ type: 'error', text: res?.message || 'Không thể xóa voucher.' });
        }
      };

      if (window.showConfirm) {
        window.showConfirm(`Bạn có chắc chắn muốn xóa mã voucher [${code}]?`, executeDelete);
      } else {
        executeDelete();
      }
    };

    const txTotalPages = Math.max(1, Math.ceil((txTable.total || 0) / txTable.limit));
    const rentalTotalPages = Math.max(1, Math.ceil((rentalTable.total || 0) / rentalTable.limit));

    const getTxTypeClass = (t) => {
      const upper = String(t || '').toUpperCase();
      if (upper === 'TOPUP' || upper === 'REFUND' || upper === 'ADMIN_CREDIT') return 'is-credit';
      return 'is-debit';
    };

    const getTxStatusClass = (st) => {
      const upper = String(st || '').toUpperCase();
      if (upper === 'SUCCESS' || upper === 'PAID' || upper === 'COMPLETED') return 'is-paid';
      if (upper === 'PENDING') return 'is-pending';
      return 'is-failed';
    };

    return (
      <div className="admin-dashboard-shell">
        <div className="admin-panel-card">
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <div className="admin-section-icon-box">
                <window.Icon name="credit-card" size={17} />
              </div>
              <div>
                <h3 className="admin-section-title">Giao Dịch, Thuê Bot & Khuyến Mãi</h3>
                <span className="admin-section-sub">
                  Đối soát sổ cái, quản trị slot thuê bot, cấu hình bảng giá/PayOS và mã giảm giá
                </span>
              </div>
            </div>
          </div>

          {/* 3 Compact Sub-tabs */}
          <div className="admin-subtabs" role="tablist">
            <button
              type="button"
              className={`admin-subtab-btn ${subTab === 'explorer' ? 'active' : ''}`}
              onClick={() => setSubTab('explorer')}
            >
              <window.Icon name="list" size={14} />
              <span>Giao Dịch & Slot Thuê</span>
            </button>
            <button
              type="button"
              className={`admin-subtab-btn ${subTab === 'config' ? 'active' : ''}`}
              onClick={() => setSubTab('config')}
            >
              <window.Icon name="sliders" size={14} />
              <span>Cấu Hình Thuê Bot & PayOS</span>
            </button>
            <button
              type="button"
              className={`admin-subtab-btn ${subTab === 'vouchers' ? 'active' : ''}`}
              onClick={() => setSubTab('vouchers')}
            >
              <window.Icon name="gift" size={14} />
              <span>Quản Lý Voucher ({formatNumber(vouchers.length)})</span>
            </button>
          </div>

          {/* SUB-TAB (a): TRANSACTIONS EXPLORER (#2) + RENTALS MANAGEMENT (#3) */}
          {subTab === 'explorer' && (
            <div className="admin-modal-stack">
              {txNotice && (
                <div className={`admin-inline-alert ${txNotice.type === 'success' ? 'is-success' : 'is-error'}`}>
                  <span className="admin-inline-alert-body">
                    <window.Icon name={txNotice.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                    <span>{txNotice.text}</span>
                  </span>
                </div>
              )}

              {/* Transactions Explorer Section */}
              <div className="admin-section-header">
                <div className="admin-section-title-group">
                  <window.Icon name="dollar-sign" size={16} color="var(--apple-green)" />
                  <h4 className="admin-section-title">Sổ Cái Giao Dịch ({formatNumber(txTable.total || 0)})</h4>
                </div>
              </div>

              <window.AdminFilterBar
                search={txTable.search}
                onSearchChange={(val) => {
                  txTable.setSearch(val);
                  txTable.setPage(1);
                }}
                searchPlaceholder="Tìm email, orderCode, mô tả..."
                showDateRange={true}
                fromDate={txTable.filters.from || ''}
                toDate={txTable.filters.to || ''}
                onFromDateChange={(val) => txTable.setFilter('from', val)}
                onToDateChange={(val) => txTable.setFilter('to', val)}
                selectFilters={[
                  {
                    key: 'type',
                    label: 'Loại',
                    value: txTable.filters.type || 'ALL',
                    onChange: (val) => txTable.setFilter('type', val),
                    options: [
                      { value: 'ALL', label: 'Tất Cả Loại' },
                      { value: 'TOPUP', label: 'TOPUP' },
                      { value: 'RENTAL', label: 'RENTAL' },
                      { value: 'RENEWAL', label: 'RENEWAL' },
                      { value: 'REFUND', label: 'REFUND' },
                      { value: 'ADMIN_CREDIT', label: 'ADMIN_CREDIT' },
                      { value: 'ADMIN_DEBIT', label: 'ADMIN_DEBIT' }
                    ]
                  },
                  {
                    key: 'status',
                    label: 'Trạng Thái',
                    value: txTable.filters.status || 'ALL',
                    onChange: (val) => txTable.setFilter('status', val),
                    options: [
                      { value: 'ALL', label: 'Tất Cả' },
                      { value: 'SUCCESS', label: 'SUCCESS' },
                      { value: 'PENDING', label: 'PENDING' },
                      { value: 'FAILED', label: 'FAILED' },
                      { value: 'CANCELLED', label: 'CANCELLED' }
                    ]
                  }
                ]}
                onReset={txTable.resetFilters}
                onRefresh={txTable.triggerReload}
                onExport={() => onOpenExport && onOpenExport('transactions', {
                  from: txTable.filters.from,
                  to: txTable.filters.to,
                  type: txTable.filters.type !== 'ALL' ? txTable.filters.type : '',
                  search: txTable.search
                })}
                loading={txTable.loading}
              />

              {txTable.error && (
                <div className="admin-inline-alert is-error">
                  <span className="admin-inline-alert-body">
                    <window.Icon name="alert-triangle" size={15} />
                    <span>{txTable.error}</span>
                  </span>
                </div>
              )}

              {txTable.items.length === 0 && !txTable.loading ? (
                <div className="admin-empty-box">
                  <window.Icon name="credit-card" size={26} color="var(--text-tertiary)" />
                  <span>Không có giao dịch nào phù hợp.</span>
                </div>
              ) : (
                <>
                  {/* Desktop Table (#2) */}
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Thời Gian</th>
                          <th>Người Dùng</th>
                          <th>Loại</th>
                          <th>Số Tiền</th>
                          <th>Trạng Thái</th>
                          <th>Mô Tả / Mã Đơn</th>
                          <th>Thao Tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {txTable.items.map((tx) => (
                          <tr key={tx.id}>
                            <td>{formatDateTime(tx.createdAt)}</td>
                            <td>
                              <span className="admin-cell-primary">{tx.userEmail || tx.userId}</span>
                              {tx.actorEmail && (
                                <span className="admin-cell-sub">Bởi: {tx.actorEmail}</span>
                              )}
                            </td>
                            <td>
                              <span className={`admin-badge ${getTxTypeClass(tx.type)}`}>{tx.type}</span>
                            </td>
                            <td>
                              <strong>{formatMoney(tx.amount || 0, true)}</strong>
                              {(tx.cashAmount > 0 || tx.bonusAmount > 0) && (
                                <span className="admin-cell-sub">
                                  Thực: {formatMoney(tx.cashAmount || 0)} + Thưởng: {formatMoney(tx.bonusAmount || 0)}
                                </span>
                              )}
                            </td>
                            <td>
                              <span className={`admin-badge ${getTxStatusClass(tx.status)}`}>
                                {tx.status || 'SUCCESS'}
                              </span>
                            </td>
                            <td>
                              <span>{tx.description || '—'}</span>
                              {tx.orderCode && (
                                <span className="admin-cell-sub admin-cell-mono">#{tx.orderCode}</span>
                              )}
                            </td>
                            <td>
                              <div className="admin-row-actions">
                                {tx.type === 'TOPUP' && tx.status === 'PENDING' && tx.orderCode && (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    disabled={reconcilingCode === tx.orderCode}
                                    onClick={() => handleReconcilePayos(tx.orderCode)}
                                  >
                                    <window.Icon name="refresh-cw" size={12} />
                                    <span>{reconcilingCode === tx.orderCode ? 'Đang kiểm...' : 'Đối Soát PayOS'}</span>
                                  </button>
                                )}
                                {tx.userId && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-xs"
                                    onClick={() => setAdjustTargetUser({ id: tx.userId, email: tx.userEmail, balance: null, historicalBalanceAfter: tx.balanceAfter })}
                                  >
                                    <window.Icon name="wallet" size={12} />
                                    <span>Ví</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards < 768px (#2) */}
                  <div className="admin-mobile-list">
                    {txTable.items.map((tx) => (
                      <div key={tx.id} className="admin-mobile-card">
                        <div className="admin-mobile-card-header">
                          <div>
                            <div className="admin-cell-primary">{tx.userEmail || tx.userId}</div>
                            <span className="admin-cell-sub">{formatDateTime(tx.createdAt)}</span>
                          </div>
                          <span className={`admin-badge ${getTxTypeClass(tx.type)}`}>{tx.type}</span>
                        </div>
                        <div className="admin-mobile-card-row">
                          <span className="admin-mobile-card-label">Số tiền</span>
                          <strong>{formatMoney(tx.amount || 0, true)}</strong>
                        </div>
                        <div className="admin-mobile-card-row">
                          <span className="admin-mobile-card-label">Trạng thái</span>
                          <span className={`admin-badge ${getTxStatusClass(tx.status)}`}>{tx.status || 'SUCCESS'}</span>
                        </div>
                        <div className="admin-mobile-card-row">
                          <span className="admin-mobile-card-label">Ghi chú</span>
                          <span>{tx.description || (tx.orderCode ? `#${tx.orderCode}` : '—')}</span>
                        </div>
                        <div className="admin-mobile-card-actions">
                          {tx.type === 'TOPUP' && tx.status === 'PENDING' && tx.orderCode && (
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              disabled={reconcilingCode === tx.orderCode}
                              onClick={() => handleReconcilePayos(tx.orderCode)}
                            >
                              <window.Icon name="refresh-cw" size={12} />
                              <span>Đối Soát PayOS</span>
                            </button>
                          )}
                          {tx.userId && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => setAdjustTargetUser({ id: tx.userId, email: tx.userEmail, balance: null, historicalBalanceAfter: tx.balanceAfter })}
                            >
                              <window.Icon name="wallet" size={12} />
                              <span>Điều Chỉnh Ví</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="admin-pagination">
                <span className="admin-pagination-info">
                  Trang {txTable.page} / {txTotalPages} • Tổng {formatNumber(txTable.total || 0)} giao dịch
                </span>
                <div className="admin-pagination-controls">
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={txTable.page <= 1}
                    onClick={() => txTable.setPage((p) => Math.max(1, p - 1))}
                  >
                    <window.Icon name="chevron-left" size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={txTable.page >= txTotalPages}
                    onClick={() => txTable.setPage((p) => Math.min(txTotalPages, p + 1))}
                  >
                    <window.Icon name="chevron-right" size={13} />
                  </button>
                </div>
              </div>

              <hr className="settings-divider" />

              {/* Rentals Management Section (#3) */}
              <div className="admin-section-header">
                <div className="admin-section-title-group">
                  <window.Icon name="layers" size={16} color="var(--apple-blue)" />
                  <h4 className="admin-section-title">Quản Lý Slot Thuê Bot ({formatNumber(rentalTable.total || 0)})</h4>
                </div>
              </div>

              <window.AdminFilterBar
                search={rentalTable.search}
                onSearchChange={(val) => {
                  rentalTable.setSearch(val);
                  rentalTable.setPage(1);
                }}
                searchPlaceholder="Tìm username bot, email khách hàng..."
                selectFilters={[
                  {
                    key: 'status',
                    label: 'Trạng Thái Thuê',
                    value: rentalTable.filters.status || 'ALL',
                    onChange: (val) => rentalTable.setFilter('status', val),
                    options: [
                      { value: 'ALL', label: 'Tất Cả' },
                      { value: 'ACTIVE', label: 'ACTIVE' },
                      { value: 'EXPIRED', label: 'EXPIRED' },
                      { value: 'CANCELLED', label: 'CANCELLED' }
                    ]
                  }
                ]}
                onReset={rentalTable.resetFilters}
                onRefresh={rentalTable.triggerReload}
                onExport={() => onOpenExport && onOpenExport('rentals', { search: rentalTable.search })}
                loading={rentalTable.loading}
              />

              {rentalTable.error && (
                <div className="admin-inline-alert is-error">
                  <span className="admin-inline-alert-body">
                    <window.Icon name="alert-triangle" size={15} />
                    <span>{rentalTable.error}</span>
                  </span>
                </div>
              )}

              {rentalTable.items.length === 0 && !rentalTable.loading ? (
                <div className="admin-empty-box">
                  <window.Icon name="bot" size={26} color="var(--text-tertiary)" />
                  <span>Không có slot thuê bot nào phù hợp.</span>
                </div>
              ) : (
                <>
                  {/* Desktop Table (#3) */}
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Bot / Tài Khoản</th>
                          <th>Khách Hàng</th>
                          <th>Gói / Giá Tháng</th>
                          <th>Trạng Thái</th>
                          <th>Hết Hạn</th>
                          <th>Thao Tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rentalTable.items.map((r) => (
                          <tr key={r.id || r.accountId}>
                            <td>
                              <span className="admin-cell-primary">{r.username || r.id}</span>
                              <span className="admin-cell-sub">{r.serverId === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ'}</span>
                            </td>
                            <td>{r.userEmail || r.ownerEmail || r.userId || '—'}</td>
                            <td>
                              <span className="admin-badge is-info">{r.rentalPlan || r.planKey || 'STANDARD'}</span>
                              <span className="admin-cell-sub">{formatMoney(r.effectivePriceMonth || 0, true)}/tháng</span>
                            </td>
                            <td>
                              <span className={`admin-badge ${r.rentalStatus === 'ACTIVE' ? 'is-active' : (r.rentalStatus === 'EXPIRED' ? 'is-pending' : 'is-banned')}`}>
                                {r.rentalStatus || 'ACTIVE'}
                              </span>
                            </td>
                            <td>{r.rentalExpiresAt ? formatDateTime(r.rentalExpiresAt) : '—'}</td>
                            <td>
                              <div className="admin-row-actions">
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  onClick={() => setRentalActionModal({ rental: r, mode: 'extend' })}
                                >
                                  <window.Icon name="clock" size={12} />
                                  <span>Gia Hạn</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-xs"
                                  onClick={() => setRentalActionModal({ rental: r, mode: 'force-cancel' })}
                                >
                                  <window.Icon name="x-circle" size={12} />
                                  <span>Hủy Slot</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards < 768px (#3) */}
                  <div className="admin-mobile-list">
                    {rentalTable.items.map((r) => (
                      <div key={r.id || r.accountId} className="admin-mobile-card">
                        <div className="admin-mobile-card-header">
                          <div>
                            <div className="admin-cell-primary">{r.username || r.id}</div>
                            <span className="admin-cell-sub">{r.userEmail || r.ownerEmail || r.userId || '—'}</span>
                          </div>
                          <span className={`admin-badge ${r.rentalStatus === 'ACTIVE' ? 'is-active' : (r.rentalStatus === 'EXPIRED' ? 'is-pending' : 'is-banned')}`}>
                            {r.rentalStatus || 'ACTIVE'}
                          </span>
                        </div>
                        <div className="admin-mobile-card-row">
                          <span className="admin-mobile-card-label">Gói thuê</span>
                          <span>{r.rentalPlan || r.planKey || 'STANDARD'} ({formatMoney(r.effectivePriceMonth || 0, true)})</span>
                        </div>
                        <div className="admin-mobile-card-row">
                          <span className="admin-mobile-card-label">Hết hạn</span>
                          <span>{r.rentalExpiresAt ? formatDateTime(r.rentalExpiresAt) : '—'}</span>
                        </div>
                        <div className="admin-mobile-card-actions">
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => setRentalActionModal({ rental: r, mode: 'extend' })}
                          >
                            <window.Icon name="clock" size={12} />
                            <span>Gia Hạn</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-xs"
                            onClick={() => setRentalActionModal({ rental: r, mode: 'force-cancel' })}
                          >
                            <window.Icon name="x-circle" size={12} />
                            <span>Cưỡng Chế Hủy</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="admin-pagination">
                <span className="admin-pagination-info">
                  Trang {rentalTable.page} / {rentalTotalPages} • Tổng {formatNumber(rentalTable.total || 0)} slot
                </span>
                <div className="admin-pagination-controls">
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={rentalTable.page <= 1}
                    onClick={() => rentalTable.setPage((p) => Math.max(1, p - 1))}
                  >
                    <window.Icon name="chevron-left" size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={rentalTable.page >= rentalTotalPages}
                    onClick={() => rentalTable.setPage((p) => Math.min(rentalTotalPages, p + 1))}
                  >
                    <window.Icon name="chevron-right" size={13} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB (b): RELOCATED RENTAL ALLOCATION, PRICING & PAYOS STATUS */}
          {subTab === 'config' && (
            <div className="rental-config-stack">
              {configFeedback && (
                <div className={`admin-inline-alert ${configFeedback.type === 'success' ? 'is-success' : 'is-error'}`}>
                  <span className="admin-inline-alert-body">
                    <window.Icon name={configFeedback.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                    <span>{configFeedback.text}</span>
                  </span>
                </div>
              )}

              {configLoading && !allocationRules && (
                <div className="admin-empty-box">Đang tải cấu hình phân bổ thuê bot...</div>
              )}

              {allocationRules && (
                <>
                  {/* 1. Plans & Pricing per Month */}
                  <div className="farm-section-card">
                    <span className="sidebar-section-lbl rental-section-lbl">BẢNG GIÁ VÀ FILE PHÂN BỔ MẶC ĐỊNH</span>
                    <p className="rental-helper-text">
                      Admin toàn quyền quản trị: Chọn file bot nào thì khi người dùng thuê gói đó, hệ thống sẽ gán tài khoản vào chính xác file bot đã chỉ định.
                    </p>
                    <div className="rental-plan-list">
                      {Object.entries(allocationRules.plans || {}).map(([key, plan]) => {
                        const currentFeats = plan.features || (
                          key === 'FULL'
                            ? ['farm', 'fish', 'diamond', 'sellOre', 'upThue']
                            : (key === 'FISH' ? ['fish', 'upThue'] : ['farm', 'upThue'])
                        );
                        return (
                          <div key={key} className="rental-plan-card">
                            <div>
                              <strong className="rental-plan-name">{plan.name} ({key})</strong>
                            </div>
                            <div>
                              <label className="rental-plan-field-lbl">Giá / Tháng (VNĐ):</label>
                              <input
                                type="number"
                                className="form-control"
                                value={plan.priceMonth}
                                min="0"
                                onChange={(e) => {
                                  const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                  setAllocationRules((prev) => ({
                                    ...prev,
                                    plans: {
                                      ...prev.plans,
                                      [key]: { ...prev.plans[key], priceMonth: val }
                                    }
                                  }));
                                }}
                              />
                            </div>
                            <div>
                              <label className="rental-plan-field-lbl">File Bot Chỉ Định (Phân Bổ):</label>
                              <select
                                className="form-control"
                                value={plan.defaultFileId || 'file_1'}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const chosenFile = availableFiles.find((f) => f.id === val);
                                  setAllocationRules((prev) => ({
                                    ...prev,
                                    plans: {
                                      ...prev.plans,
                                      [key]: {
                                        ...prev.plans[key],
                                        defaultFileId: val,
                                        modType: chosenFile?.modType || prev.plans[key]?.modType
                                      }
                                    }
                                  }));
                                }}
                              >
                                {availableFiles.map((f) => (
                                  <option key={f.id} value={f.id}>{f.name} ({f.modType})</option>
                                ))}
                              </select>
                            </div>

                            <div className="plan-feature-chips-container">
                              <span className="plan-feature-chips-label">
                                <window.Icon name="shield" size={12} color="var(--apple-blue)" />
                                Chức Năng Được Phép Hoạt Động Trong Gói:
                              </span>
                              <div className="plan-feature-chips-grid">
                                {ALL_AVAILABLE_FEATURES.map((feat) => {
                                  const isActive = currentFeats.includes(feat.key);
                                  return (
                                    <button
                                      key={feat.key}
                                      type="button"
                                      className={`plan-feature-chip ${isActive ? 'active' : ''}`}
                                      onClick={() => handleTogglePlanFeature(key, feat.key)}
                                      title={isActive ? `Tắt tính năng ${feat.label}` : `Bật tính năng ${feat.label}`}
                                    >
                                      <window.Icon name={feat.icon} size={12} color={isActive ? 'var(--apple-green)' : 'var(--text-tertiary)'} />
                                      <span>{feat.label}</span>
                                      {isActive && <window.Icon name="check" size={10} color="var(--apple-green)" />}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Duration Discounts */}
                  <div className="farm-section-card">
                    <span className="sidebar-section-lbl rental-section-lbl">CHIẾT KHẤU THỜI HẠN THUÊ BOT (% GIẢM GIÁ THEO SỐ THÁNG)</span>
                    <div className="rental-inline-form">
                      <div>
                        <label className="rental-plan-field-lbl">Số Tháng Thuê:</label>
                        <input
                          type="number"
                          className="form-control"
                          value={newMonthNumber}
                          onChange={(e) => setNewMonthNumber(e.target.value)}
                          min="1"
                          max="36"
                        />
                      </div>
                      <div>
                        <label className="rental-plan-field-lbl">Mức Giảm Giá (%):</label>
                        <input
                          type="number"
                          className="form-control"
                          value={newMonthDiscount}
                          onChange={(e) => setNewMonthDiscount(e.target.value)}
                          min="0"
                          max="100"
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleAddDurationDiscount}
                      >
                        <window.Icon name="plus" size={13} />
                        <span>Thêm Kỳ Hạn</span>
                      </button>
                    </div>

                    <div className="rental-chip-list">
                      {Object.entries(allocationRules.durationDiscounts || {})
                        .sort(([a], [b]) => Number(a) - Number(b))
                        .map(([month, discount]) => (
                          <div key={month} className="rental-chip-item">
                            <span><strong>{month} Tháng</strong>: Giảm <strong>{discount}%</strong></span>
                            <button
                              type="button"
                              className="rental-chip-del"
                              onClick={() => handleDeleteDurationDiscount(month)}
                              title="Xóa kỳ hạn này"
                            >
                              <window.Icon name="x" size={12} />
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>

                  {/* 3. Top-Up Bonus Tiers */}
                  <div className="farm-section-card">
                    <span className="sidebar-section-lbl rental-section-lbl">CHÍNH SÁCH KHUYẾN MÃI NẠP TIỀN (% THƯỞNG VÍ)</span>
                    <p className="rental-helper-text">
                      Khi người dùng nạp tiền đạt hoặc vượt mốc, hệ thống tự động cộng thêm % khuyến mãi tương ứng vào ví.
                    </p>
                    <div className="rental-inline-form">
                      <div>
                        <label className="rental-plan-field-lbl">Mốc Nạp Tối Thiểu (VNĐ):</label>
                        <input
                          type="number"
                          className="form-control"
                          value={newBonusMinAmount}
                          onChange={(e) => setNewBonusMinAmount(e.target.value)}
                          step="10000"
                        />
                      </div>
                      <div>
                        <label className="rental-plan-field-lbl">Thưởng Thêm (%):</label>
                        <input
                          type="number"
                          className="form-control"
                          value={newBonusPercent}
                          onChange={(e) => setNewBonusPercent(e.target.value)}
                          min="1"
                          max="100"
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleAddBonusTier}
                      >
                        <window.Icon name="plus" size={13} />
                        <span>Thêm Mốc Thưởng</span>
                      </button>
                    </div>

                    <div className="rental-chip-list">
                      {(allocationRules.topupBonusTiers || []).map((tier) => (
                        <div key={tier.minAmount} className="rental-chip-item is-bonus">
                          <span>Nạp ≥ <strong>{formatMoney(tier.minAmount)} đ</strong>: Tặng <strong>+{tier.bonusPercent}%</strong></span>
                          <button
                            type="button"
                            className="rental-chip-del"
                            onClick={() => handleDeleteBonusTier(tier.minAmount)}
                            title="Xóa mốc thưởng này"
                          >
                            <window.Icon name="x" size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 4. Top-Up Presets & Min Limit */}
                  <div className="farm-section-card admin-preset-card">
                    <span className="sidebar-section-lbl admin-preset-header">CẤU HÌNH MỆNH GIÁ NẠP TIỀN & HẠN MỨC (TOP-UP PRESETS)</span>
                    <p className="admin-preset-desc">
                      Danh sách mệnh giá hiển thị sẵn để người dùng bấm chọn nhanh tại trang Nạp Tiền.
                    </p>

                    <div className="admin-preset-form-row">
                      <div>
                        <label className="admin-preset-lbl">Thêm Mệnh Giá Mới (VNĐ):</label>
                        <input
                          type="number"
                          className="form-control"
                          value={newPresetAmount}
                          onChange={(e) => setNewPresetAmount(e.target.value)}
                          step="10000"
                          min="1000"
                          placeholder="VD: 50000"
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleAddTopupPreset}
                      >
                        <window.Icon name="plus" size={13} />
                        <span>Thêm Mệnh Giá</span>
                      </button>
                    </div>

                    <div className="admin-preset-badge-wrap">
                      {(allocationRules.topupPresets || [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000]).map((amt) => (
                        <div key={amt} className="admin-preset-badge">
                          <span><strong>{formatMoney(amt)} đ</strong></span>
                          <button
                            type="button"
                            className="admin-preset-delete-btn"
                            onClick={() => handleDeleteTopupPreset(amt)}
                            title="Xóa mệnh giá này"
                          >
                            <window.Icon name="x" size={12} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="admin-min-topup-row">
                      <div>
                        <label className="admin-preset-lbl">Số Tiền Nạp Tối Thiểu (VNĐ):</label>
                        <span className="sidebar-sub">Mức tiền tối thiểu cho phép mỗi giao dịch nạp qua payOS / VietQR</span>
                      </div>
                      <input
                        type="number"
                        className="form-control admin-min-topup-input"
                        value={allocationRules.minTopupAmount ?? 10000}
                        onChange={(e) => handleMinTopupChange(e.target.value)}
                        step="5000"
                        min="1000"
                      />
                    </div>
                  </div>

                  {/* 5. Cancellation Policy */}
                  <div className="farm-section-card">
                    <span className="sidebar-section-lbl rental-section-lbl">CẤU HÌNH HỦY SLOT & PHÍ HOÀN TIỀN VỀ VÍ</span>
                    <p className="rental-helper-text">
                      Admin cài đặt tỷ lệ % phí khấu trừ khi người dùng chủ động hủy Slot bot và số giờ tối thiểu cần giữ slot trước khi được hủy hoàn tiền.
                    </p>
                    <div className="rental-policy-grid">
                      <div className="form-group">
                        <label className="rental-plan-field-lbl">Phí Hủy Slot (% Khấu Trừ Khi Hoàn):</label>
                        <div className="rental-input-unit-row">
                          <input
                            type="number"
                            className="form-control"
                            min="0"
                            max="100"
                            value={allocationRules.cancellationFeePercent ?? 10}
                            onChange={(e) => {
                              const val = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
                              setAllocationRules((prev) => ({ ...prev, cancellationFeePercent: val }));
                            }}
                          />
                          <span className="rental-input-unit">%</span>
                        </div>
                        <span className="rental-helper-text">
                          Ví dụ đặt 10%: Khách còn 100k tiền dư sẽ được hoàn 90k vào ví, trừ 10k phí hủy.
                        </span>
                      </div>

                      <div className="form-group">
                        <label className="rental-plan-field-lbl">Thời Gian Thuê Tối Thiểu Trước Khi Được Hủy (Giờ):</label>
                        <div className="rental-input-unit-row">
                          <input
                            type="number"
                            className="form-control"
                            min="0"
                            max="720"
                            value={allocationRules.minHoldHours ?? 1}
                            onChange={(e) => {
                              const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                              setAllocationRules((prev) => ({ ...prev, minHoldHours: val }));
                            }}
                          />
                          <span className="rental-input-unit">Giờ</span>
                        </div>
                        <span className="rental-helper-text">
                          Ngăn chặn spam thuê rồi hủy liên tục. Đặt 0 nếu cho phép hủy ngay lập tức.
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 6. Read-only PayOS Status (NO raw secrets) */}
                  <div className="farm-section-card">
                    <div className="payos-env-header">
                      <span className="sidebar-section-lbl">CỔNG THANH TOÁN TỰ ĐỘNG payOS (CẤU HÌNH QUA FILE .ENV)</span>
                      <a href="https://payos.vn" target="_blank" rel="noreferrer" className="payos-env-link">
                        <span>payos.vn</span>
                        <window.Icon name="external-link" size={12} />
                      </a>
                    </div>
                    <p className="rental-helper-text">
                      Toàn bộ khóa bảo mật payOS được lưu trữ trong file <code>.env</code> trên máy chủ, không lưu hoặc nhập secret thô trên giao diện web.
                    </p>

                    <div className="payos-env-box">
                      <div className="payos-env-row">
                        <span className="payos-env-status-lbl">Trạng thái cổng payOS:</span>
                        {payosEnv?.configuredInEnv && payosEnv?.enabled ? (
                          <span className="payos-env-status-val is-active">
                            <span className="payos-env-dot"></span>
                            <span>Đang Kích Hoạt Tự Động (24/7)</span>
                          </span>
                        ) : payosEnv?.configuredInEnv && !payosEnv?.enabled ? (
                          <span className="payos-env-status-val is-paused">
                            <span className="payos-env-dot"></span>
                            <span>Đã có biến trong .env nhưng PAYOS_ENABLED=false</span>
                          </span>
                        ) : (
                          <span className="payos-env-status-val is-off">
                            <span className="payos-env-dot"></span>
                            <span>Chưa cấu hình trong .env (Dùng VietQR thường)</span>
                          </span>
                        )}
                      </div>

                      {payosEnv?.configuredInEnv && (
                        <>
                          <div className="payos-env-row">
                            <span className="payos-env-status-lbl">Client ID (Masked):</span>
                            <code className="payos-env-code">{payosEnv.clientIdMasked || 'Chưa thiết lập'}</code>
                          </div>
                          <div className="payos-env-row">
                            <span className="payos-env-status-lbl">Ngân hàng nhận tiền:</span>
                            <strong>{payosEnv.bankName || 'MBBank'} - {payosEnv.bankAccount || 'Chưa thiết lập'}</strong>
                          </div>
                        </>
                      )}

                      <div className="payos-env-row payos-env-row-divider">
                        <span className="payos-env-status-lbl">Webhook URL:</span>
                        <code className="payos-env-webhook">
                          {window.location.origin}/api/billing/payos-webhook
                        </code>
                      </div>
                    </div>

                    <div className="payos-env-note">
                      <window.Icon name="info" size={14} color="var(--apple-blue)" />
                      <span>
                        Để bật hoặc đổi tài khoản payOS: cập nhật <code>PAYOS_ENABLED=true</code>, <code>PAYOS_CLIENT_ID</code>, <code>PAYOS_API_KEY</code>, <code>PAYOS_CHECKSUM_KEY</code> trong file <code>.env</code> trên server.
                      </span>
                    </div>
                  </div>

                  {/* 7. Proxy Security Policy Info Card */}
                  <div className="proxy-security-card">
                    <div className="proxy-security-header">
                      <div className="proxy-security-title">
                        <window.Icon name="shield" size={15} color="var(--apple-green)" />
                        <span>Hệ Thống Phân Bổ Proxy & Bảo Mật Máy Chủ</span>
                      </div>
                      <span className="proxy-security-badge">
                        <window.Icon name="check" size={11} color="var(--apple-green)" />
                        Dynamic Best-Fit & 100% Fail-Closed
                      </span>
                    </div>
                    <div className="proxy-security-grid">
                      <div className="proxy-security-item">
                        <span className="proxy-security-item-lbl">Thuật Toán Phân Bổ:</span>
                        <span className="proxy-security-item-val">Dynamic Priority Scoring (Lấp đầy thùng 6/6)</span>
                      </div>
                      <div className="proxy-security-item">
                        <span className="proxy-security-item-lbl">Chính Sách Bảo Mật IP:</span>
                        <span className="proxy-security-item-val">100% SOCKS5 Proxy (Fail-Closed)</span>
                      </div>
                    </div>
                  </div>

                  <div className="admin-modal-footer">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleSaveRentalRules}
                      disabled={configSaving}
                    >
                      <window.Icon name="check" size={14} />
                      <span>{configSaving ? 'Đang lưu...' : 'Lưu Cấu Hình Phân Bổ & Thuê Bot'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB (c): VOUCHER CRUD (.voucher-table + < 768px .voucher-mobile-card) */}
          {subTab === 'vouchers' && (
            <div className="farm-section-card voucher-admin-card">
              <div className="voucher-admin-title">
                <span className="sidebar-section-lbl">QUẢN LÝ MÃ GIẢM GIÁ (VOUCHER)</span>
                {editingVoucherCode && (
                  <span className="voucher-editing-badge">
                    (Đang sửa mã: <strong>{editingVoucherCode}</strong>)
                  </span>
                )}
              </div>

              {voucherFeedback && (
                <div className={`admin-inline-alert ${voucherFeedback.type === 'success' ? 'is-success' : 'is-error'}`}>
                  <span className="admin-inline-alert-body">
                    <window.Icon name={voucherFeedback.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                    <span>{voucherFeedback.text}</span>
                  </span>
                </div>
              )}

              {/* Add/Edit Voucher Form */}
              <div className="voucher-form-grid">
                <div className="voucher-field-group">
                  <label className="voucher-field-label">Mã Code:</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="VD: GIAM20K"
                    value={newVoucherCode}
                    onChange={(e) => setNewVoucherCode(e.target.value.toUpperCase())}
                    disabled={Boolean(editingVoucherCode)}
                  />
                </div>
                <div className="voucher-field-group">
                  <label className="voucher-field-label">Hình Thức Giảm:</label>
                  <select
                    className="form-control"
                    value={newVoucherDiscountType}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setNewVoucherDiscountType(nextType);
                      if (nextType === 'PERCENT' && newVoucherValue > 100) {
                        setNewVoucherValue(15);
                      } else if (nextType === 'FIXED' && newVoucherValue <= 100) {
                        setNewVoucherValue(20000);
                      }
                    }}
                  >
                    <option value="PERCENT">Theo phần trăm (%)</option>
                    <option value="FIXED">Số tiền thực tế (VNĐ)</option>
                  </select>
                </div>
                <div className="voucher-field-group">
                  <label className="voucher-field-label">
                    {newVoucherDiscountType === 'PERCENT' ? 'Mức Giảm (%):' : 'Số Tiền Giảm (đ):'}
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherValue}
                    onChange={(e) => setNewVoucherValue(e.target.value)}
                    min="1"
                    max={newVoucherDiscountType === 'PERCENT' ? '100' : undefined}
                    placeholder={newVoucherDiscountType === 'PERCENT' ? '15' : '20000'}
                  />
                </div>
                <div className="voucher-field-group">
                  <label className="voucher-field-label">
                    {newVoucherDiscountType === 'PERCENT' ? 'Giảm Tối Đa (VNĐ):' : 'Giảm Tối Đa:'}
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherDiscountType === 'PERCENT' ? (newVoucherMaxDiscount || '') : ''}
                    onChange={(e) => setNewVoucherMaxDiscount(e.target.value)}
                    min="0"
                    step="5000"
                    disabled={newVoucherDiscountType === 'FIXED'}
                    placeholder={newVoucherDiscountType === 'PERCENT' ? '0 = Không giới hạn' : 'Không áp dụng'}
                  />
                </div>
                <div className="voucher-field-group">
                  <label className="voucher-field-label">Lượt / Mỗi Tài Khoản:</label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMaxUsesPerUser}
                    onChange={(e) => setNewVoucherMaxUsesPerUser(e.target.value)}
                    min="1"
                    placeholder="1"
                  />
                </div>
                <div className="voucher-field-group">
                  <label className="voucher-field-label">Tổng Lượt Toàn HT:</label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMaxUses}
                    onChange={(e) => setNewVoucherMaxUses(e.target.value)}
                    min="1"
                    placeholder="100"
                  />
                </div>
                <div className="voucher-btn-group">
                  <button
                    type="button"
                    className={`btn btn-sm ${editingVoucherCode ? 'btn-warning' : 'btn-primary'} voucher-create-btn`}
                    onClick={handleSaveVoucher}
                    disabled={!newVoucherCode.trim()}
                  >
                    {editingVoucherCode ? 'Lưu' : '+ Tạo'}
                  </button>
                  {editingVoucherCode && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm voucher-create-btn"
                      onClick={handleCancelEditVoucher}
                    >
                      Hủy
                    </button>
                  )}
                </div>
              </div>

              {/* Desktop & Responsive Table */}
              <div className="voucher-table-wrapper">
                <table className="voucher-table">
                  <thead>
                    <tr className="voucher-table-head-row">
                      <th className="voucher-th">Mã Code</th>
                      <th className="voucher-th">Mức Giảm</th>
                      <th className="voucher-th">Mỗi Tài Khoản</th>
                      <th className="voucher-th">Đã Dùng / Tối Đa</th>
                      <th className="voucher-th">Hành Động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vouchers.map((v) => (
                      <tr
                        key={v.id || v.code}
                        className={`voucher-table-row ${editingVoucherCode === v.code ? 'is-editing' : ''}`}
                      >
                        <td className="voucher-td" data-label="Mã Code">
                          <span className="voucher-code-badge">{v.code}</span>
                        </td>
                        <td className="voucher-td" data-label="Mức Giảm">
                          <span className="voucher-discount-tag">
                            {v.discountPercent > 0 ? `${v.discountPercent}%` : `${formatMoney(v.discountAmount)} đ`}
                          </span>
                          {v.discountPercent > 0 && v.maxDiscountAmount > 0 && (
                            <span className="voucher-max-discount-sub">
                              (Tối đa {formatMoney(v.maxDiscountAmount)} đ)
                            </span>
                          )}
                        </td>
                        <td className="voucher-td voucher-per-user-tag" data-label="Mỗi Tài Khoản">
                          {v.maxUsesPerUser || 1} lần / acc
                        </td>
                        <td className="voucher-td voucher-usage-tag" data-label="Đã Dùng / Tối Đa">
                          {v.usedCount || 0} / {v.maxUses || 100}
                        </td>
                        <td className="voucher-td" data-label="Hành Động">
                          <div className="voucher-actions-cell">
                            <button
                              type="button"
                              className="btn btn-xs voucher-edit-btn"
                              onClick={() => handleStartEditVoucher(v)}
                              title="Chỉnh sửa mã voucher này"
                            >
                              <window.Icon name="edit" size={12} /> Sửa
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-danger"
                              onClick={() => handleDeleteVoucher(v.code)}
                              title="Xóa mã voucher này"
                            >
                              <window.Icon name="trash" size={12} /> Xóa
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Voucher Cards (< 768px) */}
              <div className="voucher-mobile-list">
                {vouchers.map((v) => (
                  <div key={`m-${v.id || v.code}`} className="voucher-mobile-card">
                    <div className="voucher-mobile-card-header">
                      <span className="voucher-code-badge">{v.code}</span>
                      <span className="voucher-discount-tag">
                        {v.discountPercent > 0 ? `${v.discountPercent}%` : `${formatMoney(v.discountAmount)} đ`}
                      </span>
                    </div>
                    <div className="voucher-mobile-card-row">
                      <span>Mỗi tài khoản:</span>
                      <strong>{v.maxUsesPerUser || 1} lần / acc</strong>
                    </div>
                    <div className="voucher-mobile-card-row">
                      <span>Đã dùng / Tối đa:</span>
                      <strong>{v.usedCount || 0} / {v.maxUses || 100}</strong>
                    </div>
                    <div className="voucher-mobile-card-actions">
                      <button
                        type="button"
                        className="btn btn-xs voucher-edit-btn"
                        onClick={() => handleStartEditVoucher(v)}
                      >
                        <window.Icon name="edit" size={12} /> Sửa
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-danger"
                        onClick={() => handleDeleteVoucher(v.code)}
                      >
                        <window.Icon name="trash" size={12} /> Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {adjustTargetUser && window.AdminAdjustBalanceModal && (
          <window.AdminAdjustBalanceModal
            user={adjustTargetUser}
            onClose={() => setAdjustTargetUser(null)}
            onSaved={txTable.triggerReload}
          />
        )}

        {rentalActionModal && window.AdminRentalActionModal && (
          <window.AdminRentalActionModal
            rental={rentalActionModal.rental}
            initialMode={rentalActionModal.mode}
            onClose={() => setRentalActionModal(null)}
            onSaved={rentalTable.triggerReload}
          />
        )}
      </div>
    );
  }

  window.AdminTransactionsView = AdminTransactionsView;
})();
