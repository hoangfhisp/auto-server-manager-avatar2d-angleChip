const Voucher = require('../../../domain/entities/Voucher');
const { BadRequestException, NotFoundException } = require('../../../domain/errors');
const config = require('../../../../config');
const AsyncMutex = require('../../../shared/utils/AsyncMutex');
const {
  buildMergedRules,
  validateAndMergeAllocationRules
} = require('../../services/RentalAllocationConfigValidator');

/**
 * ManageRentalAllocationsUseCase (Application Layer)
 * Allows Admin to configure bot rental plans, resource allocation policies, and vouchers.
 */
class ManageRentalAllocationsUseCase {
  constructor(settingRepo, voucherRepo, fileRepo, proxyRepo, mutex = null, auditLogService = null) {
    this.settingRepo = settingRepo;
    this.voucherRepo = voucherRepo;
    this.fileRepo = fileRepo;
    this.proxyRepo = proxyRepo;
    this.mutex = mutex || AsyncMutex.globalAllocationMutex || new AsyncMutex('manage-rental-allocations');
    this.auditLogService = auditLogService;
  }

  async getAllocationConfig(options = {}) {
    const scope = String(options.scope || 'all').toLowerCase();
    let rules = null;
    let topupDb = null;
    try { rules = await this.settingRepo.get('rental_allocation_rules'); } catch (e) { }
    try { topupDb = await this.settingRepo.get('topup_settings'); } catch (e) { }

    const mergedRules = buildMergedRules(rules || {}, topupDb);
    const envMeta = {
      payosEnv: {
        configuredInEnv: Boolean(config.payos?.clientId && config.payos?.apiKey && config.payos?.checksumKey),
        enabled: Boolean(config.payos?.enabled),
        clientIdMasked: config.payos?.clientId ? `${config.payos.clientId.substring(0, 6)}******` : '',
        bankName: config.payos?.bankName || config.payment?.bankName || 'MBBank',
        bankAccount: config.payos?.bankAccount || config.payment?.bankAccount || '',
        accountName: config.payos?.accountName || config.payment?.accountName || '',
        webhookUrl: `${config.payment?.publicAppUrl || 'http://localhost:3001'}/api/billing/payos-webhook`
      },
      proxyVnEnv: {
        configuredInEnv: Boolean(config.proxyVn?.apiKey),
        enabled: Boolean(config.proxyVn?.enabled),
        baseUrl: config.proxyVn?.baseUrl || 'https://proxy.vn/apiv2',
        defaultCategory: config.proxyVn?.defaultCategory || 'DatacenterA',
        defaultType: config.proxyVn?.defaultType || 'SOCKS5'
      }
    };
    if (scope === 'config') {
      const files = await this.fileRepo.findAll();
      return { rules: mergedRules, ...envMeta, availableFiles: files.map(f => ({ id: f.id, name: f.name, modType: f.modType })) };
    }
    const [files, proxies, vouchers] = await Promise.all([this.fileRepo.findAll(), this.proxyRepo.findAll(), this.voucherRepo.findAll()]);
    const activeVouchers = (vouchers || []).filter(v => !v.deletedAt);
    return {
      rules: mergedRules, ...envMeta,
      availableFiles: files.map(f => ({ id: f.id, name: f.name, modType: f.modType })),
      availableProxies: proxies.map(p => ({ id: p.id, name: p.name, host: p.host })),
      vouchers: activeVouchers.map(v => v.toPublicJson())
    };
  }

  async listVouchers() {
    const activeVouchers = ((await this.voucherRepo.findAll()) || []).filter(v => !v.deletedAt);
    return { vouchers: activeVouchers.map(v => v.toPublicJson()), total: activeVouchers.length };
  }

  async getVoucherCount() {
    if (typeof this.voucherRepo.countActive === 'function') {
      return { count: Number((await this.voucherRepo.countActive()) || 0) };
    }
    const activeVouchers = ((await this.voucherRepo.findAll()) || []).filter(v => !v.deletedAt);
    return { count: activeVouchers.length };
  }

  async updateAllocationRules(newRules, actor = null) {
    if (this.mutex) {
      return this.mutex.runExclusive(async () => this._updateAllocationRulesInternal(newRules, actor));
    }
    return this._updateAllocationRulesInternal(newRules, actor);
  }

