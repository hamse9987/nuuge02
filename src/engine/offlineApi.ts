import {
  generateStructuredKeyCode,
  normalizeNuugeKeyCode,
  verifyStructuredKeyCode,
} from '../core/keyCodec';

declare const __NUUGE_OWNER_VERIFIER__: string | undefined;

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

export interface AdminUserRecord {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  status: UserStatus;
  boundDeviceId: string | null;
  boundDeviceName: string | null;
  maxDevices?: number;
  allowedDevices?: BoundDevice[];
  activeKeyCode: string | null;
  issuedKeyCode: string | null;
  createdAt: number;
  lastLoginAt: number;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName?: string;
  phone?: string;
  status: string;
  boundDeviceId: string | null;
  boundDeviceName: string | null;
  maxDevices?: number;
  allowedDevices?: BoundDevice[];
  activeKeyCode: string | null;
}

export interface UserActivation {
  keyCode: string;
  recipientName: string;
  status: string;
  expiresAt: number | null;
}

export interface SupportContact {
  whatsapp: string;
  email: string;
  apkUrl?: string;
}

export interface AdminStatusResponse {
  hasEnvPassword: boolean;
  isClaimed: boolean;
  authenticated: boolean;
}

export interface OfflineSession {
  token: string;
  user: UserProfile;
  activation: UserActivation;
}

interface LocalUserProfileEntry {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  passwordHash: string;
  status?: UserStatus;
  boundDeviceId: string | null;
  boundDeviceName: string | null;
  maxDevices?: number;
  allowedDevices?: BoundDevice[];
  activeKeyCode?: string | null;
  createdAt: number;
  lastLoginAt?: number;
}

const OFFLINE_SESSION_KEY = 'nuuge_offline_session_v1';
const OFFLINE_SUPPORT_KEY = 'nuuge_support_contact_v1';
const OFFLINE_USERS_KEY = 'nuuge_offline_users_v1';
const OFFLINE_KEYS_KEY = 'nuuge_offline_keys_v1';
const OWNER_VERIFIER_KEY = 'nuuge_owner_verifier_v1';
const CUSTOM_API_BASE_KEY = 'nuuge_api_base_v1';

const ENV_SUPPORT_WHATSAPP =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_NUUGE_SUPPORT_WHATSAPP === 'string'
    ? (
        (import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.VITE_NUUGE_SUPPORT_WHATSAPP ?? ''
      )
        .replace(/\D/g, '')
        .slice(0, 18)
    : '';

export const DEFAULT_APK_URL =
  'https://github.com/hamse9987/nuuge02/releases/latest/download/app-debug.apk';

const DEFAULT_SUPPORT: SupportContact = {
  whatsapp: ENV_SUPPORT_WHATSAPP,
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

const ENV_API_BASE =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_NUUGE_API_BASE === 'string'
    ? (
        (import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.VITE_NUUGE_API_BASE ?? ''
      ).replace(/\/+$/, '')
    : '';

export function normalizeApiBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    let pathname = parsed.pathname.replace(/\/+$/, '');
    if (pathname === '/admin') pathname = '';
    return `${parsed.origin}${pathname}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function getCustomApiBase(): string {
  try {
    return normalizeApiBaseUrl(localStorage.getItem(CUSTOM_API_BASE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function setCustomApiBase(url: string): string {
  const clean = normalizeApiBaseUrl(url);
  try {
    if (!clean) {
      localStorage.removeItem(CUSTOM_API_BASE_KEY);
    } else {
      localStorage.setItem(CUSTOM_API_BASE_KEY, clean);
    }
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

export function getSuggestedSharedOrigin(): string {
  if (typeof window === 'undefined') return '';
  const origin = window.location.origin;
  if (/^https?:\/\/ais-dev-/i.test(origin)) {
    return origin.replace(/^(https?:\/\/)ais-dev-/i, '$1ais-pre-');
  }
  return '';
}

function readQueryApiBaseOnce(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('server') || params.get('api');
    if (param) {
      return setCustomApiBase(param);
    }
  } catch {
    // Ignore URL parsing errors
  }
  return '';
}

export function getApiBase(): string {
  return ENV_API_BASE || getCustomApiBase() || readQueryApiBaseOnce();
}

export function loadOfflineSession(): OfflineSession | null {
  try {
    const raw = localStorage.getItem(OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSession>;
    if (
      typeof parsed?.token === 'string' &&
      parsed.token &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      parsed.activation &&
      typeof parsed.activation.keyCode === 'string'
    ) {
      return parsed as OfflineSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveOfflineSession(session: OfflineSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(OFFLINE_SESSION_KEY);
    } else {
      localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedSupport(): SupportContact {
  try {
    const raw = localStorage.getItem(OFFLINE_SUPPORT_KEY);
    if (!raw) return { ...DEFAULT_SUPPORT };
    const parsed = JSON.parse(raw) as Partial<SupportContact>;
    const rawApk = sanitizeApkUrl(parsed.apkUrl);
    const apkUrl =
      !rawApk || rawApk.includes('hamse9987/nuuge01/releases')
        ? DEFAULT_APK_URL
        : rawApk;
    return {
      whatsapp: String(parsed.whatsapp || '').replace(/\D/g, '') || ENV_SUPPORT_WHATSAPP,
      email: String(parsed.email || '').trim(),
      apkUrl,
    };
  } catch {
    return { ...DEFAULT_SUPPORT };
  }
}

function writeCachedSupport(sc: SupportContact): void {
  try {
    localStorage.setItem(OFFLINE_SUPPORT_KEY, JSON.stringify(sc));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalUsers(): LocalUserProfileEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalUsers(users: LocalUserProfileEntry[]): void {
  try {
    localStorage.setItem(OFFLINE_USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalKeys(): ActivationKeyRecord[] {
  try {
    const raw = localStorage.getItem(OFFLINE_KEYS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalKeys(keys: ActivationKeyRecord[]): void {
  try {
    localStorage.setItem(OFFLINE_KEYS_KEY, JSON.stringify(keys));
  } catch {
    // Ignore storage quota errors
  }
}

function getBuildOwnerVerifier(): string {
  try {
    return typeof __NUUGE_OWNER_VERIFIER__ === 'string' ? __NUUGE_OWNER_VERIFIER__.trim() : '';
  } catch {
    return '';
  }
}

function getCachedOwnerVerifier(): string {
  try {
    return (localStorage.getItem(OWNER_VERIFIER_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

function hasAnyOwnerVerifier(): boolean {
  return Boolean(getBuildOwnerVerifier() || getCachedOwnerVerifier());
}

async function saveCachedOwnerVerifier(password: string): Promise<void> {
  try {
    const hash = await hashLocalPassword(password);
    localStorage.setItem(OWNER_VERIFIER_KEY, hash);
  } catch {
    // Ignore storage quota errors
  }
}

async function verifyOwnerPasswordOffline(password: string): Promise<boolean> {
  const trimmed = password.trim();
  const buildVerifier = getBuildOwnerVerifier();
  if (
    buildVerifier &&
    ((await verifyLocalPassword(password, buildVerifier)) ||
      (trimmed !== password && (await verifyLocalPassword(trimmed, buildVerifier))))
  ) {
    return true;
  }
  const cachedVerifier = getCachedOwnerVerifier();
  if (
    cachedVerifier &&
    ((await verifyLocalPassword(password, cachedVerifier)) ||
      (trimmed !== password && (await verifyLocalPassword(trimmed, cachedVerifier))))
  ) {
    return true;
  }
  return false;
}

function generateLocalKeyCode(validDays: number | null, existing: ActivationKeyRecord[]): string {
  const nextRand20 = () => {
    const arr = new Uint32Array(1);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      arr[0] = Math.floor(Math.random() * 0x100000);
    }
    return arr[0] & 0xfffff;
  };
  let keyCode = generateStructuredKeyCode(validDays, nextRand20());
  while (existing.some((k) => k.keyCode === keyCode)) {
    keyCode = generateStructuredKeyCode(validDays, nextRand20());
  }
  return keyCode;
}

function normalizePhoneDigits(phone: string | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

function clampLocalMaxDevices(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(20, Math.floor(n));
}

function getLocalUserMaxDevices(u?: { maxDevices?: number }): number {
  return clampLocalMaxDevices(u?.maxDevices ?? 1);
}

function getLocalUserAllowedDevices(u: {
  allowedDevices?: BoundDevice[];
  boundDeviceId: string | null;
  boundDeviceName: string | null;
  createdAt: number;
  lastLoginAt?: number;
}): BoundDevice[] {
  if (Array.isArray(u.allowedDevices) && u.allowedDevices.length > 0) {
    return u.allowedDevices;
  }
  if (u.boundDeviceId) {
    return [
      {
        deviceId: u.boundDeviceId,
        deviceName: u.boundDeviceName || 'Mobile Phone',
        activatedAt: u.createdAt,
        lastSeenAt: u.lastLoginAt ?? u.createdAt,
      },
    ];
  }
  return [];
}

function localUsersToAdminRecords(
  users: LocalUserProfileEntry[],
  keys: ActivationKeyRecord[],
): AdminUserRecord[] {
  return [...users]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((u) => {
      const issued = keys.find((k) => k.assignedEmail === u.email && k.status !== 'revoked');
      return {
        id: u.id,
        email: u.email,
        fullName: u.fullName || '',
        phone: u.phone || '',
        status: u.status ?? 'active',
        boundDeviceId: u.boundDeviceId,
        boundDeviceName: u.boundDeviceName,
        maxDevices: getLocalUserMaxDevices(u),
        allowedDevices: getLocalUserAllowedDevices(u),
        activeKeyCode: u.activeKeyCode ?? null,
        issuedKeyCode: issued?.keyCode ?? null,
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt ?? u.createdAt,
      };
    });
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sha256FallbackHex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (word) => word.toString(16).padStart(8, '0')).join('');
}

async function hashLocalPassword(password: string, existingSalt?: string): Promise<string> {
  let salt = existingSalt;
  if (!salt) {
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    salt = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let acc = `${salt}:${password}`;
  for (let i = 0; i < 16; i += 1) {
    acc = sha256FallbackHex(`${acc}:${i}`);
  }
  return `${salt}:${acc}`;
}

async function verifyLocalPassword(password: string, storedHash: string): Promise<boolean> {
  const idx = storedHash.indexOf(':');
  if (idx <= 0) return false;
  const salt = storedHash.slice(0, idx);
  const candidate = await hashLocalPassword(password, salt);
  if (candidate.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}

class ServerUnreachableError extends Error {
  reason: string;
  constructor(reason = 'Server unreachable') {
    super('SERVER_UNREACHABLE');
    this.reason = reason;
  }
}

function isLocalCapacitorShell(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'file:' || window.location.protocol === 'capacitor:') return true;
  const isCapacitor = Boolean(
    (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
  );
  if (isCapacitor && window.location.hostname === 'localhost' && !window.location.port) {
    return true;
  }
  return false;
}

async function fetchJsonOrThrowUnreachable<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<{ res: Response; data: T }> {
  const apiBase = getApiBase();
  if (!apiBase && isLocalCapacitorShell()) {
    throw new ServerUnreachableError(
      'App is running locally on the phone without a Nuuge Server URL configured.',
    );
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${apiBase}${path}`, {
      cache: 'no-store',
      credentials: apiBase ? 'omit' : 'same-origin',
      ...init,
      signal: controller.signal,
    });
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ServerUnreachableError(`Server warming up or unavailable (HTTP ${res.status}).`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new ServerUnreachableError(
        `Unexpected ${contentType || 'non-JSON'} response (HTTP ${res.status}).`,
      );
    }
    const data = (await res.json()) as T;
    return { res, data };
  } catch (err) {
    if (err instanceof ServerUnreachableError) throw err;
    const msg = err instanceof Error ? err.message : 'Network request failed';
    throw new ServerUnreachableError(msg || 'Network request failed.');
  } finally {
    window.clearTimeout(timeout);
  }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/* ======================== Support Contact ======================== */

export async function apiGetSupportContact(): Promise<SupportContact> {
  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<{ supportContact?: SupportContact }>(
      '/api/support-contact',
    );
    if (res.ok && data?.supportContact) {
      const rawApk = sanitizeApkUrl(data.supportContact.apkUrl);
      const clean: SupportContact = {
        whatsapp: String(data.supportContact.whatsapp || '').replace(/\D/g, ''),
        email: String(data.supportContact.email || '').trim(),
        apkUrl:
          !rawApk || rawApk.includes('hamse9987/nuuge01/releases')
            ? DEFAULT_APK_URL
            : rawApk,
      };
      writeCachedSupport(clean);
      return clean;
    }
  } catch {
    // Return cached support contact when offline
  }
  return readCachedSupport();
}

