import { describe, expect, it } from 'vitest';
import {
  formatBps,
  formatPaise,
  parseMenuImportText,
  parseRupeesToPaise,
} from './format';

describe('money and menu formatting helpers', () => {
  it('formats integer paise into Indian Rupee strings accurately', () => {
    expect(formatPaise(0)).toBe('₹0.00');
    expect(formatPaise(18000)).toBe('₹180.00');
    expect(formatPaise(25050)).toBe('₹250.50');
    expect(formatPaise(12500075)).toBe('₹1,25,000.75');
    expect(formatPaise(-500)).toBe('-₹5.00');
  });

  it('formats basis points and parses rupee strings to paise without float drift', () => {
    expect(formatBps(250)).toBe('2.50%');
    expect(formatBps(500)).toBe('5%');
    expect(parseRupeesToPaise('180')).toBe(18000);
    expect(parseRupeesToPaise('₹1,250.55')).toBe(125055);
    expect(parseRupeesToPaise('19.99')).toBe(1999);
  });

  it('parses Bangin CSV templates while stripping # comments and skipping unconfirmed rows', () => {
    const csv = [
      '# Template for partially cropped sections of the Bangin menu image',
      '# NOTE: Uncertain items are NOT pre-populated',
      'categoryName,sku,name,foodType,priceRupees,description,hsnSacCode,isAvailable',
      'Rolls,ROLL-01,UPDATE_FROM_FULL_MENU,NON_VEG,,Cropped item,996331,false',
      'Dips,DIP-MAYO,Smooth Mayo,VEG,20.00,Confirmed dip,996331,true',
    ].join('\n');

    const result = parseMenuImportText(csv, 'csv');
    expect(result.comments.length).toBe(2);
    expect(result.skippedRows).toBe(1);
    expect(result.payload.products).toHaveLength(1);
    expect(result.payload.products[0]).toMatchObject({
      categoryName: 'Dips',
      sku: 'DIP-MAYO',
      name: 'Smooth Mayo',
      foodType: 'VEG',
      basePricePaise: 2000,
      hsnSacCode: '996331',
    });
  });

  it('parses Bangin verified JSON menu templates and preserves template notes', () => {
    const json = JSON.stringify({
      notes: 'Contains ONLY verified items from Bangin menu image',
      categories: [{ name: 'Fried Chicken', displayOrder: 1 }],
      products: [
        {
          categoryName: 'Fried Chicken',
          name: 'Fried Chicken Popcorn',
          foodType: 'NON_VEG',
          basePricePaise: 18000,
          variants: [{ name: 'Medium', pricePaise: 18000, isDefault: true }],
        },
      ],
    });

    const result = parseMenuImportText(json, 'json');
    expect(result.comments[0]).toContain('verified items');
    expect(result.payload.categories).toHaveLength(1);
    expect(result.payload.products[0].basePricePaise).toBe(18000);
    expect(result.payload.products[0].variants).toHaveLength(1);
  });
});
