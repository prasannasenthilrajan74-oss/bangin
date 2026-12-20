# PHASE 1: SYSTEM ARCHITECTURE & TECHNICAL SPECIFICATION

**Project:** Offline-First Restaurant Billing & Business Management System  
**Version:** 1.0 (Architecture Proposal — Pending Validation)  
**Target Environments:** Windows Desktop (Tauri 2 POS) + Cloud Backend (NestJS/PostgreSQL) + Web Admin Portal (React/Vite)

---

## 1. Architecture Diagram

```mermaid
flowchart TB
    subgraph SHOP["PHYSICAL SHOP (Offline-First Windows Desktop Environment)"]
        direction TB
        CASHIER["Cashier / Shop Operator"]
        UPI_BOX["Existing Static UPI QR Standee\n& External Payment Box\n(NO Software Integration)"]
        PRINTER_REC["58mm / 80mm Thermal Printer"]
        PRINTER_KOT["Optional Kitchen Printer (KOT)"]

        subgraph TAURI["Tauri 2 Windows Desktop App"]
            POS_UI["React + TypeScript + Tailwind CSS\n(3-Pane POS, Orders, Invoices, Cash Closing)"]
            IPC["Tauri 2 IPC Bridge\n(Explicit Capabilities & RBAC Gate)"]

            subgraph RUST["Rust Core Layer (src-tauri)"]
                AUTH_R["Local Auth & RBAC\n(Argon2id + Lockout + DPAPI Secrets)"]
                BILL_R["Billing & GST Engine\n(Decimal-Safe Paise/BPS + Rule-46 Seq)"]
                PAY_R["Payment & Cash Session Ledger\n(Cash / Manual UPI / Split)"]
                PRINT_R["ESC/POS & Receipt/KOT Formatter"]
                SYNC_R["Background Sync Engine\n(Tokio + Exponential Backoff)"]
                BACKUP_R["Local Backup & Recovery\n(VACUUM INTO + SHA-256 + Integrity Check)"]
            end

            SQLITE[("Local SQLite Database\nWAL Mode + synchronous=FULL\nImmutability Triggers + Transactional Outbox")]
        end

        CASHIER -->|"Fast Billing / Confirms UPI Box"| POS_UI
        UPI_BOX -.->|"Visual/Audio Verification Only"| CASHIER
        POS_UI <-->|"Typed Commands"| IPC
        IPC <--> AUTH_R & BILL_R & PAY_R & PRINT_R & BACKUP_R
        AUTH_R & BILL_R & PAY_R & SYNC_R & BACKUP_R <--> SQLITE
        PRINT_R -->|"USB / Spooler / PDF Fallback"| PRINTER_REC
        PRINT_R -.->|"Configurable KOT Toggle"| PRINTER_KOT
    end

    subgraph CLOUD["CLOUD INFRASTRUCTURE (HTTPS / TLS 1.2+)"]
        PROXY["HTTPS Reverse Proxy / TLS Termination"]

        subgraph NEST["NestJS Backend API & Workers"]
            AUTH_N["Auth & Device Guard (JWT + Device Token)"]
            SYNC_N["Sync Engine (Idempotent Push / Delta Pull / Ack)"]
            MENU_N["Menu & Scheduled Pricing Service"]
            SALES_N["Sales, Refunds, Credit Notes & Exports"]
            GST_N["GST Reporting (GSTR-1 & GSTR-3B Prep)"]
            INV_N["Inventory, Recipes, Expenses & P&L"]
            AUDIT_N["Append-Only Financial Audit Service"]
            JOBS_N["Scheduled Jobs (Price Activation, Alerts)"]
        end

        PG[("PostgreSQL Database\nNormalized Schema + Triggers\nAutomated pg_dump Backups")]
        S3[("S3-Compatible Object Storage\nProduct Images + Encrypted Backups")]

        PROXY --> AUTH_N & SYNC_N & MENU_N & SALES_N & GST_N & INV_N & AUDIT_N
        AUTH_N & SYNC_N & MENU_N & SALES_N & GST_N & INV_N & AUDIT_N & JOBS_N <--> PG
        MENU_N & JOBS_N <--> S3
    end

    subgraph ADMIN["CENTRAL ADMIN WEB PORTAL"]
        ADMIN_UI["React + Vite + TypeScript + Tailwind + Recharts\n(Dashboard, Pricing, GST, Audits, Inventory, Devices)"]
    end

    SYNC_R <-->|"HTTPS REST + Device Auth\nOutbox Push / Delta Pull / Explicit Ack"| PROXY
    ADMIN_UI <-->|"HTTPS REST + Admin JWT"| PROXY
```

### Architectural Principles
1. **Local Authority for Billing:** Every sale, invoice, payment, KOT, cash session, and local audit record commits to SQLite first inside a single ACID transaction (`BEGIN IMMEDIATE`) alongside an outbox `sync_events` row. Zero internet dependency during billing for 7+ days.
2. **Cloud Authority for Governance:** Product catalog, prices, tax rates, employee roles/deactivation, and remote device commands originate in PostgreSQL and reach the shop via versioned `menu_versions` and `remote_commands` with explicit POS acknowledgements.
3. **Zero External Payment Coupling:** The software strictly records Cash, manually confirmed UPI (after operator verifies the external payment box), and Split payments.
4. **Immutable Financial History:** Database triggers in both SQLite and PostgreSQL block updates or deletes on finalized financial snapshots (`invoice_items`, `tax_records`, `credit_notes`, `audit_logs`).

---

## 2. Project Folder Structure

