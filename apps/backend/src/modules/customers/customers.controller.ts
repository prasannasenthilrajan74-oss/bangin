import { Body, Controller, Get, Inject, Post, UseGuards } from '@nestjs/common';
import { PermissionCode } from '@bangin/shared-contracts';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { newUuid } from '../../common/utils/crypto.js';
import { getEnv } from '../../config/env.js';
import { DatabaseService } from '../../db/database.service.js';
import { customers, loyaltyAccounts } from '../../db/schema.js';
import { eq } from 'drizzle-orm';

class CreateCustomerDto {
  @IsString()
  @MinLength(6)
  phone!: string;

  @IsString()
  @MinLength(2)
  fullName!: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}

@Controller('customers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CustomersController {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  @Get('status')
  @Permissions(PermissionCode.INVOICE_VIEW)
  status() {
    const env = getEnv();
    return {
      loyaltyModuleEnabled: env.FEATURE_CUSTOMER_LOYALTY,
      note: 'Customer & loyalty database tables are provisioned and ready for optional activation.',
    };
  }

  @Get()
  @Permissions(PermissionCode.INVOICE_VIEW)
  async list(@CurrentUser() user: AuthenticatedUser) {
    const custRows = await this.dbService.db
      .select()
      .from(customers)
      .where(eq(customers.branchId, user.branchId));
    const acctRows = await this.dbService.db.select().from(loyaltyAccounts);

    return custRows.map((c) => {
      const acct = acctRows.find((a) => a.customerId === c.id);
      return {
        ...c,
        pointsBalance: acct?.pointsBalance ?? 0,
        lifetimePoints: acct?.lifetimePoints ?? 0,
        tier: acct?.tier ?? 'STANDARD',
      };
    });
  }

  @Post()
  @Permissions(PermissionCode.BILLING_CREATE)
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCustomerDto) {
    return this.dbService.db.transaction(async (tx) => {
      const id = newUuid();
      const [cust] = await tx
        .insert(customers)
        .values({
          id,
          branchId: user.branchId,
          phone: dto.phone.trim(),
          fullName: dto.fullName.trim(),
          email: dto.email ?? null,
        })
        .returning();

      await tx.insert(loyaltyAccounts).values({
        id: newUuid(),
        customerId: id,
        pointsBalance: 0,
        lifetimePoints: 0,
        tier: 'STANDARD',
      });
      return cust;
    });
  }
}
