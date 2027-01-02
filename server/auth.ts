import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: number;
}

interface StoredUser extends PublicUser {
  passwordHash: string;
}

interface UserStoreFile {
  users: StoredUser[];
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

interface SessionStoreFile {
  sessions: StoredSession[];
}

interface StoredPasswordReset {
  email: string;
  userId: string;
  codeHash: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
}

interface PasswordResetStoreFile {
  resets: StoredPasswordReset[];
}

const COOKIE_NAME = 'prism_session';
const LEGACY_COOKIE_NAME = 'orvia_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const SESSION_REFRESH_WINDOW_MS = 1000 * 60 * 60 * 24 * 15; // refresh cookie when < 15 days left
const RESET_TTL_MS = 1000 * 60 * 15; // 15 minutes
const RESET_MAX_ATTEMPTS = 5;
const DATA_DIR = path.resolve(process.env['DATA_DIR']?.trim() || path.join(process.cwd(), 'data'));
const USERS_FILE = path.resolve(DATA_DIR, 'auth-users.json');
const SESSIONS_FILE = path.resolve(DATA_DIR, 'auth-sessions.json');
const RESETS_FILE = path.resolve(DATA_DIR, 'auth-resets.json');

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, max = 25, windowMs = 60_000): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= max) return false;
  cur.count += 1;
  return true;
}

function assertInsideDataDir(target: string): void {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
}

