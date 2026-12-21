import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { PermissionCode } from '@bangin/shared-contracts';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { AuditService } from './audit.service.js';

@Controller('audits')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AuditController {
  constructor(@Inject(AuditService) private readonly auditService: AuditService) {}

  @Get('db-storage')
  @Permissions(PermissionCode.AUDIT_READ)
  dbStorage() {
    return this.auditService.getDbStorageSummary();
  }

  @Get()
  @Permissions(PermissionCode.AUDIT_READ)
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('action') action?: string,
    @Query('userId') userId?: string,
    @Query('affectedTable') affectedTable?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditService.query({
      branchId: user.branchId,
      action,
      userId,
      affectedTable,
      from,
      to,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
