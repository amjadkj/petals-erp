'use client';

import React, { ReactNode, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';

export interface DeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title?: string;
  itemName?: string;
  description?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  isLoading?: boolean;
}

export function DeleteConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title = 'Confirm Deletion',
  itemName,
  description,
  confirmText = 'Delete',
  cancelText = 'Cancel',
  isLoading,
}: DeleteConfirmDialogProps) {
  const [internalLoading, setInternalLoading] = useState(false);
  const busy = isLoading ?? internalLoading;

  const handleConfirm = async () => {
    try {
      setInternalLoading(true);
      await onConfirm();
    } finally {
      setInternalLoading(false);
    }
  };

  return (
    <ConfirmDialog
      isOpen={isOpen}
      onClose={() => {
        if (!busy) onClose();
      }}
      onConfirm={handleConfirm}
      title={title}
      confirmText={confirmText}
      cancelText={cancelText}
      destructive
      isLoading={busy}
      description={
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-danger-bg text-danger flex items-center justify-center shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="text-sm text-gray-600 leading-relaxed">
            {description ?? (
              <>
                Are you sure you want to delete{' '}
                {itemName ? (
                  <strong className="text-ink font-semibold">{itemName}</strong>
                ) : (
                  'this item'
                )}
                ? This action cannot be undone.
              </>
            )}
          </div>
        </div>
      }
    />
  );
}
