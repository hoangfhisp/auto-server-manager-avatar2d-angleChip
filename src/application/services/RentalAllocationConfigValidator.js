const { BadRequestException } = require('../../domain/errors');
const config = require('../../../config');

const DEFAULT_ALLOCATION_RULES = Object.freeze({
  plans: {
    UPXU: { name: 'Auto Up Kim Cương', priceMonth: 50000, modType: 'UPXU', defaultFileId: 'file_1', desc: 'Gói tự động cày cuốc, đào khoáng sản và bán kim cương', features: ['farm', 'upThue'] },
    FULL: { name: 'Full Auto', priceMonth: 90000, modType: 'CHIPMIX', defaultFileId: 'file_1', desc: 'Gói toàn năng hỗ trợ đầy đủ mọi hoạt động Auto Câu Cá, Đào KC & Farm', features: ['farm', 'fish', 'diamond', 'sellOre', 'upThue'] },
    FISH: { name: 'Auto Câu Cá', priceMonth: 60000, modType: 'FISH', defaultFileId: 'file_1', desc: 'Gói chuyên biệt cho cần thủ, tối ưu hoá thời gian và lợi nhuận câu cá', features: ['fish', 'upThue'] }
  },
  durationDiscounts: { 1: 0, 3: 10, 6: 20, 12: 30 },
  topupBonusTiers: [
    { minAmount: 50000, bonusPercent: 5, desc: 'Nạp từ 50.000đ tặng 5%' },
    { minAmount: 200000, bonusPercent: 10, desc: 'Nạp từ 200.000đ tặng 10%' },
    { minAmount: 500000, bonusPercent: 15, desc: 'Nạp từ 500.000đ tặng 15%' },
    { minAmount: 1000000, bonusPercent: 20, desc: 'Nạp từ 1.000.000đ tặng 20%' }
  ],
  topupPresets: [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000],
  minTopupAmount: 10000,
  cancellationFeePercent: 10,
  minHoldHours: 1,
  proxyStrategy: 'dynamic_best_fit',
  serverBalanceStrategy: 'auto_balance'
});

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function parseFiniteNumber(val, label) {
  if (typeof val === 'boolean' || val === null || val === undefined || val === '' || typeof val === 'object') {
    throw new BadRequestException(`${label} phải là một số hợp lệ!`);
  }
  const num = Number(val);
  if (!Number.isFinite(num)) throw new BadRequestException(`${label} phải là một số hợp lệ!`);
  return num;
}

function sanitizePayosConfig(rawPayos = {}) {
  const env = config.payos || {};
  const hasClientId = Boolean(env.clientId);
  const hasApiKey = Boolean(env.apiKey);
  const hasChecksumKey = Boolean(env.checksumKey);
  return {
    enabled: Boolean(rawPayos?.enabled),
    isConfigured: Boolean(hasClientId && hasApiKey && hasChecksumKey),
    hasClientId,
    hasApiKey,
    hasChecksumKey,
    bankAccount: String(rawPayos?.bankAccount || env.bankAccount || ''),
    bankName: String(rawPayos?.bankName || env.bankName || ''),
    accountName: String(rawPayos?.accountName || env.accountName || '')
  };
}

function buildMergedRules(rules = {}, topupDb = null) {
  const basePlans = {};
  for (const [k, p] of Object.entries(DEFAULT_ALLOCATION_RULES.plans)) {
    basePlans[k] = { ...p, features: [...p.features] };
  }
  if (isPlainObject(rules?.plans)) {
    for (const [k, p] of Object.entries(rules.plans)) {
      if (isPlainObject(p)) basePlans[k] = { ...(basePlans[k] || {}), ...p };
    }
  }
  for (const [key, plan] of Object.entries(basePlans)) {
    if (!Array.isArray(plan.features)) {
      plan.features = key === 'FULL' ? ['farm', 'fish', 'diamond', 'sellOre', 'upThue'] : (key === 'FISH' ? ['fish', 'upThue'] : ['farm', 'upThue']);
    }
  }
  return {
    plans: basePlans,
    durationDiscounts: isPlainObject(rules?.durationDiscounts)
      ? { ...DEFAULT_ALLOCATION_RULES.durationDiscounts, ...rules.durationDiscounts }
      : { ...DEFAULT_ALLOCATION_RULES.durationDiscounts },
    topupBonusTiers: topupDb?.bonusTiers ?? rules?.topupBonusTiers ?? [...DEFAULT_ALLOCATION_RULES.topupBonusTiers],
    topupPresets: topupDb?.presets ?? rules?.topupPresets ?? [...DEFAULT_ALLOCATION_RULES.topupPresets],
    minTopupAmount: topupDb?.minAmount ?? rules?.minTopupAmount ?? DEFAULT_ALLOCATION_RULES.minTopupAmount,
    cancellationFeePercent: rules?.cancellationFeePercent ?? DEFAULT_ALLOCATION_RULES.cancellationFeePercent,
    minHoldHours: rules?.minHoldHours ?? DEFAULT_ALLOCATION_RULES.minHoldHours,
    payosConfig: sanitizePayosConfig(rules?.payosConfig),
    proxyStrategy: 'dynamic_best_fit',
    serverBalanceStrategy: 'auto_balance'
  };
}

