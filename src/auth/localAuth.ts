import type { AuthUser } from '../store/authStore';

/**
 * On-device account backend used by the packaged APK, where no HTTP server is
 * available. Passwords are stored as PBKDF2-SHA256 hashes (never plain text) and
 * sessions are persisted in localStorage, which the Android WebView keeps across
 * app restarts.
 */

const ACCOUNTS_KEY = 'orvia.localAccounts.v1';
const SESSION_KEY = 'orvia.localSession.v1';
const PBKDF2_ITERATIONS = 210_000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const MAX_ACCOUNTS = 50;

interface LocalAccount extends AuthUser {
  salt: string;
  passwordHash: string;
  iterations: number;
}

interface LocalSession {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export class LocalAuthError extends Error {}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function readAccounts(): LocalAccount[] {
  const parsed = readJson<LocalAccount[]>(ACCOUNTS_KEY, []);
  return Array.isArray(parsed)
    ? parsed.filter((a) => a && typeof a.email === 'string' && typeof a.passwordHash === 'string')
    : [];
}

function writeAccounts(accounts: LocalAccount[]): void {
  writeJson(ACCOUNTS_KEY, accounts);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function isLocalAuthSupported(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined' && typeof localStorage !== 'undefined';
}

async function derivePasswordHash(password: string, saltHex: string, iterations: number): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return email.length >= 5 && email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function toPublicUser(account: LocalAccount): AuthUser {
  return { id: account.id, name: account.name, email: account.email, createdAt: account.createdAt };
}

function createSession(userId: string): string {
  const token = `${randomHex(24)}${randomHex(8)}`;
  const now = Date.now();
  const session: LocalSession = { token, userId, createdAt: now, expiresAt: now + SESSION_TTL_MS };
  writeJson(SESSION_KEY, session);
  return token;
}

function readSession(): LocalSession | null {
  const session = readJson<LocalSession | null>(SESSION_KEY, null);
  if (!session || typeof session.token !== 'string' || typeof session.userId !== 'string') return null;
  if (typeof session.expiresAt !== 'number' || session.expiresAt <= Date.now()) {
    clearLocalSession();
    return null;
  }
  return session;
}

export function getLocalSession(): { user: AuthUser; token: string } | null {
  if (!isLocalAuthSupported()) return null;
  const session = readSession();
  if (!session) return null;
  const account = readAccounts().find((a) => a.id === session.userId);
  if (!account) {
    clearLocalSession();
    return null;
  }
  return { user: toPublicUser(account), token: session.token };
}

export function clearLocalSession(): void {
  try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

export async function registerLocalAccount(
  name: string,
  email: string,
  password: string,
): Promise<{ user: AuthUser; token: string }> {
  if (!isLocalAuthSupported()) {
    throw new LocalAuthError('Este dispositivo não oferece armazenamento seguro para contas.');
  }
  const cleanName = name.trim();
  const cleanEmail = normalizeEmail(email);
  if (cleanName.length < 2 || cleanName.length > 64) {
    throw new LocalAuthError('Informe um nome com entre 2 e 64 caracteres.');
  }
  if (!isValidEmail(cleanEmail)) {
    throw new LocalAuthError('Informe um endereço de e-mail válido.');
  }
  if (password.length < 6 || password.length > 128) {
    throw new LocalAuthError('A senha deve ter pelo menos 6 caracteres.');
  }

  const accounts = readAccounts();
  if (accounts.some((a) => a.email === cleanEmail)) {
    throw new LocalAuthError('Já existe uma conta cadastrada com este e-mail neste dispositivo.');
  }
  if (accounts.length >= MAX_ACCOUNTS) {
    throw new LocalAuthError('Limite de contas deste dispositivo atingido.');
  }

  const salt = randomHex(16);
  const passwordHash = await derivePasswordHash(password, salt, PBKDF2_ITERATIONS);
  const account: LocalAccount = {
    id: `usr_${randomHex(10)}`,
    name: cleanName,
    email: cleanEmail,
    createdAt: Date.now(),
    salt,
    passwordHash,
    iterations: PBKDF2_ITERATIONS,
  };
  writeAccounts([...accounts, account]);
  return { user: toPublicUser(account), token: createSession(account.id) };
}

export async function loginLocalAccount(
  email: string,
  password: string,
): Promise<{ user: AuthUser; token: string }> {
  if (!isLocalAuthSupported()) {
    throw new LocalAuthError('Este dispositivo não oferece armazenamento seguro para contas.');
  }
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail) || password.length === 0 || password.length > 128) {
    throw new LocalAuthError('Informe seu e-mail e senha corretamente.');
  }

  const accounts = readAccounts();
  const account = accounts.find((a) => a.email === cleanEmail);
  if (!account) throw new LocalAuthError('E-mail ou senha incorretos.');

  const candidate = await derivePasswordHash(password, account.salt, account.iterations || PBKDF2_ITERATIONS);
  if (!constantTimeEqualHex(candidate, account.passwordHash)) {
    throw new LocalAuthError('E-mail ou senha incorretos.');
  }
  return { user: toPublicUser(account), token: createSession(account.id) };
}
