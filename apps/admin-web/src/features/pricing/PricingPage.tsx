import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { BadgeIndianRupee, CheckCircle2, Clock, RefreshCw } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { PriceAckBadge, StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, formatRelativeSyncAge, parseRupeesToPaise } from '../../lib/format';
import type { PriceHistoryItem, SyncMenuPayload } from '../../lib/types';

type EntityType = 'PRODUCT' | 'VARIANT' | 'ADDON' | 'COMBO';

export function PricingPage() {
  const [history, setHistory] = useState<PriceHistoryItem[]>([]);
  const [snapshot, setSnapshot] = useState<SyncMenuPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [entityType, setEntityType] = useState<EntityType>('PRODUCT');
  const [entityId, setEntityId] = useState('');
  const [newPriceRupees, setNewPriceRupees] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'IMMEDIATE' | 'SCHEDULED'>('IMMEDIATE');
  const [scheduledFor, setScheduledFor] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hist, snap] = await Promise.all([api.pricing.history(), api.products.snapshot()]);
      setHistory(hist);
      setSnapshot(snap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load pricing history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const entityOptions = useMemo(() => {
    if (!snapshot) return [] as Array<{ id: string; label: string; currentPaise: number }>;
    if (entityType === 'PRODUCT') {
      return snapshot.products.map((p) => ({
        id: p.id,
        label: p.name,
        currentPaise: p.basePricePaise,
      }));
    }
    if (entityType === 'VARIANT') {
      const out: Array<{ id: string; label: string; currentPaise: number }> = [];
      for (const p of snapshot.products) {
        for (const v of p.variants) {
          out.push({
            id: v.id,
            label: `${p.name} (${v.name})`,
            currentPaise: v.pricePaise,
          });
        }
      }
      return out;
    }
    if (entityType === 'ADDON') {
      return snapshot.addons.map((a) => ({
        id: a.id,
        label: `${a.name} (${a.addonType})`,
        currentPaise: a.pricePaise,
      }));
    }
    return snapshot.combos.map((c) => {
      const prod = snapshot.products.find((p) => p.id === c.productId);
      return {
        id: c.id,
        label: prod ? `${prod.name} (Combo Bundle)` : c.id,
        currentPaise: c.bundlePricePaise,
      };
    });
  }, [snapshot, entityType]);

  function openPriceModal() {
    setEntityType('PRODUCT');
    const first = snapshot?.products[0];
    setEntityId(first?.id ?? '');
    setNewPriceRupees(first ? (first.basePricePaise / 100).toFixed(2) : '');
    setReason('');
    setMode('IMMEDIATE');
    setScheduledFor('');
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!entityId) {
      setFormError('Select a menu item to update.');
      return;
    }
    let newPricePaise: number;
    try {
      newPricePaise = parseRupeesToPaise(newPriceRupees);
    } catch {
      setFormError('Enter a valid rupee price (e.g. 210.00).');
      return;
    }
    if (newPricePaise < 0) {
      setFormError('Price cannot be negative.');
      return;
    }
    if (reason.trim().length < 2) {
      setFormError('Provide an audit reason for this price change.');
      return;
    }
    if (mode === 'SCHEDULED' && !scheduledFor) {
      setFormError('Choose a future date/time for scheduled activation.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'SCHEDULED') {
        const iso = new Date(scheduledFor).toISOString();
        await api.pricing.schedule({
          entityType,
          entityId,
          newPricePaise,
          reason: reason.trim(),
          scheduledFor: iso,
        });
        setNotice(`Scheduled price change for ${formatDateTime(iso)}.`);
      } else {
        const res = await api.pricing.change({
          entityType,
          entityId,
          newPricePaise,
          reason: reason.trim(),
        });
        setNotice(
          `Applied price update (Menu v${res.menuVersion}). Shop sync status remains PENDING_SHOP_SYNC until POS terminals acknowledge.`,
        );
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to update price.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Pricing & Shop Sync Acknowledgement"
        description="Immediate and scheduled price governance. Shop synchronization badges reflect actual terminal ack versions — never assumed synced."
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
              onClick={openPriceModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E7BB58] px-3.5 py-2 text-xs font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              <BadgeIndianRupee className="h-3.5 w-3.5" />
              Update / Schedule Price
            </button>
          </div>
        }
      />

      {notice && (
        <div className="mb-4 rounded-xl border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-4 py-2.5 text-xs font-medium text-[#E7BB58]">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading price change history and device sync state..." />
      ) : history.length === 0 ? (
        <EmptyState
          title="No price changes logged"
          description="Price updates are audited with old/new values, menu version, and per-terminal acknowledgement status."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
                <tr>
                  <th className="px-4 py-3">Item &amp; Type</th>
                  <th className="px-4 py-3 text-right">Old → New Price</th>
                  <th className="px-4 py-3">Menu Ver.</th>
                  <th className="px-4 py-3">Lifecycle</th>
                  <th className="px-4 py-3">Shop Sync Status</th>
                  <th className="px-4 py-3">Per-Device Acknowledgements</th>
                  <th className="px-4 py-3">Reason &amp; Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#344158] text-xs">
                {history.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-[#202B40]">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#F2F5FC]">{row.entityNameSnapshot}</div>
                      <div className="text-[11px] text-[#8295C1]">{row.entityType}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="text-[#8295C1] line-through">
                        <MoneyText paise={row.oldPricePaise} />
                      </div>
                      <div className="font-semibold text-[#E7BB58]">
                        <MoneyText paise={row.newPricePaise} />
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#B8C4D9]">
                      {row.menuVersion !== null ? `v${row.menuVersion}` : 'Pending'}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill tone={row.status === 'APPLIED' ? 'emerald' : 'sky'}>
                        {row.status}
                      </StatusPill>
                      {row.scheduledFor && (
                        <div className="mt-1 text-[11px] text-[#8295C1]">
                          For: {formatDateTime(row.scheduledFor)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <PriceAckBadge summary={row.syncSummary} />
                    </td>
                    <td className="px-4 py-3">
                      {row.deviceStatuses.length === 0 ? (
                        <span className="text-[#8295C1]">No active terminals</span>
                      ) : (
                        <div className="space-y-1">
                          {row.deviceStatuses.map((ds) => (
                            <div
                              key={ds.deviceId}
                              className="flex items-center gap-1.5 text-[11px]"
                            >
                              {ds.acknowledged ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Clock className="h-3.5 w-3.5 text-[#E7BB58]" />
                              )}
                              <span className="font-medium text-[#F2F5FC]">
                                {ds.deviceName} ({ds.deviceCode})
                              </span>
                              <span className="text-[#8295C1]">
                                · v{ds.deviceMenuVersion} ·{' '}
                                {ds.acknowledged ? 'Ack' : 'Pending Sync'} (
                                {formatRelativeSyncAge(ds.lastSyncAt)})
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[#F2F5FC]">{row.reason}</div>
                      <div className="mt-0.5 text-[11px] text-[#8295C1]">
                        {formatDateTime(row.appliedAt ?? row.createdAt)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Admin Price Change"
        subtitle="Creates an audited price_history record, bumps menu_versions, and queues PRICE_SYNC."
      >
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {formError && <ErrorAlert message={formError} />}

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Entity Type</label>
            <select
              value={entityType}
              onChange={(e) => {
                const nextType = e.target.value as EntityType;
                setEntityType(nextType);
                setEntityId('');
                setNewPriceRupees('');
              }}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
            >
              <option value="PRODUCT">Product</option>
              <option value="VARIANT">Product Variant</option>
              <option value="ADDON">Add-on / Dip</option>
              <option value="COMBO">Combo Bundle</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Target Item</label>
            <select
              value={entityId}
              onChange={(e) => {
                const id = e.target.value;
                setEntityId(id);
                const found = entityOptions.find((o) => o.id === id);
                if (found) setNewPriceRupees((found.currentPaise / 100).toFixed(2));
              }}
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              required
            >
              <option value="">Select item...</option>
              {entityOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label} — Current ₹{(o.currentPaise / 100).toFixed(2)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">New Price (INR)</label>
            <input
              type="text"
              value={newPriceRupees}
              onChange={(e) => setNewPriceRupees(e.target.value)}
              placeholder="200.00"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] tabular-nums focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Effective Timing</label>
            <div className="flex gap-3 text-[#F2F5FC]">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="priceMode"
                  checked={mode === 'IMMEDIATE'}
                  onChange={() => setMode('IMMEDIATE')}
                />
                Immediate
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="priceMode"
                  checked={mode === 'SCHEDULED'}
                  onChange={() => setMode('SCHEDULED')}
                />
                Scheduled (`scheduledFor`)
              </label>
            </div>
          </div>

          {mode === 'SCHEDULED' && (
            <div>
              <label className="mb-1 block font-semibold text-[#B8C4D9]">
                Scheduled Activation Date &amp; Time
              </label>
              <input
                type="datetime-local"
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
                required
              />
            </div>
          )}

          <div>
            <label className="mb-1 block font-semibold text-[#B8C4D9]">Reason</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Supplier poultry cost revision"
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-[#46536A] bg-[#252F43] px-4 py-2 font-semibold text-[#F2F5FC] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#E7BB58] px-4 py-2 font-semibold text-[#0B1220] hover:bg-[#ECC66E]"
            >
              {submitting
                ? 'Submitting...'
                : mode === 'SCHEDULED'
                  ? 'Schedule Price Change'
                  : 'Apply Price Change'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
