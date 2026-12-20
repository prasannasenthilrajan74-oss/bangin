import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { HardDriveDownload, Plus, Receipt, Save, UploadCloud } from 'lucide-react';
import { ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type {
  ApplicationUpdateRecord,
  BackupPolicyResponse,
  BranchSettingsRecord,
} from '../../lib/types';

type SettingsTab = 'shop' | 'backups' | 'updates';

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>('shop');
  const [branch, setBranch] = useState<BranchSettingsRecord | null>(null);
  const [updates, setUpdates] = useState<ApplicationUpdateRecord[]>([]);
  const [backupPolicy, setBackupPolicy] = useState<BackupPolicyResponse | null>(null);
  const [showAdvancedBackup, setShowAdvancedBackup] = useState(false);

  // Branch form
  const [brandName, setBrandName] = useState('');
  const [shopName, setShopName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [gstin, setGstin] = useState('');
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  // Desktop App Update modal
  const [publishOpen, setPublishOpen] = useState(false);
  const [version, setVersion] = useState('');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [sha256, setSha256] = useState('');
  const [signature, setSignature] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [isMandatory, setIsMandatory] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingBranch, setSavingBranch] = useState(false);
  const [publishingUpdate, setPublishingUpdate] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [br, upds, bak] = await Promise.all([
        api.settings.getBranch(),
        api.settings.listUpdates(),
        api.settings.backupPolicy(),
      ]);
      setBranch(br);
      setBrandName(br.brandName);
      setShopName(br.name);
      setAddress(br.address);
      setPhone(br.phone);
      setStateCode(br.stateCode);
      setGstin(br.gstin ?? '');
      setReceiptHeader(br.receiptHeader ?? '');
      setReceiptFooter(br.receiptFooter ?? '');
      setUpdates(upds);
      setBackupPolicy(bak);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSaveBranch(e: FormEvent) {
    e.preventDefault();
    setSavingBranch(true);
    setError(null);
    try {
      const res = await api.settings.updateBranch({
        brandName: brandName.trim(),
        name: shopName.trim(),
        address: address.trim(),
        phone: phone.trim(),
        stateCode: stateCode.trim(),
        gstin: gstin.trim() || null,
        receiptHeader: receiptHeader.trim() || null,
        receiptFooter: receiptFooter.trim() || null,
      });
      setBranch(res.branch);
      setNotice(`Shop & receipt profile saved (Menu v${res.menuVersion} queued for POS sync).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update branch settings.');
    } finally {
      setSavingBranch(false);
    }
  }

  async function handlePublishUpdate(e: FormEvent) {
    e.preventDefault();
    setPublishingUpdate(true);
    setError(null);
    try {
      await api.settings.publishUpdate({
        version: version.trim(),
        downloadUrl: downloadUrl.trim(),
        sha256: sha256.trim(),
        signature: signature.trim(),
        releaseNotes: releaseNotes.trim(),
        isMandatory,
      });
      setVersion('');
      setDownloadUrl('');
      setSha256('');
      setSignature('');
      setReleaseNotes('');
      setIsMandatory(false);
      setPublishOpen(false);
      setNotice('Published signed desktop app update release.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to publish app update.');
    } finally {
      setPublishingUpdate(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Manage shop identity, receipt formatting, backup retention, and desktop releases."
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

      <div className="mb-5 inline-flex rounded-lg border border-[#344158] bg-[#1A2539] p-1 text-xs font-semibold">
        {(
          [
            ['shop', 'Shop & Receipt'],
            ['backups', 'Backups'],
            ['updates', `Desktop Updates (${updates.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-md px-3.5 py-1.5 transition-colors ${
              tab === id
                ? 'bg-[#243E8C] text-[#F2F5FC]'
                : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && !branch ? (
        <LoadingState label="Loading branch configuration..." />
      ) : (
        <>
          {tab === 'shop' && (
            <div className="grid gap-6 xl:grid-cols-3">
              <form
                onSubmit={handleSaveBranch}
                className="rounded-xl border border-[#344158] bg-[#1A2539] p-5 text-xs xl:col-span-2"
              >
                <div className="mb-4 flex items-center justify-between border-b border-[#344158] pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F5FC]">
                      Brand, Shop &amp; Receipt Profile
                    </h2>
                    <p className="text-[#8295C1]">
                      Invoice Prefix Code:{' '}
                      <span className="font-mono font-semibold text-[#E7BB58]">
                        {branch?.branchCode}
                      </span>
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingBranch}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E] disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingBranch ? 'Saving...' : 'Save & Push to POS'}
                  </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Brand Name</label>
                    <input
                      type="text"
                      value={brandName}
                      onChange={(e) => setBrandName(e.target.value)}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Shop Name</label>
                    <input
                      type="text"
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Phone</label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">
                      GST State Code (2-digit)
                    </label>
                    <input
                      type="text"
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value)}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">GSTIN</label>
                    <input
                      type="text"
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value)}
                      placeholder="Optional until registered"
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Shop Address</label>
                    <textarea
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      rows={2}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Receipt Header</label>
                    <textarea
                      value={receiptHeader}
                      onChange={(e) => setReceiptHeader(e.target.value)}
                      rows={2}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-semibold text-[#B8C4D9]">Receipt Footer</label>
                    <textarea
                      value={receiptFooter}
                      onChange={(e) => setReceiptFooter(e.target.value)}
                      rows={2}
                      className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                    />
                  </div>
                </div>
              </form>

              {/* Live Thermal Receipt Preview (paper stays white/black inside dark #0B1220 frame) */}
              <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5">
                <div className="mb-3 flex items-center gap-2 border-b border-[#344158] pb-3">
                  <Receipt className="h-4 w-4 text-[#E7BB58]" />
                  <h2 className="text-sm font-semibold text-[#F2F5FC]">Live Receipt Preview</h2>
                </div>
                <div className="rounded-lg border border-[#344158] bg-[#0B1220] p-4">
                  <div className="mx-auto max-w-[280px] rounded-md border border-dashed border-neutral-400 bg-white p-4 font-mono text-[11px] leading-relaxed text-black shadow-lg">
                    <div className="text-center">
                      <div className="text-sm font-bold">{brandName || "Bangin'"}</div>
                      <div>{shopName || 'Main Shop'}</div>
                      {receiptHeader && <div className="mt-1 text-neutral-700">{receiptHeader}</div>}
                      <div className="mt-1 text-neutral-700">{address || 'Shop Address'}</div>
                      {phone && <div>Ph: {phone}</div>}
                      {gstin && <div>GSTIN: {gstin}</div>}
                    </div>
                    <div className="my-2 border-t border-dashed border-neutral-500" />
                    <div className="flex justify-between">
                      <span>Inv: {branch?.branchCode ?? 'S'}1/2627/000001</span>
                      <span>Cashier</span>
                    </div>
                    <div className="my-2 border-t border-dashed border-neutral-500" />
                    <div className="flex justify-between">
                      <span>Sample Item x1</span>
                      <span>₹180.00</span>
                    </div>
                    <div className="my-2 border-t border-dashed border-neutral-500" />
                    <div className="flex justify-between font-bold">
                      <span>GRAND TOTAL</span>
                      <span>₹180.00</span>
                    </div>
                    <div className="mt-3 text-center text-neutral-700">
                      {receiptFooter || 'Thank you for visiting!'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'backups' && backupPolicy && (
            <div className="max-w-2xl rounded-xl border border-[#344158] bg-[#1A2539] p-5 text-xs">
              <div className="mb-4 flex items-center gap-2 border-b border-[#344158] pb-3">
                <HardDriveDownload className="h-4 w-4 text-[#E7BB58]" />
                <h2 className="text-sm font-semibold text-[#F2F5FC]">Backup Retention Policy</h2>
              </div>
              <dl className="space-y-3">
                <div className="flex justify-between border-b border-[#344158] pb-2">
                  <dt className="text-[#8295C1]">Retention Period</dt>
                  <dd className="tabular-nums font-semibold text-[#F2F5FC]">
                    {backupPolicy.retentionDays} days
                  </dd>
                </div>
                <div className="flex justify-between border-b border-[#344158] pb-2">
                  <dt className="text-[#8295C1]">Storage Backend</dt>
                  <dd className="font-semibold uppercase text-[#E7BB58]">
                    {backupPolicy.storageDriver}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={() => setShowAdvancedBackup((v) => !v)}
                className="mt-4 text-xs font-semibold text-[#E7BB58] hover:underline"
              >
                {showAdvancedBackup ? 'Hide server path details' : 'Show server path details'}
              </button>

              {showAdvancedBackup && (
                <dl className="mt-3 space-y-2 rounded-lg border border-[#344158] bg-[#0B1220] p-3 font-mono text-[11px] text-[#B8C4D9]">
                  <div>
                    <dt className="text-[#8295C1]">Backup Directory</dt>
                    <dd>{backupPolicy.backupDir}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8295C1]">Backup Script</dt>
                    <dd>{backupPolicy.pgBackupScript}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8295C1]">Restore Script</dt>
                    <dd>{backupPolicy.pgRestoreScript}</dd>
                  </div>
                </dl>
              )}
            </div>
          )}

          {tab === 'updates' && (
            <div className="rounded-xl border border-[#344158] bg-[#1A2539] p-5 text-xs">
              <div className="mb-4 flex flex-col gap-2 border-b border-[#344158] pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <UploadCloud className="h-4 w-4 text-[#E7BB58]" />
                  <h2 className="text-sm font-semibold text-[#F2F5FC]">
                    Published Desktop Releases ({updates.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setPublishOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Publish Release
                </button>
              </div>
              {updates.length === 0 ? (
                <p className="py-6 text-center text-[#8295C1]">
                  No desktop app updates published yet.
                </p>
              ) : (
                <div className="divide-y divide-[#344158]">
                  {updates.map((u) => (
                    <div key={u.id} className="py-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#F2F5FC]">
                            v{u.version}
                          </span>
                          {u.isMandatory && <StatusPill tone="rose">Mandatory</StatusPill>}
                        </div>
                        <span className="text-[#8295C1]">{formatDateTime(u.publishedAt)}</span>
                      </div>
                      <div className="mt-1 text-[#B8C4D9]">{u.releaseNotes}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Publish Signed Desktop Update"
      >
        <form onSubmit={handlePublishUpdate} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Version</label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0.1"
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">Download URL</label>
              <input
                type="url"
                value={downloadUrl}
                onChange={(e) => setDownloadUrl(e.target.value)}
                placeholder="https://releases.example.com/bangin-pos-1.0.1.msi"
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">SHA-256 Checksum</label>
            <input
              type="text"
              value={sha256}
              onChange={(e) => setSha256(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Signature</label>
            <input
              type="text"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 font-mono text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Release Notes</label>
            <textarea
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              rows={2}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>
          <div className="flex items-center justify-between pt-2">
            <label className="flex items-center gap-2 font-medium text-[#B8C4D9]">
              <input
                type="checkbox"
                checked={isMandatory}
                onChange={(e) => setIsMandatory(e.target.checked)}
              />
              Mandatory update
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPublishOpen(false)}
                className="rounded-lg border border-[#46536A] bg-[#252F43] px-3.5 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={publishingUpdate}
                className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
              >
                {publishingUpdate ? 'Publishing...' : 'Publish Release'}
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
