'use client';

import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { StatCard } from '@/components/ui/StatCard';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { DataTable, Column } from '@/components/ui/DataTable';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { LeaveType, LeaveStatus, RoleKey } from '@petals/types';
import { formatDateSafe } from '@/lib/formatters';
import { hrApi } from '@/lib/api/hr';
import {
  Download,
  Calendar,
  ShieldCheck,
  Check,
  X,
  Clock,
  CalendarHeart,
  HeartPulse,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type { LeaveRequestItem, HolidayItem } from '../types';

interface LeaveTabProps {
  onApplyLeave: () => void;
  onOpenDirectorAvailability: () => void;
  onRequestAction: (request: LeaveRequestItem, action: 'approve' | 'reject') => void;
  isDirectorAway: boolean;
  directorAwayUntil?: string;
  holidays: HolidayItem[];
}

export function LeaveTab({
  onApplyLeave,
  onOpenDirectorAvailability,
  onRequestAction,
  isDirectorAway,
  directorAwayUntil,
  holidays,
}: LeaveTabProps) {
  const { showToast } = useToast();
  const { myRole } = usePermissions();

  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Fetch real leaves with server-driven pagination and status filtering
  const { data: leavesResponse, isLoading: isLoadingLeaves } = useQuery({
    queryKey: ['hr', 'leaves', page, pageSize, statusFilter],
    queryFn: async () => {
      const params: Record<string, string> = {
        page: String(page),
        pageSize: String(pageSize),
      };
      if (statusFilter !== 'ALL') {
        params.status = statusFilter;
      }
      return hrApi.getLeaves(params);
    },
  });

  // Fetch casual leave balance & accrual metrics
  const { data: balanceData } = useQuery({
    queryKey: ['hr', 'leave-balance'],
    queryFn: () => hrApi.getLeaveBalance(),
  });

  // Fetch director availability status
  const { data: directorAvailability } = useQuery({
    queryKey: ['hr', 'director-availability'],
    queryFn: () => hrApi.getDirectorAvailability(),
  });

  const isEffectiveDirectorAway = directorAvailability?.isAway ?? isDirectorAway;
  const effectiveAwayUntil = directorAvailability?.awayUntil
    ? formatDateSafe(directorAvailability.awayUntil)
    : directorAwayUntil;

  // Role-based approval capability:
  // RULE: Director approves leave. Manager is backup ONLY when Director is away. Employees/Therapists cannot approve.
  const canApprove = useMemo(() => {
    if (myRole === RoleKey.DIRECTOR) return true;
    if (myRole === RoleKey.MANAGER && isEffectiveDirectorAway) return true;
    if (!myRole) return true; // Development preview fallback
    return false;
  }, [myRole, isEffectiveDirectorAway]);

  // Map backend leaves to LeaveRequestItem
  const requests: LeaveRequestItem[] = useMemo(() => {
    if (!leavesResponse?.data || !Array.isArray(leavesResponse.data)) {
      return [];
    }

    return leavesResponse.data.map((item: any) => {
      const fromD = new Date(item.fromDate);
      const toD = new Date(item.toDate);
      const days =
        Math.round((toD.getTime() - fromD.getTime()) / (1000 * 60 * 60 * 24)) + 1;

      return {
        id: item.id,
        employeeId: item.employeeId,
        employeeName: item.employee?.user?.name ?? 'Employee',
        role: item.employee?.department?.name ?? 'Therapist',
        leaveType: item.leaveType ?? LeaveType.CASUAL,
        fromDate: item.fromDate
          ? new Date(item.fromDate).toISOString().split('T')[0]
          : '',
        toDate: item.toDate ? new Date(item.toDate).toISOString().split('T')[0] : '',
        days: Math.max(1, days),
        reason: item.reason ?? 'Casual leave',
        status: item.status,
        requestedAt: item.createdAt
          ? new Date(item.createdAt).toISOString().split('T')[0]
          : '',
        approvedBy: item.decidedBy?.name,
        approvedAt: item.decidedAt
          ? new Date(item.decidedAt).toISOString().split('T')[0]
          : undefined,
        rejectionNote:
          item.status === LeaveStatus.REJECTED ? item.decisionNote : undefined,
        employeeLeaveRemaining: item.employeeLeaveRemaining,
        employeeLeaveUsed: item.employeeLeaveUsed,
      };
    });
  }, [leavesResponse]);

  const totalLeaves = leavesResponse?.meta?.total ?? requests.length;

  const pendingCount = useMemo(() => {
    if (balanceData?.pendingApprovalsCount !== undefined) {
      return balanceData.pendingApprovalsCount;
    }
    return requests.filter((r) => r.status === LeaveStatus.PENDING).length;
  }, [balanceData, requests]);

  const approvedCount = useMemo(() => {
    if (balanceData?.approvedCount !== undefined) {
      return balanceData.approvedCount;
    }
    return requests.filter((r) => r.status === LeaveStatus.APPROVED).length;
  }, [balanceData, requests]);

  const columns: Column<LeaveRequestItem>[] = [
    {
      key: 'employeeName',
      header: 'Employee',
      isTitle: true,
      render: (row) => (
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink">{row.employeeName}</span>
            {row.employeeLeaveRemaining !== undefined && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-purple-50 text-purple-700 border border-purple-200/60">
                {row.employeeLeaveRemaining}d leave left
              </span>
            )}
          </div>
          <span className="block text-xs text-gray-500 mt-0.5">
            {row.reason} · Requested {formatDateSafe(row.requestedAt)}
          </span>
        </div>
      ),
    },
    {
      key: 'leaveType',
      header: 'Leave Type',
      isSecondary: true,
      render: (row) => (
        <span className="text-gray-700 capitalize text-sm font-medium">
          {row.leaveType.toLowerCase()} Leave
        </span>
      ),
    },
    {
      key: 'dates',
      header: 'Dates',
      isSecondary: true,
      render: (row) => (
        <span className="text-gray-600 text-sm">
          {formatDateSafe(row.fromDate)} – {formatDateSafe(row.toDate)}
        </span>
      ),
    },
    {
      key: 'days',
      header: 'Days',
      isSecondary: true,
      render: (row) => (
        <span className="font-semibold text-ink text-sm">{row.days}d</span>
      ),
    },
    {
      key: 'status',
      header: 'Status / Action',
      isStatus: true,
      render: (row) => {
        if (row.status === LeaveStatus.PENDING) {
          if (canApprove) {
            return (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestAction(row, 'approve');
                  }}
                  className="h-8 px-2.5 text-xs text-teal-700 border-teal-500/70 hover:bg-teal-50 font-semibold"
                >
                  <Check className="w-3.5 h-3.5 mr-1" /> Approve
                </Button>
                <Button
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestAction(row, 'reject');
                  }}
                  className="h-8 px-2.5 text-xs text-danger border-danger/50 hover:bg-danger-bg font-semibold"
                >
                  <X className="w-3.5 h-3.5 mr-1" /> Reject
                </Button>
              </div>
            );
          }
          return <StatusChip status="pending" label="Pending approval" />;
        }

        if (row.status === LeaveStatus.APPROVED) {
          return (
            <div>
              <StatusChip status="approved" label="Approved" />
              {row.approvedBy && (
                <span className="block text-[11px] text-gray-400 mt-0.5">
                  by {row.approvedBy} · {formatDateSafe(row.approvedAt || row.requestedAt)}
                </span>
              )}
            </div>
          );
        }

        return <StatusChip status="cancelled" label="Rejected" />;
      },
    },
  ];

  const isDirector = myRole === RoleKey.DIRECTOR;

  return (
    <div className="space-y-6">
      {/* Leave Hero */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2">
        <div>
          <h2 className="font-quicksand font-bold text-2xl text-purple-600 leading-tight">
            Time to recharge. Space to plan.
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            {isDirector
              ? 'Review staff leave applications and maintain therapy schedule coverage.'
              : 'Casual leave accrues 1 day per month. Untaken leaves roll over automatically.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Director Away delegation control (Director only) */}
          {(isDirector || !myRole) && (
            <Button
              variant="outline"
              onClick={onOpenDirectorAvailability}
              className={`flex items-center gap-2 text-xs h-10 ${
                isEffectiveDirectorAway
                  ? 'border-warning text-warning bg-warning-bg/40 font-semibold'
                  : ''
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>
                {isEffectiveDirectorAway
                  ? `Away until ${effectiveAwayUntil}`
                  : "I'm away until…"}
              </span>
            </Button>
          )}

          <Button
            variant="outline"
            onClick={() => showToast('Exporting leave log (CSV)...', 'info')}
            className="flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Export leave</span>
          </Button>

          <Button
            variant="primary"
            onClick={onApplyLeave}
            className="flex items-center gap-2"
          >
            <Calendar className="w-4 h-4" />
            <span>Apply for leave</span>
          </Button>
        </div>
      </div>

      {/* 4 Balance Cards (Casual Leave Policy) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {isDirector ? (
          <>
            <StatCard
              label="Staff Casual Leave"
              value={`${balanceData?.remaining ?? 9} days`}
              helper="Average staff balance remaining"
              icon={<CalendarHeart className="w-5 h-5 text-purple-600" />}
            />
            <StatCard
              label="Leaves Approved"
              value={`${approvedCount}`}
              helper="Approved requests on file"
              icon={<Sparkles className="w-5 h-5 text-success" />}
            />
            <StatCard
              label="Accrual Rate"
              value="1 day / mo"
              helper="Cumulative · Untaken leaves roll over"
              icon={<HeartPulse className="w-5 h-5 text-teal-700" />}
            />
            <StatCard
              label="Pending Approvals"
              value={`${pendingCount}`}
              helper={
                isEffectiveDirectorAway
                  ? 'Manager authorized as backup'
                  : 'Director approval required'
              }
              icon={<Clock className="w-5 h-5 text-warning" />}
            />
          </>
        ) : (
          <>
            <StatCard
              label="Casual Leave Available"
              value={`${balanceData?.remaining ?? 8} days`}
              helper="Your balance · 1 day earned/mo"
              icon={<CalendarHeart className="w-5 h-5 text-purple-600" />}
            />
            <StatCard
              label="Casual Leave Taken"
              value={`${balanceData?.used ?? 0} days`}
              helper="Used in 2026"
              icon={<HeartPulse className="w-5 h-5 text-teal-700" />}
            />
            <StatCard
              label="Accrued To Date"
              value={`${balanceData?.accrued ?? 11} days`}
              helper="Cumulative untaken days rollover"
              icon={<Sparkles className="w-5 h-5 text-success" />}
            />
            <StatCard
              label="Pending Requests"
              value={`${requests.filter((r) => r.status === LeaveStatus.PENDING).length}`}
              helper="Director approval required"
              icon={<Clock className="w-5 h-5 text-warning" />}
            />
          </>
        )}
      </div>

      {/* Main 2-Card Layout (Left: Requests Table, Right: Mini Calendar) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Leave Requests */}
        <div className="lg:col-span-2 bg-white border border-[#E6D8F1]/60 rounded-card p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[#E6D8F1]/60">
            <div>
              <h3 className="font-quicksand font-bold text-lg text-purple-600">
                Leave Requests
              </h3>
              <p className="text-xs text-gray-500">
                {isDirector
                  ? 'Showing all clinic leave applications with Director review actions'
                  : 'Showing your submitted leave applications and approval status'}
              </p>
            </div>

            <div className="w-44">
              <Select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 text-xs"
                options={[
                  { value: 'ALL', label: 'All requests' },
                  { value: LeaveStatus.PENDING, label: 'Pending approval' },
                  { value: LeaveStatus.APPROVED, label: 'Approved' },
                  { value: LeaveStatus.REJECTED, label: 'Rejected' },
                ]}
              />
            </div>
          </div>

          <DataTable
            columns={columns}
            data={requests}
            keyExtractor={(item) => item.id}
            page={page}
            pageSize={pageSize}
            total={totalLeaves}
            onPageChange={setPage}
            isLoading={isLoadingLeaves}
          />
        </div>

        {/* Right 1 Col: Holiday Calendar Card */}
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-5 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-[#E6D8F1]/60">
            <h3 className="font-quicksand font-bold text-base text-ink">
              Clinic Holidays
            </h3>
            <span className="text-xs font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-chip">
              November 2026
            </span>
          </div>

          {/* Mini Month Visual */}
          <div className="bg-purple-50/50 border border-[#E6D8F1]/50 rounded-btn p-3">
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-gray-500 mb-2">
              <span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {Array.from({ length: 30 }, (_, i) => {
                const day = i + 1;
                const isToday = day === 4;
                const isHoliday = day === 8 || day === 20;

                let cls =
                  'h-7 flex items-center justify-center rounded-btn transition-colors font-medium';
                if (isToday) cls += ' bg-purple-600 text-white font-bold';
                else if (isHoliday) cls += ' bg-teal-500 text-white font-bold shadow-sm';
                else cls += ' text-ink hover:bg-white';

                return (
                  <div key={day} className={cls}>
                    {day}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Upcoming Holidays List */}
          <div className="space-y-2 pt-1">
            <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400">
              Upcoming Closures
            </h4>

            {holidays.slice(0, 3).map((h) => (
              <div
                key={h.id}
                className="p-3 bg-white border border-[#E6D8F1]/70 rounded-btn text-xs space-y-1"
              >
                <div className="flex items-center justify-between font-semibold text-ink">
                  <span>{h.name}</span>
                  <span className="text-teal-700">{formatDateSafe(h.date, 'dd MMM')}</span>
                </div>
                <div className="text-gray-500">
                  {h.branchName || 'All branches closed'} {h.notes && `· ${h.notes}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Mandatory Purple-50 Policy Banner */}
      <div className="bg-purple-50 border border-[#E6D8F1] rounded-card p-4 text-xs text-purple-800 leading-relaxed flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-purple-600 shrink-0 mt-0.5" />
        <div>
          <strong className="font-semibold block text-sm mb-0.5">
            Casual Leave Policy & Director Approval
          </strong>
          Each staff member earns 1 casual leave per month. Untaken leaves roll over into your total remaining balance.
          Leave requires Director approval. If the Director is marked away, the Manager is authorized to provide backup approval.
        </div>
      </div>
    </div>
  );
}
