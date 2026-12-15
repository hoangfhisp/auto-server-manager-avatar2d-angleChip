const { BadRequestException } = require('../errors');
const { uuidv7 } = require('../../shared/utils/uuid');

function parseStrictVoucherInt(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null || typeof value === 'boolean' || typeof value === 'object') return NaN;
  if (typeof value === 'string' && value.trim() === '') return NaN;
  const num = Number(value);
  if (!Number.isFinite(num)) return NaN;
  return Math.trunc(num);
}

/**
 * Voucher Entity (Domain Layer)
 * Validates discount codes and computes promotional discount amounts.
 */
class Voucher {
  constructor({
    id,
    code,
    description = null,
    discountPercent = 0,
    discountAmount = 0,
    maxDiscountAmount,
    maxDiscount,
    minOrder,
    minOrderAmount,
    applicablePlans = null,
    applicableActions = 'ALL',
    minDurationMonths = 1,
    maxUses = 100,
    maxUsesPerUser = 1,
    usedCount = 0,
    startsAt = null,
    expiresAt = null,
    isActive = true,
    createdAt = null,
    updatedAt = null,
    deletedAt = null
  } = {}) {
    this.id = id || uuidv7();
    this.code = String(code || '').trim().toUpperCase();
    this.description = description !== undefined && description !== null && String(description).trim()
      ? String(description).trim().slice(0, 255)
      : null;
    const resolvedMaxDiscount = maxDiscountAmount !== undefined ? maxDiscountAmount : maxDiscount;
    const resolvedMinOrder = minOrder !== undefined ? minOrder : minOrderAmount;
    this.discountPercent = parseStrictVoucherInt(discountPercent, 0);
    this.discountAmount = parseStrictVoucherInt(discountAmount, 0);
    this.maxDiscountAmount = parseStrictVoucherInt(resolvedMaxDiscount, 0);
    this.minOrder = parseStrictVoucherInt(resolvedMinOrder, 0);
    this.applicablePlans = Voucher.normalizeApplicablePlans(applicablePlans);
    this.applicableActions = String(applicableActions || 'ALL').trim().toUpperCase() || 'ALL';
    this.minDurationMonths = parseStrictVoucherInt(minDurationMonths, 1);
    this.maxUses = parseStrictVoucherInt(maxUses, 100);
    this.maxUsesPerUser = parseStrictVoucherInt(maxUsesPerUser, 1);
    this.usedCount = parseStrictVoucherInt(usedCount, 0);
    this.startsAt = startsAt ? new Date(startsAt) : null;
    this.expiresAt = expiresAt ? new Date(expiresAt) : null;
    this.isActive = Boolean(isActive);
    this.createdAt = createdAt ? new Date(createdAt) : new Date();
    this.updatedAt = updatedAt ? new Date(updatedAt) : null;
    this.deletedAt = deletedAt ? new Date(deletedAt) : null;
  }

  validate() {
    if (!this.code) throw new BadRequestException('Mã voucher không được để trống!');
    if (!Number.isFinite(this.discountPercent) || this.discountPercent < 0 || this.discountPercent > 100) throw new BadRequestException('Phần trăm giảm giá phải là số hợp lệ trong khoảng 0..100!');
    if (!Number.isFinite(this.discountAmount) || this.discountAmount < 0) throw new BadRequestException('Số tiền giảm phải là số hợp lệ >= 0!');
    if (!Number.isFinite(this.maxDiscountAmount) || this.maxDiscountAmount < 0) throw new BadRequestException('Giảm tối đa phải là số hợp lệ >= 0!');
    if (!Number.isFinite(this.minOrder) || this.minOrder < 0) throw new BadRequestException('Đơn hàng tối thiểu phải là số hợp lệ >= 0!');
    if (!Number.isFinite(this.maxUses) || this.maxUses < 1) throw new BadRequestException('Tổng lượt dùng tối đa phải là số nguyên >= 1!');
    if (!Number.isFinite(this.maxUsesPerUser) || this.maxUsesPerUser < 1) throw new BadRequestException('Số lượt dùng mỗi tài khoản phải từ 1 trở lên!');
    if (!Number.isFinite(this.usedCount) || this.usedCount < 0) throw new BadRequestException('Số lượt đã dùng không hợp lệ!');
    if (!Number.isFinite(this.minDurationMonths) || this.minDurationMonths < 1) throw new BadRequestException('Số tháng thuê tối thiểu phải là số nguyên >= 1!');
    if (!['ALL', 'RENTAL', 'RENEWAL'].includes(this.applicableActions)) throw new BadRequestException('Loại áp dụng voucher phải là ALL, RENTAL hoặc RENEWAL!');
    if (this.startsAt && Number.isNaN(this.startsAt.getTime())) throw new BadRequestException('Ngày bắt đầu voucher không hợp lệ!');
    if (this.expiresAt && Number.isNaN(this.expiresAt.getTime())) throw new BadRequestException('Ngày hết hạn voucher không hợp lệ!');
    if (this.startsAt && this.expiresAt && this.startsAt.getTime() >= this.expiresAt.getTime()) throw new BadRequestException('Ngày bắt đầu phải nhỏ hơn ngày hết hạn!');
    if (this.discountPercent <= 0 && this.discountAmount <= 0) throw new BadRequestException('Voucher phải có mức giảm giá theo % (> 0%) hoặc số tiền thực tế (> 0đ)!');
  }

