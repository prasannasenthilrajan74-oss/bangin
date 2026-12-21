import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PermissionCode } from '@bangin/shared-contracts';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { mkdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { newUuid } from '../../common/utils/crypto.js';
import { getEnv } from '../../config/env.js';
import { MenuService } from './menu.service.js';

class CreateCategoryDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsInt()
  displayOrder?: number;
}

class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class CreateProductDto {
  @IsString()
  categoryId!: string;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsInt()
  @Min(0)
  basePricePaise!: number;

  @IsString()
  taxCategoryId!: string;

  @IsOptional()
  @IsString()
  hsnSacCode?: string;

  @IsOptional()
  @IsEnum(['VEG', 'NON_VEG', 'EGGETARIAN', 'BEVERAGE'])
  foodType?: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @IsOptional()
  @IsBoolean()
  isCombo?: boolean;

  @IsOptional()
  @IsArray()
  variants?: Array<{ name: string; pricePaise: number; skuSuffix?: string; isDefault?: boolean }>;

  @IsOptional()
  @IsArray()
  addonIds?: string[];

  @IsOptional()
  @IsArray()
  comboItems?: Array<{
    componentProductId: string;
    componentVariantId?: string;
    quantity: number;
  }>;
}

class UpdateProductDto {
  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  sku?: string | null;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  taxCategoryId?: string;

  @IsOptional()
  @IsString()
  hsnSacCode?: string;

  @IsOptional()
  @IsEnum(['VEG', 'NON_VEG', 'EGGETARIAN', 'BEVERAGE'])
  foodType?: 'VEG' | 'NON_VEG' | 'EGGETARIAN' | 'BEVERAGE';

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  addonIds?: string[];
}

class CreateVariantDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsInt()
  @Min(0)
  pricePaise!: number;

  @IsOptional()
  @IsString()
  skuSuffix?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

class CreateAddonDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsEnum(['DIP', 'TOPPING', 'MODIFIER'])
  addonType!: 'DIP' | 'TOPPING' | 'MODIFIER';

  @IsInt()
  @Min(0)
  pricePaise!: number;

  @IsString()
  taxCategoryId!: string;
}

class ChangePriceDto {
  @IsEnum(['PRODUCT', 'VARIANT', 'ADDON', 'COMBO'])
  entityType!: 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO';

  @IsString()
  entityId!: string;

  @IsInt()
  @Min(0)
  newPricePaise!: number;

  @IsString()
  @MinLength(2)
  reason!: string;

  @IsOptional()
  @IsDateString()
  scheduledFor?: string;
}

class ImportCatalogDto {
  @IsArray()
  categories!: Array<{ name: string; displayOrder?: number }>;

  @IsArray()
  products!: Array<{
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
}

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class MenuController {
  constructor(@Inject(MenuService) private readonly menuService: MenuService) {}

  @Get('categories')
  @Permissions(PermissionCode.PRODUCT_READ)
  listCategories(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.listCategories(user.branchId);
  }

  @Post('categories')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  createCategory(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCategoryDto) {
    return this.menuService.createCategory({
      branchId: user.branchId,
      name: dto.name,
      parentId: dto.parentId,
      displayOrder: dto.displayOrder,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Patch('categories/:id')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  updateCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.menuService.updateCategory({
      branchId: user.branchId,
      id,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('products')
  @Permissions(PermissionCode.PRODUCT_READ)
  listProducts(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.listProducts(user.branchId);
  }

  @Post('products')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  createProduct(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateProductDto) {
    return this.menuService.createProduct({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Patch('products/:id')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  updateProduct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.menuService.updateProduct({
      branchId: user.branchId,
      id,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('products/:id/variants')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  addVariant(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateVariantDto,
  ) {
    return this.menuService.addProductVariant({
      branchId: user.branchId,
      productId: id,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('products/:id/image')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer; mimetype: string } | undefined,
  ) {
    if (!file) throw new BadRequestException('Image file is required');
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      throw new BadRequestException('Invalid product ID format');
    }
    const mimeToExt: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
    };
    const ext = mimeToExt[file.mimetype];
    if (!ext) {
      throw new BadRequestException('Only PNG, JPEG, or WebP images are allowed');
    }

    const env = getEnv();
    mkdirSync(env.STORAGE_LOCAL_DIR, { recursive: true });
    const filename = `${id}-${newUuid().slice(0, 8)}${ext}`;
    writeFileSync(join(env.STORAGE_LOCAL_DIR, filename), file.buffer);
    const imageUrl = `/uploads/${filename}`;

    return this.menuService.updateProduct({
      branchId: user.branchId,
      id,
      imageUrl,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('products/import')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  importCatalog(@CurrentUser() user: AuthenticatedUser, @Body() dto: ImportCatalogDto) {
    return this.menuService.importCatalogJson({
      branchId: user.branchId,
      userId: user.id,
      userRole: user.role,
      payload: dto,
    });
  }

  @Get('products/export')
  @Permissions(PermissionCode.PRODUCT_READ)
  exportCatalog(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.buildSyncMenuPayload(user.branchId);
  }

  @Get('addons')
  @Permissions(PermissionCode.PRODUCT_READ)
  listAddons(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.listAddons(user.branchId);
  }

  @Post('addons')
  @Permissions(PermissionCode.PRODUCT_WRITE)
  createAddon(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAddonDto) {
    return this.menuService.createAddon({
      branchId: user.branchId,
      ...dto,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('pricing/change')
  @Permissions(PermissionCode.PRICE_WRITE)
  changePrice(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePriceDto) {
    return this.menuService.changePrice({
      branchId: user.branchId,
      entityType: dto.entityType,
      entityId: dto.entityId,
      newPricePaise: dto.newPricePaise,
      reason: dto.reason,
      scheduledFor: dto.scheduledFor ? new Date(dto.scheduledFor) : undefined,
      userId: user.id,
      userRole: user.role,
    });
  }

  @Post('pricing/schedule')
  @Permissions(PermissionCode.PRICE_WRITE)
  schedulePrice(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePriceDto) {
    if (!dto.scheduledFor) {
      throw new BadRequestException('scheduledFor ISO timestamp is required');
    }
    return this.menuService.changePrice({
      branchId: user.branchId,
      entityType: dto.entityType,
      entityId: dto.entityId,
      newPricePaise: dto.newPricePaise,
      reason: dto.reason,
      scheduledFor: new Date(dto.scheduledFor),
      userId: user.id,
      userRole: user.role,
    });
  }

  @Get('pricing/history')
  @Permissions(PermissionCode.PRICE_WRITE)
  priceHistory(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.getPriceHistoryWithSyncStatus(user.branchId);
  }

  @Get('menu/snapshot')
  @Permissions(PermissionCode.PRODUCT_READ)
  menuSnapshot(@CurrentUser() user: AuthenticatedUser) {
    return this.menuService.buildSyncMenuPayload(user.branchId);
  }
}
