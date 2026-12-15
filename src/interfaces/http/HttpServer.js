const http = require('http');
const crypto = require('crypto');
const url = require('url');
const path = require('path');
const fs = require('fs');
const config = require('../../../config');

// Infrastructure & Persistence
const SseEventBus = require('../../infrastructure/logging/SseEventBus');
const WsUpgradeHelper = require('../../infrastructure/logging/WsUpgradeHelper');
const { defaultJwtService } = require('../../infrastructure/security/JwtService');
const ErrorResponse = require('../../application/dtos/common/ErrorResponse');
const { defaultPool } = require('../../infrastructure/database/MySqlConnectionPool');
const TransactionManager = require('../../infrastructure/database/TransactionManager');
const DatabaseMigrator = require('../../infrastructure/database/DatabaseMigrator');
const DrizzleDb = require('../../infrastructure/database/DrizzleDb');

const MySqlUserRepository = require('../../infrastructure/persistence/mysql/MySqlUserRepository');
const MySqlAccountRepository = require('../../infrastructure/persistence/mysql/MySqlAccountRepository');
const MySqlBotFileRepository = require('../../infrastructure/persistence/mysql/MySqlBotFileRepository');
const MySqlProxyRepository = require('../../infrastructure/persistence/mysql/MySqlProxyRepository');
const MySqlSystemSettingRepository = require('../../infrastructure/persistence/mysql/MySqlSystemSettingRepository');
const MySqlRefreshTokenRepository = require('../../infrastructure/persistence/mysql/MySqlRefreshTokenRepository');
const MySqlTransactionRepository = require('../../infrastructure/persistence/mysql/MySqlTransactionRepository');
const MySqlVoucherRepository = require('../../infrastructure/persistence/mysql/MySqlVoucherRepository');
const MySqlAuditLogRepository = require('../../infrastructure/persistence/mysql/MySqlAuditLogRepository');
const MySqlProxyMigrationLogRepository = require('../../infrastructure/persistence/mysql/MySqlProxyMigrationLogRepository');
const MySqlDataQualityRepository = require('../../infrastructure/persistence/mysql/MySqlDataQualityRepository');
const MySqlAnalyticsRepository = require('../../infrastructure/persistence/mysql/MySqlAnalyticsRepository');
const CsvFormatter = require('../../infrastructure/export/CsvFormatter');
const PayOsService = require('../../infrastructure/payment/PayOsService');
const { defaultEmailService } = require('../../infrastructure/email/EmailService');

// Application Services
const MultiBotManager = require('../../application/services/MultiBotManager');
const AuthService = require('../../application/services/AuthService');
const AccountService = require('../../application/services/AccountService');
const FileProfileService = require('../../application/services/FileProfileService');
const ProxyService = require('../../application/services/ProxyService');
const ResourceAllocationEngine = require('../../application/services/ResourceAllocationEngine');
const ProxyLifecycleCron = require('../../application/services/ProxyLifecycleCron');
const AuditLogService = require('../../application/services/AuditLogService');
const RmsAuditService = require('../../application/services/RmsAuditService');
const DataQualityService = require('../../application/services/DataQualityService');
const InMemoryAnalyticsCache = require('../../application/services/InMemoryAnalyticsCache');
const BiAnalyticsService = require('../../application/services/BiAnalyticsService');
const ProxyVnApiClient = require('../../infrastructure/network/ProxyVnApiClient');
const AsyncMutex = require('../../shared/utils/AsyncMutex');

// Use Cases
const RentSlotUseCase = require('../../application/use-cases/rental/RentSlotUseCase');
const CancelSlotUseCase = require('../../application/use-cases/rental/CancelSlotUseCase');
const BillingUseCase = require('../../application/use-cases/billing/BillingUseCase');
const ManageRentalAllocationsUseCase = require('../../application/use-cases/admin/ManageRentalAllocationsUseCase');
const AdminAdjustBalanceUseCase = require('../../application/use-cases/admin/AdminAdjustBalanceUseCase');
const GetBiOverviewUseCase = require('../../application/use-cases/admin/GetBiOverviewUseCase');
const GetBiAnalyticsUseCase = require('../../application/use-cases/admin/GetBiAnalyticsUseCase');
const ExportReportUseCase = require('../../application/use-cases/admin/ExportReportUseCase');
const AdminUserManagementUseCase = require('../../application/use-cases/admin/AdminUserManagementUseCase');
const AdminTransactionUseCase = require('../../application/use-cases/admin/AdminTransactionUseCase');
const AdminRentalManagementUseCase = require('../../application/use-cases/admin/AdminRentalManagementUseCase');

