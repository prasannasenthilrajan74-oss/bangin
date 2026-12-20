import { Body, Controller, Get, Inject, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { PermissionCode } from '@bangin/shared-contracts';
import { IsBoolean, IsDateString, IsInt, IsString, Min, MinLength } from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { GstService } from './gst.service.js';

class CreateTaxCategoryDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  @MinLength(4)
  hsnSacCode!: string;

  @IsBoolean()
  isTaxInclusive!: boolean;

  @IsInt()
  @Min(0)
  cgstBps!: number;

  @IsInt()
  @Min(0)
  sgstBps!: number;

  @IsInt()
  @Min(0)
  igstBps!: number;
}

class AddTaxRateDto {
  @IsString()
  taxCategoryId!: string;

  @IsInt()
  @Min(0)
  cgstBps!: number;

  @IsInt()
  @Min(0)
  sgstBps!: number;

  @IsInt()
  @Min(0)
  igstBps!: number;

  @IsDateString()
  effectiveFrom!: string;
}

@Controller('gst')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class GstController {
  constructor(@Inject(GstService) private readonly gstService: GstService) {}

  @Get('tax-categories')
  @Permissions(PermissionCode.GST_REPORT_READ)
  listCategories(@CurrentUser() user: AuthenticatedUser) {
    return this.gstService.listTaxCategories(user.branchId);
  }

  @Post('tax-categories')
  @Permissions(PermissionCode.TAX_WRITE)
  createCategory(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTaxCategoryDto) {
    return this.gstService.createTaxCategory({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('tax-rates')
  @Permissions(PermissionCode.TAX_WRITE)
  addRate(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddTaxRateDto) {
    return this.gstService.addTaxRate({
      branchId: user.branchId,
      taxCategoryId: dto.taxCategoryId,
      cgstBps: dto.cgstBps,
      sgstBps: dto.sgstBps,
      igstBps: dto.igstBps,
      effectiveFrom: new Date(dto.effectiveFrom),
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('reports/summary')
  @Permissions(PermissionCode.GST_REPORT_READ)
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('period') period = new Date().toISOString().slice(0, 7),
  ) {
    return this.gstService.getPeriodGstReport(user.branchId, period);
  }

  @Post('reports/prepare')
  @Permissions(PermissionCode.GST_REPORT_READ)
  prepare(
    @CurrentUser() user: AuthenticatedUser,
    @Query('period') period = new Date().toISOString().slice(0, 7),
  ) {
    return this.gstService.markPeriodPrepared(user.branchId, period, user.id);
  }

  @Get('reports/export')
  @Permissions(PermissionCode.GST_REPORT_READ)
  async exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query('period') period = new Date().toISOString().slice(0, 7),
    @Res() res: Response,
  ) {
    const report = await this.gstService.getPeriodGstReport(user.branchId, period);
    const header = 'HSN_SAC,TaxableINR,CGST_INR,SGST_INR,IGST_INR';
    const lines = report.hsnSummary.map((h) =>
      [
        h.hsnSacCode,
        (h.taxablePaise / 100).toFixed(2),
        (h.cgstPaise / 100).toFixed(2),
        (h.sgstPaise / 100).toFixed(2),
        (h.igstPaise / 100).toFixed(2),
      ].join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gst-hsn-${period}.csv"`);
    res.send([header, ...lines].join('\n'));
  }
}
