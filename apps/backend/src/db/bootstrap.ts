import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { eq } from 'drizzle-orm';
import { getEnv } from '../config/env.js';
import { hashPasswordArgon2id, newUuid, sha256Hex } from '../common/utils/crypto.js';
import type { AppDb } from './database.service.js';
import {
  branches,
  expenseCategories,
  menuVersions,
  permissions,
  rolePermissions,
  roles,
  taxCategories,
  taxRates,
  userRoles,
  users,
} from './schema.js';

const ADMIN_PERMISSIONS: PermissionCode[] = Object.values(PermissionCode);

const CASHIER_PERMISSIONS: PermissionCode[] = [
  PermissionCode.BILLING_CREATE,
  PermissionCode.ORDER_MANAGE,
  PermissionCode.INVOICE_ISSUE,
  PermissionCode.INVOICE_VIEW,
  PermissionCode.INVOICE_CANCEL,
  PermissionCode.PAYMENT_RECORD,
  PermissionCode.RECEIPT_PRINT,
  PermissionCode.CASH_SESSION_MANAGE,
  PermissionCode.PRODUCT_READ,
];

export interface BootstrapResult {
  branchId: string;
  adminRoleId: string;
  cashierRoleId: string;
  adminUserId: string;
  defaultTaxCategoryId: string;
}

export async function bootstrapCoreData(db: AppDb): Promise<BootstrapResult> {
  const env = getEnv();

  // 1. Ensure Permissions
  const allPermCodes = Object.values(PermissionCode);
  const existingPerms = await db.select().from(permissions);
  const permMap = new Map(existingPerms.map((p) => [p.code, p.id]));

  for (const code of allPermCodes) {
    if (!permMap.has(code)) {
      const id = newUuid();
      await db.insert(permissions).values({ id, code, description: code });
      permMap.set(code, id);
    }
  }

  // 2. Ensure Roles & Role Permissions
  const existingRoles = await db.select().from(roles);
  const roleMap = new Map(existingRoles.map((r) => [r.code, r.id]));

  if (!roleMap.has(RoleCode.ADMIN)) {
    const id = newUuid();
    await db.insert(roles).values({
      id,
      code: RoleCode.ADMIN,
      name: 'Administrator',
      description: 'Full business management, pricing, GST, audit, employee & system access',
    });
    roleMap.set(RoleCode.ADMIN, id);
  }
  if (!roleMap.has(RoleCode.CASHIER)) {
    const id = newUuid();
    await db.insert(roles).values({
      id,
      code: RoleCode.CASHIER,
      name: 'Cashier',
      description: 'POS billing, order quantities, payment recording, receipts, cash closing',
    });
    roleMap.set(RoleCode.CASHIER, id);
  }

  const adminRoleId = roleMap.get(RoleCode.ADMIN)!;
  const cashierRoleId = roleMap.get(RoleCode.CASHIER)!;

  for (const code of ADMIN_PERMISSIONS) {
    await db
      .insert(rolePermissions)
      .values({ roleId: adminRoleId, permissionId: permMap.get(code)! })
      .onConflictDoNothing();
  }
  for (const code of CASHIER_PERMISSIONS) {
    await db
      .insert(rolePermissions)
      .values({ roleId: cashierRoleId, permissionId: permMap.get(code)! })
      .onConflictDoNothing();
  }

  // 3. Ensure Primary Branch
  const existingBranches = await db.select().from(branches);
  let branchId: string;
  if (existingBranches.length === 0) {
    branchId = newUuid();
    await db.insert(branches).values({
      id: branchId,
      brandName: env.INITIAL_BRAND_NAME,
      branchCode: env.INITIAL_BRANCH_CODE,
      name: env.INITIAL_BRANCH_NAME,
      address: 'Configure shop address in Admin Settings',
      phone: '95851 95800',
      stateCode: env.INITIAL_STATE_CODE,
      gstin: env.INITIAL_GSTIN || null,
      receiptHeader: `${env.INITIAL_BRAND_NAME} — Fresh & Crispy`,
      receiptFooter: 'Prices include 5% GST | Thank you for visiting!',
      isActive: true,
    });
  } else {
    branchId = existingBranches[0].id;
  }

  // 4. Ensure Initial Admin Account
  const existingUsers = await db
    .select()
    .from(users)
    .where(eq(users.username, env.INITIAL_ADMIN_USERNAME));

  let adminUserId: string;
  if (existingUsers.length === 0) {
    adminUserId = newUuid();
    const pwdHash = await hashPasswordArgon2id(env.INITIAL_ADMIN_PASSWORD);
    await db.insert(users).values({
      id: adminUserId,
      branchId,
      username: env.INITIAL_ADMIN_USERNAME,
      fullName: env.INITIAL_ADMIN_FULL_NAME,
      passwordHash: pwdHash,
      offlinePasswordHash: pwdHash,
      maxDiscountBps: 10000,
      isActive: true,
    });
    await db.insert(userRoles).values({
      userId: adminUserId,
      roleId: adminRoleId,
      branchId,
    });
  } else {
    adminUserId = existingUsers[0].id;
  }

  // 5. Ensure Default Configurable 5% GST Category (2.5% CGST + 2.5% SGST)
  const existingTaxCats = await db.select().from(taxCategories);
  let defaultTaxCategoryId: string;
  if (existingTaxCats.length === 0) {
    defaultTaxCategoryId = newUuid();
    await db.insert(taxCategories).values({
      id: defaultTaxCategoryId,
      branchId,
      name: 'Restaurant Service 5% (2.5% CGST + 2.5% SGST)',
      hsnSacCode: '996331',
      isTaxInclusive: true,
      isActive: true,
    });
    await db.insert(taxRates).values({
      id: newUuid(),
      taxCategoryId: defaultTaxCategoryId,
      cgstBps: 250,
      sgstBps: 250,
      igstBps: 500,
      cessBps: 0,
      effectiveFrom: new Date('2024-01-01T00:00:00Z'),
    });
  } else {
    defaultTaxCategoryId = existingTaxCats[0].id;
  }

  // 6. Ensure Default Expense Categories
  const defaultExpCategories = [
    'Rent',
    'Electricity',
    'Salaries',
    'Raw Materials',
    'Packaging',
    'Maintenance',
    'Transportation',
    'Other',
  ];
  for (const name of defaultExpCategories) {
    await db
      .insert(expenseCategories)
      .values({
        id: newUuid(),
        branchId,
        name,
        isSystem: true,
      })
      .onConflictDoNothing();
  }

  // 7. Ensure Initial Menu Version 1
  const existingVersions = await db.select().from(menuVersions);
  if (existingVersions.length === 0) {
    await db.insert(menuVersions).values({
      version: 1,
      branchId,
      checksumSha256: sha256Hex('initial-empty-menu-v1'),
      publishedBy: adminUserId,
      notes: 'Initial bootstrap menu version',
    });
  }

  return {
    branchId,
    adminRoleId,
    cashierRoleId,
    adminUserId,
    defaultTaxCategoryId,
  };
}