// Interface Controllers
const AuthController = require('./controllers/AuthController');
const AccountController = require('./controllers/AccountController');
const BotController = require('./controllers/BotController');
const FileController = require('./controllers/FileController');
const ProxyController = require('./controllers/ProxyController');
const SystemController = require('./controllers/SystemController');
const RentalController = require('./controllers/RentalController');
const BillingController = require('./controllers/BillingController');
const AdminAllocationController = require('./controllers/AdminAllocationController');
const AdminAuditController = require('./controllers/AdminAuditController');
const AdminDataQualityController = require('./controllers/AdminDataQualityController');
const AdminBiController = require('./controllers/AdminBiController');
const AdminUserController = require('./controllers/AdminUserController');
const AdminBillingController = require('./controllers/AdminBillingController');
const { createHttpAccessLogger } = require('./middlewares/HttpAccessLogger');
const { LoggerFactory } = require('../../infrastructure/logging/Logger');

const appLogger = LoggerFactory.getLogger('HttpServer');

// Routes & Middlewares
const Router = require('./Router');
const createAuthRoutes = require('./routes/authRoutes');
const createBotRoutes = require('./routes/botRoutes');
const createAccountRoutes = require('./routes/accountRoutes');
const createFileRoutes = require('./routes/fileRoutes');
const createProxyRoutes = require('./routes/proxyRoutes');
const createSystemRoutes = require('./routes/systemRoutes');
const createRentalRoutes = require('./routes/rentalRoutes');
const createBillingRoutes = require('./routes/billingRoutes');
const createAdminAllocationRoutes = require('./routes/adminAllocationRoutes');
const createAdminAuditRoutes = require('./routes/adminAuditRoutes');
const createAdminDataQualityRoutes = require('./routes/adminDataQualityRoutes');
const createAdminBiRoutes = require('./routes/adminBiRoutes');
const createAdminUserRoutes = require('./routes/adminUserRoutes');
const createAdminBillingRoutes = require('./routes/adminBillingRoutes');
const { corsMiddleware, createAuthMiddleware, parseJsonBody } = require('./middlewares');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.jsx': 'text/babel; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.jar': 'application/java-archive'
};

/**
 * HttpServer (Interface Adapters Layer)
 * Dependency Injection root, bootstraps Code-First MySQL engine, routing, and HTTP server.
 * Powered 100% by MySQL Repositories (Database-Driven, zero config.json dependency).
 */
