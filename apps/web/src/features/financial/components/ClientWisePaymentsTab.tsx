'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { DataTable, Column } from '@/components/ui/DataTable';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { financeApi } from '@/lib/api/finance';
import { formatINR } from '@/lib/formatters';
import { ClientPaymentSummaryDto, ClientStatus } from '@petals/types';
import { Search } from 'lucide-react';

interface ClientWisePaymentsTabProps {
  branchId?: string;
}

export function ClientWisePaymentsTab({ branchId }: ClientWisePaymentsTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'client-payments', branchId, search, statusFilter],
    queryFn: async () => {
      const res = await financeApi.getClientWisePayments({
        branchId,
        search: search.trim() || undefined,
        status: statusFilter !== 'ALL' ? (statusFilter as ClientStatus) : undefined,
      });
      return (
        res?.data ?? {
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
      render: (row) => (
        <Link
          href={`/clients/${row.clientId}`}
          className="text-xs font-semibold text-purple-700 hover:underline"
        >
          {row.clientName}
        </Link>
      ),
    },
    {
      key: 'branchName',
      header: 'Branch',
      render: (row) => <span className="text-xs text-gray-600">{row.branchName}</span>,
    },
    {
      key: 'sessionCount',
      header: 'Sessions',
      render: (row) => (
        <span className="text-xs text-gray-700">
          {row.paidSessionCount} paid / {row.pendingSessionCount} pending
        </span>
      ),
    },
    {
      key: 'totalBilled',
      header: 'Total Billed',
      render: (row) => (
        <span className="text-xs font-semibold text-ink">{formatINR(row.totalBilled)}</span>
      ),
    },
    {
      key: 'totalPaid',
      header: 'Total Paid',
      render: (row) => (
        <span className="text-xs font-medium text-teal-700">{formatINR(row.totalPaid)}</span>
      ),
    },
    {
      key: 'balanceDue',
      header: 'Pending',
      render: (row) => (
        <span className="text-xs font-semibold text-amber-700">{formatINR(row.balanceDue)}</span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Grand Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Total Billed</p>
          <p className="text-2xl font-quicksand font-bold text-ink mt-1">
            {formatINR(summary.totalBilled)}
          </p>
        </div>
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Total Collected</p>
          <p className="text-2xl font-quicksand font-bold text-teal-700 mt-1">
            {formatINR(summary.totalPaid)}
          </p>
        </div>
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-4">
          <p className="text-xs font-medium text-gray-500">Total Pending</p>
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
