import React, { useEffect, useState } from 'react';
import { Check, FileText, Printer, ReceiptText } from 'lucide-react';
import { Modal } from '../../components/ui';

export type ReceiptDocType = 'BILL' | 'INVOICE';

export function ReceiptModal({
  open,
  title,
  receiptText58,
  receiptText80,
  billText58,
  billText80,
  invoiceText58,
  invoiceText80,
  defaultWidthMm = 80,
  defaultDocType = 'BILL',
  onClose,
  onRequestThermalPrint,
}: {
  open: boolean;
  title: string;
  receiptText58: string;
  receiptText80: string;
  billText58?: string;
  billText80?: string;
  invoiceText58?: string;
  invoiceText80?: string;
  defaultWidthMm?: number;
  defaultDocType?: ReceiptDocType;
  onClose: () => void;
  onRequestThermalPrint?: (widthMm: 58 | 80, docType: ReceiptDocType) => Promise<void> | void;
}) {
  const hasSeparateFormats = Boolean(
    (billText58 || billText80) && (invoiceText58 || invoiceText80),
  );
  const [docType, setDocType] = useState<ReceiptDocType>(defaultDocType);
  const [widthMm, setWidthMm] = useState<58 | 80>(defaultWidthMm === 58 ? 58 : 80);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    setDocType(defaultDocType);
  }, [defaultDocType, open]);

  useEffect(() => {
    setWidthMm(defaultWidthMm === 58 ? 58 : 80);
  }, [defaultWidthMm, open]);

  const activeText = hasSeparateFormats
    ? docType === 'BILL'
      ? widthMm === 58
        ? (billText58 ?? receiptText58)
        : (billText80 ?? receiptText80)
      : widthMm === 58
        ? (invoiceText58 ?? receiptText58)
        : (invoiceText80 ?? receiptText80)
    : widthMm === 58
      ? receiptText58
      : receiptText80;

  const docLabel =
    hasSeparateFormats
      ? docType === 'BILL'
        ? 'Customer Bill'
        : 'Tax Invoice'
      : defaultDocType === 'BILL'
        ? 'Customer Bill'
        : 'Tax Invoice';

  const handlePrint = async () => {
    setPrinting(true);
    try {
      if (onRequestThermalPrint) {
        await onRequestThermalPrint(widthMm, docType);
      }
      window.print();
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={`${docLabel} · ${widthMm}mm Thermal Preview`}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {hasSeparateFormats && (
              <div className="inline-flex rounded-lg border border-[#344158] bg-[#0B1220] p-1">
                <button
                  type="button"
                  onClick={() => setDocType('BILL')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition ${
                    docType === 'BILL'
                      ? 'bg-[#E7BB58] text-[#0B1220]'
                      : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                  }`}
                >
                  <ReceiptText className="h-3.5 w-3.5" />
                  Customer Bill
                </button>
                <button
                  type="button"
                  onClick={() => setDocType('INVOICE')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition ${
                    docType === 'INVOICE'
                      ? 'bg-[#E7BB58] text-[#0B1220]'
                      : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Tax Invoice
                </button>
              </div>
            )}

            <div className="inline-flex rounded-lg border border-[#344158] bg-[#0B1220] p-1">
              <button
                type="button"
                onClick={() => setWidthMm(58)}
                className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
                  widthMm === 58
                    ? 'bg-[#243E8C] text-[#F2F5FC]'
                    : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                }`}
              >
                58mm Roll
              </button>
              <button
                type="button"
                onClick={() => setWidthMm(80)}
                className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
                  widthMm === 80
                    ? 'bg-[#243E8C] text-[#F2F5FC]'
                    : 'text-[#B8C4D9] hover:bg-[#202B40] hover:text-[#F2F5FC]'
                }`}
              >
                80mm Roll
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrint}
            disabled={printing}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-[#E7BB58] px-4 py-2 text-sm font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:opacity-60"
          >
            <Printer className="h-4 w-4" />
            {printing ? 'Printing...' : `Print ${docLabel}`}
          </button>
        </div>

        <div className="flex justify-center rounded-xl border border-[#344158] bg-[#0B1220] p-4">
          {/* Physical thermal paper intentionally kept black-on-white for print fidelity */}
          <pre
            id="thermal-receipt-print-area"
            className={`overflow-x-auto rounded border border-[#46536A] bg-white p-3.5 font-mono text-[11px] leading-snug text-black shadow-lg whitespace-pre ${
              widthMm === 58 ? 'w-[250px]' : 'w-[360px]'
            }`}
          >
            {activeText}
          </pre>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#243E8C] px-5 py-3 text-sm font-bold text-[#F2F5FC] transition hover:bg-[#2E4FA8]"
        >
          <Check className="h-4 w-4" />
          Done / New Bill
        </button>
      </div>
    </Modal>
  );
}
