import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle,
  Download,
  FileWarning,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { EmptyState, ErrorAlert, LoadingState, PageHeader } from '../../components/DataState';
import { Modal } from '../../components/Modal';
import { MoneyText } from '../../components/MoneyText';
import { StatusPill } from '../../components/StatusBadge';
import { api, ApiError } from '../../lib/api';
import { currentMonthYm, formatBps, formatDateTime } from '../../lib/format';
import type { GstPeriodReportResponse, TaxCategoryWithRates } from '../../lib/types';

export function GstReportsPage() {
  const [period, setPeriod] = useState(currentMonthYm());
  const [report, setReport] = useState<GstPeriodReportResponse | null>(null);
  const [taxCategories, setTaxCategories] = useState<TaxCategoryWithRates[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  // Create Tax Category modal
  const [catOpen, setCatOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catHsn, setCatHsn] = useState('996331');
  const [catInclusive, setCatInclusive] = useState(true);
  const [catCgstPct, setCatCgstPct] = useState('2.5');
  const [catSgstPct, setCatSgstPct] = useState('2.5');
  const [catIgstPct, setCatIgstPct] = useState('5');
  const [savingTax, setSavingTax] = useState(false);

  // Add Effective-Dated Tax Rate modal
  const [rateTarget, setRateTarget] = useState<TaxCategoryWithRates | null>(null);
  const [rateCgstPct, setRateCgstPct] = useState('2.5');
  const [rateSgstPct, setRateSgstPct] = useState('2.5');
  const [rateIgstPct, setRateIgstPct] = useState('5');
  const [rateEffectiveFrom, setRateEffectiveFrom] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rep, cats] = await Promise.all([
        api.gst.summary(period),
        api.gst.taxCategories(),
      ]);
      setReport(rep);
      setTaxCategories(cats);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load GST data.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handlePreparePeriod() {
    setPreparing(true);
    setError(null);
    try {
      const updated = await api.gst.prepare(period);
      setReport(updated);
      setNotice(`Period ${period} marked as PREPARED for CA review (not auto-filed on GSTN).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to mark period prepared.');
    } finally {
      setPreparing(false);
    }
  }

  async function handleExportCsv() {
    setError(null);
    try {
      await api.gst.exportCsv(period);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to export GST HSN CSV.');
    }
  }

  async function handleCreateCategory(e: FormEvent) {
    e.preventDefault();
    setSavingTax(true);
    setError(null);
    try {
      await api.gst.createTaxCategory({
        name: catName.trim(),
        hsnSacCode: catHsn.trim(),
        isTaxInclusive: catInclusive,
        cgstBps: Math.round(Number(catCgstPct) * 100),
        sgstBps: Math.round(Number(catSgstPct) * 100),
        igstBps: Math.round(Number(catIgstPct) * 100),
      });
      setCatOpen(false);
      setCatName('');
      setNotice('New configurable GST tax category created and queued for POS sync.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create tax category.');
    } finally {
      setSavingTax(false);
    }
  }

  async function handleAddRate(e: FormEvent) {
    e.preventDefault();
    if (!rateTarget) return;
    setSavingTax(true);
    setError(null);
    try {
      await api.gst.addTaxRate({
        taxCategoryId: rateTarget.id,
        cgstBps: Math.round(Number(rateCgstPct) * 100),
        sgstBps: Math.round(Number(rateSgstPct) * 100),
        igstBps: Math.round(Number(rateIgstPct) * 100),
        effectiveFrom: new Date(rateEffectiveFrom).toISOString(),
      });
      setRateTarget(null);
      setNotice('Effective-dated tax rate scheduled/updated and queued for POS sync.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add effective tax rate.');
    } finally {
      setSavingTax(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="GST Reports & Configurable Tax Rules"
        description="GSTR-1 & GSTR-3B preparation figures, HSN/SAC breakdown, invoice register, credit notes, and effective-dated GST rates."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-copy">
              <span>Period</span>
              <input
                type="month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                className="rounded-lg border border-edge bg-field px-3 py-1.5 text-xs text-ink focus:border-link focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-raised px-3 py-1.5 text-xs font-semibold text-ink hover:bg-field"
            >
              <Download className="h-3.5 w-3.5" />
              Export HSN CSV
            </button>
            <button
              type="button"
              disabled={preparing}
              onClick={() => void handlePreparePeriod()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-action px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-action-hover disabled:opacity-50"
            >
              <CheckCircle className="h-3.5 w-3.5" />
              {preparing ? 'Preparing...' : 'Mark Period Prepared'}
            </button>
          </div>
        }
      />

      {/* Explicit Non-Filing Disclaimer Banner */}
      <div
        role="note"
        className="mb-6 flex items-start gap-3 rounded-xl border border-link/35 bg-tint px-4 py-3 text-ink"
      >
        <FileWarning className="mt-0.5 h-5 w-5 shrink-0 text-link" />
        <div>
          <div className="text-sm font-bold text-link">
            Report Preparation Only — Does not file automatically on GSTN
          </div>
          <p className="mt-0.5 text-xs text-copy">
            All GSTR-1 and GSTR-3B summaries generated below are preparation worksheets compiled
            from synchronized POS invoices and credit notes. Review with your Chartered Accountant
            before filing on the GST portal.
          </p>
        </div>
      </div>

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-good">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorAlert message={error} onRetry={() => void load()} />
        </div>
      )}

      {loading && !report ? (
        <LoadingState label="Compiling GST period registers..." />
      ) : (
        <div className="space-y-6">
          {report && (
            <>
              {/* GST Summary Strip */}
              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <SummaryBox label="Net Taxable Value" paise={report.summary.netTaxablePaise} />
                <SummaryBox label="Net CGST" paise={report.summary.netCgstPaise} />
                <SummaryBox label="Net SGST" paise={report.summary.netSgstPaise} />
                <SummaryBox label="Net IGST" paise={report.summary.netIgstPaise} />
                <SummaryBox
                  label="Net Total GST"
                  paise={report.summary.netTotalTaxPaise}
                  highlight
                />
              </section>

              {/* GSTR-1 & GSTR-3B Preparation Summary Cards */}
              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-line bg-panel p-5">
                  <div className="mb-2 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">
                      GSTR-1 Preparation Summary ({report.periodYm})
                    </h2>
                    <StatusPill tone="amber">Preparation Only</StatusPill>
                  </div>
                  <p className="mb-4 text-xs text-muted">
                    {report.gstr1Preparation.disclaimer}
                  </p>
                  <dl className="space-y-2 rounded-lg border border-line bg-surface p-3.5 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-muted">B2C (Small) Active Invoices</dt>
                      <dd className="tabular-nums font-semibold text-ink">
                        {report.gstr1Preparation.b2cSmallSupplies.invoiceCount}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Credit Notes Issued</dt>
                      <dd className="tabular-nums font-semibold text-ink">
                        {report.gstr1Preparation.creditNotesCount}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">B2C Net Taxable</dt>
                      <dd className="font-semibold text-link">
                        <MoneyText paise={report.gstr1Preparation.b2cSmallSupplies.taxablePaise} />
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">CGST + SGST + IGST</dt>
                      <dd className="font-semibold text-ink">
                        <MoneyText paise={report.gstr1Preparation.b2cSmallSupplies.cgstPaise} /> +{' '}
                        <MoneyText paise={report.gstr1Preparation.b2cSmallSupplies.sgstPaise} /> +{' '}
                        <MoneyText paise={report.gstr1Preparation.b2cSmallSupplies.igstPaise} />
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-xl border border-line bg-panel p-5">
                  <div className="mb-2 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">
                      GSTR-3B Table 3.1(a) Summary ({report.periodYm})
                    </h2>
                    <StatusPill tone="amber">Preparation Only</StatusPill>
                  </div>
                  <p className="mb-4 text-xs text-muted">
                    {report.gstr3bPreparation.disclaimer}
                  </p>
                  <dl className="space-y-2 rounded-lg border border-line bg-surface p-3.5 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-muted">Outward Taxable Supplies</dt>
                      <dd className="font-semibold text-link">
                        <MoneyText
                          paise={report.gstr3bPreparation.table3_1_a_outwardTaxable.taxablePaise}
                        />
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Central Tax (CGST)</dt>
                      <dd className="font-semibold text-ink">
                        <MoneyText
                          paise={report.gstr3bPreparation.table3_1_a_outwardTaxable.cgstPaise}
                        />
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">State/UT Tax (SGST)</dt>
                      <dd className="font-semibold text-ink">
                        <MoneyText
                          paise={report.gstr3bPreparation.table3_1_a_outwardTaxable.sgstPaise}
                        />
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted">Integrated Tax (IGST) / Cess</dt>
                      <dd className="font-semibold text-ink">
                        <MoneyText
                          paise={report.gstr3bPreparation.table3_1_a_outwardTaxable.igstPaise}
                        />{' '}
                        /{' '}
                        <MoneyText
                          paise={report.gstr3bPreparation.table3_1_a_outwardTaxable.cessPaise}
                        />
                      </dd>
                    </div>
                  </dl>
                </div>
              </section>

              {/* HSN / SAC Summary */}
              <section className="rounded-xl border border-line bg-panel p-5">
                <h2 className="mb-3 text-sm font-semibold text-ink">HSN / SAC Summary</h2>
                {report.hsnSummary.length === 0 ? (
                  <EmptyState
                    title="No HSN/SAC tax entries in this month"
                    description="Tax records are automatically generated as POS invoices and credit notes sync."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-line text-copy">
                        <tr>
                          <th className="py-2 font-semibold">HSN / SAC</th>
                          <th className="py-2 text-right font-semibold">Taxable Value</th>
                          <th className="py-2 text-right font-semibold">CGST</th>
                          <th className="py-2 text-right font-semibold">SGST</th>
                          <th className="py-2 text-right font-semibold">IGST</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {report.hsnSummary.map((h) => (
                          <tr key={h.hsnSacCode} className="hover:bg-surface">
                            <td className="py-2 font-mono font-semibold text-ink">
                              {h.hsnSacCode}
                            </td>
                            <td className="py-2 text-right text-link">
                              <MoneyText paise={h.taxablePaise} />
                            </td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText paise={h.cgstPaise} />
                            </td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText paise={h.sgstPaise} />
                            </td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText paise={h.igstPaise} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Invoice-wise GST Register & Credit Notes */}
              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-line bg-panel p-5">
                  <h2 className="mb-3 text-sm font-semibold text-ink">
                    Invoice-wise GST Register ({report.invoiceRegister.length})
                  </h2>
                  <div className="max-h-80 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-line text-copy">
                        <tr>
                          <th className="py-2">Invoice #</th>
                          <th className="py-2">Status</th>
                          <th className="py-2 text-right">Taxable</th>
                          <th className="py-2 text-right">Tax</th>
                          <th className="py-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {report.invoiceRegister.map((inv) => (
                          <tr key={inv.id} className="hover:bg-surface">
                            <td className="py-2 font-mono font-semibold text-ink">
                              {inv.invoiceNumber}
                            </td>
                            <td className="py-2 text-copy">{inv.status}</td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText paise={inv.taxablePaise} />
                            </td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText
                                paise={inv.cgstPaise + inv.sgstPaise + inv.igstPaise}
                              />
                            </td>
                            <td className="py-2 text-right font-semibold text-link">
                              <MoneyText paise={inv.grandTotalPaise} />
                            </td>
                          </tr>
                        ))}
                        {report.invoiceRegister.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-4 text-center text-muted">
                              No invoices issued in {report.periodYm}.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-panel p-5">
                  <h2 className="mb-3 text-sm font-semibold text-ink">
                    Credit Notes ({report.creditNotes.length})
                  </h2>
                  <div className="max-h-80 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-line text-copy">
                        <tr>
                          <th className="py-2">Credit Note #</th>
                          <th className="py-2">Issued</th>
                          <th className="py-2 text-right">Taxable</th>
                          <th className="py-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {report.creditNotes.map((cn) => (
                          <tr key={cn.id} className="hover:bg-surface">
                            <td className="py-2 font-mono font-semibold text-danger">
                              {cn.creditNoteNumber}
                            </td>
                            <td className="py-2 text-muted">{formatDateTime(cn.issuedAt)}</td>
                            <td className="py-2 text-right text-copy">
                              <MoneyText paise={cn.taxablePaise} />
                            </td>
                            <td className="py-2 text-right font-semibold text-ink">
                              <MoneyText paise={cn.totalPaise} />
                            </td>
                          </tr>
                        ))}
                        {report.creditNotes.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-4 text-center text-muted">
                              No credit notes issued in {report.periodYm}.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* Configurable Tax Categories & Effective-Dated Rates */}
          <section className="rounded-xl border border-line bg-panel p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Tax Categories &amp; Effective-Dated Rates (Configurable)
                </h2>
                <p className="text-xs text-muted">
                  All GST percentages are stored as basis points and pushed to POS terminals via
                  CONFIG_UPDATE.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void load()}
                  className="inline-flex items-center gap-1 rounded-lg border border-edge bg-raised px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-field"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reload
                </button>
                <button
                  type="button"
                  onClick={() => setCatOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-action px-3 py-1.5 text-xs font-semibold text-white hover:bg-action-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Tax Category
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {taxCategories.map((tc) => (
                <div
                  key={tc.id}
                  className="rounded-lg border border-line bg-surface p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-ink">{tc.name}</span>{' '}
                      <span className="font-mono text-muted">· HSN {tc.hsnSacCode}</span>{' '}
                      <StatusPill tone={tc.isTaxInclusive ? 'sky' : 'slate'}>
                        {tc.isTaxInclusive ? 'Tax Inclusive' : 'Tax Exclusive'}
                      </StatusPill>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRateTarget(tc);
                        setRateEffectiveFrom(new Date().toISOString().slice(0, 16));
                      }}
                      className="rounded-lg border border-edge bg-raised px-2.5 py-1 font-semibold text-ink hover:bg-field"
                    >
                      + Add Effective Rate
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-1 border-t border-line pt-2">
                    {tc.rates.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-copy">
                          CGST {formatBps(r.cgstBps)} + SGST {formatBps(r.sgstBps)} | IGST{' '}
                          {formatBps(r.igstBps)}
                        </span>
                        <span className="text-muted">
                          Effective from {formatDateTime(r.effectiveFrom)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* New Tax Category Modal */}
      <Modal
        open={catOpen}
        onClose={() => setCatOpen(false)}
        title="Create Configurable Tax Category"
      >
        <form onSubmit={handleCreateCategory} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-copy">Category Name</label>
            <input
              type="text"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Beverages 12%"
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink placeholder:text-muted focus:border-link focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-copy">HSN / SAC Code</label>
            <input
              type="text"
              value={catHsn}
              onChange={(e) => setCatHsn(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 font-mono text-ink focus:border-link focus:outline-none"
              required
            />
          </div>
          <label className="flex items-center gap-2 font-medium text-copy">
            <input
              type="checkbox"
              checked={catInclusive}
              onChange={(e) => setCatInclusive(e.target.checked)}
            />
            Prices are GST-Inclusive
          </label>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-semibold text-copy">CGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={catCgstPct}
                onChange={(e) => setCatCgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">SGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={catSgstPct}
                onChange={(e) => setCatSgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">IGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={catIgstPct}
                onChange={(e) => setCatIgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCatOpen(false)}
              className="rounded-lg border border-edge bg-raised px-4 py-2 font-semibold text-ink hover:bg-field"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTax}
              className="rounded-lg bg-action px-4 py-2 font-semibold text-white hover:bg-action-hover"
            >
              {savingTax ? 'Saving...' : 'Create Tax Category'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Effective-Dated Tax Rate Modal */}
      <Modal
        open={rateTarget !== null}
        onClose={() => setRateTarget(null)}
        title={rateTarget ? `Schedule / Update Rate — ${rateTarget.name}` : 'Add Tax Rate'}
      >
        <form onSubmit={handleAddRate} className="space-y-3 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-semibold text-copy">CGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={rateCgstPct}
                onChange={(e) => setRateCgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">SGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={rateSgstPct}
                onChange={(e) => setRateSgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-copy">IGST (%)</label>
              <input
                type="number"
                step="0.01"
                value={rateIgstPct}
                onChange={(e) => setRateIgstPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-field px-2.5 py-2 text-ink focus:border-link focus:outline-none"
                required
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-copy">Effective From</label>
            <input
              type="datetime-local"
              value={rateEffectiveFrom}
              onChange={(e) => setRateEffectiveFrom(e.target.value)}
              className="w-full rounded-lg border border-edge bg-field px-3 py-2 text-ink focus:border-link focus:outline-none"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRateTarget(null)}
              className="rounded-lg border border-edge bg-raised px-4 py-2 font-semibold text-ink hover:bg-field"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTax}
              className="rounded-lg bg-action px-4 py-2 font-semibold text-white hover:bg-action-hover"
            >
              {savingTax ? 'Saving...' : 'Save Rate'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function SummaryBox({
  label,
  paise,
  highlight = false,
}: {
  label: string;
  paise: number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        highlight
          ? 'border-link/40 bg-surface'
          : 'border-line bg-panel'
      }`}
    >
      <div className={`text-xs font-medium ${highlight ? 'text-copy' : 'text-muted'}`}>
        {label}
      </div>
      <div
        className={`mt-1 text-lg font-bold ${
          highlight ? 'text-link' : 'text-ink'
        }`}
      >
        <MoneyText paise={paise} />
      </div>
    </div>
  );
}
