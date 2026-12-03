import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PaymentsTab } from '../tabs/PaymentsTab';
import { clientsApi } from '@/lib/api/clients';
import { financeApi } from '@/lib/api/finance';
import { ToastProvider } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { AppointmentStatus, InvoiceStatus, RoleKey } from '@petals/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    getClientPayments: vi.fn(),
  },
}));

vi.mock('@/lib/api/finance', () => ({
  financeApi: {
    recordPayment: vi.fn(),
  },
}));

vi.mock('@/lib/permissions/usePermissions', () => ({
  usePermissions: vi.fn(),
}));

describe('PaymentsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePermissions).mockReturnValue({
      can: () => true,
      isModuleEnabled: () => true,
      myRole: RoleKey.DIRECTOR,
    });
  });

  it('renders summary totals, appointment day, session rate, therapist name, and approve flow', async () => {
    vi.mocked(clientsApi.getClientPayments).mockResolvedValue({
      data: {
        summary: { totalBilled: 1500, totalPaid: 500, balanceDue: 1000 },
        data: [
          {
            appointmentId: 'appt-1',
            invoiceId: 'inv-1',
            invoiceNo: 'INV-KOC-2026-0001',
            invoiceStatus: InvoiceStatus.PAID,
            sessionAmount: 500,
            sessionRate: 500,
            paidAmount: 500,
            balanceDue: 0,
            sessionDate: '2026-03-01T10:00:00.000Z',
            appointmentStatus: AppointmentStatus.ATTENDED,
            therapistName: 'Dr. Neha',
            departmentName: 'OT',
          },
          {
            appointmentId: 'appt-2',
            invoiceId: 'inv-2',
            invoiceNo: 'INV-KOC-2026-0002',
            invoiceStatus: InvoiceStatus.PENDING,
            sessionAmount: 1000,
            sessionRate: 1000,
            paidAmount: 0,
            balanceDue: 1000,
            sessionDate: '2026-03-08T10:00:00.000Z',
            appointmentStatus: AppointmentStatus.SCHEDULED,
            therapistName: 'Dr. Priya',
            departmentName: 'Speech',
          },
        ],
      },
    });
    vi.mocked(financeApi.recordPayment).mockResolvedValueOnce({ data: {} as any });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <PaymentsTab clientId="client-1" clientName="Aarav Sharma" />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('INV-KOC-2026-0001').length).toBeGreaterThan(0);
    });

    expect(screen.getByText('₹1,500')).toBeInTheDocument();
    expect(screen.getAllByText('Dr. Neha').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Dr. Priya').length).toBeGreaterThan(0);
    expect(screen.getAllByText('INV-KOC-2026-0002').length).toBeGreaterThan(0);

    const approveBtns = screen.getAllByRole('button', { name: /approve/i });
    expect(approveBtns.length).toBeGreaterThan(0);
    fireEvent.click(approveBtns[0]);

    expect(await screen.findByText('Approve Session Payment')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /approve & mark paid/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(financeApi.recordPayment).toHaveBeenCalledWith(
        'inv-2',
        expect.objectContaining({ amount: 1000 }),
      );
    });
  });

  it('handles unwrapped { summary, data } API response from fetcher', async () => {
    vi.mocked(clientsApi.getClientPayments).mockResolvedValueOnce({
      summary: { totalBilled: 800, totalPaid: 0, balanceDue: 800 },
      data: [
        {
          appointmentId: 'appt-3',
          invoiceId: 'inv-3',
          invoiceNo: 'INV-KOC-2026-0003',
          invoiceStatus: InvoiceStatus.PENDING,
          sessionAmount: 800,
          sessionRate: 800,
          paidAmount: 0,
          balanceDue: 800,
          sessionDate: '2026-03-10T11:00:00.000Z',
          appointmentStatus: AppointmentStatus.SCHEDULED,
          therapistName: 'Dr. Kavya',
          departmentName: 'ABA',
        },
      ],
    } as any);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <PaymentsTab clientId="client-2" clientName="Diya Patel" />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('INV-KOC-2026-0003').length).toBeGreaterThan(0);
    });

    expect(screen.getAllByText('Dr. Kavya').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹800').length).toBeGreaterThan(0);
  });
});
