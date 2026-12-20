import type { PermissionCode, RoleCode } from '@bangin/shared-contracts';

export interface AuthenticatedUser {
  id: string;
  branchId: string;
  username: string;
  fullName: string;
  role: RoleCode;
  permissions: PermissionCode[];
  maxDiscountBps: number;
}

export interface AuthenticatedDevice {
  id: string;
  branchId: string;
  deviceCode: string;
  deviceName: string;
  status: string;
}

export interface AppRequest {
  user?: AuthenticatedUser;
  device?: AuthenticatedDevice;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}
