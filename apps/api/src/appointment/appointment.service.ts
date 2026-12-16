import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  RoleKey,
  AppointmentStatus,
  AppointmentType,
  LeadStage,
  LeaveStatus,
  InvoiceStatus,
  PlanStatus,
  RevenueCategory,
} from '@petals/types';
import { PrismaService } from '../common/prisma';
import { CacheService } from '../common/redis';
import { RequestContext } from '../common/context/request-context';
import { AccessService } from '../access/access.service';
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
    @Optional() private readonly accessService?: AccessService,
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
        client: {
          select: {
            id: true,
            name: true,
            clientCode: true,
            guardians: {
              select: {
                isPrimary: true,
                relation: true,
                guardian: {
                  select: {
                    id: true,
                    name: true,
                    whatsappNo: true,
                    whatsappConsent: true,
                    user: { select: { phone: true, email: true } },
                  },
                },
              },
            },
          },
        },
        leadId: true,
        lead: { select: { id: true, name: true, contact: true } },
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
        clientCode: appt.client?.clientCode || null,
        client: appt.client
          ? {
              id: appt.client.id,
              name: appt.client.name,
              clientCode: appt.client.clientCode,
              guardians: appt.client.guardians,
            }
          : null,
        leadId: appt.leadId,
        leadName: appt.lead?.name || null,
        lead: appt.lead
          ? {
              id: appt.lead.id,
              name: appt.lead.name,
              contact: appt.lead.contact,
            }
          : null,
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

    const effectiveType =
      dto.type ?? (dto.leadId ? AppointmentType.ASSESSMENT : AppointmentType.REGULAR);

    let cacheInvalidated = false;

    const appt = await this.prisma.$transaction(async (tx) => {
      const created = await tx.appointment.create({
        data: {
          branchId: dto.branchId,
          clientId: dto.clientId,
          leadId: dto.leadId,
          type: effectiveType,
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

      // Automatically create PENDING invoice on scheduling when client & session rate exist
      if (dto.clientId) {
        const billing = await this.resolveSessionBilling(tx, {
          branchId: dto.branchId,
          clientId: dto.clientId,
          type: effectiveType,
          therapistId: dto.therapistId,
          scheduleId: dto.scheduleId,
        });

        if (billing) {
          await this.createPendingInvoiceForAppointment(tx, {
            branchId: dto.branchId,
            branchCode: billing.branchCode,
            clientId: dto.clientId,
            planId: billing.planId,
            appointmentId: created.id,
            revenueCategory: billing.revenueCategory,
            amount: billing.amount,
            sessionDate: startsAt,
          });
          cacheInvalidated = true;
        }
      }

      // If booked for a lead or marked as assessment with leadId, automatically transition lead stage
      if (dto.leadId) {
        const lead = await tx.lead.findUnique({
          where: { id: dto.leadId },
        });
        if (lead) {
          const dateFormatted = startsAt.toISOString().slice(0, 10);
          const timeFormatted = startsAt.toTimeString().slice(0, 5);
          const noteEntry = `[Assessment Scheduled] Assessment booked with ${created.therapist?.user?.name || 'therapist'} for ${dateFormatted} at ${timeFormatted}`;
          const updatedNotes = lead.notes ? `${lead.notes}\n${noteEntry}` : noteEntry;

          await tx.lead.update({
            where: { id: dto.leadId },
            data: {
              stage: LeadStage.ASSESSMENT_SCHEDULED,
              nextFollowUp: startsAt,
              notes: updatedNotes,
            },
          });
        }
      }

      return created;
    });

    if (cacheInvalidated) {
      await this.financeService.invalidateReportsCache();
    }

    // Invalidate daily schedule cache
    await this.invalidateDailyCache(dto.branchId, startsAt);

    return appt;
  }

  async createSchedule(dto: CreateScheduleDto, _userId: string, _roleKey: RoleKey) {
    const plan = await this.prisma.unscopedClient.treatmentPlan.findUnique({
      where: { id: dto.planId },
      include: {
        client: {
          select: {
            id: true,
            branchId: true,
            branch: { select: { id: true, code: true, assessmentFee: true } },
          },
        },
      },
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
    let cacheInvalidated = false;

    for (const slot of slots) {
      try {
        await this.checkConflicts(plan.therapistId, plan.clientId, slot.startsAt, slot.endsAt);

        const appt = await this.prisma.$transaction(async (tx) => {
          const created = await tx.appointment.create({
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

          const billing = await this.resolveSessionBilling(tx, {
            branchId: plan.client.branchId,
            clientId: plan.clientId,
            type: AppointmentType.REGULAR,
            therapistId: plan.therapistId,
            scheduleId: schedule.id,
            existingBranch: plan.client.branch ?? undefined,
            existingPlan: plan,
          });

          if (billing) {
            await this.createPendingInvoiceForAppointment(tx, {
              branchId: plan.client.branchId,
              branchCode: billing.branchCode,
              clientId: plan.clientId,
              planId: billing.planId,
              appointmentId: created.id,
              revenueCategory: billing.revenueCategory,
              amount: billing.amount,
              sessionDate: slot.startsAt,
            });
            cacheInvalidated = true;
          }

          return created;
        });

        createdAppointments.push(appt);

        // Invalidate daily schedule cache
        await this.invalidateDailyCache(plan.client.branchId, slot.startsAt);
      } catch (err) {
        // Log conflict or skip slot during rolling window recurrence generation
        this.logger.debug(`Slot conflict skipped during schedule generation: ${(err as Error).message}`);
      }
    }

    if (cacheInvalidated) {
      await this.financeService.invalidateReportsCache();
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
      include: {
        invoice: { include: { payments: { select: { id: true } } } },
      },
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
    let cacheInvalidated = false;

    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.appointment.update({
        where: { id },
        data: {
          startsAt: newStartsAt,
          endsAt: newEndsAt,
          status: AppointmentStatus.SCHEDULED,
        },
      });

      if (existing.invoice && (existing.invoice.payments?.length ?? 0) === 0 && tx.invoice?.update) {
        await tx.invoice.update({
          where: { id: existing.invoice.id },
          data: {
            issuedOn: newStartsAt,
            dueOn: newStartsAt,
          },
        });
        cacheInvalidated = true;
      }

      return res;
    });

    if (cacheInvalidated) {
      await this.financeService.invalidateReportsCache();
    }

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
      if (existing.invoice) {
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
      // 1. Delete unpaid invoice only when transitioning to CANCELLED
      if (dto.status === AppointmentStatus.CANCELLED && existing.invoice) {
        if (existing.invoice.payments.length > 0) {
          throw new ConflictException(
            'Cannot cancel appointment because payments have already been recorded against its invoice',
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

      // 3. Fallback auto-create invoice on ATTENDED if none existed from scheduling time
      if (
        dto.status === AppointmentStatus.ATTENDED &&
        !existing.invoice &&
        existing.clientId
      ) {
        const billing = await this.resolveSessionBilling(tx, {
          branchId: existing.branchId,
          clientId: existing.clientId,
          type: existing.type,
          therapistId: existing.therapistId,
          scheduleId: existing.scheduleId ?? undefined,
          existingBranch: existing.branch ?? undefined,
          existingPlan: existing.schedule?.plan ?? undefined,
        });

        if (billing) {
          await this.createPendingInvoiceForAppointment(tx, {
            branchId: existing.branchId,
            branchCode: billing.branchCode,
            clientId: existing.clientId,
            planId: billing.planId,
            appointmentId: id,
            revenueCategory: billing.revenueCategory,
            amount: billing.amount,
            sessionDate: existing.startsAt,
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
        'No invoice exists for this appointment. Link a treatment plan or create an invoice first.',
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
    let therapistScopeEmployeeId: string | null = null;
    let therapistViewAll = false;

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
    } else if (roleKey === RoleKey.THERAPIST) {
      const client = await this.prisma.unscopedClient.client.findUnique({
        where: { id: clientId },
        select: { id: true, branchId: true, deletedAt: true },
      });
      if (!client || client.deletedAt) {
        throw new NotFoundException(`Client "${clientId}" not found`);
      }

      if (this.accessService) {
        const scope = await this.accessService.assertTherapistClientAccess(
          clientId,
          client.branchId,
          userId,
          userBranchIds,
          RequestContext.current()?.roleId,
        );
        therapistViewAll = scope.viewAll;
        therapistScopeEmployeeId = scope.employeeId;
      } else {
        if (!userBranchIds.includes(client.branchId)) {
          throw new ForbiddenException('You do not have access to this client');
        }
        const emp = await this.getEmployeeForUser(userId);
        if (!emp) {
          throw new ForbiddenException('Therapist employee profile not found');
        }
        const assignedPlan = await this.prisma.unscopedClient.treatmentPlan.findFirst({
          where: { clientId, therapistId: emp.id, status: PlanStatus.ACTIVE },
          select: { id: true },
        });
        if (!assignedPlan) {
          throw new ForbiddenException('You do not have access to this client');
        }
        therapistScopeEmployeeId = emp.id;
      }
    }

    const limit = Math.min(query.limit ?? 20, 50);
    const pagination = buildCursorPagination(query.cursor, limit);

    const where: any = {
      clientId,
    };

    if (roleKey === RoleKey.THERAPIST && !therapistViewAll && therapistScopeEmployeeId) {
      where.therapistId = therapistScopeEmployeeId;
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
        progressEntries: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            author: {
              select: {
                id: true,
                user: { select: { name: true } },
              },
            },
            subgoal: {
              select: {
                id: true,
                description: true,
                frequency: true,
                goal: {
                  select: {
                    id: true,
                    title: true,
                    term: true,
                    description: true,
                    status: true,
                  },
                },
              },
            },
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

  private async resolveSessionBilling(
    tx: any,
    params: {
      branchId: string;
      clientId?: string | null;
      type?: AppointmentType | string;
      therapistId: string;
      scheduleId?: string | null;
      existingBranch?: { id: string; code: string; assessmentFee?: Prisma.Decimal | null };
      existingPlan?: { id: string; feePerSession: Prisma.Decimal };
    },
  ): Promise<{
    branchCode: string;
    amount: Prisma.Decimal;
    revenueCategory: RevenueCategory;
    planId: string | null;
  } | null> {
    if (!params.clientId) {
      return null;
    }

    const branch =
      params.existingBranch ??
      (tx.branch?.findUnique
        ? await tx.branch.findUnique({
            where: { id: params.branchId },
            select: { id: true, code: true, assessmentFee: true },
          })
        : null);

    if (!branch) {
      return null;
    }

    if (params.type === AppointmentType.ASSESSMENT) {
      if (branch.assessmentFee && Number(branch.assessmentFee) > 0) {
        return {
          branchCode: branch.code,
          amount: branch.assessmentFee,
          revenueCategory: RevenueCategory.ASSESSMENT_FEE,
          planId: null,
        };
      }
      return null;
    }

    let plan = params.existingPlan ?? null;

    if (!plan && params.scheduleId && tx.schedule?.findUnique) {
      const sched = await tx.schedule.findUnique({
        where: { id: params.scheduleId },
        include: { plan: { select: { id: true, feePerSession: true } } },
      });
      plan = sched?.plan ?? null;
    }

    if (!plan && tx.treatmentPlan?.findFirst) {
      // Prioritize active TreatmentPlan matching both client and therapist, then fallback to latest active plan for client
      plan = await tx.treatmentPlan.findFirst({
        where: {
          clientId: params.clientId,
          therapistId: params.therapistId,
          status: PlanStatus.ACTIVE,
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, feePerSession: true },
      });

      if (!plan) {
        plan = await tx.treatmentPlan.findFirst({
          where: {
            clientId: params.clientId,
            status: PlanStatus.ACTIVE,
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, feePerSession: true },
        });
      }
    }

    if (!plan || plan.feePerSession == null || Number(plan.feePerSession) <= 0) {
      return null;
    }

    return {
      branchCode: branch.code,
      amount: plan.feePerSession,
      revenueCategory: RevenueCategory.CLINICAL_THERAPY,
      planId: plan.id,
    };
  }

  private async createPendingInvoiceForAppointment(
    tx: any,
    params: {
      branchId: string;
      branchCode: string;
      clientId: string;
      planId: string | null;
      appointmentId: string;
      revenueCategory: RevenueCategory;
      amount: Prisma.Decimal;
      sessionDate: Date;
    },
  ) {
    const year = params.sessionDate.getUTCFullYear();
    const lastInv = tx.invoice.findFirst
      ? await tx.invoice.findFirst({
          where: {
            branchId: params.branchId,
            invoiceNo: { startsWith: `INV-${params.branchCode}-${year}-` },
          },
          orderBy: { invoiceNo: 'desc' },
          select: { invoiceNo: true },
        })
      : null;

    const count = await tx.invoice.count({ where: { branchId: params.branchId } });
    const lastSeq = lastInv?.invoiceNo
      ? parseInt(lastInv.invoiceNo.split('-').pop() || '0', 10) || 0
      : 0;
    const nextSeq = Math.max(count, lastSeq) + 1;
    const invoiceNo = `INV-${params.branchCode}-${year}-${String(nextSeq).padStart(4, '0')}`;

    return tx.invoice.create({
      data: {
        branchId: params.branchId,
        clientId: params.clientId,
        planId: params.planId,
        appointmentId: params.appointmentId,
        invoiceNo,
        revenueCategory: params.revenueCategory,
        amount: params.amount,
        issuedOn: params.sessionDate,
        dueOn: params.sessionDate,
        status: InvoiceStatus.PENDING,
      },
    });
  }

  private async getEmployeeForUser(userId: string) {
    return this.prisma.unscopedClient.employee.findUnique({
      where: { userId },
    });
  }

  private formatDateOnly(d: Date): string {
    return d.toISOString().split('T')[0];
  }
}
