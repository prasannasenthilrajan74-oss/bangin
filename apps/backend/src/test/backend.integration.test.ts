import 'reflect-metadata';
import { PGlite } from '@electric-sql/pglite';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  InvoiceStatus,
  ManualConfirmationStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  RoleCode,
  SupplyType,
  SyncAckStatus,
  calculateLineTax,
} from '@bangin/shared-contracts';
import { eq } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { GlobalHttpExceptionFilter } from '../common/filters/http-exception.filter.js';
import { canonicalJson, newUuid, sha256Hex } from '../common/utils/crypto.js';
import { bootstrapCoreData } from '../db/bootstrap.js';
import { DatabaseService, type AppDb, type RawSqlClient } from '../db/database.service.js';
import { runSqlMigrations } from '../db/migrations.js';
import * as schema from '../db/schema.js';
import { MenuService } from '../modules/menu/menu.service.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { ResendEmailService } from '../modules/auth/resend-email.service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('Bangin Backend E2E Integration (Real PostgreSQL SQL + Triggers + NestJS)', () => {
  let pgLite: PGlite;
  let app: INestApplication;
  let dbService: DatabaseService;
  let adminToken: string;
  let cashierToken: string;
  let cashierRefreshToken: string;
  let cashierId: string;
  let adminId: string;
  let branchId: string;
  let deviceId: string;
  let deviceToken: string;
  let friedChickenProductId: string;
  let friedChickenMediumVariantId: string;
  let stripsProductId: string;
  let stripsMediumVariantId: string;
  let mojitoProductId: string;
  let syncedInvoiceId: string;
  let secondInvoiceId: string;
  let syncedOrderId: string;

  beforeAll(async () => {
    pgLite = new PGlite();
    const raw: RawSqlClient = {
      async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
        const res = await pgLite.query<T>(text, params);
        return { rows: res.rows };
      },
      async exec(sqlText: string) {
        await pgLite.exec(sqlText);
      },
    };
    const db = drizzlePglite(pgLite, { schema }) as unknown as AppDb;
    dbService = new DatabaseService(db, raw);

    await runSqlMigrations(raw);
    const boot = await bootstrapCoreData(db);
    branchId = boot.branchId;
    adminId = boot.adminUserId;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useValue(dbService)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new GlobalHttpExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await pgLite?.close();
  });

  it('authenticates Admin, creates Cashier, and blocks Cashier from Admin actions (RBAC Security)', async () => {
    // 1. Wrong password fails and is audited
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: 'admin', password: 'WrongPassword!' })
      .expect(401);

    // 2. Admin logs in
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: 'admin', password: 'ChangeMe@12345' })
      .expect(201);

    adminToken = adminLogin.body.accessToken;
    expect(adminLogin.body.user.role).toBe(RoleCode.ADMIN);

    // 3. Admin creates a Cashier
    const createCashier = await request(app.getHttpServer())
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'cashier1',
        fullName: 'Ravi Kumar',
        password: 'CashierPass@123',
        roleCode: RoleCode.CASHIER,
        maxDiscountBps: 500,
      })
      .expect(201);
    cashierId = createCashier.body.id;

    // 4. Cashier logs in
    const cashierLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: 'cashier1', password: 'CashierPass@123' })
      .expect(201);
    cashierToken = cashierLogin.body.accessToken;
    cashierRefreshToken = cashierLogin.body.refreshToken;
    expect(cashierLogin.body.user.role).toBe(RoleCode.CASHIER);

    // 5. Security: Cashier MUST NOT be able to create products, change prices, read audits, or issue refunds
    await request(app.getHttpServer())
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ name: 'Hacked Category' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/pricing/change')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        entityType: 'PRODUCT',
        entityId: newUuid(),
        newPricePaise: 100,
        reason: 'Unauthorized test',
      })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/audits')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);
  });

  it('enrolls POS device, imports verified Bangin menu, pulls menu, and sends explicit ack', async () => {
    // 1. Admin creates enrollment code
    const codeRes = await request(app.getHttpServer())
      .post('/api/v1/devices/enrollment-codes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ deviceName: 'Counter POS 1', deviceCode: '1' })
      .expect(201);

    // 2. POS enrolls
    const enrollRes = await request(app.getHttpServer())
      .post('/api/v1/devices/enroll')
      .send({
        enrollmentCode: codeRes.body.enrollmentCode,
        deviceName: 'Counter POS 1',
        appVersion: '1.0.0',
      })
      .expect(201);

    deviceId = enrollRes.body.deviceId;
    deviceToken = enrollRes.body.deviceToken;
    expect(deviceToken).toBeTruthy();

    // 3. Admin imports verified Bangin' menu JSON
    const seedPath = join(__dirname, '..', '..', '..', '..', 'infra', 'seeds', 'bangin-menu-verified.json');
    const seedJson = JSON.parse(readFileSync(seedPath, 'utf8'));

    const importRes = await request(app.getHttpServer())
      .post('/api/v1/products/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        categories: seedJson.categories,
        products: seedJson.products,
      })
      .expect(201);

    expect(importRes.body.createdCategories).toBe(3);
    expect(importRes.body.createdProducts).toBe(15);
    expect(importRes.body.menuVersion).toBe(2);

    // 4. POS pulls menu updates
    const pullRes = await request(app.getHttpServer())
      .get('/api/v1/sync/pull?sinceMenuVersion=0')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .expect(200);

    expect(pullRes.body.latestMenuVersion).toBe(2);
    expect(pullRes.body.menu.products.length).toBe(15);
    expect(pullRes.body.users.length).toBe(2);

    const popcorn = pullRes.body.menu.products.find((p: any) => p.sku === 'FC-POPCORN');
    expect(popcorn).toBeDefined();
    friedChickenProductId = popcorn.id;
    friedChickenMediumVariantId = popcorn.variants.find((v: any) => v.name === 'Medium').id;

    const strips = pullRes.body.menu.products.find((p: any) => p.sku === 'FC-STRIPS');
    expect(strips).toBeDefined();
    stripsProductId = strips.id;
    stripsMediumVariantId = strips.variants.find((v: any) => v.name === 'Medium').id;

    const mojito = pullRes.body.menu.products.find((p: any) => p.sku === 'MOJ-BLUE-LAGOON');
    expect(mojito).toBeDefined();
    mojitoProductId = mojito.id;

    // 5. POS sends explicit ACK
    await request(app.getHttpServer())
      .post('/api/v1/sync/ack')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        appliedMenuVersion: 2,
        commandResults: pullRes.body.pendingCommands.map((c: any) => ({
          commandId: c.id,
          status: 'ACKNOWLEDGED',
        })),
        telemetry: {
          appVersion: '1.0.0',
          pendingUploadCount: 0,
          failedUploadCount: 0,
          lastBackupAt: new Date().toISOString(),
          dbIntegrityOk: true,
        },
      })
      .expect(201);
  });

  it('pushes offline invoices (Split Cash + Manual UPI), deduplicates retries, rejects invalid financial payloads', async () => {
    // Prepare a real ₹500 invoice: 2 x Fried Chicken Popcorn Medium (₹180) + 1 x Chicken Bucket? Let's use 1 x ₹500 item or 2 x ₹180 + 1 x ₹140?
    // Actually: 1 x ₹180 + 1 x ₹300? Wait: let's do 2 x ₹250 Large = ₹500 (50000 paise) split ₹200 Cash + ₹300 UPI!
    const lineCalc = calculateLineTax({
      unitPricePaise: 25000,
      addonsTotalPaise: 0,
      quantity: 2,
      discountPaise: 0,
      isTaxInclusive: true,
      cgstRateBps: 250,
      sgstRateBps: 250,
      igstRateBps: 500,
      supplyType: SupplyType.INTRA_STATE,
    });
    expect(lineCalc.lineTotalPaise).toBe(50000);

    syncedOrderId = newUuid();
    syncedInvoiceId = newUuid();
    const itemId = newUuid();
    const cashPayId = newUuid();
    const upiPayId = newUuid();
    const nowIso = new Date().toISOString();

    const invoicePayload = {
      order: {
        id: syncedOrderId,
        branchId,
        deviceId,
        orderNumber: 'ORD-S1-000001',
        orderType: OrderType.DINE_IN,
        status: OrderStatus.COMPLETED,
        notes: 'Extra crispy',
        cashierId,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      invoice: {
        id: syncedInvoiceId,
        branchId,
        deviceId,
        orderId: syncedOrderId,
        invoiceNumber: 'S1/2627/000001',
        financialYear: '2627',
        shopNameSnapshot: "Bangin' - Main Shop",
        shopAddressSnapshot: 'Main Street',
        shopGstinSnapshot: null,
        shopStateCode: '33',
        supplyType: SupplyType.INTRA_STATE,
        customerId: null,
        cashierId,
        status: InvoiceStatus.PAID,
        subtotalPaise: 50000,
        discountPaise: 0,
        taxablePaise: lineCalc.taxableValuePaise,
        cgstPaise: lineCalc.cgstAmountPaise,
        sgstPaise: lineCalc.sgstAmountPaise,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 50000,
        issuedAt: nowIso,
      },
      items: [
        {
          id: itemId,
          invoiceId: syncedInvoiceId,
          productId: friedChickenProductId,
          variantId: friedChickenMediumVariantId,
          productNameSnapshot: 'Fried Chicken Popcorn',
          variantNameSnapshot: 'Large',
          hsnSacSnapshot: '996331',
          taxCategorySnapshot: 'Restaurant Service 5%',
          quantity: 2,
          unitPricePaise: 25000,
          addonsTotalPaise: 0,
          addonsSnapshotJson: '[]',
          discountPaise: 0,
          taxableValuePaise: lineCalc.taxableValuePaise,
          cgstRateBps: 250,
          cgstAmountPaise: lineCalc.cgstAmountPaise,
          sgstRateBps: 250,
          sgstAmountPaise: lineCalc.sgstAmountPaise,
          igstRateBps: 0,
          igstAmountPaise: 0,
          lineTotalPaise: 50000,
        },
      ],
      payments: [
        {
          id: cashPayId,
          invoiceId: syncedInvoiceId,
          branchId,
          deviceId,
          paymentMethod: PaymentMethod.CASH,
          amountPaise: 20000,
          tenderedPaise: 20000,
          changePaise: 0,
          referenceNote: null,
          manualConfirmationStatus: ManualConfirmationStatus.CONFIRMED,
          confirmedBy: cashierId,
          confirmedAt: nowIso,
          cashierId,
          createdAt: nowIso,
        },
        {
          id: upiPayId,
          invoiceId: syncedInvoiceId,
          branchId,
          deviceId,
          paymentMethod: PaymentMethod.UPI,
          amountPaise: 30000,
          tenderedPaise: 30000,
          changePaise: 0,
          referenceNote: 'Confirmed on shop soundbox',
          manualConfirmationStatus: ManualConfirmationStatus.CONFIRMED,
          confirmedBy: cashierId,
          confirmedAt: nowIso,
          cashierId,
          createdAt: nowIso,
        },
      ],
    };

    const validEventId = newUuid();
    const idempotencyKey = `inv-${syncedInvoiceId}`;

    // Also include a forged/invalid event (unconfirmed UPI marked PAID) to verify isolation
    const forgedPayload = {
      ...invoicePayload,
      order: { ...invoicePayload.order, id: newUuid(), orderNumber: 'ORD-BAD-1' },
      invoice: {
        ...invoicePayload.invoice,
        id: newUuid(),
        invoiceNumber: 'S1/2627/000099',
        grandTotalPaise: 99999, // mismatch with items!
      },
    };
    const badEventId = newUuid();

    const batch = [
      {
        id: validEventId,
        deviceId,
        sequenceNo: 1,
        idempotencyKey,
        aggregateType: 'INVOICE',
        aggregateId: syncedInvoiceId,
        eventType: 'INVOICE_ISSUED',
        payload: invoicePayload,
        payloadSha256: sha256Hex(canonicalJson(invoicePayload)),
        createdAt: nowIso,
      },
      {
        id: badEventId,
        deviceId,
        sequenceNo: 2,
        idempotencyKey: `bad-${badEventId}`,
        aggregateType: 'INVOICE',
        aggregateId: forgedPayload.invoice.id,
        eventType: 'INVOICE_ISSUED',
        payload: forgedPayload,
        payloadSha256: sha256Hex(canonicalJson(forgedPayload)),
        createdAt: nowIso,
      },
    ];

    const push1 = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({ deviceId, events: batch })
      .expect(201);

    expect(push1.body.results[0].ackStatus).toBe(SyncAckStatus.ACCEPTED);
    expect(push1.body.results[1].ackStatus).toBe(SyncAckStatus.REJECTED_PERMANENT);

    // Retry first valid event -> MUST return DUPLICATE_IGNORED and NOT create a second invoice!
    const pushRetry = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({ deviceId, events: [batch[0]] })
      .expect(201);

    expect(pushRetry.body.results[0].ackStatus).toBe(SyncAckStatus.DUPLICATE_IGNORED);
  });

  it('enforces price sync acknowledgement lifecycle and preserves historical invoice snapshots', async () => {
    // Admin updates Fried Chicken Popcorn Medium price from ₹180 to ₹210
    const priceRes = await request(app.getHttpServer())
      .post('/api/v1/pricing/change')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        entityType: 'VARIANT',
        entityId: friedChickenMediumVariantId,
        newPricePaise: 21000,
        reason: 'Raw chicken cost increase',
      })
      .expect(201);

    expect(priceRes.body.menuVersion).toBe(3);

    // Before POS acknowledges, history MUST show PENDING_SHOP_SYNC
    const histBefore = await request(app.getHttpServer())
      .get('/api/v1/pricing/history')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(histBefore.body[0].syncSummary).toBe('PENDING_SHOP_SYNC');

    // POS pulls v3 and acknowledges
    const pullV3 = await request(app.getHttpServer())
      .get('/api/v1/sync/pull?sinceMenuVersion=2')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .expect(200);

    expect(pullV3.body.latestMenuVersion).toBe(3);

    await request(app.getHttpServer())
      .post('/api/v1/sync/ack')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        appliedMenuVersion: 3,
        commandResults: pullV3.body.pendingCommands.map((c: any) => ({
          commandId: c.id,
          status: 'ACKNOWLEDGED',
        })),
        telemetry: {
          appVersion: '1.0.0',
          pendingUploadCount: 0,
          failedUploadCount: 0,
          lastBackupAt: null,
          dbIntegrityOk: true,
        },
      })
      .expect(201);

    // After POS ack, history shows ACKNOWLEDGED_ALL
    const histAfter = await request(app.getHttpServer())
      .get('/api/v1/pricing/history')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(histAfter.body[0].syncSummary).toBe('ACKNOWLEDGED_ALL');

    // Historical invoice snapshot MUST remain unchanged (₹500.00 = 2 x ₹250.00)
    const invDetails = await request(app.getHttpServer())
      .get(`/api/v1/sales/invoices/${syncedInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(Number(invDetails.body.invoice.grandTotalPaise)).toBe(50000);
    expect(Number(invDetails.body.items[0].unitPricePaise)).toBe(25000);
  });

  it('generates dashboard analytics, GST GSTR-1/3B reports, credit notes, exports, and enforces DB immutability triggers', async () => {
    // 1. Dashboard reflects real synced ₹500 invoice
    const dashRes = await request(app.getHttpServer())
      .get('/api/v1/dashboard/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(dashRes.body.kpis.totalInvoices).toBe(1);
    expect(dashRes.body.kpis.cashCollectionsPaise).toBe(20000);
    expect(dashRes.body.kpis.upiCollectionsPaise).toBe(30000);

    // 2. GST summary & non-filing declaration
    const period = new Date().toISOString().slice(0, 7);
    const gstRes = await request(app.getHttpServer())
      .get(`/api/v1/gst/reports/summary?period=${period}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(gstRes.body.gstr1Preparation.autoFilingSupported).toBe(false);
    expect(gstRes.body.summary.netCgstPaise + gstRes.body.summary.netSgstPaise).toBeGreaterThan(0);

    // 3. Export CSV & XLSX & PDF
    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/sales/reports/export?format=csv')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csvRes.text).toContain('S1/2627/000001');

    await request(app.getHttpServer())
      .get('/api/v1/sales/reports/export?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/sales/reports/export?format=pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 4. PostgreSQL immutability trigger rejects silent DELETE on audit_logs & invoice_items
    await expect(pgLite.exec(`DELETE FROM audit_logs`)).rejects.toThrow(/Append-only/i);
    await expect(pgLite.exec(`DELETE FROM invoice_items`)).rejects.toThrow(/Append-only/i);
    await expect(
      pgLite.exec(`UPDATE invoices SET grand_total_paise = 1 WHERE id = '${syncedInvoiceId}'`),
    ).rejects.toThrow(/cannot be mutated/i);
  });

  it('manages inventory ingredients, suppliers, purchase weighted average cost, recipes, and auto stock deduction on POS invoice sync', async () => {
    // 1. Create ingredient: 10 KG Chicken Breast @ ₹220/kg (22000 paise/kg)
    const ingRes = await request(app.getHttpServer())
      .post('/api/v1/inventory/ingredients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Chicken Breast',
        unit: 'KG',
        initialStock: 10,
        reorderLevel: 3,
        avgCostPaisePerUnit: 22000,
      })
      .expect(201);
    const ingredientId = ingRes.body.id;

    // 2. Create supplier
    const supRes = await request(app.getHttpServer())
      .post('/api/v1/inventory/suppliers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Fresh Poultry Farms',
        phone: '9876543210',
        gstin: '33AABCU9603R1ZM',
        address: 'Chennai Market',
      })
      .expect(201);
    const supplierId = supRes.body.id;

    // 3. Record purchase: +10 KG @ ₹260/kg (26000 paise/kg)
    // Weighted avg cost = (10 * 22000 + 10 * 26000) / 20 = 24000 paise/kg
    const todayYmd = new Date().toISOString().slice(0, 10);
    const purchRes = await request(app.getHttpServer())
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        supplierId,
        billNumber: 'SUP-INV-001',
        purchaseDate: todayYmd,
        notes: 'Morning poultry delivery',
        items: [{ ingredientId, quantity: 10, unitCostPaise: 26000 }],
      })
      .expect(201);
    expect(Number(purchRes.body.totalPaise)).toBe(260000);

    const ingAfterPurchase = await request(app.getHttpServer())
      .get('/api/v1/inventory/ingredients')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const chicken = ingAfterPurchase.body.find((i: any) => i.id === ingredientId);
    expect(chicken.currentStockNum).toBe(20);
    expect(Number(chicken.avgCostPaisePerUnit)).toBe(24000);
    expect(chicken.isLowStock).toBe(false);

    // 4. Record wastage (-0.5 KG) -> 19.5 KG remaining
    await request(app.getHttpServer())
      .post('/api/v1/inventory/adjustments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ingredientId,
        quantityDelta: 0.5,
        movementType: 'WASTAGE',
        reason: 'Trimming loss',
      })
      .expect(201);

    // 5. Set recipe for Fried Chicken Strips (Medium): 0.25 KG per sale
    await request(app.getHttpServer())
      .post(`/api/v1/inventory/recipes/${stripsProductId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        variantId: stripsMediumVariantId,
        items: [{ ingredientId, quantityPerSale: 0.25, unit: 'KG' }],
      })
      .expect(201);

    const recipesRes = await request(app.getHttpServer())
      .get('/api/v1/inventory/recipes')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(recipesRes.body.some((r: any) => r.productId === stripsProductId)).toBe(true);

    // 6. POS syncs offline invoice for 4 x Fried Chicken Strips Medium (4 * ₹180 = ₹720 Cash)
    const lineCalc = calculateLineTax({
      unitPricePaise: 18000,
      addonsTotalPaise: 0,
      quantity: 4,
      discountPaise: 0,
      isTaxInclusive: true,
      cgstRateBps: 250,
      sgstRateBps: 250,
      igstRateBps: 500,
      supplyType: SupplyType.INTRA_STATE,
    });
    expect(lineCalc.lineTotalPaise).toBe(72000);

    const order2Id = newUuid();
    secondInvoiceId = newUuid();
    const nowIso = new Date().toISOString();
    const inv2Payload = {
      order: {
        id: order2Id,
        branchId,
        deviceId,
        orderNumber: 'ORD-S1-000002',
        orderType: OrderType.TAKEAWAY,
        status: OrderStatus.COMPLETED,
        notes: null,
        cashierId,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      invoice: {
        id: secondInvoiceId,
        branchId,
        deviceId,
        orderId: order2Id,
        invoiceNumber: 'S1/2627/000002',
        financialYear: '2627',
        shopNameSnapshot: "Bangin' - Main Shop",
        shopAddressSnapshot: 'Main Street',
        shopGstinSnapshot: null,
        shopStateCode: '33',
        supplyType: SupplyType.INTRA_STATE,
        customerId: null,
        cashierId,
        status: InvoiceStatus.PAID,
        subtotalPaise: 72000,
        discountPaise: 0,
        taxablePaise: lineCalc.taxableValuePaise,
        cgstPaise: lineCalc.cgstAmountPaise,
        sgstPaise: lineCalc.sgstAmountPaise,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 72000,
        issuedAt: nowIso,
      },
      items: [
        {
          id: newUuid(),
          invoiceId: secondInvoiceId,
          productId: stripsProductId,
          variantId: stripsMediumVariantId,
          productNameSnapshot: 'Fried Chicken Strips',
          variantNameSnapshot: 'Medium',
          hsnSacSnapshot: '996331',
          taxCategorySnapshot: 'Restaurant Service 5%',
          quantity: 4,
          unitPricePaise: 18000,
          addonsTotalPaise: 0,
          addonsSnapshotJson: '[]',
          discountPaise: 0,
          taxableValuePaise: lineCalc.taxableValuePaise,
          cgstRateBps: 250,
          cgstAmountPaise: lineCalc.cgstAmountPaise,
          sgstRateBps: 250,
          sgstAmountPaise: lineCalc.sgstAmountPaise,
          igstRateBps: 0,
          igstAmountPaise: 0,
          lineTotalPaise: 72000,
        },
      ],
      payments: [
        {
          id: newUuid(),
          invoiceId: secondInvoiceId,
          branchId,
          deviceId,
          paymentMethod: PaymentMethod.CASH,
          amountPaise: 72000,
          tenderedPaise: 100000,
          changePaise: 28000,
          referenceNote: null,
          manualConfirmationStatus: ManualConfirmationStatus.CONFIRMED,
          confirmedBy: cashierId,
          confirmedAt: nowIso,
          cashierId,
          createdAt: nowIso,
        },
      ],
    };

    const pushInv2 = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        events: [
          {
            id: newUuid(),
            deviceId,
            sequenceNo: 3,
            idempotencyKey: `inv-${secondInvoiceId}`,
            aggregateType: 'INVOICE',
            aggregateId: secondInvoiceId,
            eventType: 'INVOICE_ISSUED',
            payload: inv2Payload,
            payloadSha256: sha256Hex(canonicalJson(inv2Payload)),
            createdAt: nowIso,
          },
        ],
      })
      .expect(201);
    expect(pushInv2.body.results[0].ackStatus).toBe(SyncAckStatus.ACCEPTED);

    // 7. Verify recipe auto-deducted 4 * 0.25 = 1.0 KG (19.5 - 1.0 = 18.5 KG)
    const ingAfterSale = await request(app.getHttpServer())
      .get('/api/v1/inventory/ingredients')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const chickenAfter = ingAfterSale.body.find((i: any) => i.id === ingredientId);
    expect(chickenAfter.currentStockNum).toBe(18.5);

    const movementsRes = await request(app.getHttpServer())
      .get('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const saleDeduction = movementsRes.body.find(
      (m: any) => m.movementType === 'SALE_DEDUCTION' && m.referenceId === secondInvoiceId,
    );
    expect(saleDeduction).toBeDefined();
    expect(Number(saleDeduction.quantityDelta)).toBe(-1);
  });

  it('activates scheduled prices via applyDueScheduledPrices() and syncs updated menu version', async () => {
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const schedRes = await request(app.getHttpServer())
      .post('/api/v1/pricing/schedule')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        entityType: 'PRODUCT',
        entityId: mojitoProductId,
        newPricePaise: 9500,
        reason: 'Seasonal mint price revision',
        scheduledFor: futureIso,
      })
      .expect(201);

    expect(schedRes.body.menuVersion).toBeNull();
    expect(schedRes.body.priceHistory.status).toBe('SCHEDULED');
    const scheduledId = schedRes.body.priceHistory.id;

    // Not due yet -> applyDueScheduledPrices() activates 0 items
    const menuService = app.get(MenuService);
    const earlyCount = await menuService.applyDueScheduledPrices();
    expect(earlyCount).toBe(0);

    const productsBefore = await request(app.getHttpServer())
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const mojitoBefore = productsBefore.body.find((p: any) => p.id === mojitoProductId);
    expect(mojitoBefore.basePricePaise).toBe(8000);

    // Move scheduledFor to the past so scheduler activates it
    await dbService.db
      .update(schema.priceHistory)
      .set({ scheduledFor: new Date(Date.now() - 5000) })
      .where(eq(schema.priceHistory.id, scheduledId));

    const activatedCount = await menuService.applyDueScheduledPrices();
    expect(activatedCount).toBe(1);

    // Subsequent call is idempotent
    const secondRunCount = await menuService.applyDueScheduledPrices();
    expect(secondRunCount).toBe(0);

    // Price updated & menuVersion bumped to 4
    const productsAfter = await request(app.getHttpServer())
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const mojitoAfter = productsAfter.body.find((p: any) => p.id === mojitoProductId);
    expect(mojitoAfter.basePricePaise).toBe(9500);

    const pullV4 = await request(app.getHttpServer())
      .get('/api/v1/sync/pull?sinceMenuVersion=3')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .expect(200);
    expect(pullV4.body.latestMenuVersion).toBe(4);
    expect(
      pullV4.body.pendingCommands.some((c: any) => c.commandType === 'PRICE_SYNC'),
    ).toBe(true);

    await request(app.getHttpServer())
      .post('/api/v1/sync/ack')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        appliedMenuVersion: 4,
        commandResults: pullV4.body.pendingCommands.map((c: any) => ({
          commandId: c.id,
          status: 'ACKNOWLEDGED',
        })),
        telemetry: {
          appVersion: '1.0.0',
          pendingUploadCount: 0,
          failedUploadCount: 0,
          lastBackupAt: null,
          dbIntegrityOk: true,
        },
      })
      .expect(201);

    const hist = await request(app.getHttpServer())
      .get('/api/v1/pricing/history')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const appliedEntry = hist.body.find((h: any) => h.id === scheduledId);
    expect(appliedEntry.status).toBe('APPLIED');
    expect(Number(appliedEntry.oldPricePaise)).toBe(8000);
    expect(Number(appliedEntry.newPricePaise)).toBe(9500);
    expect(appliedEntry.syncSummary).toBe('ACKNOWLEDGED_ALL');

    const auditRes = await request(app.getHttpServer())
      .get('/api/v1/audits?action=SCHEDULED_PRICE_APPLIED')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(auditRes.body.length).toBeGreaterThanOrEqual(1);
  });

  it('tracks expenses, refunds/credit notes, and Revenue vs Expense P&L summary (isEstimated: true)', async () => {
    const expCats = await request(app.getHttpServer())
      .get('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const rentCat = expCats.body.find((c: any) => c.name === 'Rent');
    const elecCat = expCats.body.find((c: any) => c.name === 'Electricity');
    expect(rentCat).toBeDefined();
    expect(elecCat).toBeDefined();

    const todayYmd = new Date().toISOString().slice(0, 10);

    await request(app.getHttpServer())
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        categoryId: rentCat.id,
        amountPaise: 15000,
        expenseDate: todayYmd,
        vendorName: 'Shop Landlord',
        paymentMode: 'BANK_TRANSFER',
        notes: 'Daily rent allocation',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        categoryId: elecCat.id,
        amountPaise: 5000,
        expenseDate: todayYmd,
        vendorName: 'TNEB',
        paymentMode: 'CASH',
        notes: 'Shop power bill',
      })
      .expect(201);

    const expList = await request(app.getHttpServer())
      .get(`/api/v1/expenses?from=${todayYmd}&to=${todayYmd}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(expList.body.length).toBe(2);

    // Issue partial refund (₹120 = 12000 paise) on second invoice (₹720) -> generates credit note & negative tax_record
    const refundRes = await request(app.getHttpServer())
      .post(`/api/v1/sales/invoices/${secondInvoiceId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountPaise: 12000,
        refundMethod: 'CASH',
        reason: 'Customer cancelled 1 box',
      })
      .expect(201);
    expect(refundRes.body.creditNoteNumber).toMatch(/^CNS\//);

    // Verify P&L summary:
    // Gross sales = 50000 + 72000 = 122000; Refunds = 12000; Net revenue = 110000
    // Raw material purchases = 260000; Operating expenses = 20000
    const pnlRes = await request(app.getHttpServer())
      .get(`/api/v1/analytics/profit-loss?from=${todayYmd}&to=${todayYmd}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(pnlRes.body.isEstimated).toBe(true);
    expect(pnlRes.body.disclaimer).toContain('Estimated');
    expect(pnlRes.body.grossSalesPaise).toBe(122000);
    expect(pnlRes.body.refundsPaise).toBe(12000);
    expect(pnlRes.body.netRevenuePaise).toBe(110000);
    expect(pnlRes.body.rawMaterialsPurchasesPaise).toBe(260000);
    expect(pnlRes.body.operatingExpensesPaise).toBe(20000);
    expect(pnlRes.body.estimatedGrossProfitPaise).toBe(-150000);
    expect(pnlRes.body.estimatedNetProfitPaise).toBe(-170000);
    expect(pnlRes.body.expenseByCategory).toEqual(
      expect.arrayContaining([
        { category: 'Rent', totalPaise: 15000 },
        { category: 'Electricity', totalPaise: 5000 },
      ]),
    );

    // Dashboard overview also accurately aggregates date-filtered expenses and refunds
    const dashAfter = await request(app.getHttpServer())
      .get('/api/v1/dashboard/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(dashAfter.body.kpis.totalInvoices).toBe(2);
    expect(dashAfter.body.kpis.totalRefundsPaise).toBe(12000);
    expect(dashAfter.body.kpis.totalExpensesPaise).toBe(20000);
    expect(dashAfter.body.kpis.estimatedProfitPaise).toBe(90000);
    expect(dashAfter.body.kpis.isProfitEstimated).toBe(true);
  });

  it('syncs cash session & daily cash closing reconciliation and enforces closing immutability', async () => {
    const sessionId = newUuid();
    const closingId = newUuid();
    const todayYmd = new Date().toISOString().slice(0, 10);
    const openedAt = new Date(Date.now() - 3600 * 1000).toISOString();
    const closedAt = new Date().toISOString();

    const sessionPayload = {
      id: sessionId,
      openedBy: cashierId,
      openedAt,
      openingCashPaise: 100000,
      status: 'OPEN',
    };

    // Opening 100000 + Cash collections (20000 + 72000) - Cash refund (12000) = 180000 expected
    const closingPayload = {
      id: closingId,
      cashSessionId: sessionId,
      businessDate: todayYmd,
      totalInvoices: 2,
      cashCollectionsPaise: 92000,
      upiCollectionsPaise: 30000,
      splitPaymentsCount: 1,
      refundsPaise: 12000,
      discountsPaise: 0,
      cancelledInvoicesCount: 0,
      expectedCashPaise: 180000,
      actualCashPaise: 179500,
      cashDifferencePaise: -500,
      remarks: 'Short by INR 5.00 in change drawer',
      closedBy: cashierId,
      closedAt,
    };

    const syncRes = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        events: [
          {
            id: newUuid(),
            deviceId,
            sequenceNo: 4,
            idempotencyKey: `cash-open-${sessionId}`,
            aggregateType: 'CASH_SESSION',
            aggregateId: sessionId,
            eventType: 'CASH_SESSION_OPENED',
            payload: sessionPayload,
            payloadSha256: sha256Hex(canonicalJson(sessionPayload)),
            createdAt: openedAt,
          },
          {
            id: newUuid(),
            deviceId,
            sequenceNo: 5,
            idempotencyKey: `daily-close-${closingId}`,
            aggregateType: 'DAILY_CLOSING',
            aggregateId: closingId,
            eventType: 'DAILY_CLOSING_SUBMITTED',
            payload: closingPayload,
            payloadSha256: sha256Hex(canonicalJson(closingPayload)),
            createdAt: closedAt,
          },
        ],
      })
      .expect(201);

    expect(syncRes.body.results[0].ackStatus).toBe(SyncAckStatus.ACCEPTED);
    expect(syncRes.body.results[1].ackStatus).toBe(SyncAckStatus.ACCEPTED);

    const closingsRes = await request(app.getHttpServer())
      .get('/api/v1/cash-closings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const syncedSession = closingsRes.body.sessions.find((s: any) => s.id === sessionId);
    expect(syncedSession).toBeDefined();
    expect(syncedSession.status).toBe('CLOSED');
    expect(Number(syncedSession.openingCashPaise)).toBe(100000);
    expect(syncedSession.openedByName).toBe('Ravi Kumar');

    const syncedClosing = closingsRes.body.closings.find((c: any) => c.id === closingId);
    expect(syncedClosing).toBeDefined();
    expect(syncedClosing.businessDate).toBe(todayYmd);
    expect(Number(syncedClosing.expectedCashPaise)).toBe(180000);
    expect(Number(syncedClosing.actualCashPaise)).toBe(179500);
    expect(Number(syncedClosing.cashDifferencePaise)).toBe(-500);
    expect(syncedClosing.closedByName).toBe('Ravi Kumar');

    const dashRes = await request(app.getHttpServer())
      .get('/api/v1/dashboard/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(dashRes.body.dailyClosingStatus?.id).toBe(closingId);

    // Immutability trigger blocks updates/deletes on daily_closings
    await expect(pgLite.exec(`DELETE FROM daily_closings WHERE id = '${closingId}'`)).rejects.toThrow(
      /Append-only/i,
    );
  });

  it('handles unknown pre-enrollment audit userId safely, resolves sync failures, and guards invoice cancellation', async () => {
    const unknownLocalUserId = newUuid();
    const auditEventId = newUuid();
    const auditPayload = {
      id: newUuid(),
      userId: unknownLocalUserId,
      userRole: 'ADMIN',
      action: 'LOGIN_FAILED',
      affectedTable: 'users',
      affectedId: unknownLocalUserId,
      newValue: { attempt: 1 },
      reason: 'Pre-enrollment local password mismatch',
      occurredAt: new Date().toISOString(),
    };

    const pushAudit = await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        events: [
          {
            id: auditEventId,
            deviceId,
            sequenceNo: 50,
            idempotencyKey: `audit-${auditEventId}`,
            aggregateType: 'AUDIT',
            aggregateId: auditPayload.id,
            eventType: 'AUDIT_EVENT',
            payload: auditPayload,
            payloadSha256: sha256Hex(canonicalJson(auditPayload)),
            createdAt: new Date().toISOString(),
          },
        ],
      })
      .expect(201);

    expect(pushAudit.body.results[0].ackStatus).toBe(SyncAckStatus.ACCEPTED);

    const auditList = await request(app.getHttpServer())
      .get('/api/v1/audits?action=LOGIN_FAILED')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const syncedAudit = auditList.body.find((a: any) => a.id === auditPayload.id);
    expect(syncedAudit).toBeDefined();
    expect(syncedAudit.userId).toBeNull();
    expect(syncedAudit.newValueJson.originalUserId).toBe(unknownLocalUserId);

    // Sync overview tracks unresolved failures and resolve endpoint clears them
    const overviewBefore = await request(app.getHttpServer())
      .get('/api/v1/sync/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(overviewBefore.body.unresolvedFailuresCount).toBeGreaterThan(0);

    const firstFailureId = overviewBefore.body.failures.find((f: any) => !f.resolvedAt).id;
    const resolveRes = await request(app.getHttpServer())
      .post(`/api/v1/sync/failures/${firstFailureId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Verified test rejection' })
      .expect(201);
    expect(resolveRes.body.resolvedAt).toBeTruthy();

    const resolveAllRes = await request(app.getHttpServer())
      .post('/api/v1/sync/failures/resolve-all')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Cleared remaining test rejections' })
      .expect(201);
    expect(typeof resolveAllRes.body.resolvedCount).toBe('number');

    const overviewAfter = await request(app.getHttpServer())
      .get('/api/v1/sync/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(overviewAfter.body.unresolvedFailuresCount).toBe(0);

    // Cancelling a PAID invoice directly succeeds (no admin approval restriction)
    const paidCancelRes = await request(app.getHttpServer())
      .post(`/api/v1/sales/invoices/${syncedInvoiceId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Customer cancelled paid order' })
      .expect(201);
    expect(paidCancelRes.body.status).toBe('CANCELLED');

    // Re-cancelling an already-CANCELLED invoice must fail with 400
    await request(app.getHttpServer())
      .post(`/api/v1/sales/invoices/${syncedInvoiceId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate cancel attempt' })
      .expect(400);

    // Create and cancel a WAITING invoice cleanly (no admin approval restriction)
    const pendingOrderId = newUuid();
    const pendingInvoiceId = newUuid();
    const nowIso = new Date().toISOString();
    const lineCalc = calculateLineTax({
      unitPricePaise: 18000,
      addonsTotalPaise: 0,
      quantity: 1,
      discountPaise: 0,
      isTaxInclusive: true,
      cgstRateBps: 250,
      sgstRateBps: 250,
      igstRateBps: 500,
      supplyType: SupplyType.INTRA_STATE,
    });
    const pendingPayload = {
      order: {
        id: pendingOrderId,
        branchId,
        deviceId,
        orderNumber: 'ORD-S1-PEND01',
        orderType: OrderType.TAKEAWAY,
        status: OrderStatus.WAITING,
        notes: null,
        cashierId,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      invoice: {
        id: pendingInvoiceId,
        branchId,
        deviceId,
        orderId: pendingOrderId,
        invoiceNumber: 'S1/2627/000088',
        financialYear: '2627',
        shopNameSnapshot: "Bangin' - Main Shop",
        shopAddressSnapshot: 'Main Street',
        shopGstinSnapshot: null,
        shopStateCode: '33',
        supplyType: SupplyType.INTRA_STATE,
        customerId: null,
        cashierId,
        status: InvoiceStatus.WAITING,
        subtotalPaise: 18000,
        discountPaise: 0,
        taxablePaise: lineCalc.taxableValuePaise,
        cgstPaise: lineCalc.cgstAmountPaise,
        sgstPaise: lineCalc.sgstAmountPaise,
        igstPaise: 0,
        roundOffPaise: 0,
        grandTotalPaise: 18000,
        issuedAt: nowIso,
      },
      items: [
        {
          id: newUuid(),
          invoiceId: pendingInvoiceId,
          productId: friedChickenProductId,
          variantId: friedChickenMediumVariantId,
          productNameSnapshot: 'Fried Chicken Popcorn',
          variantNameSnapshot: 'Medium',
          hsnSacSnapshot: '996331',
          taxCategorySnapshot: 'Restaurant Service 5%',
          quantity: 1,
          unitPricePaise: 18000,
          addonsTotalPaise: 0,
          addonsSnapshotJson: '[]',
          discountPaise: 0,
          taxableValuePaise: lineCalc.taxableValuePaise,
          cgstRateBps: 250,
          cgstAmountPaise: lineCalc.cgstAmountPaise,
          sgstRateBps: 250,
          sgstAmountPaise: lineCalc.sgstAmountPaise,
          igstRateBps: 0,
          igstAmountPaise: 0,
          lineTotalPaise: 18000,
        },
      ],
      payments: [],
    };
    const pendingEvtId = newUuid();
    await request(app.getHttpServer())
      .post('/api/v1/sync/push')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .send({
        deviceId,
        events: [
          {
            id: pendingEvtId,
            deviceId,
            sequenceNo: 51,
            idempotencyKey: `pend-${pendingEvtId}`,
            aggregateType: 'INVOICE',
            aggregateId: pendingInvoiceId,
            eventType: 'INVOICE_ISSUED',
            payload: pendingPayload,
            payloadSha256: sha256Hex(canonicalJson(pendingPayload)),
            createdAt: nowIso,
          },
        ],
      })
      .expect(201);

    const cancelRes = await request(app.getHttpServer())
      .post(`/api/v1/sales/invoices/${pendingInvoiceId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Customer walked out before paying' })
      .expect(201);
    expect(cancelRes.body.status).toBe(InvoiceStatus.CANCELLED);
  });

  it('blocks deactivated employee JWT immediately and revokes POS device sync access', async () => {
    // 1. Cashier's existing JWT currently works on permitted routes
    await request(app.getHttpServer())
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);

    // 2. Admin deactivates Cashier (isActive = false)
    await request(app.getHttpServer())
      .patch(`/api/v1/employees/${cashierId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    // 3. Subsequent API requests with Cashier's existing JWT MUST fail immediately with 401
    await request(app.getHttpServer())
      .get('/api/v1/products')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(401);

    // 4. Refresh and login MUST also fail for deactivated employee
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: cashierRefreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: 'cashier1', password: 'CashierPass@123' })
      .expect(401);

    // 5. POS sync pull reflects deactivated user & DEACTIVATE_USER command
    const pullAfterDeactivate = await request(app.getHttpServer())
      .get('/api/v1/sync/pull?sinceMenuVersion=4')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .expect(200);
    const cashierRecord = pullAfterDeactivate.body.users.find((u: any) => u.id === cashierId);
    expect(cashierRecord.isActive).toBe(false);
    expect(
      pullAfterDeactivate.body.pendingCommands.some(
        (c: any) => c.commandType === 'DEACTIVATE_USER' && c.payload?.userId === cashierId,
      ),
    ).toBe(true);

    // 6. Revoked device immediately loses sync access
    await request(app.getHttpServer())
      .post(`/api/v1/devices/${deviceId}/deactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Terminal replaced' })
      .expect(201);

    await request(app.getHttpServer())
      .get('/api/v1/sync/pull?sinceMenuVersion=4')
      .set('x-device-id', deviceId)
      .set('x-device-token', deviceToken)
      .expect(401);
  });

  it('enforces update URL/SHA-256 validation, 5-attempt login lockout, and Resend Gmail OTP password reset', async () => {
    // 1. Validate /settings/updates rejects insecure HTTP and bad SHA-256
    await request(app.getHttpServer())
      .post('/api/v1/settings/updates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        version: '1.0.1',
        downloadUrl: 'http://evil.example.com/setup.exe',
        sha256: 'a'.repeat(64),
        signature: 'sig',
        releaseNotes: 'Bad URL',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/settings/updates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        version: '1.0.1',
        downloadUrl: 'https://example.com/setup.exe',
        sha256: 'not-a-sha',
        signature: 'sig',
        releaseNotes: 'Bad hash',
      })
      .expect(400);

    // 2. Configure recovery Gmail on admin
    await request(app.getHttpServer())
      .patch(`/api/v1/employees/${adminId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: 'owner@gmail.com' })
      .expect(200);

    // 3. Intercept ResendEmailService so no real email is sent
    const emailSvc = app.get(ResendEmailService);
    const authSvc = app.get(AuthService);
    let capturedOtp = '';
    const otpSpy = vi
      .spyOn(emailSvc, 'sendAdminOtpEmail')
      .mockImplementation(async (params) => {
        capturedOtp = params.otp;
      });
    const noticeSpy = vi
      .spyOn(emailSvc, 'sendPasswordChangedNotice')
      .mockResolvedValue(undefined);

    try {
      // Request OTP (returns generic 201 message even for mismatched emails)
      const mismatchResp = await authSvc.requestAdminPasswordResetOtp({
        username: 'admin',
        email: 'wrong@gmail.com',
        ipAddress: '127.0.0.1',
      });
      expect(mismatchResp.ok).toBe(true);
      expect(otpSpy).not.toHaveBeenCalled();

      const reqResp = await authSvc.requestAdminPasswordResetOtp({
        username: 'admin',
        email: 'owner@gmail.com',
        ipAddress: '127.0.0.1',
      });
      expect(reqResp.ok).toBe(true);
      expect(otpSpy).toHaveBeenCalledTimes(1);
      expect(/^\d{6}$/.test(capturedOtp)).toBe(true);

      // Verify OTP is NOT stored in plaintext in DB
      const otpRows = await dbService.db.select().from(schema.passwordResetOtps);
      expect(otpRows.some((r) => r.otpHash === capturedOtp)).toBe(false);

      // Wrong OTP rejected
      await expect(
        authSvc.confirmAdminPasswordResetOtp({
          username: 'admin',
          email: 'owner@gmail.com',
          otp: capturedOtp === '000000' ? '111111' : '000000',
          newPassword: 'NewStrong@Password9',
        }),
      ).rejects.toThrow();

      // Weak password rejected
      await expect(
        authSvc.confirmAdminPasswordResetOtp({
          username: 'admin',
          email: 'owner@gmail.com',
          otp: capturedOtp,
          newPassword: 'weak',
        }),
      ).rejects.toThrow();

      // Valid OTP succeeds, revokes sessions, logs audit, sends confirmation
      const oldSession = await authSvc.login({ username: 'admin', password: 'ChangeMe@12345' });
      const resetOk = await authSvc.confirmAdminPasswordResetOtp({
        username: 'admin',
        email: 'owner@gmail.com',
        otp: capturedOtp,
        newPassword: 'NewStrong@Password9',
        ipAddress: '127.0.0.1',
      });
      expect(resetOk.ok).toBe(true);
      expect(noticeSpy).toHaveBeenCalledTimes(1);

      // Old refresh token is immediately revoked
      await expect(authSvc.refresh(oldSession.refreshToken)).rejects.toThrow();

      // Replay of same OTP is rejected
      await expect(
        authSvc.confirmAdminPasswordResetOtp({
          username: 'admin',
          email: 'owner@gmail.com',
          otp: capturedOtp,
          newPassword: 'AnotherStrong@Password9',
        }),
      ).rejects.toThrow();

      // Login with new password succeeds
      const newLogin = await authSvc.login({
        username: 'admin',
        password: 'NewStrong@Password9',
      });
      expect(newLogin.user.role).toBe(RoleCode.ADMIN);

      // 4. Verify 5-attempt failed-login lockout blocks even correct password temporarily
      for (let i = 0; i < 5; i++) {
        await expect(
          authSvc.login({ username: 'admin', password: 'WrongPassword!' }),
        ).rejects.toThrow();
      }
      await expect(
        authSvc.login({ username: 'admin', password: 'NewStrong@Password9' }),
      ).rejects.toThrow(/locked/i);

      // Audit trail recorded ADMIN_PASSWORD_RESET_OTP & ACCOUNT_LOCKED
      const auditActions = (await dbService.db.select().from(schema.auditLogs)).map((a) => a.action);
      expect(auditActions).toContain('ADMIN_PASSWORD_RESET_OTP');
      expect(auditActions).toContain('ACCOUNT_LOCKED');

      // Clear lockout and verify Neon Free DB storage summary endpoint
      await dbService.db
        .update(schema.users)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(schema.users.id, adminId));
      const cleanLogin = await authSvc.login({
        username: 'admin',
        password: 'NewStrong@Password9',
      });
      const storageRes = await request(app.getHttpServer())
        .get('/api/v1/audits/db-storage')
        .set('Authorization', `Bearer ${cleanLogin.accessToken}`)
        .expect(200);
      expect(storageRes.body.planLabel).toContain('512 MB');
      expect(storageRes.body.quotaBytes).toBe(512 * 1024 * 1024);
      expect(storageRes.body.usedBytes).toBeGreaterThan(0);
      expect(storageRes.body.freeBytes).toBeGreaterThan(0);
      expect(storageRes.body.usedBytes + storageRes.body.freeBytes).toBe(storageRes.body.quotaBytes);
      expect(Array.isArray(storageRes.body.topTables)).toBe(true);
    } finally {
      otpSpy.mockRestore();
      noticeSpy.mockRestore();
    }
  });
});
