'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DataTable, Column } from '@/components/ui/DataTable';
import { StatusChip } from '@/components/ui/StatusChip';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { ApprovePaymentModal, type ApprovePaymentTarget } from '@/components/finance/ApprovePaymentModal';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { clientsApi } from '@/lib/api/clients';
import { formatINR, formatDateSafe } from '@/lib/formatters';
import { AppModule, InvoiceStatus, PermissionAction, SessionPaymentDto } from '@petals/types';
import { CheckCircle2 } from 'lucide-react';

interface PaymentsTabProps {
  clientId: string;
  clientName?: string;
}

export function PaymentsTab({ clientId, clientName }: PaymentsTabProps) {
  const { can } = usePermissions();
  const canApprovePayment = can(AppModule.FINANCIAL_PAYMENTS, PermissionAction.CREATE);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [approvalTarget, setApprovalTarget] = useState<ApprovePaymentTarget | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['client-payments', clientId, statusFilter, fromDate, toDate],
    queryFn: async () => {
      const res: any = await clientsApi.getClientPayments(clientId, {
        status: statusFilter !== 'ALL' ? (statusFilter as InvoiceStatus) : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
      });
      const payload =
        res?.summary && Array.isArray(res?.data) ? res : res?.data;
      return payload ?? { summary: { totalBilled: 0, totalPaid: 0, balanceDue: 0 }, data: [] };
    },
    enabled: !!clientId,
  });

  const summary = data?.summary ?? { totalBilled: 0, totalPaid: 0, balanceDue: 0 };
  const rows = data?.data ?? [];

  const columns: Column<SessionPaymentDto>[] = [
    {
      key: 'sessionDate',
      header: 'Appointment Day',
      isTitle: true,
      render: (row) => (
        <div>
          <span className="text-xs font-semibold text-ink block">
            {formatDateSafe(row.sessionDate, 'EEE, dd MMM yyyy')}
          </span>
          <span className="text-[11px] text-gray-500">
            {formatDateSafe(row.sessionDate, 'hh:mm a')}
          </span>
        </div>
      ),
    },
    {
      key: 'invoiceNo',
      header: 'Invoice No',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-mono text-gray-700">{row.invoiceNo}</span>
      ),
    },
    {
      key: 'therapistName',
      header: 'Therapist',
      isSecondary: true,
      render: (row) => (
        <div>
          <span className="text-xs font-medium text-ink block">{row.therapistName}</span>
          {row.departmentName && row.departmentName !== '—' && (
            <span className="text-[11px] text-gray-500">{row.departmentName}</span>
          )}
        </div>
      ),
    },
    {
      key: 'sessionRate',
      header: 'Session Rate',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-semibold text-ink">
          {formatINR(row.sessionRate ?? row.sessionAmount)}
        </span>
      ),
    },
    {
      key: 'paidAmount',
      header: 'Paid',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-medium text-teal-700">{formatINR(row.paidAmount)}</span>
      ),
    },
    {
      key: 'balanceDue',
      header: 'Pending',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-semibold text-amber-700">{formatINR(row.balanceDue)}</span>
      ),
    },
    {
      key: 'invoiceStatus',
      header: 'Status',
      isStatus: true,
      render: (row) => <StatusChip status={row.invoiceStatus} />,
    },
    ...(canApprovePayment
      ? [
          {
            key: 'actions',
            header: 'Action',
            render: (row: SessionPaymentDto) => {
              if (row.invoiceStatus === InvoiceStatus.PENDING && row.balanceDue > 0) {
                return (
                  <Button
                    type="button"
                    variant="teal"
                    onClick={(e) => {
                      e.stopPropagation();
                      setApprovalTarget({
                        invoiceId: row.invoiceId,
                        invoiceNo: row.invoiceNo,
                        clientName,
                        therapistName: row.therapistName,
                        sessionDate: row.sessionDate,
                        totalAmount: row.sessionRate ?? row.sessionAmount,
                        balanceDue: row.balanceDue,
                      });
                    }}
                    className="h-7 px-2.5 text-xs flex items-center gap-1 font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve</span>
                  </Button>
                );
              }
              return (
                <span className="text-xs font-medium text-teal-700">Approved</span>
              );
            },
          } as Column<SessionPaymentDto>,
        ]
      : []),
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
              No session payments recorded for this client yet.
            </div>
          }
        />
      </div>

      {approvalTarget && (
        <ApprovePaymentModal
          isOpen={!!approvalTarget}
          onClose={() => setApprovalTarget(null)}
          target={approvalTarget}
        />
      )}
    </div>
  );
}
