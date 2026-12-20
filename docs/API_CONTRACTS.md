# REST API Contracts (`/api/v1`)

Interactive OpenAPI/Swagger documentation is also served automatically by the running backend at `GET /api/v1/docs`.

## 1. Error Response Format
All errors return a uniform envelope from `GlobalHttpExceptionFilter`:
```json
{
  "statusCode": 403,
  "code": "FORBIDDEN",
  "message": "Missing required permission(s): price:write",
  "requestId": "019..."
}
```

## 2. Authentication & Device Enrollment
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Liveness check |
| `POST` | `/auth/login` | Public (Rate-limited) | Returns `accessToken`, `refreshToken`, `user` |
| `POST` | `/auth/refresh` | Refresh Token | Rotates refresh token & session |
| `POST` | `/auth/logout` | Bearer JWT | Revokes active refresh session(s) + audit log |
| `GET` | `/auth/me` | Bearer JWT | Active user profile & RBAC permissions |
| `POST` | `/devices/enrollment-codes` | Admin (`device:manage`) | Creates one-time 24h enrollment code (`XXXX-YYYY`) |
| `POST` | `/devices/enroll` | Public w/ Enrollment Code | Exchanges enrollment code for `deviceId` + `deviceToken` |
| `POST` | `/devices/heartbeat` | Device (`x-device-id`, `x-device-token`) | Updates terminal heartbeat & `appVersion` |

## 3. Synchronization Endpoints (`DeviceAuthGuard`)
| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/sync/push` | Idempotent ingestion of up to 100 `sync_events` (`INVOICE_ISSUED`, `PAYMENT_RECORDED`, `REFUND_ISSUED`, `INVOICE_CANCELLED`, `CASH_SESSION_OPENED`, `DAILY_CLOSING_SUBMITTED`, `AUDIT_EVENT`, `STOCK_MOVEMENT`). Returns `ACCEPTED`, `DUPLICATE_IGNORED`, or `REJECTED_PERMANENT` per event. |
| `GET` | `/sync/pull?sinceMenuVersion=N` | Returns latest `SyncMenuPayload` (if `sinceMenuVersion < latestMenuVersion`), user roster with Argon2id `offlinePasswordHash`, pending `remote_commands`, `latestAppUpdate`, and `deviceStatus`. |
| `POST` | `/sync/ack` | Confirms `appliedMenuVersion`, `commandResults[]`, and POS health telemetry (`pendingUploadCount`, `failedUploadCount`, `lastBackupAt`, `dbIntegrityOk`). |
| `GET` | `/sync/overview` | Admin (`device:manage`) view of devices, recent ingested events, and `sync_failures`. |

## 4. Menu, Pricing & Categories
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/categories` | `product:read` | List categories ordered by `displayOrder` |
| `POST` / `PATCH` | `/categories` / `/categories/:id` | `product:write` | Create/update categories & publish new menu version |
| `GET` | `/products` | `product:read` | List products with variants & linked addon IDs |
| `POST` / `PATCH` | `/products` / `/products/:id` | `product:write` | Create/update products, variants, addons, combos |
| `POST` | `/products/:id/variants` | `product:write` | Add portion variant |
| `POST` | `/products/:id/image` | `product:write` | Upload PNG/JPEG/WebP image |
| `POST` / `GET` | `/products/import` / `/products/export` | `product:write` / `product:read` | Bulk JSON catalog import & export |
| `GET` / `POST` | `/addons` | `product:read` / `product:write` | Manage dips & modifiers |
| `POST` | `/pricing/change` | `price:write` | Immediate Admin price change (`price_history` + `menu_versions` + `PRICE_SYNC`) |
| `POST` | `/pricing/schedule` | `price:write` | Scheduled future price change |
| `GET` | `/pricing/history` | `price:write` | Price change history with per-device sync acknowledgement status |

## 5. Sales, Dashboard, GST, Employees, Inventory, Expenses & Settings
- **Dashboard & Sales:** `GET /dashboard/overview`, `GET /orders`, `GET /sales/invoices`, `GET /sales/invoices/:id`, `POST /sales/invoices/:id/refund` (`refund:approve`), `GET /sales/breakdowns`, `GET /sales/reports/export?format=csv|xlsx|pdf`.
- **GST:** `GET/POST /gst/tax-categories`, `POST /gst/tax-rates`, `GET /gst/reports/summary?period=YYYY-MM`, `POST /gst/reports/prepare?period=YYYY-MM`, `GET /gst/reports/export?period=YYYY-MM`.
- **Audits & Cash Closing:** `GET /audits`, `GET /cash-closings`.
- **Employees:** `GET/POST/PATCH /employees`, `GET /employees/:id/activity`.
- **Inventory:** `GET/POST /inventory/ingredients`, `GET/POST /inventory/suppliers`, `POST /inventory/purchases`, `POST /inventory/adjustments`, `GET/POST /inventory/recipes/:productId`, `GET /inventory/movements`.
- **Expenses & P&L:** `GET /expenses/categories`, `GET/POST /expenses`, `GET /analytics/profit-loss`.
- **Devices & Settings:** `GET /devices`, `POST /devices/:id/commands`, `POST /devices/:id/deactivate`, `GET/PATCH /settings/branch`, `GET/POST /settings/updates`, `GET /settings/backups`, `GET/POST /customers`.
