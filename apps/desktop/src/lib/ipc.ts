import { invoke } from '@tauri-apps/api/core';
import type {
  DiscountType,
  InvoiceStatus,
  ManualConfirmationStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PermissionCode,
  RoleCode,
  SupplyType,
} from '@bangin/shared-contracts';

export interface DeviceConfigDto {
  isEnrolled: boolean;
  deviceId: string | null;
  branchId: string | null;
  deviceCode: string | null;
  deviceName: string | null;
  apiBaseUrl: string;
  printerWidthMm: number;
  printerMode: string;
  printerName: string | null;
  backupFrequencyHours: number;
}

export interface EnrollDeviceInput {
  apiBaseUrl: string;
  enrollmentCode: string;
  deviceName: string;
}

export interface OfflineBootstrapInput {
  brandName: string;
  branchName: string;
  address: string;
  phone: string;
  gstin: string | null;
  adminUsername: string;
  adminFullName: string;
  adminPassword: string;
  cashierUsername: string;
  cashierFullName: string;
  cashierPassword: string;
}

export interface UpdateLocalSettingsInput {
  apiBaseUrl: string;
  printerWidthMm: number;
  printerMode: string;
  printerName: string | null;
  backupFrequencyHours: number;
}

export interface SessionDto {
  sessionId: string;
  userId: string;
  branchId: string;
  username: string;
  fullName: string;
  role: RoleCode;
  permissions: PermissionCode[];
  maxDiscountBps: number;
  expiresAt: string;
}

export interface AdminOverrideCredentials {
  username: string;
  password: string;
}

export interface AdminOverrideResult {
  authorized: boolean;
  adminUserId: string;
  adminFullName: string;
}

export interface BranchInfoDto {
  id: string;
  brandName: string;
  branchCode: string;
  name: string;
  address: string;
  phone: string;
  stateCode: string;
  gstin: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
}

export interface TaxCategoryDto {
  id: string;
  name: string;
  hsnSacCode: string;
  isTaxInclusive: boolean;
  isActive: boolean;
  cgstBps: number;
  sgstBps: number;
  igstBps: number;
  effectiveFrom: string;
}

export interface CategoryDto {
  id: string;
  parentId: string | null;
  name: string;
  displayOrder: number;
  isActive: boolean;
}

export interface ProductVariantDto {
  id: string;
  name: string;
  pricePaise: number;
  skuSuffix: string | null;
  isDefault: boolean;
  isActive: boolean;
}

export interface ProductDto {
  id: string;
  categoryId: string;
  sku: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePricePaise: number;
  taxCategoryId: string;
  hsnSacCode: string;
  foodType: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';
  isAvailable: boolean;
  isActive: boolean;
  isCombo: boolean;
  variants: ProductVariantDto[];
  addonIds: string[];
}

export interface AddonDto {
  id: string;
  name: string;
  addonType: string;
  pricePaise: number;
  taxCategoryId: string;
  isAvailable: boolean;
  isActive: boolean;
}

export interface ComboDto {
  id: string;
  productId: string;
  bundlePricePaise: number;
  isActive: boolean;
  items: Array<{
    componentProductId: string;
    componentVariantId: string | null;
    quantity: number;
  }>;
}

export interface MenuCatalogDto {
  menuVersion: number;
  branch: BranchInfoDto | null;
  taxCategories: TaxCategoryDto[];
  categories: CategoryDto[];
  products: ProductDto[];
  addons: AddonDto[];
  combos: ComboDto[];
}

export interface CashSessionDto {
  id: string;
  branchId: string;
  deviceId: string;
  openedBy: string;
  openedByName: string;
  openedAt: string;
  openingCashPaise: number;
  status: 'OPEN' | 'CLOSED';
}

export interface ClosingPreviewDto {
  cashSession: CashSessionDto | null;
  businessDate: string;
  totalInvoices: number;
  cashCollectionsPaise: number;
  upiCollectionsPaise: number;
  splitPaymentsCount: number;
  refundsPaise: number;
  discountsPaise: number;
  cancelledInvoicesCount: number;
  expectedCashPaise: number;
}

