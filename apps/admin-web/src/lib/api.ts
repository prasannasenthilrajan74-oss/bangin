import { RoleCode, type RemoteCommandType } from '@bangin/shared-contracts';
import type {
  AddonRecord,
  ApplicationUpdateRecord,
  AuditLogRecord,
  AuthSessionResponse,
  AuthUserDto,
  BackupPolicyResponse,
  BranchSettingsRecord,
  CashSessionRecord,
  CategoryRecord,
  CustomerModuleStatus,
  CustomerRecord,
  DailyClosingRecord,
  DashboardOverviewResponse,
  DbStorageSummary,
  DeviceRecord,
  EmployeeActivityResponse,
  EmployeeRecord,
  EnrollmentCodeResponse,
  ExpenseCategoryRecord,
  ExpenseRecord,
  FoodType,
  GstPeriodReportResponse,
  ImportCatalogPayload,
  IngredientRecord,
  InventoryUnit,
  InvoiceDetailResponse,
  InvoiceListItem,
  OrderRecord,
  PriceHistoryItem,
  ProductItem,
  ProfitLossResponse,
  RecipeRecord,
  SalesBreakdownsResponse,
  StockMovementRecord,
  SupplierRecord,
  SyncMenuPayload,
  SyncOverviewResponse,
  TaxCategoryWithRates,
} from './types';

const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  const base = (configured && configured.trim().length > 0 ? configured : DEFAULT_API_BASE_URL).trim();
  return base.replace(/\/+$/, '');
}

export function resolveAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  try {
    const origin = new URL(base).origin;
    return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
  } catch {
    return path;
  }
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(params: {
    statusCode: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }
}

const STORAGE_KEYS = {
  accessToken: 'bangin_admin_access_token',
  refreshToken: 'bangin_admin_refresh_token',
  user: 'bangin_admin_user',
} as const;

export interface StoredAuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: AuthUserDto | null;
}

/** Retire persistent credentials so shared machines don't retain old logins. */
function removeLegacyAuth(): void {
  try {
    for (const key of Object.values(STORAGE_KEYS)) localStorage.removeItem(key);
  } catch {
    console.warn('Persistent storage is inaccessible. Check browser privacy settings.');
  }
}

removeLegacyAuth();

/** Restore the current tab's session after a reload. */
export function loadStoredAuth(): StoredAuthState {
  try {
    const accessToken = sessionStorage.getItem(STORAGE_KEYS.accessToken);
    const refreshToken = sessionStorage.getItem(STORAGE_KEYS.refreshToken);
    const rawUser = sessionStorage.getItem(STORAGE_KEYS.user);
    const user = rawUser ? (JSON.parse(rawUser) as AuthUserDto) : null;
    return { accessToken, refreshToken, user };
  } catch {
    return { accessToken: null, refreshToken: null, user: null };
  }
}

/** Keep credentials scoped to this tab and roll back partial writes. */
export function saveStoredAuth(session: AuthSessionResponse): void {
  try {
    sessionStorage.setItem(STORAGE_KEYS.accessToken, session.accessToken);
    sessionStorage.setItem(STORAGE_KEYS.refreshToken, session.refreshToken);
    sessionStorage.setItem(STORAGE_KEYS.user, JSON.stringify(session.user));
  } catch {
    clearStoredAuth();
    throw new Error('Enable browser session storage to sign in.');
  }
}

/** Remove the current tab's credentials on logout or expiration. */
export function clearStoredAuth(): void {
  try {
    for (const key of Object.values(STORAGE_KEYS)) sessionStorage.removeItem(key);
  } catch {
    console.warn('Could not clear session storage. Close this tab to finish signing out.');
  }
}

type AuthInvalidatedListener = () => void;
const authInvalidatedListeners = new Set<AuthInvalidatedListener>();

export function onAuthInvalidated(listener: AuthInvalidatedListener): () => void {
  authInvalidatedListeners.add(listener);
  return () => {
    authInvalidatedListeners.delete(listener);
  };
}

function notifyAuthInvalidated(): void {
  clearStoredAuth();
  for (const listener of authInvalidatedListeners) {
    listener();
  }
}

let activeRefreshPromise: Promise<AuthSessionResponse> | null = null;

