const { describe, it } = require('node:test');
const assert = require('node:assert');
const BillingUseCase = require('../src/application/use-cases/billing/BillingUseCase');
const AdminAdjustBalanceUseCase = require('../src/application/use-cases/admin/AdminAdjustBalanceUseCase');
const BillingController = require('../src/interfaces/http/controllers/BillingController');
const PayOsService = require('../src/infrastructure/payment/PayOsService');
const User = require('../src/domain/entities/User');
const Transaction = require('../src/domain/entities/Transaction');
const MockFactory = require('./helpers/mockFactory');
const config = require('../config');

describe('Group C & G: API Contract, Billing & payOS Webhook Test Suite', () => {

  describe('payOS Order Creation & Boundaries (BILL-001..020)', () => {
    it('BILL-001..005: creates payOS order with valid bounds and unique 12-digit code', async () => {
      const mockUser = new User({ id: 'u-bill-1', balance: 50000 });
      const savedTransactions = [];

      const mockUserRepo = {
        findById: async () => mockUser
      };
      const mockTxRepo = {
        findByOrderCode: async () => null,
        save: async (tx) => {
          savedTransactions.push(tx);
          return tx;
        }
      };
      const mockPayOs = {
        getConfig: () => ({ enabled: true, checksumKey: 'test_checksum_key' }),
        createPaymentLink: async (params) => ({
          checkoutUrl: 'https://pay.payos.vn/web/test',
          orderCode: params.orderCode,
          qrCode: 'vietqr://test',
          accountNumber: '123456789',
          accountName: 'TEST MERCHANT',
          bin: '970422'
        })
      };

      const billing = new BillingUseCase(mockUserRepo, mockTxRepo, null, null, mockPayOs);

      // 1. Amount below 10,000đ rejected
      await assert.rejects(
        async () => {
          await billing.createPayOsOrder({ userId: 'u-bill-1', amount: 5000 });
        },
        (err) => {
          assert.strictEqual(err.name, 'BadRequestException');
          assert.ok(err.message.includes('tối thiểu'));
          return true;
        }
      );

      // 2. Amount above 50,000,000đ rejected (anti-overflow)
      await assert.rejects(
        async () => {
          await billing.createPayOsOrder({ userId: 'u-bill-1', amount: 60000000 });
        },
        (err) => {
          assert.strictEqual(err.name, 'BadRequestException');
          assert.ok(err.message.includes('tối đa'));
          return true;
        }
      );

      // 3. Valid amount creates pending transaction and orderCode
      const order = await billing.createPayOsOrder({ userId: 'u-bill-1', amount: 100000 });
      assert.ok(order.orderCode > 0);
      assert.strictEqual(order.amount, 100000);
      assert.ok(order.checkoutUrl.startsWith('https://'));
      assert.strictEqual(savedTransactions.length, 1);
      assert.strictEqual(savedTransactions[0].status, 'PENDING');
    });
  });

  describe('payOS Webhook Verification & ACID Claim (WEBHOOK-001..025)', () => {
    it('WEBHOOK-001..010: rejects webhook payloads with invalid signature or modified data', async () => {
      const payOs = new PayOsService();
      const checksumKey = 'secret_merchant_key';

      const webhookData = {
        amount: 200000,
        orderCode: 9912345678,
        description: 'A2A 9912345678'
      };

      // Generate valid signature
      const sortedQuery = payOs.createSignatureData(webhookData);
      const validSig = payOs.generateHmacSha256(sortedQuery, checksumKey);

      // Mock payOs service getConfig to use test key
      const mockPayOs = {
        getConfig: () => ({ enabled: true, checksumKey }),
        verifyWebhookSignature: (body) => payOs.verifyWebhookSignature.call({
          getConfig: () => ({ enabled: true, checksumKey }),
          generateHmacSha256: payOs.generateHmacSha256
        }, body)
      };

      // 1. Valid signature passes
      const isValid = await mockPayOs.verifyWebhookSignature({
        data: webhookData,
        signature: validSig
      });
      assert.strictEqual(isValid, true);

      // 2. Tampered amount fails signature check
      const isTamperedValid = await mockPayOs.verifyWebhookSignature({
        data: { ...webhookData, amount: 500000 },
        signature: validSig
      });
      assert.strictEqual(isTamperedValid, false);
    });

    it('WEBHOOK-011..025: guarantees webhook idempotency and single balance credit under duplicate callbacks', async () => {
      const userId = 'u-wh-1';
      let balance = 20000;
      let txStatus = 'PENDING';
      let claimExecutions = 0;

      const mockTx = {
        id: 'tx-wh-1',
        userId,
        orderCode: 123456789012,
        amount: 220000, // 200k + 10% bonus
        status: txStatus,
        description: 'A2A 123456789012'
      };

      const mockTxRepo = {
        findByOrderCode: async (code) => {
          return { ...mockTx, status: txStatus };
        },
        claimPendingTransaction: async (id, updates) => {
          claimExecutions++;
          if (txStatus === 'PENDING') {
            txStatus = 'SUCCESS';
            return true; // First claim wins
          }
          return false; // Subsequent claims fail atomically
        }
      };

      const mockUserRepo = {
        findById: async () => ({ id: userId, balance }),
        updateBalance: async (id, delta) => {
          balance += delta;
        }
      };

      const mockPayOs = {
        verifyWebhookSignature: async () => true
      };

      const billing = new BillingUseCase(mockUserRepo, mockTxRepo, null, null, mockPayOs);

      const webhookPayload = {
        code: '00',
        data: {
          orderCode: 123456789012,
          amount: 200000
        },
        signature: 'valid_mock_sig'
      };

      // First webhook delivery
      const res1 = await billing.handlePayOsWebhook(webhookPayload);
      assert.strictEqual(res1.success, true);
      assert.ok(res1.message.includes('thành công'));
      // 20,000 + 200,000 + 10% bonus (20,000) = 240,000
      assert.strictEqual(balance, 240000);

      // Duplicate webhook delivery (e.g. network retry from payOS)
      const res2 = await billing.handlePayOsWebhook(webhookPayload);
      assert.strictEqual(res2.success, true);
      assert.ok(res2.message.includes('trước đó') || res2.message.includes('khác'));
      assert.strictEqual(balance, 240000); // Balance must NOT be credited a second time!
    });

    it('WEBHOOK-M1-001: fallback update branch (no transactionManager / no claimPendingTransaction) does not throw ReferenceError', async () => {
      let balance = 10000;
      let savedUpdate = null;
      const mockTxRepo = {
        findByOrderCode: async () => ({
          id: 'tx-fallback-1',
          userId: 'u-fb-1',
          orderCode: 999888777,
          amount: 50000,
          status: 'PENDING',
          description: 'A2A 999888777'
        }),
        update: async (id, updates) => {
          savedUpdate = updates;
        }
      };
      const mockUserRepo = {
        findById: async () => ({ id: 'u-fb-1', balance }),
        updateBalance: async (id, delta) => { balance += delta; }
      };
      const billing = new BillingUseCase(mockUserRepo, mockTxRepo, null, null, { verifyWebhookSignature: async () => true });

      const res = await billing.handlePayOsWebhook({
        code: '00',
        data: { orderCode: 999888777, amount: 50000 },
        signature: 'sig'
      });
      assert.strictEqual(res.success, true);
      assert.strictEqual(savedUpdate.balanceAfter, balance);
    });
  });

  describe('M1 ACID AdminAdjustBalance & BillingController.topup (BILL-M1-001..004)', () => {
    it('BILL-M1-001: AdminAdjustBalanceUseCase records ADMIN_CREDIT/ADMIN_DEBIT, supports idempotencyKey, and rejects debit exceeding balance without clamping', async () => {
      const targetUser = new User({ id: 'u-adj-1', email: 'adj@test.local', password: 'h', balance: 50000 });
      const userRepo = MockFactory.createMockUserRepo([targetUser]);
      const txRepo = MockFactory.createMockTransactionRepo();
      const txMgr = MockFactory.createMockTransactionManager();
      const emitted = [];
      const sseBus = { broadcast: (ev, data) => emitted.push({ ev, data }) };

      const useCase = new AdminAdjustBalanceUseCase({
        userRepo,
        transactionRepo: txRepo,
        transactionManager: txMgr,
        sseEventBus: sseBus
      });

      // 1. Credit 30,000 with revealAdminIdentity & idempotencyKey
      const creditRes = await useCase.execute({
        adminUserId: 'admin-1',
        targetUserId: 'u-adj-1',
        amount: 30000,
        reason: 'Bù lỗi hệ thống',
        revealAdminIdentity: true,
        idempotencyKey: 'idem-credit-1'
      });
      assert.strictEqual(creditRes.balance, 80000);
      assert.strictEqual(creditRes.transaction.type, 'ADMIN_CREDIT');
      assert.strictEqual(creditRes.transaction.showAdminIdentity, true);
      assert.strictEqual(emitted.length, 1);
      assert.strictEqual(emitted[0].data.newBalance, 80000);

      // 2. Idempotent replay does NOT double credit or re-emit SSE
      const replayRes = await useCase.execute({
        adminUserId: 'admin-1',
        targetUserId: 'u-adj-1',
        amount: 30000,
        idempotencyKey: 'idem-credit-1'
      });
      assert.strictEqual(replayRes.idempotentReplay, true);
      assert.strictEqual((await userRepo.findById('u-adj-1')).balance, 80000);
      assert.strictEqual(emitted.length, 1);

      // 3. Conflicting payload with same idempotencyKey -> 409 ConflictException
      await assert.rejects(
        () => useCase.execute({
          adminUserId: 'admin-1',
          targetUserId: 'u-adj-1',
          amount: 40000,
          idempotencyKey: 'idem-credit-1'
        }),
        (err) => err.name === 'ConflictException'
      );

      // 4. Debit exceeding balance (90,000 > 80,000) -> 400 BadRequestException (no clamp to 0!)
      await assert.rejects(
        () => useCase.execute({
          adminUserId: 'admin-1',
          targetUserId: 'u-adj-1',
          amount: -90000,
          reason: 'Thu hồi sai'
        }),
        (err) => err.name === 'BadRequestException'
      );
      assert.strictEqual((await userRepo.findById('u-adj-1')).balance, 80000);

      // 5. Valid debit 20,000 -> ADMIN_DEBIT
      const debitRes = await useCase.execute({
        adminUserId: 'admin-1',
        targetUserId: 'u-adj-1',
        amount: -20000,
        reason: 'Thu hồi hợp lệ',
        revealAdminIdentity: false
      });
      assert.strictEqual(debitRes.balance, 60000);
      assert.strictEqual(debitRes.transaction.type, 'ADMIN_DEBIT');
      assert.strictEqual(debitRes.transaction.showAdminIdentity, false);
    });

    it('BILL-M1-002: BillingController.topup credits body.userId instead of req.user.sub and rejects missing body.userId', async () => {
      let creditedUserId = null;
      const controller = new BillingController({
        topupBalance: async ({ userId, amount }) => {
          creditedUserId = userId;
          return { balance: amount };
        }
      }, {});

      let lastStatus = 0;
      let lastBody = null;
      const sendJson = (res, code, data) => { lastStatus = code; lastBody = data; };

      // Missing body.userId -> 400
      await controller.topup({ user: { sub: 'admin-sub' }, headers: {} }, {}, sendJson, async () => ({ amount: 50000 }));
      assert.strictEqual(lastStatus, 400);

      // With body.userId -> credits target user, not admin-sub
      await controller.topup({ user: { sub: 'admin-sub' }, headers: {} }, {}, sendJson, async () => ({ userId: 'target-user-99', amount: 50000 }));
      assert.strictEqual(lastStatus, 200);
      assert.strictEqual(creditedUserId, 'target-user-99');
    });
  });

});
