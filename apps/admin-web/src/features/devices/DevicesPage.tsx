import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RemoteCommandType } from '@bangin/shared-contracts';
import {
  Copy,
  KeyRound,
  MonitorSmartphone,
  RefreshCw,
  Send,
  ShieldOff,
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

export function DevicesPage() {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      setError(err instanceof ApiError ? err.message : 'Failed to load POS devices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
          notes: cmdNote.trim() || `Admin initiated ${cmdType}`,
          issuedAt: new Date().toISOString(),
        },
      });
      setNotice(`Queued ${cmdType} command for ${cmdTarget.deviceName} (${cmdTarget.deviceCode}).`);
      setCmdTarget(null);
      setCmdNote('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send remote command.');
    } finally {
      setSendingCmd(false);
    }
  }

  async function handleQuickCommand(dev: DeviceRecord, commandType: RemoteCommandType) {
    setError(null);
    try {
      await api.devices.sendCommand(dev.id, {
        commandType,
        payload: { triggeredByAdmin: true, issuedAt: new Date().toISOString() },
      });
      setNotice(`Queued ${commandType} for ${dev.deviceName}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to send ${commandType}.`);
    }
  }

  async function handleRevoke(e: FormEvent) {
    e.preventDefault();
    if (!revokeTarget) return;
    setRevoking(true);
    setError(null);
    try {
      await api.devices.deactivate(revokeTarget.id, revokeReason.trim());
      setNotice(`Device ${revokeTarget.deviceName} (${revokeTarget.deviceCode}) has been revoked.`);
      setRevokeTarget(null);
      setRevokeReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to deactivate device.');
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="POS Devices & Terminal Enrollment"
        description="Generate 1-time enrollment codes, monitor terminal heartbeats, backups, and menu versions, push remote commands, or revoke lost devices."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-2 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-2 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Generate Enrollment Code
            </button>
          </div>
        }
      />

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading enrolled POS terminals..." />
      ) : devices.length === 0 ? (
        <EmptyState
          title="No POS terminals enrolled"
          description="Generate a 1-time enrollment code and enter it into the Windows Tauri POS terminal to pair."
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
            return (
              <div
                key={dev.id}
                className="rounded-xl border border-[#344158] bg-[#1A2539] p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="rounded-lg border border-[#46536A] bg-[#202B40] p-2.5 text-[#E7BB58]">
                      <MonitorSmartphone className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[#F2F5FC]">
                          {dev.deviceName}
                        </h2>
                        <span className="rounded border border-[#46536A] bg-[#202B40] px-2 py-0.5 font-mono text-xs font-bold text-[#B8C4D9]">
                          Code: {dev.deviceCode}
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
                          {dev.status}
                        </StatusPill>
                        {dev.status === 'ACTIVE' && <SyncStatusBadge state={syncHealth} />}
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-[#8295C1] sm:grid-cols-4">
                        <div>
                          App Version:{' '}
                          <span className="font-mono font-semibold text-[#F2F5FC]">
                            v{dev.appVersion}
                          </span>
                        </div>
                        <div>
                          Menu Version:{' '}
                          <span className="font-mono font-semibold text-[#F2F5FC]">
                            v{dev.lastMenuVersion}
                          </span>
                        </div>
                        <div>
                          Last Heartbeat:{' '}
                          <span className="font-medium text-[#B8C4D9]">
                            {formatRelativeSyncAge(dev.lastHeartbeatAt)}
                          </span>
                        </div>
                        <div>
                          Last Sync:{' '}
                          <span className="font-medium text-[#B8C4D9]">
                            {formatRelativeSyncAge(dev.lastSyncAt)}
                          </span>
                        </div>
                        <div>
                          Pending Uploads:{' '}
                          <span className="tabular-nums font-semibold text-[#F2F5FC]">
                            {dev.pendingUploadCount}
                          </span>
                        </div>
                        <div>
                          Failed Uploads:{' '}
                          <span
                            className={`tabular-nums font-semibold ${
                              dev.failedUploadCount > 0 ? 'text-rose-300' : 'text-[#F2F5FC]'
                            }`}
                          >
                            {dev.failedUploadCount}
                          </span>
                        </div>
                        <div>
                          Last Backup:{' '}
                          <span className="font-medium text-[#B8C4D9]">
                            {dev.lastBackupAt ? formatDateTime(dev.lastBackupAt) : 'None yet'}
                          </span>
                        </div>
                        <div>
                          SQLite Integrity:{' '}
                          <span
                            className={`font-semibold ${
                              dev.dbIntegrityOk ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {dev.dbIntegrityOk ? 'OK' : 'CHECK FAILED'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {dev.status === 'ACTIVE' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleQuickCommand(dev, RemoteCommandType.MENU_SYNC)}
                        className="rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                      >
                        MENU_SYNC
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleQuickCommand(dev, RemoteCommandType.CONFIG_UPDATE)
                        }
                        className="rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                      >
                        CONFIG_UPDATE
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleQuickCommand(dev, RemoteCommandType.APP_UPDATE_NOTIFY)
                        }
                        className="rounded-lg border border-[#46536A] bg-[#252F43] px-2.5 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#293750]"
                      >
                        APP_UPDATE_NOTIFY
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCmdTarget(dev);
                          setCmdType(RemoteCommandType.MENU_SYNC);
                          setCmdNote('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#46536A] bg-[#243E8C] px-2.5 py-1.5 text-xs font-semibold text-[#F2F5FC] hover:bg-[#2E4FA8]"
                      >
                        <Send className="h-3 w-3" />
                        Command
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRevokeTarget(dev);
                          setRevokeReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
                      >
                        <ShieldOff className="h-3 w-3" />
                        Revoke
                      </button>
                    </div>
                  )}
                </div>

                {dev.recentCommands.length > 0 && (
                  <div className="mt-4 border-t border-[#344158] pt-3">
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8295C1]">
                      Recent Remote Commands
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {dev.recentCommands.slice(0, 5).map((cmd) => (
                        <div
                          key={cmd.id}
                          className="rounded-md border border-[#344158] bg-[#202B40] px-2.5 py-1 text-[11px]"
                        >
                          <span className="font-mono font-semibold text-[#F2F5FC]">
                            {cmd.commandType}
                          </span>{' '}
                          <span className="text-[#8295C1]">·</span>{' '}
                          <span
                            className={
                              cmd.status === 'ACKNOWLEDGED'
                                ? 'font-semibold text-emerald-300'
                                : cmd.status === 'FAILED'
                                  ? 'font-semibold text-rose-300'
                                  : 'font-semibold text-[#E7BB58]'
                            }
                          >
                            {cmd.status}
                          </span>
                        </div>
                      ))}
                    </div>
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
        title="Generate 1-Time POS Enrollment Code"
        subtitle="Codes expire after 24 hours and bind the Windows terminal to this branch."
      >
        {generatedCode ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-4 text-center">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                One-Time Enrollment Code (Device {generatedCode.deviceCode})
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-widest text-[#F2F5FC]">
                {generatedCode.enrollmentCode}
              </div>
              <div className="mt-2 text-emerald-300/90">
                Expires: {formatDateTime(generatedCode.expiresAt)}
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
                Device Code (1-2 alphanumeric chars for GST Rule-46 invoice serials)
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
                {generating ? 'Generating...' : 'Generate Enrollment Code'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Custom Remote Command Modal */}
      <Modal
        open={cmdTarget !== null}
        onClose={() => setCmdTarget(null)}
        title={cmdTarget ? `Send Remote Command — ${cmdTarget.deviceName}` : 'Send Command'}
      >
        <form onSubmit={handleSendCommand} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Command Type</label>
            <select
              value={cmdType}
              onChange={(e) => setCmdType(e.target.value as RemoteCommandType)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            >
              <option value={RemoteCommandType.MENU_SYNC}>MENU_SYNC</option>
              <option value={RemoteCommandType.CONFIG_UPDATE}>CONFIG_UPDATE</option>
              <option value={RemoteCommandType.APP_UPDATE_NOTIFY}>APP_UPDATE_NOTIFY</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Payload Note</label>
            <input
              type="text"
              value={cmdNote}
              onChange={(e) => setCmdNote(e.target.value)}
              placeholder="Optional command instruction"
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
        subtitle="Clears device bearer credentials and queues REVOKE_DEVICE."
      >
        <form onSubmit={handleRevoke} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">
              Revocation Reason (audited)
            </label>
            <textarea
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              rows={3}
              placeholder="Terminal hardware stolen / replaced..."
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
              {revoking ? 'Revoking...' : 'Confirm Revoke Device'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
