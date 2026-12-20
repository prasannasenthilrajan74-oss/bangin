import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { eq } from 'drizzle-orm';
import { getEnv } from '../../config/env.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
  users,
} from '../../db/schema.js';
import type { AppRequest } from '../types.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const authHeader = req.headers['authorization'];
    const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!rawHeader || !rawHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header');
    }

    const token = rawHeader.slice('Bearer '.length).trim();
    const env = getEnv();

    let payload: { sub: string; type?: string };
    try {
      payload = await this.jwtService.verifyAsync<{ sub: string; type?: string }>(token, {
        secret: env.JWT_ACCESS_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw new UnauthorizedException('Invalid token type');
    }

    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is inactive or not found');
    }

    const assignedRoles = await this.dbService.db
      .select({
        roleId: roles.id,
        roleCode: roles.code,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id));

    if (assignedRoles.length === 0) {
      throw new UnauthorizedException('User has no assigned role');
    }

    const primaryRole = assignedRoles[0];
    const permRows = await this.dbService.db
      .select({ code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, primaryRole.roleId));

    req.user = {
      id: user.id,
      branchId: user.branchId,
      username: user.username,
      fullName: user.fullName,
      role: primaryRole.roleCode as RoleCode,
      permissions: permRows.map((p) => p.code as PermissionCode),
      maxDiscountBps: user.maxDiscountBps,
    };

    return true;
  }
}
