import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import { PaymentsTab } from '../tabs/PaymentsTab';
import { clientsApi } from '@/lib/api/clients';
import { InvoiceStatus } from '@petals/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    getClientPayments: vi.fn(),
  },
}));

describe('PaymentsTab', () => {
  it('renders summary totals and per-session invoice rows', async () => {
    vi.mocked(clientsApi.getClientPayments).mockResolvedValueOnce({
      data: {
        summary: { totalBilled: 1500, totalPaid: 500, balanceDue: 1000 },
        data: [
          {
            appointmentId: 'appt-1',
            invoiceId: 'inv-1',
            invoiceNo: 'INV-KOC-2026-0001',
            invoiceStatus: InvoiceStatus.PAID,
            sessionAmount: 500,
            paidAmount: 500,
            balanceDue: 0,
            sessionDate: '2026-03-01T10:00:00.000Z',
            therapistName: 'Dr. Neha',
            departmentName: 'OT',
          },
          {
            appointmentId: 'appt-2',
            invoiceId: 'inv-2',
            invoiceNo: 'INV-KOC-2026-0002',
            invoiceStatus: InvoiceStatus.PENDING,
            sessionAmount: 1000,
            paidAmount: 0,
            balanceDue: 1000,
            sessionDate: '2026-03-08T10:00:00.000Z',
            therapistName: 'Dr. Neha',
            departmentName: 'Speech',
          },
        ],
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <PaymentsTab clientId="client-1" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('INV-KOC-2026-0001').length).toBeGreaterThan(0);
    });

    expect(screen.getByText('₹1,500')).toBeInTheDocument();
    expect(screen.getAllByText('INV-KOC-2026-0002').length).toBeGreaterThan(0);
  });
});