  async _updateAllocationRulesInternal(newRules, actor = null) {
    let beforeState = null;
    try { beforeState = await this.settingRepo.get('rental_allocation_rules'); } catch (e) { }

    const sanitizedMerged = await validateAndMergeAllocationRules(newRules, beforeState || {}, this.fileRepo);
    await this.settingRepo.set('rental_allocation_rules', sanitizedMerged, 'Cấu hình bảng giá và quy tắc phân bổ bot tự động');

    if (newRules.cancellationFeePercent !== undefined || sanitizedMerged.cancellationFeePercent !== undefined) {
      await this.settingRepo.set('rental_cancel_fee_percent', sanitizedMerged.cancellationFeePercent, 'Phí hủy slot hoàn tiền (%)');
    }
    if (newRules.minHoldHours !== undefined || sanitizedMerged.minHoldHours !== undefined) {
      await this.settingRepo.set('rental_min_hold_hours', sanitizedMerged.minHoldHours, 'Số giờ giữ slot tối thiểu trước khi hủy');
    }

    const hasTopupChange =
      newRules.topupPresets !== undefined ||
      newRules.topupBonusTiers !== undefined ||
      newRules.minTopupAmount !== undefined;

    if (hasTopupChange) {
      let currentTopup = {};
      try { currentTopup = (await this.settingRepo.get('topup_settings')) || {}; } catch (e) { }
      const topupSettings = {
        ...currentTopup,
        presets: newRules.topupPresets !== undefined ? sanitizedMerged.topupPresets : (currentTopup.presets ?? sanitizedMerged.topupPresets),
        bonusTiers: newRules.topupBonusTiers !== undefined ? sanitizedMerged.topupBonusTiers : (currentTopup.bonusTiers ?? sanitizedMerged.topupBonusTiers),
        minAmount: newRules.minTopupAmount !== undefined ? sanitizedMerged.minTopupAmount : (currentTopup.minAmount ?? sanitizedMerged.minTopupAmount)
      };
      await this.settingRepo.set('topup_settings', topupSettings, 'Cấu hình mệnh giá nạp tiền và tỷ lệ thưởng nạp');
    }

    await this._writeAudit(actor, 'RENTAL_ALLOCATIONS_UPDATED', 'SYSTEM_SETTING', 'rental_allocation_rules', beforeState, sanitizedMerged, {
      updatedKeys: Object.keys(newRules),
      payload: sanitizedMerged
    });

    return sanitizedMerged;
  }

  async createVoucher(voucherData, actor = null) {
    if (!voucherData || typeof voucherData !== 'object' || Array.isArray(voucherData)) {
      throw new BadRequestException('Dữ liệu voucher không hợp lệ!');
    }
    const v = new Voucher(voucherData);
    v.validate();
    const existing = await this.voucherRepo.findByCode(v.code, true);
    if (existing) {
      throw new BadRequestException(existing.deletedAt
        ? `Mã voucher [${v.code}] đã từng tồn tại và đang được lưu trữ!`
        : `Mã voucher [${v.code}] đã tồn tại!`);
    }
    const saved = await this.voucherRepo.save(v);
    await this._writeAudit(actor, 'VOUCHER_CREATED', 'VOUCHER', v.code, null, typeof saved?.toPublicJson === 'function' ? saved.toPublicJson() : saved);
    return saved;
  }