async function refreshAccessToken(): Promise<AuthSessionResponse> {
  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    const { refreshToken } = loadStoredAuth();
    if (!refreshToken) {
      throw new ApiError({
        statusCode: 401,
        code: 'NO_REFRESH_TOKEN',
        message: 'Session expired. Please sign in again.',
      });
    }

    const res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!res.ok) {
      const err = await parseErrorResponse(res);
      throw err;
    }

    const data = (await res.json()) as AuthSessionResponse;
    if (data.user.role !== RoleCode.ADMIN || !data.user.isActive) {
      throw new ApiError({
        statusCode: 403,
        code: 'ADMIN_REQUIRED',
        message: 'Administrator privileges are required for the Admin Portal.',
      });
    }
    if (loadStoredAuth().refreshToken !== refreshToken) {
      throw new Error('The session changed during refresh.');
    }
    saveStoredAuth(data);
    return data;
  })().finally(() => {
    activeRefreshPromise = null;
  });

  return activeRefreshPromise;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> | null = null;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  return new ApiError({
    statusCode: res.status,
    code: typeof body?.code === 'string' ? body.code : `HTTP_${res.status}`,
    message:
      typeof body?.message === 'string' && body.message.trim()
        ? body.message
        : res.statusText || 'Request failed',
    details: body?.details,
    requestId: typeof body?.requestId === 'string' ? body.requestId : undefined,
  });
}

function buildQuery(params?: Record<string, string | number | boolean | undefined | null>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      search.set(k, String(v));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  skipAuth?: boolean;
  isRetry?: boolean;
}

