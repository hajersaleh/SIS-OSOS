import { useAuth } from '@/hooks/useAuth';
import ForbiddenPage from '@/pages/errors/ForbiddenPage';

/**
 * Renders children only when the current user holds the required permission.
 * Falls back to a 403 page otherwise. `resource`/`action` map to the RBAC
 * permission matrix; `anyOf` accepts a list of {resource, action} pairs when a
 * route is reachable through more than one permission.
 */
export default function RoleGuard({ resource, action = 'READ', anyOf, children }) {
  const { hasPermission } = useAuth();

  const allowed = anyOf
    ? anyOf.some((p) => hasPermission(p.resource, p.action || 'READ'))
    : hasPermission(resource, action);

  if (!allowed) return <ForbiddenPage />;

  return children;
}
