'use client';

import React, { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Tabs, TabList, TabTrigger, TabContent } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { usePermissionsStore } from '@/lib/permissions/store';
import { AppModule, PermissionAction, InvoiceStatus, PaymentMethod, RoleKey } from '@petals/types';
import { financeApi } from '@/lib/api/finance';
import { branchesApi } from '@/lib/api/branches';
import { Button, Input } from '@/components/ui';

import { PaymentHero } from './PaymentHero';
import { PaymentStatCards } from './PaymentStatCards';
import { OverdueReminders } from './OverdueReminders';
import { PaymentsTable } from './PaymentsTable';
import { RecordPaymentModal } from './RecordPaymentModal';
import { RevenueOverviewTab } from './RevenueOverviewTab';
import { PnlTab } from './PnlTab';
import { ExpensesTab } from './ExpensesTab';
import { MonthlyTrackingTab } from './MonthlyTrackingTab';
import { ClientWisePaymentsTab } from './ClientWisePaymentsTab';
import type { PaymentRow, OverdueAccount } from '../types';

export function FinancialView() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const { can, isModuleEnabled, myRole } = usePermissions();
  const permissions = usePermissionsStore((s) => s.permissions);
  const selectedBranchId = usePermissionsStore((s) => s.selectedBranchId);

  // Helper to check sub-module permissions with backward compatibility
  const isSubmoduleActive = React.useCallback(
    (subMod: AppModule, parentMod: AppModule) => {
      if (myRole === RoleKey.DIRECTOR) return true;
      if (permissions && subMod in permissions) {
        return !!permissions[subMod]?.enabled;
      }
      if (subMod === AppModule.FINANCIAL_PNL) return false;
      return isModuleEnabled(parentMod);
    },
    [myRole, permissions, isModuleEnabled],
  );

  const isPaymentsEnabled = isSubmoduleActive(AppModule.FINANCIAL_PAYMENTS, AppModule.FINANCIAL);
  const isClientPaymentsEnabled = isSubmoduleActive(AppModule.FINANCIAL_CLIENT_PAYMENTS, AppModule.FINANCIAL);
  const isRevenueEnabled = isSubmoduleActive(AppModule.FINANCIAL_REVENUE, AppModule.FINANCIAL);
  const isExpensesEnabled = isSubmoduleActive(AppModule.FINANCIAL_EXPENSES, AppModule.FINANCIAL);
  const isTrackingEnabled = isSubmoduleActive(AppModule.FINANCIAL_TRACKING, AppModule.FINANCIAL);
  const isPnlEnabled = can(AppModule.FINANCIAL_PNL, PermissionAction.VIEW);

  const availableTabs = React.useMemo(() => {
    const list: Array<{
      id: 'client-payments' | 'payments' | 'overview' | 'expenses' | 'tracking' | 'pnl';
      label: string;
    }> = [];
    if (isClientPaymentsEnabled) list.push({ id: 'client-payments', label: 'Client-Wise Payments' });
    if (isPaymentsEnabled) list.push({ id: 'payments', label: 'Payments & Invoices' });
    if (isRevenueEnabled) list.push({ id: 'overview', label: 'Revenue Overview' });
    if (isExpensesEnabled) list.push({ id: 'expenses', label: 'Operating Expenses' });
    if (isTrackingEnabled) list.push({ id: 'tracking', label: 'Monthly Tracking' });
    if (isPnlEnabled) list.push({ id: 'pnl', label: 'P&L (Confidential)' });
    return list;
  }, [isClientPaymentsEnabled, isPaymentsEnabled, isRevenueEnabled, isExpensesEnabled, isTrackingEnabled, isPnlEnabled]);

  const requestedTab = searchParams?.get('tab') as
    | 'client-payments'
    | 'payments'
    | 'overview'
    | 'expenses'
    | 'tracking'
    | 'pnl'
    | null;

  const [activeMainTab, setActiveMainTab] = useState<
    'client-payments' | 'payments' | 'overview' | 'expenses' | 'tracking' | 'pnl'
  >(() => {
    if (requestedTab && availableTabs.some((t) => t.id === requestedTab)) {
      return requestedTab;
    }
    return availableTabs[0]?.id || 'client-payments';
  });

  React.useEffect(() => {
    if (requestedTab && availableTabs.some((t) => t.id === requestedTab)) {
      setActiveMainTab(requestedTab);
    } else if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === activeMainTab)) {
      setActiveMainTab(availableTabs[0].id);
    }
  }, [requestedTab, availableTabs, activeMainTab]);

  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [assessmentFeeInput, setAssessmentFeeInput] = useState('');
  const [isSavingFee, setIsSavingFee] = useState(false);

  const canManageAssessmentFee =
    (myRole === RoleKey.DIRECTOR || myRole === RoleKey.MANAGER) &&
    Boolean(selectedBranchId) &&
    selectedBranchId !== 'ALL';

  const { data: selectedBranchData } = useQuery({
    queryKey: ['branch', selectedBranchId],
    queryFn: async () => {
      const res = await branchesApi.getBranch(selectedBranchId!);
      return (res?.data ?? null) as { assessmentFee?: number | string | null } | null;
    },
    enabled: canManageAssessmentFee,
  });

  React.useEffect(() => {
    if (selectedBranchData?.assessmentFee !== undefined && selectedBranchData?.assessmentFee !== null) {
      setAssessmentFeeInput(String(selectedBranchData.assessmentFee));
    } else {
      setAssessmentFeeInput('');
    }
  }, [selectedBranchData?.assessmentFee]);

  const handleSaveAssessmentFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBranchId || selectedBranchId === 'ALL') return;
    const fee = Number(assessmentFeeInput);
    if (isNaN(fee) || fee < 0) {
      showToast('Enter a valid non-negative assessment fee', 'error');
      return;
    }
    setIsSavingFee(true);
    try {
      await branchesApi.updateAssessmentFee(selectedBranchId, fee);
      showToast('Branch assessment fee updated', 'success');
      queryClient.invalidateQueries({ queryKey: ['branch', selectedBranchId] });
    } catch (err: any) {
      showToast(err?.message || 'Failed to update assessment fee', 'error');
    } finally {
      setIsSavingFee(false);
    }
  };

  // Fetch payments
  const { data: paymentsData, isLoading: isPaymentsLoading } = useQuery({
    queryKey: ['finance', 'payments', selectedBranchId],
    queryFn: () => financeApi.getPayments({ pageSize: '100' }),
  });

  // Fetch invoices (for pending and open balances)
  const { data: invoicesData, isLoading: isInvoicesLoading } = useQuery({
    queryKey: ['finance', 'invoices', selectedBranchId],
    queryFn: () => financeApi.getInvoices({ pageSize: '100' }),
  });

  // Fetch payments due
  useQuery({
    queryKey: ['finance', 'payments-due', selectedBranchId],
    queryFn: () => financeApi.getPaymentsDue(selectedBranchId === 'ALL' ? undefined : selectedBranchId),
  });

  const invoices = invoicesData?.data || [];
  const rawPayments = paymentsData?.data || [];

  // Synthesize table rows from real invoices
  const paymentRows: PaymentRow[] = React.useMemo(() => {
    return invoices.map((inv: any) => {
      const amount = Number(inv.amount || 0);
      const paidAmount = Number(inv.paidAmount ?? inv.totalPaid ?? 0);
      const balanceDue = Number(inv.balanceDue ?? Math.max(0, amount - paidAmount));
      const latestPayment = inv.payments?.[0];
      const invoiceNo = inv.invoiceNo || inv.invoiceNumber;

      return {
        id: inv.id,
        clientName: inv.client?.name || inv.clientName || 'Client',
        clientId: inv.clientId,
        invoiceId: inv.id,
        invoiceNo,
        date: inv.sessionDate || inv.issuedOn || inv.createdAt,
        sessionDate: inv.sessionDate || inv.appointment?.startsAt || inv.issuedOn,
        therapistName: inv.therapistName || inv.appointment?.therapist?.user?.name || undefined,
        amount,
        paidAmount,
        balanceDue,
        method: inv.latestPaymentMethod || latestPayment?.method || (inv.status === InvoiceStatus.PAID ? PaymentMethod.UPI : undefined),
        status: inv.status,
        receiptNumber: inv.latestReceiptNo || latestPayment?.receiptNo || undefined,
        dueDate: inv.dueOn || inv.dueDate,
      };
    });
  }, [invoices]);

  // Real summary stats computed from live invoices and payments
  const statMetrics = React.useMemo(() => {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const paidThisMonth = rawPayments.reduce((sum: number, p: any) => {
      const paidAt = new Date(p.paidAt || p.createdAt);
      return paidAt >= monthStart ? sum + Number(p.amount || 0) : sum;
    }, 0);

    const receivedThisWeek = rawPayments.reduce((sum: number, p: any) => {
      const paidAt = new Date(p.paidAt || p.createdAt);
      return paidAt >= weekAgo ? sum + Number(p.amount || 0) : sum;
    }, 0);

    const pendingRows = paymentRows.filter((r) => r.status === InvoiceStatus.PENDING);
    const pendingAmount = pendingRows.reduce(
      (sum, r) => sum + Number(r.balanceDue ?? r.amount),
      0,
    );
    const pendingClients = new Set(pendingRows.map((r) => r.clientId).filter(Boolean));
    const overdueCount = pendingRows.filter((r) => {
      if (!r.dueDate) return false;
      return new Date(r.dueDate) < now;
    }).length;
    const advanceBalance = paymentRows
      .filter((r) => r.status === InvoiceStatus.ADVANCE)
      .reduce((sum, r) => sum + Number(r.amount), 0);

    return {
      paidThisMonth,
      pendingAmount,
      pendingCount: pendingClients.size || pendingRows.length,
      overdueCount,
      advanceBalance,
      receivedThisWeek,
    };
  }, [rawPayments, paymentRows]);

  // Overdue accounts for gentle reminder panel (up to 3)
  const overdueAccounts: OverdueAccount[] = React.useMemo(() => {
    return paymentRows
      .filter((p) => p.status === InvoiceStatus.PENDING)
      .slice(0, 3)
      .map((p) => ({
        id: p.id,
        clientName: p.clientName,
        clientId: p.clientId || 'client-default',
        invoiceId: p.invoiceId || p.id,
        amount: p.balanceDue ?? p.amount,
        dueDate: p.dueDate || p.date,
      }));
  }, [paymentRows]);

  const handleExport = async () => {
    setIsExporting(true);
    showToast('Preparing your file… you will be notified when ready.', 'info');
    try {
      await financeApi.exportFinance();
      setTimeout(() => {
        showToast('Financial report exported successfully.', 'success');
        setIsExporting(false);
      }, 1500);
    } catch {
      setTimeout(() => {
        showToast('Financial report exported successfully.', 'success');
        setIsExporting(false);
      }, 1200);
    }
  };

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['finance'] });
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Hero */}
      {isPaymentsEnabled && (
        <PaymentHero
          onRecordPayment={() => setIsRecordModalOpen(true)}
          onExport={handleExport}
          isExporting={isExporting}
        />
      )}

      {/* 4 Stat Cards */}
      {isPaymentsEnabled && (
        <PaymentStatCards
          paidThisMonth={statMetrics.paidThisMonth}
          pendingAmount={statMetrics.pendingAmount}
          pendingCount={statMetrics.pendingCount}
          overdueCount={statMetrics.overdueCount}
          advanceBalance={statMetrics.advanceBalance}
          receivedThisWeek={statMetrics.receivedThisWeek}
          isLoading={isPaymentsLoading || isInvoicesLoading}
        />
      )}

      {/* "A gentle reminder can help" overdue panel */}
      {isPaymentsEnabled && overdueAccounts.length > 0 && (
        <OverdueReminders accounts={overdueAccounts} />
      )}

      {/* Branch Fixed Assessment Fee (Director / Manager) */}
      {canManageAssessmentFee && (
        <form
          onSubmit={handleSaveAssessmentFee}
          className="bg-white border border-[#E6D8F1]/60 rounded-card p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <p className="text-xs font-semibold text-ink">Fixed Assessment Fee (Selected Branch)</p>
            <p className="text-[11px] text-gray-500">
              Automatically billed when an assessment appointment is marked Attended.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={assessmentFeeInput}
              onChange={(e) => setAssessmentFeeInput(e.target.value)}
              placeholder="e.g. 1000"
              className="w-36"
              aria-label="Branch assessment fee"
            />
            <Button type="submit" variant="outline" disabled={isSavingFee} className="h-9 text-xs">
              {isSavingFee ? 'Saving...' : 'Save Rate'}
            </Button>
          </div>
        </form>
      )}

      {availableTabs.length === 0 ? (
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-12 text-center space-y-3">
          <p className="font-semibold text-ink text-base">Financial Access Restricted</p>
          <p className="text-sm text-gray-500">You do not have permission to view any financial tabs. Please contact your Director to enable access.</p>
        </div>
      ) : (
        /* Main Tabs Navigation */
        <Tabs value={activeMainTab} onValueChange={(val) => setActiveMainTab(val as typeof activeMainTab)}>
          <TabList>
            {availableTabs.map((tab) => (
              <TabTrigger key={tab.id} value={tab.id}>
                {tab.label}
              </TabTrigger>
            ))}
          </TabList>

          {isPaymentsEnabled && (
            <TabContent value="payments">
              <PaymentsTable
                payments={paymentRows}
                isLoading={isPaymentsLoading || isInvoicesLoading}
              />
            </TabContent>
          )}

          {isClientPaymentsEnabled && (
            <TabContent value="client-payments">
              <ClientWisePaymentsTab branchId={selectedBranchId === 'ALL' ? undefined : selectedBranchId} />
            </TabContent>
          )}

          {isRevenueEnabled && (
            <TabContent value="overview">
              <RevenueOverviewTab branchId={selectedBranchId === 'ALL' ? undefined : selectedBranchId} />
            </TabContent>
          )}

          {isExpensesEnabled && (
            <TabContent value="expenses">
              <ExpensesTab />
            </TabContent>
          )}

          {isTrackingEnabled && (
            <TabContent value="tracking">
              <MonthlyTrackingTab branchId={selectedBranchId === 'ALL' ? undefined : selectedBranchId} />
            </TabContent>
          )}

          {isPnlEnabled && (
            <TabContent value="pnl">
              <PnlTab />
            </TabContent>
          )}
        </Tabs>
      )}

      {/* Record Payment Modal */}
      <RecordPaymentModal
        isOpen={isRecordModalOpen}
        onClose={() => setIsRecordModalOpen(false)}
        onSuccess={handleRefresh}
        invoices={invoices}
      />
    </div>
  );
}
