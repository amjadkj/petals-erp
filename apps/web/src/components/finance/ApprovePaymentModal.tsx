'use client';

import React, { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { financeApi } from '@/lib/api/finance';
import { formatINR, formatDateSafe } from '@/lib/formatters';
import { PaymentMethod } from '@petals/types';
import { CheckCircle2 } from 'lucide-react';

export interface ApprovePaymentTarget {
  invoiceId: string;
  invoiceNo?: string;
  clientName?: string;
  therapistName?: string;
  sessionDate?: string;
  totalAmount: number;
  balanceDue: number;
}

interface ApprovePaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  target: ApprovePaymentTarget | null;
}

export function ApprovePaymentModal({
  isOpen,
  onClose,
  onSuccess,
  target,
}: ApprovePaymentModalProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>(PaymentMethod.UPI);
  const [receiptNo, setReceiptNo] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen && target) {
      const due = target.balanceDue > 0 ? target.balanceDue : target.totalAmount;
      setAmount(String(due));
      setMethod(PaymentMethod.UPI);
      setReceiptNo('');
    }
  }, [isOpen, target]);

  if (!target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!numericAmount || numericAmount <= 0) {
      showToast('Enter a valid payment amount', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      await financeApi.recordPayment(target.invoiceId, {
        amount: numericAmount,
        method,
        ...(receiptNo.trim() ? { receiptNo: receiptNo.trim() } : {}),
      });

      showToast(
        `Payment of ${formatINR(numericAmount)} approved and marked Paid`,
        'success',
      );
      queryClient.invalidateQueries({ queryKey: ['client-payments'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['appointment-payment'] });
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      onSuccess?.();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Failed to approve payment', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Approve Session Payment"
      maxWidth="max-w-[440px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-purple-50/70 border border-[#E6D8F1] rounded-btn p-3.5 text-xs space-y-1.5">
          <div className="flex items-center justify-between font-semibold text-ink">
            <span>{target.clientName || target.invoiceNo || 'Session Invoice'}</span>
            {target.invoiceNo && (
              <span className="font-mono text-purple-700">{target.invoiceNo}</span>
            )}
          </div>
          {(target.sessionDate || target.therapistName) && (
            <div className="text-gray-600">
              {target.sessionDate ? formatDateSafe(target.sessionDate, 'EEE, dd MMM yyyy') : ''}
              {target.sessionDate && target.therapistName ? ' · ' : ''}
              {target.therapistName || ''}
            </div>
          )}
          <div className="flex items-center justify-between pt-1 border-t border-[#E6D8F1]/60">
            <span className="text-gray-600">Session Rate / Total:</span>
            <span className="font-semibold text-ink">{formatINR(target.totalAmount)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-gray-600">Pending Balance:</span>
            <span className="font-bold text-amber-700">{formatINR(target.balanceDue)}</span>
          </div>
        </div>

        <Input
          label="Amount to Approve (₹)"
          type="number"
          min="1"
          step="0.01"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />

        <Select
          label="Payment Method"
          required
          value={method}
          onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          options={[
            { value: PaymentMethod.UPI, label: 'UPI' },
            { value: PaymentMethod.CASH, label: 'Cash' },
            { value: PaymentMethod.CARD, label: 'Card' },
            { value: PaymentMethod.BANK_TRANSFER, label: 'Bank Transfer' },
          ]}
        />

        <Input
          label="Receipt Reference (Optional)"
          placeholder="Auto-generated if left blank"
          value={receiptNo}
          onChange={(e) => setReceiptNo(e.target.value)}
        />

        <div className="pt-3 border-t border-[#E6D8F1]/40 flex items-center justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="teal"
            disabled={isSubmitting}
            className="flex items-center gap-1.5 font-semibold"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isSubmitting ? 'Approving...' : 'Approve & Mark Paid'}</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
}
