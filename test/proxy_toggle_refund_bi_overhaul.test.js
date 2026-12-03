const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ProxyVnApiClient = require('../src/infrastructure/network/ProxyVnApiClient');
const ProxyLifecycleCron = require('../src/application/services/ProxyLifecycleCron');
const ResourceAllocationEngine = require('../src/application/services/ResourceAllocationEngine');
const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');
const AdminRentalManagementUseCase = require('../src/application/use-cases/admin/AdminRentalManagementUseCase');
const ManageRentalAllocationsUseCase = require('../src/application/use-cases/admin/ManageRentalAllocationsUseCase');
const AdminTransactionUseCase = require('../src/application/use-cases/admin/AdminTransactionUseCase');
const CancelSlotUseCase = require('../src/application/use-cases/rental/CancelSlotUseCase');
const RentalRefundCalculator = require('../src/domain/services/RentalRefundCalculator');
const BiAnalyticsService = require('../src/application/services/BiAnalyticsService');
const MySqlAnalyticsRepository = require('../src/infrastructure/persistence/mysql/MySqlAnalyticsRepository');
const ExportReportUseCase = require('../src/application/use-cases/admin/ExportReportUseCase');
const CsvFormatter = require('../src/infrastructure/export/CsvFormatter');
const RmsWriter = require('../src/infrastructure/storage/RmsWriter');
const RmsAuditService = require('../src/application/services/RmsAuditService');
const Account = require('../src/domain/entities/Account');
const Proxy = require('../src/domain/entities/Proxy');
const User = require('../src/domain/entities/User');
const Transaction = require('../src/domain/entities/Transaction');
const MockFactory = require('./helpers/mockFactory');

