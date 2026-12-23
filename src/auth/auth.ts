/**
 * Local-first accounts. Passwords never leave this browser and are stored as
 * PBKDF2-SHA-256 verifiers; sessions are random tokens whose SHA-256 digest is
 * checked on restore. This is real credential validation for a client-only app,
 * not a claim of server-side identity.
 */

const ACCOUNTS_KEY = 'over_studio_accounts_v1';
const SESSION_KEY = 'over_studio_session_v1';
const ITERATIONS = 210_000;

export interface Account {
  id: string;
  name: string;
  email: string;
  createdAt: number;
  lastLoginAt: number;
}

interface StoredAccount extends Account {
  salt: string;
  verifier: string;
  iterations: number;
  tokenHash: string;
  failedAttempts: number;
  lockedUntil: number;
}

export interface Session {
  token: string;
  accountId: string;
  expiresAt: number;
  remember: boolean;
}

export class AuthError extends Error {
  code: 'validation' | 'exists' | 'credentials' | 'locked' | 'crypto' | 'storage';
  constructor(code: AuthError['code'], message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
};

const base64ToBytes = (value: string): Uint8Array => {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

const randomBytes = (length: number): Uint8Array => crypto.getRandomValues(new Uint8Array(length));

async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToBase64(new Uint8Array(hash));
}

async function deriveVerifier(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return bytesToBase64(new Uint8Array(bits));
}

function equalBytes(a: string, b: string): boolean {
  const left = base64ToBytes(a);
  const right = base64ToBytes(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

function readAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAccounts(accounts: StoredAccount[]): void {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    throw new AuthError('storage', 'Não foi possível salvar a conta neste navegador.');
  }
}

function publicAccount(stored: StoredAccount): Account {
  return {
    id: stored.id,
    name: stored.name,
    email: stored.email,
    createdAt: stored.createdAt,
    lastLoginAt: stored.lastLoginAt,
  };
}

function assertCrypto(): void {
  if (!globalThis.crypto?.subtle) {
    throw new AuthError(
      'crypto',
      'Este navegador não oferece criptografia segura. Abra o app em HTTPS ou localhost.',
    );
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateRegistration(name: string, email: string, password: string): void {
  if (name.trim().length < 2) throw new AuthError('validation', 'Informe um nome com pelo menos 2 caracteres.');
  if (name.trim().length > 48) throw new AuthError('validation', 'O nome deve ter no máximo 48 caracteres.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))) {
    throw new AuthError('validation', 'Informe um e-mail válido.');
  }
  if (password.length < 8) throw new AuthError('validation', 'A senha precisa ter pelo menos 8 caracteres.');
  if (password.length > 128) throw new AuthError('validation', 'A senha deve ter no máximo 128 caracteres.');
}

export function accountCount(): number {
  return readAccounts().length;
}

function clearSessions(): void {
  try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

async function createSession(account: StoredAccount, remember: boolean): Promise<Session> {
  const token = bytesToBase64(randomBytes(32));
  const tokenHash = await digest(token);
  const accounts = readAccounts();
  const index = accounts.findIndex((a) => a.id === account.id);
  if (index < 0) throw new AuthError('credentials', 'Conta não encontrada.');
  accounts[index] = { ...accounts[index], tokenHash, lastLoginAt: Date.now() };
  writeAccounts(accounts);
  const session: Session = {
    token,
    accountId: account.id,
    expiresAt: Date.now() + (remember ? 30 : 1) * 24 * 60 * 60 * 1000,
    remember,
  };
  clearSessions();
  try {
    (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    throw new AuthError('storage', 'Não foi possível iniciar a sessão neste navegador.');
  }
  return session;
}

export async function register(name: string, email: string, password: string, remember = true): Promise<Account> {
  assertCrypto();
  validateRegistration(name, email, password);
  const normalized = normalizeEmail(email);
  const accounts = readAccounts();
  if (accounts.some((a) => a.email === normalized)) {
    throw new AuthError('exists', 'Já existe uma conta com este e-mail neste navegador.');
  }
  const salt = randomBytes(16);
  const verifier = await deriveVerifier(password, salt, ITERATIONS);
  const stored: StoredAccount = {
    id: `acc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim().replace(/\s+/g, ' '),
    email: normalized,
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
    salt: bytesToBase64(salt),
    verifier,
    iterations: ITERATIONS,
    tokenHash: '',
    failedAttempts: 0,
    lockedUntil: 0,
  };
  accounts.push(stored);
  writeAccounts(accounts);
  await createSession(stored, remember);
  return publicAccount(stored);
}

export async function login(email: string, password: string, remember = true): Promise<Account> {
  assertCrypto();
  const normalized = normalizeEmail(email);
  if (!normalized || !password) throw new AuthError('validation', 'Preencha e-mail e senha.');
  const accounts = readAccounts();
  const index = accounts.findIndex((a) => a.email === normalized);
  // Keep timing similar for unknown accounts so the form does not reveal existence.
  if (index < 0) {
    await deriveVerifier(password, randomBytes(16), ITERATIONS);
    throw new AuthError('credentials', 'E-mail ou senha incorretos.');
  }
  const stored = accounts[index];
  if (stored.lockedUntil > Date.now()) {
    const seconds = Math.ceil((stored.lockedUntil - Date.now()) / 1000);
    throw new AuthError('locked', `Muitas tentativas. Aguarde ${seconds}s e tente novamente.`);
  }
  const verifier = await deriveVerifier(password, base64ToBytes(stored.salt), stored.iterations);
  if (!equalBytes(verifier, stored.verifier)) {
    const failedAttempts = stored.failedAttempts + 1;
    const lockedUntil = failedAttempts >= 5 ? Date.now() + 60_000 : 0;
    accounts[index] = {
      ...stored,
      failedAttempts: lockedUntil ? 0 : failedAttempts,
      lockedUntil,
    };
    writeAccounts(accounts);
    if (lockedUntil) throw new AuthError('locked', 'Muitas tentativas. Aguarde 60 segundos.');
    throw new AuthError('credentials', 'E-mail ou senha incorretos.');
  }
  accounts[index] = { ...stored, failedAttempts: 0, lockedUntil: 0 };
  writeAccounts(accounts);
  await createSession(accounts[index], remember);
  return publicAccount(accounts[index]);
}

export async function restoreSession(): Promise<Account | null> {
  try {
    const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    if (!session?.token || !session.accountId || session.expiresAt <= Date.now()) {
      clearSessions();
      return null;
    }
    const stored = readAccounts().find((a) => a.id === session.accountId);
    if (!stored) { clearSessions(); return null; }
    const tokenHash = await digest(session.token);
    if (!stored.tokenHash || !equalBytes(tokenHash, stored.tokenHash)) {
      clearSessions();
      return null;
    }
    return publicAccount(stored);
  } catch {
    return null;
  }
}

export function logout(): void {
  clearSessions();
}