function validatePresets(presets) {
  if (!Array.isArray(presets)) throw new BadRequestException('topupPresets phải là mảng các mệnh giá!');
  return presets.map((item, idx) => {
    const n = parseFiniteNumber(item, `Mệnh giá nạp #${idx + 1}`);
    if (n <= 0) throw new BadRequestException(`Mệnh giá nạp #${idx + 1} phải lớn hơn 0!`);
    return Math.round(n);
  });
}

function validateBonusTiers(tiers) {
  if (!Array.isArray(tiers)) throw new BadRequestException('topupBonusTiers phải là mảng các mốc thưởng!');
  return tiers.map((tier, idx) => {
    if (!isPlainObject(tier)) throw new BadRequestException(`Mốc thưởng #${idx + 1} không hợp lệ!`);
    const minAmount = parseFiniteNumber(tier.minAmount, `minAmount mốc thưởng #${idx + 1}`);
    if (minAmount <= 0) throw new BadRequestException(`minAmount mốc thưởng #${idx + 1} phải lớn hơn 0!`);
    const bonusPercent = parseFiniteNumber(tier.bonusPercent, `bonusPercent mốc thưởng #${idx + 1}`);
    if (bonusPercent < 0 || bonusPercent > 100) throw new BadRequestException(`bonusPercent mốc thưởng #${idx + 1} phải nằm trong khoảng 0..100!`);
    return { ...tier, minAmount: Math.round(minAmount), bonusPercent };
  });
}

