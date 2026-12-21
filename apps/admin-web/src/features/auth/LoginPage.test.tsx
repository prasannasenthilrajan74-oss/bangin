import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionCode, RoleCode } from '@bangin/shared-contracts';
import { AdminRouteGuard } from '../../components/RouteGuard';
import { AuthProvider } from '../../context/AuthContext';
import { clearStoredAuth, loadStoredAuth } from '../../lib/api';
import { LoginPage } from './LoginPage';

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('LoginPage & Admin role verification', () => {
  beforeEach(() => {
    localStorage.clear();
    clearStoredAuth();
  });

  it('rejects non-ADMIN (CASHIER) users cleanly without persisting session tokens', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({
        accessToken: 'cashier-token',
        refreshToken: 'cashier-refresh',
        user: {
          id: 'u-cashier',
          branchId: 'b-1',
          username: 'cashier1',
          fullName: 'Front Cashier',
          role: RoleCode.CASHIER,
          permissions: [PermissionCode.BILLING_CREATE],
          maxDiscountBps: 500,
          isActive: true,
        },
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<AdminRouteGuard />}>
              <Route path="/" element={<div>Admin Home</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'cashier1' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Administrator (ADMIN) role is required');
    });
    expect(loadStoredAuth().accessToken).toBeNull();
    expect(screen.queryByText('Admin Home')).toBeNull();
  });

  it('authenticates valid ADMIN users, stores session tokens, and navigates to protected admin area', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({
        accessToken: 'admin-access-jwt',
        refreshToken: 'admin-refresh-jwt',
        user: {
          id: 'u-admin',
          branchId: 'b-1',
          username: 'admin',
          fullName: 'Store Administrator',
          role: RoleCode.ADMIN,
          permissions: Object.values(PermissionCode),
          maxDiscountBps: 10000,
          isActive: true,
        },
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<AdminRouteGuard />}>
              <Route path="/" element={<div>Admin Dashboard Ready</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'ChangeMe@12345' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Admin Dashboard Ready')).toBeTruthy();
    });
    expect(loadStoredAuth().accessToken).toBe('admin-access-jwt');
    expect(loadStoredAuth().user?.role).toBe(RoleCode.ADMIN);
  });

  it('supports Admin Forgot Password OTP request and confirmation flow', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          message:
            'If a matching administrator recovery email is registered, a 6-digit OTP has been sent.',
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          ok: true,
          message: 'Admin password updated successfully. All active sessions have been signed out.',
        }),
      );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Forgot Admin Password/i }));
    fireEvent.change(screen.getByLabelText(/Registered Recovery Gmail/i), {
      target: { value: 'owner@gmail.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send 6-Digit OTP/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/6-Digit OTP Code/i)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/6-Digit OTP Code/i), {
      target: { value: '482910' },
    });
    fireEvent.change(screen.getByLabelText(/^New Password/i), {
      target: { value: 'StrongPass@99' },
    });
    fireEvent.change(screen.getByLabelText(/Confirm New Password/i), {
      target: { value: 'StrongPass@99' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify OTP & Update Password/i }));

    await waitFor(() => {
      expect(screen.getByText(/Admin password updated successfully/i)).toBeTruthy();
    });
  });
});
