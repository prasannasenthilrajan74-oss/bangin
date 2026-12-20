import React, { useState, useMemo } from 'react';
import { Minus, Plus, Check } from 'lucide-react';
import { Modal, FoodTypeBadge } from '../../components/ui';
import { formatPaise } from '../../lib/format';
import type { AddonDto, ProductDto, ProductVariantDto } from '../../lib/ipc';

export function VariantAddonModal({
  open,
  product,
  availableAddons,
  onClose,
  onConfirm,
}: {
  open: boolean;
  product: ProductDto | null;
  availableAddons: AddonDto[];
  onClose: () => void;
  onConfirm: (selection: {
    product: ProductDto;
    variant: ProductVariantDto | null;
    addons: AddonDto[];
    quantity: number;
    notes: string | null;
  }) => void;
}) {
  const activeVariants = useMemo(
    () => (product?.variants ?? []).filter((v) => v.isActive),
    [product],
  );

  const defaultVariant = useMemo(
    () =>
      activeVariants.find((v) => v.isDefault) ??
      activeVariants[0] ??
      null,
    [activeVariants],
  );

  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    defaultVariant?.id ?? null,
  );
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');

  const effectiveVariant =
    activeVariants.find((v) => v.id === selectedVariantId) ?? defaultVariant;

  if (!product) return null;

  const productLinkedAddons = availableAddons.filter(
    (a) => a.isActive && product.addonIds.includes(a.id),
  );

  const selectedAddons = productLinkedAddons.filter((a) =>
    selectedAddonIds.includes(a.id),
  );

  const baseUnitPaise = effectiveVariant
    ? effectiveVariant.pricePaise
    : product.basePricePaise;
  const addonsUnitPaise = selectedAddons.reduce((s, a) => s + a.pricePaise, 0);
  const lineTotalPaise = (baseUnitPaise + addonsUnitPaise) * quantity;

  const toggleAddon = (addonId: string) => {
    setSelectedAddonIds((prev) =>
      prev.includes(addonId)
        ? prev.filter((id) => id !== addonId)
        : [...prev, addonId],
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={product.name}
      subtitle={product.description ?? 'Select portion size and add-ons'}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between rounded-lg border border-[#344158] bg-[#202B40] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <FoodTypeBadge foodType={product.foodType} />
            <span className="text-xs font-semibold text-[#B8C4D9]">
              HSN/SAC {product.hsnSacCode}
            </span>
          </div>
          <span className="text-sm font-bold tabular-nums text-[#E7BB58]">
            Base: {formatPaise(baseUnitPaise)}
          </span>
        </div>

        {activeVariants.length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              Portion / Variant
            </h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {activeVariants.map((variant) => {
                const selected = effectiveVariant?.id === variant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => setSelectedVariantId(variant.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-[#E7BB58] bg-[#E7BB58]/10 ring-1 ring-[#E7BB58]/60'
                        : 'border-[#344158] bg-[#202B40] hover:border-[#46536A]'
                    }`}
                  >
                    <span className="text-sm font-bold text-[#F2F5FC]">
                      {variant.name}
                    </span>
                    <span className="mt-1 text-sm font-bold tabular-nums text-[#E7BB58]">
                      {formatPaise(variant.pricePaise)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {productLinkedAddons.length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              Dips &amp; Add-ons
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {productLinkedAddons.map((addon) => {
                const active = selectedAddonIds.includes(addon.id);
                return (
                  <button
                    key={addon.id}
                    type="button"
                    disabled={!addon.isAvailable}
                    onClick={() => toggleAddon(addon.id)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                      !addon.isAvailable
                        ? 'cursor-not-allowed border-[#344158] bg-[#202B40]/50 opacity-50'
                        : active
                          ? 'border-[#E7BB58] bg-[#E7BB58]/10 text-[#F2F5FC]'
                          : 'border-[#344158] bg-[#202B40] text-[#F2F5FC] hover:border-[#46536A]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          active
                            ? 'border-[#E7BB58] bg-[#E7BB58] text-[#0B1220]'
                            : 'border-[#46536A] bg-[#293750]'
                        }`}
                      >
                        {active && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-[#F2F5FC]">
                          {addon.name}
                        </div>
                        <div className="text-[11px] uppercase text-[#8295C1]">
                          {addon.addonType}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-bold tabular-nums text-[#B8C4D9]">
                      +{formatPaise(addon.pricePaise)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[auto_1fr] sm:items-end">
          <div>
            <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-[#8295C1]">
              Quantity
            </div>
            <div className="inline-flex items-center rounded-xl border border-[#344158] bg-[#0B1220] p-1">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#252F43] text-[#F2F5FC] hover:bg-[#293750]"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-base font-bold tabular-nums text-[#F2F5FC]">
                {quantity}
              </span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setQuantity((q) => q + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#252F43] text-[#F2F5FC] hover:bg-[#293750]"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <label className="block text-xs font-bold uppercase tracking-wide text-[#8295C1]">
            Item Notes (Optional)
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Extra crispy, less spice"
              className="mt-1.5 w-full rounded-xl border border-[#46536A] bg-[#293750] px-3 py-2.5 text-sm font-normal text-[#F2F5FC] placeholder-[#8295C1] focus:border-[#E7BB58] focus:outline-none"
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#344158] pt-4">
          <div>
            <div className="text-xs text-[#8295C1]">Line Total</div>
            <div className="text-xl font-black tabular-nums text-[#E7BB58]">
              {formatPaise(lineTotalPaise)}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#46536A] bg-[#252F43] px-4 py-2.5 text-sm font-semibold text-[#B8C4D9] hover:bg-[#293750] hover:text-[#F2F5FC]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                onConfirm({
                  product,
                  variant: effectiveVariant,
                  addons: selectedAddons,
                  quantity,
                  notes: notes.trim() || null,
                })
              }
              className="rounded-xl bg-[#E7BB58] px-6 py-2.5 text-sm font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E]"
            >
              Add to Cart
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
