import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  RemoteCommandStatus,
  RemoteCommandType,
  type SyncMenuPayload,
} from '@bangin/shared-contracts';
import { and, asc, desc, eq, lte, max } from 'drizzle-orm';
import { canonicalJson, newUuid, sha256Hex } from '../../common/utils/crypto.js';
import { DatabaseService, type AppDb } from '../../db/database.service.js';
import {
  addons,
  branches,
  categories,
  comboItems,
  combos,
  devices,
  menuVersions,
  priceHistory,
  productAddons,
  productVariants,
  products,
  remoteCommands,
  taxCategories,
  taxRates,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class MenuService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async getLatestMenuVersion(branchId: string): Promise<number> {
    const [row] = await this.dbService.db
      .select({ v: max(menuVersions.version) })
      .from(menuVersions)
      .where(eq(menuVersions.branchId, branchId));
    return Number(row?.v ?? 1);
  }

  async publishNewMenuVersion(
    branchId: string,
    publishedBy: string | null,
    notes: string,
    commandType: RemoteCommandType = RemoteCommandType.MENU_SYNC,
    tx?: AppDb,
  ): Promise<number> {
    const db = tx ?? this.dbService.db;
    const [row] = await db.select({ v: max(menuVersions.version) }).from(menuVersions);
    const nextVersion = Number(row?.v ?? 0) + 1;

    const snapshot = await this.buildSyncMenuPayload(branchId, nextVersion, db);
    await db.insert(menuVersions).values({
      version: nextVersion,
      branchId,
      checksumSha256: snapshot.checksumSha256,
      publishedBy,
      notes,
    });

    const activeDevices = await db
      .select()
      .from(devices)
      .where(and(eq(devices.branchId, branchId), eq(devices.status, 'ACTIVE')));

    for (const dev of activeDevices) {
      if (publishedBy) {
        await db.insert(remoteCommands).values({
          id: newUuid(),
          branchId,
          targetDeviceId: dev.id,
          commandType,
          payloadJson: { menuVersion: nextVersion, notes },
          issuedBy: publishedBy,
          status: RemoteCommandStatus.PENDING,
        });
      }
    }

    return nextVersion;
  }

  async buildSyncMenuPayload(
    branchId: string,
    versionOverride?: number,
    tx?: AppDb,
  ): Promise<SyncMenuPayload> {
    const db = tx ?? this.dbService.db;
    const [branch] = await db.select().from(branches).where(eq(branches.id, branchId)).limit(1);
    if (!branch) throw new NotFoundException('Branch not found');

    const latestVersion = versionOverride ?? (await this.getLatestMenuVersion(branchId));

    const taxCatRows = await db
      .select()
      .from(taxCategories)
      .where(eq(taxCategories.branchId, branchId));
    const allRates = await db.select().from(taxRates).orderBy(desc(taxRates.effectiveFrom));

    const catRows = await db
      .select()
      .from(categories)
      .where(eq(categories.branchId, branchId))
      .orderBy(asc(categories.displayOrder), asc(categories.name));

    const prodRows = await db
      .select()
      .from(products)
      .where(eq(products.branchId, branchId))
      .orderBy(asc(products.name));

    const variantRows = await db.select().from(productVariants);
    const prodAddonRows = await db.select().from(productAddons);
    const addonRows = await db.select().from(addons).where(eq(addons.branchId, branchId));
    const comboRows = await db.select().from(combos);
    const comboItemRows = await db.select().from(comboItems);

    const now = new Date();
    const mappedTaxCategories = taxCatRows.map((tc) => {
      const currentRate =
        allRates.find(
          (r) =>
            r.taxCategoryId === tc.id &&
            r.effectiveFrom <= now &&
            (!r.effectiveTo || r.effectiveTo > now),
        ) ?? allRates.find((r) => r.taxCategoryId === tc.id);

      return {
        id: tc.id,
        name: tc.name,
        hsnSacCode: tc.hsnSacCode,
        isTaxInclusive: tc.isTaxInclusive,
        isActive: tc.isActive,
        cgstBps: currentRate?.cgstBps ?? 0,
        sgstBps: currentRate?.sgstBps ?? 0,
        igstBps: currentRate?.igstBps ?? 0,
        effectiveFrom: (currentRate?.effectiveFrom ?? tc.createdAt).toISOString(),
      };
    });

    const payloadBody = {
      menuVersion: latestVersion,
      branch: {
        id: branch.id,
        brandName: branch.brandName,
        branchCode: branch.branchCode,
        name: branch.name,
        address: branch.address,
        phone: branch.phone,
        stateCode: branch.stateCode,
        gstin: branch.gstin,
        receiptHeader: branch.receiptHeader,
        receiptFooter: branch.receiptFooter,
      },
      taxCategories: mappedTaxCategories,
      categories: catRows.map((c) => ({
        id: c.id,
        parentId: c.parentId,
        name: c.name,
        displayOrder: c.displayOrder,
        isActive: c.isActive,
      })),
      products: prodRows.map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        sku: p.sku,
        name: p.name,
        description: p.description,
        imageUrl: p.imageUrl,
        basePricePaise: Number(p.basePricePaise),
        taxCategoryId: p.taxCategoryId,
        hsnSacCode: p.hsnSacCode,
        foodType: p.foodType as 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE',
        isAvailable: p.isAvailable,
        isActive: p.isActive,
        isCombo: p.isCombo,
        variants: variantRows
          .filter((v) => v.productId === p.id)
          .map((v) => ({
            id: v.id,
            name: v.name,
            pricePaise: Number(v.pricePaise),
            skuSuffix: v.skuSuffix,
            isDefault: v.isDefault,
            isActive: v.isActive,
          })),
        addonIds: prodAddonRows.filter((pa) => pa.productId === p.id).map((pa) => pa.addonId),
      })),
      addons: addonRows.map((a) => ({
        id: a.id,
        name: a.name,
        addonType: a.addonType,
        pricePaise: Number(a.pricePaise),
        taxCategoryId: a.taxCategoryId,
        isAvailable: a.isAvailable,
        isActive: a.isActive,
      })),
      combos: comboRows
        .filter((c) => prodRows.some((p) => p.id === c.productId))
        .map((c) => ({
          id: c.id,
          productId: c.productId,
          bundlePricePaise: Number(c.bundlePricePaise),
          isActive: c.isActive,
          items: comboItemRows
            .filter((ci) => ci.comboId === c.id)
            .map((ci) => ({
              componentProductId: ci.componentProductId,
              componentVariantId: ci.componentVariantId,
              quantity: ci.quantity,
            })),
        })),
    };

    const checksumSha256 = sha256Hex(canonicalJson(payloadBody));
    return {
      ...payloadBody,
      checksumSha256,
    };
  }

  async listCategories(branchId: string) {
    return this.dbService.db
      .select()
      .from(categories)
      .where(eq(categories.branchId, branchId))
      .orderBy(asc(categories.displayOrder), asc(categories.name));
  }

  async createCategory(params: {
    branchId: string;
    name: string;
    parentId?: string;
    displayOrder?: number;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const id = newUuid();
      const [created] = await tx
        .insert(categories)
        .values({
          id,
          branchId: params.branchId,
          parentId: params.parentId ?? null,
          name: params.name.trim(),
          displayOrder: params.displayOrder ?? 0,
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'CATEGORY_CREATED',
          affectedTable: 'categories',
          affectedId: id,
          newValue: created,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Category created: ${created.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );

      return { category: created, menuVersion };
    });
  }

  async updateCategory(params: {
    branchId: string;
    id: string;
    name?: string;
    displayOrder?: number;
    isActive?: boolean;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.id, params.id), eq(categories.branchId, params.branchId)))
        .limit(1);
      if (!existing) throw new NotFoundException('Category not found');

      const [updated] = await tx
        .update(categories)
        .set({
          name: params.name?.trim() ?? existing.name,
          displayOrder: params.displayOrder ?? existing.displayOrder,
          isActive: params.isActive ?? existing.isActive,
          updatedAt: new Date(),
        })
        .where(eq(categories.id, params.id))
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'CATEGORY_UPDATED',
          affectedTable: 'categories',
          affectedId: params.id,
          previousValue: existing,
          newValue: updated,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Category updated: ${updated.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );
      return { category: updated, menuVersion };
    });
  }

  async listProducts(branchId: string) {
    const payload = await this.buildSyncMenuPayload(branchId);
    return payload.products;
  }

  async createProduct(params: {
    branchId: string;
    categoryId: string;
    sku?: string;
    name: string;
    description?: string;
    imageUrl?: string;
    basePricePaise: number;
    taxCategoryId: string;
    hsnSacCode?: string;
    foodType?: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';
    isAvailable?: boolean;
    isCombo?: boolean;
    variants?: Array<{ name: string; pricePaise: number; skuSuffix?: string; isDefault?: boolean }>;
    addonIds?: string[];
    comboItems?: Array<{
      componentProductId: string;
      componentVariantId?: string;
      quantity: number;
    }>;
    userId: string;
    userRole: string;
  }) {
    if (params.basePricePaise < 0) {
      throw new BadRequestException('Price cannot be negative');
    }

    return this.dbService.db.transaction(async (tx) => {
      const [taxCat] = await tx
        .select()
        .from(taxCategories)
        .where(eq(taxCategories.id, params.taxCategoryId))
        .limit(1);
      if (!taxCat) throw new BadRequestException('Invalid taxCategoryId');

      const productId = newUuid();
      const [created] = await tx
        .insert(products)
        .values({
          id: productId,
          branchId: params.branchId,
          categoryId: params.categoryId,
          sku: params.sku ?? null,
          name: params.name.trim(),
          description: params.description ?? null,
          imageUrl: params.imageUrl ?? null,
          basePricePaise: params.basePricePaise,
          taxCategoryId: params.taxCategoryId,
          hsnSacCode: params.hsnSacCode ?? taxCat.hsnSacCode,
          foodType: params.foodType ?? 'NON_VEG',
          isAvailable: params.isAvailable ?? true,
          isCombo: params.isCombo ?? false,
        })
        .returning();

      for (const v of params.variants ?? []) {
        await tx.insert(productVariants).values({
          id: newUuid(),
          productId,
          name: v.name.trim(),
          pricePaise: v.pricePaise,
          skuSuffix: v.skuSuffix ?? null,
          isDefault: v.isDefault ?? false,
        });
      }

      for (const addonId of params.addonIds ?? []) {
        await tx.insert(productAddons).values({ productId, addonId, maxQty: 5 });
      }

      if (params.isCombo) {
        const comboId = newUuid();
        await tx.insert(combos).values({
          id: comboId,
          productId,
          bundlePricePaise: params.basePricePaise,
        });
        for (const ci of params.comboItems ?? []) {
          await tx.insert(comboItems).values({
            id: newUuid(),
            comboId,
            componentProductId: ci.componentProductId,
            componentVariantId: ci.componentVariantId ?? null,
            quantity: ci.quantity,
          });
        }
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'PRODUCT_CREATED',
          affectedTable: 'products',
          affectedId: productId,
          newValue: created,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Product created: ${created.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );

      return { product: created, menuVersion };
    });
  }

  async updateProduct(params: {
    branchId: string;
    id: string;
    categoryId?: string;
    sku?: string | null;
    name?: string;
    description?: string | null;
    imageUrl?: string | null;
    taxCategoryId?: string;
    hsnSacCode?: string;
    foodType?: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';
    isAvailable?: boolean;
    isActive?: boolean;
    addonIds?: string[];
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, params.id), eq(products.branchId, params.branchId)))
        .limit(1);
      if (!existing) throw new NotFoundException('Product not found');

      const [updated] = await tx
        .update(products)
        .set({
          categoryId: params.categoryId ?? existing.categoryId,
          sku: params.sku !== undefined ? params.sku : existing.sku,
          name: params.name?.trim() ?? existing.name,
          description: params.description !== undefined ? params.description : existing.description,
          imageUrl: params.imageUrl !== undefined ? params.imageUrl : existing.imageUrl,
          taxCategoryId: params.taxCategoryId ?? existing.taxCategoryId,
          hsnSacCode: params.hsnSacCode ?? existing.hsnSacCode,
          foodType: params.foodType ?? existing.foodType,
          isAvailable: params.isAvailable ?? existing.isAvailable,
          isActive: params.isActive ?? existing.isActive,
          updatedAt: new Date(),
        })
        .where(eq(products.id, params.id))
        .returning();

      if (params.addonIds !== undefined) {
        await tx.delete(productAddons).where(eq(productAddons.productId, params.id));
        for (const addonId of params.addonIds) {
          await tx.insert(productAddons).values({ productId: params.id, addonId, maxQty: 5 });
        }
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'PRODUCT_UPDATED',
          affectedTable: 'products',
          affectedId: params.id,
          previousValue: existing,
          newValue: updated,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Product updated: ${updated.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );
      return { product: updated, menuVersion };
    });
  }

  async addProductVariant(params: {
    branchId: string;
    productId: string;
    name: string;
    pricePaise: number;
    skuSuffix?: string;
    isDefault?: boolean;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, params.productId), eq(products.branchId, params.branchId)))
        .limit(1);
      if (!prod) throw new NotFoundException('Product not found');

      const variantId = newUuid();
      const [created] = await tx
        .insert(productVariants)
        .values({
          id: variantId,
          productId: params.productId,
          name: params.name.trim(),
          pricePaise: params.pricePaise,
          skuSuffix: params.skuSuffix ?? null,
          isDefault: params.isDefault ?? false,
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'VARIANT_CREATED',
          affectedTable: 'product_variants',
          affectedId: variantId,
          newValue: created,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Variant added: ${prod.name} - ${created.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );
      return { variant: created, menuVersion };
    });
  }

  async listAddons(branchId: string) {
    return this.dbService.db.select().from(addons).where(eq(addons.branchId, branchId));
  }

  async createAddon(params: {
    branchId: string;
    name: string;
    addonType: 'DIP' | 'TOPPING' | 'MODIFIER';
    pricePaise: number;
    taxCategoryId: string;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const id = newUuid();
      const [created] = await tx
        .insert(addons)
        .values({
          id,
          branchId: params.branchId,
          name: params.name.trim(),
          addonType: params.addonType,
          pricePaise: params.pricePaise,
          taxCategoryId: params.taxCategoryId,
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'ADDON_CREATED',
          affectedTable: 'addons',
          affectedId: id,
          newValue: created,
        },
        tx,
      );

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Addon created: ${created.name}`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );
      return { addon: created, menuVersion };
    });
  }

  /**
   * Admin-only price change: saves price_history, audit_logs, increments menu_versions,
   * and queues PRICE_SYNC remote command for active devices.
   */
  async changePrice(params: {
    branchId: string;
    entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO';
    entityId: string;
    newPricePaise: number;
    reason: string;
    scheduledFor?: Date;
    userId: string;
    userRole: string;
  }) {
    if (params.newPricePaise < 0 || !Number.isInteger(params.newPricePaise)) {
      throw new BadRequestException('newPricePaise must be a non-negative integer');
    }

    return this.dbService.db.transaction(async (tx) => {
      const { oldPricePaise, entityName } = await this.resolvePriceTarget(
        params.branchId,
        params.entityType,
        params.entityId,
        tx,
      );

      const isScheduled =
        params.scheduledFor && params.scheduledFor.getTime() > Date.now() + 5000;

      if (isScheduled) {
        const histId = newUuid();
        const [hist] = await tx
          .insert(priceHistory)
          .values({
            id: histId,
            branchId: params.branchId,
            entityType: params.entityType,
            entityId: params.entityId,
            entityNameSnapshot: entityName,
            oldPricePaise,
            newPricePaise: params.newPricePaise,
            changedBy: params.userId,
            reason: params.reason,
            scheduledFor: params.scheduledFor!,
            status: 'SCHEDULED',
          })
          .returning();

        await this.auditService.record(
          {
            branchId: params.branchId,
            userId: params.userId,
            userRole: params.userRole,
            action: 'PRICE_CHANGE_SCHEDULED',
            affectedTable: 'price_history',
            affectedId: histId,
            previousValue: { pricePaise: oldPricePaise },
            newValue: { pricePaise: params.newPricePaise, scheduledFor: params.scheduledFor },
            reason: params.reason,
          },
          tx,
        );

        return { priceHistory: hist, menuVersion: null };
      }

      await this.applyEntityPrice(params.entityType, params.entityId, params.newPricePaise, tx);

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Price change: ${entityName} ${oldPricePaise} -> ${params.newPricePaise}`,
        RemoteCommandType.PRICE_SYNC,
        tx,
      );

      const histId = newUuid();
      const [hist] = await tx
        .insert(priceHistory)
        .values({
          id: histId,
          branchId: params.branchId,
          entityType: params.entityType,
          entityId: params.entityId,
          entityNameSnapshot: entityName,
          oldPricePaise,
          newPricePaise: params.newPricePaise,
          changedBy: params.userId,
          reason: params.reason,
          appliedAt: new Date(),
          status: 'APPLIED',
          menuVersion,
        })
        .returning();

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'PRICE_CHANGED',
          affectedTable: params.entityType.toLowerCase(),
          affectedId: params.entityId,
          previousValue: { pricePaise: oldPricePaise },
          newValue: { pricePaise: params.newPricePaise, menuVersion },
          reason: params.reason,
        },
        tx,
      );

      return { priceHistory: hist, menuVersion };
    });
  }

  async applyDueScheduledPrices(): Promise<number> {
    const now = new Date();
    const dueRows = await this.dbService.db
      .select()
      .from(priceHistory)
      .where(and(eq(priceHistory.status, 'SCHEDULED'), lte(priceHistory.scheduledFor, now)));

    let appliedCount = 0;
    for (const row of dueRows) {
      const applied = await this.dbService.db.transaction(async (tx) => {
        const [fresh] = await tx
          .select()
          .from(priceHistory)
          .where(and(eq(priceHistory.id, row.id), eq(priceHistory.status, 'SCHEDULED')))
          .limit(1);
        if (!fresh) return false;

        const current = await this.resolvePriceTarget(
          row.branchId,
          row.entityType as 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO',
          row.entityId,
          tx,
        );

        await this.applyEntityPrice(
          row.entityType as 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO',
          row.entityId,
          Number(row.newPricePaise),
          tx,
        );

        const menuVersion = await this.publishNewMenuVersion(
          row.branchId,
          row.changedBy,
          `Scheduled price activated: ${row.entityNameSnapshot}`,
          RemoteCommandType.PRICE_SYNC,
          tx,
        );

        await tx
          .update(priceHistory)
          .set({
            oldPricePaise: current.oldPricePaise,
            status: 'APPLIED',
            appliedAt: new Date(),
            menuVersion,
          })
          .where(eq(priceHistory.id, row.id));

        await this.auditService.record(
          {
            branchId: row.branchId,
            userId: row.changedBy,
            userRole: 'SYSTEM_SCHEDULER',
            action: 'SCHEDULED_PRICE_APPLIED',
            affectedTable: 'price_history',
            affectedId: row.id,
            previousValue: { pricePaise: current.oldPricePaise },
            newValue: { pricePaise: Number(row.newPricePaise), menuVersion },
            reason: row.reason,
          },
          tx,
        );
        return true;
      });
      if (applied) appliedCount++;
    }
    return appliedCount;
  }

  async getPriceHistoryWithSyncStatus(branchId: string) {
    const history = await this.dbService.db
      .select()
      .from(priceHistory)
      .where(eq(priceHistory.branchId, branchId))
      .orderBy(desc(priceHistory.createdAt))
      .limit(200);

    const branchDevices = await this.dbService.db
      .select()
      .from(devices)
      .where(and(eq(devices.branchId, branchId), eq(devices.status, 'ACTIVE')));

    return history.map((h) => {
      const deviceStatuses = branchDevices.map((d) => ({
        deviceId: d.id,
        deviceName: d.deviceName,
        deviceCode: d.deviceCode,
        acknowledged:
          h.status === 'APPLIED' &&
          h.menuVersion !== null &&
          d.lastMenuVersion >= h.menuVersion,
        deviceMenuVersion: d.lastMenuVersion,
        lastSyncAt: d.lastSyncAt,
      }));
      return {
        ...h,
        syncSummary:
          h.status !== 'APPLIED'
            ? 'SCHEDULED'
            : deviceStatuses.length === 0
              ? 'NO_ACTIVE_DEVICE'
              : deviceStatuses.every((ds) => ds.acknowledged)
                ? 'ACKNOWLEDGED_ALL'
                : 'PENDING_SHOP_SYNC',
        deviceStatuses,
      };
    });
  }

  async importCatalogJson(params: {
    branchId: string;
    userId: string;
    userRole: string;
    payload: {
      categories: Array<{ name: string; displayOrder?: number }>;
      products: Array<{
        categoryName: string;
        sku?: string;
        name: string;
        description?: string;
        foodType?: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';
        basePricePaise: number;
        hsnSacCode?: string;
        isCombo?: boolean;
        variants?: Array<{
          name: string;
          pricePaise: number;
          skuSuffix?: string;
          isDefault?: boolean;
        }>;
      }>;
    };
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [defaultTax] = await tx
        .select()
        .from(taxCategories)
        .where(eq(taxCategories.branchId, params.branchId))
        .limit(1);
      if (!defaultTax) {
        throw new BadRequestException('Configure at least one tax category before importing');
      }

      const existingCats = await tx
        .select()
        .from(categories)
        .where(eq(categories.branchId, params.branchId));
      const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

      let createdCategories = 0;
      for (const cat of params.payload.categories) {
        if (!catByName.has(cat.name.trim().toLowerCase())) {
          const id = newUuid();
          await tx.insert(categories).values({
            id,
            branchId: params.branchId,
            name: cat.name.trim(),
            displayOrder: cat.displayOrder ?? 0,
          });
          catByName.set(cat.name.trim().toLowerCase(), id);
          createdCategories++;
        }
      }

      const existingProds = await tx
        .select()
        .from(products)
        .where(eq(products.branchId, params.branchId));
      const prodByName = new Map(existingProds.map((p) => [p.name.toLowerCase(), p.id]));

      let createdProducts = 0;
      for (const p of params.payload.products) {
        let catId = catByName.get(p.categoryName.trim().toLowerCase());
        if (!catId) {
          catId = newUuid();
          await tx.insert(categories).values({
            id: catId,
            branchId: params.branchId,
            name: p.categoryName.trim(),
            displayOrder: catByName.size + 1,
          });
          catByName.set(p.categoryName.trim().toLowerCase(), catId);
          createdCategories++;
        }

        if (prodByName.has(p.name.trim().toLowerCase())) continue;

        const productId = newUuid();
        await tx.insert(products).values({
          id: productId,
          branchId: params.branchId,
          categoryId: catId,
          sku: p.sku ?? null,
          name: p.name.trim(),
          description: p.description ?? null,
          basePricePaise: p.basePricePaise,
          taxCategoryId: defaultTax.id,
          hsnSacCode: p.hsnSacCode ?? defaultTax.hsnSacCode,
          foodType: p.foodType ?? 'NON_VEG',
          isAvailable: true,
          isActive: true,
          isCombo: p.isCombo ?? false,
        });

        for (const v of p.variants ?? []) {
          await tx.insert(productVariants).values({
            id: newUuid(),
            productId,
            name: v.name.trim(),
            pricePaise: v.pricePaise,
            skuSuffix: v.skuSuffix ?? null,
            isDefault: v.isDefault ?? false,
          });
        }
        prodByName.set(p.name.trim().toLowerCase(), productId);
        createdProducts++;
      }

      const menuVersion = await this.publishNewMenuVersion(
        params.branchId,
        params.userId,
        `Catalog import: +${createdCategories} categories, +${createdProducts} products`,
        RemoteCommandType.MENU_SYNC,
        tx,
      );

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'CATALOG_IMPORTED',
          affectedTable: 'products',
          affectedId: `v${menuVersion}`,
          newValue: { createdCategories, createdProducts, menuVersion },
        },
        tx,
      );

      return { createdCategories, createdProducts, menuVersion };
    });
  }

  private async resolvePriceTarget(
    branchId: string,
    entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO',
    entityId: string,
    tx: AppDb,
  ): Promise<{ oldPricePaise: number; entityName: string }> {
    if (entityType === 'PRODUCT') {
      const [row] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, entityId), eq(products.branchId, branchId)))
        .limit(1);
      if (!row) throw new NotFoundException('Product not found');
      return { oldPricePaise: Number(row.basePricePaise), entityName: row.name };
    }
    if (entityType === 'VARIANT') {
      const [row] = await tx
        .select({
          id: productVariants.id,
          name: productVariants.name,
          pricePaise: productVariants.pricePaise,
          productName: products.name,
          branchId: products.branchId,
        })
        .from(productVariants)
        .innerJoin(products, eq(productVariants.productId, products.id))
        .where(eq(productVariants.id, entityId))
        .limit(1);
      if (!row || row.branchId !== branchId) throw new NotFoundException('Variant not found');
      return {
        oldPricePaise: Number(row.pricePaise),
        entityName: `${row.productName} (${row.name})`,
      };
    }
    if (entityType === 'ADDON') {
      const [row] = await tx
        .select()
        .from(addons)
        .where(and(eq(addons.id, entityId), eq(addons.branchId, branchId)))
        .limit(1);
      if (!row) throw new NotFoundException('Addon not found');
      return { oldPricePaise: Number(row.pricePaise), entityName: row.name };
    }
    const [row] = await tx
      .select({
        id: combos.id,
        bundlePricePaise: combos.bundlePricePaise,
        productName: products.name,
        branchId: products.branchId,
      })
      .from(combos)
      .innerJoin(products, eq(combos.productId, products.id))
      .where(eq(combos.id, entityId))
      .limit(1);
    if (!row || row.branchId !== branchId) throw new NotFoundException('Combo not found');
    return { oldPricePaise: Number(row.bundlePricePaise), entityName: row.productName };
  }

  private async applyEntityPrice(
    entityType: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO',
    entityId: string,
    newPricePaise: number,
    tx: AppDb,
  ): Promise<void> {
    if (entityType === 'PRODUCT') {
      await tx
        .update(products)
        .set({ basePricePaise: newPricePaise, updatedAt: new Date() })
        .where(eq(products.id, entityId));
    } else if (entityType === 'VARIANT') {
      await tx
        .update(productVariants)
        .set({ pricePaise: newPricePaise, updatedAt: new Date() })
        .where(eq(productVariants.id, entityId));
    } else if (entityType === 'ADDON') {
      await tx
        .update(addons)
        .set({ pricePaise: newPricePaise, updatedAt: new Date() })
        .where(eq(addons.id, entityId));
    } else {
      await tx
        .update(combos)
        .set({ bundlePricePaise: newPricePaise, updatedAt: new Date() })
        .where(eq(combos.id, entityId));
    }
  }
}
