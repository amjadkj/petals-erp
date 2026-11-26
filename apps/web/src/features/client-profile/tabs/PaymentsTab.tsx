'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DataTable, Column } from '@/components/ui/DataTable';
import { StatusChip } from '@/components/ui/StatusChip';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { clientsApi } from '@/lib/api/clients';
import { formatINR, formatDateSafe } from '@/lib/formatters';
import { InvoiceStatus, SessionPaymentDto } from '@petals/types';

interface PaymentsTabProps {
  clientId: string;
}

export function PaymentsTab({ clientId }: PaymentsTabProps) {
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['client-payments', clientId, statusFilter, fromDate, toDate],
    queryFn: async () => {
      const res = await clientsApi.getClientPayments(clientId, {
        status: statusFilter !== 'ALL' ? (statusFilter as InvoiceStatus) : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
      });
      return res?.data ?? { summary: { totalBilled: 0, totalPaid: 0, balanceDue: 0 }, data: [] };
    },
    enabled: !!clientId,
  });

  const summary = data?.summary ?? { totalBilled: 0, totalPaid: 0, balanceDue: 0 };
  const rows = data?.data ?? [];

  const columns: Column<SessionPaymentDto>[] = [
    {
      key: 'sessionDate',
      header: 'Session Date',
      render: (row) => (
        <span className="text-xs font-medium text-ink">{formatDateSafe(row.sessionDate)}</span>
      ),
    },
    {
      key: 'invoiceNo',
      header: 'Invoice No',
      render: (row) => (
        <span className="text-xs font-mono text-gray-700">{row.invoiceNo}</span>
      ),
    },
    {
      key: 'therapistName',
      header: 'Therapist',
      render: (row) => <span className="text-xs text-gray-700">{row.therapistName}</span>,
    },
    {
      key: 'departmentName',
      header: 'Department',
      render: (row) => <span className="text-xs text-gray-600">{row.departmentName}</span>,
    },
    {
      key: 'sessionAmount',
      header: 'Amount',
      render: (row) => (
        <span className="text-xs font-semibold text-ink">{formatINR(row.sessionAmount)}</span>
      ),
    },
    {
      key: 'paidAmount',
      header: 'Paid',
      render: (row) => (
        <span className="text-xs font-medium text-teal-700">{formatINR(row.paidAmount)}</span>
      ),
    },
    {
      key: 'balanceDue',
      header: 'Pending',
      render: (row) => (
        <span className="text-xs font-semibold text-amber-700">{formatINR(row.balanceDue)}</span>
      ),
    },
    {
      key: 'invoiceStatus',
      header: 'Status',
      render: (row) => <StatusChip status={row.invoiceStatus} />,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Total Amount</p>
          <p className="text-2xl font-quicksand font-bold text-ink mt-1">
            {formatINR(summary.totalBilled)}
          </p>
        </div>
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Paid Amount</p>
          <p className="text-2xl font-quicksand font-bold text-teal-700 mt-1">
            {formatINR(summary.totalPaid)}
          </p>
        </div>
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Amount Pending</p>
          <p className="text-2xl font-quicksand font-bold text-amber-700 mt-1">
            {formatINR(summary.balanceDue)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4 flex flex-wrap items-center gap-3">
        <div className="w-44">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by payment status"
            options={[
              { value: 'ALL', label: 'All Statuses' },
              { value: InvoiceStatus.PENDING, label: 'Pending' },
              { value: InvoiceStatus.PAID, label: 'Paid' },
              { value: InvoiceStatus.ADVANCE, label: 'Advance' },
            ]}
          />
        </div>
        <div className="w-40">
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
          />
        </div>
        <div className="w-40">
          <Input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E6D8F1]/60 rounded-card overflow-hidden">
        <DataTable
          columns={columns}
          data={rows}
          keyExtractor={(row) => row.invoiceId}
          isLoading={isLoading}
          emptyState={
            <div className="py-10 text-center text-xs text-gray-500">
              No session invoices recorded for this client yet.
            </div>
          }
        />
      </div>
    </div>
  );
}
