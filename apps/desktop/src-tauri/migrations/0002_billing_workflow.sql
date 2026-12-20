-- ==============================================================================
-- 0002_billing_workflow.sql
-- Removes KOT columns from orders and updates Order & Invoice status checks to:
-- WAITING / PAID / COMPLETED (+ CANCELLED / REFUNDED for history/auditing).
-- Caller disables PRAGMA foreign_keys before running and re-enables/checks after.
-- ==============================================================================

-- Drop triggers protecting invoices while rebuilding table schema
DROP TRIGGER IF EXISTS trg_sqlite_invoices_no_delete;
DROP TRIGGER IF EXISTS trg_sqlite_invoices_protect_amounts;

-- 1. Rebuild orders without KOT columns and map OPEN/IN_KITCHEN -> WAITING
CREATE TABLE orders_new (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  order_number TEXT NOT NULL UNIQUE,
  order_type TEXT NOT NULL CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'PARCEL', 'DELIVERY')),
  status TEXT NOT NULL CHECK (status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED')),
  notes TEXT,
  cashier_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO orders_new (
  id, branch_id, device_id, order_number, order_type, status, notes, cashier_id, created_at, updated_at
)
SELECT
  id,
  branch_id,
  device_id,
  order_number,
  order_type,
  CASE
    WHEN status IN ('OPEN', 'IN_KITCHEN') THEN 'WAITING'
    WHEN status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED') THEN status
    ELSE 'WAITING'
  END,
  notes,
  cashier_id,
  created_at,
  updated_at
FROM orders;

DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;

-- 2. Rebuild invoices with WAITING / PAID / COMPLETED / CANCELLED / REFUNDED
CREATE TABLE invoices_new (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  invoice_number TEXT NOT NULL UNIQUE,
  financial_year TEXT NOT NULL,
  shop_name_snapshot TEXT NOT NULL,
  shop_address_snapshot TEXT NOT NULL,
  shop_gstin_snapshot TEXT,
  shop_state_code TEXT NOT NULL,
  supply_type TEXT NOT NULL DEFAULT 'INTRA_STATE',
  customer_id TEXT,
  cashier_id TEXT NOT NULL,
  cashier_name_snapshot TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED', 'REFUNDED')),
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  taxable_paise INTEGER NOT NULL CHECK (taxable_paise >= 0),
  cgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
  sgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
  igst_paise INTEGER NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  grand_total_paise INTEGER NOT NULL CHECK (grand_total_paise >= 0),
  issued_at TEXT NOT NULL,
  cancelled_at TEXT,
  cancel_reason TEXT,
  cancelled_by TEXT
);

INSERT INTO invoices_new (
  id, branch_id, device_id, order_id, invoice_number, financial_year,
  shop_name_snapshot, shop_address_snapshot, shop_gstin_snapshot, shop_state_code,
  supply_type, customer_id, cashier_id, cashier_name_snapshot, status,
  subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise,
  igst_paise, round_off_paise, grand_total_paise, issued_at,
  cancelled_at, cancel_reason, cancelled_by
)
SELECT
  id, branch_id, device_id, order_id, invoice_number, financial_year,
  shop_name_snapshot, shop_address_snapshot, shop_gstin_snapshot, shop_state_code,
  supply_type, customer_id, cashier_id, cashier_name_snapshot,
  CASE
    WHEN status IN ('DRAFT', 'PAYMENT_PENDING', 'PARTIALLY_PAID') THEN 'WAITING'
    WHEN status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED', 'REFUNDED') THEN status
    ELSE 'WAITING'
  END,
  subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise,
  igst_paise, round_off_paise, grand_total_paise, issued_at,
  cancelled_at, cancel_reason, cancelled_by
FROM invoices;

DROP TABLE invoices;
ALTER TABLE invoices_new RENAME TO invoices;
CREATE INDEX IF NOT EXISTS idx_local_invoices_issued ON invoices(issued_at DESC);

-- Recreate immutability triggers on invoices
CREATE TRIGGER IF NOT EXISTS trg_sqlite_invoices_no_delete
BEFORE DELETE ON invoices
BEGIN
  SELECT RAISE(ABORT, 'invoices cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_invoices_protect_amounts
BEFORE UPDATE ON invoices
WHEN OLD.invoice_number != NEW.invoice_number
  OR OLD.subtotal_paise != NEW.subtotal_paise
  OR OLD.discount_paise != NEW.discount_paise
  OR OLD.taxable_paise != NEW.taxable_paise
  OR OLD.cgst_paise != NEW.cgst_paise
  OR OLD.sgst_paise != NEW.sgst_paise
  OR OLD.igst_paise != NEW.igst_paise
  OR OLD.grand_total_paise != NEW.grand_total_paise
  OR OLD.issued_at != NEW.issued_at
BEGIN
  SELECT RAISE(ABORT, 'invoice financial snapshot fields are immutable');
END;