`pnpm` monorepo ensuring shared contracts without duplicating business DTOs or financial invariants:

```text
bangin/
├── apps/
│   ├── desktop/                          # Tauri 2 Windows Desktop POS
│   │   ├── package.json
│   │   ├── index.html
│   │   ├── vite.config.ts
│   │   ├── tailwind.config.ts
│   │   ├── src/
│   │   │   ├── app/                      # App shell, routes, auth & sync status context
│   │   │   ├── features/
│   │   │   │   ├── auth/                 # Offline/online employee login, lock screen
│   │   │   │   ├── billing/              # 3-pane POS, search, variants/addons, split pay
│   │   │   │   ├── orders/               # Dine-in/Takeaway/Parcel/Delivery & KOT tracking
│   │   │   │   ├── invoices/             # Search, snapshot viewer, reprint, authorized refund/cancel
│   │   │   │   ├── payments/             # Payment history, manual UPI confirmation log
│   │   │   │   ├── cash-closing/         # Opening float, cash count, variance, daily closing report
│   │   │   │   └── settings/             # Printer (58/80mm), KOT config, sync diagnostics, backup/restore
│   │   │   ├── components/               # Design system UI primitives
│   │   │   └── lib/                      # Typed Tauri invoke wrappers & paise formatters
│   │   └── src-tauri/
│   │       ├── Cargo.toml
│   │       ├── tauri.conf.json
│   │       ├── capabilities/             # Explicit least-privilege Tauri 2 capability files
│   │       ├── migrations/               # Numbered SQLite SQL migrations (0001_init.sql, ...)
│   │       └── src/
│   │           ├── main.rs
│   │           ├── lib.rs
│   │           ├── commands/             # IPC handlers (auth, menu, billing, payments, closing, sync, backup)
│   │           ├── db/                   # rusqlite connection manager, WAL/FULL pragmas, migration runner
│   │           ├── domain/               # Money (i64 paise), GST engine, invoice invariants, Rule-46 seq
│   │           ├── auth/                 # Argon2id hashing/verification, RBAC, lockout, DPAPI secret store
│   │           ├── sync/                 # Outbox worker, exponential backoff, delta pull, ack reporter
│   │           ├── printer/              # ESC/POS 58mm/80mm + KOT renderer + Windows spooler/PDF export
│   │           └── backup/               # VACUUM INTO online backup, SHA-256, integrity verify, restore
│   ├── admin-web/                        # React + Vite Admin Web Portal
│   │   ├── package.json
│   │   ├── vite.config.ts
│   │   ├── tailwind.config.ts
│   │   └── src/
│   │       ├── app/                      # Router, auth guard, responsive admin shell
│   │       ├── features/
│   │       │   ├── dashboard/            # KPIs, Recharts trends, sync staleness warnings
│   │       │   ├── sales/                # Invoice search, breakdowns, CSV/XLSX/PDF export
│   │       │   ├── orders/               # Order & KOT history
│   │       │   ├── products/             # Products, variants, addons, combos, images, import/export
│   │       │   ├── categories/           # Category tree & sorting
│   │       │   ├── pricing/              # Price editor, scheduled prices, price history, sync ack view
│   │       │   ├── gst/                  # Tax categories/rates, HSN/SAC, GSTR-1, GSTR-3B, credit notes
│   │       │   ├── audits/               # Append-only audit log explorer & diff viewer
│   │       │   ├── employees/            # Users, roles, permissions, login/sales/refund activity
│   │       │   ├── inventory/            # Ingredients, recipes, suppliers, purchases, wastage, alerts
│   │       │   ├── expenses/             # Categories, expenses, revenue vs expense P&L estimates
│   │       │   ├── customers/            # Future loyalty module foundation (read-ready / optional)
│   │       │   ├── devices/              # Device enrollment, heartbeat, remote commands, revocation
│   │       │   ├── sync-monitor/         # Sync queue, acks, dead-letter failures
│   │       │   └── settings/             # Brand/shop/GSTIN setup, backups, app update releases
│   │       └── lib/                      # Typed fetch client, auth interceptor, export helpers
│   └── backend/                          # NestJS REST API + Scheduled Workers
│       ├── package.json
│       ├── drizzle.config.ts
│       ├── drizzle/                      # Numbered PostgreSQL SQL migrations
│       └── src/
│           ├── main.ts
│           ├── app.module.ts
│           ├── config/                   # Zod environment schema & validation
│           ├── db/                       # Drizzle schema, pool, migration & seed utilities
│           ├── common/                   # Guards, RBAC decorators, throttler, audit helpers, DTO pipes
│           ├── modules/
│           │   ├── auth/                 # JWT + refresh + device token authentication
│           │   ├── branches/             # Brand & shop configuration
│           │   ├── menu/                 # Catalogue CRUD, import/export, pricing, menu_versions
│           │   ├── sync/                 # Idempotent /push, /pull, /ack, failure handling
│           │   ├── sales/                # Orders, invoices, payments, refunds, credit notes, analytics
│           │   ├── gst/                  # Tax engine, HSN summary, GSTR-1 & GSTR-3B preparation
│           │   ├── cash-closing/         # Cash sessions & daily closing ledger
│           │   ├── inventory/            # Ingredients, recipes, suppliers, purchases, wastage
│           │   ├── expenses/             # Expenses & gross/net profit estimates
│           │   ├── employees/            # User management, roles, permissions, activity analytics
│           │   ├── audit/                # Append-only audit logging & query API
│           │   ├── devices/              # Enrollment, status, remote commands, update manifests
│           │   ├── customers/            # Future loyalty schema module (feature-flagged)
│           │   └── storage/              # S3-compatible / local image & backup artifact storage
│           └── jobs/                     # Cron jobs: scheduled prices, stale device alert, backup check
├── packages/
│   └── shared-contracts/                 # Shared TypeScript interfaces, enums, DTOs, money/tax helpers
│       ├── package.json
│       └── src/
│           ├── enums.ts
│           ├── money.ts                  # Paise & basis-point rounding spec
│           ├── sync.ts                   # Outbox event payload schemas
│           ├── api.ts                    # Shared request/response contracts
│           └── gst.ts                    # GST calculation & export DTOs
├── infra/
│   ├── docker-compose.yml                # PostgreSQL 16 + MinIO (S3) + Backend + Admin Web
│   ├── nginx/                            # HTTPS reverse proxy template
│   └── scripts/                          # PostgreSQL backup, checksum & restore scripts
├── docs/                                 # Technical & user documentation deliverables
├── PROJECT_PROGRESS.md
├── package.json
└── pnpm-workspace.yaml
```

