import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { ClinicalService } from './clinical.service';
import { PrismaService } from '../common/prisma';
import { VersionService } from '../clinical-history/version.service';
import { NotificationService } from '../notification/notification.service';
import { RoleKey } from '@petals/types';

describe('ClinicalService', () => {
  let service: ClinicalService;
  let prisma: any;
  let versionService: any;

  const mockPrisma: any = {
    unscopedClient: {
      client: {
        findUnique: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      assessment: {
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      treatmentPlan: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      goal: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      subgoal: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      progressEntry: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      appointment: {
        findFirst: jest.fn(),
      },
      department: {
        findUnique: jest.fn(),
      },
    },
    $transaction: jest.fn((callback: any) => callback(mockPrisma.unscopedClient)),
  };

  const mockVersionService = {
    recordEdit: jest.fn().mockResolvedValue({ id: 'ver-edit' }),
    recordDelete: jest.fn().mockResolvedValue({ id: 'ver-del' }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ClinicalService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: VersionService, useValue: mockVersionService },
        {
          provide: NotificationService,
          useValue: {
            createNotification: jest.fn().mockResolvedValue({}),
            getUserNotifications: jest.fn().mockResolvedValue([]),
            getUnreadCount: jest.fn().mockResolvedValue(0),
            markAsRead: jest.fn().mockResolvedValue({}),
            markAllAsRead: jest.fn().mockResolvedValue({ count: 0 }),
          },
        },
      ],
    }).compile();

    service = module.get<ClinicalService>(ClinicalService);
    prisma = module.get(PrismaService);
    versionService = module.get(VersionService);
  });

  describe('checkClientReadAccess & Shared Client Visibility', () => {
    it('allows Director access across any client', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });

      const client = await service.checkClientReadAccess('c1', 'u-dir', RoleKey.DIRECTOR, []);
      expect(client.id).toBe('c1');
    });

    it('rejects Parent if client is not linked', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [{ guardian: { userId: 'u-other' }, canViewAssessment: true }],
      });

      await expect(
        service.checkClientReadAccess('c1', 'u-parent', RoleKey.PARENT, ['b1']),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects Parent if assessment tab is checked and canViewAssessment is false', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [{ guardian: { userId: 'u-parent' }, canViewAssessment: false }],
      });

      await expect(
        service.checkClientReadAccess('c1', 'u-parent', RoleKey.PARENT, ['b1'], true),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks Therapist access to client in an unassigned branch', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b2',
        deletedAt: null,
        guardians: [],
      });

      await expect(
        service.checkClientReadAccess('c1', 'u-therapist', RoleKey.THERAPIST, ['b1']),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Author-only editing and Director override on Assessments', () => {
    it('allows author therapist to edit their own assessment', async () => {
      prisma.unscopedClient.assessment.findUnique.mockResolvedValue({
        id: 'a1',
        assessorId: 'emp-1',
        deletedAt: null,
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
      prisma.unscopedClient.assessment.update.mockResolvedValue({ id: 'a1', observation: 'Updated' });

      const result = await service.updateAssessment(
        'a1',
        { observation: 'Updated' },
        'u-therapist-1',
        RoleKey.THERAPIST,
      );

      expect(result.observation).toBe('Updated');
      expect(versionService.recordEdit).toHaveBeenCalled();
    });

    it('blocks a therapist from editing another therapist assessment', async () => {
      prisma.unscopedClient.assessment.findUnique.mockResolvedValue({
        id: 'a1',
        assessorId: 'emp-1', // created by emp-1
        deletedAt: null,
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-2' }); // current user is emp-2

      await expect(
        service.updateAssessment('a1', { observation: 'Hacked' }, 'u-therapist-2', RoleKey.THERAPIST),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows Director to override and edit another therapist assessment', async () => {
      prisma.unscopedClient.assessment.findUnique.mockResolvedValue({
        id: 'a1',
        assessorId: 'emp-1',
        deletedAt: null,
      });
      prisma.unscopedClient.assessment.update.mockResolvedValue({ id: 'a1', observation: 'Director update' });

      const result = await service.updateAssessment(
        'a1',
        { observation: 'Director update' },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(result.observation).toBe('Director update');
      expect(versionService.recordEdit).toHaveBeenCalled();
    });
  });

  describe('Author-only editing and Director override on Progress Entries', () => {
    it('blocks therapist from editing another therapist progress entry', async () => {
      prisma.unscopedClient.progressEntry.findUnique.mockResolvedValue({
        id: 'pe-1',
        authorId: 'emp-1',
        deletedAt: null,
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-2' });

      await expect(
        service.updateProgressEntry('pe-1', { remarks: 'Changed' }, 'u-therapist-2', RoleKey.THERAPIST),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows Director to override and delete another therapist progress entry', async () => {
      prisma.unscopedClient.progressEntry.findUnique.mockResolvedValue({
        id: 'pe-1',
        authorId: 'emp-1',
        deletedAt: null,
      });
      prisma.unscopedClient.progressEntry.update.mockResolvedValue({ id: 'pe-1', deletedAt: new Date() });

      const res = await service.deleteProgressEntry('pe-1', 'u-dir', RoleKey.DIRECTOR);
      expect(res.deletedAt).toBeDefined();
      expect(versionService.recordDelete).toHaveBeenCalled();
    });
  });

  describe('Goals & Subgoals Fixed Query Count', () => {
    it('fetches goals with nested subgoals in fixed queries', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.goal.findMany.mockResolvedValue([
        {
          id: 'g1',
          title: 'Goal 1',
          subgoals: [{ id: 'sg1', description: 'Subgoal 1' }],
        },
      ]);

      const goals = await service.findGoals('c1', 'u-dir', RoleKey.DIRECTOR, []);
      expect(goals).toHaveLength(1);
      expect(goals[0].subgoals).toHaveLength(1);
    });

    it('creates a long-term goal with nested subgoals in one call', async () => {
      prisma.unscopedClient.treatmentPlan.findUnique.mockResolvedValue({
        id: 'tp1',
        clientId: 'c1',
        branchId: 'b1',
        deletedAt: null,
        client: { id: 'c1', branchId: 'b1', deletedAt: null, guardians: [] },
      });
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-dir' });
      prisma.unscopedClient.goal.create.mockResolvedValue({
        id: 'g-new',
        planId: 'tp1',
        title: 'Improve Expressive Speech',
        term: 'LONG',
        subgoals: [
          { id: 'sg1', description: 'Use 2-word phrases', frequency: 'DAILY' },
          { id: 'sg2', description: 'Request preferred toy', frequency: 'WEEKLY' },
        ],
      });

      const created = await service.createGoal(
        'tp1',
        {
          title: 'Improve Expressive Speech',
          term: 'LONG' as any,
          subgoals: [
            { description: 'Use 2-word phrases', frequency: 'DAILY' as any },
            { description: 'Request preferred toy', frequency: 'WEEKLY' as any },
          ],
        },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(created.subgoals).toHaveLength(2);
      expect(prisma.unscopedClient.goal.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subgoals: {
              create: [
                { description: 'Use 2-word phrases', frequency: 'DAILY' },
                { description: 'Request preferred toy', frequency: 'WEEKLY' },
              ],
            },
          }),
        }),
      );
    });

    it('rejects duplicate session report for an attended appointment', async () => {
      prisma.unscopedClient.subgoal.findUnique.mockResolvedValue({
        id: 'sg1',
        goal: { plan: { clientId: 'c1', client: { id: 'c1', branchId: 'b1' } } },
      });
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue({
        id: 'appt-1',
        status: 'ATTENDED',
        therapistId: 'emp-t1',
      });
      prisma.unscopedClient.progressEntry.findFirst.mockResolvedValue({
        id: 'pe-existing',
      });

      await expect(
        service.createProgressEntry(
          'sg1',
          {
            entryDate: '2026-04-01T10:00:00.000Z',
            appointmentId: 'appt-1',
            level: 'PROGRESSING' as any,
            description: 'Duplicate entry',
          },
          'u-dir',
          RoleKey.DIRECTOR,
          [],
        ),
      ).rejects.toThrow(/already exists/i);
    });

    it('falls back to appointment therapistId when author has no employee profile', async () => {
      prisma.unscopedClient.subgoal.findUnique.mockResolvedValue({
        id: 'sg1',
        goal: { plan: { clientId: 'c1', client: { id: 'c1', branchId: 'b1' } } },
      });
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue({
        id: 'appt-1',
        status: 'ATTENDED',
        therapistId: 'emp-t1',
      });
      prisma.unscopedClient.progressEntry.findFirst.mockResolvedValue(null);
      prisma.unscopedClient.employee.findUnique.mockResolvedValue(null);
      prisma.unscopedClient.progressEntry.create.mockResolvedValue({
        id: 'pe-new',
        subgoalId: 'sg1',
        appointmentId: 'appt-1',
        authorId: 'emp-t1',
      });

      const entry = await service.createProgressEntry(
        'sg1',
        {
          entryDate: '2026-04-01T10:00:00.000Z',
          appointmentId: 'appt-1',
          level: 'PROGRESSING' as any,
          description: 'Session activity',
          response: 'Engaged well',
          remarks: 'Continue daily',
        },
        'u-dir',
        RoleKey.DIRECTOR,
        [],
      );

      expect(entry.id).toBe('pe-new');
      expect(prisma.unscopedClient.progressEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            authorId: 'emp-t1',
            appointmentId: 'appt-1',
          }),
        }),
      );
    });

    it('updates progress entry and reassigns subgoalId when provided', async () => {
      prisma.unscopedClient.progressEntry.findUnique.mockResolvedValue({
        id: 'pe-1',
        subgoalId: 'sg1',
        authorId: 'emp-t1',
        deletedAt: null,
        subgoal: {
          goal: {
            plan: { clientId: 'c1', client: { id: 'c1', branchId: 'b1' } },
          },
        },
      });
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.subgoal.findUnique.mockResolvedValue({
        id: 'sg2',
        goal: { plan: { clientId: 'c1' } },
      });
      prisma.unscopedClient.progressEntry.update.mockResolvedValue({
        id: 'pe-1',
        subgoalId: 'sg2',
        description: 'Updated activity',
      });

      const updated = await service.updateProgressEntry(
        'pe-1',
        { subgoalId: 'sg2', description: 'Updated activity' },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(updated.subgoalId).toBe('sg2');
      expect(prisma.unscopedClient.progressEntry.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subgoalId: 'sg2',
            description: 'Updated activity',
          }),
        }),
      );
    });
  });

  describe('Therapist Assigned Client Access Check', () => {
    it('blocks therapist from reading clinical records of an unassigned client in the same branch', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c-other',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-t1' });
      prisma.unscopedClient.treatmentPlan.findFirst.mockResolvedValue(null);

      await expect(
        service.checkClientReadAccess('c-other', 'u-t1', RoleKey.THERAPIST, ['b1']),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows therapist to read clinical records when client has an ACTIVE treatment plan with them', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c-assigned',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-t1' });
      prisma.unscopedClient.treatmentPlan.findFirst.mockResolvedValue({ id: 'tp-1' });

      const client = await service.checkClientReadAccess('c-assigned', 'u-t1', RoleKey.THERAPIST, ['b1']);
      expect(client.id).toBe('c-assigned');
    });

    it('auto-provisions an employee profile when Director creates an assessment without one', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue(null);
      prisma.unscopedClient.employee.create.mockResolvedValue({
        id: 'emp-dir-auto',
        userId: 'u-dir-1234',
      });
      prisma.unscopedClient.assessment.create.mockResolvedValue({
        id: 'a-new',
        clientId: 'c1',
        assessorId: 'emp-dir-auto',
      });

      const created = await service.createAssessment(
        'c1',
        { assessedOn: '2026-12-16', tool: 'Sensory Profile 2' },
        'u-dir-1234',
        RoleKey.DIRECTOR,
        [],
      );

      expect(created.assessorId).toBe('emp-dir-auto');
      expect(prisma.unscopedClient.employee.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'u-dir-1234',
          designation: 'Director',
        }),
      });
    });
  });
});
