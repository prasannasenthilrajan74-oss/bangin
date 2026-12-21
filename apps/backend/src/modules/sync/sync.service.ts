import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  InvoiceStatus,
  ManualConfirmationStatus,
  PaymentMethod,
  RemoteCommandStatus,
  SyncAckStatus,
  type InvoiceSyncPayload,
  type PermissionCode,
  type RoleCode,
  type SyncAckRequest,
  type SyncEventEnvelope,
  type SyncPullResponse,
  type SyncPushItemResult,
  type SyncPushResponse,
} from '@bangin/shared-contracts';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { canonicalJson, newUuid, sha256Hex } from '../../common/utils/crypto.js';
import { resolveLatestAppUpdate } from '../../common/utils/app-updates.js';
import type { AuthenticatedDevice } from '../../common/types.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  applicationUpdates,
  auditLogs,
  cashSessions,
  creditNotes,
  dailyClosings,
  devices,
  ingredients,
  invoiceItems,
  invoices,
  orders,
  paymentAllocations,
  payments,
  permissions,
  recipes,
  refunds,
  remoteCommands,
  rolePermissions,
  roles,
  stockMovements,
  syncAcknowledgements,
  syncEvents,
  syncFailures,
  taxRecords,
  userRoles,
  users,
} from '../../db/schema.js';
import { MenuService } from '../menu/menu.service.js';

