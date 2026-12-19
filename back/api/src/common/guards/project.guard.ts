import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { projectContext } from '../../auth/project.guard';
import type { AuthUserContext } from '../tenant-context';

export type ProjectAction = 'read' | 'write';

// A request for a work front never grants permission to move inventory or contact suppliers.
export function warehousePermissions(user: AuthUserContext, projectId: string) {
  const manager = user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER';
  const assigned = (...roles: string[]) => user.projectRoles.some(r => r.projectId === projectId && roles.includes(r.role));
  const operate = manager || assigned('WAREHOUSE_KEEPER');
  const request = manager || assigned('SITE_ADMIN', 'SITE_CHIEF', 'FIELD_CHIEF');
  return { receive: operate, fulfill: operate, request, catalog: manager, read: operate || request };
}

export function requireWarehouse(user: AuthUserContext, projectId: string, action: 'receive' | 'request' | 'fulfill' | 'read') {
  const permissions = warehousePermissions(user, projectId);
  if (!permissions[action]) throw new ForbiddenException('No puedes realizar esta acción de bodega en la obra.');
  return permissions;
}

// These callers already have the fresh principal loaded by JwtAuthGuard.
export function authorizeProjectAccess(principal: AuthUserContext, projectId: string, action: ProjectAction) {
  if (action !== 'read' && action !== 'write') throw new ForbiddenException();
  try {
    return projectContext(principal, projectId, action === 'write' ? 'project.write' : 'plan.read');
  } catch (error) {
    if (error instanceof NotFoundException) throw new ForbiddenException('No tienes acceso a esta obra.');
    throw error;
  }
}
