import { create } from 'zustand';
import { isStandaloneApp } from '../lib/appRuntime';
import {
  LocalAuthError,
  clearLocalSession,
  getLocalSession,
  isLocalAuthSupported,
  loginLocalAccount,
  registerLocalAccount,
  requestLocalPasswordReset,
  resetLocalPassword,
  syncLocalAccountCredentials,
  updateLocalPassword,
  verifyLocalAccount,
} from '../auth/localAuth';
import { useSyncStore } from '../storage/syncStore';
import { hydrateSettingsFromServer } from '../settings/settingsStore';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: number;
}

export type AuthMode = 'server' | 'local';

export interface PasswordResetRequestResult {
  ok: boolean;
  expiresInMinutes?: number;
  delivery?: 'email' | 'device';
  verificationCode?: string;
}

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
  requestPasswordReset: (email: string) => Promise<PasswordResetRequestResult>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
}

function buildHeaders(token: string | null, includeJson = false): HeadersInit {
  const headers: Record<string, string> = {
    'X-Requested-With': 'Prism',
  };
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

const initialMode: AuthMode = isStandaloneApp() && isLocalAuthSupported() ? 'local' : 'server';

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
      useSyncStore.getState().bindUser(user?.id ?? null);
      if (user) void hydrateSettingsFromServer();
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
      const data = (await res.json().catch(() => ({}))) as {
        user?: AuthUser;
        token?: string;
        error?: string;
        code?: string;
      };

      if (res.ok && data.user) {
        await syncLocalAccountCredentials(data.user, password);
        set({ user: data.user, token: data.token ?? null, mode: 'server', checked: true, loading: false, error: null });
        useSyncStore.getState().bindUser(data.user.id);
        void hydrateSettingsFromServer();
        return true;
      }

      if (data.code === 'ACCOUNT_NOT_FOUND' || res.status === 404) {
        const localCheck = await verifyLocalAccount(email, password);
        if (localCheck.exists) {
          if (!localCheck.matched || !localCheck.account) {
            set({ loading: false, error: 'Senha incorreta para esta conta.' });
            return false;
          }
          // Restore verified account onto server (e.g. after server restart or prior local registration)
          try {
            const regRes = await fetch('/api/auth/register', {
              method: 'POST',
              credentials: 'include',
              headers: buildHeaders(null, true),
              body: JSON.stringify({
                name: localCheck.account.name,
                email: localCheck.account.email,
                password,
              }),
            });
            const regData = (await regRes.json().catch(() => ({}))) as {
              user?: AuthUser;
              token?: string;
              error?: string;
            };
            if (regRes.ok && regData.user) {
              await syncLocalAccountCredentials(regData.user, password);
              set({ user: regData.user, token: regData.token ?? null, mode: 'server', checked: true, loading: false, error: null });
              useSyncStore.getState().bindUser(regData.user.id);
              void hydrateSettingsFromServer();
              return true;
            }
            if (regRes.status === 409) {
              set({ loading: false, error: 'Senha incorreta para esta conta.' });
              return false;
            }
          } catch {
            // Fall through to verified local session below
          }

          try {
            const localSession = await loginLocalAccount(email, password);
            set({
              user: localSession.user,
              token: localSession.token,
              mode: 'local',
              checked: true,
              loading: false,
              error: null,
            });
            return true;
          } catch {
            // Fall through to server error message
          }
        }
      }

      set({ loading: false, error: data.error || 'Não foi possível entrar. Verifique seus dados.' });
      return false;
    } catch {
      const localCheck = await verifyLocalAccount(email, password);
      if (localCheck.exists) {
        if (localCheck.matched) {
          try {
            const localSession = await loginLocalAccount(email, password);
            set({
              user: localSession.user,
              token: localSession.token,
              mode: 'local',
              checked: true,
              loading: false,
              error: null,
            });
            return true;
          } catch { /* fall through */ }
        } else {
          set({ loading: false, error: 'Senha incorreta para esta conta.' });
          return false;
        }
      }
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
      await syncLocalAccountCredentials(data.user, password);
      set({ user: data.user, token: data.token ?? null, mode: 'server', checked: true, loading: false, error: null });
      useSyncStore.getState().bindUser(data.user.id);
      void hydrateSettingsFromServer();
      return true;
    } catch {
      set({ loading: false, error: 'Falha de conexão com o servidor de autenticação.' });
      return false;
    }
  },

  requestPasswordReset: async (email) => {
    set({ loading: true, error: null });

    if (get().mode === 'local') {
      try {
        const res = await requestLocalPasswordReset(email);
        set({ loading: false, error: null });
        return {
          ok: true,
          expiresInMinutes: res.expiresInMinutes,
          delivery: 'device',
          verificationCode: res.verificationCode,
        };
      } catch (err) {
        set({
          loading: false,
          error: err instanceof LocalAuthError ? err.message : 'Não foi possível iniciar a recuperação de senha.',
        });
        return { ok: false };
      }
    }

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(null, true),
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        expiresInMinutes?: number;
        delivery?: 'email' | 'device';
        verificationCode?: string;
        code?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        set({ loading: false, error: null });
        return {
          ok: true,
          expiresInMinutes: data.expiresInMinutes,
          delivery: data.delivery ?? 'device',
          verificationCode: data.verificationCode,
        };
      }

      if (data.code === 'ACCOUNT_NOT_FOUND' || res.status === 404) {
        try {
          const localRes = await requestLocalPasswordReset(email);
          set({ loading: false, error: null });
          return {
            ok: true,
            expiresInMinutes: localRes.expiresInMinutes,
            delivery: 'device',
            verificationCode: localRes.verificationCode,
          };
        } catch {
          // Fall through to server error message
        }
      }

      set({ loading: false, error: data.error || 'Não foi possível gerar o código de recuperação.' });
      return { ok: false };
    } catch {
      try {
        const localRes = await requestLocalPasswordReset(email);
        set({ loading: false, error: null });
        return {
          ok: true,
          expiresInMinutes: localRes.expiresInMinutes,
          delivery: 'device',
          verificationCode: localRes.verificationCode,
        };
      } catch {
        set({ loading: false, error: 'Falha de conexão com o servidor de autenticação.' });
        return { ok: false };
      }
    }
  },

  resetPassword: async (email, code, newPassword) => {
    set({ loading: true, error: null });

    if (get().mode === 'local') {
      try {
        await resetLocalPassword(email, code, newPassword);
        set({ loading: false, error: null });
        return true;
      } catch (err) {
        set({
          loading: false,
          error: err instanceof LocalAuthError ? err.message : 'Não foi possível redefinir a senha.',
        });
        return false;
      }
    }

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(null, true),
        body: JSON.stringify({ email, code, newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        await updateLocalPassword(email, newPassword);
        set({ loading: false, error: null });
        return true;
      }

      // If reset was initiated locally (e.g. account mirrored only on device), try local reset
      try {
        await resetLocalPassword(email, code, newPassword);
        set({ loading: false, error: null });
        return true;
      } catch {
        // Prefer server message below
      }

      set({ loading: false, error: data.error || 'Não foi possível redefinir a senha.' });
      return false;
    } catch {
      try {
        await resetLocalPassword(email, code, newPassword);
        set({ loading: false, error: null });
        return true;
      } catch (err) {
        set({
          loading: false,
          error: err instanceof LocalAuthError ? err.message : 'Falha de conexão com o servidor de autenticação.',
        });
        return false;
      }
    }
  },

  logout: async () => {
    clearLocalSession();
    if (get().mode === 'local') {
      set({ user: null, token: null, mode: initialMode, error: null });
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
    set({ user: null, token: null, mode: initialMode, error: null });
    useSyncStore.getState().bindUser(null);
  },
}));
