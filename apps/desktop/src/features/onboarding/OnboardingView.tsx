import React, { useState } from 'react';
import { MonitorCheck, Server, HardDriveDownload, AlertCircle } from 'lucide-react';
import { ipc, type DeviceConfigDto } from '../../lib/ipc';
import { extractErrorMessage } from '../../lib/format';

export function OnboardingView({
  initialConfig,
  onEnrolled,
  onOfflineBootstrapped,
}: {
  initialConfig: DeviceConfigDto;
  onEnrolled: (config: DeviceConfigDto) => void;
  onOfflineBootstrapped?: (config: DeviceConfigDto) => void;
}) {
  const [mode, setMode] = useState<'CLOUD' | 'OFFLINE'>('CLOUD');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cloud Enrollment fields
  const [apiBaseUrl, setApiBaseUrl] = useState(
    initialConfig.apiBaseUrl || 'https://bangin-backend.onrender.com/api/v1',
  );
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [deviceName, setDeviceName] = useState(initialConfig.deviceName || 'Counter POS 1');

  // Offline Local Initial Setup fields (zero hardcoded menu items or prefilled passwords)
  const [brandName, setBrandName] = useState("Bangin'");
  const [branchName, setBranchName] = useState('Main Branch');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('Store Administrator');
  const [adminPassword, setAdminPassword] = useState('');
  const [cashierUsername, setCashierUsername] = useState('cashier');
  const [cashierFullName, setCashierFullName] = useState('Front Counter Cashier');
  const [cashierPassword, setCashierPassword] = useState('');

  const handleCloudEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!apiBaseUrl.trim() || !enrollmentCode.trim() || !deviceName.trim()) {
      setError('Server URL, enrollment code, and device name are required.');
      return;
    }
    setSubmitting(true);
    try {
      const config = await ipc.enrollDevice({
        apiBaseUrl: apiBaseUrl.trim(),
        enrollmentCode: enrollmentCode.trim().toUpperCase(),
        deviceName: deviceName.trim(),
      });
      onEnrolled(config);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOfflineBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (
      !brandName.trim() ||
      !branchName.trim() ||
      !address.trim() ||
      !adminUsername.trim() ||
      !adminPassword ||
      !cashierUsername.trim() ||
      !cashierPassword
    ) {
      setError('Please fill all required shop, Admin, and Cashier credentials.');
      return;
    }
    if (adminPassword.length < 6 || cashierPassword.length < 6) {
      setError('Admin and Cashier passwords must each be at least 6 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const config = await ipc.bootstrapOfflineDemoSetup({
        brandName: brandName.trim(),
        branchName: branchName.trim(),
        address: address.trim(),
        phone: phone.trim(),
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        adminUsername: adminUsername.trim(),
        adminFullName: adminFullName.trim() || 'Administrator',
        adminPassword,
        cashierUsername: cashierUsername.trim(),
        cashierFullName: cashierFullName.trim() || 'Cashier',
        cashierPassword,
      });
      if (onOfflineBootstrapped) {
        onOfflineBootstrapped(config);
      } else {
        onEnrolled(config);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none';

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#111827] p-6 text-[#F2F5FC]">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#344158] bg-[#1A2539] shadow-2xl">
        <div className="border-b border-[#344158] bg-[#0B1220] px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E7BB58]/40 bg-[#243E8C] text-lg font-black tracking-tight text-[#E7BB58]">
              B&apos;
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#F2F5FC]">
                Bangin&apos; POS — Terminal Setup
              </h1>
              <p className="text-xs text-[#8295C1]">
                Offline-first Windows Restaurant Billing Terminal
              </p>
            </div>
          </div>
        </div>

        <div className="p-6">
          <div className="mb-5 grid grid-cols-2 gap-2 rounded-xl border border-[#344158] bg-[#0B1220] p-1.5">
            <button
              type="button"
              onClick={() => {
                setMode('CLOUD');
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                mode === 'CLOUD'
                  ? 'bg-[#243E8C] text-[#F2F5FC] shadow-sm'
                  : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
              }`}
            >
              <Server className="h-4 w-4" />
              Enroll with Admin Server
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('OFFLINE');
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                mode === 'OFFLINE'
                  ? 'bg-[#243E8C] text-[#F2F5FC] shadow-sm'
                  : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
              }`}
            >
              <HardDriveDownload className="h-4 w-4" />
              Offline Initial Setup
            </button>
          </div>

          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3.5 py-2.5 text-sm text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'CLOUD' ? (
            <form onSubmit={handleCloudEnroll} className="space-y-4">
              <p className="text-xs text-[#B8C4D9]">
                Enter the one-time enrollment code generated in the Admin Web Portal under{' '}
                <span className="font-semibold text-[#E7BB58]">Devices</span> to link this counter PC
                and pull your live menu, tax configuration, and staff accounts.
              </p>

              <label className="block text-xs font-semibold text-[#B8C4D9]">
                Backend API Base URL
                <input
                  type="url"
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  placeholder="https://bangin-backend.onrender.com/api/v1"
                  required
                  className={inputClass + ' py-2.5'}
                />
              </label>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  One-Time Enrollment Code
                  <input
                    type="text"
                    value={enrollmentCode}
                    onChange={(e) => setEnrollmentCode(e.target.value)}
                    placeholder="e.g. ABCD-1234"
                    required
                    className={inputClass + ' py-2.5 font-mono uppercase'}
                  />
                </label>

                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  Terminal Display Name
                  <input
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="Counter POS 1"
                    required
                    className={inputClass + ' py-2.5'}
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#243E8C] px-5 py-3 text-sm font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8] disabled:opacity-60"
              >
                <MonitorCheck className="h-4 w-4" />
                {submitting ? 'Enrolling Terminal...' : 'Enroll Device & Sync Catalog'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleOfflineBootstrap} className="space-y-4">
              <p className="rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 px-3 py-2 text-xs text-[#E7BB58]">
                Air-gapped / offline initialization creates local SQLite shop details and staff
                accounts only. No menu items are hardcoded — import a Menu JSON in Settings or sync
                later.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  Brand Name *
                  <input
                    type="text"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  Branch Name *
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs font-semibold text-[#B8C4D9] sm:col-span-2">
                  Shop Address *
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, City, State"
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  Phone
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Contact number"
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs font-semibold text-[#B8C4D9]">
                  GSTIN (Optional)
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                    placeholder="e.g. 33ABCDE1234F1Z5"
                    className={inputClass + ' font-mono uppercase'}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-[#344158] pt-3 sm:grid-cols-2">
                <div className="space-y-2.5 rounded-lg border border-[#344158] bg-[#202B40] p-3">
                  <div className="text-xs font-bold uppercase tracking-wide text-[#E7BB58]">
                    Initial Admin Account
                  </div>
                  <input
                    type="text"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    placeholder="Admin username"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                  <input
                    type="text"
                    value={adminFullName}
                    onChange={(e) => setAdminFullName(e.target.value)}
                    placeholder="Admin full name"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                  <input
                    type="password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Admin password (min 6 chars)"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                </div>

                <div className="space-y-2.5 rounded-lg border border-[#344158] bg-[#202B40] p-3">
                  <div className="text-xs font-bold uppercase tracking-wide text-[#B8C4D9]">
                    Initial Cashier Account
                  </div>
                  <input
                    type="text"
                    value={cashierUsername}
                    onChange={(e) => setCashierUsername(e.target.value)}
                    placeholder="Cashier username"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                  <input
                    type="text"
                    value={cashierFullName}
                    onChange={(e) => setCashierFullName(e.target.value)}
                    placeholder="Cashier full name"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                  <input
                    type="password"
                    value={cashierPassword}
                    onChange={(e) => setCashierPassword(e.target.value)}
                    placeholder="Cashier password (min 6 chars)"
                    required
                    className={inputClass.replace('mt-1 ', '')}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E7BB58] px-5 py-3 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-60"
              >
                <HardDriveDownload className="h-4 w-4" />
                {submitting ? 'Initializing Local Database...' : 'Complete Offline Initial Setup'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
