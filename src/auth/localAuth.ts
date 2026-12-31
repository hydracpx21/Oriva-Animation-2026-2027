import type { AuthUser } from '../store/authStore';

/**
 * On-device account store used both by the packaged APK and as a resilient
 * device backup across server restarts. Passwords are NEVER stored in plain
 * text — only PBKDF2-SHA256 hashes (210,000 iterations, random 16-byte salt).
 * Accounts are mirrored to both localStorage and IndexedDB so clearing one or
 * restarting the server never loses registered accounts on this device.
 */

const ACCOUNTS_KEY = 'prism.localAccounts.v1';
const LEGACY_ACCOUNTS_KEY = 'orvia.localAccounts.v1';
const SESSION_KEY = 'prism.localSession.v1';
const LEGACY_SESSION_KEY = 'orvia.localSession.v1';
const RESETS_KEY = 'prism.localResets.v1';
const IDB_NAME = 'prism-auth-v1';
const IDB_STORE = 'accounts';
const PBKDF2_ITERATIONS = 210_000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const RESET_TTL_MS = 1000 * 60 * 15;
const RESET_MAX_ATTEMPTS = 5;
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
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore quota or restricted storage */ }
}

function isValidLocalAccount(item: unknown): item is LocalAccount {
  if (!item || typeof item !== 'object') return false;
  const a = item as Partial<LocalAccount>;
  return (
    typeof a.id === 'string' &&
    typeof a.name === 'string' &&
    typeof a.email === 'string' &&
    typeof a.salt === 'string' &&
    typeof a.passwordHash === 'string'
  );
}

function readLocalStorageAccounts(): LocalAccount[] {
  const parsed = readJson<unknown[]>(ACCOUNTS_KEY, []);
  const current = Array.isArray(parsed) ? parsed.filter(isValidLocalAccount) : [];
  if (current.length > 0) return current;
  const legacyParsed = readJson<unknown[]>(LEGACY_ACCOUNTS_KEY, []);
  return Array.isArray(legacyParsed) ? legacyParsed.filter(isValidLocalAccount) : [];
}

function openAuthIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'email' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbAccounts(): Promise<LocalAccount[]> {
  const db = await openAuthIdb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result.filter(isValidLocalAccount) : [];
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  });
}

async function writeIdbAccount(account: LocalAccount): Promise<void> {
  const db = await openAuthIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(account);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  });
}

function mergeAccounts(primary: LocalAccount[], secondary: LocalAccount[]): LocalAccount[] {
  const byEmail = new Map<string, LocalAccount>();
  for (const acc of secondary) {
    byEmail.set(normalizeEmail(acc.email), { ...acc, email: normalizeEmail(acc.email) });
  }
  for (const acc of primary) {
    byEmail.set(normalizeEmail(acc.email), { ...acc, email: normalizeEmail(acc.email) });
  }
  return Array.from(byEmail.values()).slice(0, MAX_ACCOUNTS);
}

async function readAllAccounts(): Promise<LocalAccount[]> {
  const ls = readLocalStorageAccounts();
  const idb = await readIdbAccounts();
  const merged = mergeAccounts(ls, idb);
  if (merged.length > ls.length) {
    writeJson(ACCOUNTS_KEY, merged);
  }
  return merged;
}

async function saveAccount(account: LocalAccount): Promise<void> {
  const existing = await readAllAccounts();
  const cleanEmail = normalizeEmail(account.email);
  const normalized: LocalAccount = { ...account, email: cleanEmail };
  const next = existing.filter((a) => normalizeEmail(a.email) !== cleanEmail);
  next.push(normalized);
  writeJson(ACCOUNTS_KEY, next.slice(-MAX_ACCOUNTS));
  await writeIdbAccount(normalized);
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
  const session = readJson<LocalSession | null>(SESSION_KEY, null)
    ?? readJson<LocalSession | null>(LEGACY_SESSION_KEY, null);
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
  const account = readLocalStorageAccounts().find((a) => a.id === session.userId);
  if (!account) {
    clearLocalSession();
    return null;
  }
  return { user: toPublicUser(account), token: session.token };
}

export function clearLocalSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch { /* ignore */ }
}

/**
 * Mirrors an authenticated server account locally using PBKDF2-SHA256 so the
 * account can be securely verified and restored if the server restarts.
 */
export async function syncLocalAccountCredentials(user: AuthUser, password: string): Promise<void> {
  if (!isLocalAuthSupported() || !password) return;
  try {
    const cleanEmail = normalizeEmail(user.email);
    if (!isValidEmail(cleanEmail)) return;
    const salt = randomHex(16);
    const passwordHash = await derivePasswordHash(password, salt, PBKDF2_ITERATIONS);
    const account: LocalAccount = {
      id: user.id,
      name: user.name.trim() || 'Criador',
      email: cleanEmail,
      createdAt: user.createdAt || Date.now(),
      salt,
      passwordHash,
      iterations: PBKDF2_ITERATIONS,
    };
    await saveAccount(account);
  } catch {
    // Non-fatal backup sync
  }
}

