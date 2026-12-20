-- ==============================================================================
-- BANGIN' POS LOCAL SQLITE SCHEMA (0001_local_pos.sql)
-- WAL mode + synchronous=FULL + foreign_keys=ON enforced by Rust DB initializer.
-- Monetary amounts: INTEGER paise (1 INR = 100 paise)
-- Rates: INTEGER basis points (1% = 100 bps)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS local_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sequence_counters (
  counter_key TEXT PRIMARY KEY,
  next_seq INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  brand_name TEXT NOT NULL,
  branch_code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  state_code TEXT NOT NULL DEFAULT '33',
  gstin TEXT,
  receipt_header TEXT,
  receipt_footer TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CASHIER')),
  permissions_json TEXT NOT NULL DEFAULT '[]',
  offline_password_hash TEXT NOT NULL,
  max_discount_bps INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  username TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  max_discount_bps INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS menu_versions (
  version INTEGER PRIMARY KEY,
  checksum_sha256 TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tax_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hsn_sac_code TEXT NOT NULL,
  is_tax_inclusive INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  cgst_bps INTEGER NOT NULL DEFAULT 0,
  sgst_bps INTEGER NOT NULL DEFAULT 0,
  igst_bps INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id),
  sku TEXT,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  base_price_paise INTEGER NOT NULL CHECK (base_price_paise >= 0),
  tax_category_id TEXT NOT NULL REFERENCES tax_categories(id),
  hsn_sac_code TEXT NOT NULL,
  food_type TEXT NOT NULL DEFAULT 'NON_VEG',
  is_available INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_combo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  sku_suffix TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS addons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  addon_type TEXT NOT NULL DEFAULT 'DIP',
  price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
  tax_category_id TEXT NOT NULL REFERENCES tax_categories(id),
  is_available INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS product_addons (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  addon_id TEXT NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, addon_id)
);

CREATE TABLE IF NOT EXISTS combos (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
  bundle_price_paise INTEGER NOT NULL CHECK (bundle_price_paise >= 0),
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS combo_items (
  id TEXT PRIMARY KEY,
  combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  component_product_id TEXT NOT NULL,
  component_variant_id TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);

-- ==============================================================================
-- ORDERS, INVOICES, PAYMENTS, REFUNDS, CASH SESSIONS (POS-AUTHORITATIVE)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  order_number TEXT NOT NULL UNIQUE,
  order_type TEXT NOT NULL CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'PARCEL', 'DELIVERY')),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'IN_KITCHEN', 'COMPLETED', 'CANCELLED')),
  kot_number TEXT,
  kot_status TEXT NOT NULL DEFAULT 'NOT_SENT' CHECK (kot_status IN ('NOT_SENT', 'PENDING', 'PREPARING', 'READY', 'SERVED')),
  notes TEXT,
  cashier_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  product_name TEXT NOT NULL,
  variant_name TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  addons_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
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
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PAYMENT_PENDING', 'PARTIALLY_PAID', 'PAID', 'CANCELLED', 'REFUNDED')),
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

CREATE INDEX IF NOT EXISTS idx_local_invoices_issued ON invoices(issued_at DESC);

CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  product_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT,
  hsn_sac_snapshot TEXT NOT NULL,
  tax_category_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  addons_total_paise INTEGER NOT NULL DEFAULT 0 CHECK (addons_total_paise >= 0),
  addons_snapshot_json TEXT NOT NULL DEFAULT '[]',
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  taxable_value_paise INTEGER NOT NULL CHECK (taxable_value_paise >= 0),
  cgst_rate_bps INTEGER NOT NULL DEFAULT 0,
  cgst_amount_paise INTEGER NOT NULL DEFAULT 0,
  sgst_rate_bps INTEGER NOT NULL DEFAULT 0,
  sgst_amount_paise INTEGER NOT NULL DEFAULT 0,
  igst_rate_bps INTEGER NOT NULL DEFAULT 0,
  igst_amount_paise INTEGER NOT NULL DEFAULT 0,
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'UPI')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  tendered_paise INTEGER NOT NULL CHECK (tendered_paise >= 0),
  change_paise INTEGER NOT NULL DEFAULT 0 CHECK (change_paise >= 0),
  reference_note TEXT,
  manual_confirmation_status TEXT NOT NULL CHECK (manual_confirmation_status IN ('PENDING', 'CONFIRMED', 'VOIDED')),
  confirmed_by TEXT,
  confirmed_at TEXT,
  cashier_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  allocated_paise INTEGER NOT NULL CHECK (allocated_paise > 0),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  payment_id TEXT,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('CASH', 'UPI_MANUAL')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_notes (
  id TEXT PRIMARY KEY,
  credit_note_number TEXT NOT NULL UNIQUE,
  original_invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  refund_id TEXT NOT NULL REFERENCES refunds(id) ON DELETE RESTRICT,
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  issued_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  opened_by TEXT NOT NULL,
  opened_by_name TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  opening_cash_paise INTEGER NOT NULL CHECK (opening_cash_paise >= 0),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED'))
);

