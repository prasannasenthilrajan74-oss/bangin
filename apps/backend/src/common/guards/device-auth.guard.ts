import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../db/database.service.js';
import { devices } from '../../db/schema.js';
import type { AppRequest } from '../types.js';
import { constantTimeHexEqual, sha256Hex } from '../utils/crypto.js';

@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const idRaw = req.headers['x-device-id'];
    const tokenRaw = req.headers['x-device-token'];
    const deviceId = Array.isArray(idRaw) ? idRaw[0] : idRaw;
    const deviceToken = Array.isArray(tokenRaw) ? tokenRaw[0] : tokenRaw;

    if (!deviceId || !deviceToken) {
      throw new UnauthorizedException('Missing device credentials');
    }

    const [device] = await this.dbService.db
      .select()
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);

    if (!device || device.status !== 'ACTIVE' || !device.deviceTokenHash) {
      throw new UnauthorizedException('Device is not active or has been revoked');
    }

    const incomingHash = sha256Hex(deviceToken);
    if (!constantTimeHexEqual(incomingHash, device.deviceTokenHash)) {
      throw new UnauthorizedException('Invalid device token');
    }

    req.device = {
      id: device.id,
      branchId: device.branchId,
      deviceCode: device.deviceCode,
      deviceName: device.deviceName,
      status: device.status,
    };

    return true;
  }
}
