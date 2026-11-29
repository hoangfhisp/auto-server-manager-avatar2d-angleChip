# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