/* ======================== User Auth & Server-Verified Activation ======================== */

export async function apiUserRegister(input: {
  email: string;
  fullName: string;
  phone: string;
  password: string;
  deviceId: string;
  deviceName: string;
}): Promise<{
  ok: boolean;
  error?: string;
  token?: string;
  user?: UserProfile;
  activated?: boolean;
  activation?: UserActivation | null;
  activationReason?: string | null;
  syncedToServer?: boolean;
}> {
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const fullName = input.fullName.trim().slice(0, 80);
  const phone = input.phone.trim().slice(0, 32);
  const deviceName = input.deviceName.trim().slice(0, 80) || 'Android Phone';

  if (!isValidEmail(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (input.password.length < 6 || input.password.length > 128) {
    return { ok: false, error: 'Password must be 6 to 128 characters.' };
  }

  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<{
      error?: string;
      token?: string;
      user?: UserProfile;
      activated?: boolean;
      activation?: UserActivation | null;
      activationReason?: string | null;
    }>('/api/user/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        fullName,
        phone,
        password: input.password,
        deviceId: input.deviceId,
        deviceName,
      }),
    });
    if (!res.ok) {
      return { ok: false, error: data.error || 'Registration failed.' };
    }
    if (data.user) {
      const localUsers = readLocalUsers();
      if (!localUsers.some((u) => u.email === email)) {
        localUsers.unshift({
          id: data.user.id,
          email,
          fullName,
          phone,
          passwordHash: await hashLocalPassword(input.password),
          status: 'active',
          boundDeviceId: input.deviceId,
          boundDeviceName: deviceName,
          activeKeyCode: data.user.activeKeyCode ?? null,
          createdAt: Date.now(),
          lastLoginAt: Date.now(),
        });
        writeLocalUsers(localUsers);
      }
    }
    return {
      ok: true,
      token: data.token,
      user: data.user,
      activated: Boolean(data.activated),
      activation: data.activation ?? null,
      activationReason: data.activationReason ?? null,
      syncedToServer: true,
    };
  } catch (err) {
    if (!(err instanceof ServerUnreachableError)) {
      return { ok: false, error: 'Registration failed.' };
    }
  }

  // Fallback: save profile locally when server is unreachable so user advances to Activate your license
  const localUsers = readLocalUsers();
  if (localUsers.some((u) => u.email === email)) {
    return { ok: false, error: 'An account with this email already exists on this phone. Sign in instead.' };
  }
  const cleanPhoneDigits = normalizePhoneDigits(phone);
  if (
    cleanPhoneDigits.length >= 6 &&
    localUsers.some((u) => normalizePhoneDigits(u.phone) === cleanPhoneDigits)
  ) {
    return {
      ok: false,
      error: 'This phone number is already registered. Only one email and one phone are allowed.',
    };
  }
  if (localUsers.some((u) => getLocalUserAllowedDevices(u).some((d) => d.deviceId === input.deviceId))) {
    return {
      ok: false,
      error: 'This phone is already locked to another account. Only one email per phone is allowed.',
    };
  }
  const now = Date.now();
  const entry: LocalUserProfileEntry = {
    id: makeUuid(),
    email,
    fullName,
    phone,
    passwordHash: await hashLocalPassword(input.password),
    status: 'active',
    boundDeviceId: input.deviceId,
    boundDeviceName: deviceName,
    maxDevices: 1,
    allowedDevices: [
      {
        deviceId: input.deviceId,
        deviceName,
        activatedAt: now,
        lastSeenAt: now,
      },
    ],
    createdAt: now,
    lastLoginAt: now,
  };
  localUsers.unshift(entry);
  writeLocalUsers(localUsers);

  return {
    ok: true,
    token: `local-user:${entry.id}:${input.deviceId}`,
    user: {
      id: entry.id,
      email: entry.email,
      fullName: entry.fullName,
      phone: entry.phone,
      status: 'active',
      boundDeviceId: entry.boundDeviceId,
      boundDeviceName: entry.boundDeviceName,
      activeKeyCode: null,
    },
    activated: false,
    activation: null,
    activationReason: null,
    syncedToServer: false,
  };
}