class HttpServer {
  constructor(options = {}) {
    this.sseEventBus = options.sseEventBus || new SseEventBus();

    // MySQL Database & Transaction Infrastructure
    this.dbPool = options.dbPool || defaultPool;
    this.drizzleDb = options.drizzleDb || (options.dbPool ? new DrizzleDb(this.dbPool) : new DrizzleDb(defaultPool));
    this.transactionManager = options.transactionManager || new TransactionManager(this.dbPool);
    this.migrator = options.migrator || new DatabaseMigrator(this.dbPool);

    // Repositories (Data Access Layer - Powered by Drizzle ORM)
    this.userRepo = options.userRepo || new MySqlUserRepository(this.dbPool, this.drizzleDb);
    this.accountRepo = options.accountRepo || new MySqlAccountRepository(this.dbPool, this.drizzleDb);
    this.fileRepo = options.fileRepo || new MySqlBotFileRepository(this.dbPool, this.drizzleDb);
    this.proxyRepo = options.proxyRepo || new MySqlProxyRepository(this.dbPool, this.drizzleDb);
    this.settingRepo = options.settingRepo || new MySqlSystemSettingRepository(this.dbPool, this.drizzleDb);
    this.refreshTokenRepo = options.refreshTokenRepo || new MySqlRefreshTokenRepository(this.dbPool, this.drizzleDb);
    this.transactionRepo = options.transactionRepo || new MySqlTransactionRepository(this.dbPool, this.drizzleDb);
    this.voucherRepo = options.voucherRepo || new MySqlVoucherRepository(this.dbPool, this.drizzleDb);
    this.auditLogRepo = options.auditLogRepo || new MySqlAuditLogRepository(this.dbPool, this.drizzleDb);
    this.proxyMigrationLogRepo = options.proxyMigrationLogRepo || new MySqlProxyMigrationLogRepository(this.dbPool, this.drizzleDb);
    this.dataQualityRepo = options.dataQualityRepo || new MySqlDataQualityRepository(this.dbPool, this.drizzleDb, {
      accountRepo: this.accountRepo,
      proxyRepo: this.proxyRepo,
      userRepo: this.userRepo,
      transactionRepo: this.transactionRepo
    });
    this.analyticsRepo = options.analyticsRepo || new MySqlAnalyticsRepository(this.dbPool, this.drizzleDb, {
      accountRepo: this.accountRepo,
      proxyRepo: this.proxyRepo,
      userRepo: this.userRepo,
      transactionRepo: this.transactionRepo,
      voucherRepo: this.voucherRepo,
      proxyMigrationLogRepo: this.proxyMigrationLogRepo
    });
    this.csvFormatter = options.csvFormatter || new CsvFormatter();

    // Application Services (100% Database-Driven)
    this.emailService = options.emailService || defaultEmailService;
    this.auditLogService = options.auditLogService || new AuditLogService(this.auditLogRepo);
    this.multiBotManager = options.multiBotManager || new MultiBotManager(
      this.accountRepo,
      this.fileRepo,
      this.proxyRepo,
      this.settingRepo,
      this.sseEventBus
    );
    this.authService = options.authService || new AuthService(this.userRepo, undefined, undefined, this.emailService, this.refreshTokenRepo);
    this.accountService = options.accountService || new AccountService(
      this.accountRepo,
      this.fileRepo,
      this.proxyRepo,
      this.settingRepo,
      this.multiBotManager,
      this.userRepo,
      this.proxyMigrationLogRepo
    );
    this.fileProfileService = options.fileProfileService || new FileProfileService(
      this.fileRepo,
      this.accountRepo,
      this.settingRepo,
      this.multiBotManager,
      this.transactionManager
    );
    this.proxyService = options.proxyService || new ProxyService(
      this.proxyRepo,
      this.accountRepo,
      this.multiBotManager,
      this.sseEventBus,
      this.transactionManager,
      this.proxyMigrationLogRepo
    );
    this.allocationMutex = options.allocationMutex || AsyncMutex.globalAllocationMutex;
    this.proxyVnApiClient = options.proxyVnApiClient || new ProxyVnApiClient(config.proxyVn);
    if (this.multiBotManager && typeof this.multiBotManager.setProxyVnApiClient === 'function') {
      this.multiBotManager.setProxyVnApiClient(this.proxyVnApiClient);
    }
    this.allocationEngine = options.allocationEngine || new ResourceAllocationEngine(
      this.fileRepo,
      this.proxyRepo,
      this.accountRepo,
      this.settingRepo,
      this.proxyVnApiClient,
      this.allocationMutex
    );
    if (this.multiBotManager && typeof this.multiBotManager.setAllocationEngine === 'function') {
      this.multiBotManager.setAllocationEngine(this.allocationEngine);
    }
    this.proxyLifecycleCron = options.proxyLifecycleCron || new ProxyLifecycleCron({
      proxyRepo: this.proxyRepo,
      accountRepo: this.accountRepo,
      multiBotManager: this.multiBotManager,
      proxyVnApiClient: this.proxyVnApiClient,
      sseEventBus: this.sseEventBus,
      dbPool: this.dbPool,
      mutex: this.allocationMutex,
      settingRepo: this.settingRepo,
      proxyMigrationLogRepo: this.proxyMigrationLogRepo
    });
    this.rmsAuditService = options.rmsAuditService || new RmsAuditService(this.settingRepo, this.fileRepo, this.accountRepo);
    this.dataQualityService = options.dataQualityService || new DataQualityService({
      dataQualityRepo: this.dataQualityRepo,
      rmsAuditService: this.rmsAuditService,
      auditLogService: this.auditLogService,
      accountRepo: this.accountRepo
    });

    // Use Cases
    this.rentSlotUseCase = options.rentSlotUseCase || new RentSlotUseCase(
      this.userRepo,
      this.accountRepo,
      this.transactionRepo,
      this.voucherRepo,
      this.allocationEngine,
      this.settingRepo,
      this.allocationMutex,
      this.multiBotManager,
      this.proxyRepo,
      this.transactionManager,
      this.proxyMigrationLogRepo
    );
    this.payOsService = options.payOsService || new PayOsService(this.settingRepo);
    this.adminAdjustBalanceUseCase = options.adminAdjustBalanceUseCase || new AdminAdjustBalanceUseCase({
      userRepo: this.userRepo,
      transactionRepo: this.transactionRepo,
      transactionManager: this.transactionManager,
      sseEventBus: this.sseEventBus,
      auditLogService: this.auditLogService
    });
    this.billingUseCase = options.billingUseCase || new BillingUseCase(
      this.userRepo,
      this.transactionRepo,
      this.voucherRepo,
      this.settingRepo,
      this.payOsService,
      this.sseEventBus,
      this.transactionManager,
      this.adminAdjustBalanceUseCase,
      this.auditLogService,
      this.allocationMutex
    );
    this.adminDataQualityController = options.adminDataQualityController || new AdminDataQualityController(this.dataQualityService, this.billingUseCase);
    if (this.proxyLifecycleCron && typeof this.proxyLifecycleCron.setBillingUseCase === 'function') {
      this.proxyLifecycleCron.setBillingUseCase(this.billingUseCase);
    }
    this.manageAllocationUseCase = options.manageAllocationUseCase || new ManageRentalAllocationsUseCase(
      this.settingRepo,
      this.voucherRepo,
      this.fileRepo,
      this.proxyRepo,
      this.allocationMutex,
      this.auditLogService
    );
    this.cancelSlotUseCase = options.cancelSlotUseCase || new CancelSlotUseCase({
      accountRepo: this.accountRepo,
      userRepo: this.userRepo,
      transactionRepo: this.transactionRepo,
      settingRepo: this.settingRepo,
      multiBotManager: this.multiBotManager,
      sseEventBus: this.sseEventBus,
      mutex: this.allocationMutex,
      transactionManager: this.transactionManager
    });

    // Interface Controllers
    this.authController = options.authController || new AuthController(this.authService);
    this.accountController = options.accountController || new AccountController(this.accountService, this.settingRepo, this.fileRepo, this.sseEventBus);
    this.botController = options.botController || new BotController(this.multiBotManager, this.sseEventBus, this.accountRepo, this.fileRepo, this.settingRepo);
    this.fileController = options.fileController || new FileController(this.fileProfileService, this.fileRepo, this.sseEventBus, this.settingRepo);
    this.proxyController = options.proxyController || new ProxyController(this.proxyService, this.sseEventBus, this.proxyVnApiClient, this.settingRepo, this.auditLogService);
    this.systemController = options.systemController || new SystemController(this.settingRepo, this.sseEventBus, this.auditLogService);
    this.rentalController = options.rentalController || new RentalController(
      this.rentSlotUseCase,
      this.allocationEngine,
      this.cancelSlotUseCase
    );
    this.billingController = options.billingController || new BillingController(this.billingUseCase, this.userRepo);
    this.adminAllocationController = options.adminAllocationController || new AdminAllocationController(this.manageAllocationUseCase);
    this.adminAuditController = options.adminAuditController || new AdminAuditController(this.auditLogService, this.proxyMigrationLogRepo);

    // M3: BI Analytics, Cache, Health & Streaming CSV Export
    this.analyticsCache = options.analyticsCache || new InMemoryAnalyticsCache();
    this.biAnalyticsService = options.biAnalyticsService || new BiAnalyticsService({
      analyticsRepo: this.analyticsRepo,
      analyticsCache: this.analyticsCache,
      dbPool: this.dbPool,
      settingRepo: this.settingRepo,
      payOsService: this.payOsService,
      proxyVnApiClient: this.proxyVnApiClient,
      emailService: this.emailService,
      sseEventBus: this.sseEventBus,
      multiBotManager: this.multiBotManager
    });
    this.getBiOverviewUseCase = options.getBiOverviewUseCase || new GetBiOverviewUseCase({
      biAnalyticsService: this.biAnalyticsService
    });
    this.getBiAnalyticsUseCase = options.getBiAnalyticsUseCase || new GetBiAnalyticsUseCase({
      biAnalyticsService: this.biAnalyticsService
    });
    this.exportReportUseCase = options.exportReportUseCase || new ExportReportUseCase({
      analyticsRepo: this.analyticsRepo,
      biAnalyticsService: this.biAnalyticsService,
      transactionRepo: this.transactionRepo,
      userRepo: this.userRepo,
      accountRepo: this.accountRepo,
      auditLogRepo: this.auditLogRepo,
      proxyMigrationLogRepo: this.proxyMigrationLogRepo,
      csvFormatter: this.csvFormatter
    });
    this.adminBiController = options.adminBiController || new AdminBiController({
      getBiOverviewUseCase: this.getBiOverviewUseCase,
      getBiAnalyticsUseCase: this.getBiAnalyticsUseCase,
      exportReportUseCase: this.exportReportUseCase
    });

    // M4: Admin Management (Users 360, Transactions Explorer, PayOS Reconcile, Rentals)
    this.adminUserManagementUseCase = options.adminUserManagementUseCase || new AdminUserManagementUseCase({
      userRepo: this.userRepo,
      accountRepo: this.accountRepo,
      transactionRepo: this.transactionRepo,
      refreshTokenRepo: this.refreshTokenRepo,
      multiBotManager: this.multiBotManager,
      auditLogService: this.auditLogService
    });
    this.adminTransactionUseCase = options.adminTransactionUseCase || new AdminTransactionUseCase({
      transactionRepo: this.transactionRepo,
      userRepo: this.userRepo,
      payOsService: this.payOsService,
      transactionManager: this.transactionManager,
      sseEventBus: this.sseEventBus,
      auditLogService: this.auditLogService
    });
    this.adminRentalManagementUseCase = options.adminRentalManagementUseCase || new AdminRentalManagementUseCase({
      accountRepo: this.accountRepo,
      userRepo: this.userRepo,
      transactionRepo: this.transactionRepo,
      settingRepo: this.settingRepo,
      multiBotManager: this.multiBotManager,
      transactionManager: this.transactionManager,
      sseEventBus: this.sseEventBus,
      auditLogService: this.auditLogService
    });
    this.adminUserController = options.adminUserController || new AdminUserController(this.adminUserManagementUseCase);
    this.adminBillingController = options.adminBillingController || new AdminBillingController({
      adminTransactionUseCase: this.adminTransactionUseCase,
      adminRentalManagementUseCase: this.adminRentalManagementUseCase,
      adminAdjustBalanceUseCase: this.adminAdjustBalanceUseCase
    });

    this.publicDir = path.resolve(__dirname, '../../../public');
    this.server = null;
    this.router = this.initRouter();
    this.authMiddleware = createAuthMiddleware(this.settingRepo, this.sendJson.bind(this), this.userRepo);
    this.parseJsonBody = parseJsonBody;
    this.rentalWatchdogTimer = null;
  }

