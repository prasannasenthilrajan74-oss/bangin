import type {
  AuthUserDto,
  DeviceStatus,
  InvoiceStatus,
  ManualConfirmationStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PermissionCode,
  RemoteCommandStatus,
  RemoteCommandType,
  RoleCode,
  StockMovementType,
  SupplyType,
  SyncMenuPayload,
} from '@bangin/shared-contracts';

export type {
  AuthUserDto,
  SyncMenuPayload,
};

export interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
}

export interface DashboardDeviceSyncItem {
  deviceId: string;
  deviceName: string;
  deviceCode: string;
  status: DeviceStatus | string;
  lastSyncAt: string | null;
  pendingUploadCount: number;
  failedUploadCount: number;
  lastMenuVersion: number;
  isStale: boolean;
}

export interface DailyClosingRecord {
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
  closedByName?: string;
  closedAt: string;
}

export interface CashSessionRecord {
  id: string;
  branchId: string;
  deviceId: string;
  openedBy: string;
  openedByName?: string;
  openedAt: string;
  openingCashPaise: number;
  status: string;
}

export interface DashboardOverviewResponse {
  kpis: {
    todaySalesPaise: number;
    yesterdaySalesPaise: number;
    weeklySalesPaise: number;
    monthlySalesPaise: number;
    yearlySalesPaise: number;
    totalInvoices: number;
    averageOrderValuePaise: number;
    totalDiscountsPaise: number;
    totalRefundsPaise: number;
    cashCollectionsPaise: number;
    upiCollectionsPaise: number;
    totalExpensesPaise: number;
    estimatedProfitPaise: number;
    isProfitEstimated: boolean;
  };
  categoryWiseSales: Array<{ name: string; revenuePaise: number; qty: number }>;
  bestSellingProducts: Array<{ name: string; qty: number; revenuePaise: number }>;
  lowestSellingProducts: Array<{ name: string; qty: number; revenuePaise: number }>;
  peakSalesHours: Array<{ hour: number; invoices: number; salesPaise: number }>;
  dailyTrend: Array<{ date: string; salesPaise: number; invoices: number }>;
  dailyClosingStatus: DailyClosingRecord | null;
  deviceSyncStatus: DashboardDeviceSyncItem[];
}

export interface PaymentRecord {
  id: string;
  invoiceId: string;
  branchId: string;
  deviceId: string;
  paymentMethod: PaymentMethod | string;
  amountPaise: number;
  tenderedPaise: number;
  changePaise: number;
  referenceNote: string | null;
  manualConfirmationStatus: ManualConfirmationStatus | string;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cashierId: string;
  createdAt: string;
}

export interface InvoiceRecord {
  id: string;
  branchId: string;
  deviceId: string;
  orderId: string;
  invoiceNumber: string;
  financialYear: string;
  shopNameSnapshot: string;
  shopAddressSnapshot: string;
  shopGstinSnapshot: string | null;
  shopStateCode: string;
  supplyType: SupplyType | string;
  customerId: string | null;
  cashierId: string;
  status: InvoiceStatus | string;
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
  cancelledBy?: string | null;
}

export interface InvoiceListItem extends InvoiceRecord {
  cashierName: string;
  payments: PaymentRecord[];
}

