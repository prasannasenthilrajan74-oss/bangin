import { createPortal } from 'react-dom';
import { formatBps, formatDateTime, formatPaise } from '../../lib/format';
import type { InvoiceDetailDto } from '../../lib/ipc';
import './taxInvoice.css';

const small = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const scales = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']] as const;

/** Split whole numbers at Indian grouping boundaries for the printed amount. */
function words(value: number): string {
  for (const [size, label] of scales) {
    if (value >= size) {
      const rest = value % size;
      return `${words(Math.floor(value / size))} ${label}${rest ? ' ' + words(rest) : ''}`;
    }
  }
  if (value < 20) return small[value]!;
  return tens[Math.floor(value / 10)]! + (value % 10 ? ' ' + small[value % 10] : '');
}

/** Use integer paise throughout so the written amount matches the stored bill. */
export function amountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) return 'Amount unavailable';
  const fraction = paise % 100;
  return `Indian Rupees ${words(Math.floor(paise / 100))}${fraction ? ' and ' + words(fraction) + ' Paise' : ''} Only`;
}

/** Keep the invoice printable even when an older add-on snapshot is malformed. */
function addonNames(json: string): string {
  if (!json) return '';
  try {
    const entries: unknown = JSON.parse(json);
    if (Array.isArray(entries)) {
      return entries.map((item: unknown) =>
        item && typeof item === 'object' && 'name' in item && typeof item.name === 'string'
          ? item.name : 'Unnamed add-on',
      ).join(', ');
    }
  } catch {
    return 'Add-on details unavailable';
  }
  return 'Add-on details unavailable';
}

/** Print the saved transaction independently of the current menu and modal scroll position. */
export function TaxInvoice({ detail }: { detail: InvoiceDetailDto }) {
  const { invoice: bill, items, payments } = detail;
  const paid = payments.reduce((sum, payment) => sum + payment.amountPaise, 0);
  const totals: [string, number][] = [['Sub total', bill.subtotalPaise]];
  if (bill.discountPaise) totals.push(['Discount', -bill.discountPaise]);
  totals.push(['Taxable value', bill.taxablePaise]);
  for (const key of ['cgst', 'sgst', 'igst'] as const) {
    const amount = bill[`${key}Paise`];
    const rates = new Set(items.map(item => item[`${key}RateBps`]));
    if (!amount && ![...rates].some(rate => rate > 0)) continue;
    const rate = rates.size === 1 ? ' (' + formatBps([...rates][0]!) + ')' : '';
    totals.push([key.toUpperCase() + rate, amount]);
  }
  totals.push(['Round off', bill.roundOffPaise], ['Total amount', bill.grandTotalPaise], ['Amount paid', paid]);
  if (!bill.cancelledAt && bill.status !== 'CANCELLED') {
    totals.push(['Balance amount', bill.grandTotalPaise - paid]);
  }
  const sheet = (
    <article className="tax-sheet" aria-label="A4 tax invoice">
      <header>
        <div className="seller">
          <div className="wordmark">Bangin’</div>
          <strong>{bill.shopNameSnapshot}</strong>
          <div>{bill.shopAddressSnapshot}</div>
          <div>GSTIN: {bill.shopGstinSnapshot || '—'}</div>
        </div>
        <div className="invoice-meta">
          <h2>TAX INVOICE</h2>
          <div>Invoice No. <b>{bill.invoiceNumber}</b></div>
          <div>Invoice date <span>{formatDateTime(bill.issuedAt)}</span></div>
          <div>State code <span>{bill.shopStateCode || '—'}</span></div>
          <div>Payment <span>{payments.map(p => p.paymentMethod).join(' + ') || '—'}</span></div>
          <div>Status <b>{bill.status}</b></div>
        </div>
      </header>
      <section className="buyer">
        <b>To</b>
        <div>{bill.customerId ? 'Customer ID: ' + bill.customerId : 'Walk-in customer'}</div>
      </section>
      <table>
        <thead><tr>
          <th>SN</th><th>Description</th><th>HSN / SAC</th><th>Qty</th>
          <th>Price</th><th>Tax</th><th>Total</th>
        </tr></thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={item.id}>
              <td>{index + 1}</td>
              <td>
                <b>{item.productNameSnapshot}</b>
                <div>{item.variantNameSnapshot}</div>
                <div>{addonNames(item.addonsSnapshotJson)}</div>
                {!!item.discountPaise && <div>Discount {formatPaise(item.discountPaise)}</div>}
              </td>
              <td>{item.hsnSacSnapshot || '—'}</td>
              <td>{item.quantity}</td>
              <td>{formatPaise(item.unitPricePaise + item.addonsTotalPaise)}</td>
              <td>{formatBps(item.cgstRateBps + item.sgstRateBps + item.igstRateBps)}</td>
              <td>{formatPaise(item.lineTotalPaise)}</td>
            </tr>
          ))}
          {items.length < 6 && <tr aria-hidden="true" style={{ height: (6 - items.length) * 38 }}>
            {Array.from({ length: 7 }, (_, index) => <td key={index} />)}
          </tr>}
        </tbody>
      </table>
      <section className="invoice-summary">
        <div><b>Amount in words</b><div>{amountInWords(bill.grandTotalPaise)}</div></div>
        <dl>
          {totals.map(([label, amount]) => (
            <div key={label} className={label === 'Total amount' ? 'grand-total' : ''}>
              <dt>{label}</dt><dd>{formatPaise(amount)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <footer>
        <div><b>Declaration</b><div>This invoice reflects the items and taxes recorded at the time of sale.</div></div>
        <div><b>For {bill.shopNameSnapshot}</b><span>Authorised signatory</span></div>
      </footer>
      <p>This is a software-generated invoice.</p>
    </article>
  );
  return (
    <>
      <div className="tax-preview">{sheet}</div>
      {createPortal(<div className="tax-print" aria-hidden="true">{sheet}</div>, document.body)}
    </>
  );
}
