import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../generated/prisma/client';

export const ROLES_KEY = 'borrowbox:roles';

/**
 * Restrict a route to these roles (blueprint §12.2). Admin and
 * moderator permissions are explicit and separate from ordinary
 * user roles. The guard runs after SessionAuthGuard, so the user
 * is already authenticated when it checks the role.
 *
 * No Phase 3 route uses @Roles yet — the first role-restricted
 * routes arrive with the admin endpoints (Phase 8). The guard is
 * implemented and unit-tested now so RBAC is ready.
 */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
