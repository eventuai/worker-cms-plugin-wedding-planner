export interface WeddingAdminAccess {
  canView: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

const FULL_ACCESS: WeddingAdminAccess = { canView: true, canEdit: true, canDelete: true };
const NO_ACCESS: WeddingAdminAccess = { canView: false, canEdit: false, canDelete: false };

/**
 * The signed-in CMS user's id from the forwarded `x-cms-user` summary, or
 * null on direct/anonymous calls. Echoed back to the host on CMS writes
 * (x-acting-user-id) so credit costs are charged to the right user.
 */
export function cmsUserId(request: Request): string | null {
  const raw = request.headers.get('x-cms-user');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown };
    if (typeof parsed.id === 'string' && parsed.id.trim()) return parsed.id.trim();
    if (typeof parsed.id === 'number' && Number.isFinite(parsed.id)) return String(parsed.id);
    return null;
  } catch {
    return null;
  }
}

/** The host's signed proof of who is signed in, and whether they may see personal data (`pii:reveal`). */
export function cmsUserProof(request: Request): { token: string | null; canRevealPii: boolean } {
  try {
    const user = JSON.parse(request.headers.get('x-cms-user') ?? 'null') as { acting_token?: unknown; pii_reveal?: unknown } | null;
    return { token: typeof user?.acting_token === 'string' ? user.acting_token : null, canRevealPii: user?.pii_reveal === true };
  } catch {
    return { token: null, canRevealPii: false };
  }
}

export function weddingAdminAccessForRequest(request: Request): WeddingAdminAccess {
  const roles = cmsUserRoles(request);
  const permissions = cmsUserPermissions(request);

  // Direct secret-authenticated calls predate x-cms-user forwarding in tests and
  // local tooling. Treat those as trusted full-access calls.
  if (!roles.length) return { ...FULL_ACCESS };
  if (roles.includes('admin') || roles.includes('editor')) return { ...FULL_ACCESS };

  const canWrite = permissions.includes('wedding-planner:write');
  const canView = canWrite || permissions.includes('wedding-planner:view') || roles.includes('moderator');
  if (!canView) return { ...NO_ACCESS };

  return { canView: true, canEdit: canWrite, canDelete: canWrite };
}

function cmsUserRoles(request: Request): string[] {
  const raw = request.headers.get('x-cms-user');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { role?: unknown };
    if (typeof parsed.role !== 'string') return [];
    return [...new Set(parsed.role.split(',').map((role) => role.trim().toLowerCase()).filter(Boolean))];
  } catch {
    return [];
  }
}

function cmsUserPermissions(request: Request): string[] {
  const raw = request.headers.get('x-cms-user');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { permissions?: unknown };
    if (Array.isArray(parsed.permissions)) {
      return [...new Set(parsed.permissions
        .filter((permission): permission is string => typeof permission === 'string')
        .map((permission) => permission.trim().toLowerCase())
        .filter(Boolean))];
    }
    if (typeof parsed.permissions === 'string') {
      return [...new Set(parsed.permissions.split(',').map((permission) => permission.trim().toLowerCase()).filter(Boolean))];
    }
    return [];
  } catch {
    return [];
  }
}

export function forbidden(): Response {
  return new Response('Forbidden', { status: 403 });
}
