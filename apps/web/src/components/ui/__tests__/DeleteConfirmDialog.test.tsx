import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { DeleteConfirmDialog } from '../DeleteConfirmDialog';
import { Modal } from '../Modal';
import { AssessmentsTab } from '@/features/client-profile/tabs/AssessmentsTab';
import { clientsApi } from '@/lib/api/clients';
import { ToastProvider } from '@/components/ui/Toast';
import { RoleKey } from '@petals/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    deleteAssessment: vi.fn().mockResolvedValue({}),
  },
}));

describe('DeleteConfirmDialog', () => {
  it('renders itemName and invokes onConfirm / onClose', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <DeleteConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        title="Delete Assessment"
        itemName="Sensory Profile 2"
      />,
    );

    expect(screen.getByText('Delete Assessment')).toBeTruthy();
    expect(screen.getByText('Sensory Profile 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('AssessmentsTab uses DeleteConfirmDialog instead of window.confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const onRefresh = vi.fn();

    render(
      <ToastProvider>
        <AssessmentsTab
          clientId="c1"
          role={RoleKey.DIRECTOR}
          assessments={[
            {
              id: 'a1',
              clientId: 'c1',
              assessorId: 'e1',
              assessedAt: '2026-12-16',
              tool: 'VB-MAPP',
              observations: 'Good attention',
            } as any,
          ]}
          onRefresh={onRefresh}
        />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByTitle('Delete assessment'));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Delete Assessment')).toBeTruthy();
    expect(screen.getAllByText('VB-MAPP').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => {
      expect(clientsApi.deleteAssessment).toHaveBeenCalledWith('a1');
      expect(onRefresh).toHaveBeenCalled();
    });

    confirmSpy.mockRestore();
  });

  it('Modal uses DeleteConfirmDialog when closing with isDirty=true', () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const onClose = vi.fn();

    render(
      <Modal isOpen isDirty onClose={onClose} title="Edit Form">
        <div>Form content</div>
      </Modal>,
    );

    fireEvent.click(screen.getByLabelText('Close dialog'));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Discard Unsaved Changes')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^discard$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);

    confirmSpy.mockRestore();
  });
});
