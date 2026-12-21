import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RemoteCommandType } from '@bangin/shared-contracts';
import {
  ChevronDown,
  Copy,
  KeyRound,
  MonitorSmartphone,
  RefreshCw,
  Send,
  Settings2,
  ShieldOff,
  Sparkles,
} from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import {
  resolveDeviceSyncState,
  StatusPill,
  SyncStatusBadge,
} from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, formatRelativeSyncAge } from '../../lib/format';
import type { DeviceRecord, EnrollmentCodeResponse } from '../../lib/types';

function commandLabel(commandType: string): string {
  switch (commandType) {
    case 'MENU_SYNC':
      return 'Menu sync';
    case 'PRICE_SYNC':
      return 'Price sync';
    case 'CONFIG_UPDATE':
      return 'Settings push';
    case 'APP_UPDATE_NOTIFY':
      return 'App update notice';
    case 'DEACTIVATE_USER':
      return 'Disable staff login';
    case 'REVOKE_DEVICE':
      return 'Revoke terminal';
    default:
      return commandType
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

function commandStatusMeta(status: string): { label: string; dot: string; text: string } {
  switch (status) {
    case 'ACKNOWLEDGED':
      return { label: 'Received', dot: 'bg-emerald-400', text: 'text-emerald-300' };
    case 'FAILED':
      return { label: 'Failed', dot: 'bg-rose-400', text: 'text-rose-300' };
    case 'SENT':
    case 'DELIVERED':
      return { label: 'Sent', dot: 'bg-sky-400', text: 'text-sky-300' };
    case 'PENDING':
      return { label: 'Pending', dot: 'bg-[#E7BB58]', text: 'text-[#E7BB58]' };
    default:
      return {
        label: status
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (ch) => ch.toUpperCase()),
        dot: 'bg-[#8295C1]',
        text: 'text-[#B8C4D9]',
      };
  }
}

function deviceStatusLabel(status: string): string {
  if (status === 'ACTIVE') return 'Active';
  if (status === 'PENDING') return 'Pending';
  if (status === 'REVOKED' || status === 'DEACTIVATED') return 'Revoked';
  return status
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function DevicesPage() {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openMenuDeviceId, setOpenMenuDeviceId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Generate enrollment code modal
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [deviceCode, setDeviceCode] = useState('1');
  const [generatedCode, setGeneratedCode] = useState<EnrollmentCodeResponse | null>(null);
  const [generating, setGenerating] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  // Send remote command modal
  const [cmdTarget, setCmdTarget] = useState<DeviceRecord | null>(null);
  const [cmdType, setCmdType] = useState<RemoteCommandType>(RemoteCommandType.MENU_SYNC);
  const [cmdNote, setCmdNote] = useState('');
  const [sendingCmd, setSendingCmd] = useState(false);

  // Revoke device modal
  const [revokeTarget, setRevokeTarget] = useState<DeviceRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.devices.list();
      setDevices(list);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load POS terminals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!openMenuDeviceId) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setOpenMenuDeviceId(null);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuDeviceId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openMenuDeviceId]);

  async function handleGenerateCode(e: FormEvent) {
    e.preventDefault();
    setEnrollError(null);
    setGenerating(true);
    try {
      const res = await api.devices.createEnrollmentCode({
        deviceName: deviceName.trim(),
        deviceCode: deviceCode.trim().toUpperCase(),
      });
      setGeneratedCode(res);
      await load();
    } catch (err) {
      setEnrollError(err instanceof ApiError ? err.message : 'Failed to generate enrollment code.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleSendCommand(e: FormEvent) {
    e.preventDefault();
    if (!cmdTarget) return;
    setSendingCmd(true);
    setError(null);
    try {
      await api.devices.sendCommand(cmdTarget.id, {
        commandType: cmdType,
        payload: {
          triggeredByAdmin: true,
          notes: cmdNote.trim() || `Admin initiated ${commandLabel(cmdType)}`,
          issuedAt: new Date().toISOString(),
        },
      });
      setNotice(
        `Queued ${commandLabel(cmdType).toLowerCase()} for ${cmdTarget.deviceName}.`,
      );
      setCmdTarget(null);
      setCmdNote('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to queue remote command.');
    } finally {
      setSendingCmd(false);
    }
  }

  async function handleQuickCommand(dev: DeviceRecord, commandType: RemoteCommandType) {
    setOpenMenuDeviceId(null);
    setError(null);
    try {
      await api.devices.sendCommand(dev.id, {
        commandType,
        payload: { triggeredByAdmin: true, issuedAt: new Date().toISOString() },
      });
      setNotice(`Queued ${commandLabel(commandType).toLowerCase()} for ${dev.deviceName}.`);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : `Failed to queue ${commandLabel(commandType).toLowerCase()}.`,
      );
    }
  }

  async function handleRevoke(e: FormEvent) {
    e.preventDefault();
    if (!revokeTarget) return;
    setRevoking(true);
    setError(null);
    try {
      await api.devices.deactivate(revokeTarget.id, revokeReason.trim());
      setNotice(`Terminal ${revokeTarget.deviceName} has been revoked.`);
      setRevokeTarget(null);
      setRevokeReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke terminal.');
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="POS Terminals"
        description="Pair billing computers, check sync health and SQLite backups, or revoke lost hardware. Menu and settings sync automatically when terminals are online."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-2 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setDeviceName('');
                setDeviceCode(String(devices.length + 1).slice(0, 2));
                setGeneratedCode(null);
                setEnrollError(null);
                setEnrollOpen(true);
              }}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E7BB58] px-3.5 py-2 text-xs font-semibold text-[#0B1220] transition-colors hover:bg-[#ECC66E]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Add Terminal
            </button>
          </div>
        }
      />

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading POS terminals..." />
      ) : devices.length === 0 ? (
        <EmptyState
          title="No POS terminals paired yet"
          description="Generate a 1-time pairing code and enter it inside the Windows Bangin' POS app."
        />
      ) : (
        <div className="space-y-4">
          {devices.map((dev) => {
            const syncHealth = resolveDeviceSyncState({
              status: dev.status,
              isStale: dev.isStale,
              pendingUploadCount: dev.pendingUploadCount,
              failedUploadCount: dev.failedUploadCount,
              lastSyncAt: dev.lastSyncAt,
            });
            const menuOpen = openMenuDeviceId === dev.id;

            return (
              <div
                key={dev.id}
                className="rounded-xl border border-[#344158] bg-[#1A2539] p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-3.5">
                    <div className="shrink-0 rounded-lg border border-[#344158] bg-[#202B40] p-2.5 text-[#E7BB58]">
                      <MonitorSmartphone className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[#F2F5FC]">
                          {dev.deviceName}
                        </h2>
                        <span className="rounded border border-[#344158] bg-[#202B40] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#B8C4D9]">
                          #{dev.deviceCode}
                        </span>
                        <StatusPill
                          tone={
                            dev.status === 'ACTIVE'
                              ? 'emerald'
                              : dev.status === 'PENDING'
                                ? 'amber'
                                : 'rose'
                          }
                        >
                          {deviceStatusLabel(dev.status)}
                        </StatusPill>
                        {dev.status === 'ACTIVE' && <SyncStatusBadge state={syncHealth} />}
                      </div>

                      <dl className="mt-3.5 grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-4">
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">App</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-[#F2F5FC]">
                            v{dev.appVersion}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Menu</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-[#F2F5FC]">
                            v{dev.lastMenuVersion}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Heartbeat</dt>
                          <dd className="mt-0.5 font-medium text-[#B8C4D9]">
                            {formatRelativeSyncAge(dev.lastHeartbeatAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Last Sync</dt>
                          <dd className="mt-0.5 font-medium text-[#B8C4D9]">
                            {formatRelativeSyncAge(dev.lastSyncAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Pending</dt>
                          <dd className="mt-0.5 tabular-nums font-semibold text-[#F2F5FC]">
                            {dev.pendingUploadCount}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Failed</dt>
                          <dd
                            className={`mt-0.5 tabular-nums font-semibold ${
                              dev.failedUploadCount > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'
                            }`}
                          >
                            {dev.failedUploadCount}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">Backup</dt>
                          <dd className="mt-0.5 font-medium text-[#B8C4D9]">
                            {dev.lastBackupAt ? formatDateTime(dev.lastBackupAt) : 'None yet'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[#8295C1]">SQLite</dt>
                          <dd
                            className={`mt-0.5 font-semibold ${
                              dev.dbIntegrityOk ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {dev.dbIntegrityOk ? 'Healthy' : 'Check required'}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>

                  {dev.status === 'ACTIVE' && (
                    <div
                      ref={menuOpen ? menuContainerRef : null}
                      className="relative flex shrink-0 items-center gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => void handleQuickCommand(dev, RemoteCommandType.MENU_SYNC)}
                        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750]"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-[#B8C4D9]" />
                        Sync Menu
                      </button>

                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        onClick={() => setOpenMenuDeviceId(menuOpen ? null : dev.id)}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#46536A] bg-[#202B40] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750]"
                      >
                        More
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-[#8295C1] transition-transform ${
                            menuOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {menuOpen && (
                        <div
                          role="menu"
                          className="absolute top-full right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-xl border border-[#46536A] bg-[#1A2539] py-1 shadow-xl"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() =>
                              void handleQuickCommand(dev, RemoteCommandType.CONFIG_UPDATE)
                            }
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-[#F2F5FC] transition-colors hover:bg-[#252F43]"
                          >
                            <Settings2 className="h-3.5 w-3.5 text-[#8295C1]" />
                            Push Settings
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() =>
                              void handleQuickCommand(dev, RemoteCommandType.APP_UPDATE_NOTIFY)
                            }
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-[#F2F5FC] transition-colors hover:bg-[#252F43]"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-[#E7BB58]" />
                            Notify App Update
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuDeviceId(null);
                              setCmdTarget(dev);
                              setCmdType(RemoteCommandType.MENU_SYNC);
                              setCmdNote('');
                            }}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-[#F2F5FC] transition-colors hover:bg-[#252F43]"
                          >
                            <Send className="h-3.5 w-3.5 text-[#8295C1]" />
                            Custom Command
                          </button>
                          <div className="my-1 border-t border-[#344158]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuDeviceId(null);
                              setRevokeTarget(dev);
                              setRevokeReason('');
                            }}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/15"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Revoke Terminal
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {dev.recentCommands.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#344158] pt-3">
                    <span className="mr-1 text-[11px] font-medium text-[#8295C1]">
                      Recent commands:
                    </span>
                    {dev.recentCommands.slice(0, 3).map((cmd) => {
                      const meta = commandStatusMeta(cmd.status);
                      return (
                        <div
                          key={cmd.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#344158] bg-[#202B40] px-2.5 py-1 text-[11px]"
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          <span className="font-medium text-[#F2F5FC]">
                            {commandLabel(cmd.commandType)}
                          </span>
                          <span className="text-[#46536A]">·</span>
                          <span className={`font-medium ${meta.text}`}>{meta.label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Generate Enrollment Code Modal */}
      <Modal
        open={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        title="Pair a POS Terminal"
        subtitle="Creates a 1-time code valid for 24 hours."
      >
        {generatedCode ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                Pairing Code · Terminal #{generatedCode.deviceCode}
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-widest text-[#F2F5FC]">
                {generatedCode.enrollmentCode}
              </div>
              <div className="mt-2 text-emerald-300/90">
                Expires {formatDateTime(generatedCode.expiresAt)}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(generatedCode.enrollmentCode)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Code
              </button>
              <button
                type="button"
                onClick={() => setEnrollOpen(false)}
                className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleGenerateCode} className="space-y-3 text-xs">
            {enrollError && <ErrorAlert message={enrollError} />}
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Terminal Name</label>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="Main Counter POS"
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">
                Terminal Code (1–2 chars, used in invoice serial numbers)
              </label>
              <input
                type="text"
                maxLength={2}
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value.toUpperCase())}
                placeholder="1"
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEnrollOpen(false)}
                className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generating}
                className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
              >
                {generating ? 'Generating...' : 'Generate Code'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Custom Remote Command Modal */}
      <Modal
        open={cmdTarget !== null}
        onClose={() => setCmdTarget(null)}
        title={cmdTarget ? `Send Command — ${cmdTarget.deviceName}` : 'Send Command'}
        subtitle="Queued for automatic delivery on the terminal's next sync check."
      >
        <form onSubmit={handleSendCommand} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Action</label>
            <select
              value={cmdType}
              onChange={(e) => setCmdType(e.target.value as RemoteCommandType)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            >
              <option value={RemoteCommandType.MENU_SYNC}>Sync Menu</option>
              <option value={RemoteCommandType.CONFIG_UPDATE}>Push Settings</option>
              <option value={RemoteCommandType.APP_UPDATE_NOTIFY}>Notify App Update</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Note (optional)</label>
            <input
              type="text"
              value={cmdNote}
              onChange={(e) => setCmdNote(e.target.value)}
              placeholder="Optional note recorded in audit log"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCmdTarget(null)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sendingCmd}
              className="rounded-lg bg-[#243E8C] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#2E4FA8]"
            >
              {sendingCmd ? 'Queueing...' : 'Queue Command'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Revoke Lost Device Modal */}
      <Modal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title={revokeTarget ? `Revoke Terminal — ${revokeTarget.deviceName}` : 'Revoke Terminal'}
        subtitle="Immediately invalidates terminal sync tokens."
      >
        <form onSubmit={handleRevoke} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">
              Reason (recorded in audit log)
            </label>
            <textarea
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              rows={3}
              placeholder="Terminal replaced or lost..."
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
              minLength={3}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRevokeTarget(null)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={revoking}
              className="rounded-lg border border-rose-500/40 bg-rose-600 px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-rose-500"
            >
              {revoking ? 'Revoking...' : 'Confirm Revoke'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
