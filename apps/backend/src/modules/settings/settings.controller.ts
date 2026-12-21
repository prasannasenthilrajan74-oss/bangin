import { BadRequestException, Body, Controller, Get, Inject, Patch, Post, UseGuards } from '@nestjs/common';
import { PermissionCode, RemoteCommandType } from '@bangin/shared-contracts';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { desc, eq } from 'drizzle-orm';
import { CurrentUser, Permissions } from '../../common/decorators.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedUser } from '../../common/types.js';
import { newUuid } from '../../common/utils/crypto.js';
import { getEnv } from '../../config/env.js';
import { DatabaseService } from '../../db/database.service.js';
import { applicationUpdates, branches } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { MenuService } from '../menu/menu.service.js';

class UpdateBranchSettingsDto {
  @IsOptional()
  @IsString()
  brandName?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  stateCode?: string;

  @IsOptional()
  @IsString()
  gstin?: string | null;

  @IsOptional()
  @IsString()
  receiptHeader?: string | null;

  @IsOptional()
  @IsString()
  receiptFooter?: string | null;
}

class PublishAppUpdateDto {
  @IsString()
  version!: string;

  @IsString()
  downloadUrl!: string;

  @IsString()
  sha256!: string;

  @IsString()
  signature!: string;

  @IsString()
  releaseNotes!: string;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;
}

@Controller('settings')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SettingsController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(MenuService) private readonly menuService: MenuService,
  ) {}

  @Get('branch')
  @Permissions(PermissionCode.PRODUCT_READ)
  async getBranch(@CurrentUser() user: AuthenticatedUser) {
    const [branch] = await this.dbService.db
      .select()
      .from(branches)
      .where(eq(branches.id, user.branchId))
      .limit(1);
    return branch;
  }

  @Patch('branch')
  @Permissions(PermissionCode.SETTINGS_WRITE)
  async updateBranch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateBranchSettingsDto,
  ) {
    return this.dbService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(branches)
        .where(eq(branches.id, user.branchId))
        .limit(1);

      const [updated] = await tx
        .update(branches)
        .set({
          brandName: dto.brandName ?? existing.brandName,
          name: dto.name ?? existing.name,
          address: dto.address ?? existing.address,
          phone: dto.phone ?? existing.phone,
          stateCode: dto.stateCode ?? existing.stateCode,
          gstin: dto.gstin !== undefined ? dto.gstin : existing.gstin,
          receiptHeader:
            dto.receiptHeader !== undefined ? dto.receiptHeader : existing.receiptHeader,
          receiptFooter:
            dto.receiptFooter !== undefined ? dto.receiptFooter : existing.receiptFooter,
          updatedAt: new Date(),
        })
        .where(eq(branches.id, user.branchId))
        .returning();

      await this.auditService.record(
        {
          branchId: user.branchId,
          userId: user.id,
          userRole: user.role,
          action: 'BRANCH_SETTINGS_UPDATED',
          affectedTable: 'branches',
          affectedId: user.branchId,
          previousValue: existing,
          newValue: updated,
        },
        tx,
      );

      const menuVersion = await this.menuService.publishNewMenuVersion(
        user.branchId,
        user.id,
        'Branch configuration updated',
        RemoteCommandType.CONFIG_UPDATE,
        tx,
      );

      return { branch: updated, menuVersion };
    });
  }

  @Get('updates')
  @Permissions(PermissionCode.DEVICE_MANAGE)
  listUpdates() {
    return this.dbService.db
      .select()
      .from(applicationUpdates)
      .orderBy(desc(applicationUpdates.publishedAt))
      .limit(20);
  }

  @Post('updates')
  @Permissions(PermissionCode.SETTINGS_WRITE)
  async publishUpdate(@CurrentUser() user: AuthenticatedUser, @Body() dto: PublishAppUpdateDto) {
    const cleanUrl = dto.downloadUrl.trim();
    const lowerUrl = cleanUrl.toLowerCase();
    const isHttps = lowerUrl.startsWith('https://');
    const isLocal =
      lowerUrl.startsWith('http://127.0.0.1:') || lowerUrl.startsWith('http://localhost:');
    if (!isHttps && !isLocal) {
      throw new BadRequestException('App update downloadUrl must use HTTPS');
    }
    const cleanSha = dto.sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(cleanSha)) {
      throw new BadRequestException('SHA-256 checksum must be a 64-character hex string');
    }

    const id = newUuid();
    const [created] = await this.dbService.db
      .insert(applicationUpdates)
      .values({
        id,
        version: dto.version.trim(),
        downloadUrl: cleanUrl,
        sha256: cleanSha,
        signature: dto.signature.trim(),
        releaseNotes: dto.releaseNotes,
        isMandatory: dto.isMandatory ?? false,
        publishedBy: user.id,
      })
      .returning();

    await this.auditService.record({
      branchId: user.branchId,
      userId: user.id,
      userRole: user.role,
      action: 'APP_UPDATE_PUBLISHED',
      affectedTable: 'application_updates',
      affectedId: id,
      newValue: created,
    });

    return created;
  }

  @Get('backups')
  @Permissions(PermissionCode.BACKUP_MANAGE)
  backupPolicy() {
    const env = getEnv();
    return {
      backupDir: env.BACKUP_DIR,
      retentionDays: env.BACKUP_RETENTION_DAYS,
      storageDriver: env.STORAGE_DRIVER,
      pgBackupScript: 'infra/scripts/backup-postgres.sh',
      pgRestoreScript: 'infra/scripts/restore-postgres.sh',
    };
  }
}