async function validateAndMergeAllocationRules(newRules, existingRules = {}, fileRepo = null) {
  if (!isPlainObject(newRules)) throw new BadRequestException('Dữ liệu cấu hình không hợp lệ!');
  const merged = buildMergedRules(existingRules, null);

  if (newRules.plans !== undefined) {
    if (!isPlainObject(newRules.plans)) throw new BadRequestException('Cấu hình plans không hợp lệ!');
    for (const [planKey, incoming] of Object.entries(newRules.plans)) {
      if (!isPlainObject(incoming)) throw new BadRequestException(`Gói [${planKey}] không hợp lệ!`);
      const nextPlan = { ...(merged.plans[planKey] || {}), ...incoming };
      if (incoming.priceMonth !== undefined) {
        const price = parseFiniteNumber(incoming.priceMonth, `Giá tháng gói [${planKey}]`);
        if (price < 0) throw new BadRequestException(`Giá tháng gói [${planKey}] phải >= 0!`);
        nextPlan.priceMonth = Math.round(price);
      }
      if (incoming.defaultFileId !== undefined) {
        if (typeof incoming.defaultFileId !== 'string' || incoming.defaultFileId.trim() === '') {
          throw new BadRequestException(`File mặc định của gói [${planKey}] không hợp lệ hoặc bị trống!`);
        }
        const cleanFileId = incoming.defaultFileId.trim();
        if (fileRepo && !(await fileRepo.findById(cleanFileId))) {
          throw new BadRequestException(`File mặc định [${cleanFileId}] của gói [${planKey}] không tồn tại!`);
        }
        nextPlan.defaultFileId = cleanFileId;
      }
      merged.plans[planKey] = nextPlan;
    }
  }

  if (newRules.durationDiscounts !== undefined) {
    if (!isPlainObject(newRules.durationDiscounts)) throw new BadRequestException('durationDiscounts phải là object!');
    const nextDiscounts = { ...merged.durationDiscounts };
    for (const [k, rawPct] of Object.entries(newRules.durationDiscounts)) {
      const cleanKey = String(k).trim();
      if (!/^\d+$/.test(cleanKey)) throw new BadRequestException(`Kỳ hạn chiết khấu [${k}] không hợp lệ!`);
      const m = Number(cleanKey);
      if (!Number.isInteger(m) || m <= 0) throw new BadRequestException(`Kỳ hạn chiết khấu [${k}] không hợp lệ!`);
      const pct = parseFiniteNumber(rawPct, `Chiết khấu ${m} tháng`);
      if (pct < 0 || pct > 100) throw new BadRequestException(`Chiết khấu ${m} tháng phải nằm trong khoảng 0..100!`);
      nextDiscounts[cleanKey] = pct;
    }
    merged.durationDiscounts = nextDiscounts;
  }

  if (newRules.cancellationFeePercent !== undefined) {
    const fee = parseFiniteNumber(newRules.cancellationFeePercent, 'Phí hủy slot');
    if (fee < 0 || fee > 100) throw new BadRequestException('Phí hủy slot phải nằm trong khoảng 0..100%!');
    merged.cancellationFeePercent = fee;
  }
  if (newRules.minHoldHours !== undefined) {
    const hours = parseFiniteNumber(newRules.minHoldHours, 'Số giờ giữ tối thiểu');
    if (hours < 0) throw new BadRequestException('Số giờ giữ tối thiểu phải >= 0!');
    merged.minHoldHours = hours;
  }
  if (newRules.minTopupAmount !== undefined) {
    const minAmt = parseFiniteNumber(newRules.minTopupAmount, 'Số tiền nạp tối thiểu');
    if (minAmt <= 0) throw new BadRequestException('Số tiền nạp tối thiểu phải lớn hơn 0!');
    merged.minTopupAmount = Math.round(minAmt);
  }
  if (newRules.topupPresets !== undefined) merged.topupPresets = validatePresets(newRules.topupPresets);
  if (newRules.topupBonusTiers !== undefined) merged.topupBonusTiers = validateBonusTiers(newRules.topupBonusTiers);

  merged.payosConfig = sanitizePayosConfig({ ...merged.payosConfig, ...(isPlainObject(newRules.payosConfig) ? newRules.payosConfig : {}) });
  return merged;
}

function validateAndNormalizeTopupSettings(settings, currentTopup = {}, currentRules = {}) {
  if (!isPlainObject(settings)) throw new BadRequestException('Dữ liệu cấu hình nạp tiền không hợp lệ!');
  let minAmount = currentTopup?.minAmount ?? currentRules?.minTopupAmount ?? DEFAULT_ALLOCATION_RULES.minTopupAmount;
  if (settings.minAmount !== undefined) {
    const n = parseFiniteNumber(settings.minAmount, 'Số tiền nạp tối thiểu');
    if (n <= 0) throw new BadRequestException('Số tiền nạp tối thiểu phải lớn hơn 0!');
    minAmount = Math.round(n);
  }
  const presets = settings.presets !== undefined
    ? validatePresets(settings.presets)
    : (currentTopup?.presets ?? currentRules?.topupPresets ?? [...DEFAULT_ALLOCATION_RULES.topupPresets]);
  const bonusTiers = settings.bonusTiers !== undefined
    ? validateBonusTiers(settings.bonusTiers)
    : (currentTopup?.bonusTiers ?? currentRules?.topupBonusTiers ?? [...DEFAULT_ALLOCATION_RULES.topupBonusTiers]);

  const topupSettings = { ...currentTopup, presets, bonusTiers, minAmount };
  const syncedRules = buildMergedRules({
    ...(isPlainObject(currentRules) ? currentRules : {}),
    minTopupAmount: minAmount,
    topupPresets: presets,
    topupBonusTiers: bonusTiers
  }, null);
  return { topupSettings, syncedRules };
}

module.exports = { DEFAULT_ALLOCATION_RULES, sanitizePayosConfig, buildMergedRules, validateAndMergeAllocationRules, validateAndNormalizeTopupSettings };
