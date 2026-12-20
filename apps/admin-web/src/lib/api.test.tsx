import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import {
  apiRequest,
  clearStoredAuth,
  loadStoredAuth,
  onAuthInvalidated,
  saveStoredAuth,
} from './api';

describe('API client Bearer token injection and 401 refresh handling', () => {
  beforeEach(() => {
    localStorage.clear();
    clearStoredAuth();
  });

  it('injects Authorization Bearer token and automatically refreshes on 401', async () => {
    saveStoredAuth({
      accessToken: 'expired-access',
      refreshToken: 'valid-refresh',
      user: {
        id: 'u-1',
        branchId: 'b-1',
        username: 'admin',
        fullName: 'Store Admin',
        role: RoleCode.ADMIN,
        permissions: Object.values(PermissionCode),
        maxDiscountBps: 10000,
        isActive: true,
      },
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-access',
            refreshToken: 'fresh-refresh',
            user: {
              id: 'u-1',
              branchId: 'b-1',
              username: 'admin',
              fullName: 'Store Admin',
              role: RoleCode.ADMIN,
              permissions: Object.values(PermissionCode),
              maxDiscountBps: 10000,
              isActive: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const result = await apiRequest<{ ok: boolean }>('/orders');
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    const retryHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders['Authorization']).toBe('Bearer expired-access');
    expect(retryHeaders['Authorization']).toBe('Bearer fresh-access');
    expect(loadStoredAuth().accessToken).toBe('fresh-access');
  });

  it('clears tokens and triggers logout listener when refresh fails', async () => {
    saveStoredAuth({
      accessToken: 'expired-access',
      refreshToken: 'revoked-refresh',
      user: {
        id: 'u-1',
        branchId: 'b-1',
        username: 'admin',
        fullName: 'Store Admin',
        role: RoleCode.ADMIN,
        permissions: Object.values(PermissionCode),
        maxDiscountBps: 10000,
        isActive: true,
      },
    });

    const invalidatedSpy = vi.fn();
    const unsubscribe = onAuthInvalidated(invalidatedSpy);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Refresh revoked' }), { status: 401 }),
      );

    await expect(apiRequest('/orders')).rejects.toThrow();
    expect(invalidatedSpy).toHaveBeenCalledTimes(1);
    expect(loadStoredAuth().accessToken).toBeNull();
    unsubscribe();
  });
});
