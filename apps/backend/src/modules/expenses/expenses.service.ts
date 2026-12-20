import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { InvoiceStatus } from '@bangin/shared-contracts';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { newUuid } from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  expenseCategories,
  expenses,
  invoices,
  purchases,
  refunds,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listCategories(branchId: string) {
    return this.dbService.db
      .select()
      .from(expenseCategories)
      .where(eq(expenseCategories.branchId, branchId));
  }

  async listExpenses(branchId: string, from?: string, to?: string) {
    const conditions = [eq(expenses.branchId, branchId)];
    if (from) conditions.push(gte(expenses.expenseDate, from.slice(0, 10)));
    if (to) conditions.push(lte(expenses.expenseDate, to.slice(0, 10)));

    const rows = await this.dbService.db
      .select()
      .from(expenses)
      .where(and(...conditions))
      .orderBy(desc(expenses.expenseDate));

    const cats = await this.listCategories(branchId);
    const catMap = new Map(cats.map((c) => [c.id, c.name]));

    return rows.map((e) => ({
      ...e,
      categoryName: catMap.get(e.categoryId) ?? 'Other',
    }));
  }

  async createExpense(params: {
    branchId: string;
    categoryId: string;
    amountPaise: number;
    expenseDate: string;
    vendorName?: string;
    paymentMode: 'CASH' | 'UPI' | 'BANK_TRANSFER';
    notes?: string;
    userId: string;
    userRole: string;
  }) {
    const id = newUuid();
    const [created] = await this.dbService.db
      .insert(expenses)
      .values({
        id,
        branchId: params.branchId,
        categoryId: params.categoryId,
        amountPaise: params.amountPaise,
        expenseDate: params.expenseDate,
        vendorName: params.vendorName ?? null,
        paymentMode: params.paymentMode,
        notes: params.notes ?? null,
        recordedBy: params.userId,
      })
      .returning();

    await this.auditService.record({
      branchId: params.branchId,
      userId: params.userId,
      userRole: params.userRole,
      action: 'EXPENSE_RECORDED',
      affectedTable: 'expenses',
      affectedId: id,
      newValue: created,
    });

    return created;
  }

  async getProfitabilitySummary(branchId: string, fromDate: string, toDate: string) {
    const fromDay = fromDate.slice(0, 10);
    const toDay = toDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay)) {
      throw new BadRequestException('from and to must be valid YYYY-MM-DD dates');
    }
    const startTs = new Date(`${fromDay}T00:00:00.000Z`);
    const endTs = new Date(`${toDay}T23:59:59.999Z`);

    const invRows = await this.dbService.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.branchId, branchId),
          gte(invoices.issuedAt, startTs),
          lte(invoices.issuedAt, endTs),
        ),
      );
    const activeInv = invRows.filter(
      (i) => i.status !== InvoiceStatus.CANCELLED && i.status !== InvoiceStatus.WAITING,
    );

    const refRows = await this.dbService.db
      .select()
      .from(refunds)
      .where(
        and(
          eq(refunds.branchId, branchId),
          gte(refunds.createdAt, startTs),
          lte(refunds.createdAt, endTs),
        ),
      );

    const expRows = await this.listExpenses(branchId, fromDay, toDay);
    const purchRows = await this.dbService.db
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.branchId, branchId),
          gte(purchases.purchaseDate, fromDay),
          lte(purchases.purchaseDate, toDay),
        ),
      );

    const grossSalesPaise = activeInv.reduce((s, i) => s + Number(i.grandTotalPaise), 0);
    const netTaxableSalesPaise = activeInv.reduce((s, i) => s + Number(i.taxablePaise), 0);
    const refundsPaise = refRows.reduce((s, r) => s + Number(r.amountPaise), 0);
    const netRevenuePaise = grossSalesPaise - refundsPaise;
    const rawMaterialsPurchasesPaise = purchRows.reduce((s, p) => s + Number(p.totalPaise), 0);
    const operatingExpensesPaise = expRows.reduce((s, e) => s + Number(e.amountPaise), 0);

    const categoryTotals = new Map<string, number>();
    for (const e of expRows) {
      categoryTotals.set(
        e.categoryName,
        (categoryTotals.get(e.categoryName) ?? 0) + Number(e.amountPaise),
      );
    }

    const estimatedGrossProfitPaise = netRevenuePaise - rawMaterialsPurchasesPaise;
    const estimatedNetProfitPaise = estimatedGrossProfitPaise - operatingExpensesPaise;

    return {
      fromDate: fromDay,
      toDate: toDay,
      isEstimated: true,
      disclaimer:
        'Estimated operational profitability based on synchronized sales, recorded purchases, and logged expenses. Not a substitute for audited statutory financial statements.',
      grossSalesPaise,
      netTaxableSalesPaise,
      refundsPaise,
      netRevenuePaise,
      rawMaterialsPurchasesPaise,
      operatingExpensesPaise,
      estimatedGrossProfitPaise,
      estimatedNetProfitPaise,
      expenseByCategory: [...categoryTotals.entries()].map(([category, totalPaise]) => ({
        category,
        totalPaise,
      })),
    };
  }
}