export async function apiUserLogin(input: {
  email: string;
  password: string;
  deviceId: string;
  deviceName: string;
}): Promise<{
  ok: boolean;
  error?: string;
  token?: string;
  user?: UserProfile;
  activated?: boolean;
  activation?: UserActivation | null;
  activationReason?: string | null;
}> {
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const deviceName = input.deviceName.trim().slice(0, 80) || 'Android Phone';

  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<{
      error?: string;
      token?: string;
      user?: UserProfile;
      activated?: boolean;
      activation?: UserActivation | null;
      activationReason?: string | null;
    }>('/api/user/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: input.password,
        deviceId: input.deviceId,
        deviceName,
      }),
    });
    if (!res.ok) {
      return { ok: false, error: data.error || 'Authentication failed.' };
    }
    return {
      ok: true,
      token: data.token,
      user: data.user,
      activated: Boolean(data.activated),
      activation: data.activation ?? null,
      activationReason: data.activationReason ?? null,
    };
  } catch (err) {
    if (!(err instanceof ServerUnreachableError)) {
      return { ok: false, error: 'Authentication failed.' };
    }
  }

  // Fallback for locally saved profile when server is unreachable
  const localUsers = readLocalUsers();
  const found = localUsers.find((u) => u.email === email);
  if (!found || !found.passwordHash || !(await verifyLocalPassword(input.password, found.passwordHash))) {
    return { ok: false, error: 'Incorrect email or password.' };
  }
  if (found.status === 'revoked') {
    return { ok: false, error: 'This account has been revoked by the administrator.' };
  }
  if (found.status === 'suspended') {
    return { ok: false, error: 'This account is suspended. Contact your administrator.' };
  }

  // Enforce per-user mobile device limit (defaults to 1 mobile unless Admin allows more)
  const now = Date.now();
  const maxAllowed = getLocalUserMaxDevices(found);
  const allowedDevices = [...getLocalUserAllowedDevices(found)];
  const existingDevice = allowedDevices.find((d) => d.deviceId === input.deviceId);
  if (existingDevice) {
    existingDevice.lastSeenAt = now;
    existingDevice.deviceName = deviceName;
    found.allowedDevices = allowedDevices;
    if (!found.boundDeviceId) {
      found.boundDeviceId = input.deviceId;
      found.boundDeviceName = deviceName;
    }
    found.maxDevices = maxAllowed;
  } else if (allowedDevices.length < maxAllowed) {
    const otherAccountOnDevice = localUsers.find(
      (u) => u.id !== found.id && getLocalUserAllowedDevices(u).some((d) => d.deviceId === input.deviceId),
    );
    if (otherAccountOnDevice) {
      return {
        ok: false,
        error: 'This phone is already bound to another email. Only one email per phone is allowed.',
      };
    }
    allowedDevices.push({
      deviceId: input.deviceId,
      deviceName,
      activatedAt: now,
      lastSeenAt: now,
    });
    found.allowedDevices = allowedDevices;
    if (!found.boundDeviceId) {
      found.boundDeviceId = input.deviceId;
      found.boundDeviceName = deviceName;
    }
    found.maxDevices = maxAllowed;
  } else {
    const names = allowedDevices.map((d) => d.deviceName).join(', ') || found.boundDeviceName || 'registered mobile';
    return {
      ok: false,
      error:
        maxAllowed === 1
          ? `This email cannot be shared — it is locked to 1 mobile phone only (${names}).`
          : `This email has reached its limit of ${maxAllowed} mobile phones (${names}). Only Admin can allow more phones.`,
    };
  }

  const localKeys = readLocalKeys();
  let activation: UserActivation | null = null;
  let activationReason: string | null = null;
  if (found.activeKeyCode) {
    const linkedKey = localKeys.find((k) => k.keyCode === found.activeKeyCode);
    if (linkedKey) {
      const keyMaxAllowed = Math.max(maxAllowed, clampLocalMaxDevices(linkedKey.maxDevices));
      linkedKey.maxDevices = keyMaxAllowed;
      const sameKeyDevice = linkedKey.boundDevices.find((d) => d.deviceId === input.deviceId);
      if (sameKeyDevice) {
        sameKeyDevice.lastSeenAt = now;
        sameKeyDevice.deviceName = deviceName;
      } else if (linkedKey.boundDevices.length < keyMaxAllowed) {
        linkedKey.boundDevices.push({
          deviceId: input.deviceId,
          deviceName,
          activatedAt: now,
          lastSeenAt: now,
        });
      } else {
        const names = linkedKey.boundDevices.map((d) => d.deviceName).join(', ');
        return {
          ok: false,
          error:
            keyMaxAllowed === 1
              ? `This email and key are already locked to another mobile phone (${names}).`
              : `This Active Key has reached its limit of ${keyMaxAllowed} mobile phones (${names}). Only Admin can allow more phones.`,
        };
      }
      if (linkedKey.status === 'active' && (linkedKey.expiresAt === null || linkedKey.expiresAt > now)) {
        activation = {
          keyCode: linkedKey.keyCode,
          recipientName: linkedKey.recipientName,
          status: linkedKey.status,
          expiresAt: linkedKey.expiresAt,
        };
      } else {
        activationReason =
          linkedKey.status !== 'active'
            ? `Key is ${linkedKey.status}.`
            : 'This Active Key has expired.';
      }
    }
  }
  found.lastLoginAt = now;
  writeLocalUsers(localUsers);
  writeLocalKeys(localKeys);

  return {
    ok: true,
    token: `local-user:${found.id}:${input.deviceId}`,
    user: {
      id: found.id,
      email: found.email,
      fullName: found.fullName,
      phone: found.phone,
      status: found.status ?? 'active',
      boundDeviceId: found.boundDeviceId,
      boundDeviceName: found.boundDeviceName,
      maxDevices: getLocalUserMaxDevices(found),
      allowedDevices: getLocalUserAllowedDevices(found),
      activeKeyCode: found.activeKeyCode ?? null,
    },
    activated: Boolean(activation),
    activation,
    activationReason,
  };
}

