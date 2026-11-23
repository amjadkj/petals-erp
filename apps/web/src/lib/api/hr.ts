import { fetcher } from './fetcher';
import type { ApiResponse, AttendanceRecordDto } from '@petals/types';

export interface PaginatedLeaveResponse {
  data: any[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    hasNext: boolean;
  };
}

export interface LeaveBalanceResponse {
  employeeId?: string;
  leaveType: string;
  year: number;
  allowed: number;
  accrued: number;
  used: number;
  remaining: number;
  pendingApprovalsCount?: number;
  approvedCount?: number;
  totalStaff?: number;
}

export interface DirectorAvailabilityResponse {
  isAway: boolean;
  awayUntil: string | null;
  directorName: string;
}

export const hrApi = {
  checkIn: (branchId: string) =>
    fetcher<ApiResponse<AttendanceRecordDto>>('/hr/attendance/check-in', {
      method: 'POST',
      body: JSON.stringify({ branchId }),
    }),

  checkOut: () =>
    fetcher<ApiResponse<AttendanceRecordDto>>('/hr/attendance/check-out', {
      method: 'POST',
    }),

  getAttendanceDaily: (date: string, branchId?: string) => {
    const qs = new URLSearchParams({ date, ...(branchId ? { branchId } : {}) }).toString();
    return fetcher<ApiResponse<AttendanceRecordDto[]>>(`/hr/attendance/daily?${qs}`, {}, { skipBranchId: !!branchId });
  },

  getAttendanceMonthly: (year: number, month: number, branchId?: string) => {
    const qs = new URLSearchParams({ year: String(year), month: String(month), ...(branchId ? { branchId } : {}) }).toString();
    return fetcher<ApiResponse<unknown>>(`/hr/attendance/monthly?${qs}`, {}, { skipBranchId: !!branchId });
  },

  getLeaves: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return fetcher<PaginatedLeaveResponse>(`/hr/leaves${qs}`);
  },

  getLeaveBalance: (employeeId?: string) => {
    const qs = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : '';
    return fetcher<LeaveBalanceResponse>(`/hr/leaves/balance${qs}`);
  },

  createLeave: (dto: { leaveType?: string; fromDate: string; toDate: string; reason?: string }) =>
    fetcher<ApiResponse<unknown>>('/hr/leaves', {
      method: 'POST',
      body: JSON.stringify(dto),
    }),

  approveLeave: (id: string, note?: string) =>
    fetcher<ApiResponse<unknown>>(`/hr/leaves/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decisionNote: note || undefined }),
    }),

  rejectLeave: (id: string, note?: string) =>
    fetcher<ApiResponse<unknown>>(`/hr/leaves/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ decisionNote: note || undefined }),
    }),

  getDirectorAvailability: () =>
    fetcher<DirectorAvailabilityResponse>('/hr/director/availability'),

  setDirectorAvailability: (dto: { awayUntil?: string | null; isAway?: boolean; notes?: string }) =>
    fetcher<ApiResponse<unknown>>('/hr/director/availability', {
      method: 'POST',
      body: JSON.stringify(dto),
    }),

  getHolidays: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return fetcher<ApiResponse<unknown[]>>(`/hr/holidays${qs}`);
  },

  createHoliday: (dto: Record<string, unknown>) =>
    fetcher<ApiResponse<unknown>>('/hr/holidays', {
      method: 'POST',
      body: JSON.stringify(dto),
    }),

  deleteHoliday: (id: string) =>
    fetcher<ApiResponse<unknown>>(`/hr/holidays/${id}`, { method: 'DELETE' }),
};
