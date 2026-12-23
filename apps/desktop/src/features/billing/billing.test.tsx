import React, { useState } from 'react';
import { amountInWords } from './TaxInvoice';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  OrderType,
  PermissionCode,
  RoleCode,
  SupplyType,
  DiscountType,
} from '@bangin/shared-contracts';
import { BillingView } from './BillingView';
import {
  computeLocalCartPreview,
  requiresDiscountOverride,
  type ActiveCartLine,
} from '../../lib/cartMath';
import type {
  DeviceConfigDto,
  MenuCatalogDto,
  OrderDto,
  SessionDto,
} from '../../lib/ipc';

const mockInvoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

const SAMPLE_CATALOG: MenuCatalogDto = {
  menuVersion: 3,
  branch: {
    id: 'branch-1',
    brandName: "Bangin'",
    branchCode: 'S',
    name: 'Main Store',
    address: '123 High Road',
    phone: '9999999999',
    stateCode: '33',
    gstin: '33ABCDE1234F1Z5',
    receiptHeader: null,
    receiptFooter: null,
  },
  taxCategories: [
    {
      id: 'tax-5',
      name: 'Restaurant 5%',
      hsnSacCode: '996331',
      isTaxInclusive: true,
      isActive: true,
      cgstBps: 250,
      sgstBps: 250,
      igstBps: 500,
      effectiveFrom: '2025-01-01T00:00:00Z',
    },
  ],
  categories: [
    { id: 'cat-1', parentId: null, name: 'Chicken', displayOrder: 1, isActive: true },
    { id: 'cat-2', parentId: null, name: 'Drinks', displayOrder: 2, isActive: true },
  ],
  products: [
    {
      id: 'prod-popcorn',
      categoryId: 'cat-1',
      sku: 'FC-POP',
      name: 'Crispy Popcorn',
      description: 'Bite-sized',
      imageUrl: null,
      basePricePaise: 18000,
      taxCategoryId: 'tax-5',
      hsnSacCode: '996331',
      foodType: 'NON_VEG',
      isAvailable: true,
      isActive: true,
      isCombo: false,
      variants: [
        { id: 'var-m', name: 'Medium', pricePaise: 18000, skuSuffix: 'M', isDefault: true, isActive: true },
        { id: 'var-l', name: 'Large', pricePaise: 25000, skuSuffix: 'L', isDefault: false, isActive: true },
      ],
      addonIds: ['addon-garlic'],
    },
    {
      id: 'prod-mojito',
      categoryId: 'cat-2',
      sku: 'MJ-MINT',
      name: 'Mint Cooler',
      description: null,
      imageUrl: null,
      basePricePaise: 10000,
      taxCategoryId: 'tax-5',
      hsnSacCode: '996331',
      foodType: 'BEVERAGE',
      isAvailable: true,
      isActive: true,
      isCombo: false,
      variants: [],
      addonIds: [],
    },
    {
      id: 'prod-soldout',
      categoryId: 'cat-2',
      sku: 'MJ-OUT',
      name: 'Seasonal Shake',
      description: null,
      imageUrl: null,
      basePricePaise: 12000,
      taxCategoryId: 'tax-5',
      hsnSacCode: '996331',
      foodType: 'BEVERAGE',
      isAvailable: false,
      isActive: true,
      isCombo: false,
      variants: [],
      addonIds: [],
    },
  ],
  addons: [
    {
      id: 'addon-garlic',
      name: 'Garlic Dip',
      addonType: 'DIP',
      pricePaise: 3000,
      taxCategoryId: 'tax-5',
      isAvailable: true,
      isActive: true,
    },
  ],
  combos: [],
};

const DEVICE_CONFIG: DeviceConfigDto = {
  isEnrolled: true,
  deviceId: 'dev-1',
  branchId: 'branch-1',
  deviceCode: '1',
  deviceName: 'Counter 1',
  apiBaseUrl: 'http://localhost:4000/api/v1',
  printerWidthMm: 80,
  printerMode: 'PREVIEW_ONLY',
  printerName: null,
  backupFrequencyHours: 24,
};

const CASHIER_SESSION: SessionDto = {
  sessionId: 'sess-1',
  userId: 'user-cashier',
  branchId: 'branch-1',
  username: 'cashier1',
  fullName: 'Asha Counter',
  role: RoleCode.CASHIER,
  permissions: [
    PermissionCode.BILLING_CREATE,
    PermissionCode.ORDER_MANAGE,
    PermissionCode.INVOICE_ISSUE,
    PermissionCode.PAYMENT_RECORD,
    PermissionCode.PRODUCT_READ,
  ],
  maxDiscountBps: 500, // 5% max without admin override
  expiresAt: '2026-12-31T23:59:59Z',
};

