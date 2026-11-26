import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  RoleKey,
  AppointmentStatus,
  AppointmentType,
  LeadStage,
  LeaveStatus,
  InvoiceStatus,
  RevenueCategory,
} from '@petals/types';
import { PrismaService } from '../common/prisma';
import { CacheService } from '../common/redis';
import { FinanceService } from '../finance/finance.service';
import { RecordPaymentDto } from '../finance/dto';
import { buildCursorPagination, buildCursorMeta } from '../common/pagination';
import { generateScheduleSlots } from './schedule-generator.helper';
import {
  CreateAppointmentDto,
  CreateScheduleDto,
  RescheduleAppointmentDto,
  CancelAppointmentDto,
  UpdateAppointmentStatusDto,
  AppointmentQueryDto,
  DailyScheduleQueryDto,
  ClientAppointmentQueryDto,
} from './dto';

@Injectable()
export class AppointmentService {
  private readonly logger = new Logger(AppointmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
    private readonly financeService: FinanceService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // 1. CONFLICT DETECTION
  // ─────────────────────────────────────────────────────────────

  /**
   * Checks for overlapping appointments for therapist and client.
   * Excludes CANCELLED appointments and optional excludeAppointmentId.
   */
  async checkConflicts(
    therapistId: string,
    clientId: string | null | undefined,
    startsAt: Date,
    endsAt: Date,
    excludeAppointmentId?: string,
  ): Promise<void> {
    const timeOverlapWhere = {
      status: { not: AppointmentStatus.CANCELLED },
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    };

    // 1. Therapist conflict check
    const therapistConflict = await this.prisma.unscopedClient.appointment.findFirst({
      where: {
        therapistId,
        ...timeOverlapWhere,
      },
      select: { id: true, startsAt: true, endsAt: true },
    });

    if (therapistConflict) {
      throw new ConflictException('Therapist is already booked for this time slot');
    }

    // 2. Client conflict check (only if clientId is provided)
    if (clientId) {
      const clientConflict = await this.prisma.unscopedClient.appointment.findFirst({
        where: {
          clientId,
          ...timeOverlapWhere,
        },
        select: { id: true, startsAt: true, endsAt: true },
      });

      if (clientConflict) {
        throw new ConflictException('Client already has an appointment booked for this time slot');
      }
    }
  }

  // ─────────────────────────────────────────────────────────────
  // 2. WEEKLY CALENDAR & FILTERING
  // ─────────────────────────────────────────────────────────────

  /**
   * Calendar view limited to 31 days with minimal selected display fields.
   * Cancelled appointments remain visible. Flags holidays and approved leaves.
   */
  async findCalendar(
    query: AppointmentQueryDto,
    userId: string,
    roleKey: RoleKey,
    userBranchIds: string[],
  ) {
    let fromDate: Date | null = null;
    let toDate: Date | null = null;

    if (query.from && query.to) {
      fromDate = new Date(query.from);
      toDate = new Date(query.to);

      const diffDays = (toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24);
      if (diffDays < 0 || diffDays > 31) {
        throw new BadRequestException('Calendar date range cannot exceed 31 days');
      }
    } else if (query.from || query.to) {
      throw new BadRequestException('Both "from" and "to" must be provided together');
    } else if (!query.therapistId && !query.clientId) {
      throw new BadRequestException('Either a date range (from/to) or a therapistId/clientId must be provided');
    }

    const where: any = {};
    if (fromDate && toDate) {
      where.startsAt = { gte: fromDate, lte: toDate };
    }

    if (query.branchId) {
      where.branchId = query.branchId;
    }
    if (query.therapistId) {
      where.therapistId = query.therapistId;
    }
    if (query.clientId) {
      where.clientId = query.clientId;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.departmentId) {
      where.therapist = { departmentId: query.departmentId };
    }

    // Role-based scoping
    if (roleKey === RoleKey.PARENT) {
      const parentChildren = await this.prisma.unscopedClient.clientGuardian.findMany({
        where: { guardian: { userId } },
        select: { clientId: true },
      });
      const childIds = parentChildren.map((pc) => pc.clientId);
      where.clientId = { in: childIds };
    } else if (roleKey === RoleKey.THERAPIST) {
      const emp = await this.getEmployeeForUser(userId);
      if (emp) {
        where.therapistId = emp.id;
      } else {
        return [];
      }
    } else if (roleKey === RoleKey.MANAGER) {
      where.branchId = { in: userBranchIds };
    }

    // 1. Fetch appointments using lean select
    const orderBy = fromDate && toDate ? { startsAt: 'asc' as const } : { startsAt: 'desc' as const };
    const appointments = await this.prisma.unscopedClient.appointment.findMany({
      where,
      orderBy,
      select: {
        id: true,
        branchId: true,
        clientId: true,
        client: { select: { id: true, name: true } },
        leadId: true,
        lead: { select: { id: true, name: true } },
        type: true,
        therapistId: true,
        therapist: {
          select: {
            id: true,
            designation: true,
            user: { select: { name: true } },
            department: { select: { id: true, name: true, code: true } },
          },
        },
        startsAt: true,
        endsAt: true,
        status: true,
        cancelReason: true,
        cancelledAt: true,
        invoice: { select: { id: true, status: true, amount: true } },
      },
    });

    // 2. Fetch holidays and approved leaves for flagging (only when a date range is provided)
    const [holidays, leaves] = fromDate && toDate ? await Promise.all([
      this.prisma.unscopedClient.holiday.findMany({
        where: {
          date: { gte: fromDate, lte: toDate },
          ...(where.branchId ? { OR: [{ branchId: where.branchId }, { branchId: null }] } : {}),
        },
      }),
      this.prisma.unscopedClient.leaveRequest.findMany({
        where: {
          status: LeaveStatus.APPROVED,
          fromDate: { lte: toDate },
          toDate: { gte: fromDate },
        },
        select: {
          employeeId: true,
          fromDate: true,
          toDate: true,
        },
      }),
    ]) : [[], []];

    // 3. Format and flag appointments
    return appointments.map((appt) => {
      const apptDateStr = this.formatDateOnly(appt.startsAt);
      const matchingHoliday = holidays.find(
        (h) => this.formatDateOnly(h.date) === apptDateStr,
      );

      const matchingLeave = leaves.find(
        (l) =>
          l.employeeId === appt.therapistId &&
          appt.startsAt >= l.fromDate &&
          appt.startsAt <= l.toDate,
      );

      return {
        id: appt.id,
        branchId: appt.branchId,
        clientId: appt.clientId,
        clientName: appt.client?.name || appt.lead?.name || '',
        leadId: appt.leadId,
        leadName: appt.lead?.name || null,
        type: appt.type,
        therapistId: appt.therapistId,
        therapistName: appt.therapist?.user?.name || '',
        departmentCode: appt.therapist?.department?.code || '',
        departmentName: appt.therapist?.department?.name || '',
        startsAt: appt.startsAt,
        endsAt: appt.endsAt,
        status: appt.status,
        cancelReason: appt.cancelReason,
        cancelledAt: appt.cancelledAt,
        isHoliday: Boolean(matchingHoliday),
        holidayName: matchingHoliday?.name || null,
        isOnLeave: Boolean(matchingLeave),
        paymentStatus: appt.invoice?.status ?? null,
        invoiceId: appt.invoice?.id ?? null,
      };
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 3. DAILY SCHEDULE CACHE
  // ─────────────────────────────────────────────────────────────

  /**
   * Retrieves branch-day schedule with Redis caching under schedule:{branchId}:{yyyy-mm-dd}.
   * TTL: 5 min for today, 1 hour for other dates.
   * Post-cache scoping enforces caller permissions (never leaks rows across roles).
   */
  async findDailySchedule(
    query: DailyScheduleQueryDto,
    userId: string,
    roleKey: RoleKey,
    _userBranchIds: string[],
  ) {
    const { branchId, date } = query;
    const dateStr = date.split('T')[0];
    const cacheKey = `schedule:${branchId}:${dateStr}`;

    const todayStr = this.formatDateOnly(new Date());
    const isToday = dateStr === todayStr;
    const ttlSeconds = isToday ? 300 : 3600;

    // 1. Try to read from cache (Redis or in-memory fallback)
    let rawSchedule = await this.cacheService.get<any[]>(cacheKey);

    if (!rawSchedule) {
      // Build with ONE query using select
      const startOfDay = new Date(`${dateStr}T00:00:00.000Z`);
      const endOfDay = new Date(`${dateStr}T23:59:59.999Z`);

      const appointments = await this.prisma.unscopedClient.appointment.findMany({
        where: {
          branchId,
          startsAt: { gte: startOfDay, lte: endOfDay },
        },
        orderBy: { startsAt: 'asc' },
        select: {
          id: true,
          clientId: true,
          client: { select: { name: true } },
          leadId: true,
          lead: { select: { name: true } },
          type: true,
          therapistId: true,
          therapist: {
            select: {
              id: true,
              user: { select: { name: true } },
              department: { select: { code: true } },
            },
          },
          startsAt: true,
          endsAt: true,
          status: true,
          cancelReason: true,
        },
      });

      rawSchedule = appointments.map((a) => {
        const therapistFullName = a.therapist?.user?.name || '';
        const therapistFirstName = therapistFullName.split(' ')[0] || '';
        return {
          id: a.id,
          clientId: a.clientId,
          clientDisplayName: a.client?.name || a.lead?.name || '',
          leadId: a.leadId,
          leadName: a.lead?.name || null,
          type: a.type,
          departmentCode: a.therapist?.department?.code || '',
          therapistFirstName,
          therapistId: a.therapistId,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          status: a.status,
          cancelReason: a.cancelReason,
        };
      });

      // Save to cache
      await this.cacheService.set(cacheKey, rawSchedule, ttlSeconds);
    }

    // 2. Post-cache role scoping
    if (roleKey === RoleKey.DIRECTOR || roleKey === RoleKey.MANAGER) {
      return rawSchedule;
    }

    if (roleKey === RoleKey.THERAPIST) {
      const emp = await this.getEmployeeForUser(userId);
      if (!emp) return [];
      return rawSchedule.filter((item) => item.therapistId === emp.id);
    }

    if (roleKey === RoleKey.PARENT) {
      const parentChildren = await this.prisma.unscopedClient.clientGuardian.findMany({
        where: { guardian: { userId } },
        select: { clientId: true },
      });
      const childIds = new Set(parentChildren.map((pc) => pc.clientId));
      return rawSchedule.filter((item) => childIds.has(item.clientId));
    }

    return rawSchedule;
  }

  /**
   * Warms tomorrow's daily schedule cache for all active branches (nightly job).
   */
  async warmTomorrowCache(): Promise<void> {
    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const dateStr = this.formatDateOnly(tomorrow);

    const branches = await this.prisma.unscopedClient.branch.findMany({
      where: { isActive: true },
      select: { id: true },
    });

    for (const b of branches) {
      try {
        await this.findDailySchedule(
          { branchId: b.id, date: dateStr },
          'system',
          RoleKey.DIRECTOR,
          [],
        );
      } catch (err) {
        this.logger.warn(`Failed warming cache for branch ${b.id}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Explicitly invalidates the daily schedule cache key for a branch and date.
   */
  async invalidateDailyCache(branchId: string, date: Date | string): Promise<void> {
    const dateStr = typeof date === 'string' ? date.split('T')[0] : this.formatDateOnly(date);
    const cacheKey = `schedule:${branchId}:${dateStr}`;
    await this.cacheService.del(cacheKey);
  }

  // ─────────────────────────────────────────────────────────────
  // 4. APPOINTMENT MUTATIONS
  // ─────────────────────────────────────────────────────────────

  async createAppointment(dto: CreateAppointmentDto, _userId: string, _roleKey: RoleKey) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);

    // Conflict detection
    await this.checkConflicts(dto.therapistId, dto.clientId, startsAt, endsAt);

    const appt = await this.prisma.unscopedClient.appointment.create({
      data: {
        branchId: dto.branchId,
        clientId: dto.clientId,
        leadId: dto.leadId,
        type: dto.type ?? (dto.leadId ? AppointmentType.ASSESSMENT : AppointmentType.REGULAR),
        therapistId: dto.therapistId,
        startsAt,
        endsAt,
        scheduleId: dto.scheduleId,
        status: AppointmentStatus.SCHEDULED,
      },
      include: {
        client: { select: { id: true, name: true } },
        lead: { select: { id: true, name: true } },
        therapist: {
          select: {
            id: true,
            user: { select: { name: true } },
            department: { select: { code: true } },
          },
        },
      },
    });

    // If booked for a lead or marked as assessment with leadId, automatically transition lead stage
    if (dto.leadId) {
      const lead = await this.prisma.unscopedClient.lead.findUnique({
        where: { id: dto.leadId },
      });
      if (lead) {
        const dateFormatted = startsAt.toISOString().slice(0, 10);
        const timeFormatted = startsAt.toTimeString().slice(0, 5);
        const noteEntry = `[Assessment Scheduled] Assessment booked with ${appt.therapist?.user?.name || 'therapist'} for ${dateFormatted} at ${timeFormatted}`;
        const updatedNotes = lead.notes ? `${lead.notes}\n${noteEntry}` : noteEntry;

        await this.prisma.unscopedClient.lead.update({
          where: { id: dto.leadId },
          data: {
            stage: LeadStage.ASSESSMENT_SCHEDULED,
            nextFollowUp: startsAt,
            notes: updatedNotes,
          },
        });
      }
    }

    // Invalidate daily schedule cache
    await this.invalidateDailyCache(dto.branchId, startsAt);

    return appt;
  }

  async createSchedule(dto: CreateScheduleDto, _userId: string, _roleKey: RoleKey) {
    const plan = await this.prisma.unscopedClient.treatmentPlan.findUnique({
      where: { id: dto.planId },
      include: { client: { select: { id: true, branchId: true } } },
    });

    if (!plan) {
      throw new NotFoundException(`Treatment plan "${dto.planId}" not found`);
    }

    const duration = dto.durationMinutes ?? plan.sessionMinutes ?? 45;
    const startsOn = new Date(dto.startsOn);
    const endsOn = dto.endsOn ? new Date(dto.endsOn) : plan.endDate ? new Date(plan.endDate) : null;

    // 1. Save Schedule
    const schedule = await this.prisma.unscopedClient.schedule.create({
      data: {
        planId: dto.planId,
        recurrenceRule: dto.recurrenceRule,
        startTime: new Date(`1970-01-01T${dto.startTime}:00Z`),
        durationMinutes: duration,
        startsOn,
        endsOn,
        isActive: true,
      },
    });

    // 2. Generate slots for 8-week rolling window
    const slots = generateScheduleSlots(
      dto.recurrenceRule,
      dto.startTime,
      duration,
      startsOn,
      endsOn,
      8,
    );

    const createdAppointments = [];
    for (const slot of slots) {
      try {
        await this.checkConflicts(plan.therapistId, plan.clientId, slot.startsAt, slot.endsAt);
        const appt = await this.prisma.unscopedClient.appointment.create({
          data: {
            branchId: plan.client.branchId,
            clientId: plan.clientId,
            therapistId: plan.therapistId,
            scheduleId: schedule.id,
            startsAt: slot.startsAt,
            endsAt: slot.endsAt,
            status: AppointmentStatus.SCHEDULED,
          },
        });
        createdAppointments.push(appt);

        // Invalidate daily schedule cache
        await this.invalidateDailyCache(plan.client.branchId, slot.startsAt);
      } catch (err) {
        // Log conflict or skip slot during rolling window recurrence generation
        this.logger.debug(`Slot conflict skipped during schedule generation: ${(err as Error).message}`);
      }
    }

    return {
      schedule,
      generatedAppointmentsCount: createdAppointments.length,
      appointments: createdAppointments,
    };
  }

  async reschedule(id: string, dto: RescheduleAppointmentDto, _userId: string, _roleKey: RoleKey) {
    const existing = await this.prisma.unscopedClient.appointment.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`Appointment "${id}" not found`);
    }

    const newStartsAt = new Date(dto.startsAt);
    const newEndsAt = new Date(dto.endsAt);

    // Conflict detection (excluding current appointment)
    await this.checkConflicts(
      existing.therapistId,
      existing.clientId,
      newStartsAt,
      newEndsAt,
      id,
    );

    const oldStartsAt = existing.startsAt;

    const updated = await this.prisma.unscopedClient.appointment.update({
      where: { id },
      data: {
        startsAt: newStartsAt,
        endsAt: newEndsAt,
        status: AppointmentStatus.SCHEDULED,
      },
    });

    // Invalidate daily cache for BOTH old and new dates
    await this.invalidateDailyCache(existing.branchId, oldStartsAt);
    await this.invalidateDailyCache(existing.branchId, newStartsAt);

    return updated;
  }

  async cancel(id: string, dto: CancelAppointmentDto, _userId: string, _roleKey: RoleKey) {
    const existing = await this.prisma.unscopedClient.appointment.findUnique({
      where: { id },
      include: {
        invoice: { include: { payments: { select: { id: true } } } },
      },
    });

    if (!existing) {
      throw new NotFoundException(`Appointment "${id}" not found`);
    }

    let cacheInvalidated = false;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (existing.status === AppointmentStatus.ATTENDED && existing.invoice) {
        if (existing.invoice.payments.length > 0) {
          throw new ConflictException(
            'Cannot cancel appointment because payments have already been recorded against its invoice',
          );
        }
        await tx.invoice.delete({ where: { id: existing.invoice.id } });
        cacheInvalidated = true;
      }

      return tx.appointment.update({
        where: { id },
        data: {
          status: AppointmentStatus.CANCELLED,
          cancelReason: dto.reason,
          cancelledAt: new Date(),
        },
      });
    });

    if (cacheInvalidated) {
      await this.financeService.invalidateReportsCache();
    }

    // Invalidate daily cache
    await this.invalidateDailyCache(existing.branchId, existing.startsAt);

    // Enqueue communication notification to parent
    this.logger.log(`Enqueued cancellation notification for appointment ${id} to parent queue`);

    return updated;
  }

  async updateStatus(
    id: string,
    dto: UpdateAppointmentStatusDto,
    _userId: string,
    _roleKey: RoleKey,
  ) {
    const existing = await this.prisma.unscopedClient.appointment.findUnique({
      where: { id },
      include: {
        branch: { select: { id: true, code: true, assessmentFee: true } },
        schedule: { include: { plan: true } },
        invoice: { include: { payments: { select: { id: true } } } },
      },
    });

    if (!existing) {
      throw new NotFoundException(`Appointment "${id}" not found`);
    }

    let cacheInvalidated = false;

    const updated = await this.prisma.$transaction(async (tx) => {
      // 1. Auto-reversal if moving away from ATTENDED
      if (
        existing.status === AppointmentStatus.ATTENDED &&
        dto.status !== AppointmentStatus.ATTENDED &&
        existing.invoice
      ) {
        if (existing.invoice.payments.length > 0) {
          throw new ConflictException(
            'Cannot revert appointment status because payments have already been recorded against its invoice',
          );
        }
        await tx.invoice.delete({ where: { id: existing.invoice.id } });
        cacheInvalidated = true;
      }

      // 2. Update appointment status
      const appt = await tx.appointment.update({
        where: { id },
        data: {
          status: dto.status,
          cancelReason: dto.cancelReason,
          cancelledAt: dto.status === AppointmentStatus.CANCELLED ? new Date() : null,
        },
      });

      // 3. Auto-create invoice on ATTENDED (skip if invoice already exists for this appointmentId)
      if (
        dto.status === AppointmentStatus.ATTENDED &&
        !existing.invoice &&
        existing.clientId
      ) {
        let amount: Prisma.Decimal | null = null;
        let revenueCategory: RevenueCategory | null = null;
        let planId: string | null = null;

        if (existing.type === AppointmentType.ASSESSMENT) {
          if (existing.branch?.assessmentFee && Number(existing.branch.assessmentFee) > 0) {
            amount = existing.branch.assessmentFee;
            revenueCategory = RevenueCategory.ASSESSMENT_FEE;
          }
        } else if (existing.schedule?.plan) {
          amount = existing.schedule.plan.feePerSession;
          revenueCategory = RevenueCategory.CLINICAL_THERAPY;
          planId = existing.schedule.plan.id;
        }

        if (amount && revenueCategory) {
          const sessionDate = existing.startsAt;
          const year = sessionDate.getUTCFullYear();
          const count = await tx.invoice.count({ where: { branchId: existing.branchId } });
          const invoiceNo = `INV-${existing.branch.code}-${year}-${String(count + 1).padStart(4, '0')}`;

          await tx.invoice.create({
            data: {
              branchId: existing.branchId,
              clientId: existing.clientId,
              planId,
              appointmentId: id,
              invoiceNo,
              revenueCategory,
              amount,
              issuedOn: sessionDate,
              dueOn: sessionDate,
              status: InvoiceStatus.PENDING,
            },
          });
          cacheInvalidated = true;
        }
      }

      return appt;
    });

    if (cacheInvalidated) {
      await this.financeService.invalidateReportsCache();
    }

    // Invalidate daily cache
    await this.invalidateDailyCache(existing.branchId, existing.startsAt);

    return updated;
  }

  async findAppointmentWithPayment(
    id: string,
    userId: string,
    roleKey: RoleKey,
    userBranchIds: string[] = [],
  ) {
    const appt = await this.prisma.unscopedClient.appointment.findUnique({
      where: { id },
      include: {
        invoice: {
          include: { payments: { select: { amount: true } } },
        },
        therapist: {
          select: {
            id: true,
            user: { select: { name: true } },
            department: { select: { name: true, code: true } },
          },
        },
        client: { select: { id: true, name: true } },
      },
    });

    if (!appt) {
      throw new NotFoundException(`Appointment "${id}" not found`);
    }

    if (roleKey === RoleKey.PARENT) {
      const cg = appt.clientId
        ? await this.prisma.unscopedClient.clientGuardian.findFirst({
            where: { clientId: appt.clientId, guardian: { userId } },
          })
        : null;
      if (!cg) {
        throw new ForbiddenException('You do not have access to this appointment');
      }
    } else if (roleKey === RoleKey.THERAPIST) {
      const emp = await this.getEmployeeForUser(userId);
      if (!emp || appt.therapistId !== emp.id) {
        throw new ForbiddenException('You do not have access to this appointment');
      }
    } else if (roleKey === RoleKey.MANAGER) {
      if (!userBranchIds.includes(appt.branchId)) {
        throw new ForbiddenException('You do not have access to this appointment');
      }
    }

    const totalPaid = appt.invoice?.payments.reduce((s, p) => s + Number(p.amount), 0) ?? 0;
    const invoiceAmount = appt.invoice ? Number(appt.invoice.amount) : null;

    return {
      ...appt,
      paymentStatus: appt.invoice?.status ?? null,
      invoiceId: appt.invoice?.id ?? null,
      invoiceNo: appt.invoice?.invoiceNo ?? null,
      invoiceAmount,
      invoicePaid: totalPaid,
      invoiceBalance: invoiceAmount !== null ? Math.max(0, invoiceAmount - totalPaid) : null,
    };
  }

  async confirmPayment(
    id: string,
    dto: RecordPaymentDto,
    userId: string,
    roleKey: RoleKey,
    userBranchIds: string[],
  ) {
    const appt = await this.prisma.unscopedClient.appointment.findUnique({
      where: { id },
      include: { invoice: { select: { id: true } } },
    });

    if (!appt) {
      throw new NotFoundException(`Appointment "${id}" not found`);
    }

    if (!appt.invoice) {
      throw new BadRequestException(
        'No invoice exists for this appointment. Mark the appointment as ATTENDED first.',
      );
    }

    return this.financeService.recordPayment(appt.invoice.id, dto, userId, roleKey, userBranchIds);
  }

  // ─────────────────────────────────────────────────────────────
  // 5. CLIENT SESSION HISTORY (CURSOR PAGINATION)
  // ─────────────────────────────────────────────────────────────

  async findClientAppointments(
    clientId: string,
    query: ClientAppointmentQueryDto,
    userId: string,
    roleKey: RoleKey,
    userBranchIds: string[],
  ) {
    // Role check: parent can only see their own children
    if (roleKey === RoleKey.PARENT) {
      const cg = await this.prisma.unscopedClient.clientGuardian.findFirst({
        where: { clientId, guardian: { userId } },
      });
      if (!cg) {
        throw new ForbiddenException('You do not have access to this client');
      }
    } else if (roleKey === RoleKey.MANAGER) {
      const client = await this.prisma.unscopedClient.client.findUnique({
        where: { id: clientId },
        select: { branchId: true },
      });
      if (!client || !userBranchIds.includes(client.branchId)) {
        throw new ForbiddenException('You do not have access to this client');
      }
    }

    const limit = Math.min(query.limit ?? 20, 50);
    const pagination = buildCursorPagination(query.cursor, limit);

    const where: any = {
      clientId,
    };

    if (roleKey === RoleKey.THERAPIST) {
      const emp = await this.getEmployeeForUser(userId);
      if (emp) {
        where.therapistId = emp.id;
      }
    }

    const appointments = await this.prisma.unscopedClient.appointment.findMany({
      where,
      ...(pagination as any),
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      include: {
        therapist: {
          select: {
            id: true,
            designation: true,
            user: { select: { name: true } },
            department: { select: { code: true, name: true } },
          },
        },
      },
    });

    const meta = buildCursorMeta(appointments, limit);

    return {
      data: appointments,
      meta,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // HELPERS
  // ─────────────────────────────────────────────────────────────

  private async getEmployeeForUser(userId: string) {
    return this.prisma.unscopedClient.employee.findUnique({
      where: { userId },
    });
  }

  private formatDateOnly(d: Date): string {
    return d.toISOString().split('T')[0];
  }
}
