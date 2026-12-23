import {
  calculateLineTax,
  DiscountType,
  divideRoundHalfUpBigInt,
  SupplyType,
} from '@bangin/shared-contracts';
import type {
  AddonDto,
  CartItemInput,
  CartPreviewLineResult,
  CartPreviewResult,
  MenuCatalogDto,
  ProductDto,
  ProductVariantDto,
  TaxCategoryDto,
} from './ipc';

export interface ActiveCartLine {
  lineKey: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string | null;
  unitPricePaise: number;
  addons: Array<{ id: string; name: string; pricePaise: number }>;
  quantity: number;
  itemDiscountPaise: number;
  notes: string | null;
}

export const PARCEL_NOTE_TAG = '[PARCEL]';

export function isLineParcel(notes: string | null | undefined): boolean {
  if (!notes) return false;
  return /\[PARCEL\]/i.test(notes);
}

export function stripParcelTag(notes: string | null | undefined): string {
  if (!notes) return '';
  return notes.replace(/\[PARCEL\]/gi, '').replace(/\s+/g, ' ').trim();
}

export function toggleLineParcelNote(notes: string | null | undefined): string | null {
  const clean = stripParcelTag(notes);
  if (isLineParcel(notes)) {
    return clean || null;
  }
  return clean ? `${PARCEL_NOTE_TAG} ${clean}` : PARCEL_NOTE_TAG;
}

export function buildLineKey(
  productId: string,
  variantId: string | null,
  addonIds: string[],
  notes: string | null,
): string {
  const sortedAddons = [...addonIds].sort().join(',');
  return `${productId}::${variantId ?? 'base'}::${sortedAddons}::${(notes ?? '').trim()}`;
}

export function resolveProductPricePaise(
  product: ProductDto,
  variant: ProductVariantDto | null,
  catalog: MenuCatalogDto | null,
): number {
  if (variant) return variant.pricePaise;
  if (product.isCombo && catalog) {
    const combo = catalog.combos.find((c) => c.productId === product.id && c.isActive);
    if (combo) return combo.bundlePricePaise;
  }
  const defaultVariant = product.variants.find((v) => v.isDefault && v.isActive);
  if (defaultVariant) return defaultVariant.pricePaise;
  return product.basePricePaise;
}

export function toCartItemInputs(lines: ActiveCartLine[]): CartItemInput[] {
  return lines.map((line) => ({
    productId: line.productId,
    variantId: line.variantId,
    quantity: line.quantity,
    addonIds: line.addons.map((a) => a.id),
    itemDiscountPaise: line.itemDiscountPaise,
    notes: line.notes,
  }));
}

/**
 * Computes deterministic local GST & total preview matching Rust's integer paise / BPS arithmetic.
 * Acts as zero-latency preview before/alongside `calculate_cart_preview` IPC reconciliation.
 */
