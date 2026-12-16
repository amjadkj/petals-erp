import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma';
import { CacheService } from '../common/redis';
import { AuditService } from '../audit/audit.service';
import { RoleKey, AppModule, PermissionAction, PermissionScope, PlanStatus } from '@petals/types';
import { RequestContext } from '../common/context/request-context';

export interface ResolvedModulePermissions {
  enabled: boolean;
  actions: Record<PermissionAction, boolean>;
  /** Actions that came from a UserOverride (not role permissions). */
  overriddenActions: PermissionAction[];
  scope: PermissionScope;
}

export type ResolvedPermissionsMap = Record<AppModule, ResolvedModulePermissions>;

@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Resolves permission for a user request against module and action.
   * Order of evaluation:
   *  1. Director is always allowed (scope: ALL).
   *  2. Module enabled for role (RoleModule).
   *  3. User override (UserOverride) beats role permission.
   *  4. Role action permission (RolePermission).
   *  5. Action dependency check: CREATE / UPDATE / DELETE require VIEW.
   *  6. Scope determination: VIEW without VIEW_ALL = scoped (ASSIGNED / OWN).
   */
  async resolvePermission(
    userId: string,
    roleId: string,
    roleKey: RoleKey,
    module: AppModule,
    action: PermissionAction,
  ): Promise<{ allowed: boolean; scope: PermissionScope; reason?: string }> {
    // 1. Director is ALWAYS allowed
    if (roleKey === RoleKey.DIRECTOR) {
      return { allowed: true, scope: PermissionScope.ALL };
    }

    const permsMap = await this.getOrLoadUserPermissionsMap(userId, roleId, roleKey);
    let modPerm = permsMap[module];

    // Sub-module fallback to parent module if not explicitly configured in DB
    if (!modPerm) {
      const parentModule = this.getParentModule(module);
      if (parentModule && permsMap[parentModule]) {
        modPerm = permsMap[parentModule];
      }
    }

    // 2. Check if module is enabled.
    // Exception: if the user has an explicit UserOverride allowing this action,
    // that override can bypass the module-disabled check (Director granted individual access).
    if (!modPerm || !modPerm.enabled) {
      // Only a user-level override (not a role permission) can bypass disabled module
      const hasUserOverride = modPerm?.overriddenActions?.includes(action) && modPerm.actions[action] === true;
      if (!hasUserOverride) {
        return {
          allowed: false,
          scope: PermissionScope.OWN,
          reason: `Module ${module} is disabled for this role`,
        };
      }
      // User override grants access even when module is disabled
      return { allowed: true, scope: PermissionScope.OWN };
    }

    // 3 & 4. Check action permission
    const actionAllowed = modPerm.actions[action];
    if (!actionAllowed) {
      return {
        allowed: false,
        scope: PermissionScope.OWN,
        reason: `Action ${action} on module ${module} is not permitted`,
      };
    }

    // 5. Dependency check: CREATE, UPDATE, DELETE require VIEW
    if (
      action === PermissionAction.CREATE ||
      action === PermissionAction.UPDATE ||
      action === PermissionAction.DELETE
    ) {
      if (!modPerm.actions[PermissionAction.VIEW]) {
        return {
          allowed: false,
          scope: PermissionScope.OWN,
          reason: `Action ${action} requires VIEW permission on module ${module}`,
        };
      }
    }

    // 6. Determine scope
    let scope = PermissionScope.ALL;
    if (modPerm.actions[PermissionAction.VIEW_ALL]) {
      scope = PermissionScope.ALL;
    } else if (modPerm.actions[PermissionAction.VIEW]) {
      if (roleKey === RoleKey.PARENT) {
        scope = PermissionScope.OWN;
      } else if (roleKey === RoleKey.THERAPIST) {
        scope = PermissionScope.ASSIGNED;
      } else {
        scope = PermissionScope.ASSIGNED;
      }
    }

    return { allowed: true, scope };
  }

  /**
   * Returns complete resolved permissions map for a user (for UI menu/view state).
   */
  async getUserPermissions(
    userId: string,
  ): Promise<{ roleKey: RoleKey; permissions: ResolvedPermissionsMap }> {
    const user = await this.prisma.unscopedClient.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        roleId: true,
        role: { select: { key: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const roleKey = user.role.key as unknown as RoleKey;
    const permissions = await this.getOrLoadUserPermissionsMap(
      user.id,
      user.roleId,
      roleKey,
    );

    return { roleKey, permissions };
  }

  /**
   * Internal cache loader for user's resolved permissions.
   */
  private async getOrLoadUserPermissionsMap(
    userId: string,
    roleId: string,
    roleKey: RoleKey,
  ): Promise<ResolvedPermissionsMap> {
    const cacheKey = `user_perms:${userId}`;
    const cached = await this.cache.get<ResolvedPermissionsMap>(cacheKey);
    if (cached) {
      return cached;
    }

    let resolvedRoleId = roleId;
    if (!resolvedRoleId) {
      const user = await this.prisma.unscopedClient.user.findUnique({
        where: { id: userId },
        select: { roleId: true },
      });
      resolvedRoleId = user?.roleId ?? '';
    }

    // 1. Fetch role modules
    const roleModules = await this.prisma.unscopedClient.roleModule.findMany({
      where: { roleId: resolvedRoleId },
    });

    // 2. Fetch role permissions
    const rolePermissions = await this.prisma.unscopedClient.rolePermission.findMany({
      where: { roleId: resolvedRoleId },
    });

    // 3. Fetch user overrides
    const userOverrides = await this.prisma.unscopedClient.userOverride.findMany({
      where: { userId },
    });

    const modulesMap = new Map<string, boolean>();
    for (const rm of roleModules) {
      modulesMap.set(rm.module, rm.enabled);
    }

    const rolePermsMap = new Map<string, boolean>();
    for (const rp of rolePermissions) {
      rolePermsMap.set(`${rp.module}:${rp.action}`, rp.allowed);
    }

    const overridesMap = new Map<string, boolean>();
    for (const uo of userOverrides) {
      overridesMap.set(`${uo.module}:${uo.action}`, uo.allowed);
    }

    const result: Partial<ResolvedPermissionsMap> = {};

    for (const mod of Object.values(AppModule)) {
      // If director, everything enabled & allowed
      const isDirector = roleKey === RoleKey.DIRECTOR;
      const enabled = isDirector ? true : (modulesMap.get(mod) ?? false);

      const actions: Record<PermissionAction, boolean> = {
        [PermissionAction.CREATE]: false,
        [PermissionAction.UPDATE]: false,
        [PermissionAction.VIEW]: false,
        [PermissionAction.VIEW_ALL]: false,
        [PermissionAction.DELETE]: false,
      };

      const overriddenActions: PermissionAction[] = [];

      for (const act of Object.values(PermissionAction)) {
        if (isDirector) {
          actions[act] = true;
          continue;
        }

        // User override takes precedence over role permission
        const overrideKey = `${mod}:${act}`;
        if (overridesMap.has(overrideKey)) {
          actions[act] = overridesMap.get(overrideKey)!;
          overriddenActions.push(act);
        } else {
          actions[act] = rolePermsMap.get(overrideKey) ?? false;
        }
      }

      // Compute default scope for this module
      let scope = PermissionScope.ALL;
      if (actions[PermissionAction.VIEW_ALL]) {
        scope = PermissionScope.ALL;
      } else if (actions[PermissionAction.VIEW]) {
        if (roleKey === RoleKey.PARENT) {
          scope = PermissionScope.OWN;
        } else if (roleKey === RoleKey.THERAPIST) {
          scope = PermissionScope.ASSIGNED;
        } else {
          scope = PermissionScope.ASSIGNED;
        }
      }

      result[mod] = {
        enabled,
        actions,
        overriddenActions,
        scope,
      };
    }

    const finalMap = result as ResolvedPermissionsMap;

    // For non-Directors, if a sub-module has no explicit RoleModule row in DB yet
    // and no explicit role permissions or overrides, inherit from its parent module.
    if (roleKey !== RoleKey.DIRECTOR) {
      for (const mod of Object.values(AppModule)) {
        if (!modulesMap.has(mod)) {
          const parentMod = this.getParentModule(mod);
          if (parentMod && modulesMap.has(parentMod)) {
            const hasSubOverrides = Object.values(PermissionAction).some((act) =>
              overridesMap.has(`${mod}:${act}`),
            );
            const hasSubRolePerms = Object.values(PermissionAction).some((act) =>
              rolePermsMap.has(`${mod}:${act}`),
            );
            if (!hasSubOverrides && !hasSubRolePerms) {
              const parentResolved = finalMap[parentMod];
              if (parentResolved) {
                finalMap[mod] = {
                  enabled: parentResolved.enabled,
                  actions: { ...parentResolved.actions },
                  overriddenActions: [],
                  scope: parentResolved.scope,
                };
              }
            }
          }
        }
      }
    }

    // Cache for 10 minutes (invalidated on any permission/role update)
    await this.cache.set(cacheKey, finalMap, 600);
    return finalMap;
  }

  // ──────────────────────── Director Endpoints ────────────────────────

  private formatRoleDetail(role: any) {
    const modules: Record<string, { enabled: boolean }> = {};
    for (const m of role.modules || []) {
      modules[m.module] = { enabled: m.enabled };
    }

    const permissions: Record<string, Record<string, boolean>> = {};
    for (const p of role.permissions || []) {
      if (!permissions[p.module]) {
        permissions[p.module] = {};
      }
      permissions[p.module][p.action] = p.allowed;
    }

    return {
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      userCount: role._count?.users ?? 0,
      modules,
      permissions,
      rawModules: role.modules,
      rawPermissions: role.permissions,
    };
  }

  /**
   * List all roles with modules and action permissions.
   */
  async listRolesWithPermissions() {
    const roles = await this.prisma.unscopedClient.role.findMany({
      include: {
        modules: true,
        permissions: true,
        _count: {
          select: { users: true },
        },
      },
      orderBy: { key: 'asc' },
    });

    return roles.map((r) => this.formatRoleDetail(r));
  }

  /**
   * Get permissions for a specific role.
   */
  async getRolePermissions(roleKey: RoleKey) {
    const role = await this.prisma.unscopedClient.role.findUnique({
      where: { key: roleKey },
      include: {
        modules: true,
        permissions: true,
        _count: {
          select: { users: true },
        },
      },
    });

    if (!role) {
      throw new NotFoundException(`Role ${roleKey} not found`);
    }

    return this.formatRoleDetail(role);
  }

  /**
   * Update module enabled status for a role.
   */
  async updateRoleModules(
    roleKey: RoleKey,
    modules: { module: AppModule; enabled: boolean }[],
    directorUserId: string,
    ipAddress?: string,
  ) {
    const role = await this.prisma.unscopedClient.role.findUniqueOrThrow({
      where: { key: roleKey },
    });

    // Director cannot disable its own modules
    if (role.key === RoleKey.DIRECTOR) {
      throw new ForbiddenException('Director permissions cannot be modified');
    }

    for (const item of modules) {
      await this.prisma.unscopedClient.roleModule.upsert({
        where: {
          roleId_module: {
            roleId: role.id,
            module: item.module,
          },
        },
        update: { enabled: item.enabled },
        create: {
          roleId: role.id,
          module: item.module,
          enabled: item.enabled,
        },
      });
    }

    // Invalidate caches
    await this.invalidateAllUserPermissions();

    // Audit log
    await this.auditService.log({
      userId: directorUserId,
      action: 'UPDATE_ROLE_MODULES',
      entity: 'Role',
      entityId: role.id,
      metadata: { roleKey, updatedModules: modules },
      ipAddress,
    });

    return { message: 'Role modules updated successfully' };
  }

  /**
   * Update action permissions for a role.
   */
  async updateRolePermissions(
    roleKey: RoleKey,
    permissions: { module: AppModule; action: PermissionAction; allowed: boolean }[],
    directorUserId: string,
    ipAddress?: string,
  ) {
    const role = await this.prisma.unscopedClient.role.findUniqueOrThrow({
      where: { key: roleKey },
    });

    if (role.key === RoleKey.DIRECTOR) {
      throw new ForbiddenException('Director permissions cannot be modified');
    }

    for (const item of permissions) {
      await this.prisma.unscopedClient.rolePermission.upsert({
        where: {
          roleId_module_action: {
            roleId: role.id,
            module: item.module,
            action: item.action,
          },
        },
        update: { allowed: item.allowed },
        create: {
          roleId: role.id,
          module: item.module,
          action: item.action,
          allowed: item.allowed,
        },
      });
    }

    // Auto-sync module enabled status: when all CRUD options are turned off, module toggle turns off
    const affectedModules = Array.from(new Set(permissions.map((p) => p.module)));
    for (const mod of affectedModules) {
      const allModPerms = await this.prisma.unscopedClient.rolePermission.findMany({
        where: {
          roleId: role.id,
          module: mod,
        },
      });

      const hasAnyAllowed = allModPerms.some((p) => p.allowed);
      await this.prisma.unscopedClient.roleModule.upsert({
        where: {
          roleId_module: {
            roleId: role.id,
            module: mod,
          },
        },
        update: { enabled: hasAnyAllowed },
        create: {
          roleId: role.id,
          module: mod,
          enabled: hasAnyAllowed,
        },
      });
    }

    // Invalidate caches
    await this.invalidateAllUserPermissions();

    // Audit log
    await this.auditService.log({
      userId: directorUserId,
      action: 'UPDATE_ROLE_PERMISSIONS',
      entity: 'Role',
      entityId: role.id,
      metadata: { roleKey, updatedPermissions: permissions },
      ipAddress,
    });

    return { message: 'Role permissions updated successfully' };
  }

  /**
   * Get overrides for a specific user.
   */
  async getUserOverrides(targetUserId: string) {
    const user = await this.prisma.unscopedClient.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, name: true, email: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const overrides = await this.prisma.unscopedClient.userOverride.findMany({
      where: { userId: targetUserId },
      orderBy: [{ module: 'asc' }, { action: 'asc' }],
    });

    return { user, overrides };
  }

  /**
   * Update or upsert user overrides.
   */
  async updateUserOverrides(
    targetUserId: string,
    overrides: { module: AppModule; action: PermissionAction; allowed: boolean }[],
    directorUserId: string,
    ipAddress?: string,
  ) {
    const user = await this.prisma.unscopedClient.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, role: { select: { key: true } } },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.role.key === RoleKey.DIRECTOR) {
      throw new ForbiddenException('Cannot set overrides on Director accounts');
    }

    for (const item of overrides) {
      await this.prisma.unscopedClient.userOverride.upsert({
        where: {
          userId_module_action: {
            userId: targetUserId,
            module: item.module,
            action: item.action,
          },
        },
        update: { allowed: item.allowed },
        create: {
          userId: targetUserId,
          module: item.module,
          action: item.action,
          allowed: item.allowed,
        },
      });
    }

    // Invalidate this user's cache immediately
    await this.invalidateUserPermissions(targetUserId);

    // Audit log
    await this.auditService.log({
      userId: directorUserId,
      action: 'UPDATE_USER_OVERRIDES',
      entity: 'UserOverride',
      entityId: targetUserId,
      metadata: { targetUserId, overrides },
      ipAddress,
    });

    return { message: 'User overrides updated successfully' };
  }

  /**
   * Delete a specific override.
   */
  async deleteUserOverride(
    targetUserId: string,
    module: AppModule,
    action: PermissionAction,
    directorUserId: string,
    ipAddress?: string,
  ) {
    await this.prisma.unscopedClient.userOverride.deleteMany({
      where: {
        userId: targetUserId,
        module,
        action,
      },
    });

    await this.invalidateUserPermissions(targetUserId);

    await this.auditService.log({
      userId: directorUserId,
      action: 'DELETE_USER_OVERRIDE',
      entity: 'UserOverride',
      entityId: targetUserId,
      metadata: { targetUserId, module, action },
      ipAddress,
    });

    return { message: 'User override deleted' };
  }

  /**
   * Map sub-modules to their parent modules for fallback permission evaluation.
   */
  private getParentModule(module: AppModule): AppModule | null {
    switch (module) {
      case AppModule.FINANCIAL_PAYMENTS:
      case AppModule.FINANCIAL_CLIENT_PAYMENTS:
      case AppModule.FINANCIAL_REVENUE:
      case AppModule.FINANCIAL_EXPENSES:
      case AppModule.FINANCIAL_TRACKING:
        return AppModule.FINANCIAL;
      case AppModule.PROFILE_PAYMENTS:
        return AppModule.PROFILE_PAYMENT_PLAN;
      case AppModule.HRMS_ATTENDANCE:
      case AppModule.HRMS_LEAVE:
      case AppModule.HRMS_HOLIDAYS:
        return AppModule.HRMS;
      default:
        return null;
    }
  }

  /**
   * Resolves whether a Therapist user has CLIENTS.VIEW_ALL or is restricted to
   * clients assigned via an active TreatmentPlan.
   */
  async getTherapistClientScope(
    userId: string,
    roleId?: string,
  ): Promise<{ viewAll: boolean; employeeId: string | null }> {
    const resolvedRoleId = roleId || RequestContext.current()?.roleId || '';
    const perm = await this.resolvePermission(
      userId,
      resolvedRoleId,
      RoleKey.THERAPIST,
      AppModule.CLIENTS,
      PermissionAction.VIEW,
    );

    if (perm.allowed && perm.scope === PermissionScope.ALL) {
      return { viewAll: true, employeeId: null };
    }

    const emp = await this.prisma.unscopedClient.employee.findUnique({
      where: { userId },
      select: { id: true },
    });

    return { viewAll: false, employeeId: emp?.id ?? null };
  }

  /**
   * Ensures a Therapist user can access a specific client:
   * 1. Client must be in the therapist's assigned branches.
   * 2. Unless CLIENTS.VIEW_ALL is granted, the therapist must have an ACTIVE TreatmentPlan for the client.
   */
  async assertTherapistClientAccess(
    clientId: string,
    clientBranchId: string,
    userId: string,
    userBranchIds: string[],
    roleId?: string,
  ): Promise<{ viewAll: boolean; employeeId: string | null }> {
    if (!userBranchIds.includes(clientBranchId)) {
      throw new ForbiddenException('You do not have access to clients from this branch');
    }

    const scope = await this.getTherapistClientScope(userId, roleId);
    if (scope.viewAll) {
      return scope;
    }

    if (!scope.employeeId) {
      throw new ForbiddenException('Therapist employee profile not found');
    }

    const assignedPlan = await this.prisma.unscopedClient.treatmentPlan.findFirst({
      where: {
        clientId,
        therapistId: scope.employeeId,
        status: PlanStatus.ACTIVE,
      },
      select: { id: true },
    });

    if (!assignedPlan) {
      throw new ForbiddenException('You do not have access to this client');
    }

    return scope;
  }

  /**
   * Invalidate cached permissions for a single user.
   */
  async invalidateUserPermissions(userId: string): Promise<void> {
    await this.cache.del(`user_perms:${userId}`);
  }

  /**
   * Invalidate all cached user permissions.
   */
  async invalidateAllUserPermissions(): Promise<void> {
    await this.cache.deleteByPrefix('user_perms:');
  }
}

