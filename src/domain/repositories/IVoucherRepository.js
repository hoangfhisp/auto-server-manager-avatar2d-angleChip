/**
 * IVoucherRepository (Domain Layer - Port)
 * Contract for promotional voucher persistence and atomic usage tracking.
 */
class IVoucherRepository {
  async findByCode(code, includeDeleted = false, connection = null) { throw new Error('Not implemented'); }
  async findAll(includeDeleted = false) { throw new Error('Not implemented'); }
  async countActive() { throw new Error('Not implemented'); }
  async save(voucher, connection = null) { throw new Error('Not implemented'); }
  async incrementUsedCount(code, connection = null) { throw new Error('Not implemented'); }
  async incrementUsedCountAtomic(code, connection = null) { throw new Error('Not implemented'); }
  async softArchive(code, connection = null) { throw new Error('Not implemented'); }
  async delete(code, connection = null) { throw new Error('Not implemented'); }
}

module.exports = IVoucherRepository;
