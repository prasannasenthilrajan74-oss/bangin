import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  Plus,
  Minus,
  Trash2,
  Clock,
  ShieldAlert,
  CheckCircle2,
  UtensilsCrossed,
  AlertCircle,
  Banknote,
  QrCode,
  Split,
  Package,
  Save,
  Printer,
  ClipboardList,
} from 'lucide-react';
import {
  DiscountType,
  OrderType,
  PaymentMethod,
  SupplyType,
} from '@bangin/shared-contracts';
import {
  AdminCredentialsFields,
  FoodTypeBadge,
  Modal,
  StatusPill,
} from '../../components/ui';
import {
  buildLineKey,
  computeLocalCartPreview,
  isLineParcel,
  requiresDiscountOverride,
  resolveProductPricePaise,
  stripParcelTag,
  toggleLineParcelNote,
  toCartItemInputs,
  type ActiveCartLine,
} from '../../lib/cartMath';
import {
  extractErrorMessage,
  formatBps,
  formatPaise,
  getInitials,
  tryParseRupeesToPaise,
} from '../../lib/format';
import {
  ipc,
  type AddonDto,
  type AdminOverrideCredentials,
  type CartPreviewResult,
  type DeviceConfigDto,
  type InvoiceDetailDto,
  type MenuCatalogDto,
  type OrderDto,
  type PaymentLegInput,
  type ProductDto,
  type ProductVariantDto,
  type SessionDto,
} from '../../lib/ipc';
import { KotModal } from './KotModal';
import { PaymentModal, type InitialBillingStatus, type PayTab } from './PaymentModal';
import { ReceiptModal } from './ReceiptModal';
import { VariantAddonModal } from './VariantAddonModal';

const ORDER_TYPES: Array<{ value: OrderType; label: string }> = [
  { value: OrderType.DINE_IN, label: 'Dine-In' },
  { value: OrderType.TAKEAWAY, label: 'Takeaway' },
  { value: OrderType.PARCEL, label: 'Parcel' },
  { value: OrderType.DELIVERY, label: 'Delivery' },
];