export interface DailyClosingDto {
  id: string;
  cashSessionId: string;
  branchId: string;
  deviceId: string;
  businessDate: string;
  totalInvoices: number;
  cashCollectionsPaise: number;
  upiCollectionsPaise: number;
  splitPaymentsCount: number;
  refundsPaise: number;
  discountsPaise: number;
  cancelledInvoicesCount: number;
  expectedCashPaise: number;
  actualCashPaise: number;
  cashDifferencePaise: number;
  remarks: string | null;
  closedBy: string;
  closedByName: string;
  closedAt: string;
}

export interface CartItemInput {
  productId: string;
  variantId: string | null;
  quantity: number;
  addonIds: string[];
  itemDiscountPaise: number;
  notes: string | null;
}

export interface CartPreviewInput {
  supplyType: SupplyType;
  billDiscountType: DiscountType | null;
  billDiscountValue: number;
  items: CartItemInput[];
}

export interface CartPreviewLineResult {
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPricePaise: number;
  addonsTotalPaise: number;
  discountPaise: number;
  taxableValuePaise: number;
  cgstRateBps: number;
  cgstAmountPaise: number;
  sgstRateBps: number;
  sgstAmountPaise: number;
  igstRateBps: number;
  igstAmountPaise: number;
  lineTotalPaise: number;
}

export interface CartPreviewResult {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  lines: CartPreviewLineResult[];
}

export interface OrderItemDto {
  id: string;
  orderId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPricePaise: number;
  addonsJson: string;
  notes: string | null;
}

export interface OrderDto {
  id: string;
  branchId: string;
  deviceId: string;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  notes: string | null;
  cashierId: string;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDto[];
}

export interface PaymentLegInput {
  paymentMethod: PaymentMethod;
  amountPaise: number;
  tenderedPaise: number;
  referenceNote: string | null;
  confirmedExternalUpiBox: boolean;
}

export interface IssueInvoiceInput {
  orderId: string | null;
  orderType: OrderType;
  notes: string | null;
  supplyType: SupplyType;
  billDiscountType: DiscountType | null;
  billDiscountValue: number;
  billDiscountReason: string | null;
  adminOverride: AdminOverrideCredentials | null;
  items: CartItemInput[];
  payments: PaymentLegInput[];
  initialStatus?: 'WAITING' | 'PAID' | 'COMPLETED' | null;
}

export interface InvoiceSummaryDto {
  id: string;
  invoiceNumber: string;
  financialYear: string;
  orderId: string;
  orderNumber?: string;
  orderType?: OrderType;
  status: InvoiceStatus;
  cashierId: string;
  cashierName?: string;
  cashierNameSnapshot?: string;
  paymentSummary?: string;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  issuedAt: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
}

export interface InvoiceHeaderDto extends InvoiceSummaryDto {
  branchId: string;
  deviceId: string;
  shopNameSnapshot: string;
  shopAddressSnapshot: string;
  shopGstinSnapshot: string | null;
  shopStateCode: string;
  supplyType: SupplyType;
  customerId: string | null;
  cancelledBy?: string | null;
}

export interface InvoiceItemDto {
  id: string;
  invoiceId: string;
  productId: string;
  variantId: string | null;
  productNameSnapshot: string;
  variantNameSnapshot: string | null;
  hsnSacSnapshot: string;
  taxCategorySnapshot: string;
  quantity: number;
  unitPricePaise: number;
  addonsTotalPaise: number;
  addonsSnapshotJson: string;
  discountPaise: number;
  taxableValuePaise: number;
  cgstRateBps: number;
  cgstAmountPaise: number;
  sgstRateBps: number;
  sgstAmountPaise: number;
  igstRateBps: number;
  igstAmountPaise: number;
  lineTotalPaise: number;
}

export interface PaymentRecordDto {
  id: string;
  invoiceId: string;
  invoiceNumber?: string;
  branchId: string;
  deviceId: string;
  paymentMethod: PaymentMethod;
  amountPaise: number;
  tenderedPaise: number;
  changePaise: number;
  referenceNote: string | null;
  manualConfirmationStatus: ManualConfirmationStatus;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cashierId: string;
  createdAt: string;
}

