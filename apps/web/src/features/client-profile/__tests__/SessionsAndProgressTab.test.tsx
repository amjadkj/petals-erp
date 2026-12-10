import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProgressTab } from '../tabs/ProgressTab';
import { SessionsTab } from '../tabs/SessionsTab';
import { clientsApi } from '@/lib/api/clients';
import { ToastProvider } from '@/components/ui/Toast';
import { usePermissions } from '@/lib/permissions/usePermissions';
import {
  AppointmentStatus,
  GoalTerm,
  ProgressLevel,
  RoleKey,
  SubgoalFrequency,
} from '@petals/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    getClientSessions: vi.fn(),
    getGoals: vi.fn(),
    createGoal: vi.fn(),
    createSubgoal: vi.fn(),
    createProgressEntry: vi.fn(),
    updateProgressEntry: vi.fn(),
  },
}));

vi.mock('@/lib/permissions/usePermissions', () => ({
  usePermissions: vi.fn(),
}));

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('ProgressTab & SessionsTab Session Report Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePermissions).mockReturnValue({
      can: () => true,
      isModuleEnabled: () => true,
      myRole: RoleKey.THERAPIST,
    });
  });

  it('allows adding a long-term goal with multiple subgoals from ProgressTab', async () => {
    const onRefresh = vi.fn();
    vi.mocked(clientsApi.createGoal).mockResolvedValue({
      data: {
        id: 'g-new',
        planId: 'tp-1',
        title: 'Functional Speech',
        term: GoalTerm.LONG,
        status: 'NOT_STARTED',
      },
    } as any);

    renderWithProviders(
      <ProgressTab
        clientId="c1"
        goals={[]}
        treatmentPlans={[
          {
            id: 'tp-1',
            status: 'ACTIVE',
            department: { id: 'd1', name: 'Speech Therapy' },
            therapist: { id: 't1', user: { name: 'Dr. Asha' } },
          } as any,
        ]}
        role={RoleKey.THERAPIST}
        onRefresh={onRefresh}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /add long-term goal/i }));

    fireEvent.change(screen.getByLabelText(/long-term goal title/i), {
      target: { value: 'Functional Speech' },
    });

    const subgoalInputs = screen.getAllByPlaceholderText(
      /combine noun \+ verb during play/i,
    );
    fireEvent.change(subgoalInputs[0], {
      target: { value: 'Spontaneously request water' },
    });

    fireEvent.click(screen.getByRole('button', { name: /add subgoal/i }));
    const updatedSubgoalInputs = screen.getAllByPlaceholderText(
      /combine noun \+ verb during play/i,
    );
    fireEvent.change(updatedSubgoalInputs[1], {
      target: { value: 'Use 2-word greetings' },
    });

    fireEvent.click(screen.getByRole('button', { name: /save long-term goal/i }));

    await waitFor(() => {
      expect(clientsApi.createGoal).toHaveBeenCalledWith(
        'tp-1',
        expect.objectContaining({
          title: 'Functional Speech',
          term: GoalTerm.LONG,
          subgoals: [
            {
              description: 'Spontaneously request water',
              frequency: SubgoalFrequency.WEEKLY,
              status: 'NOT_STARTED',
            },
            {
              description: 'Use 2-word greetings',
              frequency: SubgoalFrequency.WEEKLY,
              status: 'NOT_STARTED',
            },
          ],
        }),
      );
    });
    expect(onRefresh).toHaveBeenCalled();
  });

  it('shows Add Session Report only on ATTENDED sessions, supports inline subgoal creation and submission', async () => {
    vi.mocked(clientsApi.getClientSessions).mockResolvedValue({
      data: [
        {
          id: 'appt-sched',
          startsAt: '2026-04-05T10:00:00.000Z',
          endsAt: '2026-04-05T10:45:00.000Z',
          status: AppointmentStatus.SCHEDULED,
          type: 'REGULAR',
          therapist: { id: 't1', user: { name: 'Dr. Neha' } },
          progressEntries: [],
        },
        {
          id: 'appt-att',
          startsAt: '2026-04-04T11:00:00.000Z',
          endsAt: '2026-04-04T11:45:00.000Z',
          status: AppointmentStatus.ATTENDED,
          type: 'REGULAR',
          therapist: {
            id: 't1',
            user: { name: 'Dr. Neha' },
            department: { code: 'OT', name: 'Occupational Therapy' },
          },
          progressEntries: [],
        },
      ],
    } as any);

    vi.mocked(clientsApi.getGoals).mockResolvedValue({
      data: [
        {
          id: 'g1',
          planId: 'tp-1',
          title: 'Improve Fine Motor Control',
          domain: 'Occupational Therapy',
          term: GoalTerm.LONG,
          status: 'IN_PROGRESS',
          subgoals: [
            {
              id: 'sg1',
              goalId: 'g1',
              description: 'Tripod pencil grasp',
              frequency: SubgoalFrequency.DAILY,
              status: 'IN_PROGRESS',
            },
          ],
        },
      ],
    } as any);

    vi.mocked(clientsApi.createSubgoal).mockResolvedValue({
      data: {
        id: 'sg-inline',
        goalId: 'g1',
        description: 'Cut along straight line',
        frequency: SubgoalFrequency.WEEKLY,
        status: 'NOT_STARTED',
      },
    } as any);

    vi.mocked(clientsApi.createProgressEntry).mockResolvedValue({
      data: { id: 'pe-1' },
    } as any);

    renderWithProviders(<SessionsTab clientId="c1" role={RoleKey.THERAPIST} />);

    await waitFor(() => {
      expect(screen.getByText(/session history \(2\)/i)).toBeTruthy();
    });

    const addReportButtons = screen.getAllByRole('button', {
      name: /add session report/i,
    });
    expect(addReportButtons).toHaveLength(1);

    fireEvent.click(addReportButtons[0]);

    fireEvent.click(screen.getByRole('button', { name: /create new subgoal/i }));
    fireEvent.change(screen.getByLabelText(/new subgoal description/i), {
      target: { value: 'Cut along straight line' },
    });
    fireEvent.change(screen.getByLabelText(/frequency/i), {
      target: { value: SubgoalFrequency.WEEKLY },
    });
    fireEvent.click(screen.getByRole('button', { name: /save subgoal/i }));

    await waitFor(() => {
      expect(clientsApi.createSubgoal).toHaveBeenCalledWith('g1', {
        description: 'Cut along straight line',
        frequency: SubgoalFrequency.WEEKLY,
      });
    });

    fireEvent.change(screen.getByLabelText(/description \/ activity/i), {
      target: { value: 'Practiced scissor cutting with thick card' },
    });
    fireEvent.change(screen.getByLabelText(/^response$/i), {
      target: { value: 'Completed 3 strips independently' },
    });
    fireEvent.change(screen.getByLabelText(/^remark$/i), {
      target: { value: 'Continue home worksheet' },
    });

    fireEvent.click(screen.getByRole('button', { name: /save session report/i }));

    await waitFor(() => {
      expect(clientsApi.createProgressEntry).toHaveBeenCalledWith(
        'sg-inline',
        expect.objectContaining({
          appointmentId: 'appt-att',
          level: ProgressLevel.PROGRESSING,
          description: 'Practiced scissor cutting with thick card',
          response: 'Completed 3 strips independently',
          remarks: 'Continue home worksheet',
        }),
      );
    });
  });

  it('renders saved session report details and Edit Report button when report exists', async () => {
    vi.mocked(clientsApi.getClientSessions).mockResolvedValue({
      data: [
        {
          id: 'appt-with-report',
          startsAt: '2026-04-02T09:00:00.000Z',
          endsAt: '2026-04-02T09:45:00.000Z',
          status: AppointmentStatus.ATTENDED,
          type: 'REGULAR',
          therapist: { id: 't1', user: { name: 'Dr. Asha' } },
          progressEntries: [
            {
              id: 'pe-99',
              subgoalId: 'sg1',
              appointmentId: 'appt-with-report',
              entryDate: '2026-04-02T09:00:00.000Z',
              level: ProgressLevel.ACHIEVED,
              description: 'Structured imitation play',
              response: 'Maintained joint attention',
              remarks: 'Ready for next phase',
              subgoal: {
                id: 'sg1',
                description: 'Eye contact for 5 seconds',
                goal: {
                  id: 'g1',
                  title: 'Joint Attention & Social Engagement',
                },
              },
            },
          ],
        },
      ],
    } as any);

    vi.mocked(clientsApi.getGoals).mockResolvedValue({
      data: [
        {
          id: 'g1',
          planId: 'tp-1',
          title: 'Joint Attention & Social Engagement',
          term: GoalTerm.LONG,
          status: 'IN_PROGRESS',
          subgoals: [
            {
              id: 'sg1',
              goalId: 'g1',
              description: 'Eye contact for 5 seconds',
              frequency: SubgoalFrequency.DAILY,
              status: 'IN_PROGRESS',
            },
          ],
        },
      ],
    } as any);

    renderWithProviders(<SessionsTab clientId="c1" role={RoleKey.DIRECTOR} />);

    await waitFor(() => {
      expect(screen.getByText('Joint Attention & Social Engagement')).toBeTruthy();
    });
    expect(screen.getByText('Eye contact for 5 seconds')).toBeTruthy();
    expect(screen.getByText('Structured imitation play')).toBeTruthy();
    expect(screen.getByText('Maintained joint attention')).toBeTruthy();
    expect(screen.getByText('Ready for next phase')).toBeTruthy();
    expect(screen.getByRole('button', { name: /edit report/i })).toBeTruthy();
  });
});