@Injectable()
export class SyncService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(MenuService) private readonly menuService: MenuService,
  ) {}

  async pushEvents(
    device: AuthenticatedDevice,
    events: SyncEventEnvelope[],
  ): Promise<SyncPushResponse> {
    if (events.length > 100) {
      throw new BadRequestException('Batch size cannot exceed 100 sync events');
    }

    const results: SyncPushItemResult[] = [];
    const batchAckId = newUuid();

    for (const evt of events) {
      if (evt.deviceId !== device.id) {
        results.push({
          eventId: evt.id,
          idempotencyKey: evt.idempotencyKey,
          ackStatus: SyncAckStatus.REJECTED_PERMANENT,
          errorCode: 'DEVICE_MISMATCH',
          errorMessage: 'Event deviceId does not match authenticated device',
        });
        continue;
      }

      const computedSha = sha256Hex(canonicalJson(evt.payload));
      if (evt.payloadSha256 && evt.payloadSha256 !== computedSha) {
        await this.recordFailure(device.id, evt, 'CHECKSUM_MISMATCH', 'Payload SHA-256 mismatch');
        results.push({
          eventId: evt.id,
          idempotencyKey: evt.idempotencyKey,
          ackStatus: SyncAckStatus.REJECTED_PERMANENT,
          errorCode: 'CHECKSUM_MISMATCH',
          errorMessage: 'Payload SHA-256 verification failed',
        });
        continue;
      }

      try {
        const ackStatus = await this.processSingleEvent(device, evt);
        results.push({
          eventId: evt.id,
          idempotencyKey: evt.idempotencyKey,
          ackStatus,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown sync processing error';
        await this.recordFailure(device.id, evt, 'EVENT_PROCESSING_REJECTED', msg);
        results.push({
          eventId: evt.id,
          idempotencyKey: evt.idempotencyKey,
          ackStatus: SyncAckStatus.REJECTED_PERMANENT,
          errorCode: 'EVENT_PROCESSING_REJECTED',
          errorMessage: msg,
        });
      }
    }

    await this.dbService.db
      .update(devices)
      .set({ lastSyncAt: new Date(), updatedAt: new Date() })
      .where(eq(devices.id, device.id));

    return {
      batchAckId,
      serverReceivedAt: new Date().toISOString(),
      results,
    };
  }

  private async processSingleEvent(
    device: AuthenticatedDevice,
    evt: SyncEventEnvelope,
  ): Promise<SyncAckStatus> {
    return this.dbService.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(syncEvents)
        .where(
          and(
            eq(syncEvents.deviceId, device.id),
            eq(syncEvents.idempotencyKey, evt.idempotencyKey),
          ),
        )
        .limit(1);

      if (existing.length > 0) {
        await tx.insert(syncAcknowledgements).values({
          id: newUuid(),
          syncEventId: evt.id,
          deviceId: device.id,
          ackStatus: SyncAckStatus.DUPLICATE_IGNORED,
          notes: 'Idempotent replay ignored',
        });
        return SyncAckStatus.DUPLICATE_IGNORED;
      }

      await tx.insert(syncEvents).values({
        id: evt.id,
        deviceId: device.id,
        sequenceNo: evt.sequenceNo,
        idempotencyKey: evt.idempotencyKey,
        aggregateType: evt.aggregateType,
        aggregateId: evt.aggregateId,
        eventType: evt.eventType,
        payloadJson: evt.payload as Record<string, unknown>,
        payloadSha256: evt.payloadSha256,
        status: 'ACKNOWLEDGED',
      });

      switch (evt.eventType) {
        case 'INVOICE_ISSUED':
          await this.applyInvoiceIssued(device, evt.payload as InvoiceSyncPayload, tx);
          break;
        case 'PAYMENT_RECORDED':
          await this.applyPaymentRecorded(device, evt.payload as any, tx);
          break;
        case 'REFUND_ISSUED':
          await this.applyRefundIssued(device, evt.payload as any, tx);
          break;
        case 'INVOICE_CANCELLED':
          await this.applyInvoiceCancelled(device, evt.payload as any, tx);
          break;
        case 'ORDER_CANCELLED':
          await this.applyOrderCancelled(device, evt.payload as any, tx);
          break;
        case 'INVOICE_STATUS_UPDATED':
          await this.applyInvoiceStatusUpdated(device, evt.payload as any, tx);
          break;
        case 'CASH_SESSION_OPENED':
          await this.applyCashSessionOpened(device, evt.payload as any, tx);
          break;
        case 'DAILY_CLOSING_SUBMITTED':
          await this.applyDailyClosingSubmitted(device, evt.payload as any, tx);
          break;
        case 'AUDIT_EVENT':
          await this.applyAuditEvent(device, evt.payload as any, tx);
          break;
        case 'STOCK_MOVEMENT':
          await this.applyStockMovement(device, evt.payload as any, tx);
          break;
        default:
          throw new Error(`Unsupported sync eventType: ${evt.eventType}`);
      }

      await tx.insert(syncAcknowledgements).values({
        id: newUuid(),
        syncEventId: evt.id,
        deviceId: device.id,
        ackStatus: SyncAckStatus.ACCEPTED,
      });

      return SyncAckStatus.ACCEPTED;
    });
  }

  private async applyInvoiceIssued(
    device: AuthenticatedDevice,
    payload: InvoiceSyncPayload,
    tx: any,
  ) {
    const { order, invoice, items, payments: payRows } = payload;
    if (!order || !invoice || !Array.isArray(items) || items.length === 0) {
      throw new Error('Invalid INVOICE_ISSUED payload: missing order, invoice, or items');
    }

    // Financial invariant validation
    const sumLineTotal = items.reduce((s, i) => s + Number(i.lineTotalPaise), 0);
    const sumTaxable = items.reduce((s, i) => s + Number(i.taxableValuePaise), 0);
    const sumCgst = items.reduce((s, i) => s + Number(i.cgstAmountPaise), 0);
    const sumSgst = items.reduce((s, i) => s + Number(i.sgstAmountPaise), 0);
    const sumIgst = items.reduce((s, i) => s + Number(i.igstAmountPaise), 0);

    if (sumLineTotal + Number(invoice.roundOffPaise) !== Number(invoice.grandTotalPaise)) {
      throw new Error(
        `Invoice total mismatch: items(${sumLineTotal}) + roundOff(${invoice.roundOffPaise}) != grandTotal(${invoice.grandTotalPaise})`,
      );
    }
    if (
      sumTaxable !== Number(invoice.taxablePaise) ||
      sumCgst !== Number(invoice.cgstPaise) ||
      sumSgst !== Number(invoice.sgstPaise) ||
      sumIgst !== Number(invoice.igstPaise)
    ) {
      throw new Error('Invoice GST summary does not match item tax breakdown');
    }

    for (const p of payRows ?? []) {
      if (p.paymentMethod !== PaymentMethod.CASH && p.paymentMethod !== PaymentMethod.UPI) {
        throw new Error(`Forbidden payment method: ${p.paymentMethod}`);
      }
      if (p.amountPaise <= 0) {
        throw new Error('Payment amount must be positive');
      }
      if (
        p.paymentMethod === PaymentMethod.UPI &&
        p.manualConfirmationStatus === ManualConfirmationStatus.CONFIRMED &&
        (!p.confirmedBy || !p.confirmedAt)
      ) {
        throw new Error('Confirmed UPI payment requires confirmedBy and confirmedAt');
      }
    }

    const confirmedTotal = (payRows ?? [])
      .filter((p) => p.manualConfirmationStatus === ManualConfirmationStatus.CONFIRMED)
      .reduce((s, p) => s + Number(p.amountPaise), 0);

    if (
      (invoice.status === InvoiceStatus.PAID || invoice.status === InvoiceStatus.COMPLETED) &&
      confirmedTotal !== Number(invoice.grandTotalPaise)
    ) {
      throw new Error(
        `${invoice.status} invoice requires confirmed payments (${confirmedTotal}) == grandTotal (${invoice.grandTotalPaise})`,
      );
    }

    await tx
      .insert(orders)
      .values({
        id: order.id,
        branchId: device.branchId,
        deviceId: device.id,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        status: order.status,
        notes: order.notes,
        cashierId: order.cashierId,
        createdAt: new Date(order.createdAt),
        updatedAt: new Date(order.updatedAt),
      })
      .onConflictDoNothing();

    const insertedInvoices = await tx
      .insert(invoices)
      .values({
        id: invoice.id,
        branchId: device.branchId,
        deviceId: device.id,
        orderId: order.id,
        invoiceNumber: invoice.invoiceNumber,
        financialYear: invoice.financialYear,
        shopNameSnapshot: invoice.shopNameSnapshot,
        shopAddressSnapshot: invoice.shopAddressSnapshot,
        shopGstinSnapshot: invoice.shopGstinSnapshot,
        shopStateCode: invoice.shopStateCode,
        supplyType: invoice.supplyType,
        customerId: invoice.customerId,
        cashierId: invoice.cashierId,
        status: invoice.status,
        subtotalPaise: invoice.subtotalPaise,
        discountPaise: invoice.discountPaise,
        taxablePaise: invoice.taxablePaise,
        cgstPaise: invoice.cgstPaise,
        sgstPaise: invoice.sgstPaise,
        igstPaise: invoice.igstPaise,
        roundOffPaise: invoice.roundOffPaise,
        grandTotalPaise: invoice.grandTotalPaise,
        issuedAt: new Date(invoice.issuedAt),
      })
      .onConflictDoNothing()
      .returning({ id: invoices.id });

    if (insertedInvoices.length === 0) {
      throw new Error(`Invoice ${invoice.id} has already been synced`);
    }

    for (const item of items) {
      await tx
        .insert(invoiceItems)
        .values({
          id: item.id,
          invoiceId: invoice.id,
          productId: item.productId,
          variantId: item.variantId,
          productNameSnapshot: item.productNameSnapshot,
          variantNameSnapshot: item.variantNameSnapshot,
          hsnSacSnapshot: item.hsnSacSnapshot,
          taxCategorySnapshot: item.taxCategorySnapshot,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          addonsTotalPaise: item.addonsTotalPaise,
          addonsSnapshotJson:
            typeof item.addonsSnapshotJson === 'string'
              ? JSON.parse(item.addonsSnapshotJson || '[]')
              : (item.addonsSnapshotJson ?? []),
          discountPaise: item.discountPaise,
          taxableValuePaise: item.taxableValuePaise,
          cgstRateBps: item.cgstRateBps,
          cgstAmountPaise: item.cgstAmountPaise,
          sgstRateBps: item.sgstRateBps,
          sgstAmountPaise: item.sgstAmountPaise,
          igstRateBps: item.igstRateBps,
          igstAmountPaise: item.igstAmountPaise,
          lineTotalPaise: item.lineTotalPaise,
        })
        .onConflictDoNothing();
    }

    for (const p of payRows ?? []) {
      await tx
        .insert(payments)
        .values({
          id: p.id,
          invoiceId: invoice.id,
          branchId: device.branchId,
          deviceId: device.id,
          paymentMethod: p.paymentMethod,
          amountPaise: p.amountPaise,
          tenderedPaise: p.tenderedPaise,
          changePaise: p.changePaise,
          referenceNote: p.referenceNote,
          manualConfirmationStatus: p.manualConfirmationStatus,
          confirmedBy: p.confirmedBy,
          confirmedAt: p.confirmedAt ? new Date(p.confirmedAt) : null,
          cashierId: p.cashierId,
          createdAt: new Date(p.createdAt),
        })
        .onConflictDoNothing();

      await tx
        .insert(paymentAllocations)
        .values({
          id: newUuid(),
          paymentId: p.id,
          invoiceId: invoice.id,
          allocatedPaise: p.amountPaise,
          createdAt: new Date(p.createdAt),
        })
        .onConflictDoNothing();
    }

    // Record GST ledger entries grouped by HSN/SAC once invoice is PAID or COMPLETED
    if (invoice.status === InvoiceStatus.PAID || invoice.status === InvoiceStatus.COMPLETED) {
      const byHsn = new Map<
        string,
        { taxable: number; cgst: number; sgst: number; igst: number }
      >();
      for (const item of items) {
        const agg = byHsn.get(item.hsnSacSnapshot) ?? {
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
        };
        agg.taxable += Number(item.taxableValuePaise);
        agg.cgst += Number(item.cgstAmountPaise);
        agg.sgst += Number(item.sgstAmountPaise);
        agg.igst += Number(item.igstAmountPaise);
        byHsn.set(item.hsnSacSnapshot, agg);
      }

      const recordDate = new Date(invoice.issuedAt).toISOString().slice(0, 10);
      for (const [hsnSacCode, agg] of byHsn.entries()) {
        await tx.insert(taxRecords).values({
          id: newUuid(),
          branchId: device.branchId,
          sourceType: 'INVOICE',
          sourceId: invoice.id,
          supplyType: invoice.supplyType,
          hsnSacCode,
          taxablePaise: agg.taxable,
          cgstPaise: agg.cgst,
          sgstPaise: agg.sgst,
          igstPaise: agg.igst,
          recordDate,
        });
      }
    }

    // Apply recipe-based stock deductions on cloud inventory
    for (const item of items) {
      const recipeRows = await tx
        .select()
        .from(recipes)
        .where(eq(recipes.productId, item.productId));

      const variantRecipes = item.variantId
        ? recipeRows.filter((r: any) => r.variantId === item.variantId)
        : [];
      const applicableRecipes =
        variantRecipes.length > 0
          ? variantRecipes
          : recipeRows.filter((r: any) => !r.variantId);

      for (const r of applicableRecipes) {
        const delta = -(Number(r.quantityPerSale) * item.quantity);
        await tx.insert(stockMovements).values({
          id: newUuid(),
          branchId: device.branchId,
          ingredientId: r.ingredientId,
          movementType: 'SALE_DEDUCTION',
          quantityDelta: delta.toFixed(4),
          referenceType: 'INVOICE',
          referenceId: invoice.id,
          notes: `Auto deduction from invoice ${invoice.invoiceNumber}`,
          createdBy: invoice.cashierId,
          createdAt: new Date(invoice.issuedAt),
        });
        await tx
          .update(ingredients)
          .set({
            currentStock: sql`${ingredients.currentStock} + ${delta.toFixed(4)}::numeric`,
            updatedAt: new Date(),
          })
          .where(eq(ingredients.id, r.ingredientId));
      }
    }

    await tx.insert(auditLogs).values({
      id: newUuid(),
      branchId: device.branchId,
      deviceId: device.id,
      userId: invoice.cashierId,
      userRole: 'CASHIER',
      action: 'INVOICE_SYNCED',
      affectedTable: 'invoices',
      affectedId: invoice.id,
      newValueJson: {
        invoiceNumber: invoice.invoiceNumber,
        grandTotalPaise: invoice.grandTotalPaise,
        status: invoice.status,
      },
      occurredAt: new Date(invoice.issuedAt),
    });
  }

  private async applyPaymentRecorded(device: AuthenticatedDevice, p: any, tx: any) {
    if (p.paymentMethod !== PaymentMethod.CASH && p.paymentMethod !== PaymentMethod.UPI) {
      throw new Error(`Forbidden payment method: ${p.paymentMethod}`);
    }
    if (
      p.paymentMethod === PaymentMethod.UPI &&
      p.manualConfirmationStatus === ManualConfirmationStatus.CONFIRMED &&
      (!p.confirmedBy || !p.confirmedAt)
    ) {
      throw new Error('Confirmed UPI payment requires confirmedBy and confirmedAt');
    }

    await tx
      .insert(payments)
      .values({
        id: p.id,
        invoiceId: p.invoiceId,
        branchId: device.branchId,
        deviceId: device.id,
        paymentMethod: p.paymentMethod,
        amountPaise: p.amountPaise,
        tenderedPaise: p.tenderedPaise,
        changePaise: p.changePaise,
        referenceNote: p.referenceNote ?? null,
        manualConfirmationStatus: p.manualConfirmationStatus,
        confirmedBy: p.confirmedBy ?? null,
        confirmedAt: p.confirmedAt ? new Date(p.confirmedAt) : null,
        cashierId: p.cashierId,
        createdAt: new Date(p.createdAt),
      })
      .onConflictDoNothing();

    await tx
      .insert(paymentAllocations)
      .values({
        id: newUuid(),
        paymentId: p.id,
        invoiceId: p.invoiceId,
        allocatedPaise: p.amountPaise,
        createdAt: new Date(p.createdAt),
      })
      .onConflictDoNothing();

    const [inv] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, p.invoiceId))
      .limit(1);

    if (inv) {
      const allPay = await tx
        .select()
        .from(payments)
        .where(eq(payments.invoiceId, inv.id));
      const confirmedSum = allPay
        .filter((x: any) => x.manualConfirmationStatus === 'CONFIRMED')
        .reduce((s: number, x: any) => s + Number(x.amountPaise), 0);

      const newStatus =
        confirmedSum >= Number(inv.grandTotalPaise)
          ? inv.status === InvoiceStatus.COMPLETED
            ? InvoiceStatus.COMPLETED
            : InvoiceStatus.PAID
          : InvoiceStatus.WAITING;

      if (newStatus !== inv.status && inv.status !== InvoiceStatus.CANCELLED && inv.status !== InvoiceStatus.REFUNDED) {
        await tx.update(invoices).set({ status: newStatus }).where(eq(invoices.id, inv.id));
        if (newStatus === InvoiceStatus.PAID || newStatus === InvoiceStatus.COMPLETED) {
          await this.ensureTaxRecordsForInvoice(device.branchId, inv, tx);
        }
      }
    }
  }

  private async applyRefundIssued(device: AuthenticatedDevice, payload: any, tx: any) {
    const { refund, creditNote } = payload;
    await tx
      .insert(refunds)
      .values({
        id: refund.id,
        invoiceId: refund.invoiceId,
        paymentId: refund.paymentId ?? null,
        branchId: device.branchId,
        deviceId: device.id,
        refundMethod: refund.refundMethod,
        amountPaise: refund.amountPaise,
        reason: refund.reason,
        requestedBy: refund.requestedBy,
        approvedBy: refund.approvedBy,
        status: 'COMPLETED',
        createdAt: new Date(refund.createdAt),
      })
      .onConflictDoNothing();

    if (creditNote) {
      await tx
        .insert(creditNotes)
        .values({
          id: creditNote.id,
          branchId: device.branchId,
          deviceId: device.id,
          creditNoteNumber: creditNote.creditNoteNumber,
          originalInvoiceId: creditNote.originalInvoiceId,
          refundId: refund.id,
          taxablePaise: creditNote.taxablePaise,
          cgstPaise: creditNote.cgstPaise,
          sgstPaise: creditNote.sgstPaise,
          igstPaise: creditNote.igstPaise,
          totalPaise: creditNote.totalPaise,
          reason: creditNote.reason,
          issuedAt: new Date(creditNote.issuedAt),
        })
        .onConflictDoNothing();

      await tx.insert(taxRecords).values({
        id: newUuid(),
        branchId: device.branchId,
        sourceType: 'CREDIT_NOTE',
        sourceId: creditNote.id,
        supplyType: creditNote.supplyType ?? 'INTRA_STATE',
        hsnSacCode: creditNote.hsnSacCode ?? '996331',
        taxablePaise: -Math.abs(Number(creditNote.taxablePaise)),
        cgstPaise: -Math.abs(Number(creditNote.cgstPaise)),
        sgstPaise: -Math.abs(Number(creditNote.sgstPaise)),
        igstPaise: -Math.abs(Number(creditNote.igstPaise)),
        recordDate: new Date(creditNote.issuedAt).toISOString().slice(0, 10),
      });
    }

    const [inv] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, refund.invoiceId))
      .limit(1);
    if (inv && (inv.status === InvoiceStatus.PAID || inv.status === InvoiceStatus.COMPLETED)) {
      await tx
        .update(invoices)
        .set({ status: InvoiceStatus.REFUNDED })
        .where(eq(invoices.id, inv.id));
    }

    await tx.insert(auditLogs).values({
      id: newUuid(),
      branchId: device.branchId,
      deviceId: device.id,
      userId: refund.approvedBy,
      userRole: 'ADMIN',
      action: 'REFUND_SYNCED',
      affectedTable: 'refunds',
      affectedId: refund.id,
      newValueJson: refund,
      reason: refund.reason,
      occurredAt: new Date(refund.createdAt),
    });
  }

  private async ensureTaxRecordsForInvoice(branchId: string, inv: any, tx: any) {
    const existing = await tx
      .select({ id: taxRecords.id })
      .from(taxRecords)
      .where(and(eq(taxRecords.sourceType, 'INVOICE'), eq(taxRecords.sourceId, inv.id)))
      .limit(1);
    if (existing.length > 0) return;

    const items = await tx
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, inv.id));

    const byHsn = new Map<
      string,
      { taxable: number; cgst: number; sgst: number; igst: number }
    >();
    for (const item of items) {
      const agg = byHsn.get(item.hsnSacSnapshot) ?? {
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
      };
      agg.taxable += Number(item.taxableValuePaise);
      agg.cgst += Number(item.cgstAmountPaise);
      agg.sgst += Number(item.sgstAmountPaise);
      agg.igst += Number(item.igstAmountPaise);
      byHsn.set(item.hsnSacSnapshot, agg);
    }

    const recordDate = new Date(inv.issuedAt).toISOString().slice(0, 10);
    for (const [hsnSacCode, agg] of byHsn.entries()) {
      await tx.insert(taxRecords).values({
        id: newUuid(),
        branchId,
        sourceType: 'INVOICE',
        sourceId: inv.id,
        supplyType: inv.supplyType,
        hsnSacCode,
        taxablePaise: agg.taxable,
        cgstPaise: agg.cgst,
        sgstPaise: agg.sgst,
        igstPaise: agg.igst,
        recordDate,
      });
    }
  }

  private async resolveExistingUserId(userId: string | null | undefined, tx: any): Promise<string | null> {
    if (!userId) return null;
    const rows = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    return rows.length > 0 ? userId : null;
  }

  private async applyInvoiceCancelled(device: AuthenticatedDevice, payload: any, tx: any) {
    const cancelledBy = await this.resolveExistingUserId(payload.cancelledBy, tx);
    const cancelledAt = new Date(payload.cancelledAt);
    const [inv] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, payload.invoiceId))
      .limit(1);

    await tx
      .update(invoices)
      .set({
        status: InvoiceStatus.CANCELLED,
        cancelledAt,
        cancelReason: payload.reason,
        cancelledBy,
      })
      .where(eq(invoices.id, payload.invoiceId));

    await tx
      .update(payments)
      .set({ manualConfirmationStatus: 'VOIDED' })
      .where(eq(payments.invoiceId, payload.invoiceId));

    if (inv?.orderId) {
      await tx
        .update(orders)
        .set({ status: 'CANCELLED', updatedAt: cancelledAt })
        .where(eq(orders.id, inv.orderId));
    }

    await tx.insert(auditLogs).values({
      id: newUuid(),
      branchId: device.branchId,
      deviceId: device.id,
      userId: cancelledBy,
      userRole: payload.userRole ?? 'CASHIER',
      action: 'INVOICE_CANCELLED',
      affectedTable: 'invoices',
      affectedId: payload.invoiceId,
      reason: payload.reason,
      occurredAt: cancelledAt,
    });
  }

  private async applyOrderCancelled(device: AuthenticatedDevice, payload: any, tx: any) {
    const cancelledBy = await this.resolveExistingUserId(payload.cancelledBy, tx);
    const cancelledAt = new Date(payload.cancelledAt);
    await tx
      .update(orders)
      .set({ status: 'CANCELLED', updatedAt: cancelledAt })
      .where(eq(orders.id, payload.orderId));

    const linkedInvoices = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.orderId, payload.orderId));

    for (const inv of linkedInvoices) {
      if (inv.status !== InvoiceStatus.CANCELLED && inv.status !== InvoiceStatus.REFUNDED) {
        await tx
          .update(invoices)
          .set({
            status: InvoiceStatus.CANCELLED,
            cancelledAt,
            cancelReason: payload.reason,
            cancelledBy,
          })
          .where(eq(invoices.id, inv.id));
        await tx
          .update(payments)
          .set({ manualConfirmationStatus: 'VOIDED' })
          .where(eq(payments.invoiceId, inv.id));
      }
    }

    await tx.insert(auditLogs).values({
      id: newUuid(),
      branchId: device.branchId,
      deviceId: device.id,
      userId: cancelledBy,
      userRole: payload.userRole ?? 'CASHIER',
      action: 'ORDER_CANCELLED',
      affectedTable: 'orders',
      affectedId: payload.orderId,
      reason: payload.reason,
      occurredAt: cancelledAt,
    });
  }

  private async applyInvoiceStatusUpdated(device: AuthenticatedDevice, payload: any, tx: any) {
    const updatedBy = await this.resolveExistingUserId(payload.updatedBy, tx);
    const updatedAt = new Date(payload.updatedAt);
    const nextStatus = String(payload.status ?? '').toUpperCase();
    if (!['WAITING', 'PAID', 'COMPLETED'].includes(nextStatus)) {
      throw new Error(`Unsupported invoice status transition: ${nextStatus}`);
    }

    const [inv] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, payload.invoiceId))
      .limit(1);

    if (!inv || inv.status === InvoiceStatus.CANCELLED || inv.status === InvoiceStatus.REFUNDED) {
      return;
    }

    await tx
      .update(invoices)
      .set({ status: nextStatus })
      .where(eq(invoices.id, inv.id));

    await tx
      .update(orders)
      .set({ status: nextStatus, updatedAt })
      .where(eq(orders.id, inv.orderId));

    if (nextStatus === InvoiceStatus.PAID || nextStatus === InvoiceStatus.COMPLETED) {
      await this.ensureTaxRecordsForInvoice(device.branchId, inv, tx);
    }

    await tx.insert(auditLogs).values({
      id: newUuid(),
      branchId: device.branchId,
      deviceId: device.id,
      userId: updatedBy,
      userRole: payload.userRole ?? 'CASHIER',
      action: 'INVOICE_STATUS_UPDATED',
      affectedTable: 'invoices',
      affectedId: inv.id,
      previousValueJson: { status: inv.status },
      newValueJson: { status: nextStatus },
      occurredAt: updatedAt,
    });
  }

  private async applyCashSessionOpened(device: AuthenticatedDevice, payload: any, tx: any) {
    await tx
      .insert(cashSessions)
      .values({
        id: payload.id,
        branchId: device.branchId,
        deviceId: device.id,
        openedBy: payload.openedBy,
        openedAt: new Date(payload.openedAt),
        openingCashPaise: payload.openingCashPaise,
        status: payload.status ?? 'OPEN',
      })
      .onConflictDoNothing();
  }

  private async applyDailyClosingSubmitted(device: AuthenticatedDevice, payload: any, tx: any) {
    await tx
      .insert(dailyClosings)
      .values({
        id: payload.id,
        cashSessionId: payload.cashSessionId,
        branchId: device.branchId,
        deviceId: device.id,
        businessDate: String(payload.businessDate).slice(0, 10),
        totalInvoices: payload.totalInvoices,
        cashCollectionsPaise: payload.cashCollectionsPaise,
        upiCollectionsPaise: payload.upiCollectionsPaise,
        splitPaymentsCount: payload.splitPaymentsCount ?? 0,
        refundsPaise: payload.refundsPaise ?? 0,
        discountsPaise: payload.discountsPaise ?? 0,
        cancelledInvoicesCount: payload.cancelledInvoicesCount ?? 0,
        expectedCashPaise: payload.expectedCashPaise,
        actualCashPaise: payload.actualCashPaise,
        cashDifferencePaise: payload.cashDifferencePaise,
        remarks: payload.remarks ?? null,
        closedBy: payload.closedBy,
        closedAt: new Date(payload.closedAt),
      })
      .onConflictDoNothing();

    await tx
      .update(cashSessions)
      .set({ status: 'CLOSED' })
      .where(eq(cashSessions.id, payload.cashSessionId));
  }

  private async applyAuditEvent(device: AuthenticatedDevice, payload: any, tx: any) {
    let resolvedUserId: string | null = payload.userId ?? null;
    let newValueJson = payload.newValue ?? null;

    if (resolvedUserId) {
      const [foundUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, resolvedUserId))
        .limit(1);
      if (!foundUser) {
        const preserved =
          newValueJson && typeof newValueJson === 'object' && !Array.isArray(newValueJson)
            ? { ...(newValueJson as Record<string, unknown>), originalUserId: resolvedUserId }
            : { value: newValueJson, originalUserId: resolvedUserId };
        newValueJson = preserved;
        resolvedUserId = null;
      }
    }

    await tx
      .insert(auditLogs)
      .values({
        id: payload.id ?? newUuid(),
        branchId: device.branchId,
        deviceId: device.id,
        userId: resolvedUserId,
        userRole: payload.userRole ?? 'CASHIER',
        action: payload.action,
        affectedTable: payload.affectedTable ?? 'pos',
        affectedId: String(payload.affectedId ?? device.id),
        previousValueJson: payload.previousValue ?? null,
        newValueJson,
        reason: payload.reason ?? null,
        occurredAt: payload.occurredAt ? new Date(payload.occurredAt) : new Date(),
      })
      .onConflictDoNothing();
  }

  private async applyStockMovement(device: AuthenticatedDevice, payload: any, tx: any) {
    await tx
      .insert(stockMovements)
      .values({
        id: payload.id ?? newUuid(),
        branchId: device.branchId,
        ingredientId: payload.ingredientId,
        movementType: payload.movementType,
        quantityDelta: String(payload.quantityDelta),
        referenceType: payload.referenceType ?? 'POS',
        referenceId: payload.referenceId ?? null,
        notes: payload.notes ?? null,
        createdBy: payload.createdBy ?? null,
        createdAt: payload.createdAt ? new Date(payload.createdAt) : new Date(),
      })
      .onConflictDoNothing();
  }

  private async recordFailure(
    deviceId: string,
    evt: SyncEventEnvelope,
    errorCode: string,
    errorMessage: string,
  ) {
    await this.dbService.db.insert(syncFailures).values({
      id: newUuid(),
      syncEventId: evt.id,
      deviceId,
      idempotencyKey: evt.idempotencyKey,
      errorCode,
      errorMessage,
      payloadJson: evt.payload as Record<string, unknown>,
    });
  }

  async pullUpdates(
    device: AuthenticatedDevice,
    sinceMenuVersion: number,
  ): Promise<SyncPullResponse> {
    const latestMenuVersion = await this.menuService.getLatestMenuVersion(device.branchId);
    const menu =
      sinceMenuVersion < latestMenuVersion
        ? await this.menuService.buildSyncMenuPayload(device.branchId, latestMenuVersion)
        : null;

    const branchUsers = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.branchId, device.branchId));

    const userRoleRows = await this.dbService.db
      .select({
        userId: userRoles.userId,
        roleId: roles.id,
        roleCode: roles.code,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.branchId, device.branchId));

    const rolePermRows = await this.dbService.db
      .select({
        roleId: rolePermissions.roleId,
        code: permissions.code,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id));

    const mappedUsers = branchUsers.map((u) => {
      const ur = userRoleRows.find((r) => r.userId === u.id);
      const perms = ur
        ? rolePermRows.filter((rp) => rp.roleId === ur.roleId).map((rp) => rp.code as PermissionCode)
        : [];
      return {
        id: u.id,
        branchId: u.branchId,
        username: u.username,
        fullName: u.fullName,
        role: (ur?.roleCode ?? 'CASHIER') as RoleCode,
        permissions: perms,
        offlinePasswordHash: u.offlinePasswordHash,
        maxDiscountBps: u.maxDiscountBps,
        isActive: u.isActive,
        updatedAt: new Date(u.updatedAt).toISOString(),
      };
    });

    const pendingCmds = await this.dbService.db
      .select()
      .from(remoteCommands)
      .where(
        and(
          eq(remoteCommands.targetDeviceId, device.id),
          inArray(remoteCommands.status, [
            RemoteCommandStatus.PENDING,
            RemoteCommandStatus.DELIVERED,
          ]),
        ),
      );

    for (const cmd of pendingCmds) {
      if (cmd.status === RemoteCommandStatus.PENDING) {
        await this.dbService.db
          .update(remoteCommands)
          .set({ status: RemoteCommandStatus.DELIVERED })
          .where(eq(remoteCommands.id, cmd.id));
      }
    }

    const [dbLatestUpdate] = await this.dbService.db
      .select()
      .from(applicationUpdates)
      .orderBy(desc(applicationUpdates.publishedAt))
      .limit(1);
    const latestUpdate = await resolveLatestAppUpdate(dbLatestUpdate ?? null);

    return {
      serverTime: new Date().toISOString(),
      latestMenuVersion,
      menu,
      users: mappedUsers,
      pendingCommands: pendingCmds.map((c) => ({
        id: c.id,
        commandType: c.commandType as any,
        payload: c.payloadJson as Record<string, unknown>,
        issuedAt: new Date(c.issuedAt).toISOString(),
      })),
      latestAppUpdate: latestUpdate
        ? {
            version: latestUpdate.version,
            downloadUrl: latestUpdate.downloadUrl,
            sha256: latestUpdate.sha256,
            signature: latestUpdate.signature,
            releaseNotes: latestUpdate.releaseNotes,
            isMandatory: latestUpdate.isMandatory,
          }
        : null,
      deviceStatus: device.status as any,
    };
  }

  async acknowledgeSync(device: AuthenticatedDevice, ack: SyncAckRequest) {
    const now = new Date();
    await this.dbService.db
      .update(devices)
      .set({
        lastMenuVersion: ack.appliedMenuVersion,
        lastSyncAt: now,
        lastHeartbeatAt: now,
        appVersion: ack.telemetry.appVersion,
        pendingUploadCount: ack.telemetry.pendingUploadCount,
        failedUploadCount: ack.telemetry.failedUploadCount,
        lastBackupAt: ack.telemetry.lastBackupAt ? new Date(ack.telemetry.lastBackupAt) : null,
        dbIntegrityOk: ack.telemetry.dbIntegrityOk,
        updatedAt: now,
      })
      .where(eq(devices.id, device.id));

    for (const cr of ack.commandResults) {
      await this.dbService.db
        .update(remoteCommands)
        .set({
          status: cr.status,
          acknowledgedAt: now,
          ackMessage: cr.message ?? null,
        })
        .where(
          and(
            eq(remoteCommands.id, cr.commandId),
            eq(remoteCommands.targetDeviceId, device.id),
          ),
        );
    }

    return { ok: true, serverTime: now.toISOString() };
  }

  async getSyncOverview(branchId: string) {
    const devRows = await this.dbService.db
      .select()
      .from(devices)
      .where(eq(devices.branchId, branchId));

    const branchDeviceIds = devRows.map((d) => d.id);
    if (branchDeviceIds.length === 0) {
      return {
        devices: [],
        recentEvents: [],
        failures: [],
        unresolvedFailuresCount: 0,
      };
    }

    const recentEvents = await this.dbService.db
      .select()
      .from(syncEvents)
      .where(inArray(syncEvents.deviceId, branchDeviceIds))
      .orderBy(desc(syncEvents.receivedAt))
      .limit(100);

    const failures = await this.dbService.db
      .select()
      .from(syncFailures)
      .where(inArray(syncFailures.deviceId, branchDeviceIds))
      .orderBy(desc(syncFailures.createdAt))
      .limit(100);

    const unresolvedFailuresCount = failures.filter((f) => !f.resolvedAt).length;

    return {
      devices: devRows,
      recentEvents,
      failures,
      unresolvedFailuresCount,
    };
  }

  async resolveFailure(params: {
    branchId: string;
    failureId: string;
    adminUserId: string;
    adminRole: string;
    note?: string;
  }) {
    const devRows = await this.dbService.db
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.branchId, params.branchId));
    const branchDeviceIds = devRows.map((d) => d.id);
    if (branchDeviceIds.length === 0) {
      throw new NotFoundException('Sync failure not found');
    }

    return this.dbService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(syncFailures)
        .where(
          and(
            eq(syncFailures.id, params.failureId),
            inArray(syncFailures.deviceId, branchDeviceIds),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException('Sync failure not found');
      }
      if (existing.resolvedAt) {
        return existing;
      }

      const now = new Date();
      const [updated] = await tx
        .update(syncFailures)
        .set({ resolvedAt: now, resolvedBy: params.adminUserId })
        .where(eq(syncFailures.id, params.failureId))
        .returning();

      await tx.insert(auditLogs).values({
        id: newUuid(),
        branchId: params.branchId,
        deviceId: existing.deviceId,
        userId: params.adminUserId,
        userRole: params.adminRole,
        action: 'SYNC_FAILURE_RESOLVED',
        affectedTable: 'sync_failures',
        affectedId: existing.id,
        previousValueJson: { resolvedAt: null, errorCode: existing.errorCode },
        newValueJson: { resolvedAt: now.toISOString(), resolvedBy: params.adminUserId },
        reason: params.note?.trim() || 'Marked resolved by administrator',
        occurredAt: now,
      });

      return updated;
    });
  }

  async resolveAllFailures(params: {
    branchId: string;
    adminUserId: string;
    adminRole: string;
    note?: string;
  }) {
    const devRows = await this.dbService.db
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.branchId, params.branchId));
    const branchDeviceIds = devRows.map((d) => d.id);
    if (branchDeviceIds.length === 0) {
      return { resolvedCount: 0 };
    }

    return this.dbService.db.transaction(async (tx) => {
      const unresolved = await tx
        .select({ id: syncFailures.id })
        .from(syncFailures)
        .where(
          and(
            inArray(syncFailures.deviceId, branchDeviceIds),
            isNull(syncFailures.resolvedAt),
          ),
        );

      if (unresolved.length === 0) {
        return { resolvedCount: 0 };
      }

      const now = new Date();
      const ids = unresolved.map((r) => r.id);
      await tx
        .update(syncFailures)
        .set({ resolvedAt: now, resolvedBy: params.adminUserId })
        .where(inArray(syncFailures.id, ids));

      await tx.insert(auditLogs).values({
        id: newUuid(),
        branchId: params.branchId,
        deviceId: null,
        userId: params.adminUserId,
        userRole: params.adminRole,
        action: 'SYNC_FAILURE_RESOLVED',
        affectedTable: 'sync_failures',
        affectedId: `batch:${ids.length}`,
        newValueJson: { resolvedIds: ids, resolvedCount: ids.length },
        reason: params.note?.trim() || 'Bulk resolved by administrator',
        occurredAt: now,
      });

      return { resolvedCount: ids.length };
    });
  }
}
