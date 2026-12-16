import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildAppointmentReminderMessage,
  buildWhatsAppUrl,
  formatWhatsAppPhone,
} from '@/lib/whatsapp';
import { SessionDetailDrawer } from '@/features/appointments/SessionDetailDrawer';
import { ProfileHeader } from '@/features/client-profile/ProfileHeader';
import { OverviewTab } from '@/features/client-profile/tabs/OverviewTab';
import { NewMessageModal } from '../components/NewMessageModal';
import { communicationApi } from '@/lib/api/communication';
import { ToastProvider } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import {
  AppointmentStatus,
  ClientStatus,
  CommunicationChannel,
  RoleKey,
} from '@petals/types';

vi.mock('@/lib/api/communication', () => ({
  communicationApi: {
    sendMessage: vi.fn(),
    createCallLog: vi.fn(),
  },
}));

vi.mock('@/lib/api/appointments', () => ({
  appointmentsApi: {
    getPayment: vi.fn().mockResolvedValue({ data: null }),
    getAppointments: vi.fn().mockResolvedValue({ data: [] }),
    updateStatus: vi.fn(),
    confirmPayment: vi.fn(),
  },
}));

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    getGoals: vi.fn().mockResolvedValue({ data: [] }),
    getGuardians: vi.fn().mockResolvedValue({ data: [] }),
  },
}));