describe('Overhaul Regression & Bugfix Suite', () => {
  it('ProxyVnApiClient defaults to disabled (opt-in only) when env is unset', () => {
    const prev = process.env.PROXY_VN_ENABLED;
    delete process.env.PROXY_VN_ENABLED;
    try {
      const client = new ProxyVnApiClient({ apiKey: 'test-key' });
      assert.equal(client.enabled, false);
    } finally {
      if (prev !== undefined) process.env.PROXY_VN_ENABLED = prev;
    }
  });

  it('ProxyLifecycleCron does NOT call renewProxy or buyProxy when proxy_vn_enabled=false', async () => {
    const proxyRepo = MockFactory.createMockProxyRepo();
    proxyRepo.updateLifecycle = async () => {};
    const accountRepo = MockFactory.createMockAccountRepo();
    const settingRepo = MockFactory.createMockSettingRepo();
    await settingRepo.set('proxy_vn_enabled', 'false');

    const dyingProxy = new Proxy({
      id: 'px-dying',
      externalId: 'ext-1',
      name: 'DyingProxy',
      host: '1.2.3.4',
      port: 1080,
      status: 'ACTIVE',
      isExpired: false,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000) // <= 2h
    });
    await proxyRepo.save(dyingProxy);
    await accountRepo.save(new Account({
      id: 'acc-stuck',
      userId: 'u-1',
      username: 'stuck_bot',
      proxyId: 'px-dying',
      serverId: 0,
      rentalExpiresAt: new Date(Date.now() + 20 * 86400 * 1000)
    }));

    let renewCalls = 0;
    let buyCalls = 0;
    const proxyVnApiClient = {
      enabled: true, // even if stale true in memory, DB 'false' must block it!
      async renewProxy() { renewCalls += 1; throw new Error('Should not renew'); },
      async buyProxy() { buyCalls += 1; throw new Error('Should not buy'); }
    };

    const cron = new ProxyLifecycleCron({
      proxyRepo,
      accountRepo,
      multiBotManager: { isAccountRunning: () => false },
      proxyVnApiClient,
      settingRepo
    });

    await cron._phase3WaterfallMigrationAndRenewal();
    assert.equal(renewCalls, 0);
    assert.equal(buyCalls, 0);
  });

  it('ResourceAllocationEngine skips buyProxy when proxy_vn_enabled=false and skips inactive proxies', async () => {
    const proxyRepo = MockFactory.createMockProxyRepo();
    proxyRepo.proxies.clear();
    const accountRepo = MockFactory.createMockAccountRepo();
    const fileRepo = MockFactory.createMockFileRepo();
    const settingRepo = MockFactory.createMockSettingRepo();
    await settingRepo.set('proxy_vn_enabled', 'false');

    await proxyRepo.save(new Proxy({
      id: 'px-inactive',
      name: 'InactiveProxy',
      host: '1.2.3.5',
      port: 1080,
      status: 'ACTIVE',
      isActive: false,
      isExpired: false,
      expiresAt: new Date(Date.now() + 20 * 86400 * 1000)
    }));

    let buyCalls = 0;
    const proxyVnApiClient = {
      enabled: true,
      async buyProxy() { buyCalls += 1; return {}; }
    };

    const engine = new ResourceAllocationEngine(fileRepo, proxyRepo, accountRepo, settingRepo, proxyVnApiClient);
    await assert.rejects(
      () => engine.allocateResources('UPXU', 1),
      /hết Proxy khả dụng/i
    );
    assert.equal(buyCalls, 0);
  });

  it('BillingUseCase.cleanupStalePendingPayOsOrders settles PAID and cancels EXPIRED orders', async () => {
    const userRepo = MockFactory.createMockUserRepo();
    const txRepo = MockFactory.createMockTransactionRepo();
    const voucherRepo = MockFactory.createMockVoucherRepo();
    const settingRepo = MockFactory.createMockSettingRepo();
    await settingRepo.set('topup_settings', { presets: [50000], bonusTiers: [] });

    const user = new User({ id: 'u-payos', email: 'u@test.local', balance: 0, status: 'ACTIVE', role: 'USER' });
    await userRepo.save(user);

    const oldDate = new Date(Date.now() - 120 * 60 * 1000);
    await txRepo.save(new Transaction({ id: 'tx-paid', userId: user.id, orderCode: 1001, type: 'TOPUP', amount: 50000, cashAmount: 50000, status: 'PENDING', createdAt: oldDate }));
    await txRepo.save(new Transaction({ id: 'tx-exp', userId: user.id, orderCode: 1002, type: 'TOPUP', amount: 20000, cashAmount: 20000, status: 'PENDING', createdAt: oldDate }));

    const payOsService = {
      isEnabled: () => true,
      async getPaymentLinkInformation(code) {
        return Number(code) === 1001 ? { status: 'PAID', amount: 50000 } : { status: 'EXPIRED', amount: 20000 };
      }
    };

    const billing = new BillingUseCase(userRepo, txRepo, voucherRepo, settingRepo, payOsService, null);
    const res = await billing.cleanupStalePendingPayOsOrders({ maxAgeMinutes: 30 });

    assert.equal(res.checked, 2);
    assert.equal(res.settled, 1);
    assert.equal(res.cancelled, 1);
    assert.ok((await userRepo.findById(user.id)).balance >= 50000);
    assert.equal((await txRepo.findById('tx-exp')).status, 'CANCELLED');
  });

  it('AdminRentalManagementUseCase extendRental FREE dilutes effectivePriceMonth and cancel-preview matches CancelSlotUseCase', async () => {
    const userRepo = MockFactory.createMockUserRepo();
    const accountRepo = MockFactory.createMockAccountRepo();
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo();
    await settingRepo.set('rental_allocation_rules', { cancellationFeePercent: 10, minHoldHours: 0, plans: { UPXU: { priceMonth: 60000 } } });

    const user = new User({ id: 'u-ext', email: 'ext@test.local', balance: 100000, status: 'ACTIVE', role: 'USER' });
    await userRepo.save(user);

    const acc = new Account({
      id: 'acc-ext',
      userId: user.id,
      username: 'ext_bot',
      rentalPlan: 'UPXU',
      effectivePriceMonth: 60000,
      createdAt: new Date(Date.now() - 2 * 3600 * 1000),
      rentalExpiresAt: new Date(Date.now() + 15 * 86400 * 1000)
    });
    await accountRepo.save(acc);

    const adminRental = new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });

    // 1. Admin grants 15 FREE days -> effectivePriceMonth halves (~30000), preventing free-day refund exploit
    const extRes = await adminRental.extendRental({ accountId: acc.id, days: 15, billingMode: 'FREE', reason: 'Compensation' });
    assert.equal(extRes.chargedAmount, 0);
    assert.ok(extRes.effectivePriceMonth <= 30500 && extRes.effectivePriceMonth >= 29500);

    // 2. Preview refund matches CancelSlotUseCase
    const preview = await adminRental.getCancelPreview({ accountId: acc.id });
    const cancelUc = new CancelSlotUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    const cancelRes = await cancelUc.execute(acc.id, user.id, 'USER');
    assert.ok(Math.abs(preview.refundAmount - cancelRes.refundAmount) <= 50);
  });

  it('AdminRentalManagementUseCase extendRental DISCOUNT_PERCENT with deductUserWallet debits wallet and logs RENEWAL', async () => {
    const userRepo = MockFactory.createMockUserRepo();
    const accountRepo = MockFactory.createMockAccountRepo();
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo();
    await settingRepo.set('rental_allocation_rules', { plans: { UPXU: { priceMonth: 60000 } } });

    const user = new User({ id: 'u-disc', email: 'disc@test.local', balance: 100000, status: 'ACTIVE', role: 'USER' });
    await userRepo.save(user);
    const acc = new Account({ id: 'acc-disc', userId: user.id, username: 'disc_bot', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(Date.now() + 10 * 86400 * 1000) });
    await accountRepo.save(acc);

    const adminRental = new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    const res = await adminRental.extendRental({
      accountId: acc.id,
      days: 30,
      billingMode: 'DISCOUNT_PERCENT',
      discountPercent: 50,
      deductUserWallet: true,
      reason: 'VIP discount'
    });

    assert.equal(res.chargedAmount, 30000);
    assert.equal((await userRepo.findById(user.id)).balance, 70000);
    assert.equal(res.transaction.type, 'RENEWAL');
  });

  it('BiAnalyticsService supports granularity=year and overview breakdown fields', async () => {
    const txRepo = MockFactory.createMockTransactionRepo();
    const userRepo = MockFactory.createMockUserRepo();
    const accountRepo = MockFactory.createMockAccountRepo();
    const proxyRepo = MockFactory.createMockProxyRepo();

    await txRepo.save(new Transaction({ id: 'tx-yr', userId: 'u1', type: 'RENTAL', amount: -50000, status: 'SUCCESS', createdAt: new Date('2026-06-15T00:00:00.000Z') }));
    const stubPool = { getPool() { return this; }, queryCount: 0, async query() { return [[]]; } };
    const analyticsRepo = new MySqlAnalyticsRepository(stubPool, null, { transactionRepo: txRepo, userRepo, accountRepo, proxyRepo });
    const bi = new BiAnalyticsService({ analyticsRepo });

    const ov = await bi.getOverview({});
    assert.equal(ov.rentalRevenue, 50000);
    assert.notEqual(ov.expiredRentals, undefined);
    assert.notEqual(ov.bannedUsers, undefined);
    assert.notEqual(ov.drainingProxies, undefined);

    const revYear = await bi.getRevenue({ granularity: 'year' });
    assert.equal(revYear.series[0].bucket, '2026');
  });

  it('ExportReportUseCase includes human-readable columns alongside raw IDs', async () => {
    const userRepo = MockFactory.createMockUserRepo();
    const accountRepo = MockFactory.createMockAccountRepo();
    const txRepo = MockFactory.createMockTransactionRepo();
    await userRepo.save(new User({ id: 'u-exp', email: 'exp@test.local', balance: 0, status: 'ACTIVE', role: 'USER' }));
    await accountRepo.save(new Account({ id: 'a-exp', userId: 'u-exp', username: 'exp_bot' }));
    await txRepo.save(new Transaction({ id: 't-exp', userId: 'u-exp', accountId: 'a-exp', type: 'TOPUP', amount: 10000, status: 'SUCCESS' }));

    const uc = new ExportReportUseCase({ userRepo, accountRepo, transactionRepo: txRepo, csvFormatter: new CsvFormatter() });
    const out = await uc.prepareExport({ dataset: 'transactions', format: 'csv' });
    assert.ok(out.columns.includes('userEmail'));
    assert.ok(out.columns.includes('typeLabel'));
    assert.ok(out.columns.includes('statusLabel'));
  });

  it('AdminTransactionUseCase.listTransactions filters by user email in memory fallback', async () => {
    const userRepo = MockFactory.createMockUserRepo();
    const txRepo = MockFactory.createMockTransactionRepo();
    await userRepo.save(new User({ id: 'u-mail-1', email: 'alice_filter@test.local', balance: 0, status: 'ACTIVE', role: 'USER' }));
    await userRepo.save(new User({ id: 'u-mail-2', email: 'bob_other@test.local', balance: 0, status: 'ACTIVE', role: 'USER' }));
    await txRepo.save(new Transaction({ id: 'tx-m1', userId: 'u-mail-1', type: 'TOPUP', amount: 25000, status: 'SUCCESS', description: 'Nap tien' }));
    await txRepo.save(new Transaction({ id: 'tx-m2', userId: 'u-mail-2', type: 'TOPUP', amount: 50000, status: 'SUCCESS', description: 'Nap tien' }));

    const adminTx = new AdminTransactionUseCase({ transactionRepo: txRepo, userRepo });
    const res = await adminTx.listTransactions({ search: 'alice_filter@test.local' });
    assert.equal(res.total, 1);
    assert.equal(res.items[0].id, 'tx-m1');
    assert.equal(res.items[0].userEmail, 'alice_filter@test.local');
  });

  it('12-day x 45,000d UPXU scenario preserves value on FREE, adds 50k on PLAN_PRICE, 40k on 20% discount, and exposes planBasePrice', async () => {
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_allocation_rules: {
        cancellationFeePercent: 0,
        minHoldHours: 0,
        plans: { UPXU: { priceMonth: 50000 } }
      }
    });

    const makeScenario = async (idSuffix) => {
      const userRepo = MockFactory.createMockUserRepo();
      const accountRepo = MockFactory.createMockAccountRepo();
      const txRepo = MockFactory.createMockTransactionRepo();
      const user = new User({ id: `u-12d-${idSuffix}`, email: `u12d_${idSuffix}@test.local`, balance: 200000, status: 'ACTIVE', role: 'USER' });
      await userRepo.save(user);
      const acc = new Account({
        id: `acc-12d-${idSuffix}`,
        userId: user.id,
        username: `bot12d_${idSuffix}`,
        rentalPlan: 'UPXU',
        effectivePriceMonth: 45000,
        createdAt: new Date(Date.now() - 18 * 86400 * 1000),
        rentalExpiresAt: new Date(Date.now() + 12 * 86400 * 1000)
      });
      await accountRepo.save(acc);
      return {
        user,
        acc,
        adminRental: new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo })
      };
    };

    // 0. Baseline preview exposes planBasePrice = 50000 and ~18,000d gross remaining value
    const base = await makeScenario('base');
    const basePreview = await base.adminRental.getCancelPreview({ accountId: base.acc.id });
    assert.equal(basePreview.planBasePrice, 50000);
    assert.ok(Math.abs(basePreview.refundAmount - 18000) <= 100);

    // 1. FREE +30d -> charged 0, effectivePriceMonth diluted to ~12,857d/mo, refund stays ~18,000d
    const sFree = await makeScenario('free');
    const freeRes = await sFree.adminRental.extendRental({ accountId: sFree.acc.id, days: 30, billingMode: 'FREE', reason: 'Test FREE' });
    assert.equal(freeRes.chargedAmount, 0);
    assert.ok(Math.abs(freeRes.effectivePriceMonth - 12857) <= 150);
    const freePrev = await sFree.adminRental.getCancelPreview({ accountId: sFree.acc.id });
    assert.ok(Math.abs(freePrev.refundAmount - 18000) <= 200);

    // 2. PLAN_PRICE +30d -> charged 50,000d (full plan price), refund becomes ~68,000d
    const sPlan = await makeScenario('plan');
    const planRes = await sPlan.adminRental.extendRental({ accountId: sPlan.acc.id, days: 30, billingMode: 'PLAN_PRICE', deductUserWallet: true, reason: 'Test PLAN_PRICE' });
    assert.equal(planRes.chargedAmount, 50000);
    const planPrev = await sPlan.adminRental.getCancelPreview({ accountId: sPlan.acc.id });
    assert.ok(Math.abs(planPrev.refundAmount - 68000) <= 200);

    // 3. DISCOUNT_PERCENT 20% +30d -> charged 40,000d, refund becomes ~58,000d
    const sDisc = await makeScenario('disc');
    const discRes = await sDisc.adminRental.extendRental({ accountId: sDisc.acc.id, days: 30, billingMode: 'DISCOUNT_PERCENT', discountPercent: 20, deductUserWallet: true, reason: 'Test DISCOUNT' });
    assert.equal(discRes.chargedAmount, 40000);
    const discPrev = await sDisc.adminRental.getCancelPreview({ accountId: sDisc.acc.id });
    assert.ok(Math.abs(discPrev.refundAmount - 58000) <= 200);
  });

  it('RmsWriter & RmsAuditService respect botFile.modType=chipmix and randomTestAccount/restoreOriginalAccount sync 100%', () => {
    const fs = require('fs');
    const path = require('path');
    const testUser = `tmp_rms_chipmix_${Date.now()}`;
    const fileId = 'file_chipmix_test';
    const suiteDir = path.join(process.cwd(), '.microemulator', `suite-avatar_${testUser}_${fileId}`);
    const altDir = path.join(process.cwd(), '.microemulator', `suite-avatar_${testUser}`);
    const botFile = { id: fileId, modType: 'chipmix', gameJar: 'avatar_chipmix_v13.jar' };
    const acc = new Account({
      id: 'acc-rms-chipmix',
      username: testUser,
      fileId,
      farmSettings: { mode: 1, fish: 2, animal: 3, dailyAttendance: true, harvestHearts: true },
      diamondSettings: { sellOreOnFull: true, autoFarm: true, farmIntervalMinutes: 60 },
      sellOreSettings: { sellIntervalMinutes: 15, delayMs: 100, zoneFrom: 20, zoneTo: 79, resetTimeOnKcx: false, resetTimeOnNhb: true, dropKcxIfFailed: true, dropNhbIfFailed: false },
      fishSettings: { mapType: 0, sellFishType: 0, autoBuyTicket: true }
    });

    try {
      const auditor = new RmsAuditService();
      const randRes = auditor.randomTestAccount(acc, 2, botFile);
      assert.equal(randRes.success, true);
      assert.equal(randRes.isSynced, true);
      assert.equal(randRes.totalMismatches, 0);

      const restoreRes = auditor.restoreOriginalAccount(acc, botFile);
      assert.equal(restoreRes.success, true);
      assert.equal(restoreRes.isConsistent, true);
      assert.equal(restoreRes.totalMismatches, 0);

      const inspected = RmsWriter.inspectRms(acc, fileId, botFile);
      assert.equal(inspected.decoded.sellOre.resetTimeOnKcx, false);
      assert.equal(inspected.decoded.sellOre.dropKcxIfFailed, true);
    } finally {
      try { fs.rmSync(suiteDir, { recursive: true, force: true }); } catch (_) {}
      try { fs.rmSync(altDir, { recursive: true, force: true }); } catch (_) {}
    }
  });

  it('AdminRentalManagementUseCase FULL_REFUND refunds 100% remaining grossRefund (0% fee) while PRO_RATA applies BE cancel fee', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-fc', email: 'fc@test.local', balance: 0, status: 'ACTIVE', role: 'USER' })
    ]);
    const now = Date.now();
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'acc-fc-full', userId: 'u-fc', username: 'fc_full', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) }),
      new Account({ id: 'acc-fc-pro', userId: 'u-fc', username: 'fc_pro', rentalPlan: 'UPXU', effectivePriceMonth: 60000, rentalExpiresAt: new Date(now + 15 * 86400 * 1000) })
    ]);
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_allocation_rules: { cancellationFeePercent: 15 }
    });
    const uc = new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });

    const fullRes = await uc.forceCancelRental({ accountId: 'acc-fc-full', mode: 'FULL_REFUND', reason: 'Full unused refund' });
    assert.ok(fullRes.refundAmount >= 29500 && fullRes.refundAmount <= 30500);

    const proRes = await uc.forceCancelRental({ accountId: 'acc-fc-pro', mode: 'PRO_RATA', reason: 'Pro-rata with 15% fee' });
    // 30,000 * 0.85 = 25,500
    assert.ok(proRes.refundAmount >= 25000 && proRes.refundAmount <= 26000);
  });

  it('AdminRentalManagementUseCase applies Option A tiered durationDiscounts for 3d, 90d, 99d and respects applyDurationDiscount=false', async () => {
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_allocation_rules: {
        plans: { UPXU: { priceMonth: 50000 } },
        durationDiscounts: { 1: 0, 3: 20, 6: 25 }
      }
    });
    const makeCase = async (suffix) => {
      const userRepo = MockFactory.createMockUserRepo([new User({ id: `u-td-${suffix}`, email: `td_${suffix}@test.local`, balance: 500000 })]);
      const accountRepo = MockFactory.createMockAccountRepo([
        new Account({ id: `acc-td-${suffix}`, userId: `u-td-${suffix}`, username: `td_${suffix}`, rentalPlan: 'UPXU', effectivePriceMonth: 50000, rentalExpiresAt: new Date(Date.now() - 1000) })
      ]);
      const txRepo = MockFactory.createMockTransactionRepo();
      return new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    };

    // 3 days -> 0% tier discount -> 5,000d
    const r3 = await (await makeCase('3d')).extendRental({ accountId: 'acc-td-3d', days: 3, billingMode: 'PLAN_PRICE', reason: '3d' });
    assert.equal(r3.chargedAmount, 5000);
    assert.equal(r3.durationDiscountPercent, 0);

    // 90 days -> 20% tier discount -> 120,000d
    const r90 = await (await makeCase('90d')).extendRental({ accountId: 'acc-td-90d', days: 90, billingMode: 'PLAN_PRICE', reason: '90d' });
    assert.equal(r90.chargedAmount, 120000);
    assert.equal(r90.durationDiscountPercent, 20);

    // 99 days -> Option A: >= 90d -> 20% tier discount -> 132,000d
    const r99 = await (await makeCase('99d')).extendRental({ accountId: 'acc-td-99d', days: 99, billingMode: 'PLAN_PRICE', reason: '99d' });
    assert.equal(r99.chargedAmount, 132000);
    assert.equal(r99.durationDiscountPercent, 20);

    // 99 days + extra 10% admin discount -> 132,000 * 0.9 = 118,800d
    const r99d = await (await makeCase('99dd')).extendRental({ accountId: 'acc-td-99dd', days: 99, billingMode: 'DISCOUNT_PERCENT', discountPercent: 10, reason: '99d+10%' });
    assert.equal(r99d.chargedAmount, 118800);

    // 99 days with applyDurationDiscount=false -> 165,000d
    const r99off = await (await makeCase('99off')).extendRental({ accountId: 'acc-td-99off', days: 99, billingMode: 'PLAN_PRICE', applyDurationDiscount: false, reason: '99d no tier' });
    assert.equal(r99off.chargedAmount, 165000);
    assert.equal(r99off.durationDiscountPercent, 0);
  });

  it('External cash extend (deductUserWallet=false) records double-entry TOPUP+RENEWAL, passes ledger math, and keeps netRevenue positive after cancel', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-ext-cash', email: 'extcash@test.local', balance: 0, status: 'ACTIVE', role: 'USER' })
    ]);
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({ id: 'acc-ext-cash', userId: 'u-ext-cash', username: 'ext_cash_bot', rentalPlan: 'UPXU', effectivePriceMonth: 50000, rentalExpiresAt: new Date(Date.now() - 1000) })
    ]);
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_allocation_rules: { cancellationFeePercent: 10, minHoldHours: 0, plans: { UPXU: { priceMonth: 50000 } }, durationDiscounts: { 1: 0, 3: 20 } }
    });
    const uc = new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });

    const extRes = await uc.extendRental({ accountId: 'acc-ext-cash', days: 90, billingMode: 'PLAN_PRICE', deductUserWallet: false, reason: 'CK truc tiep' });
    assert.equal(extRes.chargedAmount, 120000);
    assert.ok(extRes.topupTransaction && extRes.topupTransaction.type === 'TOPUP' && extRes.topupTransaction.amount === 120000);
    assert.ok(extRes.transaction && extRes.transaction.type === 'RENEWAL' && extRes.transaction.amount === -120000);
    assert.equal((await userRepo.findById('u-ext-cash')).balance, 0);

    // User later cancels slot -> receives ~108,000d refund
    const cancelUc = new CancelSlotUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    const cancelRes = await cancelUc.execute('acc-ext-cash', 'u-ext-cash', 'USER');
    assert.ok(cancelRes.refundAmount >= 107500 && cancelRes.refundAmount <= 108500);

    // Check ledger integrity (SUM(amount) === user.balance) & BI netRevenue > 0
    const allTxs = Array.from(txRepo.txs.values());
    const ledgerSum = allTxs.reduce((s, t) => s + Number(t.amount || 0), 0);
    assert.equal(ledgerSum, (await userRepo.findById('u-ext-cash')).balance);

    const topupCash = allTxs.filter((t) => t.type === 'TOPUP').reduce((s, t) => s + Number(t.cashAmount || 0), 0);
    const refundTotal = allTxs.filter((t) => t.type === 'REFUND').reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    const netRevenue = topupCash - refundTotal;
    assert.ok(netRevenue >= 11500 && netRevenue <= 12500);
  });

  it('rental_allocation_rules.cancellationFeePercent=20 overrides stale rental_cancel_fee_percent=10 and ManageRentalAllocationsUseCase syncs both', async () => {
    const userRepo = MockFactory.createMockUserRepo([
      new User({ id: 'u-fee20', email: 'fee20@test.local', balance: 0, status: 'ACTIVE', role: 'USER' })
    ]);
    const accountRepo = MockFactory.createMockAccountRepo([
      new Account({
        id: 'acc-fee20',
        userId: 'u-fee20',
        username: 'fee20_bot',
        rentalPlan: 'UPXU',
        effectivePriceMonth: 50000,
        createdAt: new Date(Date.now() - 5 * 3600 * 1000),
        rentalExpiresAt: new Date(Date.now() + 30 * 86400 * 1000)
      })
    ]);
    const txRepo = MockFactory.createMockTransactionRepo();
    const settingRepo = MockFactory.createMockSettingRepo({
      rental_cancel_fee_percent: '10',
      rental_min_hold_hours: '1',
      rental_allocation_rules: { cancellationFeePercent: 20, minHoldHours: 2, plans: { UPXU: { priceMonth: 50000 } } }
    });

    const adminRental = new AdminRentalManagementUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    const preview = await adminRental.getCancelPreview({ accountId: 'acc-fee20' });
    assert.equal(preview.cancelFeePercent, 20);

    const cancelUc = new CancelSlotUseCase({ accountRepo, userRepo, transactionRepo: txRepo, settingRepo });
    const cancelRes = await cancelUc.execute('acc-fee20', 'u-fee20', 'USER');
    assert.equal(cancelRes.cancelFeePercent, 20);
    assert.ok(cancelRes.refundAmount >= 39500 && cancelRes.refundAmount <= 40500);

    const fileRepo = MockFactory.createMockFileRepo();
    const proxyRepo = MockFactory.createMockProxyRepo();
    const allocUc = new ManageRentalAllocationsUseCase(settingRepo, MockFactory.createMockVoucherRepo(), fileRepo, proxyRepo);
    await allocUc.updateAllocationRules({ cancellationFeePercent: 25, minHoldHours: 3 });
    assert.equal(await settingRepo.get('rental_cancel_fee_percent'), '25');
    assert.equal(await settingRepo.get('rental_min_hold_hours'), '3');
  });
});
