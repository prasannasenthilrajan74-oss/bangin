import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DeviceStatus, RemoteCommandStatus, RemoteCommandType } from '@bangin/shared-contracts';
import { and, desc, eq } from 'drizzle-orm';
import {
  generateEnrollmentCode,
  generateRandomToken,
  newUuid,
  sha256Hex,
} from '../../common/utils/crypto.js';
import { DatabaseService } from '../../db/database.service.js';
import { devices, remoteCommands } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class DevicesService {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listDevices(branchId: string) {
    const rows = await this.dbService.db
      .select()
      .from(devices)
      .where(eq(devices.branchId, branchId))
      .orderBy(devices.createdAt);

    const commands = await this.dbService.db
      .select()
      .from(remoteCommands)
      .where(eq(remoteCommands.branchId, branchId))
      .orderBy(desc(remoteCommands.issuedAt))
      .limit(100);

    const now = Date.now();
    return rows.map((d) => {
      const lastSyncMs = d.lastSyncAt ? new Date(d.lastSyncAt).getTime() : 0;
      const syncAgeMinutes = lastSyncMs ? Math.floor((now - lastSyncMs) / 60000) : null;
      return {
        id: d.id,
        branchId: d.branchId,
        deviceCode: d.deviceCode,
        deviceName: d.deviceName,
        status: d.status,
        appVersion: d.appVersion,
        lastSyncAt: d.lastSyncAt,
        lastHeartbeatAt: d.lastHeartbeatAt,
        lastMenuVersion: d.lastMenuVersion,
        pendingUploadCount: d.pendingUploadCount,
        failedUploadCount: d.failedUploadCount,
        lastBackupAt: d.lastBackupAt,
        dbIntegrityOk: d.dbIntegrityOk,
        syncAgeMinutes,
        isStale: d.status === 'ACTIVE' && (syncAgeMinutes === null || syncAgeMinutes > 15),
        recentCommands: commands.filter((c) => c.targetDeviceId === d.id).slice(0, 10),
      };
    });
  }

  async createEnrollmentCode(params: {
    branchId: string;
    deviceName: string;
    deviceCode: string;
    adminUserId: string;
    adminRole: string;
  }) {
    const code = params.deviceCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,2}$/.test(code)) {
      throw new BadRequestException('deviceCode must be 1-2 alphanumeric characters');
    }

    const existing = await this.dbService.db
      .select()
      .from(devices)
      .where(and(eq(devices.branchId, params.branchId), eq(devices.deviceCode, code)))
      .limit(1);

    const enrollmentCode = generateEnrollmentCode();
    const enrollmentCodeHash = sha256Hex(enrollmentCode);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    let deviceId: string;
    if (existing.length > 0) {
      if (existing[0].status === DeviceStatus.ACTIVE) {
        throw new BadRequestException(`Device code ${code} is already active`);
      }
      deviceId = existing[0].id;
      await this.dbService.db
        .update(devices)
        .set({
          deviceName: params.deviceName,
          enrollmentCodeHash,
          enrollmentExpiresAt: expiresAt,
          status: DeviceStatus.PENDING,
          updatedAt: new Date(),
        })
        .where(eq(devices.id, deviceId));
    } else {
      deviceId = newUuid();
      await this.dbService.db.insert(devices).values({
        id: deviceId,
        branchId: params.branchId,
        deviceCode: code,
        deviceName: params.deviceName,
        enrollmentCodeHash,
        enrollmentExpiresAt: expiresAt,
        status: DeviceStatus.PENDING,
      });
    }

    await this.auditService.record({
      branchId: params.branchId,
      userId: params.adminUserId,
      userRole: params.adminRole,
      action: 'DEVICE_ENROLLMENT_CREATED',
      affectedTable: 'devices',
      affectedId: deviceId,
      newValue: { deviceCode: code, deviceName: params.deviceName },
    });

    return {
      deviceId,
      deviceCode: code,
      enrollmentCode,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async enrollDevice(params: {
    enrollmentCode: string;
    deviceName?: string;
    appVersion?: string;
  }) {
    const hash = sha256Hex(params.enrollmentCode.trim().toUpperCase());
    const [device] = await this.dbService.db
      .select()
      .from(devices)
      .where(eq(devices.enrollmentCodeHash, hash))
      .limit(1);

    if (!device) {
      throw new UnauthorizedException('Invalid enrollment code');
    }
    if (device.status === DeviceStatus.REVOKED) {
      throw new UnauthorizedException('Device has been revoked');
    }
    if (!device.enrollmentExpiresAt || device.enrollmentExpiresAt < new Date()) {
      throw new UnauthorizedException('Enrollment code has expired');
    }

    const plainToken = generateRandomToken(32);
    const tokenHash = sha256Hex(plainToken);

    await this.dbService.db
      .update(devices)
      .set({
        deviceName: params.deviceName ?? device.deviceName,
        appVersion: params.appVersion ?? device.appVersion,
        deviceTokenHash: tokenHash,
        enrollmentCodeHash: null,
        enrollmentExpiresAt: null,
        status: DeviceStatus.ACTIVE,
        lastHeartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(devices.id, device.id));

    await this.auditService.record({
      branchId: device.branchId,
      deviceId: device.id,
      userRole: 'SYSTEM',
      action: 'DEVICE_ENROLLED',
      affectedTable: 'devices',
      affectedId: device.id,
      newValue: { deviceCode: device.deviceCode, appVersion: params.appVersion ?? '1.0.0' },
    });

    return {
      deviceId: device.id,
      branchId: device.branchId,
      deviceCode: device.deviceCode,
      deviceName: params.deviceName ?? device.deviceName,
      deviceToken: plainToken,
    };
  }

  async heartbeat(deviceId: string, appVersion?: string) {
    await this.dbService.db
      .update(devices)
      .set({
        lastHeartbeatAt: new Date(),
        ...(appVersion ? { appVersion } : {}),
        updatedAt: new Date(),
      })
      .where(eq(devices.id, deviceId));
    return { ok: true, serverTime: new Date().toISOString() };
  }

  async sendRemoteCommand(params: {
    branchId: string;
    targetDeviceId: string;
    commandType: RemoteCommandType;
    payload: Record<string, unknown>;
    adminUserId: string;
    adminRole: string;
  }) {
    const [device] = await this.dbService.db
      .select()
      .from(devices)
      .where(and(eq(devices.id, params.targetDeviceId), eq(devices.branchId, params.branchId)))
      .limit(1);

    if (!device) {
      throw new NotFoundException('Target device not found');
    }

    const id = newUuid();
    await this.dbService.db.insert(remoteCommands).values({
      id,
      branchId: params.branchId,
      targetDeviceId: params.targetDeviceId,
      commandType: params.commandType,
      payloadJson: params.payload,
      issuedBy: params.adminUserId,
      status: RemoteCommandStatus.PENDING,
    });

    await this.auditService.record({
      branchId: params.branchId,
      deviceId: params.targetDeviceId,
      userId: params.adminUserId,
      userRole: params.adminRole,
      action: 'REMOTE_COMMAND_ISSUED',
      affectedTable: 'remote_commands',
      affectedId: id,
      newValue: { commandType: params.commandType, payload: params.payload },
    });

    return { commandId: id, status: RemoteCommandStatus.PENDING };
  }

  async deactivateDevice(params: {
    branchId: string;
    targetDeviceId: string;
    reason: string;
    adminUserId: string;
    adminRole: string;
  }) {
    const [device] = await this.dbService.db
      .select()
      .from(devices)
      .where(and(eq(devices.id, params.targetDeviceId), eq(devices.branchId, params.branchId)))
      .limit(1);

    if (!device) {
      throw new NotFoundException('Device not found');
    }

    await this.dbService.db
      .update(devices)
      .set({
        status: DeviceStatus.REVOKED,
        deviceTokenHash: null,
        updatedAt: new Date(),
      })
      .where(eq(devices.id, device.id));

    await this.dbService.db.insert(remoteCommands).values({
      id: newUuid(),
      branchId: params.branchId,
      targetDeviceId: device.id,
      commandType: RemoteCommandType.REVOKE_DEVICE,
      payloadJson: { reason: params.reason },
      issuedBy: params.adminUserId,
      status: RemoteCommandStatus.PENDING,
    });

    await this.auditService.record({
      branchId: params.branchId,
      deviceId: device.id,
      userId: params.adminUserId,
      userRole: params.adminRole,
      action: 'DEVICE_DEACTIVATED',
      affectedTable: 'devices',
      affectedId: device.id,
      previousValue: { status: device.status },
      newValue: { status: DeviceStatus.REVOKED },
      reason: params.reason,
    });

    return { id: device.id, status: DeviceStatus.REVOKED };
  }
}
