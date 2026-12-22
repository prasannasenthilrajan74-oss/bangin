import React, { useCallback, useEffect, useState } from 'react';
import { version as desktopVersion } from '../../../package.json';
import {
  RefreshCw,
  Save,
  HardDrive,
  Upload,
  Download,
  RotateCcw,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  ArrowUpCircle,
} from 'lucide-react';
import { AdminCredentialsFields, Modal, StatusPill } from '../../components/ui';
import {
  extractErrorMessage,
  formatDateTime,
  isAdminRole,
} from '../../lib/format';
import {
  ipc,
  type AppUpdateInfoDto,
  type AuditLogDto,
  type BackupRecordDto,
  type DeviceConfigDto,
  type SessionDto,
  type SyncStatusDto,
} from '../../lib/ipc';

export function SettingsView({
  session,
  deviceConfig,
  syncStatus,
  syncing,
  onDeviceConfigUpdated,
  onTriggerSync,
  onCatalogUpdated,
}: {
  session: SessionDto;
  deviceConfig: DeviceConfigDto;
  syncStatus: SyncStatusDto | null;
  syncing: boolean;
  onDeviceConfigUpdated: (cfg: DeviceConfigDto) => void;
  onTriggerSync: () => void;
  onCatalogUpdated: () => void;
}) {
  const isAdmin = isAdminRole(session);

  // Admin-only editable terminal/printer settings
  const [apiBaseUrl, setApiBaseUrl] = useState(deviceConfig.apiBaseUrl);
  const [printerWidthMm, setPrinterWidthMm] = useState<number>(
    deviceConfig.printerWidthMm,
  );
  const [printerMode, setPrinterMode] = useState(deviceConfig.printerMode);
  const [printerName, setPrinterName] = useState(deviceConfig.printerName ?? '');
  const [backupFreq, setBackupFreq] = useState(
    String(deviceConfig.backupFrequencyHours),
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Admin-only Menu Import/Export
  const [menuJsonText, setMenuJsonText] = useState('');
  const [menuBusy, setMenuBusy] = useState(false);

  // Admin-only Backups
  const [backups, setBackups] = useState<BackupRecordDto[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupRecordDto | null>(null);
  const [restoreAdminUser, setRestoreAdminUser] = useState('');
  const [restoreAdminPass, setRestoreAdminPass] = useState('');

  // Admin-only Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);

  // PC App Updates (available to all signed-in operators)
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfoDto | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void ipc
      .getAppUpdateStatus()
      .then((info) => {
        if (info) setUpdateInfo(info);
      })
      .catch(() => undefined);
  }, []);

  const handleCheckUpdates = async () => {
    setUpdateBusy(true);
    setError(null);
    setNotice(null);
    try {
      const info = await ipc.checkForAppUpdate();
      setUpdateInfo(info);
      setNotice(
        info.updateAvailable
          ? `New version v${info.latestVersion} is ready to download & install.`
          : `You are running the latest version (v${info.currentVersion}).`,
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await ipc.downloadAndInstallAppUpdate(true);
      setNotice(res.message);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setUpdateBusy(false);
    }
  };

  const loadAdminDiagnostics = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [bk, logs] = await Promise.all([
        ipc.listBackups(),
        ipc.listAuditLogs(50),
      ]);
      setBackups(bk);
      setAuditLogs(logs);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAdminDiagnostics();
  }, [loadAdminDiagnostics]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await ipc.updateLocalSettings({
        apiBaseUrl: apiBaseUrl.trim(),
        printerWidthMm,
        printerMode,
        printerName: printerName.trim() || null,
        backupFrequencyHours: Math.max(1, Number(backupFreq) || 24),
      });
      onDeviceConfigUpdated(updated);
      setNotice('Terminal printer and sync settings saved.');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleImportMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !menuJsonText.trim()) return;
    setMenuBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await ipc.importLocalMenuJson(menuJsonText);
      setNotice(
        `Imported ${res.importedCategories} categories and ${res.importedProducts} products.`,
      );
      setMenuJsonText('');
      onCatalogUpdated();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleExportMenu = async () => {
    if (!isAdmin) return;
    setMenuBusy(true);
    setError(null);
    try {
      const jsonStr = await ipc.exportLocalMenuJson();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bangin-menu-v${syncStatus?.localMenuVersion ?? 1}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Menu catalog exported as JSON.');
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setMenuBusy(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setMenuJsonText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleCreateBackup = async () => {
    if (!isAdmin) return;
    setBackupBusy(true);
    setError(null);
    setNotice(null);
    try {
      const rec = await ipc.createBackup();
      setBackups((prev) => [rec, ...prev]);
      setNotice(`Backup created and verified (SHA-256 ${rec.sha256.slice(0, 12)}...).`);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !restoreTarget) return;
    setBackupBusy(true);
    setError(null);
    try {
      const res = await ipc.restoreBackup({
        backupId: restoreTarget.id,
        adminUsername: restoreAdminUser.trim(),
        adminPassword: restoreAdminPass,
      });
      setRestoreTarget(null);
      setRestoreAdminPass('');
      setNotice(res.message || 'Database backup restored cleanly.');
      onCatalogUpdated();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const fieldClass =
    'mt-1 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none';

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[#111827] p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#F2F5FC]">
            {isAdmin
              ? 'Terminal Settings, Sync & Recovery'
              : 'Sync Diagnostics & Terminal Info'}
          </h1>
          <p className="text-xs text-[#8295C1]">
            {isAdmin
              ? 'Configure thermal printing, auto-sync queue, backups, and offline catalog import/export'
              : 'Read-only terminal diagnostics and manual sync trigger'}
          </p>
        </div>
        <StatusPill
          label={isAdmin ? 'ADMIN ACCESS' : 'CASHIER READ-ONLY'}
          tone={isAdmin ? 'warning' : 'info'}
        />
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm font-medium text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Sync Diagnostics (Visible to all staff) */}
      <section className="space-y-4 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#F2F5FC]">
              Synchronization Status &amp; Outbox Queue
            </h2>
            <p className="text-xs text-[#8295C1]">
              Offline transactions queue safely in SQLite and sync automatically when online
            </p>
          </div>
          <button
            type="button"
            onClick={onTriggerSync}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#243E8C] px-4 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Connectivity</div>
            <div
              className={`mt-1 font-bold ${
                syncStatus?.isOnline ? 'text-emerald-300' : 'text-[#E7BB58]'
              }`}
            >
              {syncStatus?.isOnline ? 'Online · Auto-Sync' : 'Offline · Reconnecting...'}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Pending Outbox</div>
            <div className="mt-1 text-base font-black tabular-nums text-[#F2F5FC]">
              {syncStatus?.pendingCount ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Failed Events</div>
            <div
              className={`mt-1 text-base font-black tabular-nums ${
                (syncStatus?.failedCount ?? 0) > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'
              }`}
            >
              {syncStatus?.failedCount ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Menu Version</div>
            <div className="mt-1 text-base font-black tabular-nums text-[#E7BB58]">
              v{syncStatus?.localMenuVersion ?? 0}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Last Sync</div>
            <div className="mt-1 font-semibold text-[#B8C4D9]">
              {formatDateTime(syncStatus?.lastSyncAt)}
            </div>
          </div>
        </div>

        {syncStatus?.lastError && (
          <div className="rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 px-3 py-2 text-xs text-[#E7BB58]">
            <strong>Last Sync Message:</strong> {syncStatus.lastError}
          </div>
        )}

        {syncStatus && syncStatus.failures.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-rose-500/30">
            <div className="bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-300">
              Dead-Letter Sync Failures ({syncStatus.failures.length})
            </div>
            <div className="divide-y divide-[#344158] bg-[#202B40] text-xs">
              {syncStatus.failures.map((f) => (
                <div key={f.id} className="px-3 py-2">
                  <div className="flex justify-between font-bold text-[#F2F5FC]">
                    <span>{f.errorCode}</span>
                    <span className="text-[#8295C1]">{formatDateTime(f.createdAt)}</span>
                  </div>
                  <div className="text-[#B8C4D9]">{f.errorMessage}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Desktop App Updates */}
      <section className="space-y-3 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="h-4 w-4 text-[#E7BB58]" />
            <div>
              <h2 className="text-sm font-bold text-[#F2F5FC]">PC App Updates</h2>
              <p className="text-xs text-[#8295C1]">
                Checks the server automatically and verifies SHA-256 before launching installers
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={updateBusy}
              onClick={() => void handleCheckUpdates()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#46536A] bg-[#252F43] px-3.5 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#293750] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updateBusy ? 'animate-spin' : ''}`} />
              Check for Updates
            </button>
            {updateInfo?.updateAvailable && (
              <button
                type="button"
                disabled={updateBusy}
                onClick={() => void handleInstallUpdate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E7BB58] px-4 py-2 text-xs font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download &amp; Update v{updateInfo.latestVersion}
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Installed Version</div>
            <div className="mt-1 text-base font-black tabular-nums text-[#F2F5FC]">
              v{updateInfo?.currentVersion ?? desktopVersion}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Latest Available</div>
            <div className="mt-1 text-base font-black tabular-nums text-[#E7BB58]">
              {updateInfo?.latestVersion ? `v${updateInfo.latestVersion}` : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-[#344158] bg-[#202B40] p-3">
            <div className="text-[#8295C1]">Status</div>
            <div className="mt-1 font-bold text-[#B8C4D9]">
              {updateInfo?.updateAvailable ? 'Update Ready' : 'Up to Date'}
            </div>
          </div>
        </div>
        {updateInfo?.releaseNotes && (
          <div className="rounded-lg border border-[#344158] bg-[#202B40] px-3 py-2 text-xs text-[#B8C4D9]">
            <strong className="text-[#F2F5FC]">Release Notes:</strong> {updateInfo.releaseNotes}
          </div>
        )}
      </section>

      {/* Non-admin read-only terminal badge */}
      {!isAdmin && (
        <section className="rounded-2xl border border-[#344158] bg-[#1A2539] p-5 text-xs text-[#B8C4D9]">
          <div className="font-bold text-[#F2F5FC]">Terminal Summary</div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div>Device: {deviceConfig.deviceName ?? 'POS'}</div>
            <div>Code: {deviceConfig.deviceCode ?? '—'}</div>
            <div>Receipt Width: {deviceConfig.printerWidthMm}mm</div>
          </div>
        </section>
      )}

      {/* ADMIN-ONLY SECTIONS */}
      {isAdmin && (
        <>
          {/* Printer & Server Settings */}
          <form
            onSubmit={handleSaveSettings}
            className="space-y-4 rounded-2xl border border-[#344158] bg-[#1A2539] p-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F2F5FC]">
                Printer &amp; Server Configuration
              </h2>
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E7BB58] px-4 py-2 text-xs font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSettings ? 'Saving...' : 'Save System Config'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block text-xs font-semibold text-[#B8C4D9] sm:col-span-2">
                Cloud Backend API URL
                <input
                  type="url"
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  className={fieldClass}
                />
              </label>

              <label className="block text-xs font-semibold text-[#B8C4D9]">
                Thermal Paper Width
                <select
                  value={printerWidthMm}
                  onChange={(e) => setPrinterWidthMm(Number(e.target.value))}
                  className={fieldClass + ' font-semibold'}
                >
                  <option value={58}>58mm Receipt Roll</option>
                  <option value={80}>80mm Receipt Roll</option>
                </select>
              </label>

              <label className="block text-xs font-semibold text-[#B8C4D9]">
                Printer Output Mode
                <select
                  value={printerMode}
                  onChange={(e) => setPrinterMode(e.target.value)}
                  className={fieldClass + ' font-semibold'}
                >
                  <option value="WINDOWS_SPOOLER">Windows Thermal Spooler</option>
                  <option value="FILE">Thermal Output File</option>
                  <option value="PREVIEW">On-Screen Preview Only</option>
                </select>
              </label>

              <label className="block text-xs font-semibold text-[#B8C4D9]">
                Windows Printer Name
                <input
                  type="text"
                  value={printerName}
                  onChange={(e) => setPrinterName(e.target.value)}
                  placeholder="Default thermal printer"
                  className={fieldClass}
                />
              </label>

              <label className="block text-xs font-semibold text-[#B8C4D9]">
                Auto Backup Interval (Hours)
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={backupFreq}
                  onChange={(e) => setBackupFreq(e.target.value)}
                  className={fieldClass + ' tabular-nums'}
                />
              </label>
            </div>
          </form>

          {/* Menu JSON Import / Export (Admin-Only) */}
          <section className="space-y-3 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#F2F5FC]">
                  Local Menu Catalog Import / Export (Admin Only)
                </h2>
                <p className="text-xs text-[#8295C1]">
                  Import or export dynamic menu categories, items, variants, and GST categories as JSON
                </p>
              </div>
              <button
                type="button"
                disabled={menuBusy}
                onClick={handleExportMenu}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#46536A] bg-[#252F43] px-3.5 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#293750]"
              >
                <Download className="h-3.5 w-3.5" />
                Export Menu JSON
              </button>
            </div>

            <form onSubmit={handleImportMenu} className="space-y-3">
              <div className="flex items-center gap-3">
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileUpload}
                  className="text-xs text-[#B8C4D9] file:mr-3 file:rounded-lg file:border-0 file:bg-[#243E8C] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#F2F5FC] hover:file:bg-[#2E4FA8]"
                />
              </div>
              <textarea
                rows={4}
                value={menuJsonText}
                onChange={(e) => setMenuJsonText(e.target.value)}
                placeholder='Paste Menu JSON payload here (e.g. { "categories": [...], "products": [...] })'
                className="w-full rounded-xl border border-[#46536A] bg-[#293750] p-3 font-mono text-xs text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              />
              <button
                type="submit"
                disabled={menuBusy || !menuJsonText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#243E8C] px-4 py-2 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8] disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {menuBusy ? 'Importing...' : 'Import Local Menu JSON'}
              </button>
            </form>
          </section>

          {/* Local Backup & Restore (Admin-Only) */}
          <section className="space-y-3 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-[#E7BB58]" />
                <h2 className="text-sm font-bold text-[#F2F5FC]">
                  Local SQLite Backups &amp; Recovery
                </h2>
              </div>
              <button
                type="button"
                disabled={backupBusy}
                onClick={handleCreateBackup}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E7BB58] px-4 py-2 text-xs font-bold text-[#0B1220] transition hover:bg-[#F0C96E] disabled:opacity-60"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {backupBusy ? 'Creating...' : 'Create Verified Backup'}
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#344158]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#344158] bg-[#202B40] font-bold text-[#8295C1]">
                  <tr>
                    <th className="px-3 py-2">Created</th>
                    <th className="px-3 py-2">Path</th>
                    <th className="px-3 py-2">SHA-256</th>
                    <th className="px-3 py-2 text-right">Size</th>
                    <th className="px-3 py-2">Integrity</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#344158]">
                  {backups.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-[#8295C1]">
                        No backups created yet.
                      </td>
                    </tr>
                  ) : (
                    backups.map((b) => (
                      <tr key={b.id} className="hover:bg-[#202B40]">
                        <td className="px-3 py-2 text-[#B8C4D9]">
                          {formatDateTime(b.createdAt)}
                        </td>
                        <td className="max-w-[220px] truncate px-3 py-2 font-mono text-[11px] text-[#F2F5FC]">
                          {b.filePath}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#8295C1]">
                          {b.sha256.slice(0, 12)}…
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#B8C4D9]">
                          {Math.round(b.sizeBytes / 1024)} KB
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill
                            label={b.verifiedOk ? 'VERIFIED' : 'FAILED'}
                            tone={b.verifiedOk ? 'success' : 'danger'}
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setRestoreTarget(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1 text-xs font-bold text-[#F2F5FC] transition hover:border-[#E7BB58] hover:text-[#E7BB58]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Local Audit Logs (Admin-Only) */}
          <section className="space-y-3 rounded-2xl border border-[#344158] bg-[#1A2539] p-5">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-[#B8C4D9]" />
              <h2 className="text-sm font-bold text-[#F2F5FC]">
                Append-Only Local Audit Trail (Latest 50)
              </h2>
            </div>
            <div className="max-h-60 overflow-y-auto rounded-xl border border-[#344158]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[#344158] bg-[#202B40] font-bold text-[#8295C1]">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Table / ID</th>
                    <th className="px-3 py-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#344158]">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-[#8295C1]">
                        No local audit logs yet.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#202B40]">
                        <td className="px-3 py-2 text-[#8295C1]">
                          {formatDateTime(log.occurredAt)}
                        </td>
                        <td className="px-3 py-2 font-bold text-[#B8C4D9]">
                          {log.userRole}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] font-bold text-[#F2F5FC]">
                          {log.action}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#8295C1]">
                          {log.affectedTable} · {log.affectedId.slice(0, 8)}
                        </td>
                        <td className="px-3 py-2 text-[#B8C4D9]">
                          {log.reason ?? '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Restore Backup Modal */}
      <Modal
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        title="Restore Database Backup"
        subtitle={restoreTarget ? `File: ${restoreTarget.filePath}` : undefined}
      >
        <form onSubmit={handleRestoreBackup} className="space-y-4">
          <p className="text-xs text-[#B8C4D9]">
            Restoring replaces the active SQLite database with the selected verified snapshot.
            Verify Administrator credentials before proceeding.
          </p>
          <AdminCredentialsFields
            username={restoreAdminUser}
            password={restoreAdminPass}
            onUsernameChange={setRestoreAdminUser}
            onPasswordChange={setRestoreAdminPass}
            heading="Administrator Confirmation"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRestoreTarget(null)}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={backupBusy}
              className="rounded-xl bg-[#E7BB58] px-5 py-2 text-sm font-bold text-[#0B1220] hover:bg-[#F0C96E]"
            >
              {backupBusy ? 'Restoring...' : 'Confirm Restore'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
