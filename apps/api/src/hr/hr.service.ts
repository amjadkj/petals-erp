import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import {
  RoleKey,
  LeaveType,
  LeaveStatus,
  AppointmentStatus,
  PlanStatus,
  ReportStatus,
  NotificationType,
} from '@petals/types';
import { PrismaService } from '../common/prisma';
import { CacheService } from '../common/redis';
import { NotificationService } from '../notification/notification.service';
import { IRequestContext } from '../common/context/request-context';
import {
  buildOffsetPagination,
  buildOffsetMeta,
  buildCursorPagination,
  buildCursorMeta,
  buildOrderBy,
} from '../common/pagination';
import {
  CheckInDto,
  CheckOutDto,
  DailyAttendanceQueryDto,
  MonthlyAttendanceQueryDto,
  CreateHolidayDto,
  HolidayQueryDto,
  CreateLeaveRequestDto,
  LeaveQueryDto,
  LeaveDecisionDto,
  DirectorAvailabilityDto,
  EmployeeGoalsQueryDto,
  EmployeeActivityQueryDto,
  EmployeeSummaryQueryDto,
} from './dto';

@Injectable()
export class HrService {
  private readonly logger = new Logger(HrService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
    private readonly notificationService?: NotificationService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // 1. ATTENDANCE (CHECK-IN / CHECK-OUT / VIEWS)
  // ─────────────────────────────────────────────────────────────

  /**
   * Staff check-in for a work date (defaults to today).
   */
  async checkIn(dto: CheckInDto, user: IRequestContext) {
    const employeeId = await this.resolveTargetEmployeeId(dto.employeeId, user);
    const branchId = await this.resolveBranchId(dto.branchId, employeeId, user);

    const workDate = dto.workDate
      ? this.parseDateOnly(dto.workDate)
      : this.parseDateOnly(new Date());

    const checkInTime = dto.checkIn ? new Date(dto.checkIn) : new Date();

    const record = await this.prisma.unscopedClient.attendanceRecord.upsert({
      where: {
        employeeId_workDate: {
          employeeId,
          workDate,
        },
      },
      update: {
        checkIn: checkInTime,
        branchId,
      },
      create: {
        employeeId,
        branchId,
        workDate,
        checkIn: checkInTime,
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
      },
    });

    return record;
  }

  /**
   * Staff check-out for a work date.
   */
  async checkOut(dto: CheckOutDto, user: IRequestContext) {
    const employeeId = await this.resolveTargetEmployeeId(dto.employeeId, user);
    const workDate = dto.workDate
      ? this.parseDateOnly(dto.workDate)
      : this.parseDateOnly(new Date());

    const checkOutTime = dto.checkOut ? new Date(dto.checkOut) : new Date();

    const existing = await this.prisma.unscopedClient.attendanceRecord.findUnique({
      where: {
        employeeId_workDate: {
          employeeId,
          workDate,
        },
      },
    });

    if (!existing) {
      const branchId = await this.resolveBranchId(undefined, employeeId, user);
      return this.prisma.unscopedClient.attendanceRecord.create({
        data: {
          employeeId,
          branchId,
          workDate,
          checkOut: checkOutTime,
        },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      });
    }

    return this.prisma.unscopedClient.attendanceRecord.update({
      where: { id: existing.id },
      data: {
        checkOut: checkOutTime,
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
      },
    });
  }

  /**
   * Daily attendance view per branch.
   * Therapist sees only their own record; Manager sees branch staff; Director sees all.
   */
  async getDailyAttendance(query: DailyAttendanceQueryDto, user: IRequestContext) {
    const workDate = this.parseDateOnly(query.date);
    const where: any = { workDate };

    if (user.roleKey === RoleKey.THERAPIST) {
      const callerEmp = await this.getEmployeeForUser(user.userId);
      if (!callerEmp) return [];
      where.employeeId = callerEmp.id;
    } else if (user.roleKey === RoleKey.MANAGER) {
      if (query.branchId) {
        if (!user.branchIds?.includes(query.branchId)) {
          throw new ForbiddenException('You do not have access to this branch');
        }
        where.branchId = query.branchId;
      } else {
        where.branchId = { in: user.branchIds || [] };
      }
    } else {
      // Director
      if (query.branchId) {
        where.branchId = query.branchId;
      }
    }

    return this.prisma.unscopedClient.attendanceRecord.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
            department: { select: { id: true, code: true, name: true } },
          },
        },
      },
      orderBy: { employee: { employeeCode: 'asc' } },
    });
  }

  /**
   * Monthly attendance view per branch.
   * STRICT REQUIREMENT: The monthly grid comes from ONE aggregate query, NOT one query per employee!
   */
  async getMonthlyAttendance(query: MonthlyAttendanceQueryDto, user: IRequestContext) {
    const { branchId, year, month } = query;

    // Check manager branch permission
    if (user.roleKey === RoleKey.MANAGER && !user.branchIds?.includes(branchId)) {
      throw new ForbiddenException('You do not have access to this branch');
    }

    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const where: any = {
      branchId,
      workDate: {
        gte: startDate,
        lte: endDate,
      },
    };

    if (user.roleKey === RoleKey.THERAPIST) {
      const callerEmp = await this.getEmployeeForUser(user.userId);
      if (!callerEmp) {
        return { year, month, branchId, employees: [] };
      }
      where.employeeId = callerEmp.id;
    } else if (query.employeeId) {
      where.employeeId = query.employeeId;
    }

    // SINGLE AGGREGATE QUERY:
    const records = await this.prisma.unscopedClient.attendanceRecord.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
            department: { select: { id: true, code: true, name: true } },
          },
        },
      },
      orderBy: [{ employeeId: 'asc' }, { workDate: 'asc' }],
    });

    // In-memory aggregation into monthly grid per employee
    const employeeMap = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        designation: string | null;
        departmentCode: string | null;
        daysPresent: number;
        days: Record<
          string,
          {
            workDate: string;
            checkIn: Date | null;
            checkOut: Date | null;
            present: boolean;
          }
        >;
      }
    >();

    for (const rec of records) {
      const dateKey = rec.workDate.toISOString().split('T')[0];
      if (!employeeMap.has(rec.employeeId)) {
        employeeMap.set(rec.employeeId, {
          employeeId: rec.employeeId,
          employeeCode: rec.employee.employeeCode,
          employeeName: rec.employee.user.name,
          designation: rec.employee.designation,
          departmentCode: rec.employee.department?.code || null,
          daysPresent: 0,
          days: {},
        });
      }

      const empEntry = employeeMap.get(rec.employeeId)!;
      empEntry.days[dateKey] = {
        workDate: dateKey,
        checkIn: rec.checkIn,
        checkOut: rec.checkOut,
        present: Boolean(rec.checkIn),
      };
      if (rec.checkIn) {
        empEntry.daysPresent += 1;
      }
    }

    return {
      year,
      month,
      branchId,
      totalEmployees: employeeMap.size,
      employees: Array.from(employeeMap.values()),
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 2. HOLIDAYS
  // ─────────────────────────────────────────────────────────────

  async createHoliday(dto: CreateHolidayDto, user: IRequestContext) {
    if (user.roleKey === RoleKey.MANAGER) {
      if (!dto.branchId || !user.branchIds?.includes(dto.branchId)) {
        throw new ForbiddenException('Managers can only create holidays for their assigned branch');
      }
    }

    const date = this.parseDateOnly(dto.date);

    return this.prisma.unscopedClient.holiday.upsert({
      where: {
        branchId_date: {
          branchId: dto.branchId || null as any,
          date,
        },
      },
      update: {
        name: dto.name,
      },
      create: {
        branchId: dto.branchId || null,
        date,
        name: dto.name,
      },
    });
  }

  async getHolidays(query: HolidayQueryDto, _user: IRequestContext) {
    const where: any = {};

    if (query.branchId) {
      where.OR = [{ branchId: query.branchId }, { branchId: null }];
    }

    if (query.year) {
      const start = new Date(Date.UTC(query.year, 0, 1));
      const end = new Date(Date.UTC(query.year, 11, 31, 23, 59, 59, 999));
      where.date = { gte: start, lte: end };
    }

    return this.prisma.unscopedClient.holiday.findMany({
      where,
      orderBy: { date: 'asc' },
    });
  }

  async deleteHoliday(id: string, user: IRequestContext) {
    const holiday = await this.prisma.unscopedClient.holiday.findUnique({
      where: { id },
    });

    if (!holiday) {
      throw new NotFoundException(`Holiday "${id}" not found`);
    }

    if (user.roleKey === RoleKey.MANAGER) {
      if (!holiday.branchId || !user.branchIds?.includes(holiday.branchId)) {
        throw new ForbiddenException('Managers can only delete holidays for their assigned branch');
      }
    }

    return this.prisma.unscopedClient.holiday.delete({
      where: { id },
    });
  }

  // ─────────────────────────────────────────────────────────────
  // 3. LEAVE REQUESTS & BACKUP APPROVAL WORKFLOW
  // ─────────────────────────────────────────────────────────────

  /**
   * Get casual leave balance for an employee or current user.
   * Accrual rule: 1 casual leave per month elapsed in current year (12 max/year).
   * Untaken leaves roll over / accumulate into total remaining.
   */
  async getLeaveBalance(user: IRequestContext, requestedEmployeeId?: string) {
    let targetEmployeeId = requestedEmployeeId;

    if (!targetEmployeeId) {
      const callerEmp = await this.getEmployeeForUser(user.userId);
      if (callerEmp) {
        targetEmployeeId = callerEmp.id;
      }
    }

    const currentYear = new Date().getUTCFullYear();
    const currentMonth = new Date().getUTCMonth() + 1; // 1 to 12
    const accrued = Math.min(12, currentMonth);

    // If Director/Manager without specific employee, return clinic summary with dynamic staff balance metrics
    if (!targetEmployeeId) {
      const [pendingCount, approvedCount, totalStaff, staffBalances] = await Promise.all([
        this.prisma.unscopedClient.leaveRequest.count({
          where: { status: LeaveStatus.PENDING },
        }),
        this.prisma.unscopedClient.leaveRequest.count({
          where: {
            status: LeaveStatus.APPROVED,
            fromDate: {
              gte: new Date(`${currentYear}-01-01T00:00:00.000Z`),
              lte: new Date(`${currentYear}-12-31T23:59:59.999Z`),
            },
          },
        }),
        this.prisma.unscopedClient.employee.count(),
        this.prisma.unscopedClient.leaveBalance.findMany({
          where: { leaveType: LeaveType.CASUAL, year: currentYear },
          select: { used: true },
        }),
      ]);

      const totalUsed = staffBalances.reduce((sum: number, b: any) => sum + Number(b.used), 0);
      const effectiveStaffCount = Math.max(1, totalStaff);
      const avgRemaining = Math.max(
        0,
        Math.round(((accrued * effectiveStaffCount) - totalUsed) / effectiveStaffCount),
      );

      return {
        leaveType: LeaveType.CASUAL,
        year: currentYear,
        allowed: 12,
        accrued,
        used: totalUsed,
        remaining: avgRemaining,
        pendingApprovalsCount: pendingCount,
        approvedCount,
        totalStaff,
      };
    }

    let balance = await this.prisma.unscopedClient.leaveBalance.findUnique({
      where: {
        employeeId_leaveType_year: {
          employeeId: targetEmployeeId,
          leaveType: LeaveType.CASUAL,
          year: currentYear,
        },
      },
    });

    if (!balance) {
      // Calculate used from approved leaves in this year
      const yearStart = new Date(`${currentYear}-01-01`);
      const yearEnd = new Date(`${currentYear}-12-31T23:59:59.999Z`);
      const approved = await this.prisma.unscopedClient.leaveRequest.findMany({
        where: {
          employeeId: targetEmployeeId,
          leaveType: LeaveType.CASUAL,
          status: LeaveStatus.APPROVED,
          fromDate: { gte: yearStart, lte: yearEnd },
        },
      });

      let calculatedUsed = 0;
      for (const req of approved) {
        const d =
          Math.round(
            (new Date(req.toDate).getTime() - new Date(req.fromDate).getTime()) /
              (1000 * 60 * 60 * 24),
          ) + 1;
        calculatedUsed += Math.max(1, d);
      }

      balance = await this.prisma.unscopedClient.leaveBalance.upsert({
        where: {
          employeeId_leaveType_year: {
            employeeId: targetEmployeeId,
            leaveType: LeaveType.CASUAL,
            year: currentYear,
          },
        },
        update: { used: calculatedUsed },
        create: {
          employeeId: targetEmployeeId,
          leaveType: LeaveType.CASUAL,
          year: currentYear,
          allowed: 12,
          used: calculatedUsed,
        },
      });
    }

    const used = Number(balance.used);
    const remaining = Math.max(0, accrued - used);

    return {
      employeeId: targetEmployeeId,
      leaveType: LeaveType.CASUAL,
      year: currentYear,
      allowed: Number(balance.allowed),
      accrued,
      used,
      remaining,
    };
  }

  /**
   * Apply for leave.
   * Therapists can only apply for themselves.
   */
  async applyLeave(dto: CreateLeaveRequestDto, user: IRequestContext) {
    const employeeId = await this.resolveTargetEmployeeId(dto.employeeId, user);
    const fromDate = this.parseDateOnly(dto.fromDate);
    const toDate = this.parseDateOnly(dto.toDate);

    if (fromDate > toDate) {
      throw new BadRequestException('fromDate cannot be after toDate');
    }

    const days =
      Math.round((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    // Verify casual leave balance
    const balance = await this.getLeaveBalance(user, employeeId);
    if (days > balance.remaining) {
      throw new BadRequestException(
        `Insufficient casual leave balance. You have ${balance.remaining} days remaining, but requested ${days} days.`,
      );
    }

    const leave = await this.prisma.unscopedClient.leaveRequest.create({
      data: {
        employeeId,
        leaveType: LeaveType.CASUAL,
        fromDate,
        toDate,
        reason: dto.reason,
        status: LeaveStatus.PENDING,
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { id: true, name: true } },
          },
        },
      },
    });

    // Notify Director(s), Manager(s), and applicant of leave application
    if (this.notificationService) {
      try {
        const applicantName = leave.employee?.user?.name || 'Staff member';
        const dateRangeStr = `${dto.fromDate} to ${dto.toDate}`;

        // 1. Notify Directors
        const directors = await this.prisma.unscopedClient.user.findMany({
          where: { role: { key: RoleKey.DIRECTOR }, isActive: true },
          select: { id: true },
        });
        for (const d of directors) {
          await this.notificationService.createNotification(
            d.id,
            NotificationType.LEAVE_REQUESTED,
            'Leave Approval Required',
            `${applicantName} submitted a casual leave request (${dateRangeStr}).`,
            { leaveId: leave.id, employeeId, fromDate: dto.fromDate, toDate: dto.toDate },
          );
        }

        // 2. Notify Managers in employee's branch
        const empBranches = await this.prisma.unscopedClient.employee.findUnique({
          where: { id: employeeId },
          select: { user: { select: { branches: { select: { branchId: true } } } } },
        });
        const branchIds = empBranches?.user?.branches?.map((b) => b.branchId) || [];
        if (branchIds.length > 0) {
          const managers = await this.prisma.unscopedClient.user.findMany({
            where: {
              role: { key: RoleKey.MANAGER },
              isActive: true,
              branches: { some: { branchId: { in: branchIds } } },
            },
            select: { id: true },
          });
          for (const m of managers) {
            await this.notificationService.createNotification(
              m.id,
              NotificationType.LEAVE_REQUESTED,
              'Staff Leave Application',
              `${applicantName} submitted a casual leave request (${dateRangeStr}).`,
              { leaveId: leave.id, employeeId, fromDate: dto.fromDate, toDate: dto.toDate },
            );
          }
        }

        // 3. Notify the applicant employee as submission confirmation
        if (leave.employee?.user?.id) {
          await this.notificationService.createNotification(
            leave.employee.user.id,
            NotificationType.LEAVE_REQUESTED,
            'Leave Request Submitted',
            `Your casual leave request (${dateRangeStr}) has been submitted for Director approval.`,
            { leaveId: leave.id, employeeId, fromDate: dto.fromDate, toDate: dto.toDate },
          );
        }
      } catch (err: any) {
        this.logger.warn(`Failed to dispatch leave requested notifications: ${err?.message}`);
      }
    }

    return leave;
  }

  /**
   * List leave requests with offset pagination.
   * Therapist: own requests only.
   * Manager: staff in assigned branches.
   * Director: all.
   */
  async getLeaves(query: LeaveQueryDto, user: IRequestContext) {
    const where: any = {};

    if (user.roleKey === RoleKey.THERAPIST) {
      const callerEmp = await this.getEmployeeForUser(user.userId);
      if (!callerEmp) {
        return { data: [], meta: buildOffsetMeta(0, query.page, query.pageSize) };
      }
      where.employeeId = callerEmp.id;
    } else if (user.roleKey === RoleKey.MANAGER) {
      where.employee = {
        user: {
          branches: {
            some: {
              branchId: { in: user.branchIds || [] },
            },
          },
        },
      };
      if (query.branchId) {
        if (!user.branchIds?.includes(query.branchId)) {
          throw new ForbiddenException('You do not have access to this branch');
        }
        where.employee.user.branches = {
          some: { branchId: query.branchId },
        };
      }
    } else {
      // Director
      if (query.branchId) {
        where.employee = {
          user: {
            branches: {
              some: { branchId: query.branchId },
            },
          },
        };
      }
    }

    if (query.employeeId && user.roleKey !== RoleKey.THERAPIST) {
      where.employeeId = query.employeeId;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.leaveType) {
      where.leaveType = query.leaveType;
    }
    if (query.fromDate) {
      where.fromDate = { gte: this.parseDateOnly(query.fromDate) };
    }
    if (query.toDate) {
      where.toDate = { lte: this.parseDateOnly(query.toDate) };
    }

    const currentYear = new Date().getUTCFullYear();
    const currentMonth = new Date().getUTCMonth() + 1;
    const accrued = Math.min(12, currentMonth);

    const pagination = buildOffsetPagination(query.page, query.pageSize);
    const orderBy = query.sort
      ? buildOrderBy(query.sort, ['createdAt', 'fromDate', 'toDate', 'status'], 'createdAt')
      : [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

    const [items, total] = await Promise.all([
      this.prisma.unscopedClient.leaveRequest.findMany({
        where,
        ...pagination,
        orderBy,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
              department: { select: { id: true, code: true, name: true } },
              leaveBalances: {
                where: { leaveType: LeaveType.CASUAL, year: currentYear },
                select: { used: true, allowed: true },
              },
            },
          },
          decidedBy: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      this.prisma.unscopedClient.leaveRequest.count({ where }),
    ]);

    const enrichedItems = items.map((item: any) => {
      const balance = item.employee?.leaveBalances?.[0];
      const used = balance ? Number(balance.used) : 0;
      const employeeLeaveRemaining = Math.max(0, accrued - used);
      return {
        ...item,
        employeeLeaveRemaining,
        employeeLeaveUsed: used,
      };
    });

    return {
      data: enrichedItems,
      meta: buildOffsetMeta(total, query.page, query.pageSize),
    };
  }

  /**
   * Approve leave request.
   * Director approves directly.
   * Manager can approve ONLY when Director is marked away/unavailable.
   * Approved leave flags conflicting appointments and invalidates affected daily schedule cache keys.
   */
  async approveLeave(id: string, dto: LeaveDecisionDto, user: IRequestContext) {
    const leave = await this.prisma.unscopedClient.leaveRequest.findUnique({
      where: { id },
      include: {
        employee: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                branches: { select: { branchId: true } },
              },
            },
          },
        },
      },
    });

    if (!leave) {
      throw new NotFoundException(`Leave request "${id}" not found`);
    }

    if (leave.status !== LeaveStatus.PENDING) {
      throw new BadRequestException(`Leave request is already ${leave.status.toLowerCase()}`);
    }

    let backupApproval = false;

    if (user.roleKey === RoleKey.DIRECTOR) {
      backupApproval = false;
    } else if (user.roleKey === RoleKey.MANAGER) {
      // Check backup approval rule: Is the director marked unavailable?
      const directors = await this.prisma.unscopedClient.user.findMany({
        where: {
          role: { key: RoleKey.DIRECTOR },
          isActive: true,
        },
        select: { id: true, awayUntil: true },
      });

      const now = new Date();
      const isDirectorUnavailable =
        directors.length > 0 &&
        directors.every((d) => d.awayUntil && new Date(d.awayUntil) > now);

      if (!isDirectorUnavailable) {
        throw new ForbiddenException(
          'Director is currently available; backup approval not permitted',
        );
      }

      backupApproval = true;
    } else {
      throw new ForbiddenException('Only Director or backup Manager can approve leave requests');
    }

    // 1. Update leave request
    const updatedLeave = await this.prisma.unscopedClient.leaveRequest.update({
      where: { id },
      data: {
        status: LeaveStatus.APPROVED,
        backupApproval,
        decidedById: user.userId,
        decisionNote: dto.decisionNote,
        decidedAt: new Date(),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
        decidedBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    // 2. Update employee leave balance for casual leave
    const leaveYear = new Date(leave.fromDate).getUTCFullYear();
    const leaveDays =
      Math.round(
        (new Date(leave.toDate).getTime() - new Date(leave.fromDate).getTime()) /
          (1000 * 60 * 60 * 24),
      ) + 1;

    await this.prisma.unscopedClient.leaveBalance.upsert({
      where: {
        employeeId_leaveType_year: {
          employeeId: leave.employeeId,
          leaveType: leave.leaveType,
          year: leaveYear,
        },
      },
      update: {
        used: { increment: Math.max(1, leaveDays) },
      },
      create: {
        employeeId: leave.employeeId,
        leaveType: leave.leaveType,
        year: leaveYear,
        allowed: 12,
        used: Math.max(1, leaveDays),
      },
    });

    // 3. Identify conflicting appointments
    const endOfToDate = new Date(leave.toDate);
    endOfToDate.setUTCHours(23, 59, 59, 999);

    const conflictingAppointments = await this.prisma.unscopedClient.appointment.findMany({
      where: {
        therapistId: leave.employeeId,
        startsAt: {
          gte: leave.fromDate,
          lte: endOfToDate,
        },
        status: { not: AppointmentStatus.CANCELLED },
      },
      select: {
        id: true,
        branchId: true,
        clientId: true,
        startsAt: true,
        endsAt: true,
        status: true,
      },
    });

    // 3. Invalidate daily schedule cache for all affected dates and branches
    const affectedBranchIds = new Set<string>();
    for (const b of leave.employee.user.branches) {
      affectedBranchIds.add(b.branchId);
    }
    for (const appt of conflictingAppointments) {
      affectedBranchIds.add(appt.branchId);
    }

    const cur = new Date(leave.fromDate);
    while (cur <= leave.toDate) {
      const dateStr = cur.toISOString().split('T')[0];
      for (const branchId of affectedBranchIds) {
        const cacheKey = `schedule:${branchId}:${dateStr}`;
        await this.cacheService.del(cacheKey);
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    // 4. Notify employee of approval and Director if backup approval
    if (this.notificationService && leave.employee?.user?.id) {
      try {
        const approverName = updatedLeave.decidedBy?.name || (backupApproval ? 'Manager' : 'Director');
        const fromStr = new Date(leave.fromDate).toISOString().split('T')[0];
        const toStr = new Date(leave.toDate).toISOString().split('T')[0];

        await this.notificationService.createNotification(
          leave.employee.user.id,
          NotificationType.LEAVE_APPROVED,
          'Leave Request Approved',
          `Your casual leave from ${fromStr} to ${toStr} has been approved by ${approverName}.`,
          { leaveId: leave.id, approvedBy: approverName },
        );

        if (backupApproval) {
          const directors = await this.prisma.unscopedClient.user.findMany({
            where: { role: { key: RoleKey.DIRECTOR }, isActive: true },
            select: { id: true },
          });
          for (const d of directors) {
            await this.notificationService.createNotification(
              d.id,
              NotificationType.LEAVE_APPROVED,
              'Backup Leave Approved',
              `Manager ${approverName} approved leave for ${leave.employee.user.name} under backup delegation.`,
              { leaveId: leave.id, approvedBy: approverName },
            );
          }
        }
      } catch (err: any) {
        this.logger.warn(`Failed to dispatch leave approved notification: ${err?.message}`);
      }
    }

    return {
      leave: updatedLeave,
      backupApproval,
      conflictingAppointmentsCount: conflictingAppointments.length,
      conflictingAppointments,
    };
  }

  /**
   * Reject leave request.
   */
  async rejectLeave(id: string, dto: LeaveDecisionDto, user: IRequestContext) {
    const leave = await this.prisma.unscopedClient.leaveRequest.findUnique({
      where: { id },
      include: {
        employee: { select: { user: { select: { id: true } } } },
      },
    });

    if (!leave) {
      throw new NotFoundException(`Leave request "${id}" not found`);
    }

    if (leave.status !== LeaveStatus.PENDING) {
      throw new BadRequestException(`Leave request is already ${leave.status.toLowerCase()}`);
    }

    let backupApproval = false;

    if (user.roleKey === RoleKey.DIRECTOR) {
      backupApproval = false;
    } else if (user.roleKey === RoleKey.MANAGER) {
      const directors = await this.prisma.unscopedClient.user.findMany({
        where: {
          role: { key: RoleKey.DIRECTOR },
          isActive: true,
        },
        select: { id: true, awayUntil: true },
      });

      const now = new Date();
      const isDirectorUnavailable =
        directors.length > 0 &&
        directors.every((d) => d.awayUntil && new Date(d.awayUntil) > now);

      if (!isDirectorUnavailable) {
        throw new ForbiddenException(
          'Director is currently available; backup decision not permitted',
        );
      }

      backupApproval = true;
    } else {
      throw new ForbiddenException('Only Director or backup Manager can reject leave requests');
    }

    const updatedRejected = await this.prisma.unscopedClient.leaveRequest.update({
      where: { id },
      data: {
        status: LeaveStatus.REJECTED,
        backupApproval,
        decidedById: user.userId,
        decisionNote: dto.decisionNote,
        decidedAt: new Date(),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
          },
        },
        decidedBy: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (this.notificationService && leave?.employee?.user?.id) {
      try {
        await this.notificationService.createNotification(
          leave.employee.user.id,
          NotificationType.LEAVE_REJECTED,
          'Leave Request Rejected',
          `Your casual leave request was rejected${dto.decisionNote ? ': ' + dto.decisionNote : '.'}`,
          { leaveId: id, decisionNote: dto.decisionNote },
        );
      } catch (err: any) {
        this.logger.warn(`Failed to dispatch leave rejected notification: ${err?.message}`);
      }
    }

    return updatedRejected;
  }

  /**
   * Get whether Director is marked unavailable / away.
   */
  async getDirectorAvailability() {
    const directors = await this.prisma.unscopedClient.user.findMany({
      where: {
        role: { key: RoleKey.DIRECTOR },
        isActive: true,
      },
      select: { id: true, name: true, awayUntil: true },
    });

    const now = new Date();
    const awayDirector = directors.find((d) => d.awayUntil && new Date(d.awayUntil) > now);

    return {
      isAway: !!awayDirector,
      awayUntil: awayDirector?.awayUntil ?? null,
      directorName: awayDirector?.name ?? (directors[0]?.name || 'Director'),
    };
  }

  /**
   * Director marks themselves unavailable (or available).
   */
  async setDirectorAvailability(dto: DirectorAvailabilityDto, user: IRequestContext) {
    if (user.roleKey !== RoleKey.DIRECTOR) {
      throw new ForbiddenException('Only Director can set director availability');
    }

    const awayUntil = dto.awayUntil ? new Date(dto.awayUntil) : null;

    const updatedDirector = await this.prisma.unscopedClient.user.update({
      where: { id: user.userId },
      data: { awayUntil },
      select: {
        id: true,
        name: true,
        email: true,
        awayUntil: true,
      },
    });

    if (this.notificationService) {
      const isAway = !!awayUntil;
      const awayDateStr = awayUntil ? awayUntil.toISOString().split('T')[0] : '';
      this.prisma.unscopedClient.user
        .findMany({
          where: { role: { key: RoleKey.MANAGER }, isActive: true },
          select: { id: true },
        })
        .then((managers) => {
          for (const m of managers) {
            this.notificationService?.createNotification(
              m.id,
              isAway
                ? NotificationType.BACKUP_APPROVAL_DELEGATED
                : NotificationType.BACKUP_APPROVAL_REVOKED,
              isAway ? 'Backup Approval Authority Delegated' : 'Director Availability Restored',
              isAway
                ? `Director marked away until ${awayDateStr}. You are authorized for staff leave approvals.`
                : 'Director has returned. Primary approval authority resumed.',
              { awayUntil },
            );
          }
        })
        .catch(() => {});
    }

    return updatedDirector;
  }

  // ─────────────────────────────────────────────────────────────
  // 4. EMPLOYEE DETAIL ENDPOINTS FOR DIRECTOR
  // ─────────────────────────────────────────────────────────────

  /**
   * Summary metrics for an employee:
   * Assigned cases, total sessions, reports submitted, on-time report rate.
   */
  async getEmployeeSummary(
    employeeId: string,
    queryOrUser: EmployeeSummaryQueryDto | IRequestContext = {},
    _user?: IRequestContext,
  ) {
    const query: EmployeeSummaryQueryDto = ('userId' in queryOrUser) ? {} : queryOrUser;
    const employee = await this.prisma.unscopedClient.employee.findUnique({
      where: { id: employeeId },
      include: {
        user: { select: { id: true, name: true, email: true } },
        department: { select: { id: true, code: true, name: true } },
      },
    });

    if (!employee) {
      throw new NotFoundException(`Employee "${employeeId}" not found`);
    }

    // 1. Assigned cases (unique clients from active treatment plans)
    const activePlans = await this.prisma.unscopedClient.treatmentPlan.findMany({
      where: {
        therapistId: employeeId,
        status: PlanStatus.ACTIVE,
        ...(query.branchId ? { client: { branchId: query.branchId } } : {}),
      },
      select: {
        clientId: true,
        client: {
          select: {
            id: true,
            clientCode: true,
            name: true,
            status: true,
          },
        },
      },
      distinct: ['clientId'],
    });

    const assignedCases = activePlans.map((p) => p.client);

    // 2. Total sessions (attended appointments)
    const totalSessions = await this.prisma.unscopedClient.appointment.count({
      where: {
        therapistId: employeeId,
        status: AppointmentStatus.ATTENDED,
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
    });

    // 3. Reports submitted and on-time report rate
    const submittedReports = await this.prisma.unscopedClient.report.findMany({
      where: {
        authorId: employeeId,
        status: { in: [ReportStatus.SUBMITTED, ReportStatus.REVIEWED, ReportStatus.SHARED] },
        ...(query.branchId ? { client: { branchId: query.branchId } } : {}),
      },
      select: {
        id: true,
        dueOn: true,
        submittedAt: true,
      },
    });

    const reportsSubmitted = submittedReports.length;
    const onTimeReports = submittedReports.filter(
      (r) => !r.dueOn || !r.submittedAt || r.submittedAt <= r.dueOn,
    ).length;

    const onTimeReportRate =
      reportsSubmitted > 0 ? Number(((onTimeReports / reportsSubmitted) * 100).toFixed(1)) : 100;

    return {
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        name: employee.user.name,
        email: employee.user.email,
        designation: employee.designation,
        department: employee.department,
      },
      assignedCasesCount: assignedCases.length,
      assignedCases,
      totalSessions,
      reportsSubmitted,
      onTimeReportRate,
    };
  }

  /**
   * Goals / Sub-goals entered by the employee with description, response and remarks (paginated).
   */
  async getEmployeeGoals(
    employeeId: string,
    query: EmployeeGoalsQueryDto,
    _user: IRequestContext,
  ) {
    const employee = await this.prisma.unscopedClient.employee.findUnique({
      where: { id: employeeId },
    });

    if (!employee) {
      throw new NotFoundException(`Employee "${employeeId}" not found`);
    }

    const pagination = buildOffsetPagination(query.page, query.pageSize);
    const where = {
      authorId: employeeId,
      deletedAt: null,
    };

    const [items, total] = await Promise.all([
      this.prisma.unscopedClient.progressEntry.findMany({
        where,
        ...pagination,
        orderBy: [{ entryDate: 'desc' }, { id: 'desc' }],
        include: {
          subgoal: {
            select: {
              id: true,
              description: true,
              frequency: true,
              status: true,
              goal: {
                select: {
                  id: true,
                  title: true,
                  description: true,
                  term: true,
                  status: true,
                  plan: {
                    select: {
                      id: true,
                      client: {
                        select: {
                          id: true,
                          clientCode: true,
                          name: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.unscopedClient.progressEntry.count({ where }),
    ]);

    return {
      data: items.map((entry) => ({
        id: entry.id,
        entryDate: entry.entryDate,
        description: entry.description,
        response: entry.response,
        remarks: entry.remarks,
        level: entry.level,
        subgoalId: entry.subgoalId,
        subgoalDescription: entry.subgoal?.description,
        subgoalStatus: entry.subgoal?.status,
        goalTitle: entry.subgoal?.goal?.title,
        goalDescription: entry.subgoal?.goal?.description,
        goalTerm: entry.subgoal?.goal?.term,
        client: entry.subgoal?.goal?.plan?.client,
      })),
      meta: buildOffsetMeta(total, query.page, query.pageSize),
    };
  }

  /**
   * Activity log of everything the employee entered (cursor pagination).
   */
  async getEmployeeActivityLog(
    employeeId: string,
    query: EmployeeActivityQueryDto,
    _user: IRequestContext,
  ) {
    const employee = await this.prisma.unscopedClient.employee.findUnique({
      where: { id: employeeId },
      select: { userId: true },
    });

    if (!employee) {
      throw new NotFoundException(`Employee "${employeeId}" not found`);
    }

    const limit = query.limit || 20;
    const pagination = buildCursorPagination(query.cursor, limit);

    const where: any = {
      userId: employee.userId,
    };
    if (query.branchId) {
      where.OR = [{ branchId: query.branchId }, { branchId: null }];
    }

    const items = await this.prisma.unscopedClient.auditLog.findMany({
      where,
      take: pagination.take,
      ...(pagination.cursor ? { cursor: pagination.cursor, skip: pagination.skip } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return {
      data: items,
      meta: buildCursorMeta(items, limit),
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

  private async resolveTargetEmployeeId(
    requestedId: string | undefined,
    user: IRequestContext,
  ): Promise<string> {
    if (user.roleKey === RoleKey.THERAPIST) {
      const emp = await this.getEmployeeForUser(user.userId);
      if (!emp) {
        throw new ForbiddenException('Therapist user does not have an employee profile');
      }
      return emp.id;
    }

    if (requestedId) {
      const targetEmp = await this.prisma.unscopedClient.employee.findUnique({
        where: { id: requestedId },
      });
      if (!targetEmp) {
        throw new NotFoundException(`Employee "${requestedId}" not found`);
      }
      return targetEmp.id;
    }

    const selfEmp = await this.getEmployeeForUser(user.userId);
    if (selfEmp) {
      return selfEmp.id;
    }

    throw new BadRequestException('employeeId is required');
  }

  private async resolveBranchId(
    requestedBranchId: string | undefined,
    employeeId: string,
    user: IRequestContext,
  ): Promise<string> {
    if (requestedBranchId) {
      return requestedBranchId;
    }

    if (user.branchIds && user.branchIds.length > 0) {
      return user.branchIds[0];
    }

    const emp = await this.prisma.unscopedClient.employee.findUnique({
      where: { id: employeeId },
      include: {
        user: {
          include: {
            branches: { select: { branchId: true } },
          },
        },
      },
    });

    if (emp?.user?.branches?.[0]?.branchId) {
      return emp.user.branches[0].branchId;
    }

    const defaultBranch = await this.prisma.unscopedClient.branch.findFirst({
      where: { isActive: true },
      select: { id: true },
    });

    if (defaultBranch) {
      return defaultBranch.id;
    }

    throw new BadRequestException('No branch could be resolved for this operation');
  }

  private parseDateOnly(val: string | Date): Date {
    const str = typeof val === 'string' ? val.split('T')[0] : val.toISOString().split('T')[0];
    return new Date(`${str}T00:00:00.000Z`);
  }
}

