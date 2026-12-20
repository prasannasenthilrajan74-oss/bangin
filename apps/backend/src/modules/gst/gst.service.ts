import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { RemoteCommandType } from '@bangin/shared-contracts';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { newUuid } from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  creditNotes,
  invoices,
  taxCategories,
  taxPeriods,
  taxRates,
  taxRecords,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { MenuService } from '../menu/menu.service.js';

@Injectable()
export class GstService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(MenuService) private readonly menuService: MenuService,
  ) {}

  async listTaxCategories(branchId: string) {
    const cats = await this.dbService.db
      .select()
      .from(taxCategories)
      .where(eq(taxCategories.branchId, branchId));
    const rates = await this.dbService.db
      .select()
      .from(taxRates)
      .orderBy(desc(taxRates.effectiveFrom));

    return cats.map((c) => ({
      ...c,
      rates: rates.filter((r) => r.taxCategoryId === c.id),
    }));
  }

  async createTaxCategory(params: {
    branchId: string;
    name: string;
    hsnSacCode: string;
    isTaxInclusive: boolean;
    cgstBps: number;
    sgstBps: number;
    igstBps: number;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const catId = newUuid();
      const [cat] = await tx
        .insert(taxCategories)
        .values({
          id: catId,
          branchId: params.branchId,
          name: params.name.trim(),
          hsnSacCode: params.hsnSacCode.trim(),
          isTaxInclusive: params.isTaxInclusive,
        })
        .returning();

      const [rate] = await tx
        .insert(taxRates)
        .values({
          id: newUuid(),
          taxCategoryId: catId,
          cgstBps: params.cgstBps,
          sgstBps: params.sgstBps,
          igstBps: params.igstBps,
          effectiveFrom: new Date(),
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'GST_CATEGORY_CREATED',
          affectedTable: 'tax_categories',
          affectedId: catId,
          newValue: { cat, rate },
        },
        tx,
      );

      await this.menuService.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Tax category added: ${cat.name}`,
        RemoteCommandType.CONFIG_UPDATE,
        tx,
      );

      return { category: cat, rate };
    });
  }

  async addTaxRate(params: {
    branchId: string;
    taxCategoryId: string;
    cgstBps: number;
    sgstBps: number;
    igstBps: number;
    effectiveFrom: Date;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [cat] = await tx
        .select()
        .from(taxCategories)
        .where(
          and(
            eq(taxCategories.id, params.taxCategoryId),
            eq(taxCategories.branchId, params.branchId),
          ),
        )
        .limit(1);
      if (!cat) throw new NotFoundException('Tax category not found');

      const [rate] = await tx
        .insert(taxRates)
        .values({
          id: newUuid(),
          taxCategoryId: params.taxCategoryId,
          cgstBps: params.cgstBps,
          sgstBps: params.sgstBps,
          igstBps: params.igstBps,
          effectiveFrom: params.effectiveFrom,
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'GST_RATE_UPDATED',
          affectedTable: 'tax_rates',
          affectedId: rate.id,
          newValue: rate,
        },
        tx,
      );

      await this.menuService.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `GST rate updated for ${cat.name}`,
        RemoteCommandType.CONFIG_UPDATE,
        tx,
      );

      return rate;
    });
  }

  async getPeriodGstReport(branchId: string, periodYm: string) {
    // periodYm e.g. '2026-12'
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodYm)) {
      throw new BadRequestException('period must be in YYYY-MM format');
    }
    const startStr = `${periodYm}-01`;
    const [yr, mo] = periodYm.split('-').map(Number);
    const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const endStr = `${periodYm}-${String(lastDay).padStart(2, '0')}`;

    const records = await this.dbService.db
      .select()
      .from(taxRecords)
      .where(
        and(
          eq(taxRecords.branchId, branchId),
          gte(taxRecords.recordDate, startStr),
          lte(taxRecords.recordDate, endStr),
        ),
      );

    const periodStart = new Date(`${startStr}T00:00:00.000Z`);
    const periodEnd = new Date(`${endStr}T23:59:59.999Z`);

    const periodInvoices = await this.dbService.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.branchId, branchId),
          gte(invoices.issuedAt, periodStart),
          lte(invoices.issuedAt, periodEnd),
        ),
      )
      .orderBy(desc(invoices.issuedAt));

    const periodCreditNotes = await this.dbService.db
      .select()
      .from(creditNotes)
      .where(
        and(
          eq(creditNotes.branchId, branchId),
          gte(creditNotes.issuedAt, periodStart),
          lte(creditNotes.issuedAt, periodEnd),
        ),
      );

    let netTaxablePaise = 0;
    let netCgstPaise = 0;
    let netSgstPaise = 0;
    let netIgstPaise = 0;

    const hsnSummaryMap = new Map<
      string,
      { hsnSacCode: string; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }
    >();

    for (const r of records) {
      netTaxablePaise += Number(r.taxablePaise);
      netCgstPaise += Number(r.cgstPaise);
      netSgstPaise += Number(r.sgstPaise);
      netIgstPaise += Number(r.igstPaise);

      const hsn = hsnSummaryMap.get(r.hsnSacCode) ?? {
        hsnSacCode: r.hsnSacCode,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
      };
      hsn.taxablePaise += Number(r.taxablePaise);
      hsn.cgstPaise += Number(r.cgstPaise);
      hsn.sgstPaise += Number(r.sgstPaise);
      hsn.igstPaise += Number(r.igstPaise);
      hsnSummaryMap.set(r.hsnSacCode, hsn);
    }

    const gstr1Preparation = {
      periodYm,
      autoFilingSupported: false,
      disclaimer:
        'Preparation summary only. This software prepares GSTR-1 figures and exports; it does not automatically file returns on the GSTN portal.',
      b2cSmallSupplies: {
        invoiceCount: periodInvoices.filter((i) => i.status !== 'CANCELLED' && i.status !== 'WAITING').length,
        taxablePaise: netTaxablePaise,
        cgstPaise: netCgstPaise,
        sgstPaise: netSgstPaise,
        igstPaise: netIgstPaise,
      },
      creditNotesCount: periodCreditNotes.length,
      hsnSummary: [...hsnSummaryMap.values()],
    };

    const gstr3bPreparation = {
      periodYm,
      autoFilingSupported: false,
      disclaimer:
        'Preparation summary only. Verify with your Chartered Accountant before filing GSTR-3B on GSTN.',
      table3_1_a_outwardTaxable: {
        taxablePaise: netTaxablePaise,
        igstPaise: netIgstPaise,
        cgstPaise: netCgstPaise,
        sgstPaise: netSgstPaise,
        cessPaise: 0,
      },
    };

    return {
      periodYm,
      summary: {
        netTaxablePaise,
        netCgstPaise,
        netSgstPaise,
        netIgstPaise,
        netTotalTaxPaise: netCgstPaise + netSgstPaise + netIgstPaise,
      },
      hsnSummary: [...hsnSummaryMap.values()],
      invoiceRegister: periodInvoices,
      creditNotes: periodCreditNotes,
      gstr1Preparation,
      gstr3bPreparation,
    };
  }

  async markPeriodPrepared(branchId: string, periodYm: string, userId: string) {
    const report = await this.getPeriodGstReport(branchId, periodYm);
    await this.dbService.db
      .insert(taxPeriods)
      .values({
        id: newUuid(),
        branchId,
        periodYm,
        status: 'PREPARED',
        gstr1SummaryJson: report.gstr1Preparation,
        gstr3bSummaryJson: report.gstr3bPreparation,
        preparedBy: userId,
        preparedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [taxPeriods.branchId, taxPeriods.periodYm],
        set: {
          status: 'PREPARED',
          gstr1SummaryJson: report.gstr1Preparation,
          gstr3bSummaryJson: report.gstr3bPreparation,
          preparedBy: userId,
          preparedAt: new Date(),
        },
      });
    return report;
  }
}
