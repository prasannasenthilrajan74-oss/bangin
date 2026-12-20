import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  PermissionCode,
  type SyncAckRequest,
  type SyncEventEnvelope,
} from '@bangin/shared-contracts';
import { IsArray, IsInt, IsObject, IsOptional, IsString, Min } from 'class-validator';
import { CurrentDevice, CurrentUser, Permissions } from '../../common/decorators.js';
import { DeviceAuthGuard } from '../../common/guards/device-auth.guard.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedDevice, AuthenticatedUser } from '../../common/types.js';
import { SyncService } from './sync.service.js';

class PushEventsDto {
  @IsString()
  deviceId!: string;

  @IsArray()
  events!: SyncEventEnvelope[];
}

class SyncAckDto implements SyncAckRequest {
  @IsString()
  deviceId!: string;

  @IsInt()
  @Min(0)
  appliedMenuVersion!: number;

  @IsArray()
  commandResults!: SyncAckRequest['commandResults'];

  @IsObject()
  telemetry!: SyncAckRequest['telemetry'];
}

class ResolveFailureDto {
  @IsOptional()
  @IsString()
  note?: string;
}

@Controller('sync')
export class SyncController {
  constructor(@Inject(SyncService) private readonly syncService: SyncService) {}

  @Post('push')
  @UseGuards(DeviceAuthGuard)
  push(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: PushEventsDto) {
    return this.syncService.pushEvents(device, dto.events);
  }

  @Get('pull')
  @UseGuards(DeviceAuthGuard)
  pull(
    @CurrentDevice() device: AuthenticatedDevice,
    @Query('sinceMenuVersion') sinceMenuVersion?: string,
  ) {
    return this.syncService.pullUpdates(device, Number(sinceMenuVersion ?? 0));
  }

  @Post('ack')
  @UseGuards(DeviceAuthGuard)
  ack(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: SyncAckDto) {
    return this.syncService.acknowledgeSync(device, dto);
  }

  @Get('overview')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.syncService.getSyncOverview(user.branchId);
  }

  @Post('failures/resolve-all')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  resolveAllFailures(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ResolveFailureDto,
  ) {
    return this.syncService.resolveAllFailures({
      branchId: user.branchId,
      adminUserId: user.id,
      adminRole: user.role,
      note: dto.note,
    });
  }

  @Post('failures/:id/resolve')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  resolveFailure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ResolveFailureDto,
  ) {
    return this.syncService.resolveFailure({
      branchId: user.branchId,
      failureId: id,
      adminUserId: user.id,
      adminRole: user.role,
      note: dto.note,
    });
  }
}
