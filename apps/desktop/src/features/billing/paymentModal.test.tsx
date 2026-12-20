import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PaymentMethod } from '@bangin/shared-contracts';
import { PaymentModal } from './PaymentModal';

describe('PaymentModal — Cash, Manual UPI Gate & Split Payment Validation', () => {
  it('enforces mandatory external UPI payment box confirmation before allowing UPI submit', () => {
    const onSubmitPayments = vi.fn();

    render(
      <PaymentModal
        open={true}
        grandTotalPaise={35000} // ₹350.00
        orderSummaryLabel="Dine-In · 2 items"
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onSubmitPayments={onSubmitPayments}
      />,
    );

    // Switch to UPI (Static QR) tab
    fireEvent.click(screen.getByRole('button', { name: /UPI \(Static QR\)/i }));

    // Clear instruction text must be visible
    expect(
      screen.getByText(
        /Ask customer to scan static shop UPI QR and verify payment in external UPI soundbox\/box before confirming/i,
      ),
    ).toBeTruthy();

    const submitUpiBtn = screen.getByRole('button', {
      name: /Confirm UPI & Generate Invoice/i,
    }) as HTMLButtonElement;

    // Submit MUST be disabled until checkbox is checked
    expect(submitUpiBtn.disabled).toBe(true);

    // Optional reference alone does NOT unlock submit
    fireEvent.change(
      screen.getByPlaceholderText(/Last 4 digits or customer name/i),
      { target: { value: 'UTR9876' } },
    );
    expect(submitUpiBtn.disabled).toBe(true);

    // Check mandatory external UPI box confirmation
    const checkbox = screen.getByRole('checkbox', {
      name: /I verified payment received on the external UPI payment box/i,
    });
    fireEvent.click(checkbox);
    expect(submitUpiBtn.disabled).toBe(false);

    fireEvent.click(submitUpiBtn);
    expect(onSubmitPayments).toHaveBeenCalledTimes(1);
    expect(onSubmitPayments).toHaveBeenCalledWith(
      [
        {
          paymentMethod: PaymentMethod.UPI,
          amountPaise: 35000,
          tenderedPaise: 35000,
          referenceNote: 'UTR9876',
          confirmedExternalUpiBox: true,
        },
      ],
      'PAID',
    );
  });

  it('calculates Cash tendered change and prevents insufficient cash tender', () => {
    const onSubmitPayments = vi.fn();

    render(
      <PaymentModal
        open={true}
        grandTotalPaise={35000} // ₹350.00
        orderSummaryLabel="Takeaway · 1 item"
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onSubmitPayments={onSubmitPayments}
      />,
    );

    // Quick chip ₹500 -> change should be ₹150.00
    fireEvent.click(screen.getByRole('button', { name: '₹500.00' }));
    expect(screen.getByText('₹150.00')).toBeTruthy();

    const confirmCashBtn = screen.getByRole('button', {
      name: /Confirm Cash & Generate Invoice/i,
    }) as HTMLButtonElement;
    expect(confirmCashBtn.disabled).toBe(false);

    // Short amount ₹200 -> button disabled
    fireEvent.click(screen.getByRole('button', { name: '₹200.00' }));
    expect(confirmCashBtn.disabled).toBe(true);
    expect(screen.getByText(/Short ₹150\.00/i)).toBeTruthy();

    // Click ₹500, switch billing status to Completed, and submit
    fireEvent.click(screen.getByRole('button', { name: '₹500.00' }));
    fireEvent.click(screen.getByRole('button', { name: /^Completed$/i }));
    fireEvent.click(confirmCashBtn);
    expect(onSubmitPayments).toHaveBeenCalledWith(
      [
        {
          paymentMethod: PaymentMethod.CASH,
          amountPaise: 35000,
          tenderedPaise: 50000,
          referenceNote: null,
          confirmedExternalUpiBox: false,
        },
      ],
      'COMPLETED',
    );
  });

  it('validates Split Payment legs against remaining balance and UPI confirmation gate', () => {
    const onSubmitPayments = vi.fn();

    render(
      <PaymentModal
        open={true}
        grandTotalPaise={50000} // ₹500.00
        orderSummaryLabel="Dine-In · 3 items"
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onSubmitPayments={onSubmitPayments}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Split Payment/i }));
    expect(screen.getByTestId('split-remaining-balance').textContent).toBe('₹500.00');

    // Add ₹200 Cash leg
    const legAmountInput = screen.getByLabelText(/Leg Amount/i);
    fireEvent.change(legAmountInput, { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText(/Cash Tendered/i), {
      target: { value: '200' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add CASH Leg/i }));

    // Remaining balance must now be ₹300.00, settle button still disabled
    expect(screen.getByTestId('split-remaining-balance').textContent).toBe('₹300.00');
    const settleBtn = screen.getByRole('button', {
      name: /Allocate Remaining ₹300\.00 to Settle/i,
    }) as HTMLButtonElement;
    expect(settleBtn.disabled).toBe(true);

    // Switch leg method to UPI and try adding without box confirmation -> blocked
    fireEvent.click(screen.getByRole('button', { name: 'UPI Leg' }));
    fireEvent.click(screen.getByRole('button', { name: /Add UPI Leg/i }));
    expect(
      screen.getByText(/Confirm payment on the external UPI payment box before adding/i),
    ).toBeTruthy();

    // Confirm UPI box and add remaining ₹300 UPI leg
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /I verified payment received on the external UPI payment box/i,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Add UPI Leg/i }));

    expect(screen.getByTestId('split-remaining-balance').textContent).toBe('₹0.00');
    const readyBtn = screen.getByRole('button', {
      name: /Settle Split Payment & Generate Invoice/i,
    }) as HTMLButtonElement;
    expect(readyBtn.disabled).toBe(false);

    fireEvent.click(readyBtn);
    expect(onSubmitPayments).toHaveBeenCalledWith(
      [
        {
          paymentMethod: PaymentMethod.CASH,
          amountPaise: 20000,
          tenderedPaise: 20000,
          referenceNote: null,
          confirmedExternalUpiBox: false,
        },
        {
          paymentMethod: PaymentMethod.UPI,
          amountPaise: 30000,
          tenderedPaise: 30000,
          referenceNote: null,
          confirmedExternalUpiBox: true,
        },
      ],
      'PAID',
    );
  });
});
