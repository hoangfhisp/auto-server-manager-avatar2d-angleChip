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

  function AdminTransactionsView({
    initialSubTab = 'explorer',
    onSubTabChange,
    initialUserFilter = null,
    onClearInitialUserFilter
  }) {
    const badges = window.adminBadges;
    const [subTab, setSubTabState] = useState(initialSubTab || 'explorer'); // 'explorer' | 'rentals' | 'config' | 'vouchers'
    const setSubTab = useCallback((next) => {
      setSubTabState(next);
      if (onSubTabChange) onSubTabChange(next);
    }, [onSubTabChange]);

    useEffect(() => {
      if (initialSubTab && initialSubTab !== subTab) {
        setSubTabState(initialSubTab);
      }
    }, [initialSubTab]);

    // --- Sub-tab 1a: Transactions Explorer (#2) ---
    const txTable = window.useAdminTableState({ type: 'ALL', status: 'ALL', from: '', to: '', limit: 15 }, 'transactions');
    const [reconcilingCode, setReconcilingCode] = useState(null);
    const [txNotice, setTxNotice] = useState(null);
    const [adjustTargetUser, setAdjustTargetUser] = useState(null);

    // --- Sub-tab 1b: Rentals Explorer (#3) ---
    const rentalTable = window.useAdminTableState({ status: 'ALL', limit: 15 }, 'rentals');
    const [rentalActionModal, setRentalActionModal] = useState(null); // { rental, mode }

    useEffect(() => {
      if (initialUserFilter && (initialUserFilter.userEmail || initialUserFilter.userId)) {
        const kw = initialUserFilter.userEmail || initialUserFilter.userId;
        txTable.setSearch(kw);
        txTable.setPage(1);
        rentalTable.setSearch(kw);
        rentalTable.setPage(1);
        if (onClearInitialUserFilter) onClearInitialUserFilter();
      }
    }, [initialUserFilter]);

    // --- Sub-tab 2 & 3: Rental Allocation Rules, PayOS Status & Vouchers ---
    const cachedTxCfg = (window.__adminTabCache && window.__adminTabCache.get('tx-config')) || null;
    const cachedVouchers = (window.__adminTabCache && window.__adminTabCache.get('tx-vouchers')) || null;
    const cachedVoucherCount = window.__adminTabCache ? window.__adminTabCache.get('tx-voucher-count') : undefined;
    const [allocationRules, setAllocationRules] = useState(() => cachedTxCfg?.rules || null);
    const [availableFiles, setAvailableFiles] = useState(() => cachedTxCfg?.availableFiles || []);
    const [vouchers, setVouchers] = useState(() => (Array.isArray(cachedVouchers?.items) ? cachedVouchers.items : []));
    const [voucherCount, setVoucherCount] = useState(() => {
      if (typeof cachedVoucherCount === 'number') return cachedVoucherCount;
      if (Array.isArray(cachedVouchers?.items)) return cachedVouchers.items.length;
      return null;
    });
    const [payosEnv, setPayosEnv] = useState(() => cachedTxCfg?.payosEnv || null);
    const [configLoading, setConfigLoading] = useState(false);
    const [vouchersLoading, setVouchersLoading] = useState(false);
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
    const [newVoucherDescription, setNewVoucherDescription] = useState('');
    const [newVoucherMinOrder, setNewVoucherMinOrder] = useState(0);
    const [newVoucherMinDurationMonths, setNewVoucherMinDurationMonths] = useState(1);
    const [newVoucherApplicableActions, setNewVoucherApplicableActions] = useState('ALL');
    const [newVoucherApplicablePlan, setNewVoucherApplicablePlan] = useState('');
    const [newVoucherStartsAt, setNewVoucherStartsAt] = useState('');
    const [newVoucherExpiresAt, setNewVoucherExpiresAt] = useState('');
    const [voucherPlanOptions, setVoucherPlanOptions] = useState([]);
    const [openVoucherMenu, setOpenVoucherMenu] = useState(null);
    const voucherMenuRef = useRef(null);

    const toDateTimeLocalInput = (isoOrDate) => {
      if (!isoOrDate) return '';
      const d = new Date(isoOrDate);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const [editingVoucherCode, setEditingVoucherCode] = useState(null);
    const [voucherModalOpen, setVoucherModalOpen] = useState(false);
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
      const res = await window.rentalService.getAdminAllocations('config');
      if (res && res.success && res.data) {
        const nextRules = res.data.rules || null;
        const nextFiles = res.data.availableFiles || [];
        const nextPayos = res.data.payosEnv || null;
        setAllocationRules(nextRules);
        setAvailableFiles(nextFiles);
        setPayosEnv(nextPayos);
        if (window.__adminTabCache) {
          window.__adminTabCache.set('tx-config', {
            rules: nextRules,
            availableFiles: nextFiles,
            payosEnv: nextPayos
          });
        }
      } else {
        setConfigFeedback({
          type: 'error',
          text: res?.message || 'Không thể tải cấu hình phân bổ thuê bot.'
        });
      }
      setConfigLoading(false);
    }, []);

    const loadVouchers = useCallback(async () => {
      if (!window.rentalService) return;
      setVouchersLoading(true);
      const res = window.rentalService.getAdminVouchers
        ? await window.rentalService.getAdminVouchers()
        : await window.rentalService.getAdminAllocations();
      if (res && res.success && res.data) {
        const nextVouchers = res.data.vouchers || [];
        setVouchers(nextVouchers);
        setVoucherCount(nextVouchers.length);
        if (window.__adminTabCache) {
          window.__adminTabCache.set('tx-vouchers', { items: nextVouchers, loaded: true });
          window.__adminTabCache.set('tx-voucher-count', nextVouchers.length);
        }
      } else {
        setVoucherFeedback({
          type: 'error',
          text: res?.message || 'Không thể tải danh sách voucher.'
        });
      }
      setVouchersLoading(false);
    }, []);

    // Fetch lightweight voucher count once on mount if not already cached
    useEffect(() => {
      if (voucherCount !== null || subTab === 'vouchers') return;
      if (!window.rentalService?.getAdminVoucherCount) return;
      let cancelled = false;
      window.rentalService.getAdminVoucherCount().then((res) => {
        if (cancelled) return;
        if (res && res.success && res.data && typeof res.data.count === 'number') {
          setVoucherCount(res.data.count);
          if (window.__adminTabCache) {
            window.__adminTabCache.set('tx-voucher-count', res.data.count);
          }
        }
      }).catch(() => {});
      return () => { cancelled = true; };
    }, []);

    useEffect(() => {
      if (subTab === 'explorer') loadTransactions();
    }, [subTab, loadTransactions]);

    useEffect(() => {
      if (subTab === 'rentals') loadRentals();
    }, [subTab, loadRentals]);

    useEffect(() => {
      if (subTab === 'config') loadAllocationConfig();
    }, [subTab, loadAllocationConfig]);

    useEffect(() => {
      if (subTab === 'vouchers') loadVouchers();
    }, [subTab, loadVouchers]);

    useEffect(() => {
      if (subTab !== 'vouchers' && !voucherModalOpen) return;
      if (voucherPlanOptions.length > 0) return;
      const rulesPlans = allocationRules?.plans;
      if (rulesPlans && Object.keys(rulesPlans).length > 0) {
        setVoucherPlanOptions(
          Object.entries(rulesPlans).map(([k, cfg]) => ({
            value: k,
            label: cfg?.name ? `${cfg.name} (${k})` : k
          }))
        );
        return;
      }
      if (window.rentalService && typeof window.rentalService.getPlans === 'function') {
        window.rentalService.getPlans().then((res) => {
          const apiPlans = res?.data?.plans;
          if (apiPlans && Object.keys(apiPlans).length > 0) {
            setVoucherPlanOptions(
              Object.entries(apiPlans).map(([k, cfg]) => ({
                value: k,
                label: cfg?.name ? `${cfg.name} (${k})` : k
              }))
            );
          }
        }).catch(() => {});
      }
    }, [subTab, voucherModalOpen, allocationRules, voucherPlanOptions.length]);

    useEffect(() => {
      if (!openVoucherMenu) return undefined;
      if (voucherMenuRef.current) {
        voucherMenuRef.current.style.top = `${openVoucherMenu.top}px`;
        voucherMenuRef.current.style.left = `${openVoucherMenu.left}px`;
      }
      const close = () => setOpenVoucherMenu(null);
      document.addEventListener('click', close);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
      return () => {
        document.removeEventListener('click', close);
        window.removeEventListener('scroll', close, true);
        window.removeEventListener('resize', close);
      };
    }, [openVoucherMenu]);

    const toggleVoucherKebab = (e, v, key) => {
      e.stopPropagation();
      if (openVoucherMenu && openVoucherMenu.key === key) {
        setOpenVoucherMenu(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const menuWidth = 152;
      const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
      const openUp = rect.bottom + 100 > window.innerHeight && rect.top > 120;
      const top = openUp ? rect.top - 84 : rect.bottom + 4;
      setOpenVoucherMenu({ key, voucher: v, top, left });
    };

    const handleToggleVoucherActive = async (v) => {
      if (!window.rentalService || !v?.code) return;
      const prevActive = v.isActive !== false;
      const nextActive = !prevActive;
      setVouchers((prev) => {
        const next = prev.map((item) => (item.code === v.code ? { ...item, isActive: nextActive } : item));
        if (window.__adminTabCache) {
          window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
        }
        return next;
      });
      const res = await window.rentalService.updateVoucher(v.code, { isActive: nextActive });
      if (res && res.success && res.data) {
        setVouchers((prev) => {
          const next = prev.map((item) => (item.code === v.code ? res.data : item));
          if (window.__adminTabCache) {
            window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
          }
          return next;
        });
      } else {
        setVouchers((prev) => {
          const next = prev.map((item) => (item.code === v.code ? { ...item, isActive: prevActive } : item));
          if (window.__adminTabCache) {
            window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
          }
          return next;
        });
        setVoucherFeedback({ type: 'error', text: res?.message || 'Không thể cập nhật trạng thái voucher.' });
      }
    };

    const handleReconcilePayos = (orderCode) => {
      if (!orderCode || !window.adminLedgerService) return;
      const executeReconcile = async () => {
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

      const msg = `Bạn có chắc muốn đối soát đơn PayOS #${orderCode}?\nHệ thống sẽ truy vấn cổng PayOS và tự động cộng tiền vào ví (nếu đã thanh toán) hoặc hủy đơn (nếu đã hết hạn).`;
      if (window.showConfirm) {
        window.showConfirm(msg, executeReconcile, 'Xác Nhận Đối Soát PayOS', 'warning', 'Đối Soát Ngay');
      } else {
        executeReconcile();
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

    const handleSaveRentalRules = () => {
      if (!window.rentalService || !allocationRules) return;
      const executeSave = async () => {
        setConfigSaving(true);
        setConfigFeedback(null);
        const res = await window.rentalService.updateAdminAllocations(allocationRules);
        setConfigSaving(false);
        if (res && res.success) {
          setConfigFeedback({
            type: 'success',
            text: 'Đã lưu cấu hình phân bổ, bảng giá thuê bot và chính sách nạp tiền!'
          });
          if (res.data?.rules) {
            setAllocationRules(res.data.rules);
            if (window.__adminTabCache) {
              const prev = window.__adminTabCache.get('tx-config') || {};
              window.__adminTabCache.set('tx-config', { ...prev, rules: res.data.rules });
            }
          }
        } else {
          setConfigFeedback({
            type: 'error',
            text: res?.message || 'Không thể lưu cấu hình phân bổ!'
          });
        }
      };

      const msg = `Bạn có chắc muốn lưu và áp dụng ngay cấu hình bảng giá thuê bot, chiết khấu kỳ hạn, phí hủy (${allocationRules.cancellationFeePercent ?? 0}%) và chính sách nạp tiền cho toàn hệ thống?`;
      if (window.showConfirm) {
        window.showConfirm(msg, executeSave, 'Xác Nhận Lưu Cấu Hình Hệ Thống', 'warning', 'Lưu Cấu Hình');
      } else {
        executeSave();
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
      setNewVoucherDescription(v.description || '');
      setNewVoucherMinOrder(v.minOrder || 0);
      setNewVoucherMinDurationMonths(v.minDurationMonths || 1);
      setNewVoucherApplicableActions(v.applicableActions || 'ALL');
      setNewVoucherApplicablePlan(v.applicablePlans ? String(v.applicablePlans).trim().toUpperCase() : '');
      setNewVoucherStartsAt(toDateTimeLocalInput(v.startsAt));
      setNewVoucherExpiresAt(toDateTimeLocalInput(v.expiresAt));
      setVoucherModalOpen(true);
    };

    const handleCancelEditVoucher = () => {
      setEditingVoucherCode(null);
      setNewVoucherCode('');
      setNewVoucherDiscountType('PERCENT');
      setNewVoucherValue(15);
      setNewVoucherMaxDiscount(0);
      setNewVoucherMaxUsesPerUser(1);
      setNewVoucherMaxUses(100);
      setNewVoucherDescription('');
      setNewVoucherMinOrder(0);
      setNewVoucherMinDurationMonths(1);
      setNewVoucherApplicableActions('ALL');
      setNewVoucherApplicablePlan('');
      setNewVoucherStartsAt('');
      setNewVoucherExpiresAt('');
    };

    const handleSaveVoucher = async () => {
      if (!newVoucherCode.trim() || !window.rentalService) return;
      setVoucherFeedback(null);
      const isPercent = newVoucherDiscountType === 'PERCENT';
      const numVal = parseInt(newVoucherValue, 10) || 0;
      const maxDisc = isPercent ? (parseInt(newVoucherMaxDiscount, 10) || 0) : 0;
      const editingItem = editingVoucherCode ? vouchers.find((v) => v.code === editingVoucherCode) : null;
      const payload = {
        code: newVoucherCode.trim().toUpperCase(),
        description: newVoucherDescription.trim() || null,
        discountPercent: isPercent ? numVal : 0,
        discountAmount: !isPercent ? numVal : 0,
        maxDiscountAmount: maxDisc,
        minOrder: parseInt(newVoucherMinOrder, 10) || 0,
        minDurationMonths: Math.max(1, parseInt(newVoucherMinDurationMonths, 10) || 1),
        applicableActions: newVoucherApplicableActions || 'ALL',
        applicablePlans: newVoucherApplicablePlan ? String(newVoucherApplicablePlan).trim().toUpperCase() : null,
        startsAt: newVoucherStartsAt ? new Date(newVoucherStartsAt).toISOString() : null,
        expiresAt: newVoucherExpiresAt ? new Date(newVoucherExpiresAt).toISOString() : null,
        isActive: editingItem ? editingItem.isActive !== false : true,
        maxUses: parseInt(newVoucherMaxUses, 10) || 100,
        maxUsesPerUser: parseInt(newVoucherMaxUsesPerUser, 10) || 1
      };

      if (editingVoucherCode) {
        const res = await window.rentalService.updateVoucher(editingVoucherCode, payload);
        if (res && res.success && res.data) {
          setVouchers((prev) => {
            const next = prev.map((v) => (v.code === editingVoucherCode ? res.data : v));
            if (window.__adminTabCache) {
              window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
            }
            return next;
          });
          handleCancelEditVoucher();
          setVoucherModalOpen(false);
          setVoucherFeedback({ type: 'success', text: `Đã cập nhật voucher ${payload.code}.` });
        } else {
          setVoucherFeedback({ type: 'error', text: res?.message || 'Không thể cập nhật voucher.' });
        }
      } else {
        const res = await window.rentalService.createVoucher(payload);
        if (res && res.success && res.data) {
          setVouchers((prev) => {
            const next = [res.data, ...prev];
            setVoucherCount(next.length);
            if (window.__adminTabCache) {
              window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
              window.__adminTabCache.set('tx-voucher-count', next.length);
            }
            return next;
          });
          handleCancelEditVoucher();
          setVoucherModalOpen(false);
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
          setVouchers((prev) => {
            const next = prev.filter((v) => v.code !== code);
            setVoucherCount(next.length);
            if (window.__adminTabCache) {
              window.__adminTabCache.set('tx-vouchers', { items: next, loaded: true });
              window.__adminTabCache.set('tx-voucher-count', next.length);
            }
            return next;
          });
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

          {/* Split Layout: Left Nav (Desktop) / Horizontal Pills (Mobile) */}
          <div className="admin-split-panel">
            <aside className="admin-left-nav" role="tablist" aria-label="Phân mục Giao Dịch & Thuê Bot">
              <button
                type="button"
                className={`admin-left-nav-btn ${subTab === 'explorer' ? 'active' : ''}`}
                onClick={() => setSubTab('explorer')}
              >
                <window.Icon name="dollar-sign" size={14} />
                <span>Sổ Cái Giao Dịch</span>
              </button>
              <button
                type="button"
                className={`admin-left-nav-btn ${subTab === 'rentals' ? 'active' : ''}`}
                onClick={() => setSubTab('rentals')}
              >
                <window.Icon name="layers" size={14} />
                <span>Slot Thuê Bot</span>
              </button>
              <button
                type="button"
                className={`admin-left-nav-btn ${subTab === 'config' ? 'active' : ''}`}
                onClick={() => setSubTab('config')}
              >
                <window.Icon name="sliders" size={14} />
                <span>Cấu Hình Thuê Bot</span>
              </button>
              <button
                type="button"
                className={`admin-left-nav-btn ${subTab === 'vouchers' ? 'active' : ''}`}
                onClick={() => setSubTab('vouchers')}
              >
                <window.Icon name="gift" size={14} />
                <span>Voucher ({voucherCount === null ? '...' : formatNumber(voucherCount)})</span>
              </button>
            </aside>

            <div className="admin-split-content">
              {/* SUB-TAB (a1): TRANSACTIONS EXPLORER */}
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
                              <span className={`admin-badge ${badges ? badges.getTxTypeInfo(tx.type).badgeClass : getTxTypeClass(tx.type)}`}>
                                {badges ? badges.getTxTypeInfo(tx.type).label : tx.type}
                              </span>
                            </td>
                            <td>
                              {(() => {
                                const m = badges ? badges.getMoneySignAndClass(tx) : { prefix: '', absAmount: Math.abs(tx.amount || 0), colorClass: '' };
                                return (
                                  <strong className={m.colorClass}>
                                    {m.prefix}{formatMoney(m.absAmount, true)}
                                  </strong>
                                );
                              })()}
                              {(tx.cashAmount > 0 || tx.bonusAmount > 0) && (
                                <span className="admin-cell-sub">
                                  Thực: {formatMoney(tx.cashAmount || 0)} + Thưởng: {formatMoney(tx.bonusAmount || 0)}
                                </span>
                              )}
                            </td>
                            <td>
                              <span className={`admin-badge ${badges ? badges.getStatusInfo(tx.status).badgeClass : getTxStatusClass(tx.status)}`}>
                                {badges ? badges.getStatusInfo(tx.status).label : (tx.status || 'SUCCESS')}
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

              {window.AdminPagination && (
                <window.AdminPagination
                  page={txTable.page}
                  limit={txTable.limit}
                  total={txTable.total || 0}
                  onPageChange={(nextPage) => txTable.setPage(nextPage)}
                  onLimitChange={(nextLimit) => {
                    txTable.setLimit(nextLimit);
                    txTable.setPage(1);
                  }}
                />
              )}
            </div>
          )}

          {/* SUB-TAB (a2): RENTALS MANAGEMENT (#3) */}
          {subTab === 'rentals' && (
            <div className="admin-modal-stack">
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
                        {rentalTable.items.map((r) => {
                          const isCancelled = r.rentalStatus === 'CANCELLED' || Boolean(r.deletedAt);
                          const stInfo = badges ? badges.getStatusInfo(r.rentalStatus || 'ACTIVE') : { label: r.rentalStatus || 'ACTIVE', badgeClass: 'is-active' };
                          return (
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
                              <span className={`admin-badge ${stInfo.badgeClass}`}>
                                {stInfo.label}
                              </span>
                            </td>
                            <td>{r.rentalExpiresAt ? formatDateTime(r.rentalExpiresAt) : '—'}</td>
                            <td>
                              {isCancelled ? (
                                <span className="admin-cell-sub">Đã kết thúc</span>
                              ) : (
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
                              )}
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards < 768px (#3) */}
                  <div className="admin-mobile-list">
                    {rentalTable.items.map((r) => {
                      const isCancelled = r.rentalStatus === 'CANCELLED' || Boolean(r.deletedAt);
                      const stInfo = badges ? badges.getStatusInfo(r.rentalStatus || 'ACTIVE') : { label: r.rentalStatus || 'ACTIVE', badgeClass: 'is-active' };
                      return (
                      <div key={r.id || r.accountId} className="admin-mobile-card">
                        <div className="admin-mobile-card-header">
                          <div>
                            <div className="admin-cell-primary">{r.username || r.id}</div>
                            <span className="admin-cell-sub">{r.userEmail || r.ownerEmail || r.userId || '—'}</span>
                          </div>
                          <span className={`admin-badge ${stInfo.badgeClass}`}>
                            {stInfo.label}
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
                        {!isCancelled && (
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
                              <span>Hủy Slot</span>
                            </button>
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </>
              )}

              {window.AdminPagination && (
                <window.AdminPagination
                  page={rentalTable.page}
                  limit={rentalTable.limit}
                  total={rentalTable.total || 0}
                  onPageChange={(nextPage) => rentalTable.setPage(nextPage)}
                  onLimitChange={(nextLimit) => {
                    rentalTable.setLimit(nextLimit);
                    rentalTable.setPage(1);
                  }}
                />
              )}
            </div>
          )}

          {/* SUB-TAB (b): RELOCATED RENTAL ALLOCATION, PRICING & PAYOS STATUS */}
          {subTab === 'config' && (
            <div className="rental-config-stack">
              <div className="admin-section-header">
                <div className="admin-section-title-group">
                  <window.Icon name="sliders" size={16} color="var(--apple-blue)" />
                  <h4 className="admin-section-title">Cấu Hình Thuê Bot &amp; Chính Sách Hoàn Tiền</h4>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleSaveRentalRules}
                  disabled={configSaving || !allocationRules}
                >
                  <window.Icon name="save" size={14} />
                  <span>{configSaving ? 'Đang lưu...' : 'Lưu Cấu Hình'}</span>
                </button>
              </div>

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
                              <window.CustomSelect
                                value={plan.defaultFileId || 'file_1'}
                                onChange={(val) => {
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
                                options={availableFiles.map((f) => ({
                                  value: f.id,
                                  label: `${f.name} (${f.modType})`
                                }))}
                              />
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

                  <div className="admin-section-header">
                    <span className="admin-cell-sub">Nhớ bấm Lưu Cấu Hình sau khi thay đổi giá gói, chiết khấu hoặc phí hủy.</span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleSaveRentalRules}
                      disabled={configSaving || !allocationRules}
                    >
                      <window.Icon name="save" size={14} />
                      <span>{configSaving ? 'Đang lưu...' : 'Lưu Cấu Hình'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB (c): VOUCHER CRUD (.voucher-table + < 768px .voucher-mobile-card) */}
          {subTab === 'vouchers' && (
            <div className="farm-section-card voucher-admin-card">
              <div className="admin-section-header">
                <div className="voucher-admin-title">
                  <span className="sidebar-section-lbl">QUẢN LÝ MÃ GIẢM GIÁ (VOUCHER)</span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    handleCancelEditVoucher();
                    setVoucherModalOpen(true);
                  }}
                >
                  <window.Icon name="plus" size={14} />
                  <span>Tạo Voucher Mới</span>
                </button>
              </div>

              {voucherFeedback && (
                <div className={`admin-inline-alert ${voucherFeedback.type === 'success' ? 'is-success' : 'is-error'}`}>
                  <span className="admin-inline-alert-body">
                    <window.Icon name={voucherFeedback.type === 'success' ? 'check-circle-2' : 'alert-triangle'} size={15} />
                    <span>{voucherFeedback.text}</span>
                  </span>
                </div>
              )}

              {/* Desktop & Responsive Table */}
              <div className={`voucher-table-wrapper ${vouchersLoading ? 'is-refreshing' : ''}`}>
                <table className="voucher-table">
                  <thead>
                    <tr className="voucher-table-head-row">
                      <th className="voucher-th">Mã Code</th>
                      <th className="voucher-th">Mức Giảm &amp; ĐK</th>
                      <th className="voucher-th">Phạm Vi</th>
                      <th className="voucher-th">Thời Hạn</th>
                      <th className="voucher-th">Lượt Dùng</th>
                      <th className="voucher-th">Kích Hoạt</th>
                      <th className="voucher-th">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vouchers.map((v) => {
                      const actionLabel = v.applicableActions === 'RENTAL' ? 'Thuê mới' : (v.applicableActions === 'RENEWAL' ? 'Gia hạn' : 'Tất cả');
                      const planText = v.applicablePlans || 'Tất cả gói';
                      const timeText = v.expiresAt ? formatDateTime(v.expiresAt) : 'Vĩnh viễn';
                      return (
                      <tr
                        key={v.id || v.code}
                        className={`voucher-table-row ${editingVoucherCode === v.code ? 'is-editing' : ''}`}
                      >
                        <td className="voucher-td" data-label="Mã Code">
                          <span className="voucher-code-badge">{v.code}</span>
                          {v.description && (
                            <div className="voucher-desc-sub">{v.description}</div>
                          )}
                        </td>
                        <td className="voucher-td" data-label="Mức Giảm & ĐK">
                          <span className="voucher-discount-tag">
                            {v.discountPercent > 0 ? `${v.discountPercent}%` : `${formatMoney(v.discountAmount)} đ`}
                          </span>
                          {v.discountPercent > 0 && v.maxDiscountAmount > 0 && (
                            <span className="voucher-max-discount-sub">
                              (Tối đa {formatMoney(v.maxDiscountAmount)} đ)
                            </span>
                          )}
                          {(v.minOrder > 0 || (v.minDurationMonths || 1) > 1) && (
                            <div className="voucher-meta-sub">
                              {v.minOrder > 0 ? `Đơn ≥ ${formatMoney(v.minOrder)} đ` : ''}
                              {v.minOrder > 0 && (v.minDurationMonths || 1) > 1 ? ' • ' : ''}
                              {(v.minDurationMonths || 1) > 1 ? `≥ ${v.minDurationMonths} tháng` : ''}
                            </div>
                          )}
                        </td>
                        <td className="voucher-td" data-label="Phạm Vi">
                          <div className="voucher-scope-badges">
                            <span className="voucher-scope-pill">{planText}</span>
                            <span className="voucher-scope-pill is-action">{actionLabel}</span>
                          </div>
                        </td>
                        <td className="voucher-td" data-label="Thời Hạn">
                          <div className="voucher-meta-sub">{timeText}</div>
                          {v.startsAt && (
                            <div className="voucher-meta-sub">Từ: {formatDateTime(v.startsAt)}</div>
                          )}
                        </td>
                        <td className="voucher-td voucher-usage-tag" data-label="Lượt Dùng">
                          <div>{v.usedCount || 0} / {v.maxUses || 100}</div>
                          <div className="voucher-meta-sub">{v.maxUsesPerUser || 1} lần / acc</div>
                        </td>
                        <td className="voucher-td" data-label="Kích Hoạt">
                          <label className="voucher-switch" title={v.isActive === false ? 'Bật voucher' : 'Tắt voucher'}>
                            <input
                              type="checkbox"
                              checked={v.isActive !== false}
                              onChange={() => handleToggleVoucherActive(v)}
                            />
                            <span className="voucher-switch-slider" />
                          </label>
                        </td>
                        <td className="voucher-td" data-label="Thao Tác">
                          <div className="admin-kebab-wrap" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs admin-kebab-btn"
                              onClick={(e) => toggleVoucherKebab(e, v, v.code)}
                              aria-label="Thao tác voucher"
                              title="Thao tác"
                            >
                              <window.Icon name="more-vertical" size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Voucher Cards (< 768px) */}
              <div className="voucher-mobile-list">
                {vouchers.map((v) => {
                  const actionLabel = v.applicableActions === 'RENTAL' ? 'Thuê mới' : (v.applicableActions === 'RENEWAL' ? 'Gia hạn' : 'Tất cả');
                  const planText = v.applicablePlans || 'Tất cả gói';
                  return (
                  <div key={`m-${v.id || v.code}`} className="voucher-mobile-card">
                    <div className="voucher-mobile-card-header">
                      <div className="voucher-mobile-title-wrap">
                        <span className="voucher-code-badge">{v.code}</span>
                        <span className="voucher-discount-tag">
                          {v.discountPercent > 0 ? `${v.discountPercent}%` : `${formatMoney(v.discountAmount)} đ`}
                        </span>
                      </div>
                      <div className="voucher-mobile-head-actions">
                        <label className="voucher-switch" title={v.isActive === false ? 'Bật voucher' : 'Tắt voucher'}>
                          <input
                            type="checkbox"
                            checked={v.isActive !== false}
                            onChange={() => handleToggleVoucherActive(v)}
                          />
                          <span className="voucher-switch-slider" />
                        </label>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs admin-kebab-btn"
                          onClick={(e) => toggleVoucherKebab(e, v, `m-${v.code}`)}
                          aria-label="Thao tác voucher"
                        >
                          <window.Icon name="more-vertical" size={13} />
                        </button>
                      </div>
                    </div>
                    {v.description && (
                      <div className="voucher-desc-sub">{v.description}</div>
                    )}
                    <div className="voucher-mobile-card-row">
                      <span>Phạm vi:</span>
                      <strong>{planText} • {actionLabel}</strong>
                    </div>
                    <div className="voucher-mobile-card-row">
                      <span>Điều kiện:</span>
                      <strong>
                        {v.minOrder > 0 ? `Đơn ≥ ${formatMoney(v.minOrder)}đ` : 'Mọi đơn'} • ≥ {v.minDurationMonths || 1} tháng
                      </strong>
                    </div>
                    <div className="voucher-mobile-card-row">
                      <span>Thời hạn:</span>
                      <strong>{v.expiresAt ? formatDateTime(v.expiresAt) : 'Vĩnh viễn'}</strong>
                    </div>
                    <div className="voucher-mobile-card-row">
                      <span>Lượt dùng:</span>
                      <strong>{v.usedCount || 0} / {v.maxUses || 100} ({v.maxUsesPerUser || 1} lần/acc)</strong>
                    </div>
                  </div>
                  );
                })}
              </div>

              {openVoucherMenu && typeof document !== 'undefined' && window.ReactDOM?.createPortal && window.ReactDOM.createPortal(
                <div
                  ref={voucherMenuRef}
                  className="admin-kebab-menu is-portal is-compact"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="admin-kebab-item"
                    onClick={() => {
                      const target = openVoucherMenu.voucher;
                      setOpenVoucherMenu(null);
                      handleStartEditVoucher(target);
                    }}
                  >
                    <window.Icon name="edit" size={13} />
                    <span>Chỉnh sửa</span>
                  </button>
                  <button
                    type="button"
                    className="admin-kebab-item is-danger"
                    onClick={() => {
                      const targetCode = openVoucherMenu.voucher.code;
                      setOpenVoucherMenu(null);
                      handleDeleteVoucher(targetCode);
                    }}
                  >
                    <window.Icon name="trash" size={13} />
                    <span>Xóa voucher</span>
                  </button>
                </div>,
                document.body
              )}
            </div>
          )}
            </div>
          </div>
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

        {voucherModalOpen && window.ModalBase && (
          <window.ModalBase
            title={editingVoucherCode ? `Chỉnh Sửa Voucher: ${editingVoucherCode}` : 'Tạo Mã Giảm Giá Mới'}
            subtitle="Thiết lập mã ưu đãi áp dụng khi khách thuê hoặc gia hạn bot"
            icon="gift"
            iconColor="var(--apple-orange)"
            size="md"
            zIndex={10030}
            onClose={() => {
              setVoucherModalOpen(false);
              handleCancelEditVoucher();
            }}
            footer={
              <div className="admin-modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setVoucherModalOpen(false);
                    handleCancelEditVoucher();
                  }}
                >
                  Đóng
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSaveVoucher}
                  disabled={!newVoucherCode.trim()}
                >
                  <window.Icon name={editingVoucherCode ? 'save' : 'plus'} size={14} />
                  <span>{editingVoucherCode ? 'Lưu Thay Đổi' : 'Tạo Voucher'}</span>
                </button>
              </div>
            }
          >
            <div className="admin-modal-stack">
              <div className="form-row">
                <div className="form-group">
                  <label>Mã Code:<span className="voucher-required-star">*</span></label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="VD: GIAM20K"
                    value={newVoucherCode}
                    onChange={(e) => setNewVoucherCode(e.target.value.toUpperCase())}
                    disabled={Boolean(editingVoucherCode)}
                    autoFocus={!editingVoucherCode}
                  />
                </div>
                <div className="form-group">
                  <label>Hình Thức Giảm:<span className="voucher-required-star">*</span></label>
                  <window.CustomSelect
                    value={newVoucherDiscountType}
                    onChange={(nextType) => {
                      setNewVoucherDiscountType(nextType);
                      if (nextType === 'PERCENT' && newVoucherValue > 100) {
                        setNewVoucherValue(15);
                      } else if (nextType === 'FIXED' && newVoucherValue <= 100) {
                        setNewVoucherValue(20000);
                      }
                    }}
                    options={[
                      { value: 'PERCENT', label: 'Theo phần trăm (%)' },
                      { value: 'FIXED', label: 'Số tiền thực tế (VNĐ)' }
                    ]}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>{newVoucherDiscountType === 'PERCENT' ? 'Mức Giảm (%):' : 'Số Tiền Giảm (đ):'}<span className="voucher-required-star">*</span></label>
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
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>{newVoucherDiscountType === 'PERCENT' ? 'Giảm Tối Đa (VNĐ):' : 'Giảm Tối Đa:'}</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Giảm Tối Đa" text="Chỉ áp dụng cho giảm theo %. Nhập 0 = không giới hạn số tiền giảm tối đa." />}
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
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Lượt / Mỗi Tài Khoản:<span className="voucher-required-star">*</span></label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMaxUsesPerUser}
                    onChange={(e) => setNewVoucherMaxUsesPerUser(e.target.value)}
                    min="1"
                    placeholder="1"
                  />
                </div>
                <div className="form-group">
                  <label>Tổng Lượt Toàn Hệ Thống:<span className="voucher-required-star">*</span></label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMaxUses}
                    onChange={(e) => setNewVoucherMaxUses(e.target.value)}
                    min="1"
                    placeholder="100"
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>Đơn Tối Thiểu (VNĐ):</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Đơn Tối Thiểu" text="Giá trị đơn hàng sau khuyến mãi thời hạn phải lớn hơn hoặc bằng (≥) số tiền này mới áp dụng được mã. Nhập 0 = không yêu cầu." />}
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMinOrder}
                    onChange={(e) => setNewVoucherMinOrder(e.target.value)}
                    min="0"
                    step="5000"
                    placeholder="0 = Không yêu cầu"
                  />
                </div>
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>Thuê Tối Thiểu (Tháng):</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Thuê Tối Thiểu (Tháng)" text="Số tháng khách thuê/gia hạn phải lớn hơn hoặc bằng (≥) số tháng nhập ở đây. Nhập 1 = áp dụng cho mọi thời hạn." />}
                  </label>
                  <input
                    type="number"
                    className="form-control"
                    value={newVoucherMinDurationMonths}
                    onChange={(e) => setNewVoucherMinDurationMonths(e.target.value)}
                    min="1"
                    step="1"
                    placeholder="1"
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Loại Áp Dụng:</label>
                  <window.CustomSelect
                    value={newVoucherApplicableActions}
                    onChange={(val) => setNewVoucherApplicableActions(val)}
                    options={[
                      { value: 'ALL', label: 'Tất cả (Thuê mới & Gia hạn)' },
                      { value: 'RENTAL', label: 'Chỉ Thuê Mới' },
                      { value: 'RENEWAL', label: 'Chỉ Gia Hạn / Đổi Gói' }
                    ]}
                  />
                </div>
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>Gói Bot Áp Dụng:</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Gói Bot Áp Dụng" text="Chọn gói bot được phép áp mã. Chọn 'Tất cả các gói' để áp dụng cho mọi gói hiện có và gói mới sau này." />}
                  </label>
                  <window.CustomSelect
                    value={newVoucherApplicablePlan}
                    onChange={(val) => setNewVoucherApplicablePlan(val)}
                    options={[
                      { value: '', label: 'Tất cả các gói' },
                      ...voucherPlanOptions,
                      ...(newVoucherApplicablePlan && !voucherPlanOptions.some((o) => o.value === newVoucherApplicablePlan)
                        ? [{ value: newVoucherApplicablePlan, label: `Nhiều gói (${newVoucherApplicablePlan})` }]
                        : [])
                    ]}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>Ngày Bắt Đầu (Tùy chọn):</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Ngày Bắt Đầu" text="Thời điểm mã bắt đầu có hiệu lực. Để trống = có hiệu lực ngay lập tức." />}
                  </label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={newVoucherStartsAt}
                    onChange={(e) => setNewVoucherStartsAt(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="voucher-label-row">
                    <span>Ngày Hết Hạn (Tùy chọn):</span>
                    {window.InfoTooltip && <window.InfoTooltip title="Ngày Hết Hạn" text="Thời điểm mã tự động hết hạn. Để trống = áp dụng vĩnh viễn." />}
                  </label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={newVoucherExpiresAt}
                    onChange={(e) => setNewVoucherExpiresAt(e.target.value)}
                  />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group voucher-desc-group">
                  <label>Mô Tả Ngắn (Tùy chọn):</label>
                  <input
                    type="text"
                    className="form-control"
                    maxLength={255}
                    placeholder="VD: Giảm 20% gói Full từ 3 tháng"
                    value={newVoucherDescription}
                    onChange={(e) => setNewVoucherDescription(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </window.ModalBase>
        )}
      </div>
    );
  }

  window.AdminTransactionsView = AdminTransactionsView;
})();