export async function apiUserActivateKey(input: {
  token: string;
  keyCode: string;
  deviceId: string;
  deviceName: string;
  userEmail?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  token?: string;
  user?: UserProfile;
  activation?: UserActivation;
}> {
  const cleanKey = normalizeNuugeKeyCode(input.keyCode);
  const deviceName = input.deviceName.trim().slice(0, 80) || 'Android Phone';
  const emailLower = (input.userEmail || '').trim().toLowerCase();
  const localProfile = emailLower
    ? readLocalUsers().find((u) => u.email === emailLower)
    : undefined;

  const activateDirect = async () => {
    const { res, data } = await fetchJsonOrThrowUnreachable<{
      error?: string;
      token?: string;
      activated?: boolean;
      user?: UserProfile;
      activation?: UserActivation;
    }>('/api/user/activate-direct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyCode: cleanKey,
        deviceId: input.deviceId,
        deviceName,
        email: emailLower || undefined,
        fullName: localProfile?.fullName || undefined,
        phone: localProfile?.phone || undefined,
      }),
    });
    if (!res.ok || !data.activated) {
      return { ok: false, error: data.error || 'Could not activate license.' };
    }
    return {
      ok: true,
      token: data.token,
      user: data.user,
      activation: data.activation,
    };
  };

  try {
    if (input.token.startsWith('local-user:')) {
      return await activateDirect();
    }

    const { res, data } = await fetchJsonOrThrowUnreachable<{
      error?: string;
      activated?: boolean;
      user?: UserProfile;
      activation?: UserActivation;
    }>('/api/user/activate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.token}`,
      },
      body: JSON.stringify({
        keyCode: cleanKey,
        deviceName,
      }),
    });
    if (res.status === 401) {
      return await activateDirect();
    }
    if (!res.ok || !data.activated) {
      return { ok: false, error: data.error || 'Could not activate license.' };
    }
    return { ok: true, user: data.user, activation: data.activation };
  } catch (err) {
    if (!(err instanceof ServerUnreachableError)) {
      return { ok: false, error: 'Could not activate license.' };
    }
  }

  // Offline license activation fallback using local Admin keys or signed Nuuge Active Key
  if (!cleanKey || cleanKey.length < 8) {
    return { ok: false, error: 'Enter a valid Nuuge Active Key (e.g. NG-XXXX-XXXX-XXXX).' };
  }

  const keys = readLocalKeys();
  const users = readLocalUsers();
  let record = keys.find((k) => k.keyCode === cleanKey);

  if (!record) {
    const check = verifyStructuredKeyCode(cleanKey);
    if (!check.valid) {
      return { ok: false, error: 'Invalid Active Key. Check the key sent by your admin.' };
    }
    if (check.expiresAt !== null && check.expiresAt <= Date.now()) {
      return { ok: false, error: 'This Active Key has expired.' };
    }
    record = {
      id: makeUuid(),
      keyCode: cleanKey,
      recipientName: localProfile?.fullName || deviceName,
      recipientContact: localProfile?.phone || emailLower || '',
      status: 'unused',
      maxDevices: 1,
      boundDevices: [],
      assignedEmail: emailLower || null,
      createdAt: Date.now(),
      expiresAt: check.expiresAt,
      notes: 'Activated offline',
    };
    keys.unshift(record);
  }

  if (record.status === 'revoked') {
    return { ok: false, error: 'This Active Key has been revoked.' };
  }
  if (record.status === 'suspended') {
    return { ok: false, error: 'This Active Key is currently suspended.' };
  }
  if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
    return { ok: false, error: 'This Active Key has expired.' };
  }
  if (emailLower && record.assignedEmail && record.assignedEmail !== emailLower) {
    return {
      ok: false,
      error: `This Active Key is already bound to another email (${record.assignedEmail}).`,
    };
  }

  const targetEmail =
    record.assignedEmail?.trim().toLowerCase() ||
    emailLower ||
    `key-${input.deviceId.slice(0, 8).toLowerCase()}@device.nuuge`;

  let userEntry = users.find((u) => u.email === targetEmail);
  const effectiveMaxDevices = userEntry
    ? Math.max(getLocalUserMaxDevices(userEntry), clampLocalMaxDevices(record.maxDevices))
    : clampLocalMaxDevices(record.maxDevices);

  const now = Date.now();
  record.maxDevices = effectiveMaxDevices;
  const existingDevice = record.boundDevices.find((d) => d.deviceId === input.deviceId);
  if (existingDevice) {
    existingDevice.lastSeenAt = now;
    existingDevice.deviceName = deviceName;
  } else {
    if (record.boundDevices.length >= effectiveMaxDevices) {
      return {
        ok: false,
        error:
          effectiveMaxDevices === 1
            ? 'This Active Key is locked to 1 mobile phone only and cannot be shared.'
            : `This Active Key has reached its limit of ${effectiveMaxDevices} mobile phones. Only Admin can allow more phones.`,
      };
    }
    record.boundDevices.push({
      deviceId: input.deviceId,
      deviceName,
      activatedAt: now,
      lastSeenAt: now,
    });
  }

  record.status = 'active';
  if (!record.assignedEmail) record.assignedEmail = targetEmail;

  if (userEntry) {
    if (userEntry.status === 'revoked' || userEntry.status === 'suspended') {
      return { ok: false, error: `Account is ${userEntry.status}.` };
    }
    const existingAllowed = [...getLocalUserAllowedDevices(userEntry)];
    const existingUserDevice = existingAllowed.find((d) => d.deviceId === input.deviceId);
    if (existingUserDevice) {
      existingUserDevice.lastSeenAt = now;
      existingUserDevice.deviceName = deviceName;
    } else if (existingAllowed.length < effectiveMaxDevices) {
      const otherUserOnPhone = users.find(
        (u) => u.id !== userEntry!.id && getLocalUserAllowedDevices(u).some((d) => d.deviceId === input.deviceId),
      );
      if (otherUserOnPhone) {
        return {
          ok: false,
          error: 'This phone is already bound to another email. Only one email per phone is allowed.',
        };
      }
      existingAllowed.push({
        deviceId: input.deviceId,
        deviceName,
        activatedAt: now,
        lastSeenAt: now,
      });
    } else {
      const names = existingAllowed.map((d) => d.deviceName).join(', ') || userEntry.boundDeviceName || 'registered mobile';
      return {
        ok: false,
        error:
          effectiveMaxDevices === 1
            ? `This email cannot be shared — it is locked to 1 mobile phone only (${names}).`
            : `This email has reached its limit of ${effectiveMaxDevices} mobile phones (${names}). Only Admin can allow more phones.`,
      };
    }
    if (!userEntry.boundDeviceId) {
      userEntry.boundDeviceId = input.deviceId;
      userEntry.boundDeviceName = deviceName;
    }
    userEntry.maxDevices = effectiveMaxDevices;
    userEntry.allowedDevices = existingAllowed;
    userEntry.activeKeyCode = record.keyCode;
    userEntry.lastLoginAt = now;
  } else {
    const otherUserOnPhone = users.find((u) =>
      getLocalUserAllowedDevices(u).some((d) => d.deviceId === input.deviceId),
    );
    if (otherUserOnPhone) {
      return {
        ok: false,
        error: 'This phone is already bound to another email. Only one email per phone is allowed.',
      };
    }
    userEntry = {
      id: makeUuid(),
      email: targetEmail,
      fullName: record.recipientName || deviceName,
      phone: record.recipientContact || '',
      passwordHash: '',
      status: 'active',
      boundDeviceId: input.deviceId,
      boundDeviceName: deviceName,
      maxDevices: effectiveMaxDevices,
      allowedDevices: [
        {
          deviceId: input.deviceId,
          deviceName,
          activatedAt: now,
          lastSeenAt: now,
        },
      ],
      activeKeyCode: record.keyCode,
      createdAt: now,
      lastLoginAt: now,
    };
    users.unshift(userEntry);
  }

  writeLocalKeys(keys);
  writeLocalUsers(users);

  return {
    ok: true,
    token: input.token || `local-user:${userEntry.id}:${input.deviceId}`,
    user: {
      id: userEntry.id,
      email: userEntry.email,
      fullName: userEntry.fullName,
      phone: userEntry.phone,
      status: userEntry.status ?? 'active',
      boundDeviceId: userEntry.boundDeviceId,
      boundDeviceName: userEntry.boundDeviceName,
      maxDevices: getLocalUserMaxDevices(userEntry),
      allowedDevices: getLocalUserAllowedDevices(userEntry),
      activeKeyCode: userEntry.activeKeyCode ?? null,
    },
    activation: {
      keyCode: record.keyCode,
      recipientName: record.recipientName,
      status: record.status,
      expiresAt: record.expiresAt,
    },
  };
}

/**
 * Verifies the user's Active Key & phone lock:
 * - Online: verifies against the owner server (so revocations/suspensions apply immediately).
 * - Offline: checks local Admin activation on this device or trusts an already-verified local activation until expiry.
 */
export async function apiUserVerifyMe(input: {
  token: string;
  deviceId: string;
  cachedUser: UserProfile | null;
  cachedActivation: UserActivation | null;
}): Promise<{
  ok: boolean;
  signOut?: boolean;
  needsActivation?: boolean;
  error?: string;
  user?: UserProfile;
  activation?: UserActivation | null;
}> {
  if (!input.token.startsWith('local-user:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        user?: UserProfile;
        activated?: boolean;
        activation?: UserActivation | null;
        activationReason?: string | null;
      }>('/api/user/me', {
        headers: { Authorization: `Bearer ${input.token}` },
      });
      if (!res.ok) {
        return {
          ok: false,
          signOut: true,
          error: data.error || 'Session or phone lock invalid.',
        };
      }
      if (!data.activated || !data.activation) {
        return {
          ok: false,
          needsActivation: true,
          error: data.activationReason || 'Your Active Key is no longer active.',
        };
      }
      return {
        ok: true,
        user: data.user,
        activation: data.activation,
      };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, signOut: true, error: 'Session verification failed.' };
      }
    }
  }

  // Check if local Admin activated this user on the same device
  if (input.cachedUser) {
    const localUsers = readLocalUsers();
    const localKeys = readLocalKeys();
    const localUser = localUsers.find(
      (u) => u.id === input.cachedUser!.id || u.email === input.cachedUser!.email,
    );
    if (localUser) {
      if (localUser.status === 'revoked' || localUser.status === 'suspended') {
        return {
          ok: false,
          signOut: true,
          error: `Account is ${localUser.status}.`,
        };
      }
      const allowedDevices = getLocalUserAllowedDevices(localUser);
      if (
        allowedDevices.length > 0 &&
        !allowedDevices.some((d) => d.deviceId === input.deviceId)
      ) {
        return {
          ok: false,
          signOut: true,
          error: 'This email is locked to another mobile phone or reset by admin.',
        };
      }
      if (localUser.activeKeyCode) {
        const keyRec = localKeys.find((k) => k.keyCode === localUser.activeKeyCode);
        if (
          keyRec &&
          keyRec.boundDevices.length > 0 &&
          !keyRec.boundDevices.some((d) => d.deviceId === input.deviceId)
        ) {
          return {
            ok: false,
            signOut: true,
            error: 'This Active Key is locked to other mobile phone(s).',
          };
        }
        if (
          keyRec &&
          keyRec.status === 'active' &&
          (keyRec.expiresAt === null || keyRec.expiresAt > Date.now())
        ) {
          return {
            ok: true,
            user: {
              id: localUser.id,
              email: localUser.email,
              fullName: localUser.fullName,
              phone: localUser.phone,
              status: localUser.status ?? 'active',
              boundDeviceId: localUser.boundDeviceId,
              boundDeviceName: localUser.boundDeviceName,
              maxDevices: getLocalUserMaxDevices(localUser),
              allowedDevices,
              activeKeyCode: localUser.activeKeyCode,
            },
            activation: {
              keyCode: keyRec.keyCode,
              recipientName: keyRec.recipientName,
              status: keyRec.status,
              expiresAt: keyRec.expiresAt,
            },
          };
        }
      }
    }
  }

  // Offline continuation ONLY for phones already verified & bound to an active key
  if (input.cachedUser && input.cachedActivation) {
    const cachedAllowed = getLocalUserAllowedDevices({
      allowedDevices: input.cachedUser.allowedDevices,
      boundDeviceId: input.cachedUser.boundDeviceId,
      boundDeviceName: input.cachedUser.boundDeviceName,
      createdAt: 0,
    });
    if (
      cachedAllowed.length > 0 &&
      !cachedAllowed.some((d) => d.deviceId === input.deviceId)
    ) {
      return {
        ok: false,
        signOut: true,
        error: 'This key is bound to another phone.',
      };
    }
    if (
      input.cachedActivation.expiresAt !== null &&
      input.cachedActivation.expiresAt <= Date.now()
    ) {
      return {
        ok: false,
        needsActivation: true,
        error: 'Your Active Key has expired.',
      };
    }
    return {
      ok: true,
      user: input.cachedUser,
      activation: input.cachedActivation,
    };
  }

  return {
    ok: false,
    needsActivation: true,
    error: 'License activation required.',
  };
}

