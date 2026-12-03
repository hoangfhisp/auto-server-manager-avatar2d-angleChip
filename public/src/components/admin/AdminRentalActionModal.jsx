(() => {
  const { useState, useEffect } = React;
  const { formatMoney, formatDateTime } = window.formatters;

  function AdminRentalActionModal({ rental, initialMode = 'extend', onClose, onSaved }) {
    const [mode, setMode] = useState(initialMode); // 'extend' | 'force-cancel'
    const [days, setDays] = useState('30');
    const [billingMode, setBillingMode] = useState('FREE'); // 'FREE' | 'PLAN_PRICE' | 'DISCOUNT_PERCENT'
    const [discountPercent, setDiscountPercent] = useState('20');
    const [applyDurationDiscount, setApplyDurationDiscount] = useState(true);
    const [deductUserWallet, setDeductUserWallet] = useState(false);

    const [refundMode, setRefundMode] = useState('PRO_RATA'); // 'PRO_RATA' | 'FULL_REFUND' | 'NO_REFUND' | 'CUSTOM'
    const [refundAmount, setRefundAmount] = useState('0');
    const [cancelPreview, setCancelPreview] = useState(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [confirmingCancel, setConfirmingCancel] = useState(false);

    const [reason, setReason] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const accountId = rental?.id || rental?.accountId;

    useEffect(() => {
      if (!accountId || !window.adminLedgerService?.getCancelPreview) return;
      let cancelled = false;
      setPreviewLoading(true);
      window.adminLedgerService.getCancelPreview(accountId).then((res) => {
        if (cancelled) return;
        setPreviewLoading(false);
        if (res && res.success && res.data) {
          setCancelPreview(res.data);
          setRefundAmount(String(res.data.refundAmount ?? 0));
        }
      }).catch(() => {
        if (!cancelled) setPreviewLoading(false);
      });
      return () => { cancelled = true; };
    }, [accountId]);

    const parsedDaysNum = Math.max(1, parseInt(days || '30', 10) || 30);
    const estEffectiveMonth = Number(cancelPreview?.effectivePriceMonth ?? rental?.effectivePriceMonth ?? 50000);
    const estPlanBaseMonth = Number(cancelPreview?.planBasePrice ?? estEffectiveMonth);
    const durationDiscounts = cancelPreview?.durationDiscounts || { 1: 0, 3: 10, 6: 20, 12: 30 };
    const durationTiers = Object.entries(durationDiscounts)
      .map(([m, pct]) => ({ months: Number(m), pct: Number(pct) }))
      .filter((t) => Number.isFinite(t.months) && t.months > 0 && Number.isFinite(t.pct))
      .sort((a, b) => a.months - b.months);
    const matchedTierPct = (() => {
      let bestM = 0;
      let bestP = 0;
      for (const t of durationTiers) {
        if (parsedDaysNum >= t.months * 30 && t.months > bestM) {
          bestM = t.months;
          bestP = Math.min(100, Math.max(0, t.pct));
        }
      }
      return bestP;
    })();
    const effectiveTierPct = applyDurationDiscount ? matchedTierPct : 0;
    const rawExtendPrice = Math.round((estPlanBaseMonth * parsedDaysNum) / 30);
    const tierSavings = Math.floor((rawExtendPrice * effectiveTierPct) / 100);
    const afterTierPrice = Math.max(0, rawExtendPrice - tierSavings);
    const cleanAdminDiscPct = Math.min(100, Math.max(0, Number(discountPercent || 0)));
    const estCharged = billingMode === 'FREE'
      ? 0
      : (billingMode === 'DISCOUNT_PERCENT'
          ? Math.max(0, Math.round(afterTierPrice * (1 - cleanAdminDiscPct / 100)))
          : afterTierPrice);
    const adminDiscSavings = billingMode === 'DISCOUNT_PERCENT' ? Math.max(0, afterTierPrice - estCharged) : 0;
    const estNewEffectiveMonth = (() => {
      const remMs = Number(cancelPreview?.remainingMs || 0);
      const addMs = parsedDaysNum * 86400 * 1000;
      const totMs = remMs + addMs;
      if (totMs <= 0) return 0;
      const monthMs = 30 * 86400 * 1000;
      const oldVal = (remMs / monthMs) * estEffectiveMonth;
      return Math.max(0, Math.round(((oldVal + estCharged) * monthMs) / totMs));
    })();

    const previewRefundDisplay = (() => {
      if (refundMode === 'NO_REFUND') return 0;
      if (refundMode === 'FULL_REFUND') return cancelPreview?.grossRefund ?? 0;
      if (refundMode === 'CUSTOM') return parseInt(refundAmount || '0', 10) || 0;
      return cancelPreview?.refundAmount ?? 0;
    })();
    const feePctLabel = cancelPreview ? `${cancelPreview.cancelFeePercent}%` : '...';
    const effectiveUnitTooltip = 'Đơn giá bình quân gia quyền = (Giá trị tiền thực còn lại cũ + Tiền thực thu mới) ÷ Tổng số tháng còn lại. Nếu Admin tặng ngày 0đ hoặc dùng voucher giảm giá, đơn giá hoàn sẽ tự giảm tương ứng để tránh hoàn vượt tiền thực đóng.';

    const handleSubmit = async (e) => {
      if (e) e.preventDefault();
      setError('');

      if (!accountId) {
        setError('Thiếu ID slot/tài khoản thuê bot.');
        return;
      }
      if (!reason.trim()) {
        setError('Vui lòng nhập lý do thao tác.');
        return;
      }
      if (!window.adminLedgerService) {
        setError('Dịch vụ quản lý thuê bot chưa sẵn sàng.');
        return;
      }

      if (mode === 'extend') {
        const parsedDays = parseInt(days, 10);
        if (!parsedDays || Number.isNaN(parsedDays) || parsedDays <= 0) {
          setError('Số ngày gia hạn phải lớn hơn 0.');
          return;
        }
        const executeExtend = async () => {
          setLoading(true);
          const res = await window.adminLedgerService.extendRental(accountId, {
            days: parsedDays,
            billingMode,
            discountPercent: billingMode === 'DISCOUNT_PERCENT' ? Number(discountPercent || 0) : 0,
            applyDurationDiscount: billingMode !== 'FREE' ? applyDurationDiscount : false,
            deductUserWallet: billingMode !== 'FREE' ? deductUserWallet : false,
            reason: reason.trim()
          });
          setLoading(false);
          if (res && res.success) {
            if (onSaved) onSaved(res.data || res);
            if (onClose) onClose();
          } else {
            setError(res?.message || 'Không thể gia hạn slot thuê bot.');
          }
        };

        const accountLabel = rental?.username || rental?.accountUsername || accountId;
        const billingLabel = billingMode === 'FREE'
          ? 'Tặng miễn phí (0đ)'
          : (billingMode === 'DISCOUNT_PERCENT' ? `Giảm thêm ${cleanAdminDiscPct}%` : 'Giá tiêu chuẩn');
        const sourceLabel = billingMode === 'FREE'
          ? 'Không thu tiền'
          : (deductUserWallet ? 'Trừ ví người dùng' : 'Thu tiền ngoài (Ghi sổ TOPUP + RENEWAL)');
        const confirmMsg = `Tài khoản: ${accountLabel}\nThời gian cộng thêm: +${parsedDays} ngày\nChế độ tính phí: ${billingLabel}\nNguồn thanh toán: ${sourceLabel}\nTổng tiền dự kiến: ${formatMoney(estCharged, true)}\nLý do: ${reason.trim()}`;

        if (window.showConfirm) {
          window.showConfirm(
            confirmMsg,
            executeExtend,
            'Xác Nhận Gia Hạn Slot Thuê Bot',
            'warning',
            'Xác Nhận Gia Hạn'
          );
        } else {
          executeExtend();
        }
      } else {
        if (refundMode === 'CUSTOM') {
          const parsedRefund = parseInt(refundAmount || '0', 10);
          if (Number.isNaN(parsedRefund) || parsedRefund < 0) {
            setError('Số tiền hoàn không được âm.');
            return;
          }
        }
        // Step 1 -> Step 2 confirmation popup like User cancel flow
        if (!confirmingCancel) {
          setConfirmingCancel(true);
          return;
        }

        const payload = {
          mode: refundMode,
          applyCancellationFee: refundMode === 'PRO_RATA',
          reason: reason.trim()
        };
        if (refundMode === 'CUSTOM') {
          payload.refundAmount = parseInt(refundAmount || '0', 10);
        }
        setLoading(true);
        const res = await window.adminLedgerService.forceCancelRental(accountId, payload);
        setLoading(false);
        if (res && res.success) {
          if (onSaved) onSaved(res.data || res);
          if (onClose) onClose();
        } else {
          setError(res?.message || 'Không thể hủy slot thuê bot.');
        }
      }
    };

    return (
      <window.ModalBase
        title={mode === 'extend' ? 'Gia Hạn Slot Thuê Bot' : (confirmingCancel ? 'Xác Nhận Hủy Slot & Hoàn Tiền' : 'Hủy Slot Thuê & Hoàn Tiền')}
        subtitle={rental ? `Bot: ${rental.username || accountId} • Gói: ${rental.rentalPlan || rental.planKey || 'N/A'}` : ''}
        icon={mode === 'extend' ? 'clock' : 'shield-alert'}
        iconColor={mode === 'extend' ? 'var(--apple-blue)' : 'var(--apple-red)'}
        size="md"
        zIndex={10030}
        onClose={onClose}
        footer={
          <div className="admin-modal-footer">
            {confirmingCancel && mode === 'force-cancel' ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setConfirmingCancel(false)} disabled={loading}>
                  Quay Lại Sửa
                </button>
                <button type="button" className="btn btn-danger" onClick={handleSubmit} disabled={loading}>
                  <window.Icon name="check" size={14} />
                  <span>{loading ? 'Đang xử lý...' : `Xác Nhận Hủy & Hoàn ${formatMoney(previewRefundDisplay, true)}`}</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Đóng
                </button>
                <button
                  type="button"
                  className={`btn ${mode === 'force-cancel' ? 'btn-danger' : 'btn-primary'}`}
                  onClick={handleSubmit}
                  disabled={loading}
                >
                  <window.Icon name="check" size={14} />
                  <span>{loading ? 'Đang xử lý...' : (mode === 'extend' ? 'Xác Nhận Gia Hạn' : 'Tiếp Tục Hủy Slot')}</span>
                </button>
              </>
            )}
          </div>
        }
      >
        <form onSubmit={handleSubmit} className="admin-modal-stack">
          {error && (
            <div className="admin-inline-alert is-error">
              <span className="admin-inline-alert-body">
                <window.Icon name="alert-triangle" size={15} />
                <span>{error}</span>
              </span>
            </div>
          )}

          {!confirmingCancel && (
            <div className="admin-subtabs">
              <button
                type="button"
                className={`admin-subtab-btn ${mode === 'extend' ? 'active' : ''}`}
                onClick={() => { setMode('extend'); setConfirmingCancel(false); }}
              >
                <window.Icon name="clock" size={14} />
                <span>Gia Hạn Ngày Thuê</span>
              </button>
              <button
                type="button"
                className={`admin-subtab-btn ${mode === 'force-cancel' ? 'active' : ''}`}
                onClick={() => { setMode('force-cancel'); setConfirmingCancel(false); }}
              >
                <window.Icon name="x-circle" size={14} />
                <span>Hủy & Hoàn Tiền</span>
              </button>
            </div>
          )}

          {rental && (
            <div className="admin-detail-grid">
              <div className="admin-detail-stat">
                <span className="admin-detail-stat-lbl">Khách Hàng</span>
                <span className="admin-detail-stat-val">{rental.userEmail || rental.ownerEmail || rental.userId || '—'}</span>
              </div>
              <div className="admin-detail-stat">
                <span className="admin-detail-stat-lbl">Hết Hạn Hiện Tại</span>
                <span className="admin-detail-stat-val">
                  {rental.rentalExpiresAt ? formatDateTime(rental.rentalExpiresAt) : '—'}
                </span>
              </div>
            </div>
          )}

          {mode === 'extend' ? (
            <>
              <div className="form-row">
                <div className="form-group">
                  <label>Số Ngày Gia Hạn Thêm:</label>
                  <input
                    type="number"
                    className="form-control"
                    min="1"
                    max="3650"
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="form-group">
                  <label>
                    Chế Độ Tính Phí:
                    {window.InfoTooltip && (
                      <window.InfoTooltip
                        title="Cách tính đơn giá hoàn tiền"
                        text="Miễn phí (0đ): giữ nguyên tiền thật cũ, không tính tiền cho ngày tặng thêm. Giá gói / Giảm %: tự áp chiết khấu kỳ hạn của gói (nếu bật) + ghi nhận doanh thu kép chuẩn sổ cái."
                      />
                    )}
                  </label>
                  <window.CustomSelect
                    value={billingMode}
                    onChange={(val) => setBillingMode(val)}
                    options={[
                      { value: 'FREE', label: 'Miễn phí (0đ - Bù ngày)' },
                      { value: 'PLAN_PRICE', label: `Theo giá gói (${formatMoney(estPlanBaseMonth, true)}/tháng)` },
                      { value: 'DISCOUNT_PERCENT', label: 'Admin giảm thêm %' }
                    ]}
                  />
                </div>
              </div>

              {billingMode === 'DISCOUNT_PERCENT' && (
                <div className="form-group">
                  <label>Phần Trăm Admin Giảm Thêm (%):</label>
                  <input
                    type="number"
                    className="form-control"
                    min="0"
                    max="100"
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(e.target.value)}
                  />
                </div>
              )}

              {billingMode !== 'FREE' && matchedTierPct > 0 && (
                <div className="checkbox-group">
                  <input
                    type="checkbox"
                    id="applyDurationDiscountCheck"
                    checked={applyDurationDiscount}
                    onChange={(e) => setApplyDurationDiscount(e.target.checked)}
                  />
                  <label htmlFor="applyDurationDiscountCheck">
                    Áp dụng chiết khấu kỳ hạn của gói (-{matchedTierPct}% cho từ {parsedDaysNum} ngày)
                  </label>
                </div>
              )}

              {billingMode !== 'FREE' && (
                <>
                  <div className="admin-subdetail-box">
                    <div className="admin-subdetail-head">
                      <strong>Bảng Tính Giá Gia Hạn Dự Kiến ({parsedDaysNum} ngày)</strong>
                    </div>
                    <div className="admin-detail-grid">
                      <div className="admin-detail-stat">
                        <span className="admin-detail-stat-lbl">Giá Gốc Gói</span>
                        <span className="admin-detail-stat-val">{formatMoney(rawExtendPrice, true)}</span>
                      </div>
                      <div className="admin-detail-stat">
                        <span className="admin-detail-stat-lbl">Chiết Khấu Kỳ Hạn</span>
                        <span className="admin-detail-stat-val">
                          {effectiveTierPct > 0 ? `-${effectiveTierPct}% (-${formatMoney(tierSavings, true)})` : '0%'}
                        </span>
                      </div>
                      {billingMode === 'DISCOUNT_PERCENT' && (
                        <div className="admin-detail-stat">
                          <span className="admin-detail-stat-lbl">Admin Giảm Thêm</span>
                          <span className="admin-detail-stat-val">
                            -{cleanAdminDiscPct}% (-{formatMoney(adminDiscSavings, true)})
                          </span>
                        </div>
                      )}
                      <div className="admin-detail-stat">
                        <span className="admin-detail-stat-lbl">Tổng Thực Thu</span>
                        <span className="admin-detail-stat-val is-credit-amt">{formatMoney(estCharged, true)}</span>
                      </div>
                      <div className="admin-detail-stat">
                        <span className="admin-detail-stat-lbl">Đơn Giá Hoàn Mới / Tháng</span>
                        <span className="admin-detail-stat-val">{formatMoney(estNewEffectiveMonth, true)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Nguồn Thanh Toán:</label>
                    <window.CustomSelect
                      value={deductUserWallet ? 'WALLET' : 'EXTERNAL_CASH'}
                      onChange={(val) => setDeductUserWallet(val === 'WALLET')}
                      options={[
                        { value: 'EXTERNAL_CASH', label: 'Thu trực tiếp bên ngoài (CK/Tiền mặt — Tự ghi nhận doanh thu, không trừ ví)' },
                        { value: 'WALLET', label: `Trừ trực tiếp ${formatMoney(estCharged, true)} từ Ví của khách` }
                      ]}
                    />
                  </div>
                </>
              )}

              <div className="form-group">
                <label>Lý Do Thực Hiện (Bắt Buộc):</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="VD: Bù ngày bảo trì máy chủ..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            </>
          ) : confirmingCancel ? (
            <div className="admin-cancel-confirm-box">
              <div className="admin-subdetail-head">
                <strong>Biên Lai Xác Nhận Hủy Slot & Hoàn Tiền</strong>
              </div>
              <div className="admin-detail-grid">
                <div className="admin-detail-stat">
                  <span className="admin-detail-stat-lbl">Thời Gian Còn Lại</span>
                  <span className="admin-detail-stat-val">{cancelPreview?.remainingDurationStr || '0 giờ'}</span>
                </div>
                <div className="admin-detail-stat">
                  <span className="admin-detail-stat-lbl">
                    Đơn Giá / Tháng{' '}
                    {window.InfoTooltip && <window.InfoTooltip title="Cách tính Đơn Giá / Tháng" text={effectiveUnitTooltip} />}
                  </span>
                  <span className="admin-detail-stat-val">{formatMoney(estEffectiveMonth, true)}</span>
                </div>
                <div className="admin-detail-stat">
                  <span className="admin-detail-stat-lbl">Phí Hủy Áp Dụng</span>
                  <span className="admin-detail-stat-val">
                    {refundMode === 'PRO_RATA'
                      ? (cancelPreview ? `${cancelPreview.cancelFeePercent}% (${formatMoney(cancelPreview.cancelFee || 0, true)})` : 'Đang tải...')
                      : '0đ (Miễn phí hủy)'}
                  </span>
                </div>
                <div className="admin-detail-stat">
                  <span className="admin-detail-stat-lbl">Hoàn Vào Ví Khách</span>
                  <span className="admin-detail-stat-val is-credit-amt">{formatMoney(previewRefundDisplay, true)}</span>
                </div>
              </div>
              <div className="admin-cancel-confirm-warn">
                <window.Icon name="alert-triangle" size={16} />
                <span>
                  Thao tác này sẽ <strong>dừng bot ngay lập tức</strong>, giải phóng ghế Proxy và xóa dữ liệu RMS của slot này. Lý do: <em>{reason}</em>
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="admin-subdetail-box">
                <div className="admin-subdetail-head">
                  <strong>Bảng Tính Hoàn Tiền (Theo cơ chế hủy của User)</strong>
                </div>
                {previewLoading ? (
                  <span className="admin-cell-sub">Đang tính toán...</span>
                ) : (
                  <div className="admin-detail-grid">
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Thời Gian Còn Lại</span>
                      <span className="admin-detail-stat-val">{cancelPreview?.remainingDurationStr || '0 giờ'}</span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">
                        Đơn Giá / Tháng{' '}
                        {window.InfoTooltip && <window.InfoTooltip title="Cách tính Đơn Giá / Tháng" text={effectiveUnitTooltip} />}
                      </span>
                      <span className="admin-detail-stat-val">{formatMoney(estEffectiveMonth, true)}</span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Phí Hủy ({feePctLabel})</span>
                      <span className="admin-detail-stat-val">
                        {refundMode === 'PRO_RATA'
                          ? formatMoney(cancelPreview?.cancelFee || 0, true)
                          : '0đ (Miễn phí)'}
                      </span>
                    </div>
                    <div className="admin-detail-stat">
                      <span className="admin-detail-stat-lbl">Hoàn Dự Kiến</span>
                      <span className="admin-detail-stat-val is-credit-amt">{formatMoney(previewRefundDisplay, true)}</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Chế Độ Hoàn Tiền:</label>
                <window.CustomSelect
                  value={refundMode}
                  onChange={(val) => setRefundMode(val)}
                  options={[
                    { value: 'PRO_RATA', label: `Hoàn theo thời gian còn lại (Trừ phí hủy ${feePctLabel} — Giống User hủy)` },
                    { value: 'FULL_REFUND', label: `Hoàn 100% giá trị còn lại (Miễn phí hủy 0% — ${formatMoney(cancelPreview?.grossRefund ?? 0, true)})` },
                    { value: 'NO_REFUND', label: 'Không hoàn tiền (0đ)' },
                    { value: 'CUSTOM', label: 'Nhập số tiền tùy chỉnh' }
                  ]}
                />
              </div>

              {refundMode === 'CUSTOM' && (
                <div className="form-group">
                  <label>Số Tiền Hoàn Tùy Chỉnh (VNĐ):</label>
                  <input
                    type="number"
                    className="form-control"
                    min="0"
                    step="1000"
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                  />
                </div>
              )}

              <div className="form-group">
                <label>Lý Do Thực Hiện (Bắt Buộc):</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="VD: Hủy slot theo yêu cầu / vi phạm..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            </>
          )}
        </form>
      </window.ModalBase>
    );
  }

  window.AdminRentalActionModal = AdminRentalActionModal;
})();
