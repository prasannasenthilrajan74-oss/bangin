import { Body, Controller, Get, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PermissionCode, RemoteCommandType } from '@bangin/shared-contracts';
import { IsEnum, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentDevice, CurrentUser, Permissions } from '../../common/decorators.js';
import { DeviceAuthGuard } from '../../common/guards/device-auth.guard.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import type { AuthenticatedDevice, AuthenticatedUser } from '../../common/types.js';
import { DevicesService } from './devices.service.js';

class CreateEnrollmentCodeDto {
  @IsString()
  @MinLength(2)
  deviceName!: string;

  @IsString()
  @MinLength(1)
  deviceCode!: string;
}

class EnrollDeviceDto {
  @IsString()
  @MinLength(4)
  enrollmentCode!: string;

  @IsOptional()
  @IsString()
  deviceName?: string;

  @IsOptional()
  @IsString()
  appVersion?: string;
}

class HeartbeatDto {
  @IsOptional()
  @IsString()
  appVersion?: string;
}

class SendCommandDto {
  @IsEnum(RemoteCommandType)
  commandType!: RemoteCommandType;

  @IsObject()
  payload!: Record<string, unknown>;
}

class DeactivateDeviceDto {
  @IsString()
  @MinLength(3)
  reason!: string;
}

@Controller('devices')
export class DevicesController {
  constructor(@Inject(DevicesService) private readonly devicesService: DevicesService) {}

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  async list(@CurrentUser() user: AuthenticatedUser) {
    return this.devicesService.listDevices(user.branchId);
  }

  @Post('enrollment-codes')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  async createEnrollmentCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEnrollmentCodeDto,
  ) {
    return this.devicesService.createEnrollmentCode({
      branchId: user.branchId,
      deviceName: dto.deviceName,
      deviceCode: dto.deviceCode,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Post('enroll')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async enroll(@Body() dto: EnrollDeviceDto) {
    return this.devicesService.enrollDevice(dto);
  }

  @Post('heartbeat')
  @UseGuards(DeviceAuthGuard)
  async heartbeat(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: HeartbeatDto) {
    return this.devicesService.heartbeat(device.id, dto.appVersion);
  }

  @Post(':id/commands')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  async sendCommand(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SendCommandDto,
  ) {
    return this.devicesService.sendRemoteCommand({
      branchId: user.branchId,
      targetDeviceId: id,
      commandType: dto.commandType,
      payload: dto.payload,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }

  @Post(':id/deactivate')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions(PermissionCode.DEVICE_MANAGE)
  async deactivate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DeactivateDeviceDto,
  ) {
    return this.devicesService.deactivateDevice({
      branchId: user.branchId,
      targetDeviceId: id,
      reason: dto.reason,
      adminUserId: user.id,
      adminRole: user.role,
    });
  }
}
