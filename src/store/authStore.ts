import { create } from 'zustand';
import {
  accountCount, AuthError, login as loginWithPassword, logout as clearSession,
  register as registerAccount, restoreSession, type Account,
} from '../auth/auth';

type AuthStatus = 'booting' | 'ready';

interface AuthState {
  status: AuthStatus;
  account: Account | null;
  boot: () => Promise<void>;
  signIn: (email: string, password: string, remember: boolean) => Promise<Account>;
  signUp: (name: string, email: string, password: string, remember: boolean) => Promise<Account>;
  signOut: () => void;
}

export const hasLocalAccount = () => accountCount() > 0;

export const useAuth = create<AuthState>((set) => ({
  status: 'booting',
  account: null,

  boot: async () => {
    const account = await restoreSession();
    set({ account, status: 'ready' });
  },

  signIn: async (email, password, remember) => {
    const account = await loginWithPassword(email, password, remember);
    set({ account, status: 'ready' });
    return account;
  },

  signUp: async (name, email, password, remember) => {
    const account = await registerAccount(name, email, password, remember);
    set({ account, status: 'ready' });
    return account;
  },

  signOut: () => {
    clearSession();
    set({ account: null, status: 'ready' });
  },
}));

export { AuthError };
