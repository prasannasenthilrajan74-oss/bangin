import type {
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
  SyncAckStatus,
} from './enums.js';

export interface AuthUserDto {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  role: RoleCode;
  permissions: PermissionCode[];
  maxDiscountBps: number;
  isActive: boolean;
}

export interface SyncEventEnvelope<TPayload = unknown> {
  id: string;
  deviceId: string;
  sequenceNo: number;
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: TPayload;
  payloadSha256: string;
  createdAt: string;
}

export interface SyncPushRequest {
  deviceId: string;
  events: SyncEventEnvelope[];
}

export interface SyncPushItemResult {
  eventId: string;
  idempotencyKey: string;
  ackStatus: SyncAckStatus;
  errorCode?: string;
  errorMessage?: string;
}

export interface SyncPushResponse {
  batchAckId: string;
  serverReceivedAt: string;
  results: SyncPushItemResult[];
}

export interface SyncMenuPayload {
  menuVersion: number;
  checksumSha256: string;
  branch: {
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
  };
  taxCategories: Array<{
    id: string;
    name: string;
    hsnSacCode: string;
    isTaxInclusive: boolean;
    isActive: boolean;
    cgstBps: number;
    sgstBps: number;
    igstBps: number;
    effectiveFrom: string;
  }>;
  categories: Array<{
    id: string;
    parentId: string | null;
    name: string;
    displayOrder: number;
    isActive: boolean;
  }>;
  products: Array<{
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
    variants: Array<{
      id: string;
      name: string;
      pricePaise: number;
      skuSuffix: string | null;
      isDefault: boolean;
      isActive: boolean;
    }>;
    addonIds: string[];
  }>;
  addons: Array<{
    id: string;
    name: string;
    addonType: string;
    pricePaise: number;
    taxCategoryId: string;
    isAvailable: boolean;
    isActive: boolean;
  }>;
  combos: Array<{
    id: string;
    productId: string;
    bundlePricePaise: number;
    isActive: boolean;
    items: Array<{
      componentProductId: string;
      componentVariantId: string | null;
      quantity: number;
    }>;
  }>;
}

export interface SyncPullUserRecord {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  role: RoleCode;
  permissions: PermissionCode[];
  offlinePasswordHash: string;
  maxDiscountBps: number;
  isActive: boolean;
  updatedAt: string;
}

export interface SyncRemoteCommandDto {
  id: string;
  commandType: RemoteCommandType;
  payload: Record<string, unknown>;
  issuedAt: string;
}

export interface SyncPullResponse {
  serverTime: string;
  latestMenuVersion: number;
  menu: SyncMenuPayload | null;
  users: SyncPullUserRecord[];
  pendingCommands: SyncRemoteCommandDto[];
  latestAppUpdate: {
    version: string;
    downloadUrl: string;
    sha256: string;
    signature: string;
    releaseNotes: string;
    isMandatory: boolean;
  } | null;
  deviceStatus: DeviceStatus;
}

export interface SyncAckRequest {
  deviceId: string;
  appliedMenuVersion: number;
  commandResults: Array<{
    commandId: string;
    status: Extract<RemoteCommandStatus, 'ACKNOWLEDGED' | 'FAILED'>;
    message?: string;
  }>;
  telemetry: {
    appVersion: string;
    pendingUploadCount: number;
    failedUploadCount: number;
    lastBackupAt: string | null;
    dbIntegrityOk: boolean;
  };
}

export interface InvoiceSyncPayload {
  order: {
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
  };
  invoice: {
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
    supplyType: SupplyType;
    customerId: string | null;
    cashierId: string;
    status: InvoiceStatus;
    subtotalPaise: number;
    discountPaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    roundOffPaise: number;
    grandTotalPaise: number;
    issuedAt: string;
  };
  items: Array<{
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
  }>;
  payments: Array<{
    id: string;
    invoiceId: string;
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
  }>;
  stockDeductions?: Array<{
    id: string;
    ingredientId: string;
    movementType: StockMovementType;
    quantityDeltaMicros: number;
    referenceType: string;
    referenceId: string;
    createdBy: string;
    createdAt: string;
  }>;
}
