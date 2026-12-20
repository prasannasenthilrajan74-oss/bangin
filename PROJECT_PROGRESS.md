# PROJECT PROGRESS — Offline-First Restaurant Billing & Business Management System

**Last Updated:** 2026-12-20  
**Current Status:** Phases 1–7 Complete, Hardened & Running Locally

---

## 1. Phase Status Overview

| Phase | Name | Status | Verification Result |
| --- | --- | --- | --- |
| Phase 1 | Architecture & Planning | **Done** | Architecture spec, DB schema, APIs, sync protocol, security & UI specs authored |
| Phase 2 | UI Foundation & Monorepo Setup | **Done** | `pnpm` monorepo + `shared-contracts` + Desktop POS & Admin Web layouts built & typechecked |
| Phase 3 | Core Billing (Local POS & SQLite) | **Done** | SQLite WAL/triggers, `0002_billing_workflow.sql`, Argon2id offline auth, 2.5+2.5 GST math, Cash/Manual UPI/Split payments, `WAITING`/`PAID`/`COMPLETED` workflow, direct order/invoice cancel without admin approval, KOT removed, 58/80mm receipts tested (`cargo test` + `vitest`) |
| Phase 4 | Offline Synchronization Engine | **Done** | Transactional outbox, auto-connect `/health` probe + automatic transient backoff reset (3s offline / 10s online + browser `online`/`focus` wake), idempotent `/sync/push`, `/sync/pull`, `/sync/ack`, `ORDER_CANCELLED`/`INVOICE_STATUS_UPDATED` sync, crash recovery, price sync acks, FK-safe pre-enrollment audits & dead-letter resolution verified |
| Phase 5 | Admin Portal Core Modules | **Done** | HIKE Dark Cobalt + Warm Gold theme, route-split Admin Portal (239.06 kB initial chunk), live server/sync status, Dashboard presets & auto-refresh, Sales + Cash Closings tab + direct Cancel Invoice modal, Orders (KOT removed, `WAITING`/`PAID`/`COMPLETED`), tabbed Settings with live receipt preview, Sync Monitor with Resolve / Resolve All, optional loyalty nav hidden when disabled |
| Phase 6 | Advanced Modules | **Done** | Inventory & recipe auto-deduction, expenses & P&L estimates, daily cash closing reconciliation, optional loyalty schema foundation tested |
| Phase 7 | Testing, Packaging & Docs | **Done** | `52/52` automated tests pass across 5 packages (`3` shared + `11` backend + `18` admin + `13` desktop-ui + `7` rust); Windows NSIS `.exe` & WiX `.msi` installers rebuilt with Dark Cobalt + Warm Gold embedded UI; full docs authored |

---

## 2. Verified Build, Typecheck & Test Summary

- `pnpm build`: Passed (exit code `0`) — `@bangin/shared-contracts`, `@bangin/backend`, `@bangin/admin-web`, `@bangin/desktop`
- `pnpm typecheck`: Passed (exit code `0`) across all TypeScript packages
- `pnpm test:shared`: **3/3 tests passed** (`packages/shared-contracts/src/money.test.ts`)
- `pnpm test:backend`: **11/11 E2E PostgreSQL + NestJS integration tests passed** (`apps/backend/src/test/backend.integration.test.ts`, running `0001_initial_schema.sql` and triggers via PGlite)
- `pnpm test:admin`: **18/18 tests passed** across 8 test files (`apps/admin-web`, zero Recharts stderr warnings)
- `pnpm test:desktop-ui`: **13/13 tests passed** across 3 test files (`apps/desktop`)
- `pnpm test:rust`: **7/7 tests passed**, `cargo test` passed with **0 warnings** (`apps/desktop/src-tauri`)
- `pnpm build:desktop`: Passed (exit code `0`), producing Windows release binary & installers:
  - `apps/desktop/src-tauri/target/release/bangin-pos-desktop.exe`
  - `apps/desktop/src-tauri/target/release/bundle/nsis/Bangin POS_1.0.0_x64-setup.exe` (`5.54 MiB`)
  - `apps/desktop/src-tauri/target/release/bundle/msi/Bangin POS_1.0.0_x64_en-US.msi` (`9.12 MiB`)