  async updateVoucher(code, voucherData, actor = null) {
    if (!code) throw new BadRequestException('Mã voucher không hợp lệ!');
    if (!voucherData || typeof voucherData !== 'object' || Array.isArray(voucherData)) {
      throw new BadRequestException('Dữ liệu cập nhật voucher không hợp lệ!');
    }
    const existing = await this.voucherRepo.findByCode(code);
    if (!existing || existing.deletedAt) {
      throw new BadRequestException(`Mã voucher [${code}] không tồn tại!`);
    }
    const beforeState = typeof existing.toPublicJson === 'function' ? existing.toPublicJson() : { ...existing };

    const rawMaxDisc = voucherData.maxDiscountAmount !== undefined ? voucherData.maxDiscountAmount : voucherData.maxDiscount;
    const rawMinOrder = voucherData.minOrder !== undefined ? voucherData.minOrder : voucherData.minOrderAmount;
    const candidate = new Voucher({
      id: existing.id,
      code: existing.code,
      description: voucherData.description !== undefined ? voucherData.description : existing.description,
      discountPercent: voucherData.discountPercent !== undefined ? voucherData.discountPercent : existing.discountPercent,
      discountAmount: voucherData.discountAmount !== undefined ? voucherData.discountAmount : existing.discountAmount,
      maxDiscountAmount: rawMaxDisc !== undefined ? rawMaxDisc : existing.maxDiscountAmount,
      minOrder: rawMinOrder !== undefined ? rawMinOrder : existing.minOrder,
      applicablePlans: voucherData.applicablePlans !== undefined ? voucherData.applicablePlans : existing.applicablePlans,
      applicableActions: voucherData.applicableActions !== undefined ? voucherData.applicableActions : existing.applicableActions,
      minDurationMonths: voucherData.minDurationMonths !== undefined ? voucherData.minDurationMonths : existing.minDurationMonths,
      maxUses: voucherData.maxUses !== undefined ? voucherData.maxUses : existing.maxUses,
      maxUsesPerUser: voucherData.maxUsesPerUser !== undefined ? voucherData.maxUsesPerUser : existing.maxUsesPerUser,
      usedCount: existing.usedCount,
      isActive: voucherData.isActive !== undefined ? Boolean(voucherData.isActive) : existing.isActive,
      startsAt: voucherData.startsAt !== undefined ? (voucherData.startsAt ? new Date(voucherData.startsAt) : null) : existing.startsAt,
      expiresAt: voucherData.expiresAt !== undefined ? (voucherData.expiresAt ? new Date(voucherData.expiresAt) : null) : existing.expiresAt,
      createdAt: existing.createdAt,
      updatedAt: new Date(),
      deletedAt: existing.deletedAt
    });
    candidate.validate();

    const saved = await this.voucherRepo.save(candidate);
    await this._writeAudit(actor, 'VOUCHER_UPDATED', 'VOUCHER', candidate.code, beforeState, typeof saved?.toPublicJson === 'function' ? saved.toPublicJson() : saved);
    return saved;
  }

  async deleteVoucher(code, actor = null) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) throw new BadRequestException('Mã voucher không hợp lệ!');
    const existing = await this.voucherRepo.findByCode(cleanCode, true);
    if (!existing || existing.deletedAt) throw new NotFoundException(`Mã voucher [${cleanCode}] không tồn tại!`);

    const beforeState = typeof existing.toPublicJson === 'function' ? existing.toPublicJson() : { ...existing };
    const usedCount = Number(existing.usedCount ?? 0);

    if (usedCount > 0) {
      if (typeof this.voucherRepo.softArchive === 'function') {
        await this.voucherRepo.softArchive(cleanCode);
      } else {
        existing.isActive = false;
        existing.deletedAt = new Date();
        await this.voucherRepo.save(existing);
      }
      await this._writeAudit(actor, 'VOUCHER_ARCHIVED', 'VOUCHER', cleanCode, beforeState, { ...beforeState, isActive: false, deletedAt: new Date().toISOString() }, { usedCount });
      return { archived: true, deleted: false, code: cleanCode };
    }

    await this.voucherRepo.delete(cleanCode);
    await this._writeAudit(actor, 'VOUCHER_DELETED', 'VOUCHER', cleanCode, beforeState, null, { usedCount: 0 });
    return { archived: false, deleted: true, code: cleanCode };
  }

  async _writeAudit(actor, action, targetType, targetId, beforeState, afterState, metadata = null) {
    if (!this.auditLogService || typeof this.auditLogService.log !== 'function') return;
    try {
      await this.auditLogService.log({
        actorId: actor?.actorId || null, actorEmail: actor?.actorEmail || null, actorRole: actor?.actorRole || null,
        action, targetType, targetId, beforeState, afterState, metadata, ipAddress: actor?.ipAddress || null
      });
    } catch (e) { }
  }
}

module.exports = ManageRentalAllocationsUseCase;
