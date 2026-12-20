import React, { useState } from 'react';
import { Printer, Check } from 'lucide-react';
import { Modal } from '../../components/ui';

export function ReceiptModal({
  open,
  title,
  receiptText58,
  receiptText80,
  defaultWidthMm = 80,
  onClose,
  onRequestThermalPrint,
}: {
  open: boolean;
  title: string;
  receiptText58: string;
  receiptText80: string;
  defaultWidthMm?: number;
  onClose: () => void;
  onRequestThermalPrint?: (widthMm: 58 | 80) => Promise<void> | void;
}) {
  const [widthMm, setWidthMm] = useState<58 | 80>(defaultWidthMm === 58 ? 58 : 80);
  const [printing, setPrinting] = useState(false);

  const activeText = widthMm === 58 ? receiptText58 : receiptText80;

  const handlePrint = async () => {
    setPrinting(true);
    try {
      if (onRequestThermalPrint) {
        await onRequestThermalPrint(widthMm);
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
      subtitle="Thermal Receipt Preview"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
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

          <button
            type="button"
            onClick={handlePrint}
            disabled={printing}
            className="inline-flex items-center gap-2 rounded-xl bg-[#E7BB58] px-4 py-2 text-sm font-bold text-[#0B1220] shadow-sm transition hover:bg-[#F0C96E] disabled:opacity-60"
          >
            <Printer className="h-4 w-4" />
            {printing ? 'Printing...' : `Print ${widthMm}mm`}
          </button>
        </div>

        <div className="flex justify-center rounded-xl border border-[#344158] bg-[#0B1220] p-4">
          {/* Physical thermal receipt paper intentionally kept white/black for accurate print preview */}
          <pre
            id="thermal-receipt-print-area"
            className={`overflow-x-auto rounded border border-[#46536A] bg-white p-3.5 font-mono text-[11px] leading-snug text-black shadow-lg whitespace-pre ${
              widthMm === 58 ? 'w-[240px]' : 'w-[340px]'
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
