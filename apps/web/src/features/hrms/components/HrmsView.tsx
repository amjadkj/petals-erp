'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Tabs, TabList, TabTrigger, TabContent } from '@/components/ui/Tabs';
import { usePermissionsStore } from '@/lib/permissions/store';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { AppModule, RoleKey } from '@petals/types';
import { hrApi } from '@/lib/api/hr';

import { AttendanceTab } from './AttendanceTab';
import { LeaveTab } from './LeaveTab';
import { HolidayCalendarTab } from './HolidayCalendarTab';
import { ManualEntryModal } from './ManualEntryModal';
import { ApplyLeaveModal } from './ApplyLeaveModal';
import { ApproveRejectModal } from './ApproveRejectModal';
import { DirectorAvailabilityModal } from './DirectorAvailabilityModal';
import { AddHolidayModal } from './AddHolidayModal';

import type { LeaveRequestItem, HolidayItem } from '../types';

export function HrmsView() {
  const queryClient = useQueryClient();
  const selectedBranchId = usePermissionsStore((s) => s.selectedBranchId);
  const { isModuleEnabled, myRole } = usePermissions();

  // Helper to check sub-module permissions with backward compatibility
  const isSubmoduleActive = (subMod: AppModule, parentMod: AppModule) => {
    if (myRole === RoleKey.DIRECTOR) return true;
    const perms = usePermissionsStore.getState().permissions;
    if (perms && subMod in perms) {
      return !!perms[subMod]?.enabled;
    }
    return isModuleEnabled(parentMod);
  };

  const isAttendanceEnabled = isSubmoduleActive(AppModule.HRMS_ATTENDANCE, AppModule.HRMS);
  const isLeaveEnabled = isSubmoduleActive(AppModule.HRMS_LEAVE, AppModule.HRMS);
  const isHolidaysEnabled = isSubmoduleActive(AppModule.HRMS_HOLIDAYS, AppModule.HRMS);

  const availableTabs = useMemo(() => {
    const list: Array<{ id: 'attendance' | 'leave' | 'holidays'; label: string }> = [];
    if (isAttendanceEnabled) list.push({ id: 'attendance', label: 'Attendance' });
    if (isLeaveEnabled) list.push({ id: 'leave', label: 'Leave' });
    if (isHolidaysEnabled) list.push({ id: 'holidays', label: 'Holiday Calendar' });
    return list;
  }, [isAttendanceEnabled, isLeaveEnabled, isHolidaysEnabled]);

  const [activeTab, setActiveTab] = useState<'attendance' | 'leave' | 'holidays'>(() => {
    return availableTabs[0]?.id || 'attendance';
  });

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(availableTabs[0].id);
    }
  }, [availableTabs, activeTab]);

  // Modals state
  const [isManualEntryOpen, setIsManualEntryOpen] = useState(false);
  const [isApplyLeaveOpen, setIsApplyLeaveOpen] = useState(false);
  const [isDirectorModalOpen, setIsDirectorModalOpen] = useState(false);
  const [isAddHolidayOpen, setIsAddHolidayOpen] = useState(false);

  // Approval modal state
  const [targetLeaveRequest, setTargetLeaveRequest] = useState<LeaveRequestItem | null>(null);
  const [leaveModalAction, setLeaveModalAction] = useState<'approve' | 'reject' | null>(null);
  const [isApproveRejectOpen, setIsApproveRejectOpen] = useState(false);

  // Director availability & leave balance queries
  const { data: directorAvail } = useQuery({
    queryKey: ['hr', 'director-availability'],
    queryFn: () => hrApi.getDirectorAvailability(),
  });

  const { data: leaveBalance } = useQuery({
    queryKey: ['hr', 'leave-balance'],
    queryFn: () => hrApi.getLeaveBalance(),
  });

  // Director away state
  const isDirectorAway = directorAvail?.isAway ?? false;
  const directorAwayUntil = directorAvail?.awayUntil
    ? new Date(directorAvail.awayUntil).toISOString().split('T')[0]
    : undefined;

  // Holidays state
  const initialHolidays: HolidayItem[] = [
    { id: 'hol-1', name: 'Diwali (Deepavali)', date: '2026-11-08', branchName: 'All branches closed', notes: 'Mandatory centre-wide closure' },
    { id: 'hol-2', name: 'Staff Training & Quality Audit', date: '2026-11-20', branchName: 'Indiranagar (Main)', notes: 'No client therapy sessions' },
    { id: 'hol-3', name: 'Kanakadasa Jayanti', date: '2026-11-28', branchName: 'All branches closed', notes: 'Karnataka state public holiday' },
  ];
  const [holidays, setHolidays] = useState<HolidayItem[]>(initialHolidays);

  // Fetch holidays from API
  useQuery({
    queryKey: ['hr', 'holidays'],
    queryFn: async () => {
      const res = await hrApi.getHolidays();
      if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
        setHolidays(res.data as unknown as HolidayItem[]);
      }
      return res;
    },
  });

  const handleLeaveActionTrigger = (request: LeaveRequestItem, action: 'approve' | 'reject') => {
    setTargetLeaveRequest(request);
    setLeaveModalAction(action);
    setIsApproveRejectOpen(true);
  };

  const handleApproveRejectSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    queryClient.invalidateQueries({ queryKey: ['hr', 'leave-balance'] });
  };

  const handleAddHolidaySuccess = (newHoliday: HolidayItem) => {
    setHolidays((prev) => [newHoliday, ...prev]);
    queryClient.invalidateQueries({ queryKey: ['hr', 'holidays'] });
  };

  const handleDeleteHolidaySuccess = (holidayId: string) => {
    setHolidays((prev) => prev.filter((h) => h.id !== holidayId));
    queryClient.invalidateQueries({ queryKey: ['hr', 'holidays'] });
  };

  return (
    <div className="space-y-6 pb-12">
      {availableTabs.length === 0 ? (
        <div className="bg-white border border-[#E6D8F1]/60 rounded-card p-12 text-center space-y-3">
          <p className="font-semibold text-ink text-base">HRMS Access Restricted</p>
          <p className="text-sm text-gray-500">You do not have permission to view any HRMS tabs. Please contact your Director to enable access.</p>
        </div>
      ) : (
        /* Tabs Navigation */
        <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as typeof activeTab)}>
          <TabList className="mb-4">
            {availableTabs.map((tab) => (
              <TabTrigger key={tab.id} value={tab.id}>
                {tab.label}
              </TabTrigger>
            ))}
          </TabList>

          {isAttendanceEnabled && (
            <TabContent value="attendance">
              <AttendanceTab
                onOpenManualEntry={() => setIsManualEntryOpen(true)}
                branchName={selectedBranchId === 'ALL' ? 'Indiranagar' : 'Current Branch'}
              />
            </TabContent>
          )}

          {isLeaveEnabled && (
            <TabContent value="leave">
              <LeaveTab
                onApplyLeave={() => setIsApplyLeaveOpen(true)}
                onOpenDirectorAvailability={() => setIsDirectorModalOpen(true)}
                onRequestAction={handleLeaveActionTrigger}
                isDirectorAway={isDirectorAway}
                directorAwayUntil={directorAwayUntil}
                holidays={holidays}
              />
            </TabContent>
          )}

          {isHolidaysEnabled && (
            <TabContent value="holidays">
              <HolidayCalendarTab
                holidays={holidays}
                onOpenAddHoliday={() => setIsAddHolidayOpen(true)}
                onDeleteHoliday={handleDeleteHolidaySuccess}
              />
            </TabContent>
          )}
        </Tabs>
      )}

      {/* Manual Entry Modal */}
      <ManualEntryModal
        isOpen={isManualEntryOpen}
        onClose={() => setIsManualEntryOpen(false)}
        onSuccess={() => queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] })}
      />

      {/* Apply Leave Modal */}
      <ApplyLeaveModal
        isOpen={isApplyLeaveOpen}
        onClose={() => setIsApplyLeaveOpen(false)}
        casualLeaveRemaining={leaveBalance?.remaining ?? 8}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
          queryClient.invalidateQueries({ queryKey: ['hr', 'leave-balance'] });
        }}
      />

      {/* Approve / Reject Modal */}
      <ApproveRejectModal
        request={targetLeaveRequest}
        action={leaveModalAction}
        isOpen={isApproveRejectOpen}
        onClose={() => {
          setIsApproveRejectOpen(false);
          setTargetLeaveRequest(null);
          setLeaveModalAction(null);
        }}
        onSuccess={handleApproveRejectSuccess}
      />

      {/* Director Availability Modal */}
      <DirectorAvailabilityModal
        isOpen={isDirectorModalOpen}
        onClose={() => setIsDirectorModalOpen(false)}
        isAway={isDirectorAway}
        awayUntil={directorAwayUntil}
        onUpdateAvailability={() => {
          queryClient.invalidateQueries({ queryKey: ['hr', 'director-availability'] });
        }}
      />

      {/* Add Holiday Modal */}
      <AddHolidayModal
        isOpen={isAddHolidayOpen}
        onClose={() => setIsAddHolidayOpen(false)}
        onSuccess={handleAddHolidaySuccess}
      />
    </div>
  );
}