/* ======================== Owner Admin Portal APIs (Server + Offline Owner Verifier) ======================== */

export async function apiAdminStatus(adminToken: string | null): Promise<{
  status: AdminStatusResponse;
  offline: boolean;
  offlineMode?: boolean;
  offlineReason?: string;
}> {
  let lastReason = 'Could not reach the Nuuge server.';
  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<AdminStatusResponse>(
      '/api/admin/status',
      {
        headers:
          adminToken && !adminToken.startsWith('local-admin:')
            ? { Authorization: `Bearer ${adminToken}` }
            : undefined,
      },
    );
    if (res.ok) {
      return { status: data, offline: false, offlineMode: false };
    }
    lastReason = `HTTP ${res.status}`;
  } catch (err) {
    lastReason =
      err instanceof ServerUnreachableError ? err.reason : 'Could not reach the Nuuge server.';
  }

  // If server is unreachable, allow Owner sign-in offline ONLY when a build/cached owner verifier exists.
  // Never allow open "Set Admin Password" claim offline.
  if (hasAnyOwnerVerifier()) {
    return {
      offline: false,
      offlineMode: true,
      offlineReason: lastReason,
      status: {
        hasEnvPassword: true,
        isClaimed: true,
        authenticated: Boolean(adminToken && adminToken.startsWith('local-admin:')),
      },
    };
  }

  return {
    offline: true,
    offlineMode: true,
    offlineReason: lastReason,
    status: {
      hasEnvPassword: true,
      isClaimed: true,
      authenticated: false,
    },
  };
}

export async function apiAdminClaim(password: string): Promise<{
  ok: boolean;
  token?: string;
  error?: string;
}> {
  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<{ token?: string; error?: string }>(
      '/api/admin/claim',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      },
    );
    if (!res.ok) {
      return { ok: false, error: data.error || 'Could not claim admin password.' };
    }
    void saveCachedOwnerVerifier(password);
    return { ok: true, token: data.token };
  } catch {
    return { ok: false, error: 'Owner server unreachable. Claiming a new admin password is disabled offline.' };
  }
}

export async function apiAdminLogin(password: string): Promise<{
  ok: boolean;
  token?: string;
  offlineMode?: boolean;
  error?: string;
}> {
  try {
    const { res, data } = await fetchJsonOrThrowUnreachable<{ token?: string; error?: string }>(
      '/api/admin/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      },
    );
    if (!res.ok) {
      return { ok: false, error: data.error || 'Invalid admin password.' };
    }
    void saveCachedOwnerVerifier(password);
    return { ok: true, token: data.token, offlineMode: false };
  } catch (err) {
    if (!(err instanceof ServerUnreachableError)) {
      return { ok: false, error: 'Invalid admin password.' };
    }
  }

  if (!hasAnyOwnerVerifier()) {
    return {
      ok: false,
      error: 'Owner server unreachable and no offline owner password is configured in this build.',
    };
  }
  const ok = await verifyOwnerPasswordOffline(password);
  if (!ok) {
    return { ok: false, error: 'Incorrect admin password.' };
  }
  return {
    ok: true,
    token: `local-admin:${makeUuid()}`,
    offlineMode: true,
  };
}

export async function apiAdminOverview(adminToken: string): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  keys?: ActivationKeyRecord[];
  users?: AdminUserRecord[];
  supportContact?: SupportContact;
}> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        keys: ActivationKeyRecord[];
        users: AdminUserRecord[];
        supportContact?: SupportContact;
      }>('/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) return { ok: false, unauthorized: true };
      if (res.ok) {
        return {
          ok: true,
          keys: data.keys,
          users: data.users,
          supportContact: data.supportContact,
        };
      }
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false };
      }
    }
  }

  const keys = [...readLocalKeys()].sort((a, b) => b.createdAt - a.createdAt);
  const users = localUsersToAdminRecords(readLocalUsers(), keys);
  return {
    ok: true,
    keys,
    users,
    supportContact: readCachedSupport(),
  };
}

export async function apiAdminSaveSupportContact(
  adminToken: string,
  input: { whatsapp: string; email: string; apkUrl?: string },
): Promise<{ ok: boolean; error?: string; supportContact?: SupportContact }> {
  const rawApk = (input.apkUrl ?? '').trim();
  const cleanApk = sanitizeApkUrl(rawApk);
  if (rawApk && !cleanApk) {
    return { ok: false, error: 'Enter a valid APK download link starting with https:// or http://.' };
  }
  const clean: SupportContact = {
    whatsapp: input.whatsapp.replace(/\D/g, '').slice(0, 18),
    email: input.email.trim().toLowerCase().slice(0, 120),
    apkUrl: cleanApk,
  };
  if (clean.email && !isValidEmail(clean.email)) {
    return { ok: false, error: 'Enter a valid support email address.' };
  }
  if (input.whatsapp.trim() && (clean.whatsapp.length < 7 || clean.whatsapp.length > 18)) {
    return { ok: false, error: 'Enter a valid WhatsApp number with country code (e.g. 252657...).' };
  }

  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        supportContact?: SupportContact;
      }>('/api/admin/support-contact', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          whatsapp: input.whatsapp,
          email: input.email,
          apkUrl: cleanApk,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not save support contact.' };
      }
      if (data.supportContact) writeCachedSupport(data.supportContact);
      return { ok: true, supportContact: data.supportContact };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, error: 'Could not save support contact.' };
      }
    }
  }

  writeCachedSupport(clean);
  return { ok: true, supportContact: clean };
}

export async function apiAdminCreateKey(
  adminToken: string,
  input: {
    recipientName: string;
    recipientContact: string;
    validDays: number | null;
    maxDevices: number;
    notes: string;
  },
): Promise<{ ok: boolean; error?: string; key?: ActivationKeyRecord }> {
  const cleanMax = clampLocalMaxDevices(input.maxDevices ?? 1);
  const payload = { ...input, maxDevices: cleanMax };
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        key?: ActivationKeyRecord;
      }>('/api/admin/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to generate key.' };
      }
      return { ok: true, key: data.key };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, error: 'Failed to generate key.' };
      }
    }
  }

  const recipientName = input.recipientName.trim().slice(0, 80);
  if (!recipientName) return { ok: false, error: 'Recipient name is required.' };
  const validDays =
    input.validDays !== null && Number.isFinite(input.validDays) && input.validDays > 0
      ? Math.min(3650, Math.floor(input.validDays))
      : null;
  const expiresAt = validDays ? Date.now() + validDays * 24 * 60 * 60 * 1000 : null;
  const keys = readLocalKeys();
  const record: ActivationKeyRecord = {
    id: makeUuid(),
    keyCode: generateLocalKeyCode(validDays, keys),
    recipientName,
    recipientContact: input.recipientContact.trim().slice(0, 80),
    status: 'unused',
    maxDevices: cleanMax,
    boundDevices: [],
    assignedEmail: null,
    createdAt: Date.now(),
    expiresAt,
    notes: input.notes.trim().slice(0, 200),
  };
  keys.unshift(record);
  writeLocalKeys(keys);
  return { ok: true, key: record };
}

