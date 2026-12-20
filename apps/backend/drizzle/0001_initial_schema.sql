-- ==============================================================================
-- BANGIN' RESTAURANT BILLING & BUSINESS MANAGEMENT SYSTEM
-- PostgreSQL Initial Normalized Schema (0001_initial_schema.sql)
-- Monetary values: BIGINT paise (1 INR = 100 paise)
-- Rates: INTEGER basis points (1% = 100 bps)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY,
  brand_name TEXT NOT NULL,
  branch_code VARCHAR(4) NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  state_code VARCHAR(4) NOT NULL DEFAULT '33',
  gstin VARCHAR(20),
  receipt_header TEXT,
  receipt_footer TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 1. AUTHENTICATION, RBAC & DEVICES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id UUID PRIMARY KEY,
  code VARCHAR(80) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  username VARCHAR(64) NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  phone VARCHAR(32),
  password_hash TEXT NOT NULL,
  offline_password_hash TEXT NOT NULL,
  max_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (max_discount_bps >= 0 AND max_discount_bps <= 10000),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role_id, branch_id)
);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_code VARCHAR(4) NOT NULL,
  device_name TEXT NOT NULL,
  enrollment_code_hash TEXT,
  enrollment_expires_at TIMESTAMPTZ,
  device_token_hash TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  app_version TEXT NOT NULL DEFAULT '1.0.0',
  last_sync_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  last_menu_version INTEGER NOT NULL DEFAULT 0,
  pending_upload_count INTEGER NOT NULL DEFAULT 0,
  failed_upload_count INTEGER NOT NULL DEFAULT 0,
  last_backup_at TIMESTAMPTZ,
  db_integrity_ok BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, device_code)
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  refresh_token_hash TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

-- ==============================================================================
-- 2. TAX & GST CONFIGURATION
-- ==============================================================================

