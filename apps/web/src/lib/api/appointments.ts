import { fetcher } from './fetcher';
import type {
  ApiResponse,
  AppointmentDto,
  AppointmentStatus,
  AppointmentType,
  InvoiceStatus,
  PaymentMethod,
} from '@petals/types';

export interface AppointmentPaymentInfo {
  id: string;
  status: AppointmentStatus;
  paymentStatus: InvoiceStatus | null;
  invoiceId: string | null;
  invoiceNo: string | null;
  invoiceAmount: number | null;
  invoicePaid: number;
  invoiceBalance: number | null;
}

export interface AppointmentGuardianContact {
  isPrimary?: boolean;
  relation?: string;
  guardian?: {
    id?: string;
    name?: string;
    whatsappNo?: string | null;
    whatsappConsent?: boolean;
    user?: { phone?: string | null; email?: string | null } | null;
  } | null;
}

export interface ExtendedAppointment extends Partial<AppointmentDto> {
  id: string;
  branchId: string;
  clientId?: string;
  clientName?: string;
  clientCode?: string;
  client?: {
    id?: string;
    name: string;
    clientCode?: string;
    guardians?: AppointmentGuardianContact[];
  };
  leadId?: string;
  leadName?: string;
  lead?: { id: string; name: string; contact?: string | null };
  type?: AppointmentType;
  therapistId: string;
  therapistName?: string;
  therapist?: { user?: { name: string; email?: string }; designation?: string };
  departmentId?: string;
  departmentName?: string;
  department?: { id: string; name: string; code: string };
  roomId?: string | null;
  roomName?: string | null;
  startsAt?: string;
  endsAt?: string;
  startTime?: string;
  endTime?: string;
  status: AppointmentStatus;
  notes?: string | null;
  cancellationReason?: string | null;
  cancelReason?: string | null;
  isConflict?: boolean;
  paymentStatus?: InvoiceStatus | null;
  invoiceId?: string | null;
}

export const appointmentsApi = {
  getAppointments: (
    params?: Record<string, string | number>,
    options?: { skipBranchId?: boolean },
  ) => {
    const qs = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
    return fetcher<ApiResponse<ExtendedAppointment[]>>(`/appointments${qs}`, {}, options);
  },

  createAppointment: (dto: {
    branchId: string;
    clientId?: string;
    leadId?: string;
    type?: AppointmentType;
    therapistId: string;
    startsAt: string;
    endsAt: string;
    roomId?: string | null;
    scheduleId?: string;
  }) =>
    fetcher<ApiResponse<ExtendedAppointment>>('/appointments', {
      method: 'POST',
      body: JSON.stringify(dto),
    }),

  reschedule: (id: string, dto: { startsAt: string; endsAt: string }) =>
    fetcher<ApiResponse<ExtendedAppointment>>(`/appointments/${id}/reschedule`, {
      method: 'PUT',
      body: JSON.stringify(dto),
    }),

  cancel: (id: string, reason: string) =>
    fetcher<ApiResponse<ExtendedAppointment>>(`/appointments/${id}/cancel`, {
      method: 'PUT',
      body: JSON.stringify({ reason }),
    }),

  updateStatus: (id: string, status: string, cancelReason?: string) =>
    fetcher<ApiResponse<ExtendedAppointment>>(`/appointments/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status, cancelReason }),
    }),

  getDaily: (date: string, branchId?: string) => {
    const qs = new URLSearchParams({ date, ...(branchId ? { branchId } : {}) }).toString();
    return fetcher<ApiResponse<ExtendedAppointment[]>>(`/appointments/daily?${qs}`, {}, { skipBranchId: true });
  },

  getPayment: (id: string) =>
    fetcher<ApiResponse<AppointmentPaymentInfo>>(`/appointments/${id}/payment`),

  confirmPayment: (
    id: string,
    dto: { amount: number; method: PaymentMethod; receiptNo?: string; paidAt?: string },
  ) =>
    fetcher<ApiResponse<unknown>>(`/appointments/${id}/payment`, {
      method: 'POST',
      body: JSON.stringify(dto),
    }),
};
