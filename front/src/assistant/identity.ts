import type { AuthUser } from '../lib/api';

// Project names can arrive after login. Only changes in access should reset a conversation.
export function identity(user: AuthUser) {
  return JSON.stringify([
    user.tenant.id,
    user.id,
    user.tenantRole,
    user.projectRoles.map((r) => [r.projectId, r.role]).sort(),
  ]);
}
