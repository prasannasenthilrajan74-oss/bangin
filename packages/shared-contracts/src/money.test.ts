import { describe, expect, it } from 'vitest';
import { SupplyType } from './enums.js';
import {
  calculateLineTax,
  formatBps,
  formatPaise,
  parseRupeesToPaise,
} from './money.js';

describe('money & GST calculations', () => {
  it('computes 5% tax-inclusive intra-state GST (2.5% CGST + 2.5% SGST) preserving exact line total', () => {
    // Fried Chicken Medium ₹180 (18000 paise), tax-inclusive 5%
    const res = calculateLineTax({
      unitPricePaise: 18000,
      addonsTotalPaise: 0,
      quantity: 1,
      discountPaise: 0,
      isTaxInclusive: true,
      cgstRateBps: 250,
      sgstRateBps: 250,
      igstRateBps: 500,
      supplyType: SupplyType.INTRA_STATE,
    });

    expect(res.lineTotalPaise).toBe(18000);
    expect(res.taxableValuePaise).toBe(17143);
    expect(res.totalTaxPaise).toBe(857);
    expect(res.cgstAmountPaise + res.sgstAmountPaise).toBe(857);
    expect(res.taxableValuePaise + res.cgstAmountPaise + res.sgstAmountPaise).toBe(18000);
    expect(res.igstAmountPaise).toBe(0);
  });

  it('computes tax-exclusive GST accurately', () => {
    const res = calculateLineTax({
      unitPricePaise: 10000,
      addonsTotalPaise: 2500,
      quantity: 2,
      discountPaise: 5000,
      isTaxInclusive: false,
      cgstRateBps: 250,
      sgstRateBps: 250,
      igstRateBps: 500,
      supplyType: SupplyType.INTRA_STATE,
    });

    // (10000 + 2500) * 2 - 5000 = 20000 taxable
    expect(res.taxableValuePaise).toBe(20000);
    expect(res.cgstAmountPaise).toBe(500);
    expect(res.sgstAmountPaise).toBe(500);
    expect(res.lineTotalPaise).toBe(21000);
  });

  it('formats and parses INR paise deterministically', () => {
    expect(formatPaise(35000)).toBe('₹350.00');
    expect(formatPaise(-12550)).toBe('-₹125.50');
    expect(formatBps(250)).toBe('2.50%');
    expect(parseRupeesToPaise('180.50')).toBe(18050);
    expect(parseRupeesToPaise('₹1,250.05')).toBe(125005);
  });
});