export function computeLocalCartPreview(params: {
  lines: ActiveCartLine[];
  catalog: MenuCatalogDto | null;
  supplyType: SupplyType;
  billDiscountType: DiscountType | null;
  billDiscountValue: number;
}): CartPreviewResult {
  const { lines, catalog, supplyType, billDiscountType, billDiscountValue } = params;

  if (lines.length === 0) {
    return {
      subtotalPaise: 0,
      discountPaise: 0,
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 0,
      lines: [],
    };
  }

  const productMap = new Map<string, ProductDto>(
    (catalog?.products ?? []).map((p) => [p.id, p]),
  );
  const taxMap = new Map<string, TaxCategoryDto>(
    (catalog?.taxCategories ?? []).map((t) => [t.id, t]),
  );
  const addonMap = new Map<string, AddonDto>(
    (catalog?.addons ?? []).map((a) => [a.id, a]),
  );

  interface PreparedLine {
    line: ActiveCartLine;
    addonsTotalPaise: number;
    grossBeforeDiscount: number;
    effectiveItemDiscount: number;
    netAfterItemDiscount: number;
    tax: TaxCategoryDto | null;
  }

  const prepared: PreparedLine[] = lines.map((line) => {
    const product = productMap.get(line.productId);
    const tax = product ? (taxMap.get(product.taxCategoryId) ?? null) : null;
    const addonsTotalPaise = line.addons.reduce((sum, a) => {
      const catAddon = addonMap.get(a.id);
      return sum + (catAddon ? catAddon.pricePaise : a.pricePaise);
    }, 0);
    const grossBeforeDiscount = (line.unitPricePaise + addonsTotalPaise) * line.quantity;
    const effectiveItemDiscount = Math.min(
      Math.max(0, Math.trunc(line.itemDiscountPaise)),
      grossBeforeDiscount,
    );
    return {
      line,
      addonsTotalPaise,
      grossBeforeDiscount,
      effectiveItemDiscount,
      netAfterItemDiscount: grossBeforeDiscount - effectiveItemDiscount,
      tax,
    };
  });

  const netPool = prepared.reduce((sum, p) => sum + p.netAfterItemDiscount, 0);
  let billDiscountPaise = 0;
  if (netPool > 0 && billDiscountType && billDiscountValue > 0) {
    if (billDiscountType === DiscountType.PERCENT) {
      const clampedBps = Math.min(10000, Math.max(0, Math.trunc(billDiscountValue)));
      billDiscountPaise = divideRoundHalfUpBigInt(
        BigInt(netPool) * BigInt(clampedBps),
        10000n,
      );
    } else {
      billDiscountPaise = Math.min(netPool, Math.max(0, Math.trunc(billDiscountValue)));
    }
  }

  // Allocate bill discount proportionally across lines so sum of line discounts === total discount
  let remainingBillDiscount = billDiscountPaise;
  const allocatedBillDiscounts = prepared.map((p, idx) => {
    if (billDiscountPaise === 0 || netPool === 0) return 0;
    if (idx === prepared.length - 1) {
      return Math.min(p.netAfterItemDiscount, remainingBillDiscount);
    }
    const share = divideRoundHalfUpBigInt(
      BigInt(billDiscountPaise) * BigInt(p.netAfterItemDiscount),
      BigInt(netPool),
    );
    const clamped = Math.min(p.netAfterItemDiscount, Math.min(share, remainingBillDiscount));
    remainingBillDiscount -= clamped;
    return clamped;
  });

  let subtotalPaise = 0;
  let discountPaise = 0;
  let taxablePaise = 0;
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  let rawLinesTotalPaise = 0;

  const resultLines: CartPreviewLineResult[] = prepared.map((p, idx) => {
    const totalLineDiscount = p.effectiveItemDiscount + allocatedBillDiscounts[idx];
    const taxCalc = calculateLineTax({
      unitPricePaise: p.line.unitPricePaise,
      addonsTotalPaise: p.addonsTotalPaise,
      quantity: p.line.quantity,
      discountPaise: totalLineDiscount,
      isTaxInclusive: p.tax ? p.tax.isTaxInclusive : true,
      cgstRateBps: p.tax ? p.tax.cgstBps : 0,
      sgstRateBps: p.tax ? p.tax.sgstBps : 0,
      igstRateBps: p.tax ? p.tax.igstBps : 0,
      supplyType,
    });

    subtotalPaise += taxCalc.grossBeforeDiscountPaise;
    discountPaise += taxCalc.discountPaise;
    taxablePaise += taxCalc.taxableValuePaise;
    cgstPaise += taxCalc.cgstAmountPaise;
    sgstPaise += taxCalc.sgstAmountPaise;
    igstPaise += taxCalc.igstAmountPaise;
    rawLinesTotalPaise += taxCalc.lineTotalPaise;

    return {
      productId: p.line.productId,
      variantId: p.line.variantId,
      productName: p.line.productName,
      variantName: p.line.variantName,
      quantity: p.line.quantity,
      unitPricePaise: p.line.unitPricePaise,
      addonsTotalPaise: p.addonsTotalPaise,
      discountPaise: taxCalc.discountPaise,
      taxableValuePaise: taxCalc.taxableValuePaise,
      cgstRateBps: taxCalc.cgstRateBps,
      cgstAmountPaise: taxCalc.cgstAmountPaise,
      sgstRateBps: taxCalc.sgstRateBps,
      sgstAmountPaise: taxCalc.sgstAmountPaise,
      igstRateBps: taxCalc.igstRateBps,
      igstAmountPaise: taxCalc.igstAmountPaise,
      lineTotalPaise: taxCalc.lineTotalPaise,
    };
  });

  // Round to nearest whole rupee (100 paise) only when tax-exclusive or fractional paise occur
  const roundedPaise = Math.round(rawLinesTotalPaise / 100) * 100;
  const roundOffPaise = roundedPaise - rawLinesTotalPaise;

  return {
    subtotalPaise,
    discountPaise,
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    roundOffPaise,
    grandTotalPaise: roundedPaise,
    lines: resultLines,
  };
}

/**
 * Checks whether a cashier's discount stays within `maxDiscountBps` without requiring Admin override.
 */
export function requiresDiscountOverride(params: {
  role: string;
  permissions: string[];
  maxDiscountBps: number;
  subtotalPaise: number;
  totalDiscountPaise: number;
}): boolean {
  if (params.totalDiscountPaise <= 0) return false;
  if (params.role === 'ADMIN' || params.permissions.includes('discount:unlimited')) {
    return false;
  }
  if (params.subtotalPaise <= 0) return false;
  if (params.maxDiscountBps <= 0) return true;
  // Effective discount bps = ceil(totalDiscountPaise * 10000 / subtotalPaise)
  const effectiveBps = Math.ceil((params.totalDiscountPaise * 10000) / params.subtotalPaise);
  return effectiveBps > params.maxDiscountBps;
}
