# Database Design & Migrations

## 1. Storage Engines
- **Cloud Master (PostgreSQL 16+):** Managed via Drizzle ORM + pure SQL migrations in [0001_initial_schema.sql](file:///c:/Users/prasa/bangin/apps/backend/drizzle/0001_initial_schema.sql).
- **Shop Local Store (SQLite 3 via `rusqlite` bundled):** Configured with `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = FULL`, `PRAGMA foreign_keys = ON`, and `PRAGMA busy_timeout = 5000`. Migration in [0001_local_pos.sql](file:///c:/Users/prasa/bangin/apps/desktop/src-tauri/migrations/0001_local_pos.sql).

## 2. Precision & Identifier Standards
- **Primary Keys:** UUIDv7 (`UUID` in PostgreSQL, `TEXT` in SQLite) generated at creation site so offline POS terminals never collide.
- **Currency (`*_paise`):** 64-bit signed integer minor units (`BIGINT` in PG, `INTEGER` in SQLite; `₹180.00` = `18000`). Eliminates IEEE-754 floating-point drift.
- **Tax & Discount Rates (`*_bps`):** Integer basis points (`2.50%` = `250`, `5.00%` = `500`).
- **Inventory Quantities:** `NUMERIC(14,4)` in PostgreSQL.
- **GST Rule-46 Invoice Serials:** `{BRANCH_CODE}{DEVICE_CODE}/{FY4}/{SEQ:06d}` (e.g. `S1/2627/000001`, 14 characters <= 16-char GST Rule 46 limit), backed by atomic `sequence_counters` inside SQLite `BEGIN IMMEDIATE` transactions.

## 3. Domain Relationships

```mermaid
erDiagram
    branches ||--o{ users : employs
    branches ||--o{ devices : operates
    branches ||--o{ categories : organizes
    branches ||--o{ products : sells
    branches ||--o{ tax_categories : defines
    tax_categories ||--o{ tax_rates : schedules
    tax_categories ||--o{ products : classifies
    categories ||--o{ products : contains
    products ||--o{ product_variants : has
    products ||--o{ product_addons : allows
    addons ||--o{ product_addons : linked
    products ||--o| combos : bundles
    combos ||--o{ combo_items : comprises

    orders ||--o{ order_items : contains
    orders ||--o{ invoices : bills
    invoices ||--o{ invoice_items : snapshots
    invoices ||--o{ payments : settled_by
    payments ||--o{ payment_allocations : allocates
    invoices ||--o{ refunds : refunded_via
    refunds ||--o| credit_notes : issues

    ingredients ||--o{ recipes : consumed_in
    products ||--o{ recipes : deducts
    suppliers ||--o{ purchases : supplies
    purchases ||--o{ purchase_items : lines
    ingredients ||--o{ stock_movements : tracks

    cash_sessions ||--o| daily_closings : closes
    expense_categories ||--o{ expenses : classifies
    customers ||--o| loyalty_accounts : holds
    loyalty_accounts ||--o{ loyalty_transactions : records
```

## 4. Immutability & Financial History Protection
Both PostgreSQL (`0001_initial_schema.sql`) and SQLite (`0001_local_pos.sql`) install engine-level `BEFORE UPDATE` / `BEFORE DELETE` triggers:
- **Append-only tables (zero updates or deletes permitted):** `audit_logs`, `invoice_items`, `tax_records`, `credit_notes`, `daily_closings`.
- **Snapshot-protected headers (`invoices`, `payments`):** Deletes are blocked; updates to `invoice_number`, totals, tax values, `issued_at`, `amount_paise`, or `payment_method` raise database exceptions. Only valid lifecycle transitions (e.g., `PAID -> REFUNDED` via authorized refund, `PENDING -> CONFIRMED`) are permitted.
- **Historical Isolation:** Updating `products.base_price_paise` or `product_variants.price_paise` NEVER alters existing `invoice_items`, because every line item stores `product_name_snapshot`, `variant_name_snapshot`, `unit_price_paise`, `hsn_sac_snapshot`, and exact CGST/SGST/IGST snapshots at invoice issuance.