---

## 3. Key Architectural Decisions Implemented

| ID | Decision | Implementation Path |
| --- | --- | --- |
| AD-01 | Integer paise (`*_paise`) + basis points (`*_bps`) across SQLite, Rust, PostgreSQL & JSON contracts | `packages/shared-contracts/src/money.ts`, `apps/desktop/src-tauri/src/domain/money.rs` |
| AD-02 | GST Rule-46 invoice numbering (`<= 16` chars, e.g. `S1/2627/000001`) via atomic `sequence_counters` | `apps/desktop/src-tauri/src/domain/money.rs`, `apps/desktop/src-tauri/src/commands/billing.rs` |
| AD-03 | Engine-level immutability triggers (`audit_logs`, `invoice_items`, `tax_records`, `credit_notes`, `daily_closings`, protected `invoices`/`payments`) | `apps/backend/drizzle/0001_initial_schema.sql`, `apps/desktop/src-tauri/migrations/0001_local_pos.sql` |
| AD-04 | Drizzle ORM + `pg` + pure `.sql` migrations for NestJS backend; `rusqlite` bundled SQLite (`WAL` + `synchronous=FULL`) for Tauri 2 | `apps/backend/src/db/`, `apps/desktop/src-tauri/src/db/mod.rs` |
| AD-05 | Zero external payment gateways/APIs/webhooks/dynamic QR; manual external UPI box verification + `confirmed_by`/`confirmed_at` | `apps/desktop/src-tauri/src/commands/billing.rs`, `apps/desktop/src/features/billing/PaymentModal.tsx` |
| AD-06 | `@node-rs/argon2` & Rust `argon2` shared PHC Argon2id hashes; Windows DPAPI protection (`CryptProtectData`/`CryptUnprotectData`) for device tokens | `apps/backend/src/common/utils/crypto.ts`, `apps/desktop/src-tauri/src/auth/mod.rs` |
| AD-07 | Multi-branch/multi-device foreign keys (`branch_id`, `device_id`) embedded across schemas while keeping v1 UX single-shop clean | Both SQL schemas & `packages/shared-contracts/src/sync.ts` |

---

## 4. Known Limitations & Operational Notes

1. **Menu Reference Image Scope:** `infra/seeds/bangin-menu-verified.json` includes ONLY the items and prices clearly readable from the uploaded Bangin' menu image (`Fried Chicken` Medium ₹180 / Large ₹250, `Chicken Buckets` ₹300 & ₹350 combos, 8 `Mojitos` at ₹80, and `5% GST` inclusive). Cropped/low-res sections (Rolls, Burgers, Dips, Loaded Fries/Popcorn, Milkshakes) are documented in `infra/seeds/bangin-menu-unconfirmed-template.csv` for Admin configuration without invented prices.
2. **Docker / Local Postgres:** Docker Desktop daemon was not running in this environment; all PostgreSQL schema/trigger/NestJS tests ran via real PostgreSQL WASM (`@electric-sql/pglite`). Before running live cloud/docker deployment, start Docker or configure `DATABASE_URL` in `.env` and run `pnpm --filter @bangin/backend migrate`.
3. **Thermal Printer Hardware & Updater Keys:** Tested via ESC/POS byte/text generation and `PREVIEW`/`FILE` dispatch; verify physical thermal printer queue selection (`WINDOWS_SPOOLER`) during counter setup, and configure production Ed25519 signing keys for signed Tauri updates.
4. **Compliance Boundaries:** GSTR-1/GSTR-3B exports are return-preparation summaries only (no automatic GSTN filing). Revenue vs Expense P&L reports are explicitly marked as operational estimates.
