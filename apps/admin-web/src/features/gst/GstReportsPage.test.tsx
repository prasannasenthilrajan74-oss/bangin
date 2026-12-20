import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GstReportsPage } from './GstReportsPage';

describe('GstReportsPage', () => {
  it('displays the explicit GSTN non-filing disclaimer and configurable tax categories', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/gst/reports/summary')) {
        return new Response(
          JSON.stringify({
            periodYm: '2026-12',
            summary: {
              netTaxablePaise: 100000,
              netCgstPaise: 2500,
              netSgstPaise: 2500,
              netIgstPaise: 0,
              netTotalTaxPaise: 5000,
            },
            hsnSummary: [
              {
                hsnSacCode: '996331',
                taxablePaise: 100000,
                cgstPaise: 2500,
                sgstPaise: 2500,
                igstPaise: 0,
              },
            ],
            invoiceRegister: [],
            creditNotes: [],
            gstr1Preparation: {
              periodYm: '2026-12',
              autoFilingSupported: false,
              disclaimer:
                'Preparation summary only. This software prepares GSTR-1 figures and exports; it does not automatically file returns on the GSTN portal.',
              b2cSmallSupplies: {
                invoiceCount: 3,
                taxablePaise: 100000,
                cgstPaise: 2500,
                sgstPaise: 2500,
                igstPaise: 0,
              },
              creditNotesCount: 0,
              hsnSummary: [],
            },
            gstr3bPreparation: {
              periodYm: '2026-12',
              autoFilingSupported: false,
              disclaimer:
                'Preparation summary only. Verify with your Chartered Accountant before filing GSTR-3B on GSTN.',
              table3_1_a_outwardTaxable: {
                taxablePaise: 100000,
                igstPaise: 0,
                cgstPaise: 2500,
                sgstPaise: 2500,
                cessPaise: 0,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'tax-1',
            branchId: 'b-1',
            name: 'Restaurant Service 5%',
            hsnSacCode: '996331',
            isTaxInclusive: true,
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
            rates: [
              {
                id: 'rate-1',
                taxCategoryId: 'tax-1',
                cgstBps: 250,
                sgstBps: 250,
                igstBps: 500,
                cessBps: 0,
                effectiveFrom: '2024-01-01T00:00:00Z',
                effectiveTo: null,
                createdAt: '2024-01-01T00:00:00Z',
              },
            ],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<GstReportsPage />);

    await waitFor(() => {
      expect(
        screen.getByText('Report Preparation Only — Does not file automatically on GSTN'),
      ).toBeTruthy();
    });

    expect(screen.getByText('Restaurant Service 5%')).toBeTruthy();
    expect(screen.getByText(/CGST 2.50% \+ SGST 2.50%/)).toBeTruthy();
    expect(screen.getAllByText('₹1,000.00').length).toBeGreaterThanOrEqual(1);
  });
});