CREATE TABLE IF NOT EXISTS tax_categories (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  hsn_sac_code VARCHAR(16) NOT NULL,
  is_tax_inclusive BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tax_rates (
  id UUID PRIMARY KEY,
  tax_category_id UUID NOT NULL REFERENCES tax_categories(id) ON DELETE CASCADE,
  cgst_bps INTEGER NOT NULL CHECK (cgst_bps >= 0),
  sgst_bps INTEGER NOT NULL CHECK (sgst_bps >= 0),
  igst_bps INTEGER NOT NULL CHECK (igst_bps >= 0),
  cess_bps INTEGER NOT NULL DEFAULT 0 CHECK (cess_bps >= 0),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_rates_category ON tax_rates(tax_category_id, effective_from DESC);

-- ==============================================================================
-- 3. MENU, PRICING & INVENTORY FOUNDATION
-- ==============================================================================

CREATE TABLE IF NOT EXISTS menu_versions (
  version INTEGER PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  checksum_sha256 VARCHAR(64) NOT NULL,
  published_by UUID REFERENCES users(id),
  notes TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  parent_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  menu_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  category_id UUID NOT NULL REFERENCES categories(id),
  sku VARCHAR(64),
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  base_price_paise BIGINT NOT NULL CHECK (base_price_paise >= 0),
  tax_category_id UUID NOT NULL REFERENCES tax_categories(id),
  hsn_sac_code VARCHAR(16) NOT NULL,
  food_type VARCHAR(24) NOT NULL DEFAULT 'NON_VEG' CHECK (food_type IN ('VEG', 'NON_VEG', 'EGGETARIAN', 'BEVERAGE')),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_combo BOOLEAN NOT NULL DEFAULT FALSE,
  menu_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_branch_cat ON products(branch_id, category_id);

CREATE TABLE IF NOT EXISTS product_variants (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
  sku_suffix VARCHAR(32),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS addons (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  addon_type VARCHAR(24) NOT NULL DEFAULT 'DIP' CHECK (addon_type IN ('DIP', 'TOPPING', 'MODIFIER')),
  price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
  tax_category_id UUID NOT NULL REFERENCES tax_categories(id),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_addons (
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  addon_id UUID NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  max_qty INTEGER NOT NULL DEFAULT 5 CHECK (max_qty > 0),
  PRIMARY KEY (product_id, addon_id)
);

CREATE TABLE IF NOT EXISTS combos (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
  bundle_price_paise BIGINT NOT NULL CHECK (bundle_price_paise >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS combo_items (
  id UUID PRIMARY KEY,
  combo_id UUID NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  component_product_id UUID NOT NULL REFERENCES products(id),
  component_variant_id UUID REFERENCES product_variants(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS price_history (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  entity_type VARCHAR(24) NOT NULL CHECK (entity_type IN ('PRODUCT', 'VARIANT', 'ADDON', 'COMBO')),
  entity_id UUID NOT NULL,
  entity_name_snapshot TEXT NOT NULL,
  old_price_paise BIGINT NOT NULL CHECK (old_price_paise >= 0),
  new_price_paise BIGINT NOT NULL CHECK (new_price_paise >= 0),
  changed_by UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL DEFAULT '',
  scheduled_for TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('SCHEDULED', 'APPLIED', 'CANCELLED')),
  menu_version INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_price_history_scheduled ON price_history(status, scheduled_for);

-- ==============================================================================
-- 4. INVENTORY & RECIPES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ingredients (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  unit VARCHAR(16) NOT NULL CHECK (unit IN ('KG', 'G', 'L', 'ML', 'PCS')),
  current_stock NUMERIC(14, 4) NOT NULL DEFAULT 0,
  reorder_level NUMERIC(14, 4) NOT NULL DEFAULT 0,
  avg_cost_paise_per_unit BIGINT NOT NULL DEFAULT 0 CHECK (avg_cost_paise_per_unit >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recipes (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES product_variants(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity_per_sale NUMERIC(14, 4) NOT NULL CHECK (quantity_per_sale > 0),
  unit VARCHAR(16) NOT NULL CHECK (unit IN ('KG', 'G', 'L', 'ML', 'PCS')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  phone VARCHAR(32),
  gstin VARCHAR(20),
  address TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  supplier_id UUID NOT NULL REFERENCES suppliers(id),
  bill_number TEXT NOT NULL,
  purchase_date DATE NOT NULL,
  total_paise BIGINT NOT NULL CHECK (total_paise >= 0),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id UUID PRIMARY KEY,
  purchase_id UUID NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES ingredients(id),
  quantity NUMERIC(14, 4) NOT NULL CHECK (quantity > 0),
  unit_cost_paise BIGINT NOT NULL CHECK (unit_cost_paise >= 0),
  line_total_paise BIGINT NOT NULL CHECK (line_total_paise >= 0)
);

CREATE TABLE IF NOT EXISTS wastage_records (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  ingredient_id UUID NOT NULL REFERENCES ingredients(id),
  quantity NUMERIC(14, 4) NOT NULL CHECK (quantity > 0),
  estimated_cost_paise BIGINT NOT NULL DEFAULT 0 CHECK (estimated_cost_paise >= 0),
  reason TEXT NOT NULL,
  recorded_by UUID NOT NULL REFERENCES users(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  ingredient_id UUID NOT NULL REFERENCES ingredients(id),
  movement_type VARCHAR(24) NOT NULL CHECK (movement_type IN ('OPENING', 'PURCHASE', 'SALE_DEDUCTION', 'ADJUSTMENT', 'WASTAGE')),
  quantity_delta NUMERIC(14, 4) NOT NULL,
  reference_type VARCHAR(40),
  reference_id UUID,
  notes TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_ing ON stock_movements(ingredient_id, created_at DESC);

-- ==============================================================================
-- 5. FUTURE CUSTOMER LOYALTY (SCHEMA READY, OPTIONAL)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  phone VARCHAR(24) NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, phone)
);

CREATE TABLE IF NOT EXISTS loyalty_accounts (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  lifetime_points INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_points >= 0),
  tier VARCHAR(32) NOT NULL DEFAULT 'STANDARD',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id UUID PRIMARY KEY,
  loyalty_account_id UUID NOT NULL REFERENCES loyalty_accounts(id) ON DELETE CASCADE,
  invoice_id UUID,
  tx_type VARCHAR(16) NOT NULL CHECK (tx_type IN ('EARN', 'REDEEM', 'ADJUST')),
  points_delta INTEGER NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 6. TRANSACTIONS: ORDERS, INVOICES, PAYMENTS, REFUNDS, CREDIT NOTES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  order_number VARCHAR(32) NOT NULL UNIQUE,
  order_type VARCHAR(24) NOT NULL CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'PARCEL', 'DELIVERY')),
  status VARCHAR(24) NOT NULL CHECK (status IN ('OPEN', 'IN_KITCHEN', 'COMPLETED', 'CANCELLED')),
  kot_number VARCHAR(32),
  kot_status VARCHAR(24) NOT NULL DEFAULT 'NOT_SENT' CHECK (kot_status IN ('NOT_SENT', 'PENDING', 'PREPARING', 'READY', 'SERVED')),
  notes TEXT,
  cashier_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id),
  variant_id UUID REFERENCES product_variants(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  addons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  order_id UUID NOT NULL REFERENCES orders(id),
  invoice_number VARCHAR(16) NOT NULL UNIQUE,
  financial_year VARCHAR(8) NOT NULL,
  shop_name_snapshot TEXT NOT NULL,
  shop_address_snapshot TEXT NOT NULL,
  shop_gstin_snapshot VARCHAR(20),
  shop_state_code VARCHAR(4) NOT NULL,
  supply_type VARCHAR(16) NOT NULL DEFAULT 'INTRA_STATE' CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE')),
  customer_id UUID REFERENCES customers(id),
  cashier_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(24) NOT NULL CHECK (status IN ('DRAFT', 'PAYMENT_PENDING', 'PARTIALLY_PAID', 'PAID', 'CANCELLED', 'REFUNDED')),
  subtotal_paise BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  taxable_paise BIGINT NOT NULL CHECK (taxable_paise >= 0),
  cgst_paise BIGINT NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
  sgst_paise BIGINT NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
  igst_paise BIGINT NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
  round_off_paise BIGINT NOT NULL DEFAULT 0,
  grand_total_paise BIGINT NOT NULL CHECK (grand_total_paise >= 0),
  issued_at TIMESTAMPTZ NOT NULL,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  cancelled_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_branch_issued ON invoices(branch_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_cashier ON invoices(cashier_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS invoice_items (
  id UUID PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id),
  variant_id UUID REFERENCES product_variants(id),
  product_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT,
  hsn_sac_snapshot VARCHAR(16) NOT NULL,
  tax_category_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  addons_total_paise BIGINT NOT NULL DEFAULT 0 CHECK (addons_total_paise >= 0),
  addons_snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  discount_paise BIGINT NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  taxable_value_paise BIGINT NOT NULL CHECK (taxable_value_paise >= 0),
  cgst_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (cgst_rate_bps >= 0),
  cgst_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (cgst_amount_paise >= 0),
  sgst_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (sgst_rate_bps >= 0),
  sgst_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (sgst_amount_paise >= 0),
  igst_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (igst_rate_bps >= 0),
  igst_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (igst_amount_paise >= 0),
  line_total_paise BIGINT NOT NULL CHECK (line_total_paise >= 0)
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS discounts (
  id UUID PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  invoice_item_id UUID REFERENCES invoice_items(id) ON DELETE RESTRICT,
  discount_type VARCHAR(16) NOT NULL CHECK (discount_type IN ('PERCENT', 'FLAT')),
  value_bps_or_paise BIGINT NOT NULL CHECK (value_bps_or_paise >= 0),
  computed_paise BIGINT NOT NULL CHECK (computed_paise >= 0),
  reason TEXT NOT NULL DEFAULT '',
  applied_by UUID NOT NULL REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  payment_method VARCHAR(16) NOT NULL CHECK (payment_method IN ('CASH', 'UPI')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  tendered_paise BIGINT NOT NULL CHECK (tendered_paise >= 0),
  change_paise BIGINT NOT NULL DEFAULT 0 CHECK (change_paise >= 0),
  reference_note TEXT,
  manual_confirmation_status VARCHAR(24) NOT NULL CHECK (manual_confirmation_status IN ('PENDING', 'CONFIRMED', 'VOIDED')),
  confirmed_by UUID REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  cashier_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  allocated_paise BIGINT NOT NULL CHECK (allocated_paise > 0),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID REFERENCES devices(id),
  refund_method VARCHAR(24) NOT NULL CHECK (refund_method IN ('CASH', 'UPI_MANUAL')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  requested_by UUID NOT NULL REFERENCES users(id),
  approved_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_notes (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID REFERENCES devices(id),
  credit_note_number VARCHAR(16) NOT NULL UNIQUE,
  original_invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  refund_id UUID NOT NULL REFERENCES refunds(id) ON DELETE RESTRICT,
  taxable_paise BIGINT NOT NULL CHECK (taxable_paise >= 0),
  cgst_paise BIGINT NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
  sgst_paise BIGINT NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
  igst_paise BIGINT NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
  total_paise BIGINT NOT NULL CHECK (total_paise >= 0),
  reason TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tax_records (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  source_type VARCHAR(24) NOT NULL CHECK (source_type IN ('INVOICE', 'CREDIT_NOTE')),
  source_id UUID NOT NULL,
  supply_type VARCHAR(16) NOT NULL CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE')),
  hsn_sac_code VARCHAR(16) NOT NULL,
  taxable_paise BIGINT NOT NULL,
  cgst_paise BIGINT NOT NULL DEFAULT 0,
  sgst_paise BIGINT NOT NULL DEFAULT 0,
  igst_paise BIGINT NOT NULL DEFAULT 0,
  record_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tax_periods (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  period_ym VARCHAR(7) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PREPARED', 'EXPORTED')),
  gstr1_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  gstr3b_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  prepared_by UUID REFERENCES users(id),
  prepared_at TIMESTAMPTZ,
  UNIQUE (branch_id, period_ym)
);

-- ==============================================================================
-- 7. ACCOUNTING: EXPENSES & DAILY CASH CLOSING
-- ==============================================================================

CREATE TABLE IF NOT EXISTS expense_categories (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, name)
);

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  category_id UUID NOT NULL REFERENCES expense_categories(id),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  expense_date DATE NOT NULL,
  vendor_name TEXT,
  payment_mode VARCHAR(24) NOT NULL DEFAULT 'CASH' CHECK (payment_mode IN ('CASH', 'UPI', 'BANK_TRANSFER')),
  notes TEXT,
  recorded_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  opened_by UUID NOT NULL REFERENCES users(id),
  opened_at TIMESTAMPTZ NOT NULL,
  opening_cash_paise BIGINT NOT NULL CHECK (opening_cash_paise >= 0),
  status VARCHAR(16) NOT NULL CHECK (status IN ('OPEN', 'CLOSED'))
);

CREATE TABLE IF NOT EXISTS daily_closings (
  id UUID PRIMARY KEY,
  cash_session_id UUID NOT NULL UNIQUE REFERENCES cash_sessions(id),
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID NOT NULL REFERENCES devices(id),
  business_date DATE NOT NULL,
  total_invoices INTEGER NOT NULL CHECK (total_invoices >= 0),
  cash_collections_paise BIGINT NOT NULL CHECK (cash_collections_paise >= 0),
  upi_collections_paise BIGINT NOT NULL CHECK (upi_collections_paise >= 0),
  split_payments_count INTEGER NOT NULL DEFAULT 0 CHECK (split_payments_count >= 0),
  refunds_paise BIGINT NOT NULL DEFAULT 0 CHECK (refunds_paise >= 0),
  discounts_paise BIGINT NOT NULL DEFAULT 0 CHECK (discounts_paise >= 0),
  cancelled_invoices_count INTEGER NOT NULL DEFAULT 0 CHECK (cancelled_invoices_count >= 0),
  expected_cash_paise BIGINT NOT NULL,
  actual_cash_paise BIGINT NOT NULL CHECK (actual_cash_paise >= 0),
  cash_difference_paise BIGINT NOT NULL,
  remarks TEXT,
  closed_by UUID NOT NULL REFERENCES users(id),
  closed_at TIMESTAMPTZ NOT NULL
);

-- ==============================================================================
-- 8. AUDIT & SYNCHRONIZATION
-- ==============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  device_id UUID REFERENCES devices(id),
  user_id UUID REFERENCES users(id),
  user_role VARCHAR(40) NOT NULL,
  action VARCHAR(80) NOT NULL,
  affected_table VARCHAR(80) NOT NULL,
  affected_id TEXT NOT NULL,
  previous_value_json JSONB,
  new_value_json JSONB,
  reason TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred ON audit_logs(branch_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, occurred_at DESC);

CREATE TABLE IF NOT EXISTS sync_events (
  id UUID PRIMARY KEY,
  device_id UUID NOT NULL REFERENCES devices(id),
  sequence_no BIGINT NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload_json JSONB NOT NULL,
  payload_sha256 VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACKNOWLEDGED',
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (device_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS sync_acknowledgements (
  id UUID PRIMARY KEY,
  sync_event_id UUID NOT NULL,
  device_id UUID NOT NULL REFERENCES devices(id),
  ack_status VARCHAR(32) NOT NULL CHECK (ack_status IN ('ACCEPTED', 'DUPLICATE_IGNORED', 'REJECTED_PERMANENT')),
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS sync_failures (
  id UUID PRIMARY KEY,
  sync_event_id UUID,
  device_id UUID NOT NULL REFERENCES devices(id),
  idempotency_key VARCHAR(128),
  error_code VARCHAR(64) NOT NULL,
  error_message TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS remote_commands (
  id UUID PRIMARY KEY,
  branch_id UUID NOT NULL REFERENCES branches(id),
  target_device_id UUID NOT NULL REFERENCES devices(id),
  command_type VARCHAR(48) NOT NULL CHECK (command_type IN ('MENU_SYNC', 'PRICE_SYNC', 'DEACTIVATE_USER', 'REVOKE_DEVICE', 'CONFIG_UPDATE', 'APP_UPDATE_NOTIFY')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  issued_by UUID NOT NULL REFERENCES users(id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DELIVERED', 'ACKNOWLEDGED', 'FAILED')),
  acknowledged_at TIMESTAMPTZ,
  ack_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_remote_commands_device ON remote_commands(target_device_id, status);

CREATE TABLE IF NOT EXISTS application_updates (
  id UUID PRIMARY KEY,
  version VARCHAR(32) NOT NULL UNIQUE,
  channel VARCHAR(24) NOT NULL DEFAULT 'stable',
  download_url TEXT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  signature TEXT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  published_by UUID REFERENCES users(id),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 9. DATABASE-LEVEL IMMUTABILITY TRIGGERS
-- ==============================================================================

CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Append-only table % cannot be modified or deleted (operation: %)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_invoice_items_immutable ON invoice_items;
CREATE TRIGGER trg_invoice_items_immutable
  BEFORE UPDATE OR DELETE ON invoice_items
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_tax_records_immutable ON tax_records;
CREATE TRIGGER trg_tax_records_immutable
  BEFORE UPDATE OR DELETE ON tax_records
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_credit_notes_immutable ON credit_notes;
CREATE TRIGGER trg_credit_notes_immutable
  BEFORE UPDATE OR DELETE ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_daily_closings_immutable ON daily_closings;
CREATE TRIGGER trg_daily_closings_immutable
  BEFORE UPDATE OR DELETE ON daily_closings
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

CREATE OR REPLACE FUNCTION guard_invoice_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoices cannot be deleted';
  END IF;

  IF OLD.invoice_number IS DISTINCT FROM NEW.invoice_number
     OR OLD.subtotal_paise IS DISTINCT FROM NEW.subtotal_paise
     OR OLD.discount_paise IS DISTINCT FROM NEW.discount_paise
     OR OLD.taxable_paise IS DISTINCT FROM NEW.taxable_paise
     OR OLD.cgst_paise IS DISTINCT FROM NEW.cgst_paise
     OR OLD.sgst_paise IS DISTINCT FROM NEW.sgst_paise
     OR OLD.igst_paise IS DISTINCT FROM NEW.igst_paise
     OR OLD.grand_total_paise IS DISTINCT FROM NEW.grand_total_paise
     OR OLD.issued_at IS DISTINCT FROM NEW.issued_at THEN
    RAISE EXCEPTION 'Financial snapshot fields on invoice % cannot be mutated', OLD.invoice_number;
  END IF;

  IF OLD.status IN ('CANCELLED', 'REFUNDED') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Terminal invoice status % cannot transition to %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoices_guard ON invoices;
CREATE TRIGGER trg_invoices_guard
  BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_immutability();

CREATE OR REPLACE FUNCTION guard_payment_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment records cannot be deleted';
  END IF;

  IF OLD.amount_paise IS DISTINCT FROM NEW.amount_paise
     OR OLD.payment_method IS DISTINCT FROM NEW.payment_method
     OR OLD.invoice_id IS DISTINCT FROM NEW.invoice_id THEN
    RAISE EXCEPTION 'Payment monetary fields cannot be modified';
  END IF;

  IF OLD.manual_confirmation_status = 'CONFIRMED'
     AND NEW.manual_confirmation_status = 'PENDING' THEN
    RAISE EXCEPTION 'Confirmed payment cannot revert to PENDING';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payments_guard ON payments;
CREATE TRIGGER trg_payments_guard
  BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION guard_payment_immutability();
