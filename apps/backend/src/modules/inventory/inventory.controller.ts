import { Body, Controller, Get, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { PermissionCode } from '@bangin/shared-contracts';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { InventoryService } from './inventory.service.js';

class CreateIngredientDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsEnum(['KG', 'G', 'L', 'ML', 'PCS'])
  unit!: 'KG' | 'G' | 'L' | 'ML' | 'PCS';

  @IsNumber()
  @Min(0)
  initialStock!: number;

  @IsNumber()
  @Min(0)
  reorderLevel!: number;

  @IsInt()
  @Min(0)
  avgCostPaisePerUnit!: number;
}

class CreateSupplierDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  gstin?: string;

  @IsOptional()
  @IsString()
  address?: string;
}

class RecordPurchaseDto {
  @IsString()
  supplierId!: string;

  @IsString()
  billNumber!: string;

  @IsString()
  purchaseDate!: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  items!: Array<{ ingredientId: string; quantity: number; unitCostPaise: number }>;
}

class AdjustStockDto {
  @IsString()
  ingredientId!: string;

  @IsNumber()
  quantityDelta!: number;

  @IsEnum(['ADJUSTMENT', 'WASTAGE'])
  movementType!: 'ADJUSTMENT' | 'WASTAGE';

  @IsString()
  @MinLength(2)
  reason!: string;
}

class SetRecipeDto {
  @IsOptional()
  @IsString()
  variantId?: string | null;

  @IsArray()
  items!: Array<{
    ingredientId: string;
    quantityPerSale: number;
    unit: 'KG' | 'G' | 'L' | 'ML' | 'PCS';
  }>;
}

@Controller('inventory')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InventoryController {
  constructor(@Inject(InventoryService) private readonly inventoryService: InventoryService) {}

  @Get('ingredients')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  listIngredients(@CurrentUser() user: AuthenticatedUser) {
    return this.inventoryService.listIngredients(user.branchId);
  }

  @Post('ingredients')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  createIngredient(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateIngredientDto) {
    return this.inventoryService.createIngredient({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('suppliers')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  listSuppliers(@CurrentUser() user: AuthenticatedUser) {
    return this.inventoryService.listSuppliers(user.branchId);
  }

  @Post('suppliers')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  createSupplier(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSupplierDto) {
    return this.inventoryService.createSupplier({
      branchId: user.branchId,
      ...dto,
    });
  }

  @Post('purchases')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  recordPurchase(@CurrentUser() user: AuthenticatedUser, @Body() dto: RecordPurchaseDto) {
    return this.inventoryService.recordPurchase({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('adjustments')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  adjustStock(@CurrentUser() user: AuthenticatedUser, @Body() dto: AdjustStockDto) {
    return this.inventoryService.adjustStock({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('recipes')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  listRecipes() {
    return this.inventoryService.listRecipes();
  }

  @Post('recipes/:productId')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  setRecipe(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId') productId: string,
    @Body() dto: SetRecipeDto,
  ) {
    return this.inventoryService.setRecipe({
      branchId: user.branchId,
      productId,
      variantId: dto.variantId,
      items: dto.items,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('movements')
  @Permissions(PermissionCode.INVENTORY_MANAGE)
  listMovements(@CurrentUser() user: AuthenticatedUser) {
    return this.inventoryService.listMovements(user.branchId);
  }
}
