import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { generateStructuredKeyCode } from './src/core/keyCodec.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'nuuge-keys.json');
let cachedSessionSecret: string | null = null;

export type KeyStatus = 'unused' | 'active' | 'suspended' | 'revoked';
export type UserStatus = 'active' | 'suspended' | 'revoked';

export interface BoundDevice {
  deviceId: string;
  deviceName: string;
  activatedAt: number;
  lastSeenAt: number;
}

export interface ActivationKeyRecord {
  id: string;
  keyCode: string;
  recipientName: string;
  recipientContact: string;
  status: KeyStatus;
  maxDevices: number;
  boundDevices: BoundDevice[];
  assignedEmail?: string | null;
  createdAt: number;
  expiresAt: number | null;
  notes: string;
}

export interface UserAccountRecord {
  id: string;
  email: string;
  fullName?: string;
  phone?: string;
  passwordHash: string;
  status: UserStatus;
  boundDeviceId: string | null;
  boundDeviceName: string | null;
  maxDevices?: number;
  allowedDevices?: BoundDevice[];
  activeKeyCode: string | null;
  createdAt: number;
  lastLoginAt: number;
}

export interface SupportContact {
  whatsapp: string;
  email: string;
  apkUrl?: string;
}

interface KeyStoreData {
  sessionSecret?: string;
  adminPasswordHash: string | null;
  supportContact: SupportContact;
  keys: ActivationKeyRecord[];
  users: UserAccountRecord[];
}

interface UserTokenPayload {
  role: 'user';
  userId: string;
  email: string;
  deviceId: string;
  exp: number;
}

interface AuthenticatedUserRequest extends Request {
  userAuth?: UserTokenPayload;
}

function assertSafeStorePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe storage path resolution');
  }
  return resolved;
}

const DEFAULT_APK_URL =
  'https://github.com/hamse9987/nuuge02/releases/latest/download/app-debug.apk';

const DEFAULT_SUPPORT_CONTACT: SupportContact = {
  whatsapp: '',
  email: '',
  apkUrl: DEFAULT_APK_URL,
};

function sanitizeApkUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 400);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Invalid URL
  }
  return '';
}

function sanitizeSupportContact(raw: Partial<SupportContact> | undefined): SupportContact {
  const rawWa = typeof raw?.whatsapp === 'string' ? raw.whatsapp.trim() : '';
  const whatsapp = rawWa.replace(/[^\d+]/g, '').slice(0, 20);
  const rawEmail = typeof raw?.email === 'string' ? raw.email.trim().toLowerCase().slice(0, 120) : '';
  const email = rawEmail && isValidEmail(rawEmail) ? rawEmail : '';
  const cleanApk = sanitizeApkUrl(raw?.apkUrl);
  const apkUrl =
    !cleanApk || cleanApk.includes('hamse9987/nuuge01/releases')
      ? DEFAULT_APK_URL
      : cleanApk;
  return { whatsapp, email, apkUrl };
}

