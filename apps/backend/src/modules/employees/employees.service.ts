import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RemoteCommandStatus, RemoteCommandType, RoleCode } from '@bangin/shared-contracts';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { hashPasswordArgon2id, newUuid } from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  auditLogs,
  devices,
  invoices,
  permissions,
  refunds,
  remoteCommands,
  rolePermissions,
  roles,
  sessions,
  userRoles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listEmployees(branchId: string) {
    const userRows = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.branchId, branchId))
      .orderBy(users.createdAt);

    const urRows = await this.dbService.db
      .select({ userId: userRoles.userId, roleCode: roles.code, roleName: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.branchId, branchId));

    const invRows = await this.dbService.db
      .select()
      .from(invoices)
      .where(eq(invoices.branchId, branchId));

    const refundRows = await this.dbService.db
      .select()
      .from(refunds)
      .where(eq(refunds.branchId, branchId));

    return userRows.map((u) => {
      const role = urRows.find((r) => r.userId === u.id);
      const userInvoices = invRows.filter((i) => i.cashierId === u.id);
      const activeInvoices = userInvoices.filter(
        (i) => i.status !== 'CANCELLED' && i.status !== 'WAITING',
      );
      const cancelledInvoices = userInvoices.filter((i) => i.status === 'CANCELLED');
      const totalSalesPaise = activeInvoices.reduce(
        (s, i) => s + Number(i.grandTotalPaise),
        0,
      );
      const totalDiscountsPaise = activeInvoices.reduce(
        (s, i) => s + Number(i.discountPaise),
        0,
      );
      const userRefunds = refundRows.filter(
        (r) => r.requestedBy === u.id || r.approvedBy === u.id,
      );

      return {
        id: u.id,
        branchId: u.branchId,
        username: u.username,
        fullName: u.fullName,
        phone: u.phone,
        email: u.email,
        role: role?.roleCode ?? RoleCode.CASHIER,
        roleName: role?.roleName ?? 'Cashier',
        maxDiscountBps: u.maxDiscountBps,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        metrics: {
          invoiceCount: activeInvoices.length,
          cancelledCount: cancelledInvoices.length,
          totalSalesPaise,
          totalDiscountsPaise,
          refundsCount: userRefunds.length,
        },
      };
    });
  }

  async createEmployee(params: {
    branchId: string;
    username: string;
    fullName: string;
    phone?: string;
    email?: string;
    password: string;
    roleCode: RoleCode;
    maxDiscountBps?: number;
    adminUserId: string;
    adminRole: string;
  }) {
    const cleanUsername = params.username.trim().toLowerCase();
    const existing = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.username, cleanUsername))
      .limit(1);
    if (existing.length > 0) {
      throw new BadRequestException('Username already exists');
    }

    const [roleRow] = await this.dbService.db
      .select()
      .from(roles)
      .where(eq(roles.code, params.roleCode))
      .limit(1);
    if (!roleRow) throw new BadRequestException('Invalid roleCode');

    const pwdHash = await hashPasswordArgon2id(params.password);
    const userId = newUuid();

    await this.dbService.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id: userId,
        branchId: params.branchId,
        username: cleanUsername,
        fullName: params.fullName.trim(),
        phone: params.phone ?? null,
        email: params.email ? params.email.trim().toLowerCase() : null,
        passwordHash: pwdHash,
        offlinePasswordHash: pwdHash,
        maxDiscountBps: params.maxDiscountBps ?? (params.roleCode === RoleCode.ADMIN ? 10000 : 0),
        isActive: true,
      });

      await tx.insert(userRoles).values({
        userId,
        roleId: roleRow.id,
        branchId: params.branchId,
      });

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.adminUserId,
          userRole: params.adminRole,
          action: 'EMPLOYEE_CREATED',
          affectedTable: 'users',
          affectedId: userId,
          newValue: {
            username: cleanUsername,
            fullName: params.fullName.trim(),
            roleCode: params.roleCode,
          },
        },
        tx,
      );
    });

    return { id: userId, username: cleanUsername, role: params.roleCode };
  }

  async updateEmployee(params: {
    branchId: string;
    targetUserId: string;
    fullName?: string;
    phone?: string | null;
    email?: string | null;
    roleCode?: RoleCode;
    maxDiscountBps?: number;
    isActive?: boolean;
    resetPassword?: string;
    adminUserId: string;
    adminRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, params.targetUserId), eq(users.branchId, params.branchId)))
        .limit(1);
      if (!existing) throw new NotFoundException('Employee not found');

      if (params.targetUserId === params.adminUserId && params.isActive === false) {
        throw new BadRequestException('Cannot deactivate your own active admin account');
      }

      const pwdHash = params.resetPassword
        ? await hashPasswordArgon2id(params.resetPassword)
        : undefined;

      await tx
        .update(users)
        .set({
          fullName: params.fullName?.trim() ?? existing.fullName,
          phone: params.phone !== undefined ? params.phone : existing.phone,
          email:
            params.email !== undefined
              ? params.email
                ? params.email.trim().toLowerCase()
                : null
              : existing.email,
          maxDiscountBps: params.maxDiscountBps ?? existing.maxDiscountBps,
          isActive: params.isActive ?? existing.isActive,
          ...(pwdHash
            ? {
                passwordHash: pwdHash,
                offlinePasswordHash: pwdHash,
                failedAttempts: 0,
                lockedUntil: null,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, params.targetUserId));

      if (params.roleCode) {
        const [roleRow] = await tx
          .select()
          .from(roles)
          .where(eq(roles.code, params.roleCode))
          .limit(1);
        if (!roleRow) throw new BadRequestException('Invalid roleCode');

        await tx.delete(userRoles).where(eq(userRoles.userId, params.targetUserId));
        await tx.insert(userRoles).values({
          userId: params.targetUserId,
          roleId: roleRow.id,
          branchId: params.branchId,
        });
      }

      if (params.isActive === false) {
        await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(and(eq(sessions.userId, params.targetUserId), isNull(sessions.revokedAt)));

        const activeDevices = await tx
          .select()
          .from(devices)
          .where(and(eq(devices.branchId, params.branchId), eq(devices.status, 'ACTIVE')));
        for (const dev of activeDevices) {
          await tx.insert(remoteCommands).values({
            id: newUuid(),
            branchId: params.branchId,
            targetDeviceId: dev.id,
            commandType: RemoteCommandType.DEACTIVATE_USER,
            payloadJson: { userId: params.targetUserId, username: existing.username },
            issuedBy: params.adminUserId,
            status: RemoteCommandStatus.PENDING,
          });
        }
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.adminUserId,
          userRole: params.adminRole,
          action: params.isActive === false ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_UPDATED',
          affectedTable: 'users',
          affectedId: params.targetUserId,
          previousValue: {
            fullName: existing.fullName,
            isActive: existing.isActive,
            maxDiscountBps: existing.maxDiscountBps,
          },
          newValue: {
            fullName: params.fullName ?? existing.fullName,
            isActive: params.isActive ?? existing.isActive,
            maxDiscountBps: params.maxDiscountBps ?? existing.maxDiscountBps,
            roleCode: params.roleCode,
            passwordReset: Boolean(params.resetPassword),
          },
        },
        tx,
      );

      return { id: params.targetUserId, updated: true };
    });
  }

  async getEmployeeActivity(branchId: string, targetUserId: string) {
    const logs = await this.dbService.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.branchId, branchId), eq(auditLogs.userId, targetUserId)))
      .orderBy(desc(auditLogs.occurredAt))
      .limit(200);

    const rolePerms = await this.dbService.db
      .select({ roleCode: roles.code, permCode: permissions.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .innerJoin(rolePermissions, eq(roles.id, rolePermissions.roleId))
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(userRoles.userId, targetUserId));

    return {
      userId: targetUserId,
      role: rolePerms[0]?.roleCode ?? null,
      permissions: rolePerms.map((rp) => rp.permCode),
      activityLogs: logs,
    };
  }
}
