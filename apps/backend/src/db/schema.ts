import {
  bigint,
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const branches = pgTable('branches', {
  id: uuid('id').primaryKey(),
  brandName: text('brand_name').notNull(),
  branchCode: varchar('branch_code', { length: 4 }).notNull().unique(),
  name: text('name').notNull(),
  address: text('address').notNull(),
  phone: text('phone').notNull().default(''),
  stateCode: varchar('state_code', { length: 4 }).notNull().default('33'),
  gstin: varchar('gstin', { length: 20 }),
  receiptHeader: text('receipt_header'),
  receiptFooter: text('receipt_footer'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const permissions = pgTable('permissions', {
  id: uuid('id').primaryKey(),
  code: varchar('code', { length: 80 }).notNull().unique(),
  description: text('description').notNull().default(''),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })],
);

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  username: varchar('username', { length: 64 }).notNull().unique(),
  fullName: text('full_name').notNull(),
  phone: varchar('phone', { length: 32 }),
  email: varchar('email', { length: 255 }),
  passwordHash: text('password_hash').notNull(),
  offlinePasswordHash: text('offline_password_hash').notNull(),
  maxDiscountBps: integer('max_discount_bps').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const passwordResetOtps = pgTable('password_reset_otps', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: varchar('email', { length: 255 }).notNull(),
  otpHash: varchar('otp_hash', { length: 128 }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  requestedIp: varchar('requested_ip', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId, t.branchId] })],
);

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    deviceCode: varchar('device_code', { length: 4 }).notNull(),
    deviceName: text('device_name').notNull(),
    enrollmentCodeHash: text('enrollment_code_hash'),
    enrollmentExpiresAt: timestamp('enrollment_expires_at', { withTimezone: true }),
    deviceTokenHash: text('device_token_hash'),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    appVersion: text('app_version').notNull().default('1.0.0'),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    lastMenuVersion: integer('last_menu_version').notNull().default(0),
    pendingUploadCount: integer('pending_upload_count').notNull().default(0),
    failedUploadCount: integer('failed_upload_count').notNull().default(0),
    lastBackupAt: timestamp('last_backup_at', { withTimezone: true }),
    dbIntegrityOk: boolean('db_integrity_ok').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.branchId, t.deviceCode)],
);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  refreshTokenHash: text('refresh_token_hash').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taxCategories = pgTable('tax_categories', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  name: text('name').notNull(),
  hsnSacCode: varchar('hsn_sac_code', { length: 16 }).notNull(),
  isTaxInclusive: boolean('is_tax_inclusive').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taxRates = pgTable('tax_rates', {
  id: uuid('id').primaryKey(),
  taxCategoryId: uuid('tax_category_id')
    .notNull()
    .references(() => taxCategories.id, { onDelete: 'cascade' }),
  cgstBps: integer('cgst_bps').notNull(),
  sgstBps: integer('sgst_bps').notNull(),
  igstBps: integer('igst_bps').notNull(),
  cessBps: integer('cess_bps').notNull().default(0),
  effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
  effectiveTo: timestamp('effective_to', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const menuVersions = pgTable('menu_versions', {
  version: integer('version').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  checksumSha256: varchar('checksum_sha256', { length: 64 }).notNull(),
  publishedBy: uuid('published_by').references(() => users.id),
  notes: text('notes'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  parentId: uuid('parent_id'),
  name: text('name').notNull(),
  displayOrder: integer('display_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  menuVersion: integer('menu_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const products = pgTable('products', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id),
  sku: varchar('sku', { length: 64 }),
  name: text('name').notNull(),
  description: text('description'),
  imageUrl: text('image_url'),
  basePricePaise: bigint('base_price_paise', { mode: 'number' }).notNull(),
  taxCategoryId: uuid('tax_category_id')
    .notNull()
    .references(() => taxCategories.id),
  hsnSacCode: varchar('hsn_sac_code', { length: 16 }).notNull(),
  foodType: varchar('food_type', { length: 24 }).notNull().default('NON_VEG'),
  isAvailable: boolean('is_available').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  isCombo: boolean('is_combo').notNull().default(false),
  menuVersion: integer('menu_version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const productVariants = pgTable('product_variants', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  pricePaise: bigint('price_paise', { mode: 'number' }).notNull(),
  skuSuffix: varchar('sku_suffix', { length: 32 }),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const addons = pgTable('addons', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  name: text('name').notNull(),
  addonType: varchar('addon_type', { length: 24 }).notNull().default('DIP'),
  pricePaise: bigint('price_paise', { mode: 'number' }).notNull(),
  taxCategoryId: uuid('tax_category_id')
    .notNull()
    .references(() => taxCategories.id),
  isAvailable: boolean('is_available').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const productAddons = pgTable(
  'product_addons',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    addonId: uuid('addon_id')
      .notNull()
      .references(() => addons.id, { onDelete: 'cascade' }),
    maxQty: integer('max_qty').notNull().default(5),
  },
  (t) => [primaryKey({ columns: [t.productId, t.addonId] })],
);

export const combos = pgTable('combos', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .unique()
    .references(() => products.id, { onDelete: 'cascade' }),
  bundlePricePaise: bigint('bundle_price_paise', { mode: 'number' }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const comboItems = pgTable('combo_items', {
  id: uuid('id').primaryKey(),
  comboId: uuid('combo_id')
    .notNull()
    .references(() => combos.id, { onDelete: 'cascade' }),
  componentProductId: uuid('component_product_id')
    .notNull()
    .references(() => products.id),
  componentVariantId: uuid('component_variant_id').references(() => productVariants.id),
  quantity: integer('quantity').notNull(),
});

export const priceHistory = pgTable('price_history', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  entityType: varchar('entity_type', { length: 24 }).notNull(),
  entityId: uuid('entity_id').notNull(),
  entityNameSnapshot: text('entity_name_snapshot').notNull(),
  oldPricePaise: bigint('old_price_paise', { mode: 'number' }).notNull(),
  newPricePaise: bigint('new_price_paise', { mode: 'number' }).notNull(),
  changedBy: uuid('changed_by')
    .notNull()
    .references(() => users.id),
  reason: text('reason').notNull().default(''),
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  status: varchar('status', { length: 24 }).notNull().default('APPLIED'),
  menuVersion: integer('menu_version'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ingredients = pgTable('ingredients', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  name: text('name').notNull(),
  unit: varchar('unit', { length: 16 }).notNull(),
  currentStock: numeric('current_stock', { precision: 14, scale: 4 }).notNull().default('0'),
  reorderLevel: numeric('reorder_level', { precision: 14, scale: 4 }).notNull().default('0'),
  avgCostPaisePerUnit: bigint('avg_cost_paise_per_unit', { mode: 'number' }).notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const recipes = pgTable('recipes', {
  id: uuid('id').primaryKey(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'cascade' }),
  ingredientId: uuid('ingredient_id')
    .notNull()
    .references(() => ingredients.id, { onDelete: 'restrict' }),
  quantityPerSale: numeric('quantity_per_sale', { precision: 14, scale: 4 }).notNull(),
  unit: varchar('unit', { length: 16 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  name: text('name').notNull(),
  phone: varchar('phone', { length: 32 }),
  gstin: varchar('gstin', { length: 20 }),
  address: text('address'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const purchases = pgTable('purchases', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id),
  billNumber: text('bill_number').notNull(),
  purchaseDate: date('purchase_date').notNull(),
  totalPaise: bigint('total_paise', { mode: 'number' }).notNull(),
  notes: text('notes'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseItems = pgTable('purchase_items', {
  id: uuid('id').primaryKey(),
  purchaseId: uuid('purchase_id')
    .notNull()
    .references(() => purchases.id, { onDelete: 'cascade' }),
  ingredientId: uuid('ingredient_id')
    .notNull()
    .references(() => ingredients.id),
  quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
  unitCostPaise: bigint('unit_cost_paise', { mode: 'number' }).notNull(),
  lineTotalPaise: bigint('line_total_paise', { mode: 'number' }).notNull(),
});

export const wastageRecords = pgTable('wastage_records', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  ingredientId: uuid('ingredient_id')
    .notNull()
    .references(() => ingredients.id),
  quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
  estimatedCostPaise: bigint('estimated_cost_paise', { mode: 'number' }).notNull().default(0),
  reason: text('reason').notNull(),
  recordedBy: uuid('recorded_by')
    .notNull()
    .references(() => users.id),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const stockMovements = pgTable('stock_movements', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  ingredientId: uuid('ingredient_id')
    .notNull()
    .references(() => ingredients.id),
  movementType: varchar('movement_type', { length: 24 }).notNull(),
  quantityDelta: numeric('quantity_delta', { precision: 14, scale: 4 }).notNull(),
  referenceType: varchar('reference_type', { length: 40 }),
  referenceId: uuid('reference_id'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    phone: varchar('phone', { length: 24 }).notNull(),
    fullName: text('full_name').notNull(),
    email: text('email'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.branchId, t.phone)],
);

export const loyaltyAccounts = pgTable('loyalty_accounts', {
  id: uuid('id').primaryKey(),
  customerId: uuid('customer_id')
    .notNull()
    .unique()
    .references(() => customers.id, { onDelete: 'cascade' }),
  pointsBalance: integer('points_balance').notNull().default(0),
  lifetimePoints: integer('lifetime_points').notNull().default(0),
  tier: varchar('tier', { length: 32 }).notNull().default('STANDARD'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const loyaltyTransactions = pgTable('loyalty_transactions', {
  id: uuid('id').primaryKey(),
  loyaltyAccountId: uuid('loyalty_account_id')
    .notNull()
    .references(() => loyaltyAccounts.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id'),
  txType: varchar('tx_type', { length: 16 }).notNull(),
  pointsDelta: integer('points_delta').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  orderNumber: varchar('order_number', { length: 32 }).notNull().unique(),
  orderType: varchar('order_type', { length: 24 }).notNull(),
  status: varchar('status', { length: 24 }).notNull(),
  notes: text('notes'),
  cashierId: uuid('cashier_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  variantId: uuid('variant_id').references(() => productVariants.id),
  quantity: integer('quantity').notNull(),
  unitPricePaise: bigint('unit_price_paise', { mode: 'number' }).notNull(),
  addonsJson: jsonb('addons_json').notNull().default([]),
  notes: text('notes'),
});

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id),
  invoiceNumber: varchar('invoice_number', { length: 16 }).notNull().unique(),
  financialYear: varchar('financial_year', { length: 8 }).notNull(),
  shopNameSnapshot: text('shop_name_snapshot').notNull(),
  shopAddressSnapshot: text('shop_address_snapshot').notNull(),
  shopGstinSnapshot: varchar('shop_gstin_snapshot', { length: 20 }),
  shopStateCode: varchar('shop_state_code', { length: 4 }).notNull(),
  supplyType: varchar('supply_type', { length: 16 }).notNull().default('INTRA_STATE'),
  customerId: uuid('customer_id').references(() => customers.id),
  cashierId: uuid('cashier_id')
    .notNull()
    .references(() => users.id),
  status: varchar('status', { length: 24 }).notNull(),
  subtotalPaise: bigint('subtotal_paise', { mode: 'number' }).notNull(),
  discountPaise: bigint('discount_paise', { mode: 'number' }).notNull().default(0),
  taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
  cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
  sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
  igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
  roundOffPaise: bigint('round_off_paise', { mode: 'number' }).notNull().default(0),
  grandTotalPaise: bigint('grand_total_paise', { mode: 'number' }).notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: text('cancel_reason'),
  cancelledBy: uuid('cancelled_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const invoiceItems = pgTable('invoice_items', {
  id: uuid('id').primaryKey(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  variantId: uuid('variant_id').references(() => productVariants.id),
  productNameSnapshot: text('product_name_snapshot').notNull(),
  variantNameSnapshot: text('variant_name_snapshot'),
  hsnSacSnapshot: varchar('hsn_sac_snapshot', { length: 16 }).notNull(),
  taxCategorySnapshot: text('tax_category_snapshot').notNull(),
  quantity: integer('quantity').notNull(),
  unitPricePaise: bigint('unit_price_paise', { mode: 'number' }).notNull(),
  addonsTotalPaise: bigint('addons_total_paise', { mode: 'number' }).notNull().default(0),
  addonsSnapshotJson: jsonb('addons_snapshot_json').notNull().default([]),
  discountPaise: bigint('discount_paise', { mode: 'number' }).notNull().default(0),
  taxableValuePaise: bigint('taxable_value_paise', { mode: 'number' }).notNull(),
  cgstRateBps: integer('cgst_rate_bps').notNull().default(0),
  cgstAmountPaise: bigint('cgst_amount_paise', { mode: 'number' }).notNull().default(0),
  sgstRateBps: integer('sgst_rate_bps').notNull().default(0),
  sgstAmountPaise: bigint('sgst_amount_paise', { mode: 'number' }).notNull().default(0),
  igstRateBps: integer('igst_rate_bps').notNull().default(0),
  igstAmountPaise: bigint('igst_amount_paise', { mode: 'number' }).notNull().default(0),
  lineTotalPaise: bigint('line_total_paise', { mode: 'number' }).notNull(),
});

export const discounts = pgTable('discounts', {
  id: uuid('id').primaryKey(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  invoiceItemId: uuid('invoice_item_id').references(() => invoiceItems.id, { onDelete: 'restrict' }),
  discountType: varchar('discount_type', { length: 16 }).notNull(),
  valueBpsOrPaise: bigint('value_bps_or_paise', { mode: 'number' }).notNull(),
  computedPaise: bigint('computed_paise', { mode: 'number' }).notNull(),
  reason: text('reason').notNull().default(''),
  appliedBy: uuid('applied_by')
    .notNull()
    .references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  paymentMethod: varchar('payment_method', { length: 16 }).notNull(),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  tenderedPaise: bigint('tendered_paise', { mode: 'number' }).notNull(),
  changePaise: bigint('change_paise', { mode: 'number' }).notNull().default(0),
  referenceNote: text('reference_note'),
  manualConfirmationStatus: varchar('manual_confirmation_status', { length: 24 }).notNull(),
  confirmedBy: uuid('confirmed_by').references(() => users.id),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  cashierId: uuid('cashier_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const paymentAllocations = pgTable('payment_allocations', {
  id: uuid('id').primaryKey(),
  paymentId: uuid('payment_id')
    .notNull()
    .references(() => payments.id, { onDelete: 'restrict' }),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  allocatedPaise: bigint('allocated_paise', { mode: 'number' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const refunds = pgTable('refunds', {
  id: uuid('id').primaryKey(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'restrict' }),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id').references(() => devices.id),
  refundMethod: varchar('refund_method', { length: 24 }).notNull(),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
  requestedBy: uuid('requested_by')
    .notNull()
    .references(() => users.id),
  approvedBy: uuid('approved_by')
    .notNull()
    .references(() => users.id),
  status: varchar('status', { length: 24 }).notNull().default('COMPLETED'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const creditNotes = pgTable('credit_notes', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id').references(() => devices.id),
  creditNoteNumber: varchar('credit_note_number', { length: 16 }).notNull().unique(),
  originalInvoiceId: uuid('original_invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' }),
  refundId: uuid('refund_id')
    .notNull()
    .references(() => refunds.id, { onDelete: 'restrict' }),
  taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
  cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
  sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
  igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
  totalPaise: bigint('total_paise', { mode: 'number' }).notNull(),
  reason: text('reason').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
});

export const taxRecords = pgTable('tax_records', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  sourceType: varchar('source_type', { length: 24 }).notNull(),
  sourceId: uuid('source_id').notNull(),
  supplyType: varchar('supply_type', { length: 16 }).notNull(),
  hsnSacCode: varchar('hsn_sac_code', { length: 16 }).notNull(),
  taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
  cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
  sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
  igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
  recordDate: date('record_date').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const taxPeriods = pgTable(
  'tax_periods',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    periodYm: varchar('period_ym', { length: 7 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('DRAFT'),
    gstr1SummaryJson: jsonb('gstr1_summary_json').notNull().default({}),
    gstr3bSummaryJson: jsonb('gstr3b_summary_json').notNull().default({}),
    preparedBy: uuid('prepared_by').references(() => users.id),
    preparedAt: timestamp('prepared_at', { withTimezone: true }),
  },
  (t) => [unique().on(t.branchId, t.periodYm)],
);

export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: uuid('id').primaryKey(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id),
    name: text('name').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.branchId, t.name)],
);

export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => expenseCategories.id),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  expenseDate: date('expense_date').notNull(),
  vendorName: text('vendor_name'),
  paymentMode: varchar('payment_mode', { length: 24 }).notNull().default('CASH'),
  notes: text('notes'),
  recordedBy: uuid('recorded_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cashSessions = pgTable('cash_sessions', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  openedBy: uuid('opened_by')
    .notNull()
    .references(() => users.id),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
  openingCashPaise: bigint('opening_cash_paise', { mode: 'number' }).notNull(),
  status: varchar('status', { length: 16 }).notNull(),
});

export const dailyClosings = pgTable('daily_closings', {
  id: uuid('id').primaryKey(),
  cashSessionId: uuid('cash_session_id')
    .notNull()
    .unique()
    .references(() => cashSessions.id),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  businessDate: date('business_date').notNull(),
  totalInvoices: integer('total_invoices').notNull(),
  cashCollectionsPaise: bigint('cash_collections_paise', { mode: 'number' }).notNull(),
  upiCollectionsPaise: bigint('upi_collections_paise', { mode: 'number' }).notNull(),
  splitPaymentsCount: integer('split_payments_count').notNull().default(0),
  refundsPaise: bigint('refunds_paise', { mode: 'number' }).notNull().default(0),
  discountsPaise: bigint('discounts_paise', { mode: 'number' }).notNull().default(0),
  cancelledInvoicesCount: integer('cancelled_invoices_count').notNull().default(0),
  expectedCashPaise: bigint('expected_cash_paise', { mode: 'number' }).notNull(),
  actualCashPaise: bigint('actual_cash_paise', { mode: 'number' }).notNull(),
  cashDifferencePaise: bigint('cash_difference_paise', { mode: 'number' }).notNull(),
  remarks: text('remarks'),
  closedBy: uuid('closed_by')
    .notNull()
    .references(() => users.id),
  closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  deviceId: uuid('device_id').references(() => devices.id),
  userId: uuid('user_id').references(() => users.id),
  userRole: varchar('user_role', { length: 40 }).notNull(),
  action: varchar('action', { length: 80 }).notNull(),
  affectedTable: varchar('affected_table', { length: 80 }).notNull(),
  affectedId: text('affected_id').notNull(),
  previousValueJson: jsonb('previous_value_json'),
  newValueJson: jsonb('new_value_json'),
  reason: text('reason'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
});

export const syncEvents = pgTable(
  'sync_events',
  {
    id: uuid('id').primaryKey(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id),
    sequenceNo: bigint('sequence_no', { mode: 'number' }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    aggregateType: varchar('aggregate_type', { length: 64 }).notNull(),
    aggregateId: text('aggregate_id').notNull(),
    eventType: varchar('event_type', { length: 64 }).notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    payloadSha256: varchar('payload_sha256', { length: 64 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('ACKNOWLEDGED'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.deviceId, t.idempotencyKey)],
);

export const syncAcknowledgements = pgTable('sync_acknowledgements', {
  id: uuid('id').primaryKey(),
  syncEventId: uuid('sync_event_id').notNull(),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  ackStatus: varchar('ack_status', { length: 32 }).notNull(),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }).notNull().defaultNow(),
  notes: text('notes'),
});

export const syncFailures = pgTable('sync_failures', {
  id: uuid('id').primaryKey(),
  syncEventId: uuid('sync_event_id'),
  deviceId: uuid('device_id')
    .notNull()
    .references(() => devices.id),
  idempotencyKey: varchar('idempotency_key', { length: 128 }),
  errorCode: varchar('error_code', { length: 64 }).notNull(),
  errorMessage: text('error_message').notNull(),
  payloadJson: jsonb('payload_json').notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const remoteCommands = pgTable('remote_commands', {
  id: uuid('id').primaryKey(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id),
  targetDeviceId: uuid('target_device_id')
    .notNull()
    .references(() => devices.id),
  commandType: varchar('command_type', { length: 48 }).notNull(),
  payloadJson: jsonb('payload_json').notNull().default({}),
  issuedBy: uuid('issued_by')
    .notNull()
    .references(() => users.id),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  status: varchar('status', { length: 24 }).notNull().default('PENDING'),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  ackMessage: text('ack_message'),
});

export const applicationUpdates = pgTable('application_updates', {
  id: uuid('id').primaryKey(),
  version: varchar('version', { length: 32 }).notNull().unique(),
  channel: varchar('channel', { length: 24 }).notNull().default('stable'),
  downloadUrl: text('download_url').notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  signature: text('signature').notNull(),
  releaseNotes: text('release_notes').notNull().default(''),
  isMandatory: boolean('is_mandatory').notNull().default(false),
  publishedBy: uuid('published_by').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
});