function readJsonAtomic<T>(filePath: string, fallback: T): T {
  assertInsideDataDir(filePath);
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, prefix: string, data: unknown): void {
  assertInsideDataDir(filePath);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = path.resolve(DATA_DIR, `${prefix}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  assertInsideDataDir(tmpFile);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    throw err;
  }
}

function readUsers(): StoredUser[] {
  const parsed = readJsonAtomic<Partial<UserStoreFile>>(USERS_FILE, {});
  return Array.isArray(parsed.users) ? parsed.users : [];
}

function writeUsers(users: StoredUser[]): void {
  writeJsonAtomic(USERS_FILE, 'auth-users', { users });
}

function readSessions(): StoredSession[] {
  const now = Date.now();
  const parsed = readJsonAtomic<Partial<SessionStoreFile>>(SESSIONS_FILE, {});
  if (!Array.isArray(parsed.sessions)) return [];
  return parsed.sessions.filter(
    (s) => s && typeof s.tokenHash === 'string' && typeof s.userId === 'string' && typeof s.expiresAt === 'number' && s.expiresAt > now,
  );
}

function writeSessions(sessions: StoredSession[]): void {
  const now = Date.now();
  const active = sessions.filter((s) => s.expiresAt > now);
  writeJsonAtomic(SESSIONS_FILE, 'auth-sessions', { sessions: active });
}

function readResets(): StoredPasswordReset[] {
  const now = Date.now();
  const parsed = readJsonAtomic<Partial<PasswordResetStoreFile>>(RESETS_FILE, {});
  if (!Array.isArray(parsed.resets)) return [];
  return parsed.resets.filter(
    (r) =>
      r &&
      typeof r.email === 'string' &&
      typeof r.userId === 'string' &&
      typeof r.codeHash === 'string' &&
      typeof r.expiresAt === 'number' &&
      r.expiresAt > now,
  );
}

function writeResets(resets: StoredPasswordReset[]): void {
  const now = Date.now();
  const active = resets.filter((r) => r.expiresAt > now && r.attempts < RESET_MAX_ATTEMPTS);
  writeJsonAtomic(RESETS_FILE, 'auth-resets', { resets: active });
}

function revokeUserSessions(userId: string): void {
  const sessions = readSessions();
  const next = sessions.filter((s) => s.userId !== userId);
  if (next.length !== sessions.length) {
    writeSessions(next);
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const key = Buffer.from(keyHex, 'hex');
    if (derived.length !== key.length) return false;
    return crypto.timingSafeEqual(derived, key);
  } catch {
    return false;
  }
}

function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const sessions = readSessions();
  sessions.push({
    tokenHash: hashToken(token),
    userId,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  writeSessions(sessions);
  return token;
}

function lookupSession(token: string | null | undefined): { session: StoredSession; index: number; sessions: StoredSession[] } | null {
  if (!token || typeof token !== 'string' || token.length < 16) return null;
  const targetHash = hashToken(token);
  const sessions = readSessions();
  for (let i = 0; i < sessions.length; i++) {
    if (timingSafeHexEqual(sessions[i].tokenHash, targetHash)) {
      return { session: sessions[i], index: i, sessions };
    }
  }
  return null;
}

function revokeSession(token: string | null | undefined): void {
  if (!token || typeof token !== 'string') return;
  const targetHash = hashToken(token);
  const sessions = readSessions();
  const next = sessions.filter((s) => !timingSafeHexEqual(s.tokenHash, targetHash));
  if (next.length !== sessions.length) {
    writeSessions(next);
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function shouldUseCrossSiteSecureCookie(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  if (req.secure || proto === 'https') return true;
  const origin = String(req.headers.origin ?? '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim().toLowerCase();
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?$/.test(host);
  return !isLocalHost;
}

function isValidCsrfOrigin(req: Request): boolean {
  const reqWith = req.headers['x-requested-with'];
  if (reqWith === 'Prism' || reqWith === 'Orvia') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
    if (!forwardedHost) return false;
    return parsed.host.toLowerCase() === forwardedHost.toLowerCase();
  } catch {
    return false;
  }
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (shouldUseCrossSiteSecureCookie(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (shouldUseCrossSiteSecureCookie(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME] ?? cookies[LEGACY_COOKIE_NAME] ?? null;
}

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return email.length >= 5 && email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function getAuthenticatedUser(req: Request): PublicUser | null {
  const token = extractToken(req);
  const match = lookupSession(token);
  if (!match) return null;
  const users = readUsers();
  const user = users.find((u) => u.id === match.session.userId);
  return user ? toPublicUser(user) : null;
}

export function createAuthRouter(): Router {
  const router = express.Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/me', (req: Request, res: Response) => {
    const token = extractToken(req);
    const match = lookupSession(token);
    if (!match || !token) {
      res.json({ user: null });
      return;
    }
    const users = readUsers();
    const user = users.find((u) => u.id === match.session.userId);
    if (!user) {
      revokeSession(token);
      clearSessionCookie(req, res);
      res.json({ user: null });
      return;
    }
    // Sliding session renewal so active users remain logged in across restarts/reloads.
    if (match.session.expiresAt - Date.now() < SESSION_REFRESH_WINDOW_MS) {
      match.sessions[match.index] = {
        ...match.session,
        expiresAt: Date.now() + SESSION_TTL_MS,
      };
      writeSessions(match.sessions);
      setSessionCookie(req, res, token);
    }
    res.json({ user: toPublicUser(user) });
  });

  router.post('/register', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
    const clientKey = `reg:${req.ip || 'local'}`;
    if (!checkRateLimit(clientKey, 20, 60_000)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um instante e tente novamente.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 64) {
      res.status(400).json({ error: 'Informe um nome com entre 2 e 64 caracteres.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
      return;
    }

    const users = readUsers();
    if (users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'Já existe uma conta cadastrada com este e-mail.' });
      return;
    }

    const newUser: StoredUser = {
      id: `usr_${crypto.randomBytes(10).toString('hex')}`,
      name,
      email,
      passwordHash: hashPassword(password),
      createdAt: Date.now(),
    };
    users.push(newUser);
    writeUsers(users);

    const token = createSession(newUser.id);
    setSessionCookie(req, res, token);
    res.status(201).json({ user: toPublicUser(newUser), token });
  });

  router.post('/login', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientKey = `login:${req.ip || 'local'}:${email}`;
    if (!checkRateLimit(clientKey, 20, 60_000)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um instante e tente novamente.' });
      return;
    }

    if (!isValidEmail(email) || password.length === 0 || password.length > 128) {
      res.status(400).json({ error: 'Informe seu e-mail e senha corretamente.' });
      return;
    }

    const users = readUsers();
    const user = users.find((u) => u.email === email);
    if (!user) {
      res.status(401).json({
        error: 'Nenhuma conta encontrada com este e-mail. Verifique o endereço ou crie uma nova conta.',
        code: 'ACCOUNT_NOT_FOUND',
      });
      return;
    }
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({
        error: 'Senha incorreta para esta conta.',
        code: 'INVALID_PASSWORD',
      });
      return;
    }

    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    res.json({ user: toPublicUser(user), token });
  });

  router.post('/forgot-password', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
    const clientKey = `forgot:${req.ip || 'local'}`;
    if (!checkRateLimit(clientKey, 12, 60_000)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um instante e tente novamente.' });
      return;
    }

    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }

    const users = readUsers();
    const user = users.find((u) => u.email === email);
    if (!user) {
      res.status(404).json({
        error: 'Nenhuma conta encontrada com este e-mail.',
        code: 'ACCOUNT_NOT_FOUND',
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const now = Date.now();
    const resets = readResets().filter((r) => r.email !== email);
    resets.push({
      email,
      userId: user.id,
      codeHash: hashToken(`${email}:${code}`),
      createdAt: now,
      expiresAt: now + RESET_TTL_MS,
      attempts: 0,
    });
    writeResets(resets);

    const hasSmtp = Boolean(process.env['SMTP_HOST']);
    res.json({
      ok: true,
      expiresInMinutes: Math.round(RESET_TTL_MS / 60_000),
      delivery: hasSmtp ? 'email' : 'device',
      ...(hasSmtp ? {} : { verificationCode: code }),
    });
  });

  router.post('/reset-password', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
    const clientKey = `reset:${req.ip || 'local'}`;
    if (!checkRateLimit(clientKey, 15, 60_000)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um instante e tente novamente.' });
      return;
    }

    const email = normalizeEmail(req.body?.email);
    const code = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '') : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
      return;
    }
    if (code.length !== 6) {
      res.status(400).json({ error: 'Digite o código de verificação de 6 dígitos.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres.' });
      return;
    }

    const resets = readResets();
    const idx = resets.findIndex((r) => r.email === email);
    if (idx === -1) {
      res.status(400).json({ error: 'Código expirado ou inválido. Solicite um novo código.' });
      return;
    }

    const record = resets[idx];
    const expectedHash = hashToken(`${email}:${code}`);
    if (!timingSafeHexEqual(record.codeHash, expectedHash)) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= RESET_MAX_ATTEMPTS) {
        resets.splice(idx, 1);
        writeResets(resets);
        res.status(429).json({ error: 'Limite de tentativas excedido. Solicite um novo código.' });
        return;
      }
      resets[idx] = { ...record, attempts: nextAttempts };
      writeResets(resets);
      res.status(400).json({ error: 'Código de verificação incorreto.' });
      return;
    }

    const users = readUsers();
    const userIdx = users.findIndex((u) => u.id === record.userId && u.email === email);
    if (userIdx === -1) {
      resets.splice(idx, 1);
      writeResets(resets);
      res.status(404).json({ error: 'Conta não encontrada.' });
      return;
    }

    users[userIdx] = {
      ...users[userIdx],
      passwordHash: hashPassword(newPassword),
    };
    writeUsers(users);

    resets.splice(idx, 1);
    writeResets(resets);
    revokeUserSessions(users[userIdx].id);
    clearSessionCookie(req, res);

    res.json({ ok: true, user: toPublicUser(users[userIdx]) });
  });

  router.post('/logout', (req: Request, res: Response) => {
    if (!isValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
    revokeSession(extractToken(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  return router;
}
