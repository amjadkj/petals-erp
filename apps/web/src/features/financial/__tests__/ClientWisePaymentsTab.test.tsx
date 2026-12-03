import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import { ClientWisePaymentsTab } from '../components/ClientWisePaymentsTab';
import { financeApi } from '@/lib/api/finance';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock('@/lib/api/finance', () => ({
  financeApi: {
    getClientWisePayments: vi.fn(),
  },
}));

describe('ClientWisePaymentsTab', () => {
  it('renders grand totals, client rows, and links to client payments tab', async () => {
    vi.mocked(financeApi.getClientWisePayments).mockResolvedValueOnce({
      data: {
        summary: { totalBilled: 2000, totalPaid: 1200, balanceDue: 800 },
        total: 1,
        data: [
          {
            clientId: 'c-1',
            clientCode: 'KOC-2026-0001',
            clientName: 'Aarav Sharma',
            branchName: 'Kochi',
            totalBilled: 2000,
            totalPaid: 1200,
            balanceDue: 800,
            sessionCount: 4,
            paidSessionCount: 3,
            pendingSessionCount: 1,
          },
        ],
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ClientWisePaymentsTab />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Aarav Sharma').length).toBeGreaterThan(0);
    });

    expect(screen.getAllByText('KOC-2026-0001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3 paid / 1 pending').length).toBeGreaterThan(0);

    const paymentLinks = screen.getAllByRole('link', { name: /Aarav Sharma|Payments/i });
    expect(paymentLinks.some((l) => l.getAttribute('href') === '/clients/c-1?tab=payments')).toBe(
      true,
    );
  });

  it('handles unwrapped { summary, data, total } API response from fetcher', async () => {
    vi.mocked(financeApi.getClientWisePayments).mockResolvedValueOnce({
      summary: { totalBilled: 3500, totalPaid: 1500, balanceDue: 2000 },
      total: 1,
      data: [
        {
          clientId: 'c-2',
          clientCode: 'KOC-2026-0002',
          clientName: 'Diya Patel',
          branchName: 'Kochi',
          totalBilled: 3500,
          totalPaid: 1500,
          balanceDue: 2000,
          sessionCount: 5,
          paidSessionCount: 2,
          pendingSessionCount: 3,
        },
      ],
    } as any);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ClientWisePaymentsTab />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Diya Patel').length).toBeGreaterThan(0);
    });

    expect(screen.getAllByText('₹3,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹2,000').length).toBeGreaterThan(0);
  });
});