export async function verifyLocalAccount(
  email: string,
  password: string,
): Promise<{ exists: boolean; matched: boolean; account: AuthUser | null }> {
  if (!isLocalAuthSupported()) {
    return { exists: false, matched: false, account: null };
  }
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail) || password.length === 0 || password.length > 128) {
    return { exists: false, matched: false, account: null };
  }
  const accounts = await readAllAccounts();
  const account = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
  if (!account) {
    return { exists: false, matched: false, account: null };
  }
  const candidate = await derivePasswordHash(password, account.salt, account.iterations || PBKDF2_ITERATIONS);
  const matched = constantTimeEqualHex(candidate, account.passwordHash);
  return {
    exists: true,
    matched,
    account: matched ? toPublicUser(account) : null,
  };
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

  const accounts = await readAllAccounts();
  if (accounts.some((a) => normalizeEmail(a.email) === cleanEmail)) {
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
  await saveAccount(account);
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

  const accounts = await readAllAccounts();
  const account = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
  if (!account) {
    throw new LocalAuthError('Nenhuma conta encontrada com este e-mail neste dispositivo.');
  }

  const candidate = await derivePasswordHash(password, account.salt, account.iterations || PBKDF2_ITERATIONS);
  if (!constantTimeEqualHex(candidate, account.passwordHash)) {
    throw new LocalAuthError('Senha incorreta para esta conta.');
  }
  return { user: toPublicUser(account), token: createSession(account.id) };
}

interface LocalResetRecord {
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(buf));
}

function generateSixDigitCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function readLocalResets(): LocalResetRecord[] {
  const now = Date.now();
  const parsed = readJson<unknown[]>(RESETS_KEY, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (r): r is LocalResetRecord =>
      Boolean(r) &&
      typeof (r as LocalResetRecord).email === 'string' &&
      typeof (r as LocalResetRecord).codeHash === 'string' &&
      typeof (r as LocalResetRecord).expiresAt === 'number' &&
      (r as LocalResetRecord).expiresAt > now,
  );
}

export async function requestLocalPasswordReset(
  email: string,
): Promise<{ verificationCode: string; expiresInMinutes: number }> {
  if (!isLocalAuthSupported()) {
    throw new LocalAuthError('Este dispositivo não oferece armazenamento seguro para contas.');
  }
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail)) {
    throw new LocalAuthError('Informe um endereço de e-mail válido.');
  }
  const accounts = await readAllAccounts();
  const exists = accounts.some((a) => normalizeEmail(a.email) === cleanEmail);
  if (!exists) {
    throw new LocalAuthError('Nenhuma conta encontrada com este e-mail neste dispositivo.');
  }
  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`${cleanEmail}:${code}`);
  const resets = readLocalResets().filter((r) => r.email !== cleanEmail);
  resets.push({
    email: cleanEmail,
    codeHash,
    expiresAt: Date.now() + RESET_TTL_MS,
    attempts: 0,
  });
  writeJson(RESETS_KEY, resets);
  return { verificationCode: code, expiresInMinutes: Math.round(RESET_TTL_MS / 60_000) };
}

export async function resetLocalPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<AuthUser> {
  if (!isLocalAuthSupported()) {
    throw new LocalAuthError('Este dispositivo não oferece armazenamento seguro para contas.');
  }
  const cleanEmail = normalizeEmail(email);
  const cleanCode = code.replace(/\D/g, '');
  if (!isValidEmail(cleanEmail)) {
    throw new LocalAuthError('Informe um endereço de e-mail válido.');
  }
  if (cleanCode.length !== 6) {
    throw new LocalAuthError('Digite o código de verificação de 6 dígitos.');
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    throw new LocalAuthError('A nova senha deve ter pelo menos 6 caracteres.');
  }

  const resets = readLocalResets();
  const idx = resets.findIndex((r) => r.email === cleanEmail);
  if (idx === -1) {
    throw new LocalAuthError('Código expirado ou inválido. Solicite um novo código.');
  }

  const candidateHash = await sha256Hex(`${cleanEmail}:${cleanCode}`);
  if (!constantTimeEqualHex(resets[idx].codeHash, candidateHash)) {
    const nextAttempts = resets[idx].attempts + 1;
    if (nextAttempts >= RESET_MAX_ATTEMPTS) {
      resets.splice(idx, 1);
      writeJson(RESETS_KEY, resets);
      throw new LocalAuthError('Limite de tentativas excedido. Solicite um novo código.');
    }
    resets[idx] = { ...resets[idx], attempts: nextAttempts };
    writeJson(RESETS_KEY, resets);
    throw new LocalAuthError('Código de verificação incorreto.');
  }

  const accounts = await readAllAccounts();
  const account = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
  if (!account) {
    resets.splice(idx, 1);
    writeJson(RESETS_KEY, resets);
    throw new LocalAuthError('Conta não encontrada neste dispositivo.');
  }

  const salt = randomHex(16);
  const passwordHash = await derivePasswordHash(newPassword, salt, PBKDF2_ITERATIONS);
  const updated: LocalAccount = {
    ...account,
    salt,
    passwordHash,
    iterations: PBKDF2_ITERATIONS,
  };
  await saveAccount(updated);
  resets.splice(idx, 1);
  writeJson(RESETS_KEY, resets);
  clearLocalSession();
  return toPublicUser(updated);
}

export async function updateLocalPassword(email: string, newPassword: string): Promise<void> {
  if (!isLocalAuthSupported() || !newPassword) return;
  try {
    const cleanEmail = normalizeEmail(email);
    const accounts = await readAllAccounts();
    const account = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
    if (!account) return;
    const salt = randomHex(16);
    const passwordHash = await derivePasswordHash(newPassword, salt, PBKDF2_ITERATIONS);
    await saveAccount({
      ...account,
      salt,
      passwordHash,
      iterations: PBKDF2_ITERATIONS,
    });
  } catch {
    // Non-fatal mirror sync
  }
}