async function executeFetch(path: string, opts: RequestOptions = {}): Promise<Response> {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {};
  const isFormData = typeof FormData !== 'undefined' && opts.body instanceof FormData;

  if (!isFormData && opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!opts.skipAuth) {
    const { accessToken } = loadStoredAuth();
    if (accessToken) {
      headers['Authorization'] = `Bearer ${accessToken}`;
    }
  }

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body: isFormData
      ? (opts.body as FormData)
      : opts.body !== undefined
        ? JSON.stringify(opts.body)
        : undefined,
  });

  if (res.status === 401 && !opts.skipAuth && !opts.isRetry && !path.startsWith('/auth/')) {
    try {
      await refreshAccessToken();
      return executeFetch(path, { ...opts, isRetry: true });
    } catch (refreshErr) {
      notifyAuthInvalidated();
      throw refreshErr;
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  return res;
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await executeFetch(path, opts);
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function apiDownload(path: string, fallbackFilename: string): Promise<void> {
  const res = await executeFetch(path, { method: 'GET' });
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;
  triggerBlobDownload(blob, filename);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(objectUrl);
}

export const api = {
  auth: {
    login(payload: { username: string; password: string }) {
      return apiRequest<AuthSessionResponse>('/auth/login', {
        method: 'POST',
        body: payload,
        skipAuth: true,
      });
    },
    refresh(refreshToken: string) {
      return apiRequest<AuthSessionResponse>('/auth/refresh', {
        method: 'POST',
        body: { refreshToken },
        skipAuth: true,
      });
    },
    logout(refreshToken?: string) {
      return apiRequest<{ ok: boolean }>('/auth/logout', {
        method: 'POST',
        body: refreshToken ? { refreshToken } : {},
      });
    },
    requestPasswordResetOtp(payload: { username?: string; email: string }) {
      return apiRequest<{ ok: boolean; message: string }>('/auth/password-reset/request', {
        method: 'POST',
        body: payload,
        skipAuth: true,
      });
    },
    confirmPasswordResetOtp(payload: {
      username?: string;
      email: string;
      otp: string;
      newPassword: string;
    }) {
      return apiRequest<{ ok: boolean; message: string }>('/auth/password-reset/confirm', {
        method: 'POST',
        body: payload,
        skipAuth: true,
      });
    },
    me() {
      return apiRequest<AuthUserDto>('/auth/me');
    },
  },

  health() {
    return apiRequest<{ status: string; service: string; timestamp: string }>('/health', {
      skipAuth: true,
    });
  },

  dashboard: {
    overview(params?: { from?: string; to?: string }) {
      return apiRequest<DashboardOverviewResponse>(`/dashboard/overview${buildQuery(params)}`);
    },
    cashClosings() {
      return apiRequest<{
        closings: DailyClosingRecord[];
        sessions: CashSessionRecord[];
      }>('/cash-closings');
    },
  },

  sales: {
    invoices(params?: {
      query?: string;
      status?: string;
      cashierId?: string;
      from?: string;
      to?: string;
    }) {
      return apiRequest<InvoiceListItem[]>(`/sales/invoices${buildQuery(params)}`);
    },
    invoiceDetail(id: string) {
      return apiRequest<InvoiceDetailResponse>(`/sales/invoices/${encodeURIComponent(id)}`);
    },
    issueRefund(
      id: string,
      payload: { amountPaise: number; refundMethod: 'CASH' | 'UPI_MANUAL'; reason: string },
    ) {
      return apiRequest<{ refundId: string; creditNoteNumber: string; amountPaise: number }>(
        `/sales/invoices/${encodeURIComponent(id)}/refund`,
        { method: 'POST', body: payload },
      );
    },
    cancelInvoice(id: string, reason: string) {
      return apiRequest<{ id: string; status: string }>(
        `/sales/invoices/${encodeURIComponent(id)}/cancel`,
        { method: 'POST', body: { reason } },
      );
    },
    breakdowns(params?: { from?: string; to?: string }) {
      return apiRequest<SalesBreakdownsResponse>(`/sales/breakdowns${buildQuery(params)}`);
    },
    exportReport(params: { format: 'csv' | 'xlsx' | 'pdf'; from?: string; to?: string }) {
      return apiDownload(
        `/sales/reports/export${buildQuery(params)}`,
        `sales-report.${params.format}`,
      );
    },
  },

  orders: {
    list() {
      return apiRequest<OrderRecord[]>('/orders');
    },
  },

  categories: {
    list() {
      return apiRequest<CategoryRecord[]>('/categories');
    },
    create(payload: { name: string; parentId?: string; displayOrder?: number }) {
      return apiRequest<{ category: CategoryRecord; menuVersion: number }>('/categories', {
        method: 'POST',
        body: payload,
      });
    },
    update(id: string, payload: { name?: string; displayOrder?: number; isActive?: boolean }) {
      return apiRequest<{ category: CategoryRecord; menuVersion: number }>(
        `/categories/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: payload },
      );
    },
  },

  products: {
    list() {
      return apiRequest<ProductItem[]>('/products');
    },
    snapshot() {
      return apiRequest<SyncMenuPayload>('/menu/snapshot');
    },
    create(payload: {
      categoryId: string;
      sku?: string;
      name: string;
      description?: string;
      imageUrl?: string;
      basePricePaise: number;
      taxCategoryId: string;
      hsnSacCode?: string;
      foodType?: FoodType;
      isAvailable?: boolean;
      isCombo?: boolean;
      variants?: Array<{ name: string; pricePaise: number; skuSuffix?: string; isDefault?: boolean }>;
      addonIds?: string[];
      comboItems?: Array<{
        componentProductId: string;
        componentVariantId?: string;
        quantity: number;
      }>;
    }) {
      return apiRequest<{ product: ProductItem; menuVersion: number }>('/products', {
        method: 'POST',
        body: payload,
      });
    },
    update(
      id: string,
      payload: {
        categoryId?: string;
        sku?: string | null;
        name?: string;
        description?: string | null;
        imageUrl?: string | null;
        taxCategoryId?: string;
        hsnSacCode?: string;
        foodType?: FoodType;
        isAvailable?: boolean;
        isActive?: boolean;
        addonIds?: string[];
      },
    ) {
      return apiRequest<{ product: ProductItem; menuVersion: number }>(
        `/products/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: payload },
      );
    },
    addVariant(
      productId: string,
      payload: { name: string; pricePaise: number; skuSuffix?: string; isDefault?: boolean },
    ) {
      return apiRequest<{ variant: unknown; menuVersion: number }>(
        `/products/${encodeURIComponent(productId)}/variants`,
        { method: 'POST', body: payload },
      );
    },
    uploadImage(productId: string, file: File) {
      const formData = new FormData();
      formData.append('file', file);
      return apiRequest<{ product: ProductItem; menuVersion: number }>(
        `/products/${encodeURIComponent(productId)}/image`,
        { method: 'POST', body: formData },
      );
    },
    importCatalog(payload: ImportCatalogPayload) {
      return apiRequest<{ createdCategories: number; createdProducts: number; menuVersion: number }>(
        '/products/import',
        { method: 'POST', body: payload },
      );
    },
    exportCatalog() {
      return apiRequest<SyncMenuPayload>('/products/export');
    },
  },

  addons: {
    list() {
      return apiRequest<AddonRecord[]>('/addons');
    },
    create(payload: {
      name: string;
      addonType: 'DIP' | 'TOPPING' | 'MODIFIER';
      pricePaise: number;
      taxCategoryId: string;
    }) {
      return apiRequest<{ addon: AddonRecord; menuVersion: number }>('/addons', {
        method: 'POST',
        body: payload,
      });
    },
  },

  pricing: {
    change(payload: {
      entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO';
      entityId: string;
      newPricePaise: number;
      reason: string;
      scheduledFor?: string;
    }) {
      return apiRequest<{ priceHistory: PriceHistoryItem; menuVersion: number | null }>(
        '/pricing/change',
        { method: 'POST', body: payload },
      );
    },
    schedule(payload: {
      entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO';
      entityId: string;
      newPricePaise: number;
      reason: string;
      scheduledFor: string;
    }) {
      return apiRequest<{ priceHistory: PriceHistoryItem; menuVersion: number | null }>(
        '/pricing/schedule',
        { method: 'POST', body: payload },
      );
    },
    history() {
      return apiRequest<PriceHistoryItem[]>('/pricing/history');
    },
  },

  gst: {
    taxCategories() {
      return apiRequest<TaxCategoryWithRates[]>('/gst/tax-categories');
    },
    createTaxCategory(payload: {
      name: string;
      hsnSacCode: string;
      isTaxInclusive: boolean;
      cgstBps: number;
      sgstBps: number;
      igstBps: number;
    }) {
      return apiRequest('/gst/tax-categories', { method: 'POST', body: payload });
    },
    addTaxRate(payload: {
      taxCategoryId: string;
      cgstBps: number;
      sgstBps: number;
      igstBps: number;
      effectiveFrom: string;
    }) {
      return apiRequest('/gst/tax-rates', { method: 'POST', body: payload });
    },
    summary(period: string) {
      return apiRequest<GstPeriodReportResponse>(`/gst/reports/summary${buildQuery({ period })}`);
    },
    prepare(period: string) {
      return apiRequest<GstPeriodReportResponse>(`/gst/reports/prepare${buildQuery({ period })}`, {
        method: 'POST',
      });
    },
    exportCsv(period: string) {
      return apiDownload(`/gst/reports/export${buildQuery({ period })}`, `gst-hsn-${period}.csv`);
    },
  },

  audits: {
    list(params?: {
      action?: string;
      userId?: string;
      affectedTable?: string;
      from?: string;
      to?: string;
      limit?: number;
    }) {
      return apiRequest<AuditLogRecord[]>(`/audits${buildQuery(params)}`);
    },
    dbStorage() {
      return apiRequest<DbStorageSummary>('/audits/db-storage');
    },
  },

  employees: {
    list() {
      return apiRequest<EmployeeRecord[]>('/employees');
    },
    create(payload: {
      username: string;
      fullName: string;
      phone?: string;
      email?: string;
      password: string;
      roleCode: RoleCode;
      maxDiscountBps?: number;
    }) {
      return apiRequest<{ id: string; username: string; role: RoleCode }>('/employees', {
        method: 'POST',
        body: payload,
      });
    },
    update(
      id: string,
      payload: {
        fullName?: string;
        phone?: string | null;
        email?: string | null;
        roleCode?: RoleCode;
        maxDiscountBps?: number;
        isActive?: boolean;
        resetPassword?: string;
      },
    ) {
      return apiRequest<{ id: string; updated: boolean }>(`/employees/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      });
    },
    activity(id: string) {
      return apiRequest<EmployeeActivityResponse>(`/employees/${encodeURIComponent(id)}/activity`);
    },
  },

  inventory: {
    ingredients() {
      return apiRequest<IngredientRecord[]>('/inventory/ingredients');
    },
    createIngredient(payload: {
      name: string;
      unit: InventoryUnit;
      initialStock: number;
      reorderLevel: number;
      avgCostPaisePerUnit: number;
    }) {
      return apiRequest('/inventory/ingredients', { method: 'POST', body: payload });
    },
    suppliers() {
      return apiRequest<SupplierRecord[]>('/inventory/suppliers');
    },
    createSupplier(payload: { name: string; phone?: string; gstin?: string; address?: string }) {
      return apiRequest<SupplierRecord>('/inventory/suppliers', { method: 'POST', body: payload });
    },
    recordPurchase(payload: {
      supplierId: string;
      billNumber: string;
      purchaseDate: string;
      notes?: string;
      items: Array<{ ingredientId: string; quantity: number; unitCostPaise: number }>;
    }) {
      return apiRequest('/inventory/purchases', { method: 'POST', body: payload });
    },
    adjustStock(payload: {
      ingredientId: string;
      quantityDelta: number;
      movementType: 'ADJUSTMENT' | 'WASTAGE';
      reason: string;
    }) {
      return apiRequest('/inventory/adjustments', { method: 'POST', body: payload });
    },
    recipes() {
      return apiRequest<RecipeRecord[]>('/inventory/recipes');
    },
    setRecipe(
      productId: string,
      payload: {
        variantId?: string | null;
        items: Array<{ ingredientId: string; quantityPerSale: number; unit: InventoryUnit }>;
      },
    ) {
      return apiRequest(`/inventory/recipes/${encodeURIComponent(productId)}`, {
        method: 'POST',
        body: payload,
      });
    },
    movements() {
      return apiRequest<StockMovementRecord[]>('/inventory/movements');
    },
  },

  expenses: {
    categories() {
      return apiRequest<ExpenseCategoryRecord[]>('/expenses/categories');
    },
    list(params?: { from?: string; to?: string }) {
      return apiRequest<ExpenseRecord[]>(`/expenses${buildQuery(params)}`);
    },
    create(payload: {
      categoryId: string;
      amountPaise: number;
      expenseDate: string;
      vendorName?: string;
      paymentMode: 'CASH' | 'UPI' | 'BANK_TRANSFER';
      notes?: string;
    }) {
      return apiRequest<ExpenseRecord>('/expenses', { method: 'POST', body: payload });
    },
    profitLoss(params?: { from?: string; to?: string }) {
      return apiRequest<ProfitLossResponse>(`/analytics/profit-loss${buildQuery(params)}`);
    },
  },

  customers: {
    status() {
      return apiRequest<CustomerModuleStatus>('/customers/status');
    },
    list() {
      return apiRequest<CustomerRecord[]>('/customers');
    },
    create(payload: { phone: string; fullName: string; email?: string }) {
      return apiRequest<CustomerRecord>('/customers', { method: 'POST', body: payload });
    },
  },

  devices: {
    list() {
      return apiRequest<DeviceRecord[]>('/devices');
    },
    createEnrollmentCode(payload: { deviceName: string; deviceCode: string }) {
      return apiRequest<EnrollmentCodeResponse>('/devices/enrollment-codes', {
        method: 'POST',
        body: payload,
      });
    },
    sendCommand(
      deviceId: string,
      payload: { commandType: RemoteCommandType; payload: Record<string, unknown> },
    ) {
      return apiRequest<{ commandId: string; status: string }>(
        `/devices/${encodeURIComponent(deviceId)}/commands`,
        { method: 'POST', body: payload },
      );
    },
    deactivate(deviceId: string, reason: string) {
      return apiRequest<{ id: string; status: string }>(
        `/devices/${encodeURIComponent(deviceId)}/deactivate`,
        { method: 'POST', body: { reason } },
      );
    },
  },

  sync: {
    overview() {
      return apiRequest<SyncOverviewResponse>('/sync/overview');
    },
    resolveFailure(id: string, note?: string) {
      return apiRequest(`/sync/failures/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        body: note ? { note } : {},
      });
    },
    resolveAllFailures(note?: string) {
      return apiRequest<{ resolvedCount: number }>('/sync/failures/resolve-all', {
        method: 'POST',
        body: note ? { note } : {},
      });
    },
  },

  settings: {
    getBranch() {
      return apiRequest<BranchSettingsRecord>('/settings/branch');
    },
    updateBranch(payload: {
      brandName?: string;
      name?: string;
      address?: string;
      phone?: string;
      stateCode?: string;
      gstin?: string | null;
      receiptHeader?: string | null;
      receiptFooter?: string | null;
    }) {
      return apiRequest<{ branch: BranchSettingsRecord; menuVersion: number }>('/settings/branch', {
        method: 'PATCH',
        body: payload,
      });
    },
    listUpdates() {
      return apiRequest<ApplicationUpdateRecord[]>('/settings/updates');
    },
    publishUpdate(payload: {
      version: string;
      downloadUrl: string;
      sha256: string;
      signature: string;
      releaseNotes: string;
      isMandatory?: boolean;
    }) {
      return apiRequest<ApplicationUpdateRecord>('/settings/updates', {
        method: 'POST',
        body: payload,
      });
    },
    backupPolicy() {
      return apiRequest<BackupPolicyResponse>('/settings/backups');
    },
  },
};
