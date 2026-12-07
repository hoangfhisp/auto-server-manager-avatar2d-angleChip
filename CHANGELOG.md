# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
