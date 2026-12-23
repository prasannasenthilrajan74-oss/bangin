import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  ArrowRightCircle,
  ClipboardList,
  AlertCircle,
  CheckCircle2,
  Ban,
  Printer,
  Package,
} from 'lucide-react';
import { OrderStatus } from '@bangin/shared-contracts';
import { Modal, StatusPill } from '../../components/ui';
import { isLineParcel, stripParcelTag } from '../../lib/cartMath';
import { extractErrorMessage, formatDateTime, formatPaise } from '../../lib/format';
import { ipc, type OrderDto } from '../../lib/ipc';
import { KotModal } from '../billing/KotModal';

const ORDER_STATUS_TONE: Record<
  OrderStatus,
  'neutral' | 'info' | 'success' | 'danger' | 'warning'
> = {
  WAITING: 'warning',
  PAID: 'success',
  COMPLETED: 'success',
  CANCELLED: 'danger',
};

const QUICK_CANCEL_REASONS = [
  'Customer changed mind',
  'Wrong item',
  'Duplicate order',
];

export function OrdersView({
  onResumeOrderInBilling,
  onRefreshTrigger,
}: {
  onResumeOrderInBilling: (order: OrderDto) => void;
  onRefreshTrigger: () => void;
}) {
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cancel confirmation modal (no Admin credentials required)
  const [cancelTarget, setCancelTarget] = useState<OrderDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // KOT reprint modal
  const [kotPreview, setKotPreview] = useState<{
    kotNumber: string;
    orderNumber: string;
    kotText58: string;
    kotText80: string;
  } | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await ipc.listOrders();
      setOrders(list);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const filtered = useMemo(() => {
    if (statusFilter === 'ALL') return orders;
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const handleMarkCompleted = async (order: OrderDto) => {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      await ipc.updateBillingStatus({ orderId: order.id, status: 'COMPLETED' });
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, status: OrderStatus.COMPLETED } : o,
        ),
      );
      setNotice(`Order ${order.orderNumber} marked as Completed.`);
      onRefreshTrigger();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handlePrintKot = async (order: OrderDto) => {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const kot = await ipc.printKot({ orderId: order.id, isReprint: true });
      setKotPreview({
        kotNumber: kot.kotNumber,
        orderNumber: kot.orderNumber,
        kotText58: kot.kotText58,
        kotText80: kot.kotText80,
      });
      setNotice(`KOT ${kot.kotNumber} generated for Order ${order.orderNumber}.`);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancelOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await ipc.cancelOrder({
        orderId: cancelTarget.id,
        reason: cancelReason.trim() || null,
      });
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o)),
      );
      setNotice(`Order ${cancelTarget.orderNumber} cancelled.`);
      setCancelTarget(null);
      setCancelReason('');
      onRefreshTrigger();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[#111827] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#F2F5FC]">Orders</h1>
          <p className="text-xs text-[#8295C1]">
            Track waiting, paid, completed, and cancelled counter orders
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[#344158] bg-[#0B1220] p-1">
            {(['ALL', 'WAITING', 'PAID', 'COMPLETED', 'CANCELLED'] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    statusFilter === st
                      ? 'bg-[#243E8C] text-[#F2F5FC]'
                      : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                  }`}
                >
                  {st}
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#344158] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#46536A] hover:bg-[#293750]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm font-medium text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#46536A] bg-[#1A2539] p-10 text-center">
          <ClipboardList className="mb-2 h-9 w-9 text-[#8295C1]" />
          <div className="text-sm font-bold text-[#F2F5FC]">No Orders Found</div>
          <p className="mt-1 text-xs text-[#8295C1]">
            Save an order as Waiting from the Billing screen or collect payment to create one.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((order) => {
            const isWaiting = order.status === OrderStatus.WAITING;
            const isPaid = order.status === OrderStatus.PAID;

            return (
              <div
                key={order.id}
                className="flex flex-col justify-between rounded-2xl border border-[#344158] bg-[#1A2539] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 border-b border-[#344158] pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-black text-[#F2F5FC]">
                          {order.orderNumber}
                        </span>
                        <StatusPill
                          label={order.orderType.replace('_', '-')}
                          tone="info"
                        />
                      </div>
                      <div className="mt-1 text-[11px] text-[#8295C1]">
                        {formatDateTime(order.createdAt)}
                      </div>
                    </div>

                    <StatusPill
                      label={order.status}
                      tone={ORDER_STATUS_TONE[order.status] ?? 'neutral'}
                    />
                  </div>

                  <div className="my-3 space-y-1.5">
                    {order.items.map((item) => {
                      let addons: Array<{ name: string; pricePaise: number }> = [];
                      try {
                        addons = JSON.parse(item.addonsJson || '[]');
                      } catch {
                        addons = [];
                      }
                      return (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-2 text-xs"
                        >
                          <div>
                            <span className="font-bold text-[#F2F5FC]">
                              {item.quantity}× {item.productName}
                            </span>
                            {item.variantName && (
                              <span className="ml-1 text-[#B8C4D9]">
                                ({item.variantName})
                              </span>
                            )}
                            {addons.length > 0 && (
                              <div className="text-[11px] text-[#8295C1]">
                                + {addons.map((a) => a.name).join(', ')}
                              </div>
                            )}
                            {isLineParcel(item.notes) && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 rounded border border-[#E7BB58]/40 bg-[#E7BB58]/15 px-1 py-0.5 align-middle text-[10px] font-bold text-[#E7BB58]">
                                <Package className="h-2.5 w-2.5" />
                                Parcel
                              </span>
                            )}
                            {stripParcelTag(item.notes) && (
                              <div className="text-[11px] italic text-[#E7BB58]">
                                {stripParcelTag(item.notes)}
                              </div>
                            )}
                          </div>
                          <span className="font-semibold tabular-nums text-[#B8C4D9]">
                            {formatPaise(item.unitPricePaise * item.quantity)}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {order.notes && (
                    <div className="mb-3 rounded-lg border border-[#344158] bg-[#202B40] px-2.5 py-1.5 text-xs text-[#B8C4D9]">
                      <span className="font-semibold text-[#F2F5FC]">Note:</span>{' '}
                      {order.notes}
                    </div>
                  )}
                </div>

                {(isWaiting || isPaid) && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#344158] pt-3">
                    {isWaiting && (
                      <>
                        <button
                          type="button"
                          onClick={() => onResumeOrderInBilling(order)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#E7BB58] px-3 py-2 text-xs font-bold text-[#0B1220] transition hover:bg-[#F0C96E]"
                        >
                          <ArrowRightCircle className="h-3.5 w-3.5" />
                          Bill / Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => void handlePrintKot(order)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#46536A] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#E7BB58] hover:bg-[#293750] disabled:opacity-50"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#E7BB58]" />
                          KOT
                        </button>
                      </>
                    )}

                    {isPaid && (
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => void handleMarkCompleted(order)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Completed
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => {
                        setCancelReason('');
                        setCancelTarget(order);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel Order
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Cancel Order Confirmation Modal (No Admin credentials required) */}
      <Modal
        open={Boolean(cancelTarget)}
        onClose={cancelling ? () => undefined : () => setCancelTarget(null)}
        title={`Cancel Order ${cancelTarget?.orderNumber ?? ''}`}
        subtitle="No admin approval required — action will be recorded in the order log"
      >
        <form onSubmit={handleConfirmCancelOrder} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              Cancellation Reason (Optional)
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Enter reason or choose a quick chip below"
                className="mt-1.5 w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-sm text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {QUICK_CANCEL_REASONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setCancelReason(chip)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    cancelReason === chip
                      ? 'border-[#E7BB58]/50 bg-[#E7BB58]/15 text-[#E7BB58]'
                      : 'border-[#344158] bg-[#252F43] text-[#B8C4D9] hover:border-[#46536A]'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCancelTarget(null)}
              disabled={cancelling}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750]"
            >
              Keep Order
            </button>
            <button
              type="submit"
              disabled={cancelling}
              className="rounded-xl border border-rose-500/40 bg-rose-500/20 px-5 py-2 text-sm font-bold text-rose-300 transition hover:bg-rose-500/30 disabled:opacity-60"
            >
              {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
            </button>
          </div>
        </form>
      </Modal>

      {kotPreview && (
        <KotModal
          open={Boolean(kotPreview)}
          kotNumber={kotPreview.kotNumber}
          orderNumber={kotPreview.orderNumber}
          kotText58={kotPreview.kotText58}
          kotText80={kotPreview.kotText80}
          onClose={() => setKotPreview(null)}
        />
      )}
    </div>
  );
}