vi.mock('@/lib/permissions/usePermissions', () => ({
  usePermissions: vi.fn(),
}));

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('WhatsApp Helpers & Reminder Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePermissions).mockReturnValue({
      can: () => true,
      isModuleEnabled: () => true,
      myRole: RoleKey.MANAGER,
    });
    vi.mocked(communicationApi.sendMessage).mockResolvedValue({
      data: { id: 'log-1', status: 'SENT' as any, message: 'ok' },
    });
  });

  it('normalizes phone numbers and builds prefilled wa.me reminder URL', () => {
    expect(formatWhatsAppPhone('9876543210')).toBe('919876543210');
    expect(formatWhatsAppPhone('+91 98765-43210')).toBe('919876543210');

    const msg = buildAppointmentReminderMessage({
      guardianName: 'Rajesh',
      clientName: 'Aarav Sharma',
      therapistName: 'Dr. Neha',
      dateLabel: 'Tuesday, 16 December 2026',
      timeLabel: '10:00 AM – 10:45 AM',
    });

    expect(msg).toContain('Aarav Sharma');
    expect(msg).toContain('Dr. Neha');
    expect(msg).toContain('Tuesday, 16 December 2026');
    expect(msg).toContain('10:00 AM – 10:45 AM');

    const url = buildWhatsAppUrl('+91 98765 43210', msg);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1])).toBe(msg);
  });

  it('shows Send Reminder for MANAGER/DIRECTOR in SessionDetailDrawer, opens wa.me and logs message', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderWithProviders(
      <SessionDetailDrawer
        isOpen
        onClose={vi.fn()}
        onReschedule={vi.fn()}
        onCancel={vi.fn()}
        onRefresh={vi.fn()}
        role={RoleKey.MANAGER}
        appointment={{
          id: 'appt-1',
          branchId: 'b1',
          clientId: 'c1',
          therapistId: 't1',
          status: AppointmentStatus.SCHEDULED,
          startsAt: '2026-12-16T10:00:00.000Z',
          endsAt: '2026-12-16T10:45:00.000Z',
          client: {
            id: 'c1',
            name: 'Aarav Sharma',
            clientCode: 'KOC-001',
            guardians: [
              {
                isPrimary: true,
                relation: 'Father',
                guardian: {
                  id: 'g1',
                  name: 'Rajesh Sharma',
                  whatsappNo: '9876543210',
                  whatsappConsent: false,
                },
              },
            ],
          },
          therapist: {
            user: { name: 'Dr. Neha' },
          },
        }}
      />,
    );

    const btn = screen.getByRole('button', { name: /send reminder/i });
    fireEvent.click(btn);

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://wa.me/919876543210?text='),
      '_blank',
      'noopener,noreferrer',
    );
    const openedUrl = openSpy.mock.calls[0][0] as string;
    const decodedText = decodeURIComponent(openedUrl.split('?text=')[1]);
    expect(decodedText).toContain('Aarav Sharma');
    expect(decodedText).toContain('Dr. Neha');

    await waitFor(() => {
      expect(communicationApi.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c1',
          channel: CommunicationChannel.WHATSAPP,
          recipient: '9876543210',
          deliveryMode: 'REDIRECT',
        }),
      );
    });

    openSpy.mockRestore();
  });

  it('hides Send Reminder button for THERAPIST and PARENT roles', () => {
    const baseAppointment = {
      id: 'appt-1',
      branchId: 'b1',
      clientId: 'c1',
      therapistId: 't1',
      status: AppointmentStatus.SCHEDULED,
      startsAt: '2026-12-16T10:00:00.000Z',
      endsAt: '2026-12-16T10:45:00.000Z',
      client: { id: 'c1', name: 'Aarav Sharma' },
      therapist: { user: { name: 'Dr. Neha' } },
    };

    const { unmount } = renderWithProviders(
      <SessionDetailDrawer
        isOpen
        onClose={vi.fn()}
        onReschedule={vi.fn()}
        onCancel={vi.fn()}
        onRefresh={vi.fn()}
        role={RoleKey.THERAPIST}
        appointment={baseAppointment}
      />,
    );
    expect(screen.queryByRole('button', { name: /send reminder/i })).toBeNull();
    unmount();

    renderWithProviders(
      <SessionDetailDrawer
        isOpen
        onClose={vi.fn()}
        onReschedule={vi.fn()}
        onCancel={vi.fn()}
        onRefresh={vi.fn()}
        role={RoleKey.PARENT}
        appointment={baseAppointment}
      />,
    );
    expect(screen.queryByRole('button', { name: /send reminder/i })).toBeNull();
  });

  it('NewMessageModal resolves guardian whatsappNo and redirects to WhatsApp with REDIRECT logging', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderWithProviders(
      <NewMessageModal
        isOpen
        onClose={vi.fn()}
        clients={[
          {
            id: 'c1',
            name: 'Aarav Sharma',
            clientCode: 'KOC-001',
            guardians: [
              {
                isPrimary: true,
                relation: 'Mother',
                guardian: {
                  id: 'g1',
                  name: 'Meera Sharma',
                  whatsappNo: '9876543211',
                  whatsappConsent: false,
                  user: { phone: '9876543211', email: 'meera@example.com' },
                },
              },
            ],
          } as any,
        ]}
        templates={[]}
      />,
    );

    fireEvent.change(screen.getByLabelText(/client & guardian/i), {
      target: { value: 'c1' },
    });
    fireEvent.change(
      screen.getByPlaceholderText(/enter transactional message text/i),
      { target: { value: 'Reminder: session tomorrow at 11 AM.' } },
    );
    fireEvent.click(screen.getByRole('button', { name: /open in whatsapp/i }));

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://wa.me/919876543211?text='),
      '_blank',
      'noopener,noreferrer',
    );

    await waitFor(() => {
      expect(communicationApi.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c1',
          channel: CommunicationChannel.WHATSAPP,
          customMessage: 'Reminder: session tomorrow at 11 AM.',
          recipient: '9876543211',
          deliveryMode: 'REDIRECT',
        }),
      );
    });

    openSpy.mockRestore();
  });

  it('ProfileHeader Send message opens WhatsApp chat for primary guardian whatsappNo', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderWithProviders(
      <ProfileHeader
        client={{
          id: 'dc06b884-da4d-4f53-908d-72b867d9c269',
          name: 'Arjun',
          clientCode: 'KOC-01-2026-0004',
          dob: '2017-06-07T00:00:00.000Z',
          status: ClientStatus.ACTIVE,
          branchId: 'b1',
          allowedTabs: ['overview'],
          createdAt: '2026-11-12T18:25:29.991Z',
          updatedAt: '2026-11-12T18:25:29.991Z',
        }}
        guardians={[
          {
            isPrimary: true,
            guardian: {
              name: 'deepa',
              whatsappNo: '+919496228201',
            },
          },
        ]}
        onEdit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(openSpy).toHaveBeenCalledWith(
      'https://wa.me/919496228201',
      '_blank',
      'noopener,noreferrer',
    );

    openSpy.mockRestore();
  });

  it('ProfileHeader and OverviewTab render real plans, therapists, departments, guardians, and caseHistory without dummy fallbacks', () => {
    const overviewPayload = {
      id: 'dc06b884-da4d-4f53-908d-72b867d9c269',
      branchId: 'b1',
      name: 'Arjun',
      dob: '2017-06-07T00:00:00.000Z',
      status: ClientStatus.ACTIVE,
      caseHistory: 'Referred for speech clarity and attention support.',
      createdAt: '2026-11-12T18:25:29.991Z',
      updatedAt: '2026-11-12T18:25:29.991Z',
      plans: [
        {
          id: 'p1',
          department: { id: 'd1', name: 'ABA / Behavioral Therapy', code: 'ABA' },
          therapist: {
            id: 't1',
            designation: 'Senior Therapist',
            user: { name: 'Megna Menon' },
          },
        },
      ],
      guardians: [
        {
          relation: 'Mother',
          isPrimary: true,
          guardian: {
            id: 'g1',
            name: 'deepa',
            whatsappNo: '+919496228201',
            whatsappConsent: false,
            emailConsent: false,
            user: { email: 'amjadkj26523@gmail.com' },
          },
        },
      ],
    };

    const { unmount } = renderWithProviders(
      <ProfileHeader
        client={{
          id: overviewPayload.id,
          clientCode: 'KOC-01-2026-0004',
          name: overviewPayload.name,
          dob: overviewPayload.dob,
          status: overviewPayload.status,
          branchId: overviewPayload.branchId,
          allowedTabs: ['overview'],
          createdAt: overviewPayload.createdAt,
          updatedAt: overviewPayload.updatedAt,
        }}
        plans={overviewPayload.plans}
        guardians={overviewPayload.guardians}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText('ABA / Behavioral Therapy')).toBeTruthy();
    expect(screen.queryByText('Speech Therapy')).toBeNull();
    unmount();

    renderWithProviders(
      <OverviewTab
        clientId={overviewPayload.id}
        data={overviewPayload as any}
        role={RoleKey.DIRECTOR}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText('Megna Menon')).toBeTruthy();
    expect(screen.getByText('ABA / Behavioral Therapy')).toBeTruthy();
    expect(screen.getByText('deepa')).toBeTruthy();
    expect(screen.getByText('+919496228201')).toBeTruthy();
    expect(screen.getByText('Referred for speech clarity and attention support.')).toBeTruthy();
    expect(screen.queryByText('Dr. Ananya Sharma')).toBeNull();
    expect(screen.queryByText('Deepa Nair')).toBeNull();
  });
});
