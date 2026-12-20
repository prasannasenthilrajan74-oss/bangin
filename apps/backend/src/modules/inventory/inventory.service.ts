import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { StockMovementType } from '@bangin/shared-contracts';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { newUuid } from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import {
  ingredients,
  purchaseItems,
  purchases,
  recipes,
  stockMovements,
  suppliers,
  wastageRecords,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class InventoryService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listIngredients(branchId: string) {
    const rows = await this.dbService.db
      .select()
      .from(ingredients)
      .where(eq(ingredients.branchId, branchId));

    return rows.map((r) => ({
      ...r,
      currentStockNum: Number(r.currentStock),
      reorderLevelNum: Number(r.reorderLevel),
      isLowStock: Number(r.currentStock) <= Number(r.reorderLevel),
    }));
  }

  async createIngredient(params: {
    branchId: string;
    name: string;
    unit: 'KG' | 'G' | 'L' | 'ML' | 'PCS';
    initialStock: number;
    reorderLevel: number;
    avgCostPaisePerUnit: number;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const id = newUuid();
      const [created] = await tx
        .insert(ingredients)
        .values({
          id,
          branchId: params.branchId,
          name: params.name.trim(),
          unit: params.unit,
          currentStock: params.initialStock.toFixed(4),
          reorderLevel: params.reorderLevel.toFixed(4),
          avgCostPaisePerUnit: params.avgCostPaisePerUnit,
        })
        .returning();

      if (params.initialStock !== 0) {
        await tx.insert(stockMovements).values({
          id: newUuid(),
          branchId: params.branchId,
          ingredientId: id,
          movementType: StockMovementType.OPENING,
          quantityDelta: params.initialStock.toFixed(4),
          notes: 'Initial opening stock',
          createdBy: params.userId,
        });
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'INGREDIENT_CREATED',
          affectedTable: 'ingredients',
          affectedId: id,
          newValue: created,
        },
        tx,
      );

      return created;
    });
  }

  async listSuppliers(branchId: string) {
    return this.dbService.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.branchId, branchId));
  }

  async createSupplier(params: {
    branchId: string;
    name: string;
    phone?: string;
    gstin?: string;
    address?: string;
  }) {
    const [created] = await this.dbService.db
      .insert(suppliers)
      .values({
        id: newUuid(),
        branchId: params.branchId,
        name: params.name.trim(),
        phone: params.phone ?? null,
        gstin: params.gstin ?? null,
        address: params.address ?? null,
      })
      .returning();
    return created;
  }

  async recordPurchase(params: {
    branchId: string;
    supplierId: string;
    billNumber: string;
    purchaseDate: string;
    notes?: string;
    items: Array<{ ingredientId: string; quantity: number; unitCostPaise: number }>;
    userId: string;
    userRole: string;
  }) {
    if (params.items.length === 0) throw new BadRequestException('Purchase items required');

    return this.dbService.db.transaction(async (tx) => {
      const purchaseId = newUuid();
      let totalPaise = 0;
      for (const item of params.items) {
        totalPaise += Math.round(item.quantity * item.unitCostPaise);
      }

      const [purchase] = await tx
        .insert(purchases)
        .values({
          id: purchaseId,
          branchId: params.branchId,
          supplierId: params.supplierId,
          billNumber: params.billNumber.trim(),
          purchaseDate: params.purchaseDate,
          totalPaise,
          notes: params.notes ?? null,
          createdBy: params.userId,
        })
        .returning();

      for (const item of params.items) {
        const lineTotal = Math.round(item.quantity * item.unitCostPaise);
        await tx.insert(purchaseItems).values({
          id: newUuid(),
          purchaseId,
          ingredientId: item.ingredientId,
          quantity: item.quantity.toFixed(4),
          unitCostPaise: item.unitCostPaise,
          lineTotalPaise: lineTotal,
        });

        const [ing] = await tx
          .select()
          .from(ingredients)
          .where(eq(ingredients.id, item.ingredientId))
          .limit(1);
        if (!ing) throw new NotFoundException(`Ingredient ${item.ingredientId} not found`);

        const prevQty = Math.max(Number(ing.currentStock), 0);
        const newQty = prevQty + item.quantity;
        const newAvgCost =
          newQty > 0
            ? Math.round(
                (prevQty * Number(ing.avgCostPaisePerUnit) + item.quantity * item.unitCostPaise) /
                  newQty,
              )
            : item.unitCostPaise;

        await tx
          .update(ingredients)
          .set({
            currentStock: sql`${ingredients.currentStock} + ${item.quantity.toFixed(4)}::numeric`,
            avgCostPaisePerUnit: newAvgCost,
            updatedAt: new Date(),
          })
          .where(eq(ingredients.id, item.ingredientId));

        await tx.insert(stockMovements).values({
          id: newUuid(),
          branchId: params.branchId,
          ingredientId: item.ingredientId,
          movementType: StockMovementType.PURCHASE,
          quantityDelta: item.quantity.toFixed(4),
          referenceType: 'PURCHASE',
          referenceId: purchaseId,
          notes: `Bill #${params.billNumber}`,
          createdBy: params.userId,
        });
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'PURCHASE_RECORDED',
          affectedTable: 'purchases',
          affectedId: purchaseId,
          newValue: { billNumber: params.billNumber, totalPaise },
        },
        tx,
      );

      return purchase;
    });
  }

  async adjustStock(params: {
    branchId: string;
    ingredientId: string;
    quantityDelta: number;
    movementType: 'ADJUSTMENT' | 'WASTAGE';
    reason: string;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      const [ing] = await tx
        .select()
        .from(ingredients)
        .where(
          and(eq(ingredients.id, params.ingredientId), eq(ingredients.branchId, params.branchId)),
        )
        .limit(1);
      if (!ing) throw new NotFoundException('Ingredient not found');

      const delta =
        params.movementType === 'WASTAGE'
          ? -Math.abs(params.quantityDelta)
          : params.quantityDelta;

      await tx
        .update(ingredients)
        .set({
          currentStock: sql`${ingredients.currentStock} + ${delta.toFixed(4)}::numeric`,
          updatedAt: new Date(),
        })
        .where(eq(ingredients.id, ing.id));

      await tx.insert(stockMovements).values({
        id: newUuid(),
        branchId: params.branchId,
        ingredientId: ing.id,
        movementType: params.movementType,
        quantityDelta: delta.toFixed(4),
        notes: params.reason,
        createdBy: params.userId,
      });

      if (params.movementType === 'WASTAGE') {
        const qty = Math.abs(params.quantityDelta);
        await tx.insert(wastageRecords).values({
          id: newUuid(),
          branchId: params.branchId,
          ingredientId: ing.id,
          quantity: qty.toFixed(4),
          estimatedCostPaise: Math.round(qty * Number(ing.avgCostPaisePerUnit)),
          reason: params.reason,
          recordedBy: params.userId,
        });
      }

      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: `STOCK_${params.movementType}`,
          affectedTable: 'ingredients',
          affectedId: ing.id,
          newValue: { delta, reason: params.reason },
          reason: params.reason,
        },
        tx,
      );

      return { ok: true, ingredientId: ing.id, delta };
    });
  }

  async setRecipe(params: {
    branchId: string;
    productId: string;
    variantId?: string | null;
    items: Array<{ ingredientId: string; quantityPerSale: number; unit: 'KG' | 'G' | 'L' | 'ML' | 'PCS' }>;
    userId: string;
    userRole: string;
  }) {
    return this.dbService.db.transaction(async (tx) => {
      if (params.variantId) {
        await tx
          .delete(recipes)
          .where(
            and(eq(recipes.productId, params.productId), eq(recipes.variantId, params.variantId)),
          );
      } else {
        await tx
          .delete(recipes)
          .where(and(eq(recipes.productId, params.productId), isNull(recipes.variantId)));
      }
      for (const item of params.items) {
        await tx.insert(recipes).values({
          id: newUuid(),
          productId: params.productId,
          variantId: params.variantId ?? null,
          ingredientId: item.ingredientId,
          quantityPerSale: item.quantityPerSale.toFixed(4),
          unit: item.unit,
        });
      }
      await this.auditService.record(
        {
          branchId: params.branchId,
          userId: params.userId,
          userRole: params.userRole,
          action: 'RECIPE_UPDATED',
          affectedTable: 'recipes',
          affectedId: params.productId,
          newValue: params.items,
        },
        tx,
      );
      return { ok: true, productId: params.productId };
    });
  }

  async listRecipes() {
    return this.dbService.db.select().from(recipes);
  }

  async listMovements(branchId: string) {
    return this.dbService.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.branchId, branchId))
      .orderBy(desc(stockMovements.createdAt))
      .limit(200);
  }
}