---

## 3. Database Schema (PostgreSQL & SQLite)

### 3.1 Cross-Database Conventions
- **Primary Keys:** UUIDv7 (`UUID` in PostgreSQL, `TEXT` 36-char UUID in SQLite) generated at creation site so offline records are globally unique.
- **Multi-Branch Readiness:** Core tables carry `branch_id` (defaulting to the primary shop UUID in v1) and transactional/audit tables carry `device_id`.
- **Monetary Precision:** All currency amounts stored as 64-bit signed integers in **paise** (`*_paise`, `BIGINT` in PostgreSQL, `INTEGER` in SQLite; `₹1.00 = 100 paise`). All tax/discount percentages stored as **basis points** (`*_bps`, `INTEGER`; `5.00% = 500 bps`). Inventory quantities stored as `NUMERIC(14,4)` in PostgreSQL and `INTEGER` micro-units (`*_micros`, `1.0000 = 1,000,000`) in SQLite to prevent SQLite floating-point inaccuracy.
- **Timestamps:** ISO-8601 UTC (`TIMESTAMPTZ` in PostgreSQL, `TEXT` RFC3339 UTC in SQLite).

### 3.2 Complete Table Inventory (By Domain)

#### A. Authentication, Organization & Devices
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `branches` | Shop/brand profile, GSTIN, address, receipt header/footer | Cloud -> Shop | `id`, `brand_name`, `branch_code` (1 char e.g. `S`), `name`, `address`, `state_code`, `gstin`, `is_active` |
| `users` | Admin & Cashier accounts | Cloud -> Shop | `id`, `branch_id`, `username` (unique), `full_name`, `phone`, `password_hash` (cloud), `offline_password_hash` (Argon2id synced to active devices), `max_discount_bps`, `is_active`, `updated_at` |
| `roles` | `ADMIN`, `CASHIER` (extensible) | Cloud -> Shop | `id`, `code`, `name`, `description` |
| `permissions` | Fine-grained capabilities (`price:write`, `refund:approve`, `invoice:create`, etc.) | Cloud -> Shop | `id`, `code`, `description` |
| `role_permissions` | Role-to-permission mapping | Cloud -> Shop | `role_id`, `permission_id` |
| `user_roles` | User-to-role assignment | Cloud -> Shop | `user_id`, `role_id`, `branch_id` |
| `devices` | Registered POS terminals | Cloud <-> Shop | `id`, `branch_id`, `device_code` (1 char e.g. `1`), `device_name`, `token_hash`, `status` (`PENDING`, `ACTIVE`, `REVOKED`), `app_version`, `last_sync_at`, `last_menu_version`, `pending_upload_count` |
| `sessions` | Active auth sessions (JWT refresh in PG; local offline session in SQLite) | Local / Cloud separate | `id`, `user_id`, `device_id`, `token_hash`, `expires_at`, `revoked_at`, `created_at` |

#### B. Menu & Pricing
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `menu_versions` | Monotonic version snapshots for deterministic POS menu sync | Cloud -> Shop | `version` (PK integer), `branch_id`, `checksum_sha256`, `published_by`, `published_at` |
| `categories` | Menu categories (orderable, hierarchical optional) | Cloud -> Shop | `id`, `branch_id`, `parent_id`, `name`, `display_order`, `is_active`, `menu_version` |
| `products` | Base sellable items (no hardcoded names/prices) | Cloud -> Shop | `id`, `branch_id`, `category_id`, `sku`, `name`, `description`, `image_url`, `image_local_path`, `base_price_paise`, `tax_category_id`, `hsn_sac_code`, `is_available`, `is_active`, `is_combo`, `menu_version` |
| `product_variants` | Portion sizes / variants (Regular, Large, Half, Full) | Cloud -> Shop | `id`, `product_id`, `name`, `price_paise`, `sku_suffix`, `is_default`, `is_active` |
| `addons` | Dips, extra cheese, toppings, modifiers | Cloud -> Shop | `id`, `branch_id`, `name`, `addon_type` (`DIP`, `TOPPING`, `MODIFIER`), `price_paise`, `tax_category_id`, `is_available`, `is_active` |
| `product_addons` | Allowed add-ons per product | Cloud -> Shop | `product_id`, `addon_id`, `max_qty` |
| `combos` | Meal bundles | Cloud -> Shop | `id`, `product_id`, `bundle_price_paise`, `is_active` |
| `combo_items` | Component products/variants in a combo | Cloud -> Shop | `id`, `combo_id`, `component_product_id`, `component_variant_id`, `quantity` |
| `recipes` | Ingredient deduction mapping per product/variant | Cloud (Inventory) | `id`, `product_id`, `variant_id`, `ingredient_id`, `quantity_micros`, `unit` |
| `price_history` | Full immutable record of every price change & schedule | Cloud -> Shop (audit) | `id`, `entity_type` (`PRODUCT`, `VARIANT`, `ADDON`, `COMBO`), `entity_id`, `old_price_paise`, `new_price_paise`, `changed_by`, `reason`, `scheduled_for`, `applied_at`, `menu_version`, `created_at` |

