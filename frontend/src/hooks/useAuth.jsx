import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import apiClient, { getAccessToken, setAccessToken, normalizeError } from '../api/client.js';

/**
 * Decodes a JWT payload without verifying the signature (verification is the
 * server's job). Used only to read display claims (username, roles, ...) for
 * the UI; every API call is still independently authorized server-side.
 */
function decodeJwtPayload(token) {
  try {
    const [, payload] = token.split('.');
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function userFromClaims(claims) {
  if (!claims) return null;
  return {
    id: claims.sub,
    username: claims.username ?? null,
    email: claims.email ?? null,
    userType: claims.userType,
    linkedEntityId: claims.linkedEntityId ?? null,
    roles: claims.roles ?? [],
    campusScope: claims.campusScope ?? [],
    // Populated from the login response when the auth module returns an
    // effective permission list; the JWT itself only carries roles.
    permissions: claims.permissions ?? null,
    // Set only on a Super Admin impersonation token — drives the banner that
    // makes it impossible to forget whose account you are looking at.
    impersonatedBy: claims.impersonatedBy ?? null,
    impersonatedByUsername: claims.impersonatedByUsername ?? null,
  };
}

const AuthContext = createContext(null);

/**
 * Roles that bypass client-side permission gates entirely. This is a UI
 * convenience fallback only (menu hiding / route guards) — every request is
 * still authorized server-side via `requirePermission`. Needed because the
 * auth/RBAC backend module does not yet return an effective permission list
 * on login; once it does, prefer `user.permissions` over this role bypass.
 */
const CLIENT_SIDE_BYPASS_ROLES = new Set(['SUPER_ADMIN', 'ADMINISTRATOR']);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const applyToken = useCallback((accessToken, extraUser) => {
    setAccessToken(accessToken);
    const claims = decodeJwtPayload(accessToken);
    setUser({ ...userFromClaims(claims), ...extraUser });
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
  }, []);

  // On mount: if a token is already cached, trust it optimistically and let
  // the first failed request trigger the refresh flow; otherwise attempt a
  // silent refresh (the HttpOnly refresh cookie may still be valid).
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const existing = getAccessToken();
      if (existing) {
        const claims = decodeJwtPayload(existing);
        if (claims && claims.exp * 1000 > Date.now()) {
          // Render instantly from the cached token, but the JWT only carries
          // `roles` — never `permissions` (that list is issued by /auth/login
          // and /auth/refresh, not embedded in the token). Without this
          // follow-up fetch, every hard reload silently loses the effective
          // permission list and hasPermission() fails closed for every
          // non-bypass role (masked during testing because SUPER_ADMIN/
          // ADMINISTRATOR bypass client-side gates entirely).
          if (!cancelled) setUser(userFromClaims(claims));
          if (!cancelled) setIsLoading(false);
          try {
            const { data } = await apiClient.get('/auth/me');
            if (!cancelled) setUser((prev) => (prev ? { ...prev, ...data?.data } : prev));
          } catch {
            // Stale/invalid token: let the next authorized request's 401
            // trigger the client's normal silent-refresh flow.
          }
          return;
        }
      }

      try {
        const { data } = await apiClient.post('/auth/refresh', {}, { _isAuthCall: true });
        if (!cancelled) applyToken(data?.data?.accessToken, data?.data?.user);
      } catch {
        if (!cancelled) clearSession();
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [applyToken, clearSession]);

  // The API client dispatches this when a silent refresh fails mid-session.
  useEffect(() => {
    const onExpired = () => clearSession();
    window.addEventListener('sis:session-expired', onExpired);
    return () => window.removeEventListener('sis:session-expired', onExpired);
  }, [clearSession]);

  const login = useCallback(
    async (identifier, password) => {
      try {
        const { data } = await apiClient.post(
          '/auth/login',
          { identifier, password },
          { _isAuthCall: true },
        );
        const payload = data?.data;
        // MFA-enrolled accounts get a short-lived challenge token instead of a
        // real session — no token is applied until verifyMfaLogin() succeeds.
        if (payload?.mfaRequired) {
          return { mfaRequired: true, mfaToken: payload.mfaToken };
        }
        applyToken(payload?.accessToken, payload?.user);
        return { mfaRequired: false, user: payload?.user ?? null };
      } catch (err) {
        throw normalizeError(err);
      }
    },
    [applyToken],
  );

  /**
   * Second factor of an MFA-challenged login: exchanges the pending mfaToken
   * (from login()) plus a TOTP code for the real session.
   */
  const verifyMfaLogin = useCallback(
    async (mfaToken, code) => {
      try {
        const { data } = await apiClient.post(
          '/auth/mfa/login-verify',
          { mfaToken, code },
          { _isAuthCall: true },
        );
        applyToken(data?.data?.accessToken, data?.data?.user);
        return data?.data?.user ?? null;
      } catch (err) {
        throw normalizeError(err);
      }
    },
    [applyToken],
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.post('/auth/logout', {}, { _isAuthCall: true });
    } catch {
      // Best-effort server-side revocation; always clear the local session.
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const hasPermission = useCallback(
    (resource, action = 'READ') => {
      if (!user) return false;
      if (user.roles?.some((r) => CLIENT_SIDE_BYPASS_ROLES.has(r))) return true;

      // Support both call shapes: hasPermission('STUDENTS', 'READ') and
      // hasPermission('STUDENTS.READ') (nav config stores the dotted form).
      const needed = action && !resource.includes('.') ? `${resource}.${action}` : resource;
      const [res] = needed.split('.');

      if (Array.isArray(user.permissions)) {
        // The login/refresh response returns effective grants in dotted form,
        // including wildcards ('*.*' super admin, 'ATTENDANCE.*' per-resource) —
        // mirror the server-side guard's wildcard semantics.
        return (
          user.permissions.includes(needed) ||
          user.permissions.includes(`${res}.*`) ||
          user.permissions.includes('*.*')
        );
      }
      // No effective-permission list on the session — fail closed. This is a UI
      // gate only; every API call is still authorized server-side.
      return false;
    },
    [user],
  );

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isLoading,
      login,
      verifyMfaLogin,
      logout,
      hasPermission,
    }),
    [user, isLoading, login, verifyMfaLogin, logout, hasPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}

export default useAuth;
