import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { PermissionCode } from '@bangin/shared-contracts';
import { desc, eq } from 'drizzle-orm';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { DatabaseService } from '../../db/database.service.js';
import { cashSessions, dailyClosings, users } from '../../db/schema.js';

@Controller('cash-closings')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CashClosingController {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  @Get()
  @Permissions(PermissionCode.INVOICE_VIEW)
  async list(@CurrentUser() user: AuthenticatedUser) {
    const closings = await this.dbService.db
      .select()
      .from(dailyClosings)
      .where(eq(dailyClosings.branchId, user.branchId))
      .orderBy(desc(dailyClosings.closedAt))
      .limit(90);

    const sessions = await this.dbService.db
      .select()
      .from(cashSessions)
      .where(eq(cashSessions.branchId, user.branchId))
      .orderBy(desc(cashSessions.openedAt))
      .limit(90);

    const userRows = await this.dbService.db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.branchId, user.branchId));
    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    return {
      closings: closings.map((c) => ({
        ...c,
        closedByName: userMap.get(c.closedBy) ?? 'Unknown',
      })),
      sessions: sessions.map((s) => ({
        ...s,
        openedByName: userMap.get(s.openedBy) ?? 'Unknown',
      })),
    };
  }
}
