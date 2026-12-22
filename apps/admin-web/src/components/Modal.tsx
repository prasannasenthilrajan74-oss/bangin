import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

/** Use the browser's modal stack to contain focus and dismiss only the topmost surface. */
export function DialogSurface({
  open, onClose, title, children, className,
}: DialogProps & { className: string }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close?.();
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={ref}
      className={`workspace-dialog ${className}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {children}
    </dialog>
  );
}

/** Keep the title and exit control visible during long edits. */
function Panel({ drawer, width, ...props }: DialogProps & { drawer: boolean; width: string }) {
  const { title, subtitle, children, onClose } = props;
  return (
    <DialogSurface {...props} className={`${width} ${drawer ? 'side-dialog' : 'center-dialog'}`}>
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={drawer ? 'Close drawer' : 'Close modal'} className="icon-button">
          <X size={18} />
        </button>
      </div>
      <div className="overflow-y-auto p-5">{children}</div>
    </DialogSurface>
  );
}

/** Show a focused form without navigating away from the underlying list. */
export function Modal({ maxWidthClass = 'max-w-lg', ...props }: DialogProps & { maxWidthClass?: string }) {
  return <Panel {...props} drawer={false} width={maxWidthClass} />;
}

/** Place record details beside the page for quick inspection. */
export function Drawer({ widthClass = 'max-w-2xl', ...props }: DialogProps & { widthClass?: string }) {
  return <Panel {...props} drawer width={widthClass} />;
}
