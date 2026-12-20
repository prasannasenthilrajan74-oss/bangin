export const RoleCode = {
  ADMIN: 'ADMIN',
  CASHIER: 'CASHIER',
} as const;
export type RoleCode = (typeof RoleCode)[keyof typeof RoleCode];

export const PermissionCode = {
  BILLING_CREATE: 'billing:create',
  ORDER_MANAGE: 'order:manage',
  INVOICE_ISSUE: 'invoice:issue',
  INVOICE_VIEW: 'invoice:view',
  INVOICE_CANCEL: 'invoice:cancel',
  PAYMENT_RECORD: 'payment:record',
  RECEIPT_PRINT: 'receipt:print',
  DISCOUNT_APPLY: 'discount:apply',
  DISCOUNT_UNLIMITED: 'discount:unlimited',
  REFUND_APPROVE: 'refund:approve',
  CASH_SESSION_MANAGE: 'cash_session:manage',
  PRODUCT_READ: 'product:read',
  PRODUCT_WRITE: 'product:write',
  PRICE_WRITE: 'price:write',
  TAX_WRITE: 'tax:write',
  GST_REPORT_READ: 'gst:read',
  AUDIT_READ: 'audit:read',
  EMPLOYEE_MANAGE: 'employee:manage',
  INVENTORY_MANAGE: 'inventory:manage',
  EXPENSE_MANAGE: 'expense:manage',
  DEVICE_MANAGE: 'device:manage',
  SETTINGS_WRITE: 'settings:write',
  BACKUP_MANAGE: 'backup:manage',
} as const;
export type PermissionCode = (typeof PermissionCode)[keyof typeof PermissionCode];

export const OrderType = {
  DINE_IN: 'DINE_IN',
  TAKEAWAY: 'TAKEAWAY',
  PARCEL: 'PARCEL',
  DELIVERY: 'DELIVERY',
} as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];

export const OrderStatus = {
  WAITING: 'WAITING',
  PAID: 'PAID',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const InvoiceStatus = {
  WAITING: 'WAITING',
  PAID: 'PAID',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
} as const;
export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

/**
 * Strictly Cash or manual UPI confirmation (no card terminal / gateway / API).
 */
export const PaymentMethod = {
  CASH: 'CASH',
  UPI: 'UPI',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const ManualConfirmationStatus = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  VOIDED: 'VOIDED',
} as const;
export type ManualConfirmationStatus =
  (typeof ManualConfirmationStatus)[keyof typeof ManualConfirmationStatus];

export const SupplyType = {
  INTRA_STATE: 'INTRA_STATE',
  INTER_STATE: 'INTER_STATE',
} as const;
export type SupplyType = (typeof SupplyType)[keyof typeof SupplyType];

export const DeviceStatus = {
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED',
} as const;
export type DeviceStatus = (typeof DeviceStatus)[keyof typeof DeviceStatus];

export const SyncEventStatus = {
  PENDING: 'PENDING',
  IN_FLIGHT: 'IN_FLIGHT',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  FAILED: 'FAILED',
} as const;
export type SyncEventStatus = (typeof SyncEventStatus)[keyof typeof SyncEventStatus];

export const SyncAckStatus = {
  ACCEPTED: 'ACCEPTED',
  DUPLICATE_IGNORED: 'DUPLICATE_IGNORED',
  REJECTED_PERMANENT: 'REJECTED_PERMANENT',
} as const;
export type SyncAckStatus = (typeof SyncAckStatus)[keyof typeof SyncAckStatus];

export const RemoteCommandType = {
  MENU_SYNC: 'MENU_SYNC',
  PRICE_SYNC: 'PRICE_SYNC',
  DEACTIVATE_USER: 'DEACTIVATE_USER',
  REVOKE_DEVICE: 'REVOKE_DEVICE',
  CONFIG_UPDATE: 'CONFIG_UPDATE',
  APP_UPDATE_NOTIFY: 'APP_UPDATE_NOTIFY',
} as const;
export type RemoteCommandType = (typeof RemoteCommandType)[keyof typeof RemoteCommandType];

export const RemoteCommandStatus = {
  PENDING: 'PENDING',
  DELIVERED: 'DELIVERED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  FAILED: 'FAILED',
} as const;
export type RemoteCommandStatus =
  (typeof RemoteCommandStatus)[keyof typeof RemoteCommandStatus];

export const StockMovementType = {
  OPENING: 'OPENING',
  PURCHASE: 'PURCHASE',
  SALE_DEDUCTION: 'SALE_DEDUCTION',
  ADJUSTMENT: 'ADJUSTMENT',
  WASTAGE: 'WASTAGE',
} as const;
export type StockMovementType =
  (typeof StockMovementType)[keyof typeof StockMovementType];

export const DiscountType = {
  PERCENT: 'PERCENT',
  FLAT: 'FLAT',
} as const;
export type DiscountType = (typeof DiscountType)[keyof typeof DiscountType];
