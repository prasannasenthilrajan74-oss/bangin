import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionCode } from '@bangin/shared-contracts';
import type { AppRequest } from './types.js';

export const PERMISSIONS_KEY = 'required_permissions';
export const Permissions = (...perms: PermissionCode[]) =>
  SetMetadata(PERMISSIONS_KEY, perms);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    return req.user;
  },
);

export const CurrentDevice = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    return req.device;
  },
);
