# Business Intelligence, KPI & Admin Management Guide

## 1. BI Analytics Endpoints (`/api/admin/bi/*`)
All endpoints require `ADMIN` role and support `?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day|week|month&refresh=true`. Timezone aggregation converts UTC timestamps to **UTC+7 (Asia/Ho_Chi_Minh)**.

- `GET /api/admin/bi/overview` — Executive KPIs (revenue, active rentals, proxy utilization, user growth, recent alerts).
- `GET /api/admin/bi/revenue` — Time-series revenue breakdown (topup, PayOS, rental, admin adjustments, refunds).
- `GET /api/admin/bi/rentals` — Rental status, plan distribution, duration, and retention metrics.
- `GET /api/admin/bi/proxies` — Proxy pool utilization, slot capacity, and `migrationsByReason`.
- `GET /api/admin/bi/users` — User cohorts, active/banned counts, and `topSpenders`.
- `GET /api/admin/bi/vouchers` — Voucher redemption rates and discount impact.
- `GET /api/admin/bi/bots` — Bot runtime status, server distribution (`Hoàn Mỹ` / `Diệu Kỳ`).
- `GET /api/admin/integrations-health` — Subsystem health probes (MySQL, PayOS, Proxy.vn, SMTP, SSE, Java Bot Engine) plus `system` hardware telemetry (CPU, RAM, Disk, Battery, Network, and combined Web+Bot footprint), streamed on-demand every 2s via `WS /api/ws?ticket=<ticket>&channel=health` while the System Health modal is open.
- `GET /api/admin/bi/export?dataset=<name>&format=csv|json` — Streaming export (`transactions`, `users`, `rentals`, `audit-logs`, `proxy-migration-logs`, `revenue`) with UTF-8 BOM, RFC 4180 quoting, and CSV formula injection neutralization.

## 2. Admin Management & Governance
- **Users 360°**: `GET /api/admin/users`, `GET /api/admin/users/:id`, `PATCH /api/admin/users/:id/status` (supports `stopRunningBots`), `PATCH /api/admin/users/:id/role`, `POST /api/admin/users/:id/revoke-sessions`.
- **Balance Adjustments**: `POST /api/billing/admin/adjust-balance` (ACID `FOR UPDATE`, `idempotencyKey`, `revealAdminIdentity`, `reason`).
- **Transactions & PayOS**: `GET /api/admin/transactions`, `POST /api/admin/transactions/:orderCode/reconcile-payos`.
- **Rentals**: `GET /api/admin/rentals`, `GET /api/admin/rentals/:id/cancel-preview` (returns `planBasePrice` & `durationDiscounts`), `POST /api/admin/rentals/:id/extend` (supports `FREE`/`PLAN_PRICE`/`DISCOUNT_PERCENT`, Option A tiered `durationDiscounts`, and double-entry `TOPUP + RENEWAL` when `deductUserWallet = false`), `POST /api/admin/rentals/:id/force-cancel` (`PRO_RATA` with BE cancel fee, `FULL_REFUND` = 100% remaining `grossRefund` with 0% fee, `NO_REFUND`, `CUSTOM`).
- **BI KPI & Chart Conventions**:
  - `BiKpiGrid` User KPI displays `"Đã kích hoạt"` for `activeUsers` (`status = 'ACTIVE'`).
  - `AdminOverviewView` Revenue Chart (UTC+7) plots 4 series (`Nạp Tiền Mặt`, `Thuê / Gia Hạn Bot`, `Hoàn Tiền`, `Doanh Thu Ròng`), formats Y-axis in VNĐ (`k`/`tr`), uses `index` tooltip interaction, and auto-switches to `bar` when only 1 time bucket is returned (e.g. `today`).
- **Audit & Data Quality**: `GET /api/admin/audit-logs`, `GET /api/admin/proxy-migration-logs`, `GET /api/admin/data-quality`, `POST /api/admin/data-quality/run`.