export async function apiAdminUpdateKey(
  adminToken: string,
  id: string,
  patch: { status?: KeyStatus; extendDays?: number },
): Promise<{ ok: boolean; key?: ActivationKeyRecord }> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{ key?: ActivationKeyRecord }>(
        `/api/admin/keys/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(patch),
        },
      );
      if (res.ok && data.key) return { ok: true, key: data.key };
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const keys = readLocalKeys();
  const record = keys.find((k) => k.id === id);
  if (!record) return { ok: false };
  if (patch.status) {
    if (patch.status === 'active' && record.boundDevices.length === 0 && !record.assignedEmail) {
      record.status = 'unused';
    } else {
      record.status = patch.status;
    }
  }
  if (patch.extendDays && Number.isFinite(patch.extendDays) && patch.extendDays > 0) {
    const base = record.expiresAt && record.expiresAt > Date.now() ? record.expiresAt : Date.now();
    record.expiresAt = base + Math.floor(patch.extendDays) * 24 * 60 * 60 * 1000;
  }
  writeLocalKeys(keys);
  return { ok: true, key: record };
}

export async function apiAdminUnbindKey(adminToken: string, id: string): Promise<boolean> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res } = await fetchJsonOrThrowUnreachable(
        `/api/admin/keys/${encodeURIComponent(id)}/unbind`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({}),
        },
      );
      return res.ok;
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return false;
    }
  }

  const keys = readLocalKeys();
  const record = keys.find((k) => k.id === id);
  if (!record) return false;
  record.boundDevices = [];
  record.assignedEmail = null;
  if (record.status === 'active') record.status = 'unused';
  const users = readLocalUsers();
  for (const u of users) {
    if (u.activeKeyCode === record.keyCode) u.activeKeyCode = null;
  }
  writeLocalKeys(keys);
  writeLocalUsers(users);
  return true;
}

export async function apiAdminDeleteKey(adminToken: string, id: string): Promise<boolean> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res } = await fetchJsonOrThrowUnreachable(
        `/api/admin/keys/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      return res.ok;
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return false;
    }
  }

  const keys = readLocalKeys();
  const target = keys.find((k) => k.id === id);
  if (!target) return false;
  writeLocalKeys(keys.filter((k) => k.id !== id));
  const users = readLocalUsers();
  for (const u of users) {
    if (u.activeKeyCode === target.keyCode) u.activeKeyCode = null;
  }
  writeLocalUsers(users);
  return true;
}

export async function apiAdminUpdateUserStatus(
  adminToken: string,
  id: string,
  status: UserStatus,
): Promise<{ ok: boolean; user?: AdminUserRecord }> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{ user?: AdminUserRecord }>(
        `/api/admin/users/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ status }),
        },
      );
      if (res.ok && data.user) return { ok: true, user: data.user };
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const users = readLocalUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return { ok: false };
  target.status = status;
  writeLocalUsers(users);
  return { ok: true, user: localUsersToAdminRecords([target], readLocalKeys())[0] };
}

export async function apiAdminUnbindUserDevice(
  adminToken: string,
  id: string,
): Promise<{ ok: boolean; user?: AdminUserRecord }> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{ user?: AdminUserRecord }>(
        `/api/admin/users/${encodeURIComponent(id)}/unbind-device`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      if (res.ok && data.user) return { ok: true, user: data.user };
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const users = readLocalUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return { ok: false };
  target.boundDeviceId = null;
  target.boundDeviceName = null;
  target.allowedDevices = [];
  writeLocalUsers(users);
  const keys = readLocalKeys();
  for (const k of keys) {
    if (k.assignedEmail === target.email && k.status !== 'revoked') {
      k.boundDevices = [];
    }
  }
  writeLocalKeys(keys);
  return { ok: true, user: localUsersToAdminRecords([target], keys)[0] };
}

export async function apiAdminCreateUser(
  adminToken: string,
  input: {
    email: string;
    fullName: string;
    phone: string;
    password: string;
    validDays: number | 'lifetime' | 'none';
    activateNow: boolean;
    maxDevices?: number;
  },
): Promise<{ ok: boolean; error?: string; user?: AdminUserRecord; key?: ActivationKeyRecord | null }> {
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const fullName = input.fullName.trim().slice(0, 80);
  const phone = input.phone.trim().slice(0, 32);
  const maxDevices = clampLocalMaxDevices(input.maxDevices ?? 1);

  if (!isValidEmail(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (input.password.length < 6 || input.password.length > 128) {
    return { ok: false, error: 'Password must be 6 to 128 characters.' };
  }

  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        user?: AdminUserRecord;
        key?: ActivationKeyRecord | null;
      }>('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          email,
          fullName,
          phone,
          password: input.password,
          validDays: input.validDays,
          activateNow: input.activateNow,
          maxDevices,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not create user.' };
      }
      return { ok: true, user: data.user, key: data.key ?? null };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, error: 'Could not create user.' };
      }
    }
  }

  const users = readLocalUsers();
  if (users.some((u) => u.email === email)) {
    return { ok: false, error: 'An account with this email already exists.' };
  }
  const cleanPhoneDigits = normalizePhoneDigits(phone);
  if (
    cleanPhoneDigits.length >= 6 &&
    users.some((u) => normalizePhoneDigits(u.phone) === cleanPhoneDigits)
  ) {
    return { ok: false, error: 'This phone number is already registered to another account.' };
  }

  const now = Date.now();
  const keys = readLocalKeys();
  let keyRecord: ActivationKeyRecord | null = null;
  if (input.validDays !== 'none') {
    const parsedDays =
      input.validDays === 'lifetime'
        ? null
        : Math.max(1, Math.min(3650, Math.floor(Number(input.validDays) || 30)));
    const expiresAt = parsedDays ? now + parsedDays * 24 * 60 * 60 * 1000 : null;
    keyRecord = {
      id: makeUuid(),
      keyCode: generateLocalKeyCode(parsedDays, keys),
      recipientName: fullName || email,
      recipientContact: phone || email,
      status: input.activateNow ? 'active' : 'unused',
      maxDevices,
      boundDevices: [],
      assignedEmail: email,
      createdAt: now,
      expiresAt,
      notes: input.activateNow ? 'Created & activated by admin' : 'Created by admin with password',
    };
    keys.unshift(keyRecord);
    writeLocalKeys(keys);
  }

  const entry: LocalUserProfileEntry = {
    id: makeUuid(),
    email,
    fullName,
    phone,
    passwordHash: await hashLocalPassword(input.password),
    status: 'active',
    boundDeviceId: null,
    boundDeviceName: null,
    maxDevices,
    allowedDevices: [],
    activeKeyCode: input.activateNow && keyRecord ? keyRecord.keyCode : null,
    createdAt: now,
    lastLoginAt: 0,
  };
  users.unshift(entry);
  writeLocalUsers(users);
  return {
    ok: true,
    user: localUsersToAdminRecords([entry], keys)[0],
    key: keyRecord,
  };
}

export async function apiAdminSetUserPassword(
  adminToken: string,
  id: string,
  password: string,
): Promise<{ ok: boolean; error?: string; user?: AdminUserRecord }> {
  if (password.length < 6 || password.length > 128) {
    return { ok: false, error: 'Password must be 6 to 128 characters.' };
  }
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        user?: AdminUserRecord;
      }>(`/api/admin/users/${encodeURIComponent(id)}/password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not update password.' };
      }
      return { ok: true, user: data.user };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, error: 'Could not update password.' };
      }
    }
  }

  const users = readLocalUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return { ok: false, error: 'User account not found.' };
  target.passwordHash = await hashLocalPassword(password);
  writeLocalUsers(users);
  return { ok: true, user: localUsersToAdminRecords([target], readLocalKeys())[0] };
}

