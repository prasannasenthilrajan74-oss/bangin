# Testing Documentation

## 1. Automated Test Coverage by Subsystem

| Layer | Framework & Environment | Coverage Scope |
| --- | --- | --- |
| **Shared Contracts (`packages/shared-contracts`)** | Vitest | Decimal-safe integer paise & basis-point GST math (5% tax-inclusive & exclusive), INR formatting/parsing |
| **NestJS Backend (`apps/backend`)** | Vitest + Supertest + **PGlite (Real PostgreSQL 16/17 WASM)** | Exact `0001_initial_schema.sql` execution, PG immutability triggers (`audit_logs`, `invoice_items`, `invoices`, `daily_closings`), Auth/RBAC (`403` on cashier price/category/audit attempts), immediate JWT block on employee deactivation, device enrollment & revocation, Bangin' menu import, split Cash+Manual UPI sync & idempotent retry (zero duplicates), rejected poison isolation into `sync_failures`, price sync `PENDING_SHOP_SYNC` -> `ACKNOWLEDGED_ALL`, historical invoice price preservation, inventory weighted-avg purchases & recipe auto-deduction, scheduled price activation, expenses/P&L, GSTR-1/3B summary, CSV/XLSX/PDF exports |
| **Tauri Rust Core (`apps/desktop/src-tauri`)** | `cargo test` (`rusqlite` SQLite + WAL + triggers + Tokio HTTP mock server) | Cross-verified Rust `i128` GST math matching TS, SQLite `WAL`/`FULL`/`FK` pragmas & immutability triggers, `@node-rs/argon2`-compatible Argon2id verification + 5-failure lockout + DPAPI encryption, split Cash/UPI/pending UPI rules, 58mm & 80mm receipt generation, 7-day offline burst + crash `IN_FLIGHT` -> `PENDING` recovery + `VACUUM INTO` backup/verify/restore, menu sync preserving historical invoice snapshots, real HTTP `/sync/push` + `/sync/pull` + `/sync/ack` + backoff |
| **Desktop POS UI (`apps/desktop`)** | Vitest + React Testing Library + `jsdom` | Cart GST & discount math, `maxDiscountBps` admin override flow, `F2`/`F4` shortcuts, mandatory external UPI box confirmation gate, split payment zero-balance rule, Cashier vs Admin RBAC UI hiding, onboarding/offline setup |
| **Admin Web Portal (`apps/admin-web`)** | Vitest + React Testing Library + `jsdom` | Token refresh & Admin-only route guard, money formatting, sync freshness & price ack status badges, GST non-filing disclaimer rendering, dashboard & pricing UI flows |

## 2. Running All Tests
```sh
pnpm test
```
Or per workspace:
- `pnpm test:shared`
- `pnpm test:backend`
- `pnpm test:admin`
- `pnpm test:desktop-ui`
- `pnpm test:rust`