function readStore(): KeyStoreData {
  const safePath = assertSafeStorePath(STORE_PATH);
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(safePath)) {
    const initial: KeyStoreData = {
      adminPasswordHash: null,
      supportContact: { ...DEFAULT_SUPPORT_CONTACT },
      keys: [],
      users: [],
    };
    writeStore(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(safePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<KeyStoreData>;
    const hasSupport = parsed.supportContact && typeof parsed.supportContact === 'object';
    const supportContact = hasSupport
      ? sanitizeSupportContact(parsed.supportContact)
      : { ...DEFAULT_SUPPORT_CONTACT };
    return {
      sessionSecret: typeof parsed.sessionSecret === 'string' ? parsed.sessionSecret : undefined,
      adminPasswordHash: typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : null,
      supportContact,
      keys: Array.isArray(parsed.keys) ? parsed.keys : [],
      users: Array.isArray(parsed.users) ? parsed.users : [],
    };
  } catch {
    return {
      adminPasswordHash: null,
      supportContact: { ...DEFAULT_SUPPORT_CONTACT },
      keys: [],
      users: [],
    };
  }
}

function getSessionSecret(): string {
  if (process.env.NUUGE_SESSION_SECRET && process.env.NUUGE_SESSION_SECRET.length >= 16) {
    return process.env.NUUGE_SESSION_SECRET;
  }
  if (cachedSessionSecret) return cachedSessionSecret;
  const store = readStore();
  if (store.sessionSecret && store.sessionSecret.length >= 32) {
    cachedSessionSecret = store.sessionSecret;
    return cachedSessionSecret;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  store.sessionSecret = generated;
  writeStore(store);
  cachedSessionSecret = generated;
  return generated;
}

function writeStore(data: KeyStoreData): void {
  const safePath = assertSafeStorePath(STORE_PATH);
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = assertSafeStorePath(path.join(DATA_DIR, `nuuge-keys.${process.pid}.tmp`));
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, safePath);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function verifyConstantTimeString(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(payloadObj: object): string {
  const secret = getSessionSecret();
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedToken<T extends { exp?: number }>(token: string | undefined): T | null {
  if (!token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  if (!verifyConstantTimeString(sig, expectedSig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

function signAdminToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  return { token: signToken({ role: 'admin', exp: expiresAt }), expiresAt };
}

function verifyAdminToken(token: string | undefined): boolean {
  const decoded = verifySignedToken<{ role?: string; exp?: number }>(token);
  return Boolean(decoded && decoded.role === 'admin');
}

function signUserToken(user: UserAccountRecord, deviceId: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const payload: UserTokenPayload = {
    role: 'user',
    userId: user.id,
    email: user.email,
    deviceId,
    exp: expiresAt,
  };
  return { token: signToken(payload), expiresAt };
}

function extractBearer(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!verifyAdminToken(token)) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  next();
}

function requireUser(req: AuthenticatedUserRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  const decoded = verifySignedToken<UserTokenPayload & { role?: string }>(token);
  if (!decoded || decoded.role !== 'user' || !decoded.userId || !decoded.deviceId) {
    res.status(401).json({ error: 'User sign-in required.' });
    return;
  }
  req.userAuth = decoded;
  next();
}

function generateKeyCode(validDays: number | null = null): string {
  const randomUint20 = crypto.randomBytes(4).readUInt32BE(0) & 0xfffff;
  return generateStructuredKeyCode(validDays, randomUint20);
}

function normalizeKeyCode(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

function normalizeEmail(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().slice(0, 120);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function sanitizeText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function evaluateUserActivation(store: KeyStoreData, user: UserAccountRecord) {
  if (!user.activeKeyCode) {
    return { activated: false, reason: 'Active Key required.', activation: null };
  }
  const key = store.keys.find((k) => k.keyCode === user.activeKeyCode);
  if (!key) {
    return { activated: false, reason: 'Activation key not found.', activation: null };
  }
  if (key.status === 'revoked') {
    return { activated: false, reason: 'Your Active Key has been revoked by admin.', activation: null };
  }
  if (key.status === 'suspended') {
    return { activated: false, reason: 'Your Active Key is currently suspended.', activation: null };
  }
  if (key.expiresAt !== null && key.expiresAt <= Date.now()) {
    return { activated: false, reason: 'Your Active Key has expired.', activation: null };
  }
  if (key.assignedEmail && key.assignedEmail !== user.email) {
    return { activated: false, reason: 'This key is assigned to another account.', activation: null };
  }
  return {
    activated: true,
    reason: null,
    activation: {
      keyCode: key.keyCode,
      recipientName: key.recipientName,
      status: key.status,
      expiresAt: key.expiresAt,
    },
  };
}

function normalizePhoneDigits(phone: string | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

function clampMaxDevices(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(20, Math.floor(n));
}

function getUserMaxDevices(user?: UserAccountRecord): number {
  return clampMaxDevices(user?.maxDevices ?? 1);
}

function getUserAllowedDevices(user: UserAccountRecord): BoundDevice[] {
  if (Array.isArray(user.allowedDevices) && user.allowedDevices.length > 0) {
    return user.allowedDevices;
  }
  if (user.boundDeviceId) {
    return [
      {
        deviceId: user.boundDeviceId,
        deviceName: user.boundDeviceName || 'Mobile Phone',
        activatedAt: user.createdAt,
        lastSeenAt: user.lastLoginAt || user.createdAt,
      },
    ];
  }
  return [];
}

function publicUserShape(user: UserAccountRecord, keys: ActivationKeyRecord[] = []) {
  const issuedKey = keys.find(
    (k) => k.assignedEmail === user.email && k.status !== 'revoked',
  );
  const allowedDevices = getUserAllowedDevices(user);
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName ?? '',
    phone: user.phone ?? '',
    status: user.status,
    boundDeviceId: user.boundDeviceId,
    boundDeviceName: user.boundDeviceName,
    maxDevices: getUserMaxDevices(user),
    allowedDevices,
    activeKeyCode: user.activeKeyCode,
    issuedKeyCode: issuedKey?.keyCode ?? null,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'nuuge' });
  });

  app.get('/api/support-contact', (_req, res) => {
    const store = readStore();
    res.json({ supportContact: store.supportContact });
  });

  /* ---------------- Admin Auth Routes ---------------- */
  app.get('/api/admin/status', (req, res) => {
    const store = readStore();
    const envPass = (process.env.NUUGE_ADMIN_PASSWORD ?? '').trim();
    const hasEnvPassword = envPass.length > 0;
    const isClaimed = Boolean(store.adminPasswordHash);
    const authenticated = verifyAdminToken(extractBearer(req));
    res.json({ hasEnvPassword, isClaimed, authenticated });
  });

  app.post('/api/admin/claim', (req, res) => {
    const envPass = (process.env.NUUGE_ADMIN_PASSWORD ?? '').trim();
    if (envPass.length > 0) {
      res.status(409).json({ error: 'Admin password is already configured via environment secret.' });
      return;
    }
    const store = readStore();
    if (store.adminPasswordHash) {
      res.status(409).json({ error: 'Admin password has already been claimed.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Choose an admin password between 6 and 128 characters.' });
      return;
    }
    store.adminPasswordHash = hashPassword(password);
    writeStore(store);
    res.status(201).json(signAdminToken());
  });

  app.post('/api/admin/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }
    const envPass = (process.env.NUUGE_ADMIN_PASSWORD ?? '').trim();
    const store = readStore();

    let valid = false;
    if (envPass.length > 0) {
      const trimmed = password.trim();
      valid =
        verifyConstantTimeString(password, envPass) ||
        (trimmed !== password && verifyConstantTimeString(trimmed, envPass));
    } else if (store.adminPasswordHash) {
      valid = verifyPasswordHash(password, store.adminPasswordHash);
    } else {
      res.status(409).json({ error: 'Admin password has not been set up yet.' });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Incorrect admin password.' });
      return;
    }

    res.json(signAdminToken());
  });

  /* ---------------- Admin Key & User Management Routes ---------------- */
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const store = readStore();
    const keys = [...store.keys].sort((a, b) => b.createdAt - a.createdAt);
    const users = [...store.users]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((u) => publicUserShape(u, keys));
    res.json({ keys, users, supportContact: store.supportContact });
  });

  app.put('/api/admin/support-contact', requireAdmin, (req, res) => {
    const rawWa = typeof req.body?.whatsapp === 'string' ? req.body.whatsapp.trim() : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawApkUrl = typeof req.body?.apkUrl === 'string' ? req.body.apkUrl.trim() : '';

    if (rawEmail && !isValidEmail(rawEmail)) {
      res.status(400).json({ error: 'Enter a valid support email address.' });
      return;
    }
    const cleanDigits = rawWa.replace(/\D/g, '');
    if (rawWa && (cleanDigits.length < 7 || cleanDigits.length > 18)) {
      res.status(400).json({ error: 'Enter a valid WhatsApp number with country code (e.g. 252657...).' });
      return;
    }
    const cleanApkUrl = sanitizeApkUrl(rawApkUrl);
    if (rawApkUrl && !cleanApkUrl) {
      res.status(400).json({ error: 'Enter a valid APK download link starting with https:// or http://.' });
      return;
    }

    const store = readStore();
    store.supportContact = {
      whatsapp: cleanDigits,
      email: rawEmail.slice(0, 120),
      apkUrl: cleanApkUrl,
    };
    writeStore(store);
    res.json({ supportContact: store.supportContact });
  });

  app.post('/api/admin/keys', requireAdmin, (req, res) => {
    const recipientName = sanitizeText(req.body?.recipientName, 80);
    const recipientContact = sanitizeText(req.body?.recipientContact, 80);
    const notes = sanitizeText(req.body?.notes, 200);
    const maxDevices = clampMaxDevices(req.body?.maxDevices ?? 1);

    const rawValidDays = req.body?.validDays;
    let expiresAt: number | null = null;
    if (rawValidDays !== null && rawValidDays !== undefined && rawValidDays !== '') {
      const days = Number(rawValidDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        res.status(400).json({ error: 'Validity days must be between 1 and 3650, or blank for lifetime.' });
        return;
      }
      expiresAt = Date.now() + Math.floor(days) * 24 * 60 * 60 * 1000;
    }

    if (!recipientName) {
      res.status(400).json({ error: 'Recipient name is required.' });
      return;
    }

    const store = readStore();
    const parsedDays =
      rawValidDays !== null && rawValidDays !== undefined && rawValidDays !== ''
        ? Math.floor(Number(rawValidDays))
        : null;
    let keyCode = generateKeyCode(parsedDays);
    while (store.keys.some((k) => k.keyCode === keyCode)) {
      keyCode = generateKeyCode(parsedDays);
    }

    const record: ActivationKeyRecord = {
      id: crypto.randomUUID(),
      keyCode,
      recipientName,
      recipientContact,
      status: 'unused',
      maxDevices,
      boundDevices: [],
      assignedEmail: null,
      createdAt: Date.now(),
      expiresAt,
      notes,
    };

    store.keys.unshift(record);
    writeStore(store);
    res.status(201).json({ key: record });
  });

  app.patch('/api/admin/keys/:id', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const record = store.keys.find((k) => k.id === id);
    if (!record) {
      res.status(404).json({ error: 'Activation key not found.' });
      return;
    }

    if (req.body?.status !== undefined) {
      const nextStatus = req.body.status;
      if (nextStatus !== 'unused' && nextStatus !== 'active' && nextStatus !== 'suspended' && nextStatus !== 'revoked') {
        res.status(400).json({ error: 'Invalid status value.' });
        return;
      }
      if (nextStatus === 'active' && record.boundDevices.length === 0 && !record.assignedEmail) {
        record.status = 'unused';
      } else {
        record.status = nextStatus;
      }
    }

    if (req.body?.extendDays !== undefined) {
      const days = Number(req.body.extendDays);
      if (Number.isFinite(days) && days > 0 && days <= 3650) {
        const baseTime = record.expiresAt && record.expiresAt > Date.now() ? record.expiresAt : Date.now();
        record.expiresAt = baseTime + Math.floor(days) * 24 * 60 * 60 * 1000;
      }
    }

    writeStore(store);
    res.json({ key: record });
  });

  app.post('/api/admin/keys/:id/unbind', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const record = store.keys.find((k) => k.id === id);
    if (!record) {
      res.status(404).json({ error: 'Activation key not found.' });
      return;
    }

    record.boundDevices = [];
    record.assignedEmail = null;
    if (record.status === 'active') {
      record.status = 'unused';
    }
    for (const user of store.users) {
      if (user.activeKeyCode === record.keyCode) {
        user.activeKeyCode = null;
      }
    }

    writeStore(store);
    res.json({ key: record });
  });

  app.delete('/api/admin/keys/:id', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const target = store.keys.find((k) => k.id === id);
    if (!target) {
      res.status(404).json({ error: 'Activation key not found.' });
      return;
    }
    store.keys = store.keys.filter((k) => k.id !== id);
    for (const user of store.users) {
      if (user.activeKeyCode === target.keyCode) {
        user.activeKeyCode = null;
      }
    }
    writeStore(store);
    res.json({ ok: true });
  });

  /* Admin User & One-Email-One-Phone Management */
  app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    const nextStatus = req.body?.status;
    if (nextStatus !== 'active' && nextStatus !== 'suspended' && nextStatus !== 'revoked') {
      res.status(400).json({ error: 'Invalid user status.' });
      return;
    }
    user.status = nextStatus;
    writeStore(store);
    res.json({ user: publicUserShape(user) });
  });

  app.post('/api/admin/users/:id/unbind-device', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    user.boundDeviceId = null;
    user.boundDeviceName = null;
    user.allowedDevices = [];
    for (const k of store.keys) {
      if (k.assignedEmail === user.email && k.status !== 'revoked') {
        k.boundDevices = [];
      }
    }
    writeStore(store);
    res.json({ user: publicUserShape(user, store.keys) });
  });

  app.post('/api/admin/users', requireAdmin, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const fullName = sanitizeText(req.body?.fullName, 80);
    const phone = sanitizeText(req.body?.phone, 32);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const activateNow = Boolean(req.body?.activateNow);
    const rawValidDays = req.body?.validDays;
    const maxDevices = clampMaxDevices(req.body?.maxDevices ?? 1);

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 6 to 128 characters.' });
      return;
    }

    let expiresAt: number | null = null;
    let parsedDays: number | null = null;
    const issueKey = rawValidDays !== 'none';
    if (
      issueKey &&
      rawValidDays !== null &&
      rawValidDays !== undefined &&
      rawValidDays !== '' &&
      rawValidDays !== 'lifetime'
    ) {
      const days = Number(rawValidDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        res.status(400).json({ error: 'Validity days must be between 1 and 3650, or lifetime.' });
        return;
      }
      parsedDays = Math.floor(days);
      expiresAt = Date.now() + parsedDays * 24 * 60 * 60 * 1000;
    }

    const store = readStore();
    if (store.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const cleanPhoneDigits = normalizePhoneDigits(phone);
    if (
      cleanPhoneDigits.length >= 6 &&
      store.users.some((u) => normalizePhoneDigits(u.phone) === cleanPhoneDigits)
    ) {
      res.status(409).json({
        error: 'This phone number is already registered to another account.',
      });
      return;
    }

    const now = Date.now();
    let keyRecord: ActivationKeyRecord | null = null;
    if (issueKey) {
      let keyCode = generateKeyCode(parsedDays);
      while (store.keys.some((k) => k.keyCode === keyCode)) {
        keyCode = generateKeyCode(parsedDays);
      }
      keyRecord = {
        id: crypto.randomUUID(),
        keyCode,
        recipientName: fullName || email,
        recipientContact: phone || email,
        status: activateNow ? 'active' : 'unused',
        maxDevices,
        boundDevices: [],
        assignedEmail: email,
        createdAt: now,
        expiresAt,
        notes: activateNow ? 'Created & activated by admin' : 'Created by admin with password',
      };
      store.keys.unshift(keyRecord);
    }

    const newUser: UserAccountRecord = {
      id: crypto.randomUUID(),
      email,
      fullName,
      phone,
      passwordHash: hashPassword(password),
      status: 'active',
      boundDeviceId: null,
      boundDeviceName: null,
      maxDevices,
      allowedDevices: [],
      activeKeyCode: activateNow && keyRecord ? keyRecord.keyCode : null,
      createdAt: now,
      lastLoginAt: 0,
    };

    store.users.unshift(newUser);
    writeStore(store);
    res.status(201).json({
      user: publicUserShape(newUser, store.keys),
      key: keyRecord,
    });
  });

  app.post('/api/admin/users/:id/password', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 6 to 128 characters.' });
      return;
    }
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    user.passwordHash = hashPassword(password);
    writeStore(store);
    res.json({ ok: true, user: publicUserShape(user, store.keys) });
  });

  app.post('/api/admin/users/:id/max-devices', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    const maxDevices = clampMaxDevices(req.body?.maxDevices ?? 1);
    user.maxDevices = maxDevices;
    const currentDevices = getUserAllowedDevices(user);
    if (currentDevices.length > maxDevices) {
      user.allowedDevices = currentDevices.slice(0, maxDevices);
      user.boundDeviceId = user.allowedDevices[0]?.deviceId ?? null;
      user.boundDeviceName = user.allowedDevices[0]?.deviceName ?? null;
    } else {
      user.allowedDevices = currentDevices;
    }
    for (const k of store.keys) {
      if (k.assignedEmail === user.email && k.status !== 'revoked') {
        k.maxDevices = maxDevices;
        if (k.boundDevices.length > maxDevices) {
          k.boundDevices = k.boundDevices.slice(0, maxDevices);
        }
      }
    }
    writeStore(store);
    res.json({ user: publicUserShape(user, store.keys) });
  });

  app.post('/api/admin/users/:id/issue-key', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const rawValidDays = req.body?.validDays;
    let expiresAt: number | null = null;
    if (rawValidDays !== null && rawValidDays !== undefined && rawValidDays !== '' && rawValidDays !== 'lifetime') {
      const days = Number(rawValidDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        res.status(400).json({ error: 'Validity days must be between 1 and 3650, or lifetime.' });
        return;
      }
      expiresAt = Date.now() + Math.floor(days) * 24 * 60 * 60 * 1000;
    }

    const parsedDays =
      rawValidDays !== null &&
      rawValidDays !== undefined &&
      rawValidDays !== '' &&
      rawValidDays !== 'lifetime'
        ? Math.floor(Number(rawValidDays))
        : null;
    let keyCode = generateKeyCode(parsedDays);
    while (store.keys.some((k) => k.keyCode === keyCode)) {
      keyCode = generateKeyCode(parsedDays);
    }

    const record: ActivationKeyRecord = {
      id: crypto.randomUUID(),
      keyCode,
      recipientName: user.fullName?.trim() || user.email,
      recipientContact: user.phone?.trim() || user.email,
      status: 'unused',
      maxDevices: getUserMaxDevices(user),
      boundDevices: [],
      assignedEmail: user.email,
      createdAt: Date.now(),
      expiresAt,
      notes: 'Issued from registered user list',
    };

    store.keys.unshift(record);
    writeStore(store);
    res.status(201).json({ key: record, user: publicUserShape(user, store.keys) });
  });

  app.post('/api/admin/users/:id/activate-now', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const rawValidDays = req.body?.validDays;
    let expiresAt: number | null = null;
    if (rawValidDays !== null && rawValidDays !== undefined && rawValidDays !== '' && rawValidDays !== 'lifetime') {
      const days = Number(rawValidDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        res.status(400).json({ error: 'Validity days must be between 1 and 3650, or lifetime.' });
        return;
      }
      expiresAt = Date.now() + Math.floor(days) * 24 * 60 * 60 * 1000;
    }

    const parsedDays =
      rawValidDays !== null &&
      rawValidDays !== undefined &&
      rawValidDays !== '' &&
      rawValidDays !== 'lifetime'
        ? Math.floor(Number(rawValidDays))
        : null;

    const userMaxDevices = getUserMaxDevices(user);
    let record = store.keys.find(
      (k) => k.assignedEmail === user.email && k.status !== 'revoked',
    );
    if (!record) {
      let keyCode = generateKeyCode(parsedDays);
      while (store.keys.some((k) => k.keyCode === keyCode)) {
        keyCode = generateKeyCode(parsedDays);
      }
      record = {
        id: crypto.randomUUID(),
        keyCode,
        recipientName: user.fullName?.trim() || user.email,
        recipientContact: user.phone?.trim() || user.email,
        status: 'active',
        maxDevices: userMaxDevices,
        boundDevices: [],
        assignedEmail: user.email,
        createdAt: Date.now(),
        expiresAt,
        notes: 'Activated directly by admin',
      };
      store.keys.unshift(record);
    } else {
      record.status = 'active';
      record.expiresAt = expiresAt;
      record.maxDevices = userMaxDevices;
      if (record.boundDevices.length > userMaxDevices) {
        record.boundDevices = record.boundDevices.slice(0, userMaxDevices);
      }
    }

    for (const dev of getUserAllowedDevices(user)) {
      if (record.boundDevices.length >= userMaxDevices) break;
      if (!record.boundDevices.some((d) => d.deviceId === dev.deviceId)) {
        record.boundDevices.push({ ...dev });
      }
    }

    user.status = 'active';
    user.maxDevices = userMaxDevices;
    user.activeKeyCode = record.keyCode;
    writeStore(store);
    res.json({ key: record, user: publicUserShape(user, store.keys) });
  });

  app.post('/api/admin/users/import-request', requireAdmin, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const fullName = sanitizeText(req.body?.fullName, 80);
    const phone = sanitizeText(req.body?.phone, 32);
    const rawDeviceId = sanitizeText(req.body?.deviceId, 80);
    const rawDeviceName = sanitizeText(req.body?.deviceName, 80);
    const requestedMaxDevices =
      req.body?.maxDevices !== undefined ? clampMaxDevices(req.body.maxDevices) : undefined;

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }

    const store = readStore();
    const now = Date.now();
    let user = store.users.find((u) => u.email === email);
    if (user) {
      if (fullName) user.fullName = fullName;
      if (phone) user.phone = phone;
      if (requestedMaxDevices !== undefined) {
        user.maxDevices = requestedMaxDevices;
      }
      if (rawDeviceId) {
        const deviceName = rawDeviceName || 'Android Phone';
        if (!user.boundDeviceId) {
          user.boundDeviceId = rawDeviceId;
          user.boundDeviceName = deviceName;
        }
        const existingAllowed = getUserAllowedDevices(user);
        if (existingAllowed.length === 0) {
          user.allowedDevices = [
            {
              deviceId: rawDeviceId,
              deviceName,
              activatedAt: now,
              lastSeenAt: now,
            },
          ];
        }
      }
      user.lastLoginAt = now;
    } else {
      const deviceName = rawDeviceName || 'Android Phone';
      user = {
        id: crypto.randomUUID(),
        email,
        fullName,
        phone,
        passwordHash: '',
        status: 'active',
        boundDeviceId: rawDeviceId || null,
        boundDeviceName: rawDeviceId ? deviceName : rawDeviceName || null,
        maxDevices: requestedMaxDevices ?? 1,
        allowedDevices: rawDeviceId
          ? [
              {
                deviceId: rawDeviceId,
                deviceName,
                activatedAt: now,
                lastSeenAt: now,
              },
            ]
          : [],
        activeKeyCode: null,
        createdAt: now,
        lastLoginAt: now,
      };
      store.users.unshift(user);
    }

    writeStore(store);
    res.json({ user: publicUserShape(user, store.keys) });
  });

  app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
    const id = sanitizeText(req.params.id, 64);
    const store = readStore();
    const before = store.users.length;
    store.users = store.users.filter((u) => u.id !== id);
    if (store.users.length === before) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    writeStore(store);
    res.json({ ok: true });
  });

  /* ---------------- User Auth & Active Key Routes (One Email = One Phone) ---------------- */
  app.post('/api/user/register', (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const fullName = sanitizeText(req.body?.fullName, 80);
    const phone = sanitizeText(req.body?.phone, 32);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const deviceId = sanitizeText(req.body?.deviceId, 80);
    const deviceName = sanitizeText(req.body?.deviceName, 80) || 'Mobile Phone';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 6 to 128 characters.' });
      return;
    }
    if (!deviceId || deviceId.length < 8) {
      res.status(400).json({ error: 'Device ID is required.' });
      return;
    }

    const store = readStore();
    if (store.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
      return;
    }
    const cleanPhoneDigits = normalizePhoneDigits(phone);
    if (
      cleanPhoneDigits.length >= 6 &&
      store.users.some((u) => normalizePhoneDigits(u.phone) === cleanPhoneDigits)
    ) {
      res.status(409).json({
        error: 'This phone number is already registered to another account. Only one email and one phone are allowed.',
      });
      return;
    }
    const deviceOwner = store.users.find((u) =>
      getUserAllowedDevices(u).some((d) => d.deviceId === deviceId),
    );
    if (deviceOwner) {
      res.status(403).json({
        error: 'This phone is already registered to another account. Only one email per phone is allowed unless reset by admin.',
      });
      return;
    }

    const now = Date.now();
    const newUser: UserAccountRecord = {
      id: crypto.randomUUID(),
      email,
      fullName,
      phone,
      passwordHash: hashPassword(password),
      status: 'active',
      boundDeviceId: deviceId,
      boundDeviceName: deviceName,
      maxDevices: 1,
      allowedDevices: [
        {
          deviceId,
          deviceName,
          activatedAt: now,
          lastSeenAt: now,
        },
      ],
      activeKeyCode: null,
      createdAt: now,
      lastLoginAt: now,
    };

    store.users.unshift(newUser);
    writeStore(store);

    const { token, expiresAt } = signUserToken(newUser, deviceId);
    res.status(201).json({
      token,
      expiresAt,
      user: publicUserShape(newUser, store.keys),
      activated: false,
      activation: null,
    });
  });

  app.post('/api/user/login', (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const deviceId = sanitizeText(req.body?.deviceId, 80);
    const deviceName = sanitizeText(req.body?.deviceName, 80) || 'Mobile Phone';

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    if (!deviceId || deviceId.length < 8) {
      res.status(400).json({ error: 'Device ID is required.' });
      return;
    }

    const store = readStore();
    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPasswordHash(password, user.passwordHash)) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }

    if (user.status === 'revoked') {
      res.status(403).json({ error: 'This account has been revoked by the administrator.' });
      return;
    }
    if (user.status === 'suspended') {
      res.status(403).json({ error: 'This account is suspended. Contact your administrator.' });
      return;
    }

    // Enforce per-user mobile device limit (defaults to 1 mobile unless Admin allows more)
    const now = Date.now();
    const maxAllowed = getUserMaxDevices(user);
    const allowedDevices = [...getUserAllowedDevices(user)];
    const existingDevice = allowedDevices.find((d) => d.deviceId === deviceId);
    if (existingDevice) {
      existingDevice.lastSeenAt = now;
      existingDevice.deviceName = deviceName;
      user.allowedDevices = allowedDevices;
      if (!user.boundDeviceId) {
        user.boundDeviceId = deviceId;
        user.boundDeviceName = deviceName;
      }
      user.maxDevices = maxAllowed;
    } else if (allowedDevices.length < maxAllowed) {
      const otherAccountOnDevice = store.users.find(
        (u) => u.id !== user.id && getUserAllowedDevices(u).some((d) => d.deviceId === deviceId),
      );
      if (otherAccountOnDevice) {
        res.status(403).json({
          code: 'OTHER_DEVICE',
          error: 'This phone is already bound to another email. Only one email per phone is allowed.',
        });
        return;
      }
      allowedDevices.push({
        deviceId,
        deviceName,
        activatedAt: now,
        lastSeenAt: now,
      });
      user.allowedDevices = allowedDevices;
      if (!user.boundDeviceId) {
        user.boundDeviceId = deviceId;
        user.boundDeviceName = deviceName;
      }
      user.maxDevices = maxAllowed;
    } else {
      const names = allowedDevices.map((d) => d.deviceName).join(', ') || user.boundDeviceName || 'registered mobile';
      res.status(403).json({
        code: 'OTHER_DEVICE',
        error:
          maxAllowed === 1
            ? `This email cannot be shared — it is locked to 1 mobile phone only (${names}).`
            : `This email has reached its limit of ${maxAllowed} mobile phones (${names}). Only Admin can allow more phones.`,
      });
      return;
    }

    if (user.activeKeyCode) {
      const linkedKey = store.keys.find((k) => k.keyCode === user.activeKeyCode);
      if (linkedKey) {
        const keyMaxAllowed = Math.max(maxAllowed, clampMaxDevices(linkedKey.maxDevices));
        linkedKey.maxDevices = keyMaxAllowed;
        const sameKeyDevice = linkedKey.boundDevices.find((d) => d.deviceId === deviceId);
        if (sameKeyDevice) {
          sameKeyDevice.lastSeenAt = now;
          sameKeyDevice.deviceName = deviceName;
        } else if (linkedKey.boundDevices.length < keyMaxAllowed) {
          linkedKey.boundDevices.push({
            deviceId,
            deviceName,
            activatedAt: now,
            lastSeenAt: now,
          });
        } else {
          const names = linkedKey.boundDevices.map((d) => d.deviceName).join(', ');
          res.status(403).json({
            code: 'OTHER_DEVICE',
            error:
              keyMaxAllowed === 1
                ? `This email and key are already locked to another mobile phone (${names}).`
                : `This Active Key has reached its limit of ${keyMaxAllowed} mobile phones (${names}). Only Admin can allow more phones.`,
          });
          return;
        }
      }
    }

    user.lastLoginAt = now;
    writeStore(store);

    const activationEval = evaluateUserActivation(store, user);
    const { token, expiresAt } = signUserToken(user, deviceId);
    res.json({
      token,
      expiresAt,
      user: publicUserShape(user, store.keys),
      activated: activationEval.activated,
      activationReason: activationEval.reason,
      activation: activationEval.activation,
    });
  });

  app.get('/api/user/me', requireUser, (req: AuthenticatedUserRequest, res) => {
    const auth = req.userAuth!;
    const store = readStore();
    const user = store.users.find((u) => u.id === auth.userId);
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: `Account is ${user.status}.` });
      return;
    }
    const allowedDevices = getUserAllowedDevices(user);
    if (!allowedDevices.some((d) => d.deviceId === auth.deviceId)) {
      res.status(403).json({
        code: 'OTHER_DEVICE',
        error: 'This email is locked to another mobile phone or reset by admin. Please sign in again.',
      });
      return;
    }
    if (user.activeKeyCode) {
      const linkedKey = store.keys.find((k) => k.keyCode === user.activeKeyCode);
      if (
        linkedKey &&
        linkedKey.boundDevices.length > 0 &&
        !linkedKey.boundDevices.some((d) => d.deviceId === auth.deviceId)
      ) {
        res.status(403).json({
          code: 'OTHER_DEVICE',
          error: 'This Active Key is locked to another mobile phone and cannot be shared.',
        });
        return;
      }
    }

    const activationEval = evaluateUserActivation(store, user);
    res.json({
      user: publicUserShape(user, store.keys),
      activated: activationEval.activated,
      activationReason: activationEval.reason,
      activation: activationEval.activation,
    });
  });

  app.post('/api/user/activate', requireUser, (req: AuthenticatedUserRequest, res) => {
    const auth = req.userAuth!;
    const keyCode = normalizeKeyCode(req.body?.keyCode);
    const deviceName = sanitizeText(req.body?.deviceName, 80) || 'Mobile Phone';

    if (!keyCode || keyCode.length < 8) {
      res.status(400).json({ error: 'Enter a valid Nuuge Active Key (e.g. NG-XXXX-XXXX-XXXX).' });
      return;
    }

    const store = readStore();
    const user = store.users.find((u) => u.id === auth.userId);
    if (!user || user.status !== 'active') {
      res.status(403).json({ error: 'Account is not authorized.' });
      return;
    }
    if (!getUserAllowedDevices(user).some((d) => d.deviceId === auth.deviceId)) {
      res.status(403).json({ error: 'This email is locked to another phone.' });
      return;
    }

    const record = store.keys.find((k) => k.keyCode === keyCode);
    if (!record) {
      res.status(404).json({ error: 'Active Key not found. Check the key sent by your admin.' });
      return;
    }
    if (record.status === 'revoked') {
      res.status(403).json({ error: 'This Active Key has been revoked.' });
      return;
    }
    if (record.status === 'suspended') {
      res.status(403).json({ error: 'This Active Key is currently suspended.' });
      return;
    }
    if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
      res.status(403).json({ error: 'This Active Key has expired.' });
      return;
    }
    if (record.assignedEmail && record.assignedEmail !== user.email) {
      res.status(403).json({
        error: `This Active Key is already bound to another email (${record.assignedEmail}).`,
      });
      return;
    }

    const now = Date.now();
    const effectiveMaxDevices = Math.max(getUserMaxDevices(user), clampMaxDevices(record.maxDevices));
    const existingDevice = record.boundDevices.find((d) => d.deviceId === auth.deviceId);
    if (existingDevice) {
      existingDevice.lastSeenAt = now;
      existingDevice.deviceName = deviceName;
    } else {
      if (record.boundDevices.length >= effectiveMaxDevices) {
        res.status(403).json({
          error:
            effectiveMaxDevices === 1
              ? 'This Active Key is locked to 1 mobile phone only and cannot be shared.'
              : `This Active Key has reached its limit of ${effectiveMaxDevices} mobile phones. Only Admin can allow more phones.`,
        });
        return;
      }
      record.boundDevices.push({
        deviceId: auth.deviceId,
        deviceName,
        activatedAt: now,
        lastSeenAt: now,
      });
    }

    record.maxDevices = effectiveMaxDevices;
    record.status = 'active';
    record.assignedEmail = user.email;
    user.activeKeyCode = record.keyCode;
    user.maxDevices = effectiveMaxDevices;
    if (!user.boundDeviceName) user.boundDeviceName = deviceName;
    writeStore(store);

    res.json({
      activated: true,
      user: publicUserShape(user, store.keys),
      activation: {
        keyCode: record.keyCode,
        recipientName: record.recipientName,
        status: record.status,
        expiresAt: record.expiresAt,
      },
    });
  });

  app.post('/api/user/activate-direct', (req, res) => {
    const keyCode = normalizeKeyCode(req.body?.keyCode);
    const deviceId = sanitizeText(req.body?.deviceId, 80);
    const deviceName = sanitizeText(req.body?.deviceName, 80) || 'Mobile Phone';
    const rawEmail = normalizeEmail(req.body?.email);
    const fullName = sanitizeText(req.body?.fullName, 80);
    const phone = sanitizeText(req.body?.phone, 32);

    if (!keyCode || keyCode.length < 8) {
      res.status(400).json({ error: 'Enter a valid Nuuge Active Key (e.g. NG-XXXX-XXXX-XXXX).' });
      return;
    }
    if (!deviceId || deviceId.length < 8) {
      res.status(400).json({ error: 'Device ID is required.' });
      return;
    }

    const store = readStore();
    const record = store.keys.find((k) => k.keyCode === keyCode);
    if (!record) {
      res.status(404).json({ error: 'Active Key not found. Check the key sent by your admin.' });
      return;
    }
    if (record.status === 'revoked') {
      res.status(403).json({ error: 'This Active Key has been revoked.' });
      return;
    }
    if (record.status === 'suspended') {
      res.status(403).json({ error: 'This Active Key is currently suspended.' });
      return;
    }
    if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
      res.status(403).json({ error: 'This Active Key has expired.' });
      return;
    }
    if (
      rawEmail &&
      isValidEmail(rawEmail) &&
      record.assignedEmail &&
      record.assignedEmail !== rawEmail
    ) {
      res.status(403).json({
        error: `This Active Key is already bound to another email (${record.assignedEmail}).`,
      });
      return;
    }

    const now = Date.now();
    const targetEmail =
      record.assignedEmail?.trim().toLowerCase() ||
      (rawEmail && isValidEmail(rawEmail) ? rawEmail : '') ||
      `key-${deviceId.slice(0, 8).toLowerCase()}@device.nuuge`;

    let user = store.users.find((u) => u.email === targetEmail);
    const effectiveMaxDevices = user
      ? Math.max(getUserMaxDevices(user), clampMaxDevices(record.maxDevices))
      : clampMaxDevices(record.maxDevices);

    if (user) {
      if (user.status === 'revoked') {
        res.status(403).json({ error: 'This account has been revoked by the administrator.' });
        return;
      }
      if (user.status === 'suspended') {
        res.status(403).json({ error: 'This account is suspended. Contact your administrator.' });
        return;
      }
      const allowedDevices = [...getUserAllowedDevices(user)];
      const existingUserDevice = allowedDevices.find((d) => d.deviceId === deviceId);
      if (existingUserDevice) {
        existingUserDevice.lastSeenAt = now;
        existingUserDevice.deviceName = deviceName;
      } else if (allowedDevices.length < effectiveMaxDevices) {
        const otherAccountOnDevice = store.users.find(
          (u) => u.id !== user!.id && getUserAllowedDevices(u).some((d) => d.deviceId === deviceId),
        );
        if (otherAccountOnDevice) {
          res.status(403).json({
            error: 'This phone is already locked to another email account.',
          });
          return;
        }
        allowedDevices.push({
          deviceId,
          deviceName,
          activatedAt: now,
          lastSeenAt: now,
        });
      } else {
        const names = allowedDevices.map((d) => d.deviceName).join(', ') || user.boundDeviceName || 'registered mobile';
        res.status(403).json({
          error:
            effectiveMaxDevices === 1
              ? `This email cannot be shared — it is locked to 1 mobile phone only (${names}).`
              : `This email has reached its limit of ${effectiveMaxDevices} mobile phones (${names}). Only Admin can allow more phones.`,
        });
        return;
      }
      user.maxDevices = effectiveMaxDevices;
      user.allowedDevices = allowedDevices;
      if (fullName && !user.fullName) user.fullName = fullName;
      if (phone && !user.phone) user.phone = phone;
      if (!user.boundDeviceId) {
        user.boundDeviceId = deviceId;
        user.boundDeviceName = deviceName;
      }
      user.lastLoginAt = now;
    } else {
      const otherAccountOnDevice = store.users.find((u) =>
        getUserAllowedDevices(u).some((d) => d.deviceId === deviceId),
      );
      if (otherAccountOnDevice) {
        res.status(403).json({
          error: 'This phone is already registered to another email account.',
        });
        return;
      }
      const cleanPhoneDigits = normalizePhoneDigits(phone);
      if (
        cleanPhoneDigits.length >= 6 &&
        store.users.some((u) => normalizePhoneDigits(u.phone) === cleanPhoneDigits)
      ) {
        res.status(409).json({
          error: 'This phone number is already registered to another account.',
        });
        return;
      }
      user = {
        id: crypto.randomUUID(),
        email: targetEmail,
        fullName: fullName || record.recipientName || deviceName,
        phone: phone || record.recipientContact || '',
        passwordHash: '',
        status: 'active',
        boundDeviceId: deviceId,
        boundDeviceName: deviceName,
        maxDevices: effectiveMaxDevices,
        allowedDevices: [
          {
            deviceId,
            deviceName,
            activatedAt: now,
            lastSeenAt: now,
          },
        ],
        activeKeyCode: record.keyCode,
        createdAt: now,
        lastLoginAt: now,
      };
      store.users.unshift(user);
    }

    const existingDevice = record.boundDevices.find((d) => d.deviceId === deviceId);
    if (existingDevice) {
      existingDevice.lastSeenAt = now;
      existingDevice.deviceName = deviceName;
    } else {
      if (record.boundDevices.length >= effectiveMaxDevices) {
        res.status(403).json({
          error: `This Active Key is already locked to ${effectiveMaxDevices} phone(s). Only Admin can allow another phone.`,
        });
        return;
      }
      record.boundDevices.push({
        deviceId,
        deviceName,
        activatedAt: now,
        lastSeenAt: now,
      });
    }

    record.maxDevices = effectiveMaxDevices;
    record.status = 'active';
    if (!record.assignedEmail) {
      record.assignedEmail = user.email;
    }
    user.activeKeyCode = record.keyCode;
    writeStore(store);

    const { token, expiresAt } = signUserToken(user, deviceId);
    res.json({
      token,
      expiresAt,
      activated: true,
      user: publicUserShape(user, store.keys),
      activation: {
        keyCode: record.keyCode,
        recipientName: record.recipientName,
        status: record.status,
        expiresAt: record.expiresAt,
      },
    });
  });

  /* ---------------- Vite / Static Serving ---------------- */
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nuuge server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