#### C. Transactions, Invoices, Payments & Refunds
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `sequence_counters` | Atomic offline numbering (`{BRANCH}{DEV}/{FY4}/{SEQ:06d}`) | Local POS (SQLite) | `counter_key` (PK, e.g. `INV:2627`, `ORD:2627`, `KOT:2627`), `next_seq` |
| `orders` | Dine-in / Takeaway / Parcel / Delivery orders + KOT tracking | Shop -> Cloud | `id`, `branch_id`, `device_id`, `order_number`, `order_type`, `status` (`OPEN`, `IN_KITCHEN`, `COMPLETED`, `CANCELLED`), `kot_number`, `kot_status`, `notes`, `cashier_id`, `created_at`, `updated_at` |
| `order_items` | Active order line items (before/during billing) | Shop -> Cloud | `id`, `order_id`, `product_id`, `variant_id`, `quantity`, `unit_price_paise`, `addons_json`, `notes` |
| `invoices` | **Immutable financial bill header snapshot** | Shop -> Cloud | `id`, `branch_id`, `device_id`, `order_id`, `invoice_number` (unique), `financial_year`, `shop_name_snapshot`, `shop_address_snapshot`, `shop_gstin_snapshot`, `shop_state_code`, `customer_id`, `cashier_id`, `status` (`DRAFT`, `PAYMENT_PENDING`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`, `REFUNDED`), `subtotal_paise`, `discount_paise`, `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `round_off_paise`, `grand_total_paise`, `issued_at`, `cancelled_at`, `cancel_reason`, `cancelled_by` |
| `invoice_items` | **Immutable line-item & tax snapshot** (never changes on menu update) | Shop -> Cloud | `id`, `invoice_id`, `product_id`, `variant_id`, `product_name_snapshot`, `variant_name_snapshot`, `hsn_sac_snapshot`, `tax_category_snapshot`, `quantity`, `unit_price_paise`, `addons_total_paise`, `addons_snapshot_json`, `discount_paise`, `taxable_value_paise`, `cgst_rate_bps`, `cgst_amount_paise`, `sgst_rate_bps`, `sgst_amount_paise`, `igst_rate_bps`, `igst_amount_paise`, `line_total_paise` |
| `discounts` | Bill/item discounts with permission & approver tracking | Shop -> Cloud | `id`, `invoice_id`, `invoice_item_id`, `discount_type` (`PERCENT`, `FLAT`), `value_bps_or_paise`, `computed_paise`, `reason`, `applied_by`, `approved_by`, `created_at` |
| `payments` | Individual payment records (Cash, Manual UPI) | Shop -> Cloud | `id`, `invoice_id`, `branch_id`, `device_id`, `payment_method` (`CASH`, `UPI`), `amount_paise`, `tendered_paise`, `change_paise`, `reference_note`, `manual_confirmation_status` (`PENDING`, `CONFIRMED`, `VOIDED`), `confirmed_by`, `confirmed_at`, `cashier_id`, `created_at` |
| `payment_allocations` | Explicit allocation of payments (supports split & future settlements) | Shop -> Cloud | `id`, `payment_id`, `invoice_id`, `allocated_paise`, `created_at` |
| `refunds` | Authorized refunds with audit trail | Shop -> Cloud | `id`, `invoice_id`, `payment_id`, `refund_method` (`CASH`, `UPI_MANUAL`), `amount_paise`, `reason`, `requested_by`, `approved_by`, `status` (`COMPLETED`), `created_at` |
| `credit_notes` | GST-compliant credit notes tied to refunds/cancellations | Shop -> Cloud | `id`, `branch_id`, `device_id`, `credit_note_number` (<=16 chars), `original_invoice_id`, `refund_id`, `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `total_paise`, `reason`, `issued_at` |

#### D. Tax & GST
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `tax_categories` | Configurable GST classifications (e.g., Rest 5%, Beverage 18%, Exempt) | Cloud -> Shop | `id`, `branch_id`, `name`, `hsn_sac_code`, `is_tax_inclusive`, `is_active` |
| `tax_rates` | Effective-dated CGST/SGST/IGST rates (never hardcoded) | Cloud -> Shop | `id`, `tax_category_id`, `cgst_bps`, `sgst_bps`, `igst_bps`, `cess_bps`, `effective_from`, `effective_to` |
| `tax_records` | Immutable tax ledger per invoice / credit note for GST reporting | Shop -> Cloud | `id`, `branch_id`, `source_type` (`INVOICE`, `CREDIT_NOTE`), `source_id`, `supply_type` (`INTRA_STATE`, `INTER_STATE`), `hsn_sac_code`, `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `record_date` |
| `tax_periods` | Monthly GSTR-1 / GSTR-3B preparation records | Cloud Only | `id`, `branch_id`, `period_ym` (`2026-12`), `status` (`DRAFT`, `PREPARED`, `EXPORTED`), `gstr1_summary_json`, `gstr3b_summary_json`, `prepared_by`, `prepared_at` |

#### E. Inventory (Configurable)
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `ingredients` | Raw materials & stock levels | Cloud <-> Shop (delta) | `id`, `branch_id`, `name`, `unit` (`KG`, `G`, `L`, `ML`, `PCS`), `current_stock_micros`, `reorder_level_micros`, `avg_cost_paise_per_unit`, `is_active` |
| `suppliers` | Vendor directory | Cloud Only | `id`, `branch_id`, `name`, `phone`, `gstin`, `address` |
| `purchases` | Raw material purchase headers | Cloud Only | `id`, `branch_id`, `supplier_id`, `bill_number`, `purchase_date`, `total_paise`, `created_by` |
| `purchase_items` | Purchase line items updating weighted avg cost & stock | Cloud Only | `id`, `purchase_id`, `ingredient_id`, `quantity_micros`, `unit_cost_paise`, `line_total_paise` |
| `stock_movements` | Append-only ledger (`PURCHASE`, `SALE_DEDUCTION`, `ADJUSTMENT`, `WASTAGE`) | Shop -> Cloud / Cloud | `id`, `branch_id`, `ingredient_id`, `movement_type`, `quantity_delta_micros`, `reference_type`, `reference_id`, `notes`, `created_by`, `created_at` |
| `wastage_records` | Recorded spoilage / wastage | Cloud / Shop -> Cloud | `id`, `branch_id`, `ingredient_id`, `quantity_micros`, `estimated_cost_paise`, `reason`, `recorded_by`, `recorded_at` |

#### F. Accounting, Expenses & Daily Cash Closing
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `expense_categories` | Rent, Electricity, Salaries, Raw Materials, Packaging, Maintenance, Transport, Other | Cloud Only | `id`, `branch_id`, `name`, `is_system` |
| `expenses` | Daily/monthly operating expenses | Cloud Only | `id`, `branch_id`, `category_id`, `amount_paise`, `expense_date`, `vendor_name`, `payment_mode`, `notes`, `recorded_by`, `created_at` |
| `cash_sessions` | Shift/day cash drawer opening record | Shop -> Cloud | `id`, `branch_id`, `device_id`, `opened_by`, `opened_at`, `opening_cash_paise`, `status` (`OPEN`, `CLOSED`) |
| `daily_closings` | Permanent end-of-day cash & tender reconciliation report | Shop -> Cloud | `id`, `cash_session_id` (unique), `branch_id`, `device_id`, `business_date`, `total_invoices`, `cash_collections_paise`, `upi_collections_paise`, `split_payments_count`, `refunds_paise`, `discounts_paise`, `cancelled_invoices_count`, `expected_cash_paise`, `actual_cash_paise`, `cash_difference_paise`, `remarks`, `closed_by`, `closed_at` |

#### G. Audit & Synchronization
| Table | Purpose | Sync Direction | Key Columns |
| --- | --- | --- | --- |
| `audit_logs` | **Append-only** security & financial event log | Shop -> Cloud / Cloud | `id`, `branch_id`, `device_id`, `user_id`, `user_role`, `action`, `affected_table`, `affected_id`, `previous_value_json`, `new_value_json`, `reason`, `occurred_at` |
| `sync_events` | Outbox (SQLite) & Idempotent Inbox (PostgreSQL) | Shop -> Cloud | `id`, `device_id`, `sequence_no`, `idempotency_key` (unique), `aggregate_type`, `aggregate_id`, `event_type`, `payload_json`, `payload_sha256`, `status` (`PENDING`, `IN_FLIGHT`, `ACKNOWLEDGED`, `FAILED`), `retry_count`, `next_retry_at`, `created_at` |
| `sync_acknowledgements` | Confirmed server/device sync receipts | Bidirectional | `id`, `sync_event_id`, `device_id`, `ack_status` (`ACCEPTED`, `DUPLICATE_IGNORED`, `REJECTED_PERMANENT`), `server_received_at`, `notes` |
| `sync_failures` | Dead-letter / diagnostic record for unprocessable sync payloads | Both | `id`, `sync_event_id`, `device_id`, `error_code`, `error_message`, `payload_json`, `resolved_at`, `resolved_by` |
| `remote_commands` | Authenticated Admin -> POS commands (price push, user/device disable, config) | Cloud -> Shop (+ Ack) | `id`, `branch_id`, `target_device_id`, `command_type`, `payload_json`, `issued_by`, `issued_at`, `status` (`PENDING`, `DELIVERED`, `ACKNOWLEDGED`, `FAILED`), `acknowledged_at`, `ack_message` |
| `application_updates` | Signed Tauri desktop release metadata | Cloud -> Shop | `id`, `version`, `channel`, `download_url`, `sha256`, `signature`, `release_notes`, `is_mandatory`, `published_at` |

#### H. Future Customer Loyalty (Schema-Ready, Optional Module)
| Table | Purpose | Key Columns |
| --- | --- | --- |
| `customers` | Customer profile & phone identification | `id`, `branch_id`, `phone` (unique per branch), `name`, `email`, `created_at` |
| `loyalty_accounts` | Points balance & tier | `id`, `customer_id` (unique), `points_balance`, `lifetime_points`, `updated_at` |
| `loyalty_transactions` | Points earn/redeem/adjust ledger | `id`, `loyalty_account_id`, `invoice_id`, `tx_type` (`EARN`, `REDEEM`, `ADJUST`), `points_delta`, `created_at` |

### 3.3 Immutability Enforcement (SQLite & PostgreSQL)
- Triggers on `audit_logs`, `invoice_items`, `tax_records`, `credit_notes`, and `daily_closings` raise an error on any `UPDATE` or `DELETE`.
- Triggers on `invoices` and `payments` prevent modification of monetary amounts, line totals, or `invoice_number` once `status != 'DRAFT'`; only controlled state transitions (`PAID -> REFUNDED` via `refunds` / `credit_notes`) are permitted.

---

## 4. API Specifications (NestJS REST `/api/v1`)

All responses use standard JSON. Errors return:
```json
{ "statusCode": 400, "code": "VALIDATION_ERROR", "message": "...", "details": [], "requestId": "uuid" }
```

### 4.1 Authentication & Device Enrollment
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/auth/login` | Public (Rate-limited) | Admin/Cashier login -> `{ accessToken, refreshToken, user, permissions }` |
| `POST` | `/auth/refresh` | Refresh Token | Rotate refresh token |
| `POST` | `/auth/logout` | Bearer | Revoke current session + write audit log |
| `GET` | `/auth/me` | Bearer | Active user profile & permissions |
| `POST` | `/devices/enroll` | Admin Bearer | Registers a shop PC with one-time enrollment code -> issues `deviceId` + `deviceSecret` |
| `POST` | `/devices/heartbeat` | Device Auth | Lightweight online check & app version telemetry |

### 4.2 Synchronization Endpoints (Device Auth Required)
| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/sync/push` | Accepts ordered batch of up to 50 `sync_events` (`idempotency_key`, `sequence_no`, `payload`, `payload_sha256`). Validates financial invariants & RBAC origin; writes idempotently inside PostgreSQL transaction; returns per-event `{ eventId, ackStatus, errorCode? }`. |
| `GET` | `/sync/pull` | Query params: `sinceMenuVersion`, `sinceUserTimestamp`, `sinceCommandCursor`. Returns `{ latestMenuVersion, menuSnapshotOrDelta, activeUsers, taxConfig, pendingCommands, latestAppUpdate }`. |
| `POST` | `/sync/ack` | POS confirms applied `appliedMenuVersion`, executed `remoteCommandResults[]`, and local health telemetry (`pendingUploadCount`, `failedUploadCount`, `lastBackupAt`, `dbIntegrityOk`). |

### 4.3 Menu, Categories & Pricing (Admin Write, POS/Admin Read)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET/POST/PATCH` | `/categories` | Admin (`categories:write`) | Manage categories |
| `GET/POST/PATCH` | `/products` | Admin (`products:write`) | CRUD products, variants, product-addon links, combos, availability |
| `POST` | `/products/:id/image` | Admin | Upload product image to S3/object storage |
| `POST/GET` | `/products/import` / `/products/export` | Admin | Bulk CSV/JSON catalog import & export |
| `GET/POST` | `/addons` & `/combos` | Admin | Manage dips/modifiers and meal bundles |
| `POST` | `/pricing/change` | Admin (`price:write`) | Immediate price update -> saves `price_history`, `audit_logs`, increments `menu_versions`, queues `PRICE_SYNC` command |
| `POST` | `/pricing/schedule` | Admin (`price:write`) | Schedule future price change (`effectiveFrom`); activated by background cron |
| `GET` | `/pricing/history` | Admin | Audit trail of all price changes + device sync ack status |

### 4.4 Sales, Dashboard, GST & Audits (Admin Portal)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/dashboard/overview` | Admin | Sales metrics (today/yesterday/week/month/year), AOV, tenders, best/worst sellers, peak hours, expenses, estimated profit, **device sync staleness metadata** |
| `GET` | `/sales/invoices` | Admin | Search/filter invoices by date, invoice #, cashier, payment method, status |
| `GET` | `/sales/invoices/:id` | Admin | Full immutable invoice snapshot, line items, payments, refunds, credit notes |
| `POST` | `/sales/invoices/:id/refund` | Admin (`refund:approve`) | Issue authorized refund + GST credit note + audit record |
| `GET` | `/sales/reports/export` | Admin | Export daily/monthly/annual/product/category/cashier reports in `CSV`, `XLSX`, or `PDF` |
| `GET/POST/PATCH` | `/gst/tax-categories`, `/gst/tax-rates` | Admin (`tax:write`) | Configure tax classifications & effective-dated rates |
| `GET` | `/gst/reports/summary`, `/gst/reports/gstr1`, `/gst/reports/gstr3b` | Admin | Generate GSTR-1 (B2C/HSN/CDNR) & GSTR-3B return preparation summaries + CSV/JSON export (explicitly non-filing) |
| `GET` | `/audits` | Admin (`audit:read`) | Filterable append-only audit log explorer |

### 4.5 Employees, Inventory, Expenses, Devices & Settings
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET/POST/PATCH` | `/employees` | Admin (`employee:write`) | Create/edit/deactivate employees, assign roles, reset passwords, view activity/login/cashier reports |
| `GET/POST/PATCH` | `/inventory/ingredients`, `/recipes`, `/suppliers`, `/purchases`, `/wastage` | Admin | Manage stock, recipes, vendor purchases, wastage, low-stock alerts |
| `GET/POST/PATCH` | `/expenses/categories`, `/expenses`, `/analytics/profit-loss` | Admin | Expense tracking + Revenue vs Expense estimated gross/net profit |
| `GET/POST` | `/devices`, `/devices/:id/commands`, `/devices/:id/deactivate` | Admin | Monitor device last sync, pending uploads, dispatch remote commands, revoke lost device |
| `GET/POST` | `/updates`, `/backups/status` | Admin | Publish signed desktop update notices, view cloud backup status |

---

## 5. Synchronization Design

### 5.1 Outbox & Retry Lifecycle (7-Day+ Offline Guarantee)
1. **Atomic Local Write:** Every POS action writes domain tables + `sync_events` (`status = 'PENDING'`, monotonic `sequence_no`, UUIDv7 `idempotency_key`, `payload_sha256`) in one SQLite `BEGIN IMMEDIATE` transaction.
2. **Startup Recovery:** On launch (after crash or power loss), any events left in `IN_FLIGHT` reset to `PENDING`. Unclosed `orders` and active `cash_sessions` restore cleanly.
3. **Upload Worker:** Runs every 10s when online (plus immediate wake on new local commit or connectivity regain):
   - Batches up to 50 pending events in `sequence_no ASC` order.
   - Exponential backoff with jitter on transient/network/5xx errors: `5s -> 15s -> 45s -> 2m -> 5m -> 15m (cap)`.
   - **Idempotency:** Server deduplicates on `(device_id, idempotency_key)`. Re-sending an already committed batch returns `DUPLICATE_IGNORED` and marks the local outbox row `ACKNOWLEDGED` without duplicating invoices, payments, or stock deductions.
   - **Poison Isolation:** Permanent schema/business rule rejections (`REJECTED_PERMANENT`) move into `sync_failures` and raise a visible warning in both POS and Admin portal while allowing valid subsequent events to continue syncing.

### 5.2 Cloud-to-Shop Synchronization & Acknowledgements
1. Admin updates a price or menu item -> Backend increments `menu_versions` and creates a `remote_commands` entry (`MENU_SYNC`) marked `PENDING`.
2. When online, POS calls `GET /sync/pull`, downloads the complete/delta menu payload, validates checksum, and applies it inside a single SQLite transaction (**never modifying `invoices` or `invoice_items`**).
3. POS sends `POST /sync/ack` with `appliedMenuVersion` and `commandId`.
4. Only upon receiving `POST /sync/ack` does the backend update `remote_commands.status = 'ACKNOWLEDGED'` and `devices.last_menu_version`. While the shop is offline, Admin UI displays **"Pending Sync (Shop Offline)"**.

### 5.3 Conflict Rules
- **Financial & Audit Events:** POS-authoritative append-only. Cloud never alters historical shop invoices, payments, or closings.
- **Catalogue, Tax Config & User Access:** Cloud-authoritative versioned updates.
- **Inventory:** Additive/delta stock movements (`SALE_DEDUCTION` from POS, `PURCHASE`/`ADJUSTMENT` from Admin) so offline sales and cloud purchase entries compose safely without overwriting stock levels.

---

## 6. Security Model

1. **Authentication:**
   - **Online/Admin:** Argon2id password hashes, short-lived JWT access tokens (15m) + rotating HTTP-only/secure refresh tokens (7d).
   - **Offline POS:** Enrolled devices receive `offline_password_hash` (Argon2id) for active shop users. Rust verifies login locally with brute-force lockout (5 consecutive failures -> 5-minute lock + `LOGIN_FAILED` audit event).
   - **Device Auth:** One-time admin enrollment exchanges for `device_id` + 256-bit `device_secret`, stored encrypted on Windows via **Windows DPAPI** (Rust `windows-sys`) and never exposed to the React webview.
2. **RBAC & Permission Boundaries:**
   - Enforced server-side via NestJS Guards and locally in Rust IPC command handlers—never trusted to frontend UI checks.
   - **CASHIER** cannot invoke price updates, tax changes, employee changes, system settings, or unrestricted refunds/cancellations (which require **ADMIN** authorization / PIN verification + reason).
3. **Tauri 2 Hardening:**
   - Explicit minimal `capabilities/default.json`: disallow arbitrary shell execution, disallow remote HTTP origin navigation inside the POS window, restrict filesystem access strictly to app data, print spool, and user-chosen backup/export directories.
4. **Input Validation, Rate Limiting & Transport:**
   - Strict NestJS DTO validation (`whitelist: true, forbidNonWhitelisted: true`), `@nestjs/throttler` rate limiting on auth/sync/API endpoints, HTTPS/TLS enforced in production.
5. **Payment Restrictions:**
   - Zero third-party payment SDKs, zero card/PIN storage, zero payment gateway webhooks.
6. **Signed Desktop Updates & Backup Protection:**
   - Tauri updater signature verification (Ed25519 public key bundled in binary); local SQLite backups verified via `PRAGMA integrity_check` + SHA-256 checksums.

---

## 7. UI Screen Specifications

### 7.1 Desktop POS (Tauri 2 — Speed-First Restaurant UI)
- **Screen 1: Login & Shift Opening:** Fast employee selection / username + password/PIN, offline mode indicator, mandatory opening float prompt (`cash_sessions`) before first cash sale if no shift is open.
- **Screen 2: Billing (Default Home):**
  - *Left Pane:* Category list + search bar (`F2`) + Order Type tabs (`Dine-In`, `Takeaway`, `Parcel`, `Delivery`).
  - *Center Pane:* High-contrast product grid (image, name, tax-inclusive/base price, availability badge; clicking product with variants/addons opens fast selector overlay, otherwise 1-tap add).
  - *Right Pane:* Active cart (qty `+/-`, addon chips, item notes, discount control with permission check, subtotal, GST CGST/SGST breakdown, round-off, grand total, **Pay & Generate Invoice** button).
  - *Payment Modal:* Tabs for **Cash** (tendered amount quick keys + exact change calculation), **UPI (Static QR)** (reminds cashier to verify external payment box + optional txn reference + mandatory "Confirm Payment Received in Box" checkbox), and **Split Payment** (live remaining balance until allocated total == grand total).
  - *Bottom Status Bar:* Cashier name & role | Active Order # | Online/Offline badge | Sync Queue (`Pending: N | Failed: M`) | Last Sync Timestamp | Menu Version.
- **Screen 3: Orders & KOT:** Open/kitchen/completed orders, configurable "Send KOT / Print KOT" toggle, special instructions, preparation status toggles.
- **Screen 4: Invoices:** Filterable local invoice list, immutable snapshot detail modal, 58mm/80mm thermal reprint (logged to `audit_logs` as `RECEIPT_REPRINT`), Admin-authorized refund/cancellation flow.
- **Screen 5: Payments:** Read-only payment ledger showing Cash/UPI/Split allocations, confirmation timestamps, and voided/refunded entries.
- **Screen 6: Daily Closing:** Summary of total invoices, Cash vs UPI collections, split payments, discounts, refunds, cancelled bills, expected cash (`Opening + Cash Sales - Cash Refunds`), actual counted cash input, variance calculation, remarks, and permanent closing submission.
- **Screen 7: Settings (Role-Scoped):** Printer width (`58mm`/`80mm`), Windows printer selection, KOT enable/disable, sync diagnostics ("Sync Now", outbox view), local backup creation/verification/restore (Admin).

### 7.2 Admin Web Portal (React + Vite + Recharts)
Clean, high-trust business operations shell with **Sync Staleness Banner** showing shop online status, last sync timestamp, and pending items:
1. **Dashboard:** Today/Yesterday/Week/Month/Year sales cards, AOV, discounts, refunds, Cash vs UPI split, Recharts sales trend & category/peak-hour charts, best/lowest-selling items, daily closing status, expenses & estimated profit (clearly labeled as *Estimated*), device sync widget.
2. **Sales:** Multi-filter invoice search, line-item & payment drill-down, product/category/cashier/payment sales breakdowns, CSV/XLSX/PDF exports.
3. **Orders:** Synchronized order & KOT log.
4. **Products:** Dynamic catalog CRUD, variants, portion sizes, add-ons/dips, meal combos, image uploader, availability toggle, CSV/JSON import/export.
5. **Categories:** Category ordering and management.
6. **Pricing:** Immediate & scheduled price editor, full price change history, per-device delivery/acknowledgement status (`Pending` vs `Acknowledged`).
7. **GST Reports:** Tax categories/rates setup, HSN/SAC table, invoice-wise GST register, credit notes, GSTR-1 & GSTR-3B preparation views + export (with non-filing notice).
8. **Financial Audits:** Immutable chronological audit log with filters (user, action, entity, device) and before/after JSON diff inspector.
9. **Employees:** Account CRUD, RBAC role & discount limit assignment, deactivation (propagates via sync), login history, cashier performance & refund/discount/cancel metrics.
10. **Inventory:** Ingredients, stock levels, low-stock alerts, suppliers, purchases, wastage logging, configurable recipe builder per product/variant.
11. **Expenses:** Expense categories, ledger entry, Revenue vs Expense & Gross/Net profit estimates.
12. **Customers:** Future loyalty foundation view (optional module status + customer/points schema view when enabled).
13. **Devices:** Terminal enrollment codes, live heartbeat, app version, remote commands (config update, menu refresh, disable device/user) with execution confirmation tracking.
14. **Synchronization:** Sync health, event throughput, failed/dead-letter queue inspection.
15. **Settings:** Brand/Shop/GSTIN/State code configuration, receipt header/footer, backup status & retention policy, desktop app update publishing.

---

## 8. Phased Development Plan & Verification Gates

| Phase | Scope | Verification Gate |
| --- | --- | --- |
| **Phase 1** | Repository audit, architecture, schemas, APIs, sync, security, UI specs, `PROJECT_PROGRESS.md` | **Current Phase — Awaiting User Validation** |
| **Phase 2** | Monorepo init, `shared-contracts`, DB migration skeletons, Tauri 2 + Admin Web shells, Design System, Login & Navigation layouts | Apps build and launch (`pnpm build`, `cargo check`), layouts & navigation verified |
| **Phase 3** | SQLite schema/triggers, Rust Auth/RBAC, Dynamic Menu, Cart, GST Engine, Orders/KOT, Cash/Manual UPI/Split Payments, Invoices, 58/80mm Receipt Printing | Rust unit & integration tests pass for GST rounding, split payment math, invoice immutability, offline login |
| **Phase 4** | NestJS Sync API (`/push`, `/pull`, `/ack`), Rust Outbox Worker, Exponential Backoff, Menu Versioning, Price Sync Ack, Device Enrollment & Revocation | 7-day offline batch test, crash-mid-sync recovery test, zero duplicate invoices verified |
| **Phase 5** | Admin Portal core: Dashboard, Pricing (immediate/scheduled + ack), Sales & Exports, GST (GSTR-1/3B prep), Financial Audits, Employees, Devices | E2E API + UI integration tests; unauthorized cashier action security tests pass |
| **Phase 6** | Inventory & Recipe Auto-Deduction, Expenses & P&L Estimates, Daily Cash Closing Workflow, Future Loyalty Foundations | Cash closing variance math, recipe stock deduction & expense P&L tests pass |
| **Phase 7** | Full Definition-of-Done E2E test suite, Windows DPAPI/backup/restore drills, Tauri Windows installer (`.msi`/`.exe`), full documentation suite (manuals, deployment, GST, recovery) | All automated billing, payment, offline, security & reconciliation tests pass; clean release build |
