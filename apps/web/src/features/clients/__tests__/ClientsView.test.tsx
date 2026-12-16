import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClientsView } from '../ClientsView';
import { clientsApi } from '@/lib/api/clients';
import { employeesApi } from '@/lib/api/employees';
import { ToastProvider } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import { usePermissionsStore } from '@/lib/permissions/store';
import { AppModule, PermissionAction, RoleKey } from '@petals/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/lib/context/PageTitleContext', () => ({
  usePageTitle: vi.fn(),
}));

vi.mock('@/lib/api/masterData', () => ({
  useBranches: () => ({ branches: [{ id: 'b1', name: 'Main Branch' }] }),
  useDepartments: () => ({ departments: [{ id: 'd1', name: 'Speech Therapy' }] }),
}));

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    getClients: vi.fn(),
  },
}));

vi.mock('@/lib/api/employees', () => ({
  employeesApi: {
    getEmployees: vi.fn(),
  },
}));

vi.mock('@/lib/permissions/usePermissions', () => ({
  usePermissions: vi.fn(),
}));

vi.mock('@/lib/permissions/store', () => ({
  usePermissionsStore: vi.fn(),
}));

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ClientsView />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ClientsView Therapist Scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePermissionsStore).mockReturnValue({
      selectedBranchId: 'b1',
    } as any);
    vi.mocked(clientsApi.getClients).mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, pageSize: 20, hasNext: false },
    } as any);
    vi.mocked(employeesApi.getEmployees).mockResolvedValue({
      data: [{ id: 'e1', name: 'Dr. Asha' }],
    } as any);
  });

  it('hides Therapist filter and skips employees fetch for THERAPIST without VIEW_ALL', async () => {
    vi.mocked(usePermissions).mockReturnValue({
      myRole: RoleKey.THERAPIST,
      isModuleEnabled: () => true,
      can: (_mod: AppModule, action: PermissionAction) =>
        action === PermissionAction.VIEW,
    });

    renderView();

    await waitFor(() => {
      expect(clientsApi.getClients).toHaveBeenCalled();
    });

    expect(employeesApi.getEmployees).not.toHaveBeenCalled();
    expect(screen.queryByText('All therapists')).toBeNull();
  });

  it('shows Therapist filter and loads employees when THERAPIST has CLIENTS.VIEW_ALL', async () => {
    vi.mocked(usePermissions).mockReturnValue({
      myRole: RoleKey.THERAPIST,
      isModuleEnabled: () => true,
      can: (mod: AppModule, action: PermissionAction) =>
        (mod === AppModule.CLIENTS && action === PermissionAction.VIEW_ALL) ||
        action === PermissionAction.VIEW,
    });

    renderView();

    await waitFor(() => {
      expect(employeesApi.getEmployees).toHaveBeenCalled();
    });

    expect(screen.getAllByText('All therapists').length).toBeGreaterThan(0);
  });

  it('shows Therapist filter and loads employees for DIRECTOR and MANAGER roles', async () => {
    for (const role of [RoleKey.DIRECTOR, RoleKey.MANAGER]) {
      vi.clearAllMocks();
      vi.mocked(usePermissions).mockReturnValue({
        myRole: role,
        isModuleEnabled: () => true,
        can: (_mod: AppModule, action: PermissionAction) =>
          action === PermissionAction.VIEW,
      });

      const { unmount } = renderView();

      await waitFor(() => {
        expect(employeesApi.getEmployees).toHaveBeenCalled();
      });

      expect(screen.getAllByText('All therapists').length).toBeGreaterThan(0);
      unmount();
    }
  });
});