  static normalizeApplicablePlans(rawPlans) {
    if (!rawPlans) return null;
    const list = Array.isArray(rawPlans)
      ? rawPlans
      : String(rawPlans).split(',');
    const cleaned = Array.from(new Set(
      list.map((p) => String(p || '').trim().toUpperCase()).filter((p) => p && p !== 'ALL')
    ));
    return cleaned.length > 0 ? cleaned.join(',') : null;
  }

  getApplicablePlansList() {
    if (!this.applicablePlans) return [];
    return this.applicablePlans.split(',').map((p) => p.trim().toUpperCase()).filter(Boolean);
  }

  isDeleted() {
    return Boolean(this.deletedAt);
  }

  isValid() {
    if (this.isDeleted()) return false;
    if (!this.isActive) return false;
    if (this.usedCount >= this.maxUses) return false;
    if (this.startsAt && this.startsAt.getTime() > Date.now()) return false;
    if (this.expiresAt && this.expiresAt.getTime() < Date.now()) return false;
    return true;
  }

  assertApplicable({ plan = null, action = null, durationMonths = null, orderAmount = null } = {}) {
    if (this.isDeleted() || !this.isActive) throw new BadRequestException(`Mã voucher [${this.code}] hiện không hoạt động!`);
    const now = Date.now();
    if (this.startsAt && this.startsAt.getTime() > now) throw new BadRequestException(`Mã voucher [${this.code}] chưa đến thời gian áp dụng!`);
    if (this.expiresAt && this.expiresAt.getTime() < now) throw new BadRequestException(`Mã voucher [${this.code}] đã hết hạn!`);
    if (this.usedCount >= this.maxUses) throw new BadRequestException(`Mã voucher [${this.code}] đã hết lượt sử dụng!`);
    if (this.applicableActions && this.applicableActions !== 'ALL') {
      const normAction = action ? String(action).trim().toUpperCase() : '';
      if (normAction !== this.applicableActions) {
        throw new BadRequestException(this.applicableActions === 'RENTAL'
          ? `Mã voucher [${this.code}] chỉ áp dụng cho thuê slot mới!`
          : `Mã voucher [${this.code}] chỉ áp dụng cho gia hạn / đổi gói!`);
      }
    }
    const allowedPlans = this.getApplicablePlansList();
    if (allowedPlans.length > 0) {
      const normPlan = plan ? String(plan).trim().toUpperCase() : '';
      if (!normPlan || !allowedPlans.includes(normPlan)) {
        throw new BadRequestException(`Mã voucher [${this.code}] chỉ áp dụng cho gói: ${allowedPlans.join(', ')}!`);
      }
    }
    if (this.minDurationMonths > 1) {
      const months = (durationMonths !== null && durationMonths !== undefined && durationMonths !== '') ? Number(durationMonths) : NaN;
      if (!Number.isFinite(months) || months < this.minDurationMonths) {
        throw new BadRequestException(`Mã voucher [${this.code}] chỉ áp dụng khi thuê/gia hạn từ ${this.minDurationMonths} tháng trở lên!`);
      }
    }
    if (this.minOrder > 0) {
      const amt = Math.max(0, parseInt(orderAmount || 0, 10));
      if (amt < this.minOrder) {
        throw new BadRequestException(`Đơn hàng tối thiểu để áp dụng mã này là ${this.minOrder.toLocaleString('vi-VN')}đ!`);
      }
    }
  }

  calculateDiscount(orderAmount) {
    if (!this.isValid()) return 0;
    const amount = Math.max(0, parseInt(orderAmount || 0, 10));
    if (amount < this.minOrder) return 0;

    let discount = 0;
    if (this.discountPercent > 0) {
      discount = Math.floor((amount * this.discountPercent) / 100);
      if (this.maxDiscountAmount > 0) {
        discount = Math.min(discount, this.maxDiscountAmount);
      }
    } else if (this.discountAmount > 0) {
      discount = Math.min(amount, this.discountAmount);
    }
    return discount;
  }

  toPersistenceJson() {
    return {
      id: this.id,
      code: this.code,
      description: this.description,
      discount_percent: this.discountPercent,
      discount_amount: this.discountAmount,
      max_discount_amount: this.maxDiscountAmount,
      min_order: this.minOrder,
      applicable_plans: this.applicablePlans,
      applicable_actions: this.applicableActions,
      min_duration_months: this.minDurationMonths,
      max_uses: this.maxUses,
      max_uses_per_user: this.maxUsesPerUser,
      used_count: this.usedCount,
      starts_at: this.startsAt,
      expires_at: this.expiresAt,
      is_active: this.isActive ? 1 : 0,
      deleted_at: this.deletedAt
    };
  }

  toPublicJson() {
    return {
      id: this.id,
      code: this.code,
      description: this.description,
      discountPercent: this.discountPercent,
      discountAmount: this.discountAmount,
      maxDiscountAmount: this.maxDiscountAmount,
      minOrder: this.minOrder,
      applicablePlans: this.applicablePlans,
      applicableActions: this.applicableActions,
      minDurationMonths: this.minDurationMonths,
      maxUses: this.maxUses,
      maxUsesPerUser: this.maxUsesPerUser,
      usedCount: this.usedCount,
      startsAt: this.startsAt ? this.startsAt.toISOString() : null,
      expiresAt: this.expiresAt ? this.expiresAt.toISOString() : null,
      isActive: this.isActive,
      createdAt: this.createdAt ? this.createdAt.toISOString() : null,
      updatedAt: this.updatedAt ? this.updatedAt.toISOString() : null,
      deletedAt: this.deletedAt ? this.deletedAt.toISOString() : null
    };
  }
}

module.exports = Voucher;
