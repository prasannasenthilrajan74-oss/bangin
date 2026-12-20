import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { PermissionCode } from '@bangin/shared-contracts';
import { IsEnum, IsInt, IsString, Min, MinLength } from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { SalesService } from './sales.service.js';

class RefundDto {
  @IsInt()
  @Min(1)
  amountPaise!: number;

  @IsEnum(['CASH', 'UPI_MANUAL'])
  refundMethod!: 'CASH' | 'UPI_MANUAL';

  @IsString()
  @MinLength(3)
  reason!: string;
}

class CancelInvoiceDto {
  @IsString()
  @MinLength(3)
  reason!: string;
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SalesController {
  constructor(@Inject(SalesService) private readonly salesService: SalesService) {}

  @Get('dashboard/overview')
  @Permissions(PermissionCode.INVOICE_VIEW)
  dashboard(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.salesService.getDashboardOverview(user.branchId, from, to);
  }

  @Get('orders')
  @Permissions(PermissionCode.INVOICE_VIEW)
  orders(@CurrentUser() user: AuthenticatedUser) {
    return this.salesService.listOrders(user.branchId);
  }

  @Get('sales/invoices')
  @Permissions(PermissionCode.INVOICE_VIEW)
  invoices(
    @CurrentUser() user: AuthenticatedUser,
    @Query('query') query?: string,
    @Query('status') status?: string,
    @Query('cashierId') cashierId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.salesService.searchInvoices({
      branchId: user.branchId,
      query,
      status,
      cashierId,
      from,
      to,
    });
  }

  @Get('sales/invoices/:id')
  @Permissions(PermissionCode.INVOICE_VIEW)
  invoiceDetails(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.salesService.getInvoiceDetails(user.branchId, id);
  }

  @Post('sales/invoices/:id/refund')
  @Permissions(PermissionCode.REFUND_APPROVE)
  issueRefund(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RefundDto,
  ) {
    return this.salesService.issueAdminRefund({
      branchId: user.branchId,
      invoiceId: id,
      amountPaise: dto.amountPaise,
      refundMethod: dto.refundMethod,
      reason: dto.reason,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Post('sales/invoices/:id/cancel')
  @Permissions(PermissionCode.INVOICE_CANCEL)
  cancelInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CancelInvoiceDto,
  ) {
    return this.salesService.cancelAdminInvoice({
      branchId: user.branchId,
      invoiceId: id,
      reason: dto.reason,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Get('sales/breakdowns')
  @Permissions(PermissionCode.INVOICE_VIEW)
  breakdowns(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.salesService.getSalesBreakdowns(user.branchId, from, to);
  }

  @Get('sales/reports/export')
  @Permissions(PermissionCode.INVOICE_VIEW)
  async exportReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query('format') format: 'csv' | 'xlsx' | 'pdf' = 'csv',
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res() res: Response,
  ) {
    const file = await this.salesService.exportSalesReport({
      branchId: user.branchId,
      format,
      from,
      to,
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }
}
