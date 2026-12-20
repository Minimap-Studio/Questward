"use client";

import type { ReactNode } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";

// A confirmation on the same Headless UI Dialog pattern as components/Modal.tsx,
// which has fixed content. Headless UI traps focus, closes on Escape and returns
// focus to the button that opened it.
const ConfirmDialog = ({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  // While a request is in flight both buttons are off, so it cannot be sent twice.
  busy?: boolean;
}) => (
  <Dialog open={open} onClose={onCancel} className="relative z-50">
    <DialogBackdrop className="fixed inset-0 bg-black/40" />
    <div className="fixed inset-0 flex items-center justify-center p-4">
      <DialogPanel className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-box bg-base-100 p-6 space-y-4 shadow-xl">
        <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
        <div className="space-y-2">{children}</div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm}>
            {busy && <span className="loading loading-spinner loading-xs"></span>}
            {confirmLabel}
          </button>
        </div>
      </DialogPanel>
    </div>
  </Dialog>
);

export default ConfirmDialog;
