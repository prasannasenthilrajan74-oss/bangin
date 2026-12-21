import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus } from '@bangin/shared-contracts';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { and, desc, eq, gte, lte } from 'drizzle-orm';

function toDateObj(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toYmdString(value: Date | string): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

function parseRangeDate(value: string, endOfDay: boolean): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`);
  }
  return new Date(value);
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toIstYmd(value: Date | string): string {
  const dt = toDateObj(value);
  return new Date(dt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function getIstHour(value: Date | string): number {
  const dt = toDateObj(value);
  return new Date(dt.getTime() + IST_OFFSET_MS).getUTCHours();
}
import { newUuid } from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  branches,
  creditNotes,
  dailyClosings,
  devices,
  expenses,
  invoiceItems,
  invoices,
  orders,
  payments,
  products,
  categories,
  refunds,
  taxRecords,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class SalesService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async getDashboardOverview(branchId: string, fromDate?: string, toDate?: string) {
    const now = new Date();
    const todayIstYmd = toIstYmd(now);
    const [yr, mo, dy] = todayIstYmd.split('-').map(Number);
    const startOfToday = new Date(`${todayIstYmd}T00:00:00.000+05:30`);
    const startOfYesterday = new Date(startOfToday.getTime() - 86400000);
    const startOfWeek = new Date(startOfToday.getTime() - 6 * 86400000);
    const startOfMonth = new Date(`${yr}-${String(mo).padStart(2, '0')}-01T00:00:00.000+05:30`);
    const startOfYear = new Date(`${yr}-01-01T00:00:00.000+05:30`);
    void dy;

    const allInvoices = await this.dbService.db
      .select()
      .from(invoices)
      .where(eq(invoices.branchId, branchId))
      .orderBy(desc(invoices.issuedAt));

    const activeInvoices = allInvoices.filter(
      (i) => i.status !== InvoiceStatus.CANCELLED && i.status !== InvoiceStatus.WAITING,
    );

    const filterRangeStart = fromDate ? parseRangeDate(fromDate, false) : startOfMonth;
    const filterRangeEnd = toDate ? parseRangeDate(toDate, true) : now;
    const rangedInvoices = activeInvoices.filter((i) => {
      const issuedAt = toDateObj(i.issuedAt);
      return issuedAt >= filterRangeStart && issuedAt <= filterRangeEnd;
    });

    const sumSales = (list: typeof activeInvoices) =>
      list.reduce((s, i) => s + Number(i.grandTotalPaise), 0);

    const todayList = activeInvoices.filter((i) => toDateObj(i.issuedAt) >= startOfToday);
    const yesterdayList = activeInvoices.filter((i) => {
      const issuedAt = toDateObj(i.issuedAt);
      return issuedAt >= startOfYesterday && issuedAt < startOfToday;
    });
    const weekList = activeInvoices.filter((i) => toDateObj(i.issuedAt) >= startOfWeek);
    const monthList = activeInvoices.filter((i) => toDateObj(i.issuedAt) >= startOfMonth);
    const yearList = activeInvoices.filter((i) => toDateObj(i.issuedAt) >= startOfYear);

    const rangedIds = new Set(rangedInvoices.map((i) => i.id));

    const allPayments = await this.dbService.db
      .select()
      .from(payments)
      .where(eq(payments.branchId, branchId));
    const confirmedRangedPayments = allPayments.filter(
      (p) => rangedIds.has(p.invoiceId) && p.manualConfirmationStatus === 'CONFIRMED',
    );
    const cashCollectionsPaise = confirmedRangedPayments
      .filter((p) => p.paymentMethod === 'CASH')
      .reduce((s, p) => s + Number(p.amountPaise), 0);
    const upiCollectionsPaise = confirmedRangedPayments
      .filter((p) => p.paymentMethod === 'UPI')
      .reduce((s, p) => s + Number(p.amountPaise), 0);

    const allRefunds = await this.dbService.db
      .select()
      .from(refunds)
      .where(eq(refunds.branchId, branchId));
    const rangedRefunds = allRefunds.filter((r) => {
      const createdAt = toDateObj(r.createdAt);
      return createdAt >= filterRangeStart && createdAt <= filterRangeEnd;
    });
    const totalRefundsPaise = rangedRefunds.reduce((s, r) => s + Number(r.amountPaise), 0);
    const totalDiscountsPaise = rangedInvoices.reduce((s, i) => s + Number(i.discountPaise), 0);

    const allItems = await this.dbService.db.select().from(invoiceItems);
    const rangedItems = allItems.filter((it) => rangedIds.has(it.invoiceId));

    const prodRows = await this.dbService.db
      .select({ id: products.id, name: products.name, categoryId: products.categoryId })
      .from(products)
      .where(eq(products.branchId, branchId));
    const catRows = await this.dbService.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.branchId, branchId));

    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const catMap = new Map(catRows.map((c) => [c.id, c.name]));

    const productSalesMap = new Map<string, { name: string; qty: number; revenuePaise: number }>();
    const categorySalesMap = new Map<string, { name: string; revenuePaise: number; qty: number }>();

    for (const item of rangedItems) {
      const pAgg = productSalesMap.get(item.productId) ?? {
        name: item.productNameSnapshot,
        qty: 0,
        revenuePaise: 0,
      };
      pAgg.qty += item.quantity;
      pAgg.revenuePaise += Number(item.lineTotalPaise);
      productSalesMap.set(item.productId, pAgg);

      const prod = prodMap.get(item.productId);
      const catName = prod ? (catMap.get(prod.categoryId) ?? 'Uncategorized') : 'Other';
      const cAgg = categorySalesMap.get(catName) ?? { name: catName, revenuePaise: 0, qty: 0 };
      cAgg.revenuePaise += Number(item.lineTotalPaise);
      cAgg.qty += item.quantity;
      categorySalesMap.set(catName, cAgg);
    }

    const sortedProducts = [...productSalesMap.values()].sort(
      (a, b) => b.revenuePaise - a.revenuePaise,
    );
    const bestSellingProducts = sortedProducts.slice(0, 5);
    const lowestSellingProducts = [...sortedProducts].reverse().slice(0, 5);

    const peakHoursMap = new Map<number, { hour: number; invoices: number; salesPaise: number }>();
    for (let h = 0; h < 24; h++) {
      peakHoursMap.set(h, { hour: h, invoices: 0, salesPaise: 0 });
    }
    for (const inv of rangedInvoices) {
      const hour = getIstHour(inv.issuedAt);
      const bucket = peakHoursMap.get(hour)!;
      bucket.invoices += 1;
      bucket.salesPaise += Number(inv.grandTotalPaise);
    }

    const dailyTrendMap = new Map<string, { date: string; salesPaise: number; invoices: number }>();
    for (const inv of rangedInvoices) {
      const day = toIstYmd(inv.issuedAt);
      const bucket = dailyTrendMap.get(day) ?? { date: day, salesPaise: 0, invoices: 0 };
      bucket.salesPaise += Number(inv.grandTotalPaise);
      bucket.invoices += 1;
      dailyTrendMap.set(day, bucket);
    }

    const [latestClosing] = await this.dbService.db
      .select()
      .from(dailyClosings)
      .where(eq(dailyClosings.branchId, branchId))
      .orderBy(desc(dailyClosings.closedAt))
      .limit(1);

    const allExpenses = await this.dbService.db
      .select()
      .from(expenses)
      .where(eq(expenses.branchId, branchId));
    const startDayStr = toIstYmd(filterRangeStart);
    const endDayStr = toIstYmd(filterRangeEnd);
    const rangedExpenses = allExpenses.filter((e) => {
      const expDay = toYmdString(e.expenseDate);
      return expDay >= startDayStr && expDay <= endDayStr;
    });
    const totalExpensesPaise = rangedExpenses.reduce((s, e) => s + Number(e.amountPaise), 0);

    const rangedRevenuePaise = sumSales(rangedInvoices) - totalRefundsPaise;
    const estimatedProfitPaise = rangedRevenuePaise - totalExpensesPaise;

    const branchDevices = await this.dbService.db
      .select()
      .from(devices)
      .where(eq(devices.branchId, branchId));

    const totalInvoices = rangedInvoices.length;
    const averageOrderValuePaise =
      totalInvoices > 0 ? Math.round(sumSales(rangedInvoices) / totalInvoices) : 0;

    return {
      kpis: {
        todaySalesPaise: sumSales(todayList),
        yesterdaySalesPaise: sumSales(yesterdayList),
        weeklySalesPaise: sumSales(weekList),
        monthlySalesPaise: sumSales(monthList),
        yearlySalesPaise: sumSales(yearList),
        totalInvoices,
        averageOrderValuePaise,
        totalDiscountsPaise,
        totalRefundsPaise,
        cashCollectionsPaise,
        upiCollectionsPaise,
        totalExpensesPaise,
        estimatedProfitPaise,
        isProfitEstimated: true,
      },
      categoryWiseSales: [...categorySalesMap.values()].sort(
        (a, b) => b.revenuePaise - a.revenuePaise,
      ),
      bestSellingProducts,
      lowestSellingProducts,
      peakSalesHours: [...peakHoursMap.values()],
      dailyTrend: [...dailyTrendMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
      dailyClosingStatus: latestClosing ?? null,
      deviceSyncStatus: branchDevices.map((d) => {
        const ageMinutes = d.lastSyncAt
          ? Math.floor((Date.now() - new Date(d.lastSyncAt).getTime()) / 60000)
          : null;
        return {
          deviceId: d.id,
          deviceName: d.deviceName,
          deviceCode: d.deviceCode,
          status: d.status,
          lastSyncAt: d.lastSyncAt,
          pendingUploadCount: d.pendingUploadCount,
          failedUploadCount: d.failedUploadCount,
          lastMenuVersion: d.lastMenuVersion,
          isStale: d.status === 'ACTIVE' && (ageMinutes === null || ageMinutes > 15),
        };
      }),
    };
  }

  async searchInvoices(filters: {
    branchId: string;
    query?: string;
    status?: string;
    cashierId?: string;
    from?: string;
    to?: string;
  }) {
    const conditions = [eq(invoices.branchId, filters.branchId)];
    if (filters.status) conditions.push(eq(invoices.status, filters.status));
    if (filters.cashierId) conditions.push(eq(invoices.cashierId, filters.cashierId));
    if (filters.from) conditions.push(gte(invoices.issuedAt, parseRangeDate(filters.from, false)));
    if (filters.to) conditions.push(lte(invoices.issuedAt, parseRangeDate(filters.to, true)));

    const rows = await this.dbService.db
      .select()
      .from(invoices)
      .where(and(...conditions))
      .orderBy(desc(invoices.issuedAt))
      .limit(500);

    const userRows = await this.dbService.db
      .select({ id: users.id, fullName: users.fullName, username: users.username })
      .from(users)
      .where(eq(users.branchId, filters.branchId));
    const userMap = new Map(userRows.map((u) => [u.id, u]));

    const payRows = await this.dbService.db
      .select()
      .from(payments)
      .where(eq(payments.branchId, filters.branchId));

    const filtered = filters.query
      ? rows.filter((r) =>
          r.invoiceNumber.toLowerCase().includes(filters.query!.trim().toLowerCase()),
        )
      : rows;

    return filtered.map((inv) => ({
      ...inv,
      cashierName: userMap.get(inv.cashierId)?.fullName ?? 'Unknown',
      payments: payRows.filter((p) => p.invoiceId === inv.id),
    }));
  }

  async getInvoiceDetails(branchId: string, invoiceId: string) {
    const [inv] = await this.dbService.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.branchId, branchId)))
      .limit(1);
    if (!inv) throw new NotFoundException('Invoice not found');

    const items = await this.dbService.db
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, inv.id));

    const payRows = await this.dbService.db
      .select()
      .from(payments)
      .where(eq(payments.invoiceId, inv.id));

    const refundRows = await this.dbService.db
      .select()
      .from(refunds)
      .where(eq(refunds.invoiceId, inv.id));

    const cnRows = await this.dbService.db
      .select()
      .from(creditNotes)
      .where(eq(creditNotes.originalInvoiceId, inv.id));

    return {
      invoice: inv,
      items,
      payments: payRows,
      refunds: refundRows,
      creditNotes: cnRows,
    };
  }

  async listOrders(branchId: string) {
    return this.dbService.db
      .select()
      .from(orders)
      .where(eq(orders.branchId, branchId))
      .orderBy(desc(orders.createdAt))
      .limit(300);
  }

  async issueAdminRefund(params: {
    branchId: string;
    invoiceId: string;
    amountPaise: number;
    refundMethod: 'CASH' | 'UPI_MANUAL';
    reason: string;
    adminUserId: string;
    adminRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, params.invoiceId), eq(invoices.branchId, params.branchId)))
        .limit(1);
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === InvoiceStatus.CANCELLED || inv.status === InvoiceStatus.REFUNDED) {
        throw new BadRequestException(`Cannot refund invoice with status ${inv.status}`);
      }

      const existingRefunds = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.invoiceId, inv.id));
      const alreadyRefunded = existingRefunds.reduce((s, r) => s + Number(r.amountPaise), 0);
      if (params.amountPaise <= 0 || alreadyRefunded + params.amountPaise > Number(inv.grandTotalPaise)) {
        throw new BadRequestException('Refund amount exceeds remaining refundable invoice balance');
      }

      const refundId = newUuid();
      const now = new Date();
      await tx.insert(refunds).values({
        id: refundId,
        invoiceId: inv.id,
        branchId: params.branchId,
        deviceId: inv.deviceId,
        refundMethod: params.refundMethod,
        amountPaise: params.amountPaise,
        reason: params.reason,
        requestedBy: params.adminUserId,
        approvedBy: params.adminUserId,
        status: 'COMPLETED',
        createdAt: now,
      });

      // Proportional GST credit note
      const ratio = params.amountPaise / Math.max(Number(inv.grandTotalPaise), 1);
      const cnTaxable = Math.round(Number(inv.taxablePaise) * ratio);
      const cnCgst = Math.round(Number(inv.cgstPaise) * ratio);
      const cnSgst = Math.round(Number(inv.sgstPaise) * ratio);
      const cnIgst = Math.round(Number(inv.igstPaise) * ratio);
      const cnId = newUuid();
      const [branch] = await tx
        .select()
        .from(branches)
        .where(eq(branches.id, params.branchId))
        .limit(1);
      const branchCode = (branch?.branchCode ?? 'S').slice(0, 2);
      const cnSeq = `${String(Date.now()).slice(-4)}${cnId.replace(/-/g, '').slice(-2).toUpperCase()}`;
      const creditNoteNumber = `CN${branchCode}/${inv.financialYear}/${cnSeq}`;

      await tx.insert(creditNotes).values({
        id: cnId,
        branchId: params.branchId,
        deviceId: inv.deviceId,
        creditNoteNumber,
        originalInvoiceId: inv.id,
        refundId,
        taxablePaise: cnTaxable,
        cgstPaise: cnCgst,
        sgstPaise: cnSgst,
        igstPaise: cnIgst,
        totalPaise: params.amountPaise,
        reason: params.reason,
        issuedAt: now,
      });

      await tx.insert(taxRecords).values({
        id: newUuid(),
        branchId: params.branchId,
        sourceType: 'CREDIT_NOTE',
        sourceId: cnId,
        supplyType: inv.supplyType,
        hsnSacCode: '996331',
        taxablePaise: -cnTaxable,
        cgstPaise: -cnCgst,
        sgstPaise: -cnSgst,
        igstPaise: -cnIgst,
        recordDate: now.toISOString().slice(0, 10),
      });

      if (alreadyRefunded + params.amountPaise === Number(inv.grandTotalPaise)) {
        await tx
          .update(invoices)
          .set({ status: InvoiceStatus.REFUNDED })
          .where(eq(invoices.id, inv.id));
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.adminUserId,
          userRole: params.adminRole,
          action: 'ADMIN_REFUND_ISSUED',
          affectedTable: 'refunds',
          affectedId: refundId,
          newValue: { invoiceId: inv.id, amountPaise: params.amountPaise, creditNoteNumber },
          reason: params.reason,
        },
        tx,
      );

      return { refundId, creditNoteNumber, amountPaise: params.amountPaise };
    });
  }

  async cancelAdminInvoice(params: {
    branchId: string;
    invoiceId: string;
    reason: string;
    adminUserId: string;
    adminRole: string;
  }) {
    if (params.reason.trim().length < 3) {
      throw new BadRequestException('Cancellation reason must be at least 3 characters');
    }

    return this.dbService.db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, params.invoiceId), eq(invoices.branchId, params.branchId)))
        .limit(1);
      if (!inv) throw new NotFoundException('Invoice not found');

      if (inv.status === InvoiceStatus.CANCELLED || inv.status === InvoiceStatus.REFUNDED) {
        throw new BadRequestException(`Invoice is already ${inv.status}`);
      }

      const now = new Date();
      await tx
        .update(invoices)
        .set({
          status: InvoiceStatus.CANCELLED,
          cancelledAt: now,
          cancelReason: params.reason.trim(),
          cancelledBy: params.adminUserId,
        })
        .where(eq(invoices.id, inv.id));

      await tx
        .update(payments)
        .set({ manualConfirmationStatus: 'VOIDED' })
        .where(eq(payments.invoiceId, inv.id));

      await tx
        .update(orders)
        .set({ status: 'CANCELLED', updatedAt: now })
        .where(eq(orders.id, inv.orderId));

      await this.auditService.record(
        {
          branchId: params.branchId,
          deviceId: inv.deviceId,
          userId: params.adminUserId,
          userRole: params.adminRole,
          action: 'ADMIN_INVOICE_CANCELLED',
          affectedTable: 'invoices',
          affectedId: inv.id,
          previousValue: { status: inv.status },
          newValue: { status: InvoiceStatus.CANCELLED, cancelledAt: now.toISOString() },
          reason: params.reason.trim(),
        },
        tx,
      );

      return { id: inv.id, status: InvoiceStatus.CANCELLED };
    });
  }

  async getSalesBreakdowns(branchId: string, from?: string, to?: string) {
    const list = await this.searchInvoices({ branchId, from, to });
    const active = list.filter(
      (i) => i.status !== InvoiceStatus.CANCELLED && i.status !== InvoiceStatus.WAITING,
    );
    const ids = new Set(active.map((i) => i.id));
    const items = (await this.dbService.db.select().from(invoiceItems)).filter((it) =>
      ids.has(it.invoiceId),
    );

    const byCashier = new Map<string, { cashierName: string; invoices: number; totalPaise: number }>();
    const byPayment = new Map<string, { method: string; count: number; totalPaise: number }>();

    for (const inv of active) {
      const c = byCashier.get(inv.cashierId) ?? {
        cashierName: inv.cashierName,
        invoices: 0,
        totalPaise: 0,
      };
      c.invoices += 1;
      c.totalPaise += Number(inv.grandTotalPaise);
      byCashier.set(inv.cashierId, c);

      for (const p of inv.payments.filter((px) => px.manualConfirmationStatus === 'CONFIRMED')) {
        const pm = byPayment.get(p.paymentMethod) ?? {
          method: p.paymentMethod,
          count: 0,
          totalPaise: 0,
        };
        pm.count += 1;
        pm.totalPaise += Number(p.amountPaise);
        byPayment.set(p.paymentMethod, pm);
      }
    }

    const byProduct = new Map<string, { productName: string; qty: number; totalPaise: number }>();
    for (const it of items) {
      const p = byProduct.get(it.productNameSnapshot) ?? {
        productName: it.productNameSnapshot,
        qty: 0,
        totalPaise: 0,
      };
      p.qty += it.quantity;
      p.totalPaise += Number(it.lineTotalPaise);
      byProduct.set(it.productNameSnapshot, p);
    }

    return {
      cashierWise: [...byCashier.values()],
      paymentWise: [...byPayment.values()],
      productWise: [...byProduct.values()].sort((a, b) => b.totalPaise - a.totalPaise),
    };
  }

  async exportSalesReport(params: {
    branchId: string;
    format: 'csv' | 'xlsx' | 'pdf';
    from?: string;
    to?: string;
  }): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
    const rows = await this.searchInvoices({
      branchId: params.branchId,
      from: params.from,
      to: params.to,
    });

    if (params.format === 'csv') {
      const header =
        'InvoiceNumber,IssuedAt,Status,Cashier,SubtotalINR,DiscountINR,TaxableINR,CGST_INR,SGST_INR,IGST_INR,GrandTotalINR';
      const lines = rows.map((r) =>
        [
          r.invoiceNumber,
          new Date(r.issuedAt).toISOString(),
          r.status,
          JSON.stringify(r.cashierName),
          (Number(r.subtotalPaise) / 100).toFixed(2),
          (Number(r.discountPaise) / 100).toFixed(2),
          (Number(r.taxablePaise) / 100).toFixed(2),
          (Number(r.cgstPaise) / 100).toFixed(2),
          (Number(r.sgstPaise) / 100).toFixed(2),
          (Number(r.igstPaise) / 100).toFixed(2),
          (Number(r.grandTotalPaise) / 100).toFixed(2),
        ].join(','),
      );
      return {
        filename: 'sales-report.csv',
        contentType: 'text/csv; charset=utf-8',
        buffer: Buffer.from([header, ...lines].join('\n'), 'utf8'),
      };
    }

    if (params.format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Sales Invoices');
      ws.addRow([
        'Invoice Number',
        'Issued At',
        'Status',
        'Cashier',
        'Subtotal (INR)',
        'Discount (INR)',
        'Taxable (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'Grand Total (INR)',
      ]);
      for (const r of rows) {
        ws.addRow([
          r.invoiceNumber,
          new Date(r.issuedAt).toISOString(),
          r.status,
          r.cashierName,
          Number(r.subtotalPaise) / 100,
          Number(r.discountPaise) / 100,
          Number(r.taxablePaise) / 100,
          Number(r.cgstPaise) / 100,
          Number(r.sgstPaise) / 100,
          Number(r.igstPaise) / 100,
          Number(r.grandTotalPaise) / 100,
        ]);
      }
      const arrayBuf = await wb.xlsx.writeBuffer();
      return {
        filename: 'sales-report.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(arrayBuf),
      };
    }

    // PDF export
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<Buffer>((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    doc.fontSize(16).text("Bangin' — Sales Report", { align: 'left' });
    doc.fontSize(10).text(`Generated: ${new Date().toISOString()}`);
    doc.moveDown();

    for (const r of rows.slice(0, 200)) {
      doc
        .fontSize(9)
        .text(
          `${r.invoiceNumber} | ${new Date(r.issuedAt).toISOString().slice(0, 16)} | ${r.status} | ${r.cashierName} | INR ${(Number(r.grandTotalPaise) / 100).toFixed(2)}`,
        );
    }
    doc.end();

    const buffer = await done;
    return {
      filename: 'sales-report.pdf',
      contentType: 'application/pdf',
      buffer,
    };
  }
}
