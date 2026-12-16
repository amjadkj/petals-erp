import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, BadRequestException, ValidationPipe } from '@nestjs/common';
import { ClientAppointmentQueryDto } from './dto';
import { AppointmentService } from './appointment.service';
import { PrismaService } from '../common/prisma';
import { CacheService } from '../common/redis';
import { FinanceService } from '../finance/finance.service';
import { Prisma } from '@prisma/client';
import { AppointmentStatus, AppointmentType, InvoiceStatus, PaymentMethod, PlanStatus, RevenueCategory, RoleKey } from '@petals/types';

describe('AppointmentService', () => {
  let service: AppointmentService;
  let prisma: any;
  let cache: any;

  const mockPrisma: any = {
    unscopedClient: {
      appointment: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      schedule: {
        create: jest.fn(),
        findUnique: jest.fn(),
      },
      treatmentPlan: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      clientGuardian: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      client: {
        findUnique: jest.fn(),
      },
      holiday: {
        findMany: jest.fn(),
      },
      leaveRequest: {
        findMany: jest.fn(),
      },
      branch: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      lead: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      invoice: {
        count: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
    },
    $transaction: jest.fn(),
  };

  const mockCache: any = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  };

  const mockFinanceService: any = {
    invalidateReportsCache: jest.fn(),
    recordPayment: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(mockPrisma.unscopedClient));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AppointmentService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CacheService, useValue: mockCache },
        { provide: FinanceService, useValue: mockFinanceService },
      ],
    }).compile();

    service = module.get<AppointmentService>(AppointmentService);
    prisma = module.get(PrismaService);
    cache = module.get(CacheService);
  });

  describe('Conflict Detection', () => {
    it('throws ConflictException if therapist is already booked in slot', async () => {
      prisma.unscopedClient.appointment.findFirst.mockResolvedValueOnce({ id: 'appt-1' });

      await expect(
        service.checkConflicts(
          't1',
          'c1',
          new Date('2026-03-15T10:00:00Z'),
          new Date('2026-03-15T10:45:00Z'),
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException if client already has appointment in slot', async () => {
      // First call (therapist check) returns null, second call (client check) returns conflict
      prisma.unscopedClient.appointment.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'appt-2' });

      await expect(
        service.checkConflicts(
          't1',
          'c1',
          new Date('2026-03-15T10:00:00Z'),
          new Date('2026-03-15T10:45:00Z'),
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('passes when no therapist or client conflicts exist', async () => {
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null);

      await expect(
        service.checkConflicts(
          't1',
          'c1',
          new Date('2026-03-15T10:00:00Z'),
          new Date('2026-03-15T10:45:00Z'),
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('Weekly Calendar Date Range Limit', () => {
    it('throws BadRequestException if date range exceeds 31 days', async () => {
      await expect(
        service.findCalendar(
          { from: '2026-03-01', to: '2026-04-15' }, // 45 days
          'u1',
          RoleKey.DIRECTOR,
          [],
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows date range within 31 days and flags holiday', async () => {
      prisma.unscopedClient.appointment.findMany.mockResolvedValue([
        {
          id: 'a1',
          branchId: 'b1',
          clientId: 'c1',
          client: { name: 'Child A' },
          therapistId: 't1',
          therapist: {
            user: { name: 'Therapist Name' },
            department: { code: 'OT', name: 'Occupational Therapy' },
          },
          startsAt: new Date('2026-03-15T10:00:00Z'),
          endsAt: new Date('2026-03-15T10:45:00Z'),
          status: AppointmentStatus.SCHEDULED,
        },
      ]);
      prisma.unscopedClient.holiday.findMany.mockResolvedValue([
        { date: new Date('2026-03-15T00:00:00Z'), name: 'National Holiday' },
      ]);
      prisma.unscopedClient.leaveRequest.findMany.mockResolvedValue([]);

      const result = await service.findCalendar(
        { from: '2026-03-01', to: '2026-03-25' },
        'u1',
        RoleKey.DIRECTOR,
        [],
      );

      expect(result).toHaveLength(1);
      expect(result[0].isHoliday).toBe(true);
      expect(result[0].holidayName).toBe('National Holiday');
    });

    it('allows querying appointments by therapistId without date range', async () => {
      prisma.unscopedClient.appointment.findMany.mockResolvedValue([
        {
          id: 'a1',
          branchId: 'b1',
          clientId: 'c1',
          client: { name: 'Child A' },
          therapistId: 't1',
          startsAt: new Date('2026-03-15T10:00:00Z'),
          endsAt: new Date('2026-03-15T10:45:00Z'),
          status: AppointmentStatus.ATTENDED,
        },
      ]);

      const result = await service.findCalendar(
        { therapistId: 't1' },
        'u1',
        RoleKey.DIRECTOR,
        [],
      );

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('a1');
    });
  });

  describe('Daily Schedule Cache & Caller Scoping', () => {
    it('returns cached schedule on hit and scopes to therapist', async () => {
      cache.get.mockResolvedValue([
        {
          id: 'a1',
          therapistId: 'emp-1',
          clientId: 'c1',
          clientDisplayName: 'Child 1',
          therapistFirstName: 'Alice',
        },
        {
          id: 'a2',
          therapistId: 'emp-2',
          clientId: 'c2',
          clientDisplayName: 'Child 2',
          therapistFirstName: 'Bob',
        },
      ]);
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-1' });

      const schedule = await service.findDailySchedule(
        { branchId: 'b1', date: '2026-03-15' },
        'u-therapist',
        RoleKey.THERAPIST,
        ['b1'],
      );

      // Scoped post-cache: Therapist 1 only receives their own appointment
      expect(schedule).toHaveLength(1);
      expect(schedule[0].id).toBe('a1');
    });

    it('populates cache on miss with correct TTL', async () => {
      cache.get.mockResolvedValue(null);
      prisma.unscopedClient.appointment.findMany.mockResolvedValue([
        {
          id: 'a1',
          branchId: 'b1',
          clientId: 'c1',
          client: { name: 'Child 1' },
          therapistId: 'emp-1',
          therapist: {
            user: { name: 'Alice Smith' },
            department: { code: 'OT' },
          },
          startsAt: new Date('2026-03-15T10:00:00Z'),
          endsAt: new Date('2026-03-15T10:45:00Z'),
          status: AppointmentStatus.SCHEDULED,
        },
      ]);

      const schedule = await service.findDailySchedule(
        { branchId: 'b1', date: '2026-03-15' },
        'u-dir',
        RoleKey.DIRECTOR,
        [],
      );

      expect(schedule).toHaveLength(1);
      expect(cache.set).toHaveBeenCalled();
    });
  });

  describe('Reschedule & Cache Invalidation', () => {
    it('checks conflicts and invalidates both old and new dates in cache', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'a1',
        branchId: 'b1',
        therapistId: 't1',
        clientId: 'c1',
        startsAt: new Date('2026-03-10T10:00:00Z'),
        endsAt: new Date('2026-03-10T10:45:00Z'),
      });
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null); // No conflicts
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'a1',
        startsAt: new Date('2026-03-12T11:00:00Z'),
        endsAt: new Date('2026-03-12T11:45:00Z'),
      });

      await service.reschedule(
        'a1',
        { startsAt: '2026-03-12T11:00:00Z', endsAt: '2026-03-12T11:45:00Z' },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      // Invalidation of both 2026-03-10 and 2026-03-12
      expect(cache.del).toHaveBeenCalledWith('schedule:b1:2026-03-10');
      expect(cache.del).toHaveBeenCalledWith('schedule:b1:2026-03-12');
    });
  });

  describe('createAppointment with Lead (Assessment)', () => {
    it('creates assessment appointment and transitions lead to ASSESSMENT_SCHEDULED', async () => {
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null); // No conflicts
      prisma.unscopedClient.appointment.create.mockResolvedValue({
        id: 'app-assess-1',
        branchId: 'b1',
        leadId: 'lead-1',
        type: 'ASSESSMENT',
        therapistId: 't1',
        startsAt: new Date('2026-03-15T10:00:00Z'),
        endsAt: new Date('2026-03-15T10:45:00Z'),
        therapist: { user: { name: 'Dr. Neha' } },
      });
      prisma.unscopedClient.lead.findUnique.mockResolvedValue({
        id: 'lead-1',
        name: 'Aarav Sharma',
        stage: 'CONTACTED',
        notes: '[Intake] Mother requested morning',
      });
      prisma.unscopedClient.lead.update.mockResolvedValue({
        id: 'lead-1',
        stage: 'ASSESSMENT_SCHEDULED',
      });

      const result = await service.createAppointment(
        {
          branchId: 'b1',
          leadId: 'lead-1',
          therapistId: 't1',
          startsAt: '2026-03-15T10:00:00.000Z',
          endsAt: '2026-03-15T10:45:00.000Z',
        },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(result.id).toBe('app-assess-1');
      expect(prisma.unscopedClient.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'lead-1' },
          data: expect.objectContaining({
            stage: 'ASSESSMENT_SCHEDULED',
          }),
        }),
      );
      expect(cache.del).toHaveBeenCalledWith('schedule:b1:2026-03-15');
    });
  });

  describe('Session Payment Auto-Invoice & Auto-Reversal', () => {
    it('creates a PENDING invoice on ATTENDED for REGULAR appointment using scheduled session date', async () => {
      const scheduledAt = new Date('2026-03-20T10:00:00.000Z');
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        branchId: 'b1',
        clientId: 'c1',
        type: AppointmentType.REGULAR,
        status: AppointmentStatus.SCHEDULED,
        startsAt: scheduledAt,
        branch: { id: 'b1', code: 'KOC', assessmentFee: null },
        schedule: { plan: { id: 'plan-1', feePerSession: new Prisma.Decimal(750) } },
        invoice: null,
      });
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'appt-1',
        status: AppointmentStatus.ATTENDED,
      });
      prisma.unscopedClient.invoice.count.mockResolvedValue(4);
      prisma.unscopedClient.invoice.create.mockResolvedValue({ id: 'inv-1' });

      await service.updateStatus(
        'appt-1',
        { status: AppointmentStatus.ATTENDED },
        'u-1',
        RoleKey.MANAGER,
      );

      expect(prisma.unscopedClient.invoice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          branchId: 'b1',
          clientId: 'c1',
          planId: 'plan-1',
          appointmentId: 'appt-1',
          revenueCategory: RevenueCategory.CLINICAL_THERAPY,
          amount: new Prisma.Decimal(750),
          issuedOn: scheduledAt,
          dueOn: scheduledAt,
          status: InvoiceStatus.PENDING,
        }),
      });
      expect(mockFinanceService.invalidateReportsCache).toHaveBeenCalled();
    });

    it('creates a PENDING assessment invoice on ATTENDED using branch.assessmentFee', async () => {
      const scheduledAt = new Date('2026-03-22T09:30:00.000Z');
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-assess',
        branchId: 'b1',
        clientId: 'c1',
        type: AppointmentType.ASSESSMENT,
        status: AppointmentStatus.SCHEDULED,
        startsAt: scheduledAt,
        branch: { id: 'b1', code: 'KOC', assessmentFee: new Prisma.Decimal(1200) },
        schedule: null,
        invoice: null,
      });
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'appt-assess',
        status: AppointmentStatus.ATTENDED,
      });
      prisma.unscopedClient.invoice.count.mockResolvedValue(0);
      prisma.unscopedClient.invoice.create.mockResolvedValue({ id: 'inv-2' });

      await service.updateStatus(
        'appt-assess',
        { status: AppointmentStatus.ATTENDED },
        'u-1',
        RoleKey.MANAGER,
      );

      expect(prisma.unscopedClient.invoice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          appointmentId: 'appt-assess',
          planId: null,
          revenueCategory: RevenueCategory.ASSESSMENT_FEE,
          amount: new Prisma.Decimal(1200),
          issuedOn: scheduledAt,
          dueOn: scheduledAt,
          status: InvoiceStatus.PENDING,
        }),
      });
    });

    it('skips creating a second invoice when appointment already has an invoice', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        branchId: 'b1',
        clientId: 'c1',
        type: AppointmentType.REGULAR,
        status: AppointmentStatus.SCHEDULED,
        startsAt: new Date('2026-03-20T10:00:00.000Z'),
        branch: { id: 'b1', code: 'KOC', assessmentFee: null },
        schedule: { plan: { id: 'plan-1', feePerSession: new Prisma.Decimal(750) } },
        invoice: { id: 'existing-inv', payments: [] },
      });
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'appt-1',
        status: AppointmentStatus.ATTENDED,
      });

      await service.updateStatus(
        'appt-1',
        { status: AppointmentStatus.ATTENDED },
        'u-1',
        RoleKey.MANAGER,
      );

      expect(prisma.unscopedClient.invoice.create).not.toHaveBeenCalled();
    });

    it('deletes unpaid PENDING invoice when cancelling an appointment (SCHEDULED or ATTENDED)', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        branchId: 'b1',
        clientId: 'c1',
        type: AppointmentType.REGULAR,
        status: AppointmentStatus.SCHEDULED,
        startsAt: new Date('2026-03-20T10:00:00.000Z'),
        branch: { id: 'b1', code: 'KOC', assessmentFee: null },
        schedule: null,
        invoice: { id: 'inv-1', payments: [] },
      });
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'appt-1',
        status: AppointmentStatus.CANCELLED,
      });

      await service.cancel(
        'appt-1',
        { reason: 'Parent requested cancellation' },
        'u-1',
        RoleKey.MANAGER,
      );

      expect(prisma.unscopedClient.invoice.delete).toHaveBeenCalledWith({
        where: { id: 'inv-1' },
      });
      expect(mockFinanceService.invalidateReportsCache).toHaveBeenCalled();
    });

    it('throws ConflictException when cancelling an appointment that already has payments', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        branchId: 'b1',
        clientId: 'c1',
        type: AppointmentType.REGULAR,
        status: AppointmentStatus.ATTENDED,
        startsAt: new Date('2026-03-20T10:00:00.000Z'),
        branch: { id: 'b1', code: 'KOC', assessmentFee: null },
        schedule: null,
        invoice: { id: 'inv-1', payments: [{ id: 'pay-1' }] },
      });

      await expect(
        service.cancel(
          'appt-1',
          { reason: 'Cannot cancel paid' },
          'u-1',
          RoleKey.MANAGER,
        ),
      ).rejects.toThrow(ConflictException);

      expect(prisma.unscopedClient.invoice.delete).not.toHaveBeenCalled();
    });

    it('creates a PENDING invoice immediately on createAppointment using client active TreatmentPlan rate', async () => {
      const startsAt = '2026-03-25T10:00:00.000Z';
      const endsAt = '2026-03-25T10:45:00.000Z';
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null);
      prisma.unscopedClient.appointment.create.mockResolvedValue({
        id: 'appt-new-1',
        branchId: 'b1',
        clientId: 'c1',
        therapistId: 't1',
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        status: AppointmentStatus.SCHEDULED,
      });
      prisma.unscopedClient.branch.findUnique.mockResolvedValue({
        id: 'b1',
        code: 'KOC',
        assessmentFee: null,
      });
      prisma.unscopedClient.treatmentPlan.findFirst.mockResolvedValue({
        id: 'plan-1',
        feePerSession: new Prisma.Decimal(900),
      });
      prisma.unscopedClient.invoice.findFirst.mockResolvedValue(null);
      prisma.unscopedClient.invoice.count.mockResolvedValue(2);
      prisma.unscopedClient.invoice.create.mockResolvedValue({ id: 'inv-new-1' });

      await service.createAppointment(
        {
          branchId: 'b1',
          clientId: 'c1',
          therapistId: 't1',
          startsAt,
          endsAt,
        },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(prisma.unscopedClient.treatmentPlan.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clientId: 'c1', therapistId: 't1', status: PlanStatus.ACTIVE },
        }),
      );
      expect(prisma.unscopedClient.invoice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          branchId: 'b1',
          clientId: 'c1',
          planId: 'plan-1',
          appointmentId: 'appt-new-1',
          revenueCategory: RevenueCategory.CLINICAL_THERAPY,
          amount: new Prisma.Decimal(900),
          status: InvoiceStatus.PENDING,
        }),
      });
      expect(mockFinanceService.invalidateReportsCache).toHaveBeenCalled();
    });

    it('schedules createAppointment without invoice when client has no active TreatmentPlan', async () => {
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null);
      prisma.unscopedClient.appointment.create.mockResolvedValue({
        id: 'appt-no-plan',
        branchId: 'b1',
        clientId: 'c1',
        therapistId: 't1',
        startsAt: new Date('2026-03-26T10:00:00.000Z'),
        endsAt: new Date('2026-03-26T10:45:00.000Z'),
        status: AppointmentStatus.SCHEDULED,
      });
      prisma.unscopedClient.branch.findUnique.mockResolvedValue({
        id: 'b1',
        code: 'KOC',
        assessmentFee: null,
      });
      prisma.unscopedClient.treatmentPlan.findFirst.mockResolvedValue(null);

      const res = await service.createAppointment(
        {
          branchId: 'b1',
          clientId: 'c1',
          therapistId: 't1',
          startsAt: '2026-03-26T10:00:00.000Z',
          endsAt: '2026-03-26T10:45:00.000Z',
        },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(res.id).toBe('appt-no-plan');
      expect(prisma.unscopedClient.invoice.create).not.toHaveBeenCalled();
    });

    it('updates unpaid PENDING invoice date on reschedule', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        branchId: 'b1',
        therapistId: 't1',
        clientId: 'c1',
        startsAt: new Date('2026-03-10T10:00:00Z'),
        endsAt: new Date('2026-03-10T10:45:00Z'),
        invoice: { id: 'inv-1', payments: [] },
      });
      prisma.unscopedClient.appointment.findFirst.mockResolvedValue(null);
      prisma.unscopedClient.appointment.update.mockResolvedValue({
        id: 'appt-1',
        startsAt: new Date('2026-03-14T11:00:00Z'),
        endsAt: new Date('2026-03-14T11:45:00Z'),
      });

      await service.reschedule(
        'appt-1',
        { startsAt: '2026-03-14T11:00:00Z', endsAt: '2026-03-14T11:45:00Z' },
        'u-dir',
        RoleKey.DIRECTOR,
      );

      expect(prisma.unscopedClient.invoice.update).toHaveBeenCalledWith({
        where: { id: 'inv-1' },
        data: {
          issuedOn: new Date('2026-03-14T11:00:00Z'),
          dueOn: new Date('2026-03-14T11:00:00Z'),
        },
      });
    });

    it('confirmPayment delegates to FinanceService.recordPayment', async () => {
      prisma.unscopedClient.appointment.findUnique.mockResolvedValue({
        id: 'appt-1',
        invoice: { id: 'inv-1' },
      });
      mockFinanceService.recordPayment.mockResolvedValue({ payment: { id: 'pay-1' } });

      const dto = { amount: 750, method: PaymentMethod.UPI };
      await service.confirmPayment('appt-1', dto, 'u-1', RoleKey.MANAGER, ['b1']);

      expect(mockFinanceService.recordPayment).toHaveBeenCalledWith(
        'inv-1',
        dto,
        'u-1',
        RoleKey.MANAGER,
        ['b1'],
      );
    });

    it('findClientAppointments includes session progressEntries with subgoal and goal', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c1',
        branchId: 'b1',
        deletedAt: null,
        guardians: [],
      });
      prisma.unscopedClient.appointment.count.mockResolvedValue(1);
      prisma.unscopedClient.appointment.findMany.mockResolvedValue([
        {
          id: 'appt-1',
          status: AppointmentStatus.ATTENDED,
          progressEntries: [
            {
              id: 'pe-1',
              description: 'Turn taking task',
              subgoal: {
                id: 'sg1',
                description: 'Eye contact',
                goal: { id: 'g1', title: 'Social Communication' },
              },
            },
          ],
        },
      ]);

      const result = await service.findClientAppointments(
        'c1',
        { page: 1, pageSize: 20 } as any,
        'u-dir',
        RoleKey.DIRECTOR,
        [],
      );

      expect(result.data).toHaveLength(1);
      expect(
        (result.data[0] as any).progressEntries[0].subgoal.goal.title,
      ).toBe('Social Communication');
      expect(prisma.unscopedClient.appointment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            progressEntries: expect.objectContaining({
              where: { deletedAt: null },
              take: 1,
            }),
          }),
        }),
      );
    });

    it('accepts optional branchId query param in ClientAppointmentQueryDto under forbidNonWhitelisted ValidationPipe', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validated = await pipe.transform(
        { branchId: '1a6c084a-af9e-40bd-aa5d-2da6ed986105' },
        { type: 'query', metatype: ClientAppointmentQueryDto },
      );

      expect(validated).toEqual(
        expect.objectContaining({
          branchId: '1a6c084a-af9e-40bd-aa5d-2da6ed986105',
        }),
      );
    });

    it('rejects findClientAppointments for THERAPIST on an unassigned client', async () => {
      prisma.unscopedClient.client.findUnique.mockResolvedValue({
        id: 'c-unassigned',
        branchId: 'b1',
        deletedAt: null,
      });
      prisma.unscopedClient.employee.findUnique.mockResolvedValue({ id: 'emp-t1' });
      prisma.unscopedClient.treatmentPlan.findFirst.mockResolvedValue(null);

      await expect(
        service.findClientAppointments('c-unassigned', {} as any, 'u-t1', RoleKey.THERAPIST, ['b1']),
      ).rejects.toThrow(/do not have access/i);
    });
  });
});