export async function apiAdminSetUserMaxDevices(
  adminToken: string,
  id: string,
  maxDevices: number,
): Promise<{ ok: boolean; user?: AdminUserRecord }> {
  const cleanMax = clampLocalMaxDevices(maxDevices);
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{ user?: AdminUserRecord }>(
        `/api/admin/users/${encodeURIComponent(id)}/max-devices`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ maxDevices: cleanMax }),
        },
      );
      if (res.ok && data.user) return { ok: true, user: data.user };
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const users = readLocalUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return { ok: false };
  target.maxDevices = cleanMax;
  const currentDevices = getLocalUserAllowedDevices(target);
  if (currentDevices.length > cleanMax) {
    target.allowedDevices = currentDevices.slice(0, cleanMax);
    target.boundDeviceId = target.allowedDevices[0]?.deviceId ?? null;
    target.boundDeviceName = target.allowedDevices[0]?.deviceName ?? null;
  } else {
    target.allowedDevices = currentDevices;
  }
  writeLocalUsers(users);

  const keys = readLocalKeys();
  for (const k of keys) {
    if (k.assignedEmail === target.email && k.status !== 'revoked') {
      k.maxDevices = cleanMax;
      if (k.boundDevices.length > cleanMax) {
        k.boundDevices = k.boundDevices.slice(0, cleanMax);
      }
    }
  }
  writeLocalKeys(keys);
  return { ok: true, user: localUsersToAdminRecords([target], keys)[0] };
}

export async function apiAdminIssueKeyForUser(
  adminToken: string,
  user: AdminUserRecord,
  validDays: number | 'lifetime',
): Promise<{ ok: boolean; key?: ActivationKeyRecord; user?: AdminUserRecord }> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        key?: ActivationKeyRecord;
        user?: AdminUserRecord;
      }>(`/api/admin/users/${encodeURIComponent(user.id)}/issue-key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ validDays }),
      });
      if (res.ok && data.key && data.user) {
        return { ok: true, key: data.key, user: data.user };
      }
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const parsedDays = validDays === 'lifetime' ? null : Math.max(1, Math.min(3650, Math.floor(validDays)));
  const expiresAt = parsedDays ? Date.now() + parsedDays * 24 * 60 * 60 * 1000 : null;
  const keys = readLocalKeys();
  const record: ActivationKeyRecord = {
    id: makeUuid(),
    keyCode: generateLocalKeyCode(parsedDays, keys),
    recipientName: user.fullName?.trim() || user.email,
    recipientContact: user.phone?.trim() || user.email,
    status: 'unused',
    maxDevices: getLocalUserMaxDevices(user),
    boundDevices: [],
    assignedEmail: user.email,
    createdAt: Date.now(),
    expiresAt,
    notes: 'Issued from registered user list',
  };
  keys.unshift(record);
  writeLocalKeys(keys);
  const users = readLocalUsers();
  const target = users.find((u) => u.id === user.id || u.email === user.email);
  const updatedUser = target
    ? localUsersToAdminRecords([target], keys)[0]
    : { ...user, issuedKeyCode: record.keyCode };
  return { ok: true, key: record, user: updatedUser };
}

export async function apiAdminActivateUserNow(
  adminToken: string,
  user: AdminUserRecord,
  validDays: number | 'lifetime',
): Promise<{ ok: boolean; key?: ActivationKeyRecord; user?: AdminUserRecord }> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        key?: ActivationKeyRecord;
        user?: AdminUserRecord;
      }>(`/api/admin/users/${encodeURIComponent(user.id)}/activate-now`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ validDays }),
      });
      if (res.ok && data.key && data.user) {
        return { ok: true, key: data.key, user: data.user };
      }
      if (!res.ok) return { ok: false };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return { ok: false };
    }
  }

  const users = readLocalUsers();
  const target = users.find((u) => u.id === user.id || u.email === user.email);
  const userMaxDevices = getLocalUserMaxDevices(target ?? user);

  const parsedDays = validDays === 'lifetime' ? null : Math.max(1, Math.min(3650, Math.floor(validDays)));
  const expiresAt = parsedDays ? Date.now() + parsedDays * 24 * 60 * 60 * 1000 : null;
  const keys = readLocalKeys();
  let record = keys.find((k) => k.assignedEmail === user.email && k.status !== 'revoked');
  if (!record) {
    record = {
      id: makeUuid(),
      keyCode: generateLocalKeyCode(parsedDays, keys),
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
    keys.unshift(record);
  } else {
    record.status = 'active';
    record.expiresAt = expiresAt;
    record.maxDevices = userMaxDevices;
    if (record.boundDevices.length > userMaxDevices) {
      record.boundDevices = record.boundDevices.slice(0, userMaxDevices);
    }
  }

  const allowedList = target ? getLocalUserAllowedDevices(target) : getLocalUserAllowedDevices(user);
  for (const dev of allowedList) {
    if (record.boundDevices.length >= userMaxDevices) break;
    if (!record.boundDevices.some((d) => d.deviceId === dev.deviceId)) {
      record.boundDevices.push({ ...dev });
    }
  }

  if (target) {
    target.status = 'active';
    target.maxDevices = userMaxDevices;
    target.activeKeyCode = record.keyCode;
    writeLocalUsers(users);
  }
  writeLocalKeys(keys);

  const updatedUser = target
    ? localUsersToAdminRecords([target], keys)[0]
    : { ...user, status: 'active' as UserStatus, maxDevices: userMaxDevices, activeKeyCode: record.keyCode, issuedKeyCode: record.keyCode };
  return { ok: true, key: record, user: updatedUser };
}

export async function apiAdminDeleteUser(adminToken: string, id: string): Promise<boolean> {
  if (!adminToken.startsWith('local-admin:')) {
    try {
      const { res } = await fetchJsonOrThrowUnreachable(
        `/api/admin/users/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      return res.ok;
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) return false;
    }
  }

  const users = readLocalUsers();
  const before = users.length;
  const filtered = users.filter((u) => u.id !== id);
  if (filtered.length === before) return false;
  writeLocalUsers(filtered);
  return true;
}

/* ======================== Owner Phone Pairing & WhatsApp Request Sync ======================== */

