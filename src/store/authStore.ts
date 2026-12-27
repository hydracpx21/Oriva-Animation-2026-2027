import { create } from 'zustand';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: number;
}

interface AuthState {
  user: AuthUser | null;
  token: string | null;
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

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  checked: false,
  loading: false,
  error: null,

  clearError: () => set({ error: null }),

  fetchMe: async () => {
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
