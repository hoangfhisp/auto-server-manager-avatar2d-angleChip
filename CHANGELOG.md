# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] - fix/chipmix-reconnect-state-and-ipc-online-flicker

### Fixed
- **ChipMix In-JVM Reconnect Deadlock & False `Online` Flicker (`AvatarModAdapter.java`, `AvatarHeadlessLauncher.java`, `BotIpcProtocol.js`, `MultiBotManager.js`)**:
  - Added `AvatarModAdapter.resetChipMixReconnectState()` to reset `main.AngelChip.if = 8` (login handler ID), clear `fJ.do().do = null` (so `fJ.for(bm)` does not swallow Packet `-4` Login Success), and clear `bX.do = null` (disabling the mod's conflicting internal `ge` reconnect thread while preserving `persistentAutoHolder` and smart-crop timers).
  - Updated `AvatarHeadlessLauncher.java` to call `forceResetNetworkSocket()` before sleeping 20s across all 5 disconnect/reconnect paths, break out of the 2.5s `subTick` loop immediately on actionable disconnect/lock popups (`isActionableDisconnectPopup()`), and extend `playerNullSince` map-transition grace from 5s to 10s.
  - Fixed `BotIpcProtocol.parseLine()` so `[PLAYER_STATS]` no longer overwrites `disconnected`, `maintenance`, or `offline` states back to `Đang Treo Online` using stale cached coins.
  - Added configurable startup staggering (`BOT_RESUME_STAGGER_MS`, default `2500ms`) in `MultiBotManager.resumePreviousRunningBots()` to prevent simultaneous post-reboot login bursts on shared Direct IP.
- **Gold (`Lượng`) vs Locked Gold (`Lượng khóa`) Mapping (`AvatarModAdapter.java`, `ChipMixBuild13Schema.java`)**: Fixed `extractPlayerStats()` mapping `moneyArr[2]` (`do[2]`) to `stats.gold` instead of `stats.lockedGold`, and updated `ChipMixBuild13Schema.playerLockedGoldField` from `"do"` to `"break"` (`eh.break`), matching `eh.do(int, int, int)` / `ef.do` / `dD.do`.
- **Temporary OnGame / PIN Lock Recovery (`AvatarHeadlessLauncher.java`, `BotIpcProtocol.js`)**: Detected temporary OnGame/PIN lock popups before permanent `auth_error`/`account_locked` exit, parsed `HH:mm - d/M/yyyy` unlock timestamps (GMT+7) with a 5-minute safety buffer (or 5-minute fallback), logged out cleanly while preserving `persistentAutoHolder`, cleared the 18s proxy login watchdog, and auto-relogged + restored the active auto task after unlock.
- **Bot Log Deduplication & Reconnect Compression (`AvatarHeadlessLauncher.java`, `AvatarModAdapter.java`)**: Removed redundant `[TỰ ĐỘNG ĐĂNG NHẬP LẠI]` and `[THÔNG BÁO KHỞI ĐỘNG]` lines, gated routine `fastSwitchMap`/`enableBuiltinKeepAlive` logs behind `-Davatar.debug`, silenced repetitive info popups (captcha quota > 20, PIN ok, full zone, opponent not ready, update prompt), compressed prolonged reconnect/maintenance retries into 1 initial line + 5-attempt heartbeat summaries, and merged smart-crop maturity hints into `HOÀN TẤT FARM`.
- **Bidirectional `Xu Up` Protection & ChipMix Login Screen Detection (`AvatarModAdapter.java`, `AvatarHeadlessLauncher.java`)**:
  - Fixed `isOnLoginScreen()` not matching ChipMix's `bx.do` (`ep` superclass) when `schema.superIdentifierClass` was `java.lang.Object`, preventing false `ĐĂNG NHẬP THÀNH CÔNG` detections during server maintenance.
  - Replaced one-way `isJumpGlitch` (which wiped prior `Xu Up` to `0` on reconnect) with a bidirectional `lastValidEarnedCoins` discrepancy guard that recovers both negative (`-coins`) and positive (`+coins`) `bX.run()` spikes without losing accumulated progress, and persists the corrected value via `cs.try()`.
  - Interrupted and cleared `bX`'s worker thread inside `pauseTaskControllerCoinTracker()`, invoked it immediately on all 5 disconnect/maintenance paths in `AvatarHeadlessLauncher.java`, and guarded `ensureTaskControllerRunning()` against 0-coin/non-world states.
- **Android `Termux:API` Battery Cold-Start Delay (`systemTelemetry.js`)**: Increased `termux-battery-status` timeout from `500ms` to `2500ms`, preserved the last valid `supported: true` battery reading across transient timeouts, and replaced the 30s failure lockout with short escalating retry backoff (`3s -> 10s -> 30s -> 60s`).
- **Negative `Xu Up` on Reconnect (`AvatarModAdapter.java`)**: Added `pauseTaskControllerCoinTracker()` to pause ChipMix's `bX` coin-delta thread (`bX.do = false`) and reset its previous-coin sentinel (`bX.this.do = -1`) before login/reconnect, preventing transient 0-coin login frames from subtracting `-xuBanDau` into `earnedCoins`.
- **Last Login Tracking (`AuthService.js`)**: Updated `AuthService.refresh()` to persist `updateLastLogin(user.id)` and `lastLoginAt` during refresh token rotation.
- **Rent Modal Plan Flicker (`RentSlotModal.jsx`)**: Added module-level SWR caching (`_cachedRentalPlans`, `_cachedDurationDiscounts`) and first-load spinner so opening/reopening "Thuê Slot Bot Tự Động" no longer flashes hardcoded `50k/60k/90k` defaults.
- **Android / Termux CPU Telemetry (`systemTelemetry.js`)**: Added `/proc/cpuinfo` core-count fallback (`resolveCpuCores()`) and `os.loadavg()` CPU usage estimation when Android SELinux blocks `/proc/stat` (`os.cpus() === []`).
- **Billing & Transaction History UI (`PayOsService.js`, `BillingUseCase.js`, `ProxyLifecycleCron.js`, `TransactionHistoryModal.jsx`, `user-dashboard.css`, `adminBadges.js`)**: Added 15-minute `expiredAt` on PayOS payment links, event-driven one-shot `PENDING` sweep timer (`scheduleNextPendingSweep()` — zero idle DB queries when no `PENDING` orders exist), on-demand reconciliation in `getCombinedHistory()`, red `CANCELLED`/`FAILED` status badges, and muted strikethrough amounts for inactive transactions.
- **Voucher System Upgrade (`vouchers` schema, `Voucher.js`, `MySqlVoucherRepository.js`, `AdminTransactionsView.jsx`, `RentSlotModal.jsx`)**: Added 5 columns (`description`, `starts_at`, `applicable_plans`, `applicable_actions`, `min_duration_months`), enforced all scoping rules in `Voucher.assertApplicable()`, `checkVoucher()`, and `RentSlotUseCase`, and exposed all fields (including `minOrder`, `expiresAt`, `isActive`) in the Admin UI.

### Security
- **Stdin Command Injection & Plan/Expiry Bypass (`BotController.js`, `SingleBotProcess.js`)**: Enforced strict `autoType` allowlist, `'start'|'stop'` action validation, `\r`/`\n` rejection, and fail-closed feature checks.
- **Path Traversal (`RmsWriter.js`, `SaveAccountRequestDto.js`, `RentSlotUseCase.js`)**: Sanitized `cleanUser` and added `_assertInsideDir()` containment checks in `writeUpThueRms`/`resetUpThueRms`; rejected `/`, `\`, `..`, and control characters in `username`.
- **Tenant Isolation (`BotController.js`, `CrossProcessBus.js`, `AccountController.js`)**: Scoped `GET /api/status` instances/telemetry and `GET /api/accounts/:id/logs` strictly by `accountId` and `userId` for non-`ADMIN` users.
- **Anti-Double-Refund Race Condition (`MySqlAccountRepository.js`, `CancelSlotUseCase.js`)**: Added atomic `softDeleteIfActive()` (`WHERE id = ? AND deleted_at IS NULL`) inside the cancellation DB transaction.
- **Auth & Transport Hardening (`config/index.js`, `corsMiddleware.js`, `AuthController.js`, `HttpServer.js`, `OtpCache.js`)**: Fail-closed `JWT_SECRET`/`APP_SECRET` in production, gated `localhost` CORS auto-allow behind `!isProd`, added IP rate limiting on `/api/auth/login` and `/api/auth/verify`, omitted `refreshToken` from `/api/auth/refresh` JSON body, and switched OTP generation to `crypto.randomInt()`.

## [Unreleased] - fix/android-termux-socket-stability

### Added
- **Android / Termux Deployment & JVM Profile**: Added Termux `$PREFIX/bin` discovery in `JavaDetector.js`, Android ARM32 JVM tuning (`isAndroid` guard in `SingleBotProcess.js`), and full `termux-services` (`runit`) + Cloudflare Tunnel setup instructions in `docs/DEPLOYMENT_GUIDE.md`.
- **Regression Tests**: Added `SSE-009` in `test/sse_stream.test.js` (verifying `Content-Encoding: identity` and >= 2KB incompressible SSE handshake padding for Admin & USER) and `SingleBotProcess` / `BotIpcProtocol` hardening tests in `test/core_hardening.test.js`.

### Fixed
- **OpenJDK 17 Reflection & Socket Stability**: Replaced inverted `-Dsun.reflect.noInflation=true` with `-Dsun.reflect.inflationThreshold=2147483647`, patched `MIDletClassLoader` for `jdk.internal.reflect.*`, ignored `Launcher` ClassLoader during startup, suppressed ChipMix `ge.class` internal auto-reconnect loop (`cancelModAutoReconnect()`), and gated `[NET_DEBUG]` behind `-Davatar.debug`.
- **Auto-Restore & IPC**: Prevented transient `[PLAYER_STATS]` packets during `pending`/`disconnected` states from clearing `runningAutoStates` in MySQL, reset `restartAttempts = 0` on `online`, and omitted redundant `avatarUrl` / `bot-auto-status` broadcasts.
- **Native WebSocket Transport (`/api/ws`) & SSE Fallback**: Added zero-dependency RFC 6455 WebSocket upgrade (`WsUpgradeHelper.js`, `HttpServer.js`, `SseEventBus.js`) and WebSocket-first frontend connection in `AppContext.jsx` with automatic `/api/events` SSE fallback and adaptive 3s sync when proxied through Cloudflare Quick Tunnel (`trycloudflare.com`).
- **SSE Reverse-Proxy Buffering & CORS**: Added `Content-Encoding: identity`, `res.flushHeaders()`, TCP `setNoDelay(true)`, 4KB incompressible base64 padding, 15s heartbeat, dual `req`/`res` close cleanup, immediate live runtime snapshot push on `/api/events` connect (`bot-stats`, `bot-account-status`, `bot-auto-status`, `bot-event-status` with `_serverTs`), trailing-slash normalization in `CORS_ALLOWED_ORIGINS`, and same-host `x-forwarded-host`/`host` support.
- **Multi-Tab Realtime Sync, Reload Race & Smooth Countdown**: Added user/role-scoped `BroadcastChannel('avatar_realtime_v1')` relay with `_serverTs` + shallow-equality deduplication, `navigator.locks` (`avatar_auth_refresh_lock`) around `/api/auth/refresh`, `liveRuntimeRef` timestamp-guarded merge on `GET /api/accounts`, `activeFileId` hydration & `FileController.switchFile` no-op guard, SSE `ping` liveness watchdog (25s stall reconnect + 5s startup catch-up), and 1s client-side `AccountStats` countdown interpolation (`Farm: MM:SS` / `Chờ bán: MM:SS`).
- **Frontend Realtime Logs & Chrome GPU Flicker**: Unified `AccountLogsModal` onto `AppContext`'s shared SSE stream, fixed initial mount auto-scroll in `TerminalConsole` and `AccountLogsModal`, eliminated evicted ring-buffer log resurrection via `mergeFetchedLogs`, removed unused 1s `uptime` full-tree re-renders, and removed nested `backdrop-filter` on `.btn` / navbar pills.

## [Unreleased] - feat/bi-data-management-and-admin-analytics

### Added
- **Business Intelligence & Analytics (`/api/admin/bi/*`)**:
  - 8 BI endpoints: `overview`, `revenue`, `rentals`, `proxies`, `users`, `vouchers`, `bots`, and `/api/admin/integrations-health`.
  - `InMemoryAnalyticsCache` (TTL 60s, UTC to UTC+7 aggregation).
  - Streaming CSV Export (`GET /api/admin/bi/export`) with UTF-8 BOM, RFC 4180 quoting, and CSV formula injection neutralization.
- **Audit Logs, Proxy Migration Logs & Data Quality**:
  - `audit_logs` table, `AuditLogService`, `MySqlAuditLogRepository` (append-only with secret redaction).
  - `MySqlProxyMigrationLogRepository` logging migrations from `ProxyLifecycleCron`, `AccountService.switchServer`, `ProxyService.deleteProxy`, and `RentSlotUseCase`.
  - `DataQualityService` combining batch `RmsAuditService` and 4 SQL integrity checks (`/api/admin/data-quality`).
- **Admin Management APIs**:
  - Admin Users 360° (`/api/admin/users`, `/:id`, `PATCH /status`, `PATCH /role`, `POST /revoke-sessions`).
  - Admin Transactions Explorer & PayOS Reconcile (`/api/admin/transactions`, `/:orderCode/reconcile-payos`).
  - Admin Rental Intervention (`GET /api/admin/rentals`, `extend`, `force-cancel` with refund) and `409` delete guards.
  - Atomic `AdminAdjustBalanceUseCase` (`ADMIN_CREDIT` / `ADMIN_DEBIT`, `FOR UPDATE` lock, `idempotencyKey`, `revealAdminIdentity`).
- **Frontend Admin Dashboard & Responsive UI**:
  - Local Chart.js v4.6.2 vendor (`public/vendor/chart.umd.min.js`), `BiChart`, `BiSparkline`, `useChartTheme`.
  - Admin Dashboard views (`AdminOverviewView`, `AdminUsersView`, `AdminTransactionsView`, `AdminDataQualityView`, `AdminAuditLogsView`) & 4 action modals.
  - Web Navbar Admin button (between theme toggle and settings) & Mobile 3-tab `MobileBottomNav` (Bot Management, Admin Dashboard, Account).
  - `SettingsModal` refactored to system-only settings; rental/voucher/PayOS & Proxy/DataQuality configs moved into Admin Dashboard.

### Fixed
- **Security**: Added HMAC-SHA256 ticket auth (`POST /api/events/ticket`) & user/role event isolation for SSE `/api/events`; closed guest fallback in `authMiddleware.js`; removed dead RMS routes.
- **Schema & ACID**: Synced `CodeFirstSchema.js` and `drizzleSchema.js` (13 BI indexes, `ON DELETE RESTRICT` FKs); wrapped `RentSlotUseCase`, `ProxyService.deleteProxy`, and `AdminAdjustBalanceUseCase` in ACID transactions; removed `GREATEST(0, ...)` silent clamp in `MySqlUserRepository`.
- **Rental & Allocation Config**: Fixed 6 bugs in `ManageRentalAllocationsUseCase.js` (server-side validation, bi-directional sync with `topup_settings`, PayOS secret sanitization, soft-archiving used vouchers, `defaultFileId` delete guard, and audit logging). Fixed `ProxyController.getSystemConfig` hardcoded `emergencySlotEnabled: false`.