export interface RefundRecordDto {
  id: string;
  invoiceId: string;
  paymentId: string | null;
  refundMethod: 'CASH' | 'UPI_MANUAL';
  amountPaise: number;
  reason: string;
  requestedBy: string;
  approvedBy: string;
  status: string;
  createdAt: string;
}

export interface CreditNoteRecordDto {
  id: string;
  creditNoteNumber: string;
  originalInvoiceId: string;
  refundId: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  reason: string;
  issuedAt: string;
}

export interface InvoiceDetailDto {
  invoice: InvoiceHeaderDto;
  items: InvoiceItemDto[];
  payments: PaymentRecordDto[];
  refunds: RefundRecordDto[];
  creditNotes: CreditNoteRecordDto[];
}

export interface IssueInvoiceResponse {
  invoice: InvoiceDetailDto;
  receiptText58: string;
  receiptText80: string;
  billText58: string;
  billText80: string;
  invoiceText58: string;
  invoiceText80: string;
}

export interface AuditLogDto {
  id: string;
  branchId: string;
  deviceId: string;
  userId: string | null;
  userRole: string;
  action: string;
  affectedTable: string;
  affectedId: string;
  previousValueJson: unknown | null;
  newValueJson: unknown | null;
  reason: string | null;
  occurredAt: string;
}

export interface SyncFailureDto {
  id: string;
  syncEventId: string;
  errorCode: string;
  errorMessage: string;
  payloadJson?: string;
  createdAt: string;
}

export interface SyncStatusDto {
  isOnline: boolean;
  lastSyncAt: string | null;
  pendingCount: number;
  failedCount: number;
  localMenuVersion: number;
  latestRemoteMenuVersion: number | null;
  lastError: string | null;
  failures: SyncFailureDto[];
}

export interface PrintKotResponse {
  kotNumber: string;
  orderNumber: string;
  kotText58: string;
  kotText80: string;
  printed: boolean;
}

export interface BackupRecordDto {
  id: string;
  filePath: string;
  sha256: string;
  sizeBytes: number;
  verifiedOk: boolean;
  createdAt: string;
}

export interface AppUpdateInfoDto {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  downloadUrl: string | null;
  sha256: string | null;
  signature: string | null;
  releaseNotes: string | null;
  isMandatory: boolean;
  downloadedInstallerPath: string | null;
}

export interface InstallUpdateResultDto {
  ok: boolean;
  version: string;
  installerPath: string;
  launched: boolean;
  message: string;
}

