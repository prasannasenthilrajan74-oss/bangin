# Bangin' — Offline-First Restaurant Billing & Business Management System

A commercial, offline-first restaurant POS and centralized cloud business management platform built with **Tauri 2 (Rust + SQLite + React/TS/Tailwind)**, **NestJS + PostgreSQL (Drizzle ORM)**, and a **React + Vite + Recharts Admin Portal**.

---

## Core Architecture & Highlights

- **7-Day+ Offline-First Windows Desktop POS (`apps/desktop`):**
  - Local SQLite (`WAL` + `synchronous=FULL` + engine-level immutability triggers) with transactional outbox (`sync_events`).
  - Offline Argon2id authentication, 5-attempt lockout, Windows DPAPI secret storage for device credentials.
  - Fast 3-pane billing interface (`F2` search, `F4` payment), variants/portions, dips/add-ons, combos, GST Rule-46 numbering (`S1/2627/000001`), configurable 58mm & 80mm ESC/POS receipts + KOT.
  - **Strict No-Gateway Payments:** Cash (with tendered/change), Manual UPI (operator verifies existing static UPI QR / external payment box), and Split payments.
  - Crash recovery (`IN_FLIGHT` -> `PENDING`), `VACUUM INTO` verified local SQLite backups & restore.
- **NestJS REST API & Sync Engine (`apps/backend`):**
  - Idempotent `/sync/push` deduplication (`(device_id, idempotency_key)`), `/sync/pull`, explicit `/sync/ack`, dead-letter `sync_failures`.
  - Append-only financial & security `audit_logs`, price versioning (`menu_versions`) with scheduled price cron, Indian GST reporting (GSTR-1 / GSTR-3B preparation, credit notes), inventory & recipe auto-deduction, expenses & estimated P&L, CSV/XLSX/PDF exports.
- **Centralized Admin Web Portal (`apps/admin-web`):**
  - Recharts sales analytics with explicit device sync freshness & stale-data warnings, product/pricing management with POS acknowledgement tracking, GST reports, audit diff inspector, employee management, inventory/recipes, expenses, devices & remote commands, and loyalty schema foundation.

---

## Repository Structure

- `apps/desktop` — Tauri 2 Windows Desktop POS (`src/` React UI + `src-tauri/` Rust core & SQLite migrations)
- `apps/backend` — NestJS API, PostgreSQL migrations (`drizzle/0001_initial_schema.sql`), scheduled jobs
- `apps/admin-web` — React + Vite + Tailwind + Recharts Admin Portal
- `packages/shared-contracts` — Shared TypeScript contracts, enums, and decimal-safe paise/BPS GST engine
- `infra/` — Docker Compose, Nginx TLS config, Postgres backup/restore scripts, verified Bangin' menu seed & unconfirmed CSV template
- `docs/` — Architecture, Database Design, API Contracts, Sync Protocol, GST Guide, Backup/Recovery, Deployment, Testing, Cashier & Admin Manuals, Limitations & Roadmap

---

## Prerequisites

- **Node.js** >= 22.0.0 & **pnpm** >= 9.0.0
- **Rust** (`rustc` + `cargo`) + Windows MSVC Build Tools + WebView2 (for Tauri 2 desktop builds)
- **PostgreSQL 16+** (or Docker Desktop with `infra/docker-compose.yml`)

---

## Installation & Development Commands

```powershell
# 1. Install workspace dependencies
pnpm install

# 2. Build shared contracts first
pnpm build:shared

# 3. Configure environment
copy .env.example .env

# 4. Start PostgreSQL & MinIO via Docker (optional for local dev)
docker compose -f infra/docker-compose.yml up -d postgres minio

# 5. Run PostgreSQL migrations & bootstrap initial Admin + 2.5%+2.5% GST template
pnpm --filter @bangin/backend migrate

# 6. Optional: Seed verified readable Bangin' menu items (never hardcodes unreadable entries)
pnpm --filter @bangin/backend seed:menu

# 7. Run apps in development mode (in separate terminals)
pnpm dev:backend     # http://localhost:4000/api/v1 (Swagger at /api/v1/docs)
pnpm dev:admin       # http://localhost:5173
pnpm dev:desktop     # Launches Tauri 2 Windows Desktop POS
```

---

## Testing & Verification Commands

```powershell
# Run ALL automated tests (Shared + Backend PG Integration + Admin Web + Desktop UI + Rust Core)
pnpm test

# Individual test suites:
pnpm test:shared       # Vitest monetary/GST math tests
pnpm test:backend      # NestJS + PGlite PostgreSQL SQL/triggers/RBAC/sync/GST E2E suite
pnpm test:admin        # Admin portal React + Vitest suite
pnpm test:desktop-ui   # Desktop POS React + Vitest suite
pnpm test:rust         # Rust cargo test (SQLite, Argon2id, DPAPI, sync, backups, receipts)

# Typecheck & Production Builds:
pnpm typecheck
pnpm build
```

---

## Production & Windows Installer Build

```powershell
# Build Shared Contracts, Backend, Admin Web, and Desktop UI
pnpm build

# Build Windows Desktop POS Installer (.exe NSIS / .msi WiX)
pnpm build:desktop
```
The compiled Windows installers are output under `apps/desktop/src-tauri/target/release/bundle/`.

---

## Documentation Index
- [Architecture Specification](docs/PHASE1_ARCHITECTURE.md)
- [Database Design](docs/DATABASE_DESIGN.md)
- [API Contracts](docs/API_CONTRACTS.md)
- [Synchronization Protocol](docs/SYNC_PROTOCOL.md)
- [GST Configuration](docs/GST_CONFIGURATION.md)
- [Backup & Recovery](docs/BACKUP_AND_RECOVERY.md)
- [Deployment Instructions](docs/DEPLOYMENT.md)
- [Testing Guide](docs/TESTING.md)
- [Cashier User Manual](docs/USER_MANUAL_CASHIER.md)
- [Admin User Manual](docs/USER_MANUAL_ADMIN.md)
- [Limitations & Roadmap](docs/LIMITATIONS_AND_ROADMAP.md)
- [Project Progress Log](PROJECT_PROGRESS.md)
