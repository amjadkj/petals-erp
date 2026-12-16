'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Drawer, Button, StatusChip, Input, Select, useToast } from '@/components/ui';
import { ExtendedAppointment, appointmentsApi } from '@/lib/api/appointments';
import { clientsApi } from '@/lib/api/clients';
import { communicationApi } from '@/lib/api/communication';
import { formatINR } from '@/lib/formatters';
import {
  buildAppointmentReminderMessage,
  buildWhatsAppUrl,
  formatWhatsAppPhone,
} from '@/lib/whatsapp';
import {
  AppointmentStatus,
  CommunicationChannel,
  RoleKey,
  AppModule,
  PermissionAction,
  PaymentMethod,
} from '@petals/types';
import { usePermissions } from '@/lib/permissions/usePermissions';
import {
  Calendar,
  User,
  CheckCircle2,
  XCircle,
  RotateCcw,
  AlertCircle,
  ArrowUpRight,
  Target,
  FileText,
  CreditCard,
  MessageCircle,
} from 'lucide-react';
import { format } from 'date-fns';

interface SessionDetailDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  appointment: ExtendedAppointment | null;
  onReschedule: (app: ExtendedAppointment) => void;
  onCancel: (app: ExtendedAppointment) => void;
  onRefresh: () => void;
  role: RoleKey;
}

