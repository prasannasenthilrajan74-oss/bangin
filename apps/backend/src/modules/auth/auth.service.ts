import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RoleCode, type AuthUserDto, type PermissionCode } from '@bangin/shared-contracts';
import { randomInt } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { getEnv } from '../../config/env.js';
import {
  constantTimeHexEqual,
  hashPasswordArgon2id,
  newUuid,
  sha256Hex,
  verifyPasswordArgon2id,
} from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  branches,
  passwordResetOtps,
  permissions,
  rolePermissions,
  roles,
  sessions,
  userRoles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { ResendEmailService } from './resend-email.service.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function hashOtpCode(otpId: string, userId: string, otp: string): string {
  const env = getEnv();
  return sha256Hex(`${env.JWT_ACCESS_SECRET}:${otpId}:${userId}:${otp.trim()}`);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(ResendEmailService) private readonly emailService: ResendEmailService,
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

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const remainingMins = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000),
      );
      await this.auditService.record({
        branchId: user.branchId,
        deviceId: params.deviceId,
        userId: user.id,
        userRole: 'LOCKED',
        action: 'LOGIN_FAILED',
        affectedTable: 'users',
        affectedId: user.id,
        reason: `Account locked (${remainingMins}m remaining)`,
      });
      throw new HttpException(
        `Account temporarily locked due to repeated failed logins. Try again in ${remainingMins} minute(s) or reset password via OTP.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const valid = await verifyPasswordArgon2id(user.passwordHash, params.password);
    if (!valid) {
      const nextAttempts = (user.failedAttempts ?? 0) + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
      const lockedUntil = shouldLock ? new Date(Date.now() + LOGIN_LOCKOUT_MS) : null;

      await this.dbService.db
        .update(users)
        .set({
          failedAttempts: nextAttempts,
          lockedUntil,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      await this.auditService.record({
        branchId: user.branchId,
        deviceId: params.deviceId,
        userId: user.id,
        userRole: 'UNKNOWN',
        action: shouldLock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        affectedTable: 'users',
        affectedId: user.id,
        newValue: { failedAttempts: nextAttempts, lockedUntil: lockedUntil?.toISOString() ?? null },
        reason: shouldLock ? 'Locked after 5 failed login attempts' : 'Invalid password',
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
      .set({
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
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

    if (
      !session ||
      !constantTimeHexEqual(session.refreshTokenHash, tokenHash) ||
      session.expiresAt < new Date()
    ) {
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

  async requestAdminPasswordResetOtp(params: {
    username?: string;
    email: string;
    ipAddress?: string;
  }) {
    const genericResp = {
      ok: true,
      message:
        'If a matching administrator recovery email is registered, a 6-digit OTP has been sent.',
    };

    const env = getEnv();
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanUsername = (params.username?.trim() || 'admin').toLowerCase();

    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.username, cleanUsername))
      .limit(1);

    if (!user || !user.isActive) return genericResp;

    const assignedRoles = await this.dbService.db
      .select({ roleCode: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id));
    if (!assignedRoles.some((r) => r.roleCode === RoleCode.ADMIN)) {
      return genericResp;
    }

    const registeredEmail = (user.email || env.ADMIN_RECOVERY_EMAIL || '').trim().toLowerCase();
    if (!registeredEmail || registeredEmail !== cleanEmail) {
      await this.auditService.record({
        branchId: user.branchId,
        userId: user.id,
        userRole: RoleCode.ADMIN,
        action: 'OTP_RESET_EMAIL_MISMATCH',
        affectedTable: 'users',
        affectedId: user.id,
        newValue: { ipAddress: params.ipAddress ?? null },
        reason: 'Recovery email did not match configured admin recovery address',
      });
      return genericResp;
    }

    // Enforce 60s cooldown between OTP emails per admin account
    const recentOtps = await this.dbService.db
      .select()
      .from(passwordResetOtps)
      .where(
        and(
          eq(passwordResetOtps.userId, user.id),
          gt(passwordResetOtps.createdAt, new Date(Date.now() - OTP_COOLDOWN_MS)),
        ),
      )
      .limit(1);
    if (recentOtps.length > 0) {
      return genericResp;
    }

    // Invalidate any previously unconsumed OTPs for this user
    await this.dbService.db
      .update(passwordResetOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(passwordResetOtps.userId, user.id), isNull(passwordResetOtps.consumedAt)));

    const otpId = newUuid();
    const otp = String(randomInt(100000, 1000000));
    const otpHash = hashOtpCode(otpId, user.id, otp);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await this.dbService.db.insert(passwordResetOtps).values({
      id: otpId,
      userId: user.id,
      email: registeredEmail,
      otpHash,
      attempts: 0,
      expiresAt,
      requestedIp: params.ipAddress ?? null,
    });

    await this.emailService.sendAdminOtpEmail({
      to: registeredEmail,
      adminName: user.fullName,
      otp,
      expiresMinutes: 10,
      requestedIp: params.ipAddress,
    });

    await this.auditService.record({
      branchId: user.branchId,
      userId: user.id,
      userRole: RoleCode.ADMIN,
      action: 'OTP_RESET_REQUESTED',
      affectedTable: 'password_reset_otps',
      affectedId: otpId,
      newValue: { email: registeredEmail, ipAddress: params.ipAddress ?? null },
    });

    return genericResp;
  }

  async confirmAdminPasswordResetOtp(params: {
    username?: string;
    email: string;
    otp: string;
    newPassword: string;
    ipAddress?: string;
  }) {
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanUsername = (params.username?.trim() || 'admin').toLowerCase();
    const cleanOtp = params.otp.trim();

    if (!/^\d{6}$/.test(cleanOtp)) {
      throw new BadRequestException('OTP must be a 6-digit numeric code');
    }
    if (
      params.newPassword.length < 8 ||
      !/[A-Z]/.test(params.newPassword) ||
      !/[a-z]/.test(params.newPassword) ||
      !/\d/.test(params.newPassword)
    ) {
      throw new BadRequestException(
        'Password must be at least 8 characters and include uppercase, lowercase, and a number',
      );
    }

    const env = getEnv();
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.username, cleanUsername))
      .limit(1);

    if (!user || !user.isActive) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const assignedRoles = await this.dbService.db
      .select({ roleCode: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id));
    if (!assignedRoles.some((r) => r.roleCode === RoleCode.ADMIN)) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const registeredEmail = (user.email || env.ADMIN_RECOVERY_EMAIL || '').trim().toLowerCase();
    if (!registeredEmail || registeredEmail !== cleanEmail) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const [otpRecord] = await this.dbService.db
      .select()
      .from(passwordResetOtps)
      .where(
        and(
          eq(passwordResetOtps.userId, user.id),
          eq(passwordResetOtps.email, registeredEmail),
          isNull(passwordResetOtps.consumedAt),
        ),
      )
      .orderBy(desc(passwordResetOtps.createdAt))
      .limit(1);

    if (!otpRecord || otpRecord.expiresAt < new Date() || otpRecord.attempts >= MAX_OTP_ATTEMPTS) {
      throw new BadRequestException('Invalid or expired OTP. Please request a new code.');
    }

    const expectedHash = hashOtpCode(otpRecord.id, user.id, cleanOtp);
    if (!constantTimeHexEqual(otpRecord.otpHash, expectedHash)) {
      const nextAttempts = otpRecord.attempts + 1;
      await this.dbService.db
        .update(passwordResetOtps)
        .set({
          attempts: nextAttempts,
          ...(nextAttempts >= MAX_OTP_ATTEMPTS ? { consumedAt: new Date() } : {}),
        })
        .where(eq(passwordResetOtps.id, otpRecord.id));
      throw new BadRequestException('Invalid or expired OTP');
    }

    const pwdHash = await hashPasswordArgon2id(params.newPassword);
    const now = new Date();

    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(passwordResetOtps)
        .set({ consumedAt: now })
        .where(eq(passwordResetOtps.id, otpRecord.id));

      await tx
        .update(users)
        .set({
          passwordHash: pwdHash,
          offlinePasswordHash: pwdHash,
          failedAttempts: 0,
          lockedUntil: null,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));

      // Revoke all active refresh sessions so compromised tokens cannot survive password reset
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));

      await this.auditService.record(
        {
          branchId: user.branchId,
          userId: user.id,
          userRole: RoleCode.ADMIN,
          action: 'ADMIN_PASSWORD_RESET_OTP',
          affectedTable: 'users',
          affectedId: user.id,
          newValue: { ipAddress: params.ipAddress ?? null, sessionsRevoked: true },
          reason: 'Administrator password reset via verified email OTP',
        },
        tx,
      );
    });

    await this.emailService
      .sendPasswordChangedNotice({
        to: registeredEmail,
        adminName: user.fullName,
        requestedIp: params.ipAddress,
      })
      .catch(() => undefined);

    return {
      ok: true,
      message: 'Admin password updated successfully. All active sessions have been signed out.',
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