export function BillingView({
  session,
  deviceConfig,
  catalog,
  cartLines,
  setCartLines,
  orderType,
  setOrderType,
  activeOrder,
  setActiveOrder,
  orderNotes,
  setOrderNotes,
  onOrderOrInvoiceCommitted,
}: {
  session: SessionDto;
  deviceConfig: DeviceConfigDto;
  catalog: MenuCatalogDto | null;
  cartLines: ActiveCartLine[];
  setCartLines: React.Dispatch<React.SetStateAction<ActiveCartLine[]>>;
  orderType: OrderType;
  setOrderType: (t: OrderType) => void;
  activeOrder: OrderDto | null;
  setActiveOrder: (o: OrderDto | null) => void;
  orderNotes: string;
  setOrderNotes: (n: string) => void;
  onOrderOrInvoiceCommitted: () => void;
}) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [supplyType, setSupplyType] = useState<SupplyType>(SupplyType.INTRA_STATE);

  // Discount state
  const [billDiscountType, setBillDiscountType] = useState<DiscountType>(
    DiscountType.PERCENT,
  );
  const [billDiscountInput, setBillDiscountInput] = useState('');
  const [billDiscountReason, setBillDiscountReason] = useState('');

  // Admin override state for discounts exceeding cashier limit
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overrideUsername, setOverrideUsername] = useState('');
  const [overridePassword, setOverridePassword] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [verifiedOverride, setVerifiedOverride] = useState<{
    credentials: AdminOverrideCredentials;
    adminFullName: string;
  } | null>(null);

  // Variant / Addon picker modal
  const [pickerProduct, setPickerProduct] = useState<ProductDto | null>(null);

  // Payment & Receipt modals
  const [paymentType, setPaymentType] = useState<PayTab>('CASH');
  const [inlineUpiConfirmed, setInlineUpiConfirmed] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentModalTab, setPaymentModalTab] = useState<PayTab>('CASH');
  const [paymentPrintAfter, setPaymentPrintAfter] = useState(true);
  const [issuingInvoice, setIssuingInvoice] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [receiptPreview, setReceiptPreview] = useState<{
    detail: InvoiceDetailDto;
    title: string;
    text58: string;
    text80: string;
    billText58: string;
    billText80: string;
    invoiceText58: string;
    invoiceText80: string;
  } | null>(null);

  const [kotPreview, setKotPreview] = useState<{
    kotNumber: string;
    orderNumber: string;
    kotText58: string;
    kotText80: string;
  } | null>(null);

  const [savingWaiting, setSavingWaiting] = useState(false);
  const [sendingKot, setSendingKot] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  // Authoritative Rust preview state (synced cleanly with optimistic local preview)
  const [ipcPreview, setIpcPreview] = useState<CartPreviewResult | null>(null);

  const activeCategories = useMemo(
    () =>
      [...(catalog?.categories ?? [])]
        .filter((c) => c.isActive)
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [catalog],
  );

  const activeProducts = useMemo(
    () => (catalog?.products ?? []).filter((p) => p.isActive),
    [catalog],
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (selectedCategoryId !== 'ALL' && p.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? '').toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [activeProducts, selectedCategoryId, searchQuery]);

  const billDiscountNumericValue = useMemo(() => {
    const trimmed = billDiscountInput.trim();
    if (!trimmed) return 0;
    if (billDiscountType === DiscountType.PERCENT) {
      const pct = Number(trimmed);
      if (!Number.isFinite(pct) || pct <= 0) return 0;
      return Math.min(10000, Math.round(pct * 100));
    }
    const paise = tryParseRupeesToPaise(trimmed);
    return paise && paise > 0 ? paise : 0;
  }, [billDiscountInput, billDiscountType]);

  // Synchronous exact preview via shared-contracts GST math
  const localPreview = useMemo(
    () =>
      computeLocalCartPreview({
        lines: cartLines,
        catalog,
        supplyType,
        billDiscountType: billDiscountNumericValue > 0 ? billDiscountType : null,
        billDiscountValue: billDiscountNumericValue,
      }),
    [cartLines, catalog, supplyType, billDiscountType, billDiscountNumericValue],
  );

  // Sync with Rust `calculate_cart_preview` command
  useEffect(() => {
    if (cartLines.length === 0) {
      setIpcPreview(null);
      return;
    }
    let cancelled = false;
    ipc
      .calculateCartPreview({
        supplyType,
        billDiscountType: billDiscountNumericValue > 0 ? billDiscountType : null,
        billDiscountValue: billDiscountNumericValue,
        items: toCartItemInputs(cartLines),
      })
      .then((res) => {
        if (!cancelled && res && typeof res.grandTotalPaise === 'number') {
          setIpcPreview(res);
        }
      })
      .catch(() => {
        if (!cancelled) setIpcPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cartLines, supplyType, billDiscountType, billDiscountNumericValue]);

  const preview = ipcPreview ?? localPreview;

  const needsDiscountOverride = useMemo(
    () =>
      requiresDiscountOverride({
        role: session.role,
        permissions: session.permissions,
        maxDiscountBps: session.maxDiscountBps,
        subtotalPaise: preview.subtotalPaise,
        totalDiscountPaise: preview.discountPaise,
      }),
    [
      session.role,
      session.permissions,
      session.maxDiscountBps,
      preview.subtotalPaise,
      preview.discountPaise,
    ],
  );

  const overrideSatisfied = !needsDiscountOverride || verifiedOverride !== null;

  useEffect(() => {
    if (!needsDiscountOverride && verifiedOverride !== null) {
      setVerifiedOverride(null);
    }
  }, [needsDiscountOverride, verifiedOverride]);

  // Global keyboard shortcuts: F2 focus search, F4 open payment / save & print
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cartLines.length > 0 && overrideSatisfied && !paymentModalOpen) {
          setPaymentError(null);
          setPaymentModalTab(paymentType);
          setPaymentPrintAfter(true);
          setPaymentModalOpen(true);
        } else if (cartLines.length > 0 && !overrideSatisfied) {
          setOverrideModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cartLines.length, overrideSatisfied, paymentModalOpen, paymentType]);

  const addSelectionToCart = (params: {
    product: ProductDto;
    variant: ProductVariantDto | null;
    addons: AddonDto[];
    quantity: number;
    notes: string | null;
  }) => {
    setBannerError(null);
    const { product, variant, addons, quantity, notes } = params;
    const unitPricePaise = resolveProductPricePaise(product, variant, catalog);
    const lineKey = buildLineKey(
      product.id,
      variant?.id ?? null,
      addons.map((a) => a.id),
      notes,
    );

    setCartLines((prev) => {
      const idx = prev.findIndex((l) => l.lineKey === lineKey);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          quantity: next[idx].quantity + quantity,
        };
        return next;
      }
      return [
        ...prev,
        {
          lineKey,
          productId: product.id,
          variantId: variant?.id ?? null,
          productName: product.name,
          variantName: variant?.name ?? null,
          unitPricePaise,
          addons: addons.map((a) => ({
            id: a.id,
            name: a.name,
            pricePaise: a.pricePaise,
          })),
          quantity,
          itemDiscountPaise: 0,
          notes,
        },
      ];
    });
  };

  const handleProductTap = (product: ProductDto) => {
    if (!product.isAvailable) return;
    const activeVariants = product.variants.filter((v) => v.isActive);
    const hasLinkedAddons = product.addonIds.length > 0;
    if (activeVariants.length > 0 || hasLinkedAddons) {
      setPickerProduct(product);
      return;
    }
    addSelectionToCart({
      product,
      variant: null,
      addons: [],
      quantity: 1,
      notes: null,
    });
  };

  const updateLineQty = (lineKey: string, delta: number) => {
    setCartLines((prev) =>
      prev
        .map((l) =>
          l.lineKey === lineKey ? { ...l, quantity: l.quantity + delta } : l,
        )
        .filter((l) => l.quantity > 0),
    );
  };

  const removeLine = (lineKey: string) => {
    setCartLines((prev) => prev.filter((l) => l.lineKey !== lineKey));
  };

  const toggleLineParcel = (lineKey: string) => {
    setCartLines((prev) => {
      const idx = prev.findIndex((l) => l.lineKey === lineKey);
      if (idx < 0) return prev;
      const line = prev[idx];
      const nextNotes = toggleLineParcelNote(line.notes);
      const nextKey = buildLineKey(
        line.productId,
        line.variantId,
        line.addons.map((a) => a.id),
        nextNotes,
      );
      const next = [...prev];
      const existingIdx = next.findIndex((l, i) => i !== idx && l.lineKey === nextKey);
      if (existingIdx >= 0) {
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: next[existingIdx].quantity + line.quantity,
        };
        next.splice(idx, 1);
        return next;
      }
      next[idx] = { ...line, notes: nextNotes, lineKey: nextKey };
      return next;
    });
  };

  const resetCart = () => {
    setCartLines([]);
    setActiveOrder(null);
    setOrderNotes('');
    setBillDiscountInput('');
    setBillDiscountReason('');
    setVerifiedOverride(null);
    setPaymentType('CASH');
    setInlineUpiConfirmed(false);
    setBannerError(null);
    setBannerInfo(null);
  };

  const handleVerifyOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setOverrideError(null);
    if (!overrideUsername.trim() || !overridePassword) {
      setOverrideError('Enter Admin username and password.');
      return;
    }
    try {
      const res = await ipc.verifyAdminOverride({
        username: overrideUsername.trim(),
        password: overridePassword,
      });
      if (!res.authorized) {
        setOverrideError('Administrator authorization denied.');
        return;
      }
      setVerifiedOverride({
        credentials: {
          username: overrideUsername.trim(),
          password: overridePassword,
        },
        adminFullName: res.adminFullName,
      });
      setOverrideModalOpen(false);
      setOverridePassword('');
    } catch (err) {
      setOverrideError(extractErrorMessage(err));
    }
  };

  const handleHoldOrder = async () => {
    if (cartLines.length === 0) return;
    setSavingWaiting(true);
    setBannerError(null);
    setBannerInfo(null);
    try {
      const savedOrder = await ipc.createOrUpdateOrder({
        orderId: activeOrder?.id ?? null,
        orderType,
        notes: orderNotes.trim() || null,
        items: toCartItemInputs(cartLines),
      });
      resetCart();
      setBannerInfo(
        `Order ${savedOrder.orderNumber} put on Hold. Ready for next customer.`,
      );
      onOrderOrInvoiceCommitted();
    } catch (err) {
      setBannerError(extractErrorMessage(err));
    } finally {
      setSavingWaiting(false);
    }
  };

  const handleSendKot = async () => {
    if (cartLines.length === 0) return;
    setSendingKot(true);
    setBannerError(null);
    setBannerInfo(null);
    try {
      const isReprint = Boolean(activeOrder);
      const savedOrder = await ipc.createOrUpdateOrder({
        orderId: activeOrder?.id ?? null,
        orderType,
        notes: orderNotes.trim() || null,
        items: toCartItemInputs(cartLines),
      });
      const kot = await ipc.printKot({ orderId: savedOrder.id, isReprint });
      resetCart();
      setKotPreview({
        kotNumber: kot.kotNumber,
        orderNumber: kot.orderNumber,
        kotText58: kot.kotText58,
        kotText80: kot.kotText80,
      });
      setBannerInfo(`KOT ${kot.kotNumber} sent for Order ${kot.orderNumber}.`);
      onOrderOrInvoiceCommitted();
    } catch (err) {
      setBannerError(extractErrorMessage(err));
    } finally {
      setSendingKot(false);
    }
  };

  const handleIssueInvoice = async (
    payments: PaymentLegInput[],
    initialStatus: InitialBillingStatus,
    shouldPrint = true,
  ) => {
    setIssuingInvoice(true);
    setPaymentError(null);
    setBannerError(null);
    try {
      const result = await ipc.issueInvoiceAndRecordPayments({
        orderId: activeOrder?.id ?? null,
        orderType,
        notes: orderNotes.trim() || null,
        supplyType,
        billDiscountType: billDiscountNumericValue > 0 ? billDiscountType : null,
        billDiscountValue: billDiscountNumericValue,
        billDiscountReason: billDiscountReason.trim() || null,
        adminOverride: verifiedOverride ? verifiedOverride.credentials : null,
        items: toCartItemInputs(cartLines),
        payments,
        initialStatus,
      });

      setPaymentModalOpen(false);
      resetCart();
      if (shouldPrint) {
        setReceiptPreview({
          detail: result.invoice,
          title: `Order ${result.invoice.invoice.invoiceNumber} — ${result.invoice.invoice.status}`,
          text58: result.receiptText58,
          text80: result.receiptText80,
          billText58: result.billText58,
          billText80: result.billText80,
          invoiceText58: result.invoiceText58,
          invoiceText80: result.invoiceText80,
        });
      } else {
        setBannerInfo(
          `Saved ${result.invoice.invoice.invoiceNumber} (${formatPaise(result.invoice.invoice.grandTotalPaise)}).`,
        );
      }
      onOrderOrInvoiceCommitted();
    } catch (err) {
      const msg = extractErrorMessage(err);
      setPaymentError(msg);
      setBannerError(msg);
    } finally {
      setIssuingInvoice(false);
    }
  };

  const handleQuickCheckout = (shouldPrint: boolean) => {
    if (cartLines.length === 0) return;
    if (!overrideSatisfied) {
      setOverrideModalOpen(true);
      return;
    }
    if (paymentType === 'SPLIT') {
      setPaymentError(null);
      setPaymentModalTab('SPLIT');
      setPaymentPrintAfter(shouldPrint);
      setPaymentModalOpen(true);
      return;
    }
    if (paymentType === 'UPI' && !inlineUpiConfirmed) {
      setPaymentError(null);
      setPaymentModalTab('UPI');
      setPaymentPrintAfter(shouldPrint);
      setPaymentModalOpen(true);
      return;
    }
    const leg: PaymentLegInput =
      paymentType === 'UPI'
        ? {
            paymentMethod: PaymentMethod.UPI,
            amountPaise: preview.grandTotalPaise,
            tenderedPaise: preview.grandTotalPaise,
            referenceNote: null,
            confirmedExternalUpiBox: true,
          }
        : {
            paymentMethod: PaymentMethod.CASH,
            amountPaise: preview.grandTotalPaise,
            tenderedPaise: preview.grandTotalPaise,
            referenceNote: null,
            confirmedExternalUpiBox: false,
          };
    void handleIssueInvoice([leg], 'PAID', shouldPrint);
  };

  return (
    <div className="pos-billing flex h-full min-h-0 flex-1 flex-col gap-3 bg-[#171613] p-3 sm:p-4">
      {(bannerError || bannerInfo) && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2 text-sm font-medium ${
            bannerError
              ? 'border-rose-500/30 bg-rose-500/15 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {bannerError ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{bannerError ?? bannerInfo}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setBannerError(null);
              setBannerInfo(null);
            }}
            className="text-xs font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="pos-workbench grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[210px_minmax(0,1fr)_360px] 2xl:grid-cols-[230px_minmax(0,1fr)_390px]">
        {/* LEFT PANE: Order Type, Search (F2), Categories */}
        <aside className="pos-category-panel flex min-h-0 flex-col gap-3 rounded-2xl border border-[#464239] bg-[#211F1A] p-3">
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8295C1]">
              Order Type
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ORDER_TYPES.map((ot) => {
                const active = orderType === ot.value;
                return (
                  <button
                    key={ot.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setOrderType(ot.value)}
                    className={`rounded-xl px-2.5 py-2 text-xs font-bold transition ${
                      active
                        ? 'bg-[#cc3811] text-white shadow-sm'
                        : 'border border-[#464239] bg-[#343028] text-[#E9E3D8] hover:border-[#746B5D] hover:text-[#FFF3DD]'
                    }`}
                  >
                    {ot.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8295C1]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item (F2)"
                aria-label="Search menu items"
                className="pos-menu-search w-full rounded-xl border border-[#504A3F] bg-[#2B2822] py-3 pl-9 pr-10 text-sm font-medium text-[#FFF3DD] placeholder-[#AAA397] focus:border-[#FF9566] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="absolute inset-y-0 right-0 px-3 text-[#B8C4D9] hover:text-[#F2F5FC]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8295C1]">
              Categories
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto pr-1">
              <button
                type="button"
                aria-pressed={selectedCategoryId === 'ALL'}
                onClick={() => setSelectedCategoryId('ALL')}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-bold transition ${
                  selectedCategoryId === 'ALL'
                    ? 'bg-[#fa5027]/15 text-[#ffbc91] ring-1 ring-inset ring-[#ff9966]/25'
                    : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                }`}
              >
                <span>All Items</span>
                <span className="text-xs opacity-80 tabular-nums">
                  {activeProducts.length}
                </span>
              </button>
              {activeCategories.map((cat) => {
                const count = activeProducts.filter(
                  (p) => p.categoryId === cat.id,
                ).length;
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                      active
                        ? 'bg-[#fa5027]/15 text-[#ffbc91] ring-1 ring-inset ring-[#ff9966]/25'
                        : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                    }`}
                  >
                    <span className="truncate">{cat.name}</span>
                    <span className="ml-2 text-xs opacity-80 tabular-nums">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* CENTER PANE: Fast-Tap Product Grid */}
        <section className="pos-menu-panel flex min-h-0 flex-col rounded-2xl border border-[#464239] bg-[#211F1A] p-3.5 sm:p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#F2F5FC]">
                {selectedCategoryId === 'ALL'
                  ? 'All Menu Items'
                  : (activeCategories.find((c) => c.id === selectedCategoryId)
                      ?.name ?? 'Menu')}
              </h2>
              <p className="text-xs text-[#8295C1]">
                Tap an item to add it or choose options.
              </p>
            </div>
            <StatusPill
              label={`${filteredProducts.length} ${filteredProducts.length === 1 ? 'item' : 'items'}`}
              tone="info"
            />
          </div>

          {filteredProducts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#46536A] bg-[#202B40] p-8 text-center">
              <UtensilsCrossed className="mb-2 h-8 w-8 text-[#8295C1]" />
              <div className="text-sm font-bold text-[#F2F5FC]">
                {activeProducts.length === 0
                  ? 'No Menu Items Loaded Yet'
                  : 'No Matching Items'}
              </div>
              <p className="mt-1 max-w-sm text-xs text-[#8295C1]">
                {activeProducts.length === 0
                  ? 'Sync from the Admin server or ask an Administrator to import a local Menu JSON in Settings.'
                  : 'Try clearing your search filter or selecting another category.'}
              </p>
              {activeProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId('ALL');
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="mt-4 rounded-lg bg-[#cc3811] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#ad2c09]"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid flex-1 auto-rows-max grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
              {filteredProducts.map((product) => {
                const displayPrice = resolveProductPricePaise(
                  product,
                  null,
                  catalog,
                );
                const hasOptions =
                  product.variants.filter((v) => v.isActive).length > 0 ||
                  product.addonIds.length > 0;

                return (
                  <button
                    key={product.id}
                    type="button"
                    disabled={!product.isAvailable}
                    onClick={() => handleProductTap(product)}
                    className={`group flex flex-col justify-between rounded-xl border p-3 text-left transition ${
                      product.isAvailable
                        ? 'border-[#464239] bg-[#2B2822] hover:border-[#E4481B]/70 hover:bg-[#343028] active:scale-[0.98]'
                        : 'cursor-not-allowed border-[#464239]/60 bg-[#2B2822]/40 opacity-50'
                    }`}
                  >
                    <div>
                      <div className="mb-2 flex items-start justify-between gap-2">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            className="h-11 w-11 rounded-lg border border-[#344158] object-cover"
                          />
                        ) : (
                          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#464239] text-xs font-black tracking-wider text-[#FFF3DD] transition group-hover:bg-[#E4481B] group-hover:text-white">
                            {getInitials(product.name)}
                          </div>
                        )}
                        <FoodTypeBadge foodType={product.foodType} />
                      </div>

                      <div className="line-clamp-2 text-sm font-bold leading-snug text-[#F2F5FC]">
                        {product.name}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-1">
                      <span className="text-sm font-black tabular-nums text-[#FF9566]">
                        {formatPaise(displayPrice)}
                      </span>
                      {!product.isAvailable ? (
                        <StatusPill label="Unavailable" tone="warning" />
                      ) : hasOptions ? (
                        <span className="rounded border border-[#46536A] bg-[#293750] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#B8C4D9]">
                          Options
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT PANE: Live Cart, Discounts, GST Summary & Actions */}
        <aside className="pos-cart-panel flex min-h-0 flex-col rounded-2xl border border-[#464239] bg-[#211F1A]">
          <div className="flex items-center justify-between rounded-t-2xl border-b border-[#464239] bg-[#2B2822] px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#F2F5FC]">
                  {activeOrder ? `Order ${activeOrder.orderNumber}` : 'Current Bill'}
                </h2>
                <StatusPill label={orderType.replace('_', '-')} tone="info" />
              </div>
              {activeOrder && (
                <div className="mt-0.5 text-[11px] font-semibold text-[#E7BB58]">
                  Status: {activeOrder.status}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="GST Supply Type"
                value={supplyType}
                onChange={(e) => setSupplyType(e.target.value as SupplyType)}
                className="rounded-lg border border-[#46536A] bg-[#293750] px-2 py-1 text-[11px] font-semibold text-[#F2F5FC] focus:border-[#E7BB58] focus:outline-none"
              >
                <option value={SupplyType.INTRA_STATE}>Intra-State</option>
                <option value={SupplyType.INTER_STATE}>Inter-State</option>
              </select>
              {cartLines.length > 0 && (
                <button
                  type="button"
                  onClick={resetCart}
                  className="rounded-lg border border-[#344158] bg-[#252F43] px-2.5 py-1 text-xs font-semibold text-[#B8C4D9] transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Cart Items */}
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {cartLines.length === 0 ? (
              <div className="flex h-full min-h-[160px] flex-col items-center justify-center rounded-xl border border-dashed border-[#46536A] bg-[#202B40] p-6 text-center text-xs text-[#8295C1]">
                Tap products on the grid to start building an order.
              </div>
            ) : (
              cartLines.map((line, index) => {
                const linePreview = preview.lines[index];
                const addonsUnit = line.addons.reduce(
                  (s, a) => s + a.pricePaise,
                  0,
                );
                const computedLineTotal =
                  linePreview?.lineTotalPaise ??
                  (line.unitPricePaise + addonsUnit) * line.quantity -
                    line.itemDiscountPaise;

                const lineIsParcel =
                  orderType === OrderType.PARCEL || isLineParcel(line.notes);
                const cleanNote = stripParcelTag(line.notes);

                return (
                  <div
                    key={line.lineKey}
                    className="rounded-xl border border-[#464239] bg-[#2B2822] p-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-[#F2F5FC]">
                          {line.productName}
                          {line.variantName && (
                            <span className="ml-1 text-xs font-semibold text-[#B8C4D9]">
                              ({line.variantName})
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8295C1] tabular-nums">
                          {formatPaise(line.unitPricePaise)} each
                          {addonsUnit > 0 && ` + ${formatPaise(addonsUnit)} addons`}
                        </div>
                        {line.addons.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {line.addons.map((a) => (
                              <span
                                key={a.id}
                                className="rounded border border-[#46536A] bg-[#252F43] px-1.5 py-0.5 text-[10px] font-semibold text-[#B8C4D9]"
                              >
                                +{a.name}
                              </span>
                            ))}
                          </div>
                        )}
                        {cleanNote && (
                          <div className="mt-1 text-[11px] italic text-[#E7BB58]">
                            Note: {cleanNote}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleLineParcel(line.lineKey)}
                          title={
                            lineIsParcel
                              ? 'Marked as Parcel — tap for Dine-In'
                              : 'Dine-In — tap to mark as Parcel'
                          }
                          aria-label={
                            lineIsParcel
                              ? `Switch ${line.productName} to Dine-In`
                              : `Mark ${line.productName} as Parcel`
                          }
                          aria-pressed={lineIsParcel}
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-bold transition ${
                            lineIsParcel
                              ? 'border-[#E7BB58]/50 bg-[#E7BB58]/15 text-[#E7BB58]'
                              : 'border-[#344158] bg-[#252F43] text-[#B8C4D9] hover:border-[#E7BB58]/40 hover:text-[#F2F5FC]'
                          }`}
                        >
                          {lineIsParcel ? (
                            <Package className="h-3 w-3" />
                          ) : (
                            <UtensilsCrossed className="h-3 w-3" />
                          )}
                          <span>{lineIsParcel ? 'Parcel' : 'Dine'}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${line.productName}`}
                          onClick={() => removeLine(line.lineKey)}
                          className="rounded p-1 text-[#8295C1] hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-lg border border-[#344158] bg-[#0B1220] p-0.5">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${line.productName}`}
                          onClick={() => updateLineQty(line.lineKey, -1)}
                          className="flex h-7 w-7 items-center justify-center rounded text-[#B8C4D9] hover:bg-[#252F43] hover:text-[#F2F5FC]"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-8 text-center text-sm font-bold tabular-nums text-[#F2F5FC]">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${line.productName}`}
                          onClick={() => updateLineQty(line.lineKey, 1)}
                          className="flex h-7 w-7 items-center justify-center rounded text-[#B8C4D9] hover:bg-[#252F43] hover:text-[#F2F5FC]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <span className="text-sm font-black tabular-nums text-[#F2F5FC]">
                        {formatPaise(computedLineTotal)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Discount, GST Summary & Actions */}
          <div className="space-y-3 rounded-b-2xl border-t border-[#464239] bg-[#2B2822] p-3.5">
            {/* Discount Box */}
            <div className="space-y-2 rounded-xl border border-[#344158] bg-[#1A2539] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#B8C4D9]">
                  Bill Discount
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBillDiscountType(DiscountType.PERCENT)}
                    className={`rounded px-2 py-0.5 text-xs font-bold transition ${
                      billDiscountType === DiscountType.PERCENT
                        ? 'bg-[#fa5027]/15 text-[#ffbc91] ring-1 ring-inset ring-[#ff9966]/25'
                        : 'bg-[#252F43] text-[#B8C4D9] hover:bg-[#293750]'
                    }`}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillDiscountType(DiscountType.FLAT)}
                    className={`rounded px-2 py-0.5 text-xs font-bold transition ${
                      billDiscountType === DiscountType.FLAT
                        ? 'bg-[#fa5027]/15 text-[#ffbc91] ring-1 ring-inset ring-[#ff9966]/25'
                        : 'bg-[#252F43] text-[#B8C4D9] hover:bg-[#293750]'
                    }`}
                  >
                    ₹
                  </button>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label="Bill discount value"
                    value={billDiscountInput}
                    onChange={(e) => setBillDiscountInput(e.target.value)}
                    placeholder="0"
                    className="w-20 rounded-lg border border-[#46536A] bg-[#293750] px-2 py-1 text-right text-xs font-bold tabular-nums text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                  />
                </div>
              </div>

              {billDiscountNumericValue > 0 && (
                <input
                  type="text"
                  value={billDiscountReason}
                  onChange={(e) => setBillDiscountReason(e.target.value)}
                  placeholder="Discount reason (e.g. Staff meal, Promo)"
                  className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-2.5 py-1.5 text-xs text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
                />
              )}

              {needsDiscountOverride && !verifiedOverride && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/15 px-2.5 py-2 text-xs text-[#E7BB58]">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[#E7BB58]" />
                    <span>
                      Exceeds your {formatBps(session.maxDiscountBps)} limit
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOverrideError(null);
                      setOverrideModalOpen(true);
                    }}
                    className="rounded-md bg-[#E7BB58] px-2.5 py-1 text-[11px] font-bold text-[#0B1220] hover:bg-[#F0C96E]"
                  >
                    Admin Override
                  </button>
                </div>
              )}

              {needsDiscountOverride && verifiedOverride && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300">
                  <span>
                    Authorized by {verifiedOverride.adminFullName}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVerifiedOverride(null)}
                    className="text-[11px] underline"
                  >
                    Revoke
                  </button>
                </div>
              )}
            </div>

            {/* GST Breakdown */}
            <div className="space-y-1 text-xs tabular-nums">
              <div className="flex justify-between text-[#8295C1]">
                <span>Subtotal</span>
                <span className="font-semibold text-[#F2F5FC]">
                  {formatPaise(preview.subtotalPaise)}
                </span>
              </div>
              {preview.discountPaise > 0 && (
                <div className="flex justify-between text-rose-300">
                  <span>Discount</span>
                  <span className="font-semibold">
                    -{formatPaise(preview.discountPaise)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-[#8295C1]">
                <span>Taxable Value</span>
                <span className="text-[#B8C4D9]">{formatPaise(preview.taxablePaise)}</span>
              </div>
              {supplyType === SupplyType.INTRA_STATE ? (
                <>
                  <div className="flex justify-between text-[#8295C1]">
                    <span>CGST</span>
                    <span className="text-[#B8C4D9]">{formatPaise(preview.cgstPaise)}</span>
                  </div>
                  <div className="flex justify-between text-[#8295C1]">
                    <span>SGST</span>
                    <span className="text-[#B8C4D9]">{formatPaise(preview.sgstPaise)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-[#8295C1]">
                  <span>IGST</span>
                  <span className="text-[#B8C4D9]">{formatPaise(preview.igstPaise)}</span>
                </div>
              )}
              {preview.roundOffPaise !== 0 && (
                <div className="flex justify-between text-[#8295C1]">
                  <span>Round-off</span>
                  <span className="text-[#B8C4D9]">{formatPaise(preview.roundOffPaise)}</span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-[#344158] pt-2 text-base font-black text-[#F2F5FC]">
                <span>Grand Total</span>
                <span className="text-xl text-[#E7BB58]" data-testid="cart-grand-total">
                  {formatPaise(preview.grandTotalPaise)}
                </span>
              </div>
            </div>

            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Order / table / delivery notes..."
              className="w-full rounded-lg border border-[#46536A] bg-[#293750] px-3 py-1.5 text-xs text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />

            {/* Inline Payment Selector (fewer clicks!) */}
            <div className="space-y-1.5">
              <div
                role="group"
                aria-label="Payment method"
                className="grid grid-cols-3 gap-1 rounded-xl border border-[#344158] bg-[#1A2539] p-1"
              >
                <button
                  type="button"
                  onClick={() => {
                    setPaymentType('CASH');
                    setInlineUpiConfirmed(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                    paymentType === 'CASH'
                      ? 'bg-[#243E8C] text-[#F2F5FC]'
                      : 'text-[#B8C4D9] hover:bg-[#252F43] hover:text-[#F2F5FC]'
                  }`}
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentType('UPI')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                    paymentType === 'UPI'
                      ? 'bg-[#243E8C] text-[#F2F5FC]'
                      : 'text-[#B8C4D9] hover:bg-[#252F43] hover:text-[#F2F5FC]'
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  UPI
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentType('SPLIT');
                    setInlineUpiConfirmed(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition ${
                    paymentType === 'SPLIT'
                      ? 'bg-[#243E8C] text-[#F2F5FC]'
                      : 'text-[#B8C4D9] hover:bg-[#252F43] hover:text-[#F2F5FC]'
                  }`}
                >
                  <Split className="h-3.5 w-3.5" />
                  Split
                </button>
              </div>

              {paymentType === 'UPI' && (
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E7BB58]/35 bg-[#E7BB58]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#E7BB58]">
                  <input
                    type="checkbox"
                    checked={inlineUpiConfirmed}
                    onChange={(e) => setInlineUpiConfirmed(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E7BB58]"
                  />
                  <span>Verified on external UPI box</span>
                </label>
              )}
            </div>

            {/* 4 Fast Checkout Actions: Save, KOT, Save & Print, Hold */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={cartLines.length === 0 || issuingInvoice || !overrideSatisfied}
                onClick={() => handleQuickCheckout(false)}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#46536A] bg-[#243E8C] px-3 py-2.5 text-xs font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save
              </button>

              <button
                type="button"
                disabled={cartLines.length === 0 || issuingInvoice || !overrideSatisfied}
                onClick={() => handleQuickCheckout(true)}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#E7BB58] px-3 py-2.5 text-xs font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                Save &amp; Print
              </button>

              <button
                type="button"
                disabled={cartLines.length === 0 || sendingKot}
                onClick={handleSendKot}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#46536A] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#F2F5FC] transition hover:border-[#E7BB58] hover:bg-[#293750] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ClipboardList className="h-3.5 w-3.5 text-[#E7BB58]" />
                {sendingKot ? 'Sending...' : 'KOT'}
              </button>

              <button
                type="button"
                disabled={cartLines.length === 0 || savingWaiting}
                onClick={handleHoldOrder}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#46536A] bg-[#252F43] px-3 py-2 text-xs font-bold text-[#B8C4D9] transition hover:border-[#E7BB58] hover:bg-[#293750] hover:text-[#F2F5FC] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Clock className="h-3.5 w-3.5 text-[#E7BB58]" />
                {savingWaiting ? 'Holding...' : 'Hold'}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Variant & Add-on Picker Modal */}
      {pickerProduct && (
        <VariantAddonModal
          key={pickerProduct.id}
          open={Boolean(pickerProduct)}
          product={pickerProduct}
          availableAddons={catalog?.addons ?? []}
          onClose={() => setPickerProduct(null)}
          onConfirm={(sel) => {
            addSelectionToCart(sel);
            setPickerProduct(null);
          }}
        />
      )}

      {/* Admin Discount Override Modal */}
      <Modal
        open={overrideModalOpen}
        onClose={() => setOverrideModalOpen(false)}
        title="Authorize Discount Override"
        subtitle={`Current discount exceeds cashier limit (${formatBps(session.maxDiscountBps)})`}
      >
        <form onSubmit={handleVerifyOverride} className="space-y-4">
          {overrideError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300">
              {overrideError}
            </div>
          )}
          <AdminCredentialsFields
            username={overrideUsername}
            password={overridePassword}
            onUsernameChange={setOverrideUsername}
            onPasswordChange={setOverridePassword}
            heading="Manager / Admin Approval"
            description="An Administrator must enter their credentials to approve this discount."
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOverrideModalOpen(false)}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#E7BB58] px-5 py-2 text-sm font-bold text-[#0B1220] hover:bg-[#F0C96E]"
            >
              Verify &amp; Authorize
            </button>
          </div>
        </form>
      </Modal>

      {/* Payment Modal (Cash, Manual UPI Static QR, Split + Initial Status) */}
      <PaymentModal
        open={paymentModalOpen}
        grandTotalPaise={preview.grandTotalPaise}
        orderSummaryLabel={`${orderType.replace('_', '-')} · ${cartLines.reduce((s, l) => s + l.quantity, 0)} items`}
        defaultTab={paymentModalTab}
        submitting={issuingInvoice}
        error={paymentError}
        onClose={() => setPaymentModalOpen(false)}
        onSubmitPayments={(payments, status) =>
          void handleIssueInvoice(payments, status, paymentPrintAfter)
        }
      />

      {/* Kitchen Order Ticket Preview (58mm & 80mm) */}
      {kotPreview && (
        <KotModal
          open={Boolean(kotPreview)}
          kotNumber={kotPreview.kotNumber}
          orderNumber={kotPreview.orderNumber}
          kotText58={kotPreview.kotText58}
          kotText80={kotPreview.kotText80}
          defaultWidthMm={deviceConfig.printerWidthMm}
          onClose={() => setKotPreview(null)}
        />
      )}

      {/* Printable Customer Bill / GST Tax Invoice Preview (58mm & 80mm) */}
      {receiptPreview && (
        <ReceiptModal
          open={Boolean(receiptPreview)}
          title={receiptPreview.title}
          detail={receiptPreview.detail}
          receiptText58={receiptPreview.text58}
          receiptText80={receiptPreview.text80}
          billText58={receiptPreview.billText58}
          billText80={receiptPreview.billText80}
          invoiceText58={receiptPreview.invoiceText58}
          invoiceText80={receiptPreview.invoiceText80}
          defaultWidthMm={deviceConfig.printerWidthMm}
          defaultDocType="BILL"
          onClose={() => setReceiptPreview(null)}
        />
      )}
    </div>
  );
}
