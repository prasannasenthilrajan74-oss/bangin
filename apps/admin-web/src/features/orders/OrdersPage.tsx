import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { invoiceStatusTone, StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { DeviceRecord, EmployeeRecord, OrderRecord } from '../../lib/types';

function formatOrderType(type: string): string {
  switch (type) {
    case 'DINE_IN':
      return 'Dine-in';
    case 'TAKEAWAY':
      return 'Takeaway';
    case 'PARCEL':
      return 'Parcel';
    case 'DELIVERY':
      return 'Delivery';
    default:
      return type;
  }
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'WAITING':
      return 'Waiting';
    case 'PAID':
      return 'Paid';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REFUNDED':
      return 'Refunded';
    default:
      return status;
  }
}

export function OrdersPage() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [search, setSearch] = useState('');
  const [orderTypeFilter, setOrderTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orderList, empList, devList] = await Promise.all([
        api.orders.list(),
        api.employees.list().catch(() => [] as EmployeeRecord[]),
        api.devices.list().catch(() => [] as DeviceRecord[]),
      ]);
      setOrders(orderList);
      setEmployees(empList);
      setDevices(devList);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const userNameMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.fullName])),
    [employees],
  );
  const deviceNameMap = useMemo(
    () => new Map(devices.map((d) => [d.id, `${d.deviceName} (${d.deviceCode})`])),
    [devices],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderTypeFilter && o.orderType !== orderTypeFilter) return false;
      if (statusFilter && o.status !== statusFilter) return false;
      if (
        q &&
        !o.orderNumber.toLowerCase().includes(q) &&
        !(o.notes ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [orders, search, orderTypeFilter, statusFilter]);

  return (
    <div>
      <PageHeader
        title="Orders"
        description="Synchronized shop orders (Dine-In, Takeaway, Parcel, Delivery) and billing status."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#46536A] bg-[#252F43] px-3 py-1.5 text-xs font-semibold text-[#F2F5FC] transition-colors hover:bg-[#293750]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      <div className="mb-6 grid gap-3 rounded-xl border border-[#344158] bg-[#1A2539] p-4 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#8295C1]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order # or notes..."
            className="w-full rounded-lg border border-[#46536A] bg-[#293750] py-2 pr-3 pl-9 text-xs text-[#F2F5FC] placeholder:text-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
          />
        </div>
        <select
          value={orderTypeFilter}
          onChange={(e) => setOrderTypeFilter(e.target.value)}
          aria-label="Filter by order type"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        >
          <option value="">All order types</option>
          <option value="DINE_IN">Dine-in</option>
          <option value="TAKEAWAY">Takeaway</option>
          <option value="PARCEL">Parcel</option>
          <option value="DELIVERY">Delivery</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by order status"
          className="rounded-lg border border-[#46536A] bg-[#293750] px-3 py-2 text-xs text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
        >
          <option value="">All statuses</option>
          <option value="WAITING">Waiting</option>
          <option value="PAID">Paid</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {error && (
        <div className="mb-6">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading synchronized orders..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No synchronized orders"
          description="Orders placed at enrolled POS terminals will appear here once synced."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#344158] bg-[#1A2539]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#344158] bg-[#202B40] text-xs font-semibold text-[#B8C4D9]">
                <tr>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Order Status</th>
                  <th className="px-4 py-3">Terminal</th>
                  <th className="px-4 py-3">Cashier</th>
                  <th className="px-4 py-3">Created At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#344158] text-xs">
                {filtered.map((ord) => (
                  <tr key={ord.id} className="transition-colors hover:bg-[#202B40]">
                    <td className="px-4 py-3 font-mono font-semibold text-[#F2F5FC]">
                      {ord.orderNumber}
                      {ord.notes && (
                        <div className="mt-0.5 font-sans text-[11px] font-normal text-[#8295C1]">
                          {ord.notes}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#B8C4D9]">
                      {formatOrderType(ord.orderType)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill tone={invoiceStatusTone(ord.status)}>
                        {formatStatusLabel(ord.status)}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-[#B8C4D9]">
                      {deviceNameMap.get(ord.deviceId) ?? ord.deviceId.slice(0, 8)}
                    </td>
                    <td className="px-4 py-3 text-[#F2F5FC]">
                      {userNameMap.get(ord.cashierId) ?? ord.cashierId.slice(0, 8)}
                    </td>
                    <td className="px-4 py-3 text-[#8295C1]">
                      {formatDateTime(ord.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