export interface InvoiceLineItemRecord {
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
  addonsSnapshotJson: unknown;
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

export interface RefundRecord {
  id: string;
  invoiceId: string;
  paymentId: string | null;
  branchId: string;
  deviceId: string | null;
  refundMethod: 'CASH' | 'UPI_MANUAL' | string;
  amountPaise: number;
  reason: string;
  requestedBy: string;
  approvedBy: string;
  status: string;
  createdAt: string;
}

export interface CreditNoteRecord {
  id: string;
  branchId: string;
  deviceId: string | null;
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

export interface InvoiceDetailResponse {
  invoice: InvoiceRecord;
  items: InvoiceLineItemRecord[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  creditNotes: CreditNoteRecord[];
}

export interface SalesBreakdownsResponse {
  cashierWise: Array<{ cashierName: string; invoices: number; totalPaise: number }>;
  paymentWise: Array<{ method: string; count: number; totalPaise: number }>;
  productWise: Array<{ productName: string; qty: number; totalPaise: number }>;
}

export interface OrderRecord {
  id: string;
  branchId: string;
  deviceId: string;
  orderNumber: string;
  orderType: OrderType | string;
  status: OrderStatus | string;
  notes: string | null;
  cashierId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryRecord {
  id: string;
  branchId: string;
  parentId: string | null;
  name: string;
  displayOrder: number;
  isActive: boolean;
  menuVersion: number;
  createdAt: string;
  updatedAt: string;
}

export type FoodType = 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';

export type ProductItem = SyncMenuPayload['products'][number];

export interface AddonRecord {
  id: string;
  branchId: string;
  name: string;
  addonType: 'DIP' | 'TOPPING' | 'MODIFIER' | string;
  pricePaise: number;
  taxCategoryId: string;
  isAvailable: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ImportCatalogPayload {
  categories: Array<{ name: string; displayOrder?: number }>;
  products: Array<{
    categoryName: string;
    sku?: string;
    name: string;
    description?: string;
    foodType?: FoodType;
    basePricePaise: number;
    hsnSacCode?: string;
    isCombo?: boolean;
    variants?: Array<{
      name: string;
      pricePaise: number;
      skuSuffix?: string;
      isDefault?: boolean;
    }>;
  }>;
}

export type PriceSyncSummary =
  | 'ACKNOWLEDGED_ALL'
  | 'PENDING_SHOP_SYNC'
  | 'SCHEDULED'
  | 'NO_ACTIVE_DEVICE';

export interface PriceHistoryDeviceStatus {
  deviceId: string;
  deviceName: string;
  deviceCode: string;
  acknowledged: boolean;
  deviceMenuVersion: number;
  lastSyncAt: string | null;
}

export interface PriceHistoryItem {
  id: string;
  branchId: string;
  entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO' | string;
  entityId: string;
  entityNameSnapshot: string;
  oldPricePaise: number;
  newPricePaise: number;
  changedBy: string;
  reason: string;
  scheduledFor: string | null;
  appliedAt: string | null;
  status: 'SCHEDULED' | 'APPLIED' | string;
  menuVersion: number | null;
  createdAt: string;
  syncSummary: PriceSyncSummary;
  deviceStatuses: PriceHistoryDeviceStatus[];
}

export interface TaxRateRecord {
  id: string;
  taxCategoryId: string;
  cgstBps: number;
  sgstBps: number;
  igstBps: number;
  cessBps: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

export interface TaxCategoryWithRates {
  id: string;
  branchId: string;
  name: string;
  hsnSacCode: string;
  isTaxInclusive: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  rates: TaxRateRecord[];
}

export interface HsnSummaryRow {
  hsnSacCode: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

export interface GstPeriodReportResponse {
  periodYm: string;
  summary: {
    netTaxablePaise: number;
    netCgstPaise: number;
    netSgstPaise: number;
    netIgstPaise: number;
    netTotalTaxPaise: number;
  };
  hsnSummary: HsnSummaryRow[];
  invoiceRegister: InvoiceRecord[];
  creditNotes: CreditNoteRecord[];
  gstr1Preparation: {
    periodYm: string;
    autoFilingSupported: boolean;
    disclaimer: string;
    b2cSmallSupplies: {
      invoiceCount: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
    };
    creditNotesCount: number;
    hsnSummary: HsnSummaryRow[];
  };
  gstr3bPreparation: {
    periodYm: string;
    autoFilingSupported: boolean;
    disclaimer: string;
    table3_1_a_outwardTaxable: {
      taxablePaise: number;
      igstPaise: number;
      cgstPaise: number;
      sgstPaise: number;
      cessPaise: number;
    };
  };
}

export interface AuditLogRecord {
  id: string;
  branchId: string;
  deviceId: string | null;
  userId: string | null;
  userRole: string;
  action: string;
  affectedTable: string;
  affectedId: string;
  previousValueJson: unknown;
  newValueJson: unknown;
  reason: string | null;
  occurredAt: string;
}

export interface DbStorageSummary {
  planLabel: string;
  usedBytes: number;
  freeBytes: number;
  quotaBytes: number;
  usedPercent: number;
  checkedAt: string;
  topTables: Array<{
    name: string;
    sizeBytes: number;
    rowCount: number;
  }>;
}

export interface EmployeeRecord {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  phone: string | null;
  email?: string | null;
  role: RoleCode | string;
  roleName: string;
  maxDiscountBps: number;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  metrics: {
    invoiceCount: number;
    cancelledCount: number;
    totalSalesPaise: number;
    totalDiscountsPaise: number;
    refundsCount: number;
  };
}

export interface EmployeeActivityResponse {
  userId: string;
  role: string | null;
  permissions: Array<PermissionCode | string>;
  activityLogs: AuditLogRecord[];
}

export type InventoryUnit = 'KG' | 'G' | 'L' | 'ML' | 'PCS';

export interface IngredientRecord {
  id: string;
  branchId: string;
  name: string;
  unit: InventoryUnit | string;
  currentStock: string;
  reorderLevel: string;
  avgCostPaisePerUnit: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  currentStockNum: number;
  reorderLevelNum: number;
  isLowStock: boolean;
}

export interface SupplierRecord {
  id: string;
  branchId: string;
  name: string;
  phone: string | null;
  gstin: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeRecord {
  id: string;
  productId: string;
  variantId: string | null;
  ingredientId: string;
  quantityPerSale: string;
  unit: InventoryUnit | string;
  createdAt: string;
}

export interface StockMovementRecord {
  id: string;
  branchId: string;
  ingredientId: string;
  movementType: StockMovementType | string;
  quantityDelta: string;
  referenceType: string | null;
  referenceId: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface ExpenseCategoryRecord {
  id: string;
  branchId: string;
  name: string;
  isSystem: boolean;
  createdAt: string;
}

export interface ExpenseRecord {
  id: string;
  branchId: string;
  categoryId: string;
  categoryName: string;
  amountPaise: number;
  expenseDate: string;
  vendorName: string | null;
  paymentMode: 'CASH' | 'UPI' | 'BANK_TRANSFER' | string;
  notes: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface ProfitLossResponse {
  fromDate: string;
  toDate: string;
  isEstimated: boolean;
  disclaimer: string;
  grossSalesPaise: number;
  netTaxableSalesPaise: number;
  refundsPaise: number;
  netRevenuePaise: number;
  rawMaterialsPurchasesPaise: number;
  operatingExpensesPaise: number;
  estimatedGrossProfitPaise: number;
  estimatedNetProfitPaise: number;
  expenseByCategory: Array<{ category: string; totalPaise: number }>;
}

export interface CustomerModuleStatus {
  loyaltyModuleEnabled: boolean;
  note: string;
}

export interface CustomerRecord {
  id: string;
  branchId: string;
  phone: string;
  fullName: string;
  email: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  pointsBalance: number;
  lifetimePoints: number;
  tier: string;
}

export interface RemoteCommandRecord {
  id: string;
  branchId: string;
  targetDeviceId: string;
  commandType: RemoteCommandType | string;
  payloadJson: Record<string, unknown>;
  issuedBy: string;
  issuedAt: string;
  status: RemoteCommandStatus | string;
  acknowledgedAt: string | null;
  ackMessage: string | null;
}

export interface DeviceRecord {
  id: string;
  branchId: string;
  deviceCode: string;
  deviceName: string;
  status: DeviceStatus | string;
  appVersion: string;
  lastSyncAt: string | null;
  lastHeartbeatAt: string | null;
  lastMenuVersion: number;
  pendingUploadCount: number;
  failedUploadCount: number;
  lastBackupAt: string | null;
  dbIntegrityOk: boolean;
  syncAgeMinutes: number | null;
  isStale: boolean;
  recentCommands: RemoteCommandRecord[];
}

export interface EnrollmentCodeResponse {
  deviceId: string;
  deviceCode: string;
  enrollmentCode: string;
  expiresAt: string;
}

export interface SyncEventRecord {
  id: string;
  deviceId: string;
  sequenceNo: number;
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payloadJson: unknown;
  payloadSha256: string;
  status: string;
  receivedAt: string;
}

export interface SyncFailureRecord {
  id: string;
  syncEventId: string | null;
  deviceId: string;
  idempotencyKey: string | null;
  errorCode: string;
  errorMessage: string;
  payloadJson: unknown;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
}

export interface SyncOverviewResponse {
  devices: Array<{
    id: string;
    branchId: string;
    deviceCode: string;
    deviceName: string;
    status: string;
    appVersion: string;
    lastSyncAt: string | null;
    lastHeartbeatAt: string | null;
    lastMenuVersion: number;
    pendingUploadCount: number;
    failedUploadCount: number;
    lastBackupAt: string | null;
    dbIntegrityOk: boolean;
  }>;
  recentEvents: SyncEventRecord[];
  failures: SyncFailureRecord[];
  unresolvedFailuresCount?: number;
}

export interface BranchSettingsRecord {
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
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationUpdateRecord {
  id: string;
  version: string;
  channel: string;
  downloadUrl: string;
  sha256: string;
  signature: string;
  releaseNotes: string;
  isMandatory: boolean;
  publishedBy: string | null;
  publishedAt: string;
}

export interface BackupPolicyResponse {
  backupDir: string;
  retentionDays: number;
  storageDriver: string;
  pgBackupScript: string;
  pgRestoreScript: string;
}
