import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import { ClientWisePaymentsTab } from '../components/ClientWisePaymentsTab';
import { financeApi } from '@/lib/api/finance';

vi.mock('@/lib/api/finance', () => ({
  financeApi: {
    getClientWisePayments: vi.fn(),
  },
}));

describe('ClientWisePaymentsTab', () => {
  it('renders grand totals and client rows', async () => {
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
  });
});