CREATE TABLE IF NOT EXISTS daily_closings (
  id TEXT PRIMARY KEY,
  cash_session_id TEXT NOT NULL UNIQUE REFERENCES cash_sessions(id),
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  total_invoices INTEGER NOT NULL,
  cash_collections_paise INTEGER NOT NULL,
  upi_collections_paise INTEGER NOT NULL,
  split_payments_count INTEGER NOT NULL DEFAULT 0,
  refunds_paise INTEGER NOT NULL DEFAULT 0,
  discounts_paise INTEGER NOT NULL DEFAULT 0,
  cancelled_invoices_count INTEGER NOT NULL DEFAULT 0,
  expected_cash_paise INTEGER NOT NULL,
  actual_cash_paise INTEGER NOT NULL,
  cash_difference_paise INTEGER NOT NULL,
  remarks TEXT,
  closed_by TEXT NOT NULL,
  closed_by_name TEXT NOT NULL,
  closed_at TEXT NOT NULL
);

-- ==============================================================================
-- APPEND-ONLY AUDIT LOGS & TRANSACTIONAL OUTBOX
-- ==============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  user_id TEXT,
  user_role TEXT NOT NULL,
  action TEXT NOT NULL,
  affected_table TEXT NOT NULL,
  affected_id TEXT NOT NULL,
  previous_value_json TEXT,
  new_value_json TEXT,
  reason TEXT,
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  sequence_no INTEGER NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_FLIGHT', 'ACKNOWLEDGED', 'FAILED')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_events_status ON sync_events(status, sequence_no);

CREATE TABLE IF NOT EXISTS sync_acknowledgements (
  id TEXT PRIMARY KEY,
  sync_event_id TEXT NOT NULL,
  ack_status TEXT NOT NULL,
  server_received_at TEXT NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS sync_failures (
  id TEXT PRIMARY KEY,
  sync_event_id TEXT NOT NULL,
  error_code TEXT NOT NULL,
  error_message TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_history (
  id TEXT PRIMARY KEY,
  file_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  verified_ok INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- ==============================================================================
-- SQLITE ENGINE-LEVEL IMMUTABILITY TRIGGERS
-- ==============================================================================

CREATE TRIGGER IF NOT EXISTS trg_sqlite_audit_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_audit_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_invoice_items_no_update
BEFORE UPDATE ON invoice_items
BEGIN
  SELECT RAISE(ABORT, 'invoice_items snapshot cannot be modified');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_invoice_items_no_delete
BEFORE DELETE ON invoice_items
BEGIN
  SELECT RAISE(ABORT, 'invoice_items snapshot cannot be deleted');
END;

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

CREATE TRIGGER IF NOT EXISTS trg_sqlite_payments_no_delete
BEFORE DELETE ON payments
BEGIN
  SELECT RAISE(ABORT, 'payments cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_daily_closings_no_update
BEFORE UPDATE ON daily_closings
BEGIN
  SELECT RAISE(ABORT, 'daily_closings report is permanent');
END;

CREATE TRIGGER IF NOT EXISTS trg_sqlite_daily_closings_no_delete
BEFORE DELETE ON daily_closings
BEGIN
  SELECT RAISE(ABORT, 'daily_closings report cannot be deleted');
END;