export const ipc = {
  // 1-4: Device & Settings
  getDeviceConfig: () => invoke<DeviceConfigDto>('get_device_config'),
  enrollDevice: (input: EnrollDeviceInput) =>
    invoke<DeviceConfigDto>('enroll_device', { input }),
  bootstrapOfflineDemoSetup: (input: OfflineBootstrapInput) =>
    invoke<DeviceConfigDto>('bootstrap_offline_demo_setup', { input }),
  updateLocalSettings: (input: UpdateLocalSettingsInput) =>
    invoke<DeviceConfigDto>('update_local_settings', { input }),

  // 5-8: Auth & Override
  login: (input: { username: string; password: string }) =>
    invoke<SessionDto>('login', { input }),
  logout: () => invoke<{ ok: boolean }>('logout'),
  getCurrentSession: () => invoke<SessionDto | null>('get_current_session'),
  verifyAdminOverride: (input: AdminOverrideCredentials) =>
    invoke<AdminOverrideResult>('verify_admin_override', { input }),

  // 9-11: Menu Catalog
  getMenuCatalog: () => invoke<MenuCatalogDto>('get_menu_catalog'),
  importLocalMenuJson: (jsonText: string) =>
    invoke<{ importedCategories: number; importedProducts: number }>(
      'import_local_menu_json',
      { input: { jsonText } },
    ),
  exportLocalMenuJson: () => invoke<string>('export_local_menu_json'),

  // 12-15: Cash Sessions & Daily Closing
  openCashSession: (openingCashPaise: number) =>
    invoke<CashSessionDto>('open_cash_session', { input: { openingCashPaise } }),
  getActiveCashSession: () => invoke<CashSessionDto | null>('get_active_cash_session'),
  getClosingPreview: () => invoke<ClosingPreviewDto>('get_closing_preview'),
  submitDailyClosing: (input: { actualCashPaise: number; remarks: string | null }) =>
    invoke<DailyClosingDto>('submit_daily_closing', { input }),

  // 16-20: Cart Preview & Orders
  calculateCartPreview: (input: CartPreviewInput) =>
    invoke<CartPreviewResult>('calculate_cart_preview', { input }),
  createOrUpdateOrder: (input: {
    orderId: string | null;
    orderType: OrderType;
    notes: string | null;
    items: CartItemInput[];
  }) => invoke<OrderDto>('create_or_update_order', { input }),
  cancelOrder: (input: { orderId: string; reason?: string | null }) =>
    invoke<OrderDto>('cancel_order', { input }),
  updateBillingStatus: (input: {
    orderId?: string | null;
    invoiceId?: string | null;
    status: 'WAITING' | 'PAID' | 'COMPLETED';
  }) => invoke<{ ok: boolean }>('update_billing_status', { input }),
  listOrders: () => invoke<OrderDto[]>('list_orders'),
  printKot: (input: { orderId: string; isReprint?: boolean }) =>
    invoke<PrintKotResponse>('print_kot', { input }),

  // 21-26: Invoices, Payments, Cancel & Authorized Refunds
  issueInvoiceAndRecordPayments: (input: IssueInvoiceInput) =>
    invoke<IssueInvoiceResponse>('issue_invoice_and_record_payments', { input }),
  listInvoices: (query: string | null, status: string | null) =>
    invoke<InvoiceSummaryDto[]>('list_invoices', { query, status }),
  getInvoiceDetail: (invoiceId: string) =>
    invoke<InvoiceDetailDto>('get_invoice_detail', { invoiceId }),
  reprintReceipt: (input: {
    invoiceId: string;
    widthMm: number;
    docType?: 'BILL' | 'INVOICE' | null;
  }) =>
    invoke<{ receiptText: string; printed: boolean }>('reprint_receipt', { input }),
  authorizedRefundInvoice: (input: {
    invoiceId: string;
    amountPaise: number;
    refundMethod: 'CASH' | 'UPI_MANUAL';
    reason: string;
    adminUsername: string;
    adminPassword: string;
  }) =>
    invoke<{ refundId: string; creditNoteNumber: string; status: string }>(
      'authorized_refund_invoice',
      { input },
    ),
  cancelInvoice: (input: { invoiceId: string; reason?: string | null }) =>
    invoke<{ ok: boolean }>('cancel_invoice', { input }),

  // 27-36: Payments Ledger, Audit Logs, Sync, Backups & App Updates
  listPayments: () => invoke<PaymentRecordDto[]>('list_payments'),
  listAuditLogs: (limit: number | null) =>
    invoke<AuditLogDto[]>('list_audit_logs', { limit }),
  getSyncStatus: () => invoke<SyncStatusDto>('get_sync_status'),
  triggerSyncNow: () => invoke<SyncStatusDto>('trigger_sync_now'),
  createBackup: () => invoke<BackupRecordDto>('create_backup'),
  listBackups: () => invoke<BackupRecordDto[]>('list_backups'),
  restoreBackup: (input: {
    backupId: string;
    adminUsername: string;
    adminPassword: string;
  }) => invoke<{ ok: boolean; message: string }>('restore_backup', { input }),
  getAppUpdateStatus: () => invoke<AppUpdateInfoDto>('get_app_update_status'),
  checkForAppUpdate: () => invoke<AppUpdateInfoDto>('check_for_app_update'),
  downloadAndInstallAppUpdate: (launchInstaller = true) =>
    invoke<InstallUpdateResultDto>('download_and_install_app_update', {
      launchInstaller,
    }),
};
