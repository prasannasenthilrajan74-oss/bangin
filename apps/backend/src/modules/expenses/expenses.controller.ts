import { Body, Controller, Get, Inject, Post, Query, UseGuards } from '@nestjs/common';
import { PermissionCode } from '@bangin/shared-contracts';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { ExpensesService } from './expenses.service.js';

class CreateExpenseDto {
  @IsString()
  categoryId!: string;

  @IsInt()
  @Min(1)
  amountPaise!: number;

  @IsString()
  expenseDate!: string;

  @IsOptional()
  @IsString()
  vendorName?: string;

  @IsEnum(['CASH', 'UPI', 'BANK_TRANSFER'])
  paymentMode!: 'CASH' | 'UPI' | 'BANK_TRANSFER';

  @IsOptional()
  @IsString()
  notes?: string;
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expensesService: ExpensesService) {}

  @Get('expenses/categories')
  @Permissions(PermissionCode.EXPENSE_MANAGE)
  categories(@CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.listCategories(user.branchId);
  }

  @Get('expenses')
  @Permissions(PermissionCode.EXPENSE_MANAGE)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.expensesService.listExpenses(user.branchId, from, to);
  }

  @Post('expenses')
  @Permissions(PermissionCode.EXPENSE_MANAGE)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExpenseDto) {
    return this.expensesService.createExpense({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('analytics/profit-loss')
  @Permissions(PermissionCode.EXPENSE_MANAGE)
  profitLoss(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;
    return this.expensesService.getProfitabilitySummary(
      user.branchId,
      from ?? monthStart,
      to ?? today,
    );
  }
}
