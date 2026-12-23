import React, { useEffect, useState } from 'react';
import { Check, Printer } from 'lucide-react';
import { Modal } from '../../components/ui';

export function KotModal({
  open,
  kotNumber,
  orderNumber,
  kotText58,
  kotText80,
  defaultWidthMm = 80,
  onClose,
}: {
  open: boolean;
  kotNumber: string;
  orderNumber: string;
  kotText58: string;
  kotText80: string;
  defaultWidthMm?: number;
  onClose: () => void;
}) {
  const [widthMm, setWidthMm] = useState<58 | 80>(defaultWidthMm === 58 ? 58 : 80);

  useEffect(() => {
    setWidthMm(defaultWidthMm === 58 ? 58 : 80);
  }, [defaultWidthMm, open]);

  const activeText = widthMm === 58 ? kotText58 : kotText80;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`KOT ${kotNumber}`}
      subtitle={`Order ${orderNumber} · Kitchen Ticket (${widthMm}mm)`}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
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
              58mm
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
              80mm
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#E7BB58] px-4 py-2 text-sm font-bold text-[#0B1220] transition hover:bg-[#F0C96E]"
          >
            <Printer className="h-4 w-4" />
            Print KOT
          </button>
        </div>

        <div className="flex justify-center rounded-xl border border-[#344158] bg-[#0B1220] p-4">
          <pre
            id="thermal-receipt-print-area"
            className={`overflow-x-auto rounded border border-[#46536A] bg-white p-3.5 font-mono text-[11px] leading-snug text-black shadow-lg whitespace-pre ${
              widthMm === 58 ? 'w-[250px]' : 'w-[340px]'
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
          Done / Next Order
        </button>
      </div>
    </Modal>
  );
}
