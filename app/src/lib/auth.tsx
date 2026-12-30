import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiFetch, clearToken, getToken, onUnauthorized, setToken } from './api';
import type { LoginResponse, User } from './types';

/**
 * Authentication state (§10). Holds the JWT and the current user, restores the session on load via
 * `GET /api/me`, and logs out when any REST call reports an expired token (EC-P4-07).
 */
export interface AuthContextValue {
  user: User | null;
  token: string | null;
  /** False until the initial session restore finished, so guards can avoid a premature redirect. */
  ready: boolean;
  login(email: string, password: string): Promise<User>;
  logout(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => {
    clearToken();
    setTokenState(null);
    setUser(null);
  }, []);

  // Any REST 401 (with a token) clears the session; the router then renders /login.
  useEffect(() => {
    onUnauthorized(() => {
      setTokenState(null);
      setUser(null);
    });
  }, []);

  // Restore the session once on load.
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      if (!getToken()) {
        if (!cancelled) setReady(true);
        return;
      }
      try {
        const { user: me } = await apiFetch<{ user: User }>('/me');
        if (!cancelled) setUser(me);
      } catch {
        // 401 already cleared the token; any other error just leaves the user logged out.
        if (!cancelled) logout();
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, [logout]);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const res = await apiFetch<LoginResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, token, ready, login, logout }),
    [user, token, ready, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
