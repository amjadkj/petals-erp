'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { DataTable, Column } from '@/components/ui/DataTable';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { financeApi } from '@/lib/api/finance';
import { formatINR } from '@/lib/formatters';
import { ClientPaymentSummaryDto, ClientStatus } from '@petals/types';
import { Search, ArrowUpRight } from 'lucide-react';

interface ClientWisePaymentsTabProps {
  branchId?: string;
}

export function ClientWisePaymentsTab({ branchId }: ClientWisePaymentsTabProps) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'client-payments', branchId, search, statusFilter],
    queryFn: async () => {
      const res: any = await financeApi.getClientWisePayments({
        branchId,
        search: search.trim() || undefined,
        status: statusFilter !== 'ALL' ? (statusFilter as ClientStatus) : undefined,
      });
      const payload =
        res?.summary && Array.isArray(res?.data) ? res : res?.data;
      return (
        payload ?? {
          summary: { totalBilled: 0, totalPaid: 0, balanceDue: 0 },
          data: [],
          total: 0,
        }
      );
    },
  });

  const summary = data?.summary ?? { totalBilled: 0, totalPaid: 0, balanceDue: 0 };
  const rows = data?.data ?? [];

  const columns: Column<ClientPaymentSummaryDto>[] = [
    {
      key: 'clientCode',
      header: 'Client Code',
      render: (row) => <span className="text-xs font-mono text-gray-600">{row.clientCode}</span>,
    },
    {
      key: 'clientName',
      header: 'Client',
      isTitle: true,
      render: (row) => (
        <Link
          href={`/clients/${row.clientId}?tab=payments`}
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-semibold text-purple-700 hover:underline"
        >
          {row.clientName}
        </Link>
      ),
    },
    {
      key: 'branchName',
      header: 'Branch',
      isSecondary: true,
      render: (row) => <span className="text-xs text-gray-600">{row.branchName}</span>,
    },
    {
      key: 'sessionCount',
      header: 'Sessions',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs text-gray-700">
          {row.paidSessionCount} paid / {row.pendingSessionCount} pending
        </span>
      ),
    },
    {
      key: 'totalBilled',
      header: 'Total Amount',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-semibold text-ink">{formatINR(row.totalBilled)}</span>
      ),
    },
    {
      key: 'totalPaid',
      header: 'Paid Amount',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-medium text-teal-700">{formatINR(row.totalPaid)}</span>
      ),
    },
    {
      key: 'balanceDue',
      header: 'Pending Amount',
      isSecondary: true,
      render: (row) => (
        <span className="text-xs font-semibold text-amber-700">{formatINR(row.balanceDue)}</span>
      ),
    },
    {
      key: 'details',
      header: 'Details',
      render: (row) => (
        <Link
          href={`/clients/${row.clientId}?tab=payments`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-xs font-semibold text-purple-600 hover:text-purple-800 hover:underline"
        >
          <span>Payments</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Grand Summary */}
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
          <p className="text-xs font-medium text-gray-500">Pending Amount</p>
          <p className="text-2xl font-quicksand font-bold text-amber-700 mt-1">
            {formatINR(summary.balanceDue)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by client name or code..."
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by client status"
            options={[
              { value: 'ALL', label: 'All Clients' },
              { value: ClientStatus.ACTIVE, label: 'Active' },
              { value: ClientStatus.ON_HOLD, label: 'On Hold' },
              { value: ClientStatus.DISCHARGED, label: 'Discharged' },
            ]}
          />
        </div>
      </div>

      {/* Client-wise Table */}
      <div className="bg-white border border-[#E6D8F1]/60 rounded-card overflow-hidden">
        <DataTable
          columns={columns}
          data={rows}
          keyExtractor={(row) => row.clientId}
          onRowClick={(row) => router.push(`/clients/${row.clientId}?tab=payments`)}
          isLoading={isLoading}
          emptyState={
            <div className="py-10 text-center text-xs text-gray-500">
              No client payment records found.
            </div>
          }
        />
      </div>
    </div>
  );
}
