'use client';

import React, { useState, useMemo } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { DatePicker } from '@/components/ui/DatePicker';
import { useToast } from '@/components/ui/Toast';
import { hrApi } from '@/lib/api/hr';
import { LeaveType } from '@petals/types';

interface ApplyLeaveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  casualLeaveRemaining?: number;
  balances?: Record<LeaveType, number>;
}

export function ApplyLeaveModal({
  isOpen,
  onClose,
  onSuccess,
  casualLeaveRemaining = 8,
  balances,
}: ApplyLeaveModalProps) {
  const { showToast } = useToast();
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [toDate, setToDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Compute number of days
  const computedDays = useMemo(() => {
    if (!fromDate || !toDate) return 1;
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const diffTime = to.getTime() - from.getTime();
    if (diffTime < 0) return 0;
    return Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
  }, [fromDate, toDate]);

  const remainingBalance = balances?.[LeaveType.CASUAL] ?? casualLeaveRemaining;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedDays <= 0) {
      showToast('End date cannot be earlier than start date', 'error');
      return;
    }
    if (!reason.trim()) {
      showToast('Please state a reason for your leave request', 'error');
      return;
    }
    if (computedDays > remainingBalance) {
      showToast(
        `Insufficient casual leave. You have ${remainingBalance} days available, but requested ${computedDays} days.`,
        'error',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await hrApi.createLeave({
        leaveType: LeaveType.CASUAL,
        fromDate,
        toDate,
        reason: reason.trim(),
      });

      showToast(`Leave request for ${computedDays} ${computedDays === 1 ? 'day' : 'days'} submitted for Director approval`, 'success');
      onSuccess();
      onClose();
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to submit leave request';
      showToast(errMsg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Apply for Leave"
      maxWidth="max-w-[460px]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-purple-50/70 border border-[#E6D8F1] rounded-btn p-3 text-xs flex items-center justify-between">
          <div>
            <span className="text-gray-600 font-medium">Available Casual Leave:</span>
            <span className="block text-[11px] text-gray-500">Earn 1 day per month · Cumulative</span>
          </div>
          <span className="font-bold text-sm text-purple-600">
            {remainingBalance} days
          </span>
        </div>

        <Select
          label="Leave Type"
          required
          value={LeaveType.CASUAL}
          onChange={() => {}}
          options={[
            { value: LeaveType.CASUAL, label: `Casual Leave (${remainingBalance} days remaining)` },
          ]}
        />

        <div className="grid grid-cols-2 gap-3">
          <DatePicker
            label="From Date"
            required
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              if (new Date(e.target.value) > new Date(toDate)) {
                setToDate(e.target.value);
              }
            }}
          />

          <DatePicker
            label="To Date"
            required
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        <div className="flex items-center justify-between text-xs text-gray-500 font-medium px-1">
          <span>Duration:</span>
          <span className="text-purple-600 font-semibold">{computedDays} {computedDays === 1 ? 'working day' : 'working days'}</span>
        </div>

        <Input
          label="Reason / Notes"
          required
          placeholder="e.g. Personal commitment / family function"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />

        <div className="pt-4 border-t border-[#E6D8F1]/40 flex items-center justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Submitting…' : 'Submit for Approval'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