function encodeUtf8Base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeUtf8Base64Url(b64u: string): string {
  const norm = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function hasLocalOwnerVerifier(): boolean {
  return hasAnyOwnerVerifier();
}

export async function cacheOwnerPasswordForPairing(password: string): Promise<void> {
  if (!password) return;
  await saveCachedOwnerVerifier(password);
}

export function exportOwnerPairingCode(support?: SupportContact): string | null {
  const verifier = getCachedOwnerVerifier() || getBuildOwnerVerifier();
  if (!verifier) return null;
  const payload = {
    v: 1,
    h: verifier,
    w: (support?.whatsapp ?? '').replace(/\D/g, '').slice(0, 18),
    a: sanitizeApkUrl(support?.apkUrl),
  };
  return `NUUGE-OWNER:${encodeUtf8Base64Url(JSON.stringify(payload))}`;
}

export function importOwnerPairingCode(rawInput: string): {
  ok: boolean;
  error?: string;
  supportContact?: SupportContact;
} {
  const match = rawInput.trim().match(/NUUGE-OWNER:([A-Za-z0-9_-]+)/);
  if (!match) {
    return { ok: false, error: 'Geli Owner Code sax ah oo ka bilaabma NUUGE-OWNER:...' };
  }
  try {
    const decoded = JSON.parse(decodeUtf8Base64Url(match[1])) as {
      v?: number;
      h?: string;
      w?: string;
      a?: string;
    };
    const verifier = typeof decoded.h === 'string' ? decoded.h.trim() : '';
    if (!/^[0-9a-f]{32}:[0-9a-f]{64}$/i.test(verifier)) {
      return { ok: false, error: 'Owner Code-kan waa mid khaldan ama waxyeelloobay.' };
    }
    localStorage.setItem(OWNER_VERIFIER_KEY, verifier);
    const nextSupport: SupportContact = {
      whatsapp: String(decoded.w || '').replace(/\D/g, '').slice(0, 18),
      email: '',
      apkUrl: sanitizeApkUrl(decoded.a),
    };
    if (nextSupport.whatsapp || nextSupport.apkUrl) {
      writeCachedSupport(nextSupport);
    }
    return { ok: true, supportContact: nextSupport };
  } catch {
    return { ok: false, error: 'Lama akhrin karin Owner Code-ka. Hubi inaad si buuxda u soo koobiyaysay.' };
  }
}

export function encodeCustomerRequestCode(input: {
  fullName: string;
  email: string;
  phone: string;
  deviceId: string;
  deviceName: string;
}): string {
  const payload = {
    n: input.fullName.trim().slice(0, 80),
    e: input.email.trim().toLowerCase().slice(0, 120),
    p: input.phone.trim().slice(0, 32),
    d: input.deviceId.trim().slice(0, 80),
    m: input.deviceName.trim().slice(0, 80),
  };
  return `NUUGE-REQ:${encodeUtf8Base64Url(JSON.stringify(payload))}`;
}

export interface ParsedCustomerRequest {
  fullName: string;
  email: string;
  phone: string;
  deviceId: string;
  deviceName: string;
  hasReqCode: boolean;
}

export function parseCustomerRequestText(rawText: string): {
  ok: boolean;
  error?: string;
  data?: ParsedCustomerRequest;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Ku dheji xogta macmiilka (Magac, Email, Tel, Phone ama NUUGE-REQ:...).' };
  }

  let fullName = '';
  let email = '';
  let phone = '';
  let deviceId = '';
  let deviceName = '';
  let hasReqCode = false;

  const match = trimmed.match(/NUUGE-REQ:([A-Za-z0-9_-]+)/);
  if (match) {
    try {
      const parsed = JSON.parse(decodeUtf8Base64Url(match[1])) as {
        n?: string;
        e?: string;
        p?: string;
        d?: string;
        m?: string;
      };
      fullName = String(parsed.n || '').trim().slice(0, 80);
      email = String(parsed.e || '').trim().toLowerCase().slice(0, 120);
      phone = String(parsed.p || '').trim().slice(0, 32);
      deviceId = String(parsed.d || '').trim().slice(0, 80);
      deviceName = String(parsed.m || '').trim().slice(0, 80);
      hasReqCode = true;
    } catch {
      // Fall through to labeled-line parsing
    }
  }

  const lines = trimmed.split(/\r?\n/);
  let telLineValue = '';
  let phoneLineValue = '';
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('NUUGE-REQ:')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const label = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (!fullName && /^(magac|name|full\s*name|macmiil)$/.test(label)) {
      fullName = val.slice(0, 80);
    } else if (!email && /^(email|e-mail|mail)$/.test(label)) {
      email = val.toLowerCase().slice(0, 120);
    } else if (/^(tel|telephone|mobile|whatsapp|wa|number|lambar)$/.test(label)) {
      telLineValue = val.slice(0, 32);
    } else if (/^(phone|device|model|handset)$/.test(label)) {
      phoneLineValue = val.slice(0, 80);
    } else if (!deviceId && /^(device\s*id|id|dev)$/.test(label)) {
      deviceId = val.slice(0, 80);
    }
  }

  if (!phone && telLineValue) {
    phone = telLineValue;
  }
  if (phoneLineValue) {
    const looksLikePhoneNumber = /^[+\d][\d\s()-]{5,}$/.test(phoneLineValue);
    if (!phone && looksLikePhoneNumber) {
      phone = phoneLineValue.slice(0, 32);
    } else if (!deviceName) {
      deviceName = phoneLineValue.slice(0, 80);
    }
  }

  if (!email) {
    const emailMatch = trimmed.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      email = emailMatch[0].toLowerCase().slice(0, 120);
    }
  }

  if (!isValidEmail(email)) {
    return { ok: false, error: 'Email sax ah kama muuqdo xogta la soo diray.' };
  }

  return {
    ok: true,
    data: {
      fullName: fullName || email.split('@')[0],
      email,
      phone,
      deviceId,
      deviceName: deviceName || (deviceId ? 'Android Phone' : ''),
      hasReqCode,
    },
  };
}

export function importOfflineCustomerRequest(
  rawText: string,
  maxDevices?: number,
): {
  ok: boolean;
  error?: string;
  user?: AdminUserRecord;
} {
  const parsedRes = parseCustomerRequestText(rawText);
  if (!parsedRes.ok || !parsedRes.data) {
    return { ok: false, error: parsedRes.error || 'Lama akhrin karin xogta macmiilka.' };
  }
  const { fullName, email, phone, deviceId, deviceName } = parsedRes.data;
  const cleanMax = maxDevices !== undefined ? clampLocalMaxDevices(maxDevices) : undefined;

  const users = readLocalUsers();
  const now = Date.now();
  let entry = users.find((u) => u.email === email);
  if (entry) {
    if (fullName) entry.fullName = fullName;
    if (phone) entry.phone = phone;
    if (cleanMax !== undefined) entry.maxDevices = cleanMax;
    if (deviceId) {
      const devLabel = deviceName || 'Android Phone';
      if (!entry.boundDeviceId) {
        entry.boundDeviceId = deviceId;
        entry.boundDeviceName = devLabel;
      }
      if (getLocalUserAllowedDevices(entry).length === 0) {
        entry.allowedDevices = [
          {
            deviceId,
            deviceName: devLabel,
            activatedAt: now,
            lastSeenAt: now,
          },
        ];
      }
    }
    entry.lastLoginAt = now;
  } else {
    const devLabel = deviceName || 'Android Phone';
    entry = {
      id: makeUuid(),
      email,
      fullName,
      phone,
      passwordHash: '',
      status: 'active',
      boundDeviceId: deviceId || null,
      boundDeviceName: deviceId ? devLabel : deviceName || null,
      maxDevices: cleanMax ?? 1,
      allowedDevices: deviceId
        ? [
            {
              deviceId,
              deviceName: devLabel,
              activatedAt: now,
              lastSeenAt: now,
            },
          ]
        : [],
      activeKeyCode: null,
      createdAt: now,
      lastLoginAt: now,
    };
    users.unshift(entry);
  }
  writeLocalUsers(users);
  return {
    ok: true,
    user: localUsersToAdminRecords([entry], readLocalKeys())[0],
  };
}

export async function apiAdminImportCustomerRequest(
  adminToken: string,
  rawText: string,
  maxDevices?: number,
): Promise<{
  ok: boolean;
  error?: string;
  user?: AdminUserRecord;
  parsed?: ParsedCustomerRequest;
}> {
  const parsedRes = parseCustomerRequestText(rawText);
  if (!parsedRes.ok || !parsedRes.data) {
    return { ok: false, error: parsedRes.error || 'Lama akhrin karin xogta macmiilka.' };
  }
  const parsedPayload = parsedRes.data;

  if (adminToken && !adminToken.startsWith('local-admin:')) {
    try {
      const { res, data } = await fetchJsonOrThrowUnreachable<{
        error?: string;
        user?: AdminUserRecord;
      }>('/api/admin/users/import-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          fullName: parsedPayload.fullName,
          email: parsedPayload.email,
          phone: parsedPayload.phone,
          deviceId: parsedPayload.deviceId,
          deviceName: parsedPayload.deviceName,
          maxDevices: maxDevices !== undefined ? clampLocalMaxDevices(maxDevices) : undefined,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: data.error || 'Could not import customer request.' };
      }
      return { ok: true, user: data.user, parsed: parsedPayload };
    } catch (err) {
      if (!(err instanceof ServerUnreachableError)) {
        return { ok: false, error: 'Could not import customer request.' };
      }
    }
  }

  const offlineRes = importOfflineCustomerRequest(rawText, maxDevices);
  return {
    ...offlineRes,
    parsed: parsedPayload,
  };
}

export async function apiAdminCreateKeyFromCustomerRequest(
  adminToken: string,
  rawText: string,
  validDays: number | 'lifetime',
  maxDevices = 1,
): Promise<{
  ok: boolean;
  error?: string;
  key?: ActivationKeyRecord;
  user?: AdminUserRecord;
}> {
  const cleanMax = clampLocalMaxDevices(maxDevices);
  const imported = await apiAdminImportCustomerRequest(adminToken, rawText, cleanMax);
  if (!imported.ok || !imported.user) {
    return { ok: false, error: imported.error || 'Could not import customer details.' };
  }

  let targetUser = imported.user;
  if ((targetUser.maxDevices ?? 1) !== cleanMax) {
    const maxRes = await apiAdminSetUserMaxDevices(adminToken, targetUser.id, cleanMax);
    if (maxRes.ok && maxRes.user) {
      targetUser = maxRes.user;
    }
  }

  const hasBoundDevice =
    Boolean(imported.parsed?.deviceId) ||
    Boolean(targetUser.boundDeviceId) ||
    Boolean(targetUser.allowedDevices && targetUser.allowedDevices.length > 0);

  const keyRes = hasBoundDevice
    ? await apiAdminActivateUserNow(adminToken, targetUser, validDays)
    : await apiAdminIssueKeyForUser(adminToken, targetUser, validDays);

  if (!keyRes.ok || !keyRes.key) {
    return { ok: false, error: 'Could not generate Active Key for this customer.' };
  }

  return {
    ok: true,
    key: keyRes.key,
    user: keyRes.user ?? targetUser,
  };
}
