import { create } from 'zustand';
import { isStandaloneApp } from '../lib/appRuntime';
import {
  LocalAuthError,
  clearLocalSession,
  getLocalSession,
  isLocalAuthSupported,
  loginLocalAccount,
  registerLocalAccount,
} from '../auth/localAuth';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: number;
}

export type AuthMode = 'server' | 'local';

interface AuthState {
  user: AuthUser | null;
  token: string | null;
  mode: AuthMode;
  checked: boolean;
  loading: boolean;
  error: string | null;
  fetchMe: () => Promise<AuthUser | null>;
  login: (email: string, password: string) => Promise<boolean>;
  register: (name: string, email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
}

function buildHeaders(token: string | null, includeJson = false): HeadersInit {
  const headers: Record<string, string> = {
    'X-Requested-With': 'Orvia',
  };
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

const initialMode: AuthMode = isStandaloneApp() || !isLocalAuthSupported() ? 'local' : 'server';

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  mode: initialMode,
  checked: false,
  loading: false,
  error: null,

  clearError: () => set({ error: null }),

  fetchMe: async () => {
    if (get().mode === 'local') {
      const session = getLocalSession();
      set(
        session
          ? { user: session.user, token: session.token, checked: true }
          : { user: null, token: null, checked: true },
      );
      return session?.user ?? null;
    }

    try {
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'include',
        headers: buildHeaders(get().token),
      });
      if (!res.ok) {
        set({ checked: true });
        return get().user;
      }
      const data = (await res.json()) as { user: AuthUser | null };
      const user = data.user ?? null;
      set(user ? { user, checked: true } : { user: null, token: null, checked: true });
      return user;
    } catch {
      set({ checked: true });
      return get().user;
    }
  },

  login: async (email, password) => {
    set({ loading: true, error: null });

    if (get().mode === 'local') {
      try {
        const session = await loginLocalAccount(email, password);
        set({ user: session.user, token: session.token, checked: true, loading: false, error: null });
        return true;
      } catch (err) {
        set({
          loading: false,
          error: err instanceof LocalAuthError ? err.message : 'Não foi possível entrar. Verifique seus dados.',
        });
        return false;
      }
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(null, true),
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { user?: AuthUser; token?: string; error?: string };
      if (!res.ok || !data.user) {
        set({ loading: false, error: data.error || 'Não foi possível entrar. Verifique seus dados.' });
        return false;
      }
      set({ user: data.user, token: data.token ?? null, checked: true, loading: false, error: null });
      return true;
    } catch {
      set({ loading: false, error: 'Falha de conexão com o servidor de autenticação.' });
      return false;
    }
  },

  register: async (name, email, password) => {
    set({ loading: true, error: null });

    if (get().mode === 'local') {
      try {
        const session = await registerLocalAccount(name, email, password);
        set({ user: session.user, token: session.token, checked: true, loading: false, error: null });
        return true;
      } catch (err) {
        set({
          loading: false,
          error: err instanceof LocalAuthError ? err.message : 'Não foi possível criar sua conta.',
        });
        return false;
      }
    }

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(null, true),
        body: JSON.stringify({ name, email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { user?: AuthUser; token?: string; error?: string };
      if (!res.ok || !data.user) {
        set({ loading: false, error: data.error || 'Não foi possível criar sua conta.' });
        return false;
      }
      set({ user: data.user, token: data.token ?? null, checked: true, loading: false, error: null });
      return true;
    } catch {
      set({ loading: false, error: 'Falha de conexão com o servidor de autenticação.' });
      return false;
    }
  },

  logout: async () => {
    if (get().mode === 'local') {
      clearLocalSession();
      set({ user: null, token: null, error: null });
      return;
    }

    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(get().token),
      });
    } catch {
      // Clear local session regardless of network hiccup
    }
    set({ user: null, token: null, error: null });
  },
}));