function BillingHarness({ session }: { session: SessionDto }) {
  const [cartLines, setCartLines] = useState<ActiveCartLine[]>([]);
  const [orderType, setOrderType] = useState<OrderType>(OrderType.DINE_IN);
  const [activeOrder, setActiveOrder] = useState<OrderDto | null>(null);
  const [orderNotes, setOrderNotes] = useState('');

  return (
    <BillingView
      session={session}
      deviceConfig={DEVICE_CONFIG}
      catalog={SAMPLE_CATALOG}
      cartLines={cartLines}
      setCartLines={setCartLines}
      orderType={orderType}
      setOrderType={setOrderType}
      activeOrder={activeOrder}
      setActiveOrder={setActiveOrder}
      orderNotes={orderNotes}
      setOrderNotes={setOrderNotes}
      onOrderOrInvoiceCommitted={vi.fn()}
    />
  );
}

describe('cart math & billing flow', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockRejectedValue(new Error('use local preview in isolated test'));
  });

  it('computes exact integer paise GST & bill discount allocation', () => {
    const lines: ActiveCartLine[] = [
      {
        lineKey: 'k1',
        productId: 'prod-popcorn',
        variantId: 'var-l',
        productName: 'Crispy Popcorn',
        variantName: 'Large',
        unitPricePaise: 25000,
        addons: [{ id: 'addon-garlic', name: 'Garlic Dip', pricePaise: 3000 }],
        quantity: 2,
        itemDiscountPaise: 0,
        notes: null,
      },
      {
        lineKey: 'k2',
        productId: 'prod-mojito',
        variantId: null,
        productName: 'Mint Cooler',
        variantName: null,
        unitPricePaise: 10000,
        addons: [],
        quantity: 1,
        itemDiscountPaise: 0,
        notes: null,
      },
    ];

    // Gross = (25000 + 3000) * 2 + 10000 = 56000 + 10000 = 66000 paise (₹660.00)
    // 10% bill discount = 6600 paise -> Net = 59400 paise (₹594.00)
    const preview = computeLocalCartPreview({
      lines,
      catalog: SAMPLE_CATALOG,
      supplyType: SupplyType.INTRA_STATE,
      billDiscountType: DiscountType.PERCENT,
      billDiscountValue: 1000,
    });

    expect(preview.subtotalPaise).toBe(66000);
    expect(preview.discountPaise).toBe(6600);
    expect(preview.grandTotalPaise).toBe(59400);
    expect(preview.taxablePaise + preview.cgstPaise + preview.sgstPaise).toBe(59400);
    expect(preview.igstPaise).toBe(0);
  });

  it('checks cashier maxDiscountBps override boundary accurately', () => {
    expect(
      requiresDiscountOverride({
        role: RoleCode.CASHIER,
        permissions: [],
        maxDiscountBps: 500,
        subtotalPaise: 20000,
        totalDiscountPaise: 1000, // exactly 5%
      }),
    ).toBe(false);

    expect(
      requiresDiscountOverride({
        role: RoleCode.CASHIER,
        permissions: [],
        maxDiscountBps: 500,
        subtotalPaise: 20000,
        totalDiscountPaise: 1200, // 6% > 5%
      }),
    ).toBe(true);

    expect(
      requiresDiscountOverride({
        role: RoleCode.ADMIN,
        permissions: [],
        maxDiscountBps: 0,
        subtotalPaise: 20000,
        totalDiscountPaise: 10000,
      }),
    ).toBe(false);
  });

  it('adds simple and variant+addon items to cart, supports qty steppers, F2 search, and Admin discount override', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'verify_admin_override') {
        return {
          authorized: true,
          adminUserId: 'admin-1',
          adminFullName: 'Ravi Owner',
        };
      }
      throw new Error('fallback to local');
    });

    render(<BillingHarness session={CASHIER_SESSION} />);

    // Unavailable item must be disabled
    const soldOutBtn = screen.getByRole('button', { name: /Seasonal Shake/i });
    expect((soldOutBtn as HTMLButtonElement).disabled).toBe(true);

    // Tap simple item (Mint Cooler ₹100) -> adds directly
    fireEvent.click(screen.getByRole('button', { name: /Mint Cooler/i }));
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹100.00');

    // Increase quantity to 2 -> ₹200.00
    fireEvent.click(
      screen.getByRole('button', { name: 'Increase quantity of Mint Cooler' }),
    );
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹200.00');

    // Tap product with variants & dips -> opens VariantAddonModal
    fireEvent.click(screen.getByRole('button', { name: /Crispy Popcorn/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Large/i }));
    fireEvent.click(screen.getByRole('button', { name: /Garlic Dip/i }));
    fireEvent.click(screen.getByRole('button', { name: /Add to Cart/i }));

    // Cart total = ₹200 + (₹250 + ₹30) = ₹480.00
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹480.00');

    // F2 focuses search input
    fireEvent.keyDown(window, { key: 'F2' });
    const searchInput = screen.getByLabelText('Search menu items');
    expect(document.activeElement).toBe(searchInput);

    // Clearing a failed search must preserve the current bill and keyboard focus.
    fireEvent.change(searchInput, { target: { value: 'no such dish' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect((searchInput as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(searchInput);
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹480.00');

    // Cashier applies 10% bill discount (exceeds 5% limit) -> must prompt Admin Override & block Pay button
    const discountInput = screen.getByLabelText('Bill discount value');
    fireEvent.change(discountInput, { target: { value: '10' } });

    const payBtn = screen.getByRole('button', { name: /Save & Print/i });
    expect((payBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Exceeds your 5% limit/i)).toBeTruthy();

    // Authorize override
    fireEvent.click(screen.getByRole('button', { name: /Admin Override/i }));
    fireEvent.change(screen.getByPlaceholderText('admin'), {
      target: { value: 'owner' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify & Authorize/i }));

    await waitFor(() => {
      expect(screen.getByText(/Authorized by Ravi Owner/i)).toBeTruthy();
      expect((payBtn as HTMLButtonElement).disabled).toBe(false);
    });
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹432.00');
  });

  it('writes Indian currency groups without rounding away paise', () => {
    expect(amountInWords(0)).toBe('Indian Rupees Zero Only');
    expect(amountInWords(123456789)).toBe('Indian Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Eighty Nine Paise Only');
    expect(amountInWords(1000000000)).toBe('Indian Rupees One Crore Only');
  });

  it('opens payment on F4 and supports both A4 invoices and thermal rolls', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'issue_invoice_and_record_payments') {
        return {
          invoice: {
            invoice: {
              id: 'inv-1',
              branchId: 'branch-1',
              deviceId: 'dev-1',
              orderId: 'ord-1',
              invoiceNumber: 'S1/2627/000001',
              financialYear: '2627',
              shopNameSnapshot: "Bangin'",
              shopAddressSnapshot: '123 High Road',
              shopGstinSnapshot: '33ABCDE1234F1Z5',
              shopStateCode: '33',
              supplyType: 'INTRA_STATE',
              customerId: null,
              cashierId: 'user-cashier',
              cashierNameSnapshot: 'Asha Counter',
              status: 'PAID',
              subtotalPaise: 10000,
              discountPaise: 0,
              taxablePaise: 9524,
              cgstPaise: 238,
              sgstPaise: 238,
              igstPaise: 0,
              roundOffPaise: 0,
              grandTotalPaise: 10000,
              issuedAt: '2026-12-13T15:00:00Z',
            },
            items: [{
              id: 'line-1', productNameSnapshot: 'Mint Cooler', quantity: 1,
              hsnSacSnapshot: '996331', unitPricePaise: 9000, addonsTotalPaise: 1000,
              addonsSnapshotJson: '[{"name":"Extra mint"}]', lineTotalPaise: 10000,
              cgstRateBps: 250, sgstRateBps: 250, igstRateBps: 0,
            }],
            payments: [{ amountPaise: 10000, paymentMethod: 'CASH' }],
            refunds: [],
            creditNotes: [],
          },
          receiptText58: '58MM INVOICE S1/2627/000001',
          receiptText80: '80MM INVOICE S1/2627/000001',
          billText58: '58MM BILL S1/2627/000001',
          billText80: '80MM BILL S1/2627/000001',
          invoiceText58: '58MM INVOICE S1/2627/000001',
          invoiceText80: '80MM INVOICE S1/2627/000001',
        };
      }
      throw new Error('fallback');
    });

    render(<BillingHarness session={CASHIER_SESSION} />);

    // Add Mint Cooler ₹100
    fireEvent.click(screen.getByRole('button', { name: /Mint Cooler/i }));
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹100.00');

    // F4 opens PaymentModal
    fireEvent.keyDown(window, { key: 'F4' });
    expect(screen.getByRole('dialog', { name: /Collect Payment & Issue Invoice/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Cash & Generate Invoice/i }));

    await waitFor(() => {
      expect(screen.getByText(/80MM BILL S1\/2627\/000001/i)).toBeTruthy();
    });
    expect(mockInvoke).toHaveBeenCalledWith(
      'issue_invoice_and_record_payments',
      expect.objectContaining({
        input: expect.objectContaining({
          orderType: OrderType.DINE_IN,
          initialStatus: 'PAID',
          payments: [
            expect.objectContaining({
              paymentMethod: 'CASH',
              amountPaise: 10000,
              tenderedPaise: 10000,
            }),
          ],
        }),
      }),
    );

    // Switch receipt preview to 58mm Customer Bill, then to Tax Invoice
    fireEvent.click(screen.getByRole('button', { name: /58mm Roll/i }));
    expect(screen.getByText(/58MM BILL S1\/2627\/000001/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Tax Invoice/i }));
    const sheet = screen.getByRole('article', { name: 'A4 tax invoice' });
    expect(sheet.textContent).toContain('Indian Rupees One Hundred Only');
    expect(sheet.textContent).toContain('Extra mint');
    expect(sheet.textContent).toContain('996331');
    expect(sheet.textContent).toContain('CGST (2.50%)');
    expect(sheet.textContent).toContain('Balance amount₹0.00');
    expect(document.querySelector('.tax-print')?.textContent).toBe(sheet.textContent);
    fireEvent.click(screen.getByRole('button', { name: /58mm Roll/i }));
    expect(document.querySelector('.tax-print')).toBeNull();
    expect(screen.getByText(/58MM INVOICE S1\/2627\/000001/i)).toBeTruthy();
  });

  it('supports Hold, mixed Dine-In/Parcel toggle, inline 1-click Save, and KOT printing', async () => {
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'create_or_update_order') {
        return {
          id: 'ord-waiting-1',
          branchId: 'branch-1',
          deviceId: 'dev-1',
          orderNumber: 'ORD-0001',
          orderType: OrderType.DINE_IN,
          status: 'WAITING',
          notes: 'Table 4',
          cashierId: 'user-cashier',
          createdAt: '2026-12-20T10:00:00Z',
          updatedAt: '2026-12-20T10:00:00Z',
          items: [],
        };
      }
      if (cmd === 'print_kot') {
        return {
          kotNumber: 'KOT-S1-000001',
          orderNumber: 'ORD-0001',
          kotText58: 'KITCHEN ORDER TICKET 58\nPARCEL',
          kotText80: 'KITCHEN ORDER TICKET 80\nPARCEL',
          printed: false,
        };
      }
      if (cmd === 'issue_invoice_and_record_payments') {
        return {
          invoice: {
            invoice: {
              id: 'inv-fast-1',
              invoiceNumber: 'S1/2627/000002',
              status: 'PAID',
              grandTotalPaise: 10000,
            },
            items: [],
            payments: [],
            refunds: [],
            creditNotes: [],
          },
          receiptText58: '58',
          receiptText80: '80',
          billText58: '58B',
          billText80: '80B',
          invoiceText58: '58I',
          invoiceText80: '80I',
        };
      }
      throw new Error('fallback');
    });

    render(<BillingHarness session={CASHIER_SESSION} />);

    // 1. Add Mint Cooler ₹100 and put on Hold
    fireEvent.click(screen.getByRole('button', { name: /Mint Cooler/i }));
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹100.00');
    fireEvent.click(screen.getByRole('button', { name: /^Hold$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Order ORD-0001 put on Hold/i)).toBeTruthy();
    });
    expect(screen.getByTestId('cart-grand-total').textContent).toBe('₹0.00');

    // 2. Toggle Mint Cooler to Parcel inside a Dine-In order and send KOT
    fireEvent.click(screen.getByRole('button', { name: /Mint Cooler/i }));
    fireEvent.click(screen.getByRole('button', { name: /Mark Mint Cooler as Parcel/i }));
    fireEvent.click(screen.getByRole('button', { name: /^KOT$/i }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /KOT KOT-S1-000001/i })).toBeTruthy();
    });
    expect(mockInvoke).toHaveBeenCalledWith(
      'create_or_update_order',
      expect.objectContaining({
        input: expect.objectContaining({
          orderType: OrderType.DINE_IN,
          items: [
            expect.objectContaining({
              productId: 'prod-mojito',
              notes: '[PARCEL]',
            }),
          ],
        }),
      }),
    );
    expect(mockInvoke).toHaveBeenCalledWith('print_kot', {
      input: { orderId: 'ord-waiting-1', isReprint: false },
    });
    fireEvent.click(screen.getByRole('button', { name: /Done \/ Next Order/i }));

    // 3. Inline 1-click Cash Save (no receipt modal popup)
    fireEvent.click(screen.getByRole('button', { name: /Mint Cooler/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Saved S1\/2627\/000002/i)).toBeTruthy();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