  initRouter() {
    const router = new Router();
    const subRouters = [
      createAuthRoutes(this.authController),
      createBotRoutes(this.botController),
      createAccountRoutes(this.accountController),
      createFileRoutes(this.fileController),
      createProxyRoutes(this.proxyController),
      createSystemRoutes(this.systemController),
      createRentalRoutes(this.rentalController),
      createBillingRoutes(this.billingController),
      createAdminAllocationRoutes(this.adminAllocationController),
      createAdminAuditRoutes(this.adminAuditController),
      createAdminDataQualityRoutes(this.adminDataQualityController),
      createAdminBiRoutes(this.adminBiController),
      createAdminUserRoutes(this.adminUserController),
      createAdminBillingRoutes(this.adminBillingController)
    ];

    for (const sub of subRouters) {
      for (const route of sub.routes) {
        router.routes.push(route);
      }
    }
    return router;
  }

  sendJson(res, statusCode, data) {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    res.end(JSON.stringify(data));
  }

  serveStaticFile(pathname, res) {
    let safePath = pathname;
    if (safePath === '/' || !safePath) safePath = '/index.html';

    const normalized = path.normalize(safePath).replace(/^(\.\.[\/\\])+/, '');
    const resolvedPath = path.resolve(this.publicDir, normalized.replace(/^[\/\\]+/, ''));
    const resolvedPublicDir = path.resolve(this.publicDir);

    const isInsidePublic = process.platform === 'win32'
      ? resolvedPath.toLowerCase().startsWith(resolvedPublicDir.toLowerCase())
      : resolvedPath.startsWith(resolvedPublicDir);

    if (!isInsidePublic) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    // Chặn hoàn toàn việc truy cập các dotfile ẩn (.env, .git, v.v.)
    const baseName = path.basename(resolvedPath);
    if (baseName.startsWith('.')) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    const filePath = resolvedPath;

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        const fallback = path.join(this.publicDir, 'index.html');
        fs.readFile(fallback, (err2, content) => {
          if (err2) {
            res.writeHead(404);
            return res.end('Not Found');
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(content);
        });
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      fs.readFile(filePath, (err3, content) => {
        if (err3) {
          res.writeHead(500);
          return res.end('Internal Server Error');
        }
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      });
    });
  }

  _pushInitialLiveSnapshot(client) {
    if (!client || !this.multiBotManager || typeof this.multiBotManager.getAllStatuses !== 'function') {
      return;
    }
    try {
      const allStatuses = this.multiBotManager.getAllStatuses();
      const instances = allStatuses?.instances || {};
      for (const [accountId, inst] of Object.entries(instances)) {
        if (!inst || !inst.running) continue;
        const ownerUserId = inst.userId || null;
        if (inst.stats) {
          const { avatarUrl, ...lightStats } = inst.stats;
          this.sseEventBus.sendToClient(client, 'bot-stats', { accountId, stats: lightStats, userId: ownerUserId });
        }
        if (inst.accountState) {
          this.sseEventBus.sendToClient(client, 'bot-account-status', { accountId, state: inst.accountState, userId: ownerUserId });
        }
        if (inst.autoState) {
          this.sseEventBus.sendToClient(client, 'bot-auto-status', { accountId, autoState: inst.autoState, userId: ownerUserId });
        }
        if (inst.eventState) {
          this.sseEventBus.sendToClient(client, 'bot-event-status', { accountId, eventState: inst.eventState, userId: ownerUserId });
        }
      }
    } catch (snapErr) {}
  }

  initServer() {
    const helpers = {
      sendJson: this.sendJson.bind(this),
      parseJsonBody: this.parseJsonBody.bind(this)
    };

    const httpAccessLogger = createHttpAccessLogger();

    this.server = http.createServer(async (req, res) => {
      // 0. HTTP Access Logger (Non-blocking async disk logger)
      httpAccessLogger(req, res);

      const parsedUrl = url.parse(req.url, true);
      const pathname = parsedUrl.pathname;

      // 1. CORS Preflight & Headers Middleware
      if (corsMiddleware(req, res)) {
        return;
      }

      // 2. SSE Endpoint (Protected by short-lived HMAC-SHA256 ticket)
      if (pathname === '/api/events') {
        if (req.method !== 'GET') {
          return this.sendJson(res, 405, ErrorResponse.message('Phương thức không hợp lệ cho SSE!'));
        }
        const ticket = parsedUrl.query?.ticket;
        let decodedTicket;
        try {
          decodedTicket = defaultJwtService.verifySseTicket(ticket);
        } catch (ticketErr) {
          return this.sendJson(res, 401, ErrorResponse.message(ticketErr.message || 'SSE ticket không hợp lệ hoặc đã hết hạn!'));
        }
        const client = this.sseEventBus.addClient(res, req, {
          userId: decodedTicket.userId,
          role: decodedTicket.role
        });
        this._pushInitialLiveSnapshot(client);
        return;
      }

      // 3. Public API check auth endpoint (fail-closed if password not set, timing-safe comparison, rate-limited)
      if (pathname === '/api/auth/verify' && req.method === 'POST') {
        const { defaultRateLimiter } = require('../../infrastructure/security/RateLimiter');
        const clientIp = (this.authController && typeof this.authController._getClientIp === 'function')
          ? this.authController._getClientIp(req)
          : (req.socket?.remoteAddress || 'unknown');
        const rateLimit = defaultRateLimiter.consume(`verify:${clientIp}`, 10, 15 * 60 * 1000);
        if (!rateLimit.isAllowed) {
          return this.sendJson(res, 429, { success: false, message: `Quá nhiều lần thử mật khẩu! Vui lòng thử lại sau ${rateLimit.retryAfterSeconds} giây.` });
        }
        const password = (await this.settingRepo.get('password')) || '';
        if (!password) {
          return this.sendJson(res, 401, { success: false, message: 'Chưa cấu hình mật khẩu truy cập!' });
        }
        try {
          const body = await this.parseJsonBody(req);
          const candidate = typeof body?.password === 'string' ? body.password : '';
          const bufA = Buffer.from(candidate, 'utf8');
          const bufB = Buffer.from(String(password), 'utf8');
          const isMatch = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
          if (isMatch) {
            return this.sendJson(res, 200, { success: true, message: 'Xác thực thành công!' });
          }
          return this.sendJson(res, 401, { success: false, message: 'Sai mật khẩu truy cập!' });
        } catch (e) {
          return this.sendJson(res, 400, { success: false, message: e.message });
        }
      }

      // 4. Public User Authentication & OTP endpoints & Webhooks
      const publicAuthEndpoints = [
        '/api/auth/register',
        '/api/auth/send-otp',
        '/api/auth/activate',
        '/api/auth/login',
        '/api/auth/refresh',
        '/api/auth/logout',
        '/api/auth/forgot-password',
        '/api/auth/verify-forgot-password',
        '/api/auth/reset-password',
        '/api/billing/payos-webhook'
      ];
      if (publicAuthEndpoints.includes(pathname)) {
        const handled = await this.router.handle(req, res, parsedUrl, helpers);
        if (handled) return;
      }

      // 5. API Endpoints Routing (Protected by authMiddleware)
      if (pathname.startsWith('/api/')) {
        const isAuth = await this.authMiddleware(req, res);
        if (!isAuth) return;

        const handled = await this.router.handle(req, res, parsedUrl, helpers);
        if (!handled) {
          this.sendJson(res, 404, { success: false, message: 'API endpoint not found' });
        }
        return;
      }

      // Static Files Serving
      this.serveStaticFile(pathname, res);
    });

    this.server.on('upgrade', (req, socket) => {
      const parsedUrl = url.parse(req.url || '', true);
      if (parsedUrl.pathname !== '/api/ws') {
        try { socket.destroy(); } catch (e) {}
        return;
      }
      if (!WsUpgradeHelper.isOriginAllowed(req)) {
        WsUpgradeHelper.rejectSocket(socket, 403, 'CORS policy: WebSocket origin not allowed');
        return;
      }
      const ticket = parsedUrl.query?.ticket;
      let decodedTicket;
      try {
        decodedTicket = defaultJwtService.verifySseTicket(ticket);
      } catch (ticketErr) {
        WsUpgradeHelper.rejectSocket(socket, 401, ticketErr.message || 'WebSocket ticket không hợp lệ hoặc đã hết hạn!');
        return;
      }
      const channel = parsedUrl.query?.channel;
      if (channel === 'health') {
        if (String(decodedTicket.role || '').toUpperCase() !== 'ADMIN') {
          WsUpgradeHelper.rejectSocket(socket, 403, 'Chỉ Admin mới có quyền theo dõi sức khỏe hệ thống!');
          return;
        }
        let healthTimer = null;
        let closed = false;
        let inFlight = false;
        let wsClient = null;
        if (!this.healthWsClients) {
          this.healthWsClients = new Set();
        }
        const healthEntry = {
          stop: () => {
            closed = true;
            if (healthTimer) {
              clearInterval(healthTimer);
              healthTimer = null;
            }
            try { wsClient?.close?.(); } catch (_) {}
            try { socket.destroy(); } catch (_) {}
          }
        };
        wsClient = WsUpgradeHelper.upgradeSocket(
          req,
          socket,
          { userId: decodedTicket.userId, role: decodedTicket.role },
          () => {
            this.healthWsClients.delete(healthEntry);
            healthEntry.stop();
          }
        );
        if (wsClient) {
          this.healthWsClients.add(healthEntry);
          const pushHealth = async () => {
            if (closed || inFlight) return;
            inFlight = true;
            try {
              const snapshot = await this.biAnalyticsService.getIntegrationsHealth();
              if (!closed) {
                this.sseEventBus.sendToClient(wsClient, 'integrations-health', snapshot);
              }
            } catch (_) {
              // Ignore transient probe errors during live tick
            } finally {
              inFlight = false;
            }
          };
          pushHealth();
          healthTimer = setInterval(pushHealth, 2000);
          if (typeof healthTimer.unref === 'function') healthTimer.unref();
        }
        return;
      }
      let wsClient = null;
      wsClient = WsUpgradeHelper.upgradeSocket(
        req,
        socket,
        { userId: decodedTicket.userId, role: decodedTicket.role },
        () => {
          if (wsClient) this.sseEventBus.clients.delete(wsClient);
        }
      );
      if (wsClient) {
        this.sseEventBus.addWsClient(wsClient);
        this._pushInitialLiveSnapshot(wsClient);
      }
    });
  }

  async start(port = null, opts = {}) {
    const runMigrator = opts.runMigrator !== undefined ? opts.runMigrator : true;
    const startCron = opts.startCron !== undefined ? opts.startCron : true;
    const startWatchdog = opts.startWatchdog !== undefined ? opts.startWatchdog : true;
    const resumeBots = opts.resumeBots !== undefined ? opts.resumeBots : true;

    // 1. Run Code-First Schema Migration and Auto-Seeding
    if (runMigrator) {
      try {
        await this.migrator.migrate();
        await this.migrator.seedInitialData();
      } catch (migErr) {
        console.warn('⚠️ [Code-First Migrator] Không thể kết nối hoặc đồng bộ CSDL MySQL (Vui lòng kiểm tra lại cấu hình DB trong file .env):', migErr.message);
      }
    }

    // 2. Start HTTP server
    this.initServer();
    const dbPort = await this.settingRepo.get('port');
    const targetPort = (port !== null && port !== undefined) ? port : (dbPort || config.app.port || 3001);

    return new Promise((resolve) => {
      this.server.listen(targetPort, () => {
        const address = this.server.address();
        this.actualPort = typeof address === 'object' && address ? address.port : targetPort;

        if (opts.silent !== true) {
          console.log('=======================================================');
          console.log('🚀 Avatar Multi-Bot Manager & Web Dashboard Clean Architecture (MySQL)');
          console.log(`🌱 Môi trường (NODE_ENV) : ${config.app.env.toUpperCase()}`);
          console.log(`📄 File biến môi trường  : ${config.app.loadedEnvFile}`);
          console.log(`🌐 Dashboard URL         : http://localhost:${this.actualPort}`);
          console.log(`📁 Nền tảng hệ thống     : ${process.platform} (${process.arch})`);
          console.log('=======================================================');
        }

        if (resumeBots && this.multiBotManager && typeof this.multiBotManager.resumePreviousRunningBots === 'function') {
          this.multiBotManager.resumePreviousRunningBots();
        }

        // 3. Start Proxy Lifecycle & Waterfall Migration Cron
        if (startCron && this.proxyLifecycleCron && typeof this.proxyLifecycleCron.start === 'function') {
          this.proxyLifecycleCron.start(30 * 60 * 1000);
        }

        // 4. Rental Expiration Watchdog (Kiểm tra và ngắt an toàn bot hết hạn thuê)
        if (startWatchdog) {
          this.rentalWatchdogTimer = setInterval(async () => {
            try {
              const hasLocalRunning = this.multiBotManager?.runningBots?.size > 0;
              const activeRegistryBots = this.multiBotManager?.processRegistry?.getActiveBots?.() || {};
              if (!hasLocalRunning && Object.keys(activeRegistryBots).length === 0) {
                return;
              }
              const allAccs = await this.accountRepo.findAll();
              for (const acc of allAccs) {
                if (acc.isRentalExpired()) {
                  const isRunning = this.multiBotManager.isAccountRunning(acc.id);
                  if (isRunning) {
                    console.log(`⏳ [Rental Watchdog] Tài khoản [${acc.username}] đã hết hạn thuê. Đang tự động ngắt kết nối an toàn...`);
                    await this.multiBotManager.stopAccount(acc.id);
                    this.accountController.broadcastChange(acc.userId || null);
                  }
                }
              }
            } catch (e) {}
          }, 60000);
          if (this.rentalWatchdogTimer.unref) {
            this.rentalWatchdogTimer.unref();
          }
        }

        resolve(this.server);
      });
    });
  }

  async stop() {
    if (this.rentalWatchdogTimer) {
      clearInterval(this.rentalWatchdogTimer);
      this.rentalWatchdogTimer = null;
    }
    if (this.proxyLifecycleCron && typeof this.proxyLifecycleCron.stop === 'function') {
      try {
        this.proxyLifecycleCron.stop();
      } catch (e) {}
    }
    if (this.multiBotManager && typeof this.multiBotManager.destroy === 'function') {
      try {
        await this.multiBotManager.destroy();
      } catch (e) {}
    }
    if (this.healthWsClients && this.healthWsClients.size > 0) {
      for (const entry of this.healthWsClients) {
        try { entry.stop(); } catch (_) {}
      }
      this.healthWsClients.clear();
    }
    if (this.sseEventBus && typeof this.sseEventBus.destroy === 'function') {
      this.sseEventBus.destroy();
    }
    if (this.analyticsCache && typeof this.analyticsCache.destroy === 'function') {
      this.analyticsCache.destroy();
    }
    if (this.emailService && this.emailService.transporter && typeof this.emailService.transporter.close === 'function') {
      try {
        this.emailService.transporter.close();
      } catch (e) {}
    }
    if (this.server) {
      if (typeof this.server.closeAllConnections === 'function') {
        this.server.closeAllConnections();
      }
      await new Promise((resolve) => {
        const fallback = setTimeout(resolve, 100);
        this.server.close(() => {
          clearTimeout(fallback);
          resolve();
        });
      });
      this.server = null;
    }
  }
}

module.exports = HttpServer;