export function SessionDetailDrawer({
  isOpen,
  onClose,
  appointment,
  onReschedule,
  onCancel,
  onRefresh,
  role,
}: SessionDetailDrawerProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canUpdate = can(AppModule.APPOINTMENTS, PermissionAction.UPDATE);
  const canConfirmPayment = can(AppModule.FINANCIAL_PAYMENTS, PermissionAction.CREATE);
  const [isUpdating, setIsUpdating] = React.useState(false);
  const [isPaying, setIsPaying] = React.useState(false);
  const [payAmount, setPayAmount] = React.useState('');
  const [payMethod, setPayMethod] = React.useState<PaymentMethod>(PaymentMethod.UPI);

  const { data: paymentInfo, isLoading: isLoadingPayment } = useQuery({
    queryKey: ['appointment-payment', appointment?.id],
    queryFn: async () => {
      if (!appointment?.id) return null;
      const res = await appointmentsApi.getPayment(appointment.id);
      return res?.data ?? null;
    },
    enabled: !!appointment?.id && isOpen,
  });

  React.useEffect(() => {
    if (paymentInfo?.invoiceBalance !== null && paymentInfo?.invoiceBalance !== undefined) {
      setPayAmount(String(paymentInfo.invoiceBalance));
    }
  }, [paymentInfo?.invoiceBalance]);

  // Fetch client goals (Long-Term Goal)
  const { data: goalsData, isLoading: isLoadingGoals } = useQuery({
    queryKey: ['appointment-client-goals', appointment?.clientId],
    queryFn: async () => {
      if (!appointment?.clientId) return [];
      const res = await clientsApi.getGoals(appointment.clientId);
      return res?.data ?? [];
    },
    enabled: !!appointment?.clientId && isOpen,
  });

  const activeLtGoal = React.useMemo(() => {
    if (!goalsData || goalsData.length === 0) return null;
    return goalsData.find((g) => g.term === 'LONG') || goalsData[0];
  }, [goalsData]);

  // Fetch previous attended sessions for remarks
  const { data: pastAppointments, isLoading: isLoadingPast } = useQuery({
    queryKey: ['appointment-client-past', appointment?.clientId],
    queryFn: async () => {
      if (!appointment?.clientId) return [];
      const res = await appointmentsApi.getAppointments(
        {
          clientId: appointment.clientId,
          status: AppointmentStatus.ATTENDED,
        },
        { skipBranchId: true },
      );
      const list = (res as any)?.data ?? res ?? [];
      return Array.isArray(list) ? list : [];
    },
    enabled: !!appointment?.clientId && isOpen,
  });

  const previousRemark = React.useMemo(() => {
    if (!pastAppointments || pastAppointments.length === 0) return null;
    const currentStart = new Date(
      appointment?.startsAt || appointment?.startTime || Date.now(),
    ).getTime();
    const sorted = [...pastAppointments]
      .filter((a) => {
        const t = new Date(a.startsAt || a.startTime || 0).getTime();
        return t < currentStart && (a.notes || (a as any).remarks);
      })
      .sort(
        (a, b) =>
          new Date(b.startsAt || b.startTime || 0).getTime() -
          new Date(a.startsAt || a.startTime || 0).getTime(),
      );
    return sorted[0]?.notes || (sorted[0] as any)?.remarks || null;
  }, [pastAppointments, appointment]);

  // Fallback: fetch client guardians if not included on the appointment payload
  const { data: fetchedGuardians } = useQuery({
    queryKey: ['appointment-client-guardians', appointment?.clientId],
    queryFn: async () => {
      if (!appointment?.clientId) return [];
      const res = await clientsApi.getGuardians(appointment.clientId);
      return (res?.data ?? []) as any[];
    },
    enabled:
      !!appointment?.clientId &&
      isOpen &&
      (role === RoleKey.DIRECTOR || role === RoleKey.MANAGER) &&
      !(appointment?.client?.guardians?.length),
  });

  const guardianContact = React.useMemo(() => {
    const links =
      appointment?.client?.guardians && appointment.client.guardians.length > 0
        ? appointment.client.guardians
        : fetchedGuardians ?? [];
    console.log(links,"links client");
    
    const primary =
      links.find((g) => g.isPrimary) ||
      links.find((g) => g.guardian?.whatsappNo || g.guardian?.user?.phone) ||
      links[0];
    if (primary?.guardian) {
      return {
        name: primary.guardian.name || 'Parent/Guardian',
        phone: primary.guardian.whatsappNo || primary.guardian.user?.phone || '',
        whatsappConsent: primary.guardian.whatsappConsent ?? true,
      };
    }
    if (appointment?.lead?.contact) {
      return {
        name: appointment.lead.name || 'Parent/Guardian',
        phone: appointment.lead.contact,
        whatsappConsent: true,
      };
    }
    return null;
  }, [appointment, fetchedGuardians]);

  if (!appointment) return null;

  const isParent = role === RoleKey.PARENT;
  const isStaff = role !== RoleKey.PARENT;
  const isAssessment = appointment.type === 'ASSESSMENT';
  const canSendReminder =
    (role === RoleKey.DIRECTOR || role === RoleKey.MANAGER) &&
    appointment.status !== AppointmentStatus.CANCELLED;

  const clientName =
    appointment.client?.name ||
    appointment.clientName ||
    appointment.lead?.name ||
    appointment.leadName ||
    'Client';
  const therapistName =
    appointment.therapist?.user?.name || appointment.therapistName || 'Assigned Therapist';
  const deptName =
    appointment.department?.name || appointment.departmentName || 'Therapy Department';

  const startDate = new Date(appointment.startsAt || appointment.startTime || '');
  const endDate = new Date(appointment.endsAt || appointment.endTime || '');

  const dateFormatted = !isNaN(startDate.getTime())
    ? format(startDate, 'EEEE, dd MMMM yyyy')
    : '—';
  const timeFormatted =
    !isNaN(startDate.getTime()) && !isNaN(endDate.getTime())
      ? `${format(startDate, 'hh:mm a')} – ${format(endDate, 'hh:mm a')}`
      : '—';

  const handleSendReminder = () => {
    const rawPhone = guardianContact?.phone || '';
    const normalizedPhone = formatWhatsAppPhone(rawPhone);
    if (!normalizedPhone) {
      showToast('No guardian phone number found for this client', 'error');
      return;
    }

    const message = buildAppointmentReminderMessage({
      guardianName: guardianContact?.name,
      clientName,
      therapistName,
      dateLabel: dateFormatted,
      timeLabel: timeFormatted,
    });

    window.open(buildWhatsAppUrl(rawPhone, message), '_blank', 'noopener,noreferrer');

    if (guardianContact && !guardianContact.whatsappConsent && appointment.clientId) {
      showToast('Opened WhatsApp (guardian consent flag is currently off)', 'info');
    } else {
      showToast('Opened WhatsApp with prefilled reminder', 'success');
    }

    if (appointment.clientId) {
      communicationApi
        .sendMessage({
          clientId: appointment.clientId,
          channel: CommunicationChannel.WHATSAPP,
          customMessage: message,
          recipient: rawPhone,
          deliveryMode: 'REDIRECT',
        })
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ['communication-messages'] });
        })
        .catch(() => {});
    }
  };

  const handleMarkStatus = async (status: AppointmentStatus) => {
    setIsUpdating(true);
    try {
      await appointmentsApi.updateStatus(appointment.id, status);
      showToast(`Appointment marked as ${status.toLowerCase()}`, 'success');
      queryClient.invalidateQueries({ queryKey: ['appointment-payment', appointment.id] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['client-payments'] });
      onRefresh();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update status', 'error');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(payAmount);
    if (!numericAmount || numericAmount <= 0) {
      showToast('Enter a valid payment amount', 'error');
      return;
    }
    setIsPaying(true);
    try {
      await appointmentsApi.confirmPayment(appointment.id, {
        amount: numericAmount,
        method: payMethod,
      });
      showToast('Session payment confirmed', 'success');
      queryClient.invalidateQueries({ queryKey: ['appointment-payment', appointment.id] });
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['client-payments'] });
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to confirm payment', 'error');
    } finally {
      setIsPaying(false);
    }
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title="Appointment Details"
      width="max-w-[440px]"
      footer={
        canUpdate && appointment.status !== AppointmentStatus.CANCELLED ? (
          <div className="flex flex-col gap-2 w-full">
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="primary"
                onClick={() => handleMarkStatus(AppointmentStatus.ATTENDED)}
                disabled={isUpdating}
                className="h-9 text-xs flex items-center justify-center gap-1 font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Mark attended</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => handleMarkStatus(AppointmentStatus.NO_SHOW)}
                disabled={isUpdating}
                className="h-9 text-xs flex items-center justify-center gap-1 border-warning text-warning hover:bg-warning-bg"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Mark no-show</span>
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#E6D8F1]/40">
              <Button
                type="button"
                variant="outline"
                onClick={() => onReschedule(appointment)}
                className="h-9 text-xs flex items-center justify-center gap-1 border-purple-200 text-purple-800 hover:bg-purple-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reschedule</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => onCancel(appointment)}
                className="h-9 text-xs flex items-center justify-center gap-1 border-danger/30 text-danger hover:bg-danger-bg"
              >
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Status Chip Banner */}
        <div className="flex items-center justify-between p-3 bg-purple-50/50 rounded-card border border-[#E6D8F1]/60">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Current Status
            </span>
            {isAssessment && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-purple-200 text-purple-800 border border-purple-300">
                Assessment
              </span>
            )}
          </div>
          <StatusChip status={appointment.status} />
        </div>

        {/* Cancellation Notice */}
        {appointment.status === AppointmentStatus.CANCELLED && (
          <div className="p-3.5 bg-danger-bg/60 rounded-card border border-danger/30 text-xs space-y-1">
            <span className="font-bold text-danger uppercase tracking-wider text-[10px]">
              Cancellation Notice
            </span>
            <p className="text-gray-800">
              {appointment.cancelReason ||
                appointment.cancellationReason ||
                'Cancelled by clinic administration.'}
            </p>
          </div>
        )}

        {/* Client or Lead Record link */}
        <div className="space-y-1">
          <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
            {appointment.leadId ? 'Enquiry Lead' : 'Client'}
          </span>
          <div className="flex items-center justify-between p-3 bg-white border border-[#E6D8F1]/60 rounded-card">
            <div>
              <div className="font-bold text-sm text-ink">{clientName}</div>
              {appointment.clientCode ? (
                <div className="text-xs text-purple-800 font-medium">
                  Code: {appointment.clientCode}
                </div>
              ) : appointment.leadId ? (
                <div className="text-xs text-purple-700 font-medium">
                  Lead scheduled for initial clinical assessment
                </div>
              ) : null}
            </div>
            {!isParent && (
              appointment.clientId ? (
                <Link
                  href={`/clients/${appointment.clientId}`}
                  className="text-xs font-semibold text-purple-600 hover:text-purple-800 flex items-center gap-1"
                >
                  <span>Profile</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              ) : appointment.leadId ? (
                <Link
                  href="/leads"
                  className="text-xs font-semibold text-purple-600 hover:text-purple-800 flex items-center gap-1"
                >
                  <span>View in Leads</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              ) : null
            )}
          </div>

          {canSendReminder && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-gray-500">
                {guardianContact?.phone
                  ? `Guardian: ${guardianContact.phone}`
                  : 'No guardian phone on file'}
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={handleSendReminder}
                className="h-8 px-3 text-xs font-semibold flex items-center gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Send Reminder</span>
              </Button>
            </div>
          )}
        </div>

        {/* Clinical Modality & Therapist */}
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <User className="w-4 h-4 text-purple-600 mt-0.5 shrink-0" />
            <div>
              <span className="text-xs font-semibold text-ink">{therapistName}</span>
              <p className="text-xs text-gray-500">{deptName}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Calendar className="w-4 h-4 text-purple-600 mt-0.5 shrink-0" />
            <div>
              <span className="text-xs font-semibold text-ink">{dateFormatted}</span>
              <p className="text-xs text-teal-700 font-medium">{timeFormatted}</p>
            </div>
          </div>

          {/* <div className="flex items-start gap-3">
            <MapPin className="w-4 h-4 text-purple-600 mt-0.5 shrink-0" />
            <div>
              <span className="text-xs font-semibold text-ink">
                {appointment.roomName || 'Therapy Room 1'}
              </span>
              <p className="text-xs text-gray-500">Main Facility</p>
            </div>
          </div> */}
        </div>

        {/* Long-Term Goal set by therapist */}
        <div className="space-y-1.5 pt-3 border-t border-[#E6D8F1]/40">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-purple-800 uppercase tracking-wider">
            <Target className="w-3.5 h-3.5 text-purple-600" />
            <span>Active Long-Term Goal</span>
          </div>
          {isLoadingGoals ? (
            <div className="h-14 bg-gray-100 rounded-btn animate-pulse" />
          ) : activeLtGoal ? (
            <div className="p-3 bg-purple-50/50 rounded-btn border border-purple-100 text-xs text-ink space-y-1">
              <div className="font-semibold text-purple-900">
                {activeLtGoal.domain || 'Primary Clinical Goal'}
              </div>
              <p className="text-gray-700 leading-relaxed">{activeLtGoal.description}</p>
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic">No long-term goal set yet for this client.</p>
          )}
        </div>

        {/* Remark from Previous Session */}
        <div className="space-y-1.5 pt-3 border-t border-[#E6D8F1]/40">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-teal-800 uppercase tracking-wider">
            <FileText className="w-3.5 h-3.5 text-teal-600" />
            <span>Remark from Previous Session</span>
          </div>
          {isLoadingPast ? (
            <div className="h-14 bg-gray-100 rounded-btn animate-pulse" />
          ) : previousRemark ? (
            <div className="p-3 bg-teal-50/50 rounded-btn border border-teal-100 text-xs text-teal-950 leading-relaxed italic">
              "{previousRemark}"
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic">No previous session remarks recorded.</p>
          )}
        </div>

        {/* Session Prep Notes */}
        {appointment.notes && (
          <div className="space-y-1 pt-3 border-t border-[#E6D8F1]/40">
            <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
              Session Prep Notes
            </span>
            <p className="text-xs text-gray-700 bg-gray-50 p-3 rounded-btn border border-gray-100 leading-relaxed">
              {appointment.notes}
            </p>
          </div>
        )}

        {/* Session Payment */}
        <div className="space-y-3 pt-3 border-t border-[#E6D8F1]/40">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-purple-800 uppercase tracking-wider">
              <CreditCard className="w-3.5 h-3.5 text-purple-600" />
              <span>Session Payment</span>
            </div>
            {paymentInfo?.paymentStatus ? (
              <StatusChip status={paymentInfo.paymentStatus} />
            ) : (
              <span className="text-[11px] font-medium text-gray-400">Not Billed</span>
            )}
          </div>

          {isLoadingPayment ? (
            <div className="h-14 bg-gray-100 rounded-btn animate-pulse" />
          ) : paymentInfo?.invoiceId ? (
            <div className="p-3 bg-purple-50/40 rounded-btn border border-purple-100 space-y-2 text-xs">
              <div className="flex justify-between text-gray-600">
                <span>Invoice {paymentInfo.invoiceNo}</span>
                <span className="font-semibold text-ink">
                  {formatINR(paymentInfo.invoiceAmount ?? 0)}
                </span>
              </div>
              <div className="flex justify-between text-gray-600">
                <span>Paid / Balance</span>
                <span className="font-medium text-ink">
                  {formatINR(paymentInfo.invoicePaid)} /{' '}
                  <span className="font-semibold text-amber-700">
                    {formatINR(paymentInfo.invoiceBalance ?? 0)}
                  </span>
                </span>
              </div>

              {canConfirmPayment && (paymentInfo.invoiceBalance ?? 0) > 0 && (
                <form onSubmit={handleConfirmPayment} className="pt-2 border-t border-purple-100 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="number"
                      min="1"
                      step="0.01"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder="Amount"
                      aria-label="Payment amount"
                    />
                    <Select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                      aria-label="Payment method"
                      options={[
                        { value: PaymentMethod.UPI, label: 'UPI' },
                        { value: PaymentMethod.CASH, label: 'Cash' },
                        { value: PaymentMethod.CARD, label: 'Card' },
                        { value: PaymentMethod.BANK_TRANSFER, label: 'Bank Transfer' },
                      ]}
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={isPaying}
                    className="w-full h-8 text-xs font-semibold"
                  >
                    {isPaying ? 'Approving...' : 'Approve & Mark Paid'}
                  </Button>
                </form>
              )}
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic">
              No active Treatment Plan rate or branch assessment fee linked to this session yet.
            </p>
          )}
        </div>
      </div>
    </Drawer>
  );
}
