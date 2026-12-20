import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AuthUserDto, PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { getEnv } from '../../config/env.js';
import {
  newUuid,
  sha256Hex,
  verifyPasswordArgon2id,
} from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  branches,
  permissions,
  rolePermissions,
  roles,
  sessions,
  userRoles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async login(params: {
    username: string;
    password: string;
    deviceId?: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.username, params.username.trim()))
      .limit(1);

    if (!user) {
      const [firstBranch] = await this.dbService.db.select().from(branches).limit(1);
      if (firstBranch) {
        await this.auditService.record({
          branchId: firstBranch.id,
          deviceId: params.deviceId,
          userRole: 'UNKNOWN',
          action: 'LOGIN_FAILED',
          affectedTable: 'users',
          affectedId: params.username,
          reason: 'Unknown username',
        });
      }
      throw new UnauthorizedException('Invalid username or password');
    }

    if (!user.isActive) {
      await this.auditService.record({
        branchId: user.branchId,
        deviceId: params.deviceId,
        userId: user.id,
        userRole: 'INACTIVE',
        action: 'LOGIN_FAILED',
        affectedTable: 'users',
        affectedId: user.id,
        reason: 'Account deactivated',
      });
      throw new UnauthorizedException('Account has been deactivated');
    }

    const valid = await verifyPasswordArgon2id(user.passwordHash, params.password);
    if (!valid) {
      await this.auditService.record({
        branchId: user.branchId,
        deviceId: params.deviceId,
        userId: user.id,
        userRole: 'UNKNOWN',
        action: 'LOGIN_FAILED',
        affectedTable: 'users',
        affectedId: user.id,
        reason: 'Invalid password',
      });
      throw new UnauthorizedException('Invalid username or password');
    }

    const authUser = await this.buildAuthUserDto(user.id);
    const tokens = await this.issueSessionTokens(
      authUser,
      params.deviceId,
      params.ipAddress,
      params.userAgent,
    );

    await this.dbService.db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await this.auditService.record({
      branchId: user.branchId,
      deviceId: params.deviceId,
      userId: user.id,
      userRole: authUser.role,
      action: 'LOGIN_SUCCESS',
      affectedTable: 'users',
      affectedId: user.id,
      newValue: { ipAddress: params.ipAddress ?? null },
    });

    return {
      ...tokens,
      user: authUser,
    };
  }

  async refresh(refreshToken: string) {
    const env = getEnv();
    let payload: { sub: string; sid: string; type?: string };
    try {
      payload = await this.jwtService.verifyAsync<{
        sub: string;
        sid: string;
        type?: string;
      }>(refreshToken, { secret: env.JWT_REFRESH_SECRET });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (payload.type !== 'refresh' || !payload.sid) {
      throw new UnauthorizedException('Invalid token type');
    }

    const tokenHash = sha256Hex(refreshToken);
    const [session] = await this.dbService.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, payload.sid), isNull(sessions.revokedAt)))
      .limit(1);

    if (!session || session.refreshTokenHash !== tokenHash || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh session expired or revoked');
    }

    await this.dbService.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, session.id));

    const authUser = await this.buildAuthUserDto(payload.sub);
    if (!authUser.isActive) {
      throw new UnauthorizedException('Account deactivated');
    }

    const tokens = await this.issueSessionTokens(
      authUser,
      session.deviceId ?? undefined,
      session.ipAddress ?? undefined,
      session.userAgent ?? undefined,
    );
    return { ...tokens, user: authUser };
  }

  async logout(userId: string, refreshToken?: string) {
    const authUser = await this.buildAuthUserDto(userId);
    if (refreshToken) {
      const tokenHash = sha256Hex(refreshToken);
      await this.dbService.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), eq(sessions.refreshTokenHash, tokenHash)));
    } else {
      await this.dbService.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    }

    await this.auditService.record({
      branchId: authUser.branchId,
      userId: authUser.id,
      userRole: authUser.role,
      action: 'LOGOUT',
      affectedTable: 'users',
      affectedId: authUser.id,
    });

    return { ok: true };
  }

  async buildAuthUserDto(userId: string): Promise<AuthUserDto> {
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const assignedRoles = await this.dbService.db
      .select({ roleId: roles.id, roleCode: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id));

    const roleRow = assignedRoles[0];
    if (!roleRow) {
      throw new UnauthorizedException('User has no assigned role');
    }

    const permRows = await this.dbService.db
      .select({ code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, roleRow.roleId));

    return {
      id: user.id,
      branchId: user.branchId,
      username: user.username,
      fullName: user.fullName,
      role: roleRow.roleCode as RoleCode,
      permissions: permRows.map((p) => p.code as PermissionCode),
      maxDiscountBps: user.maxDiscountBps,
      isActive: user.isActive,
    };
  }

  private async issueSessionTokens(
    user: AuthUserDto,
    deviceId?: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const env = getEnv();
    const sessionId = newUuid();
    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, role: user.role, type: 'access' },
      { secret: env.JWT_ACCESS_SECRET, expiresIn: env.JWT_ACCESS_TTL as any },
    );
    const refreshToken = await this.jwtService.signAsync(
      { sub: user.id, sid: sessionId, type: 'refresh' },
      { secret: env.JWT_REFRESH_SECRET, expiresIn: env.JWT_REFRESH_TTL as any },
    );

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await this.dbService.db.insert(sessions).values({
      id: sessionId,
      userId: user.id,
      deviceId: deviceId ?? null,
      refreshTokenHash: sha256Hex(refreshToken),
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
      expiresAt,
    });

    return { accessToken, refreshToken };
  }
}
