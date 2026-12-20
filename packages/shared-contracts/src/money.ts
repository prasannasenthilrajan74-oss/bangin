import { SupplyType } from './enums.js';

/**
 * All currency values are represented as integer paise (1 INR = 100 paise).
 * Tax and percentage discount rates are represented in basis points (1% = 100 bps).
 * Uses BigInt internally for intermediate multiplications to stay exact across large amounts.
 */

export interface TaxCalculationInput {
  unitPricePaise: number;
  addonsTotalPaise: number;
  quantity: number;
  discountPaise: number;
  isTaxInclusive: boolean;
  cgstRateBps: number;
  sgstRateBps: number;
  igstRateBps: number;
  supplyType: SupplyType;
}

export interface LineTaxCalculationResult {
  grossBeforeDiscountPaise: number;
  discountPaise: number;
  grossAfterDiscountPaise: number;
  taxableValuePaise: number;
  cgstRateBps: number;
  cgstAmountPaise: number;
  sgstRateBps: number;
  sgstAmountPaise: number;
  igstRateBps: number;
  igstAmountPaise: number;
  totalTaxPaise: number;
  lineTotalPaise: number;
}

export function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer (received ${value})`);
  }
}

/**
 * Deterministic half-up integer division for non-negative numerators and positive denominators.
 */
export function divideRoundHalfUpBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive');
  }
  if (numerator < 0n) {
    throw new Error('Numerator must be non-negative');
  }
  const quotient = (numerator * 2n + denominator) / (2n * denominator);
  const num = Number(quotient);
  if (!Number.isSafeInteger(num)) {
    throw new Error('Integer overflow in monetary calculation');
  }
  return num;
}

/**
 * Calculates exact GST breakdown and line total in paise.
 * Mirrors Rust `calculate_line_tax` bit-for-bit.
 */
export function calculateLineTax(input: TaxCalculationInput): LineTaxCalculationResult {
  assertSafeInteger(input.unitPricePaise, 'unitPricePaise');
  assertSafeInteger(input.addonsTotalPaise, 'addonsTotalPaise');
  assertSafeInteger(input.quantity, 'quantity');
  assertSafeInteger(input.discountPaise, 'discountPaise');
  assertSafeInteger(input.cgstRateBps, 'cgstRateBps');
  assertSafeInteger(input.sgstRateBps, 'sgstRateBps');
  assertSafeInteger(input.igstRateBps, 'igstRateBps');

  if (input.quantity <= 0) {
    throw new Error('quantity must be positive');
  }
  if (input.unitPricePaise < 0 || input.addonsTotalPaise < 0 || input.discountPaise < 0) {
    throw new Error('Monetary amounts cannot be negative');
  }

  const effectiveCgstBps = input.supplyType === SupplyType.INTRA_STATE ? input.cgstRateBps : 0;
  const effectiveSgstBps = input.supplyType === SupplyType.INTRA_STATE ? input.sgstRateBps : 0;
  const effectiveIgstBps = input.supplyType === SupplyType.INTER_STATE ? input.igstRateBps : 0;

  const perUnitTotal = BigInt(input.unitPricePaise) + BigInt(input.addonsTotalPaise);
  const grossBeforeDiscountBig = perUnitTotal * BigInt(input.quantity);
  const grossBeforeDiscountPaise = Number(grossBeforeDiscountBig);
  assertSafeInteger(grossBeforeDiscountPaise, 'grossBeforeDiscountPaise');

  if (input.discountPaise > grossBeforeDiscountPaise) {
    throw new Error('discountPaise cannot exceed line gross amount');
  }

  const grossAfterDiscountPaise = grossBeforeDiscountPaise - input.discountPaise;
  const grossBig = BigInt(grossAfterDiscountPaise);
  const totalRateBps = effectiveCgstBps + effectiveSgstBps + effectiveIgstBps;

  if (input.isTaxInclusive) {
    if (totalRateBps === 0) {
      return {
        grossBeforeDiscountPaise,
        discountPaise: input.discountPaise,
        grossAfterDiscountPaise,
        taxableValuePaise: grossAfterDiscountPaise,
        cgstRateBps: 0,
        cgstAmountPaise: 0,
        sgstRateBps: 0,
        sgstAmountPaise: 0,
        igstRateBps: 0,
        igstAmountPaise: 0,
        totalTaxPaise: 0,
        lineTotalPaise: grossAfterDiscountPaise,
      };
    }

    const taxableValuePaise = divideRoundHalfUpBigInt(
      grossBig * 10000n,
      BigInt(10000 + totalRateBps),
    );
    const totalTaxPaise = grossAfterDiscountPaise - taxableValuePaise;

    let cgstAmountPaise = 0;
    let sgstAmountPaise = 0;
    let igstAmountPaise = 0;

    if (input.supplyType === SupplyType.INTRA_STATE) {
      cgstAmountPaise = divideRoundHalfUpBigInt(
        BigInt(totalTaxPaise) * BigInt(effectiveCgstBps),
        BigInt(totalRateBps),
      );
      sgstAmountPaise = totalTaxPaise - cgstAmountPaise;
    } else {
      igstAmountPaise = totalTaxPaise;
    }

    return {
      grossBeforeDiscountPaise,
      discountPaise: input.discountPaise,
      grossAfterDiscountPaise,
      taxableValuePaise,
      cgstRateBps: effectiveCgstBps,
      cgstAmountPaise,
      sgstRateBps: effectiveSgstBps,
      sgstAmountPaise,
      igstRateBps: effectiveIgstBps,
      igstAmountPaise,
      totalTaxPaise,
      lineTotalPaise: grossAfterDiscountPaise,
    };
  }

  // Tax-exclusive mode
  const taxableValuePaise = grossAfterDiscountPaise;
  const cgstAmountPaise =
    effectiveCgstBps > 0
      ? divideRoundHalfUpBigInt(BigInt(taxableValuePaise) * BigInt(effectiveCgstBps), 10000n)
      : 0;
  const sgstAmountPaise =
    effectiveSgstBps > 0
      ? divideRoundHalfUpBigInt(BigInt(taxableValuePaise) * BigInt(effectiveSgstBps), 10000n)
      : 0;
  const igstAmountPaise =
    effectiveIgstBps > 0
      ? divideRoundHalfUpBigInt(BigInt(taxableValuePaise) * BigInt(effectiveIgstBps), 10000n)
      : 0;

  const totalTaxPaise = cgstAmountPaise + sgstAmountPaise + igstAmountPaise;
  const lineTotalPaise = taxableValuePaise + totalTaxPaise;

  return {
    grossBeforeDiscountPaise,
    discountPaise: input.discountPaise,
    grossAfterDiscountPaise,
    taxableValuePaise,
    cgstRateBps: effectiveCgstBps,
    cgstAmountPaise,
    sgstRateBps: effectiveSgstBps,
    sgstAmountPaise,
    igstRateBps: effectiveIgstBps,
    igstAmountPaise,
    totalTaxPaise,
    lineTotalPaise,
  };
}

export function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}₹${rupees.toLocaleString('en-IN')}.${rem.toString().padStart(2, '0')}`;
}

export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2)}%`;
}

export function parseRupeesToPaise(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error('Invalid monetary amount');
    return Math.round(input * 100);
  }
  const trimmed = input.trim().replace(/[₹,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new Error(`Invalid monetary string: ${input}`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, frac = ''] = unsigned.split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return negative ? -paise : paise;
}
