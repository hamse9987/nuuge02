/**
 * Shared Nuuge Active Key codec (`NG-AAAA-BBBB-CCCC`).
 * Encodes validity days & issue day + 20-bit structural integrity check
 * without any hardcoded secrets so both the Express server and offline
 * mobile builds can validate genuine Nuuge keys identically.
 */

export const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_PATTERN = /^NG-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function encode20Bits(value: number): string {
  let v = value & 0xfffff;
  const chars = new Array<string>(4);
  for (let i = 3; i >= 0; i -= 1) {
    chars[i] = KEY_ALPHABET[v & 0x1f];
    v >>>= 5;
  }
  return chars.join('');
}

function decode20Bits(chunk: string): number {
  let v = 0;
  for (let i = 0; i < 4; i += 1) {
    const idx = KEY_ALPHABET.indexOf(chunk[i]);
    if (idx < 0) return -1;
    v = (v << 5) | idx;
  }
  return v >>> 0;
}

function compute20BitCheck(nonce: number, meta: number): number {
  let hash = 0x811c9dc5;
  const inputs = [
    (nonce >>> 16) & 0xff,
    (nonce >>> 8) & 0xff,
    nonce & 0xff,
    (meta >>> 16) & 0xff,
    (meta >>> 8) & 0xff,
    meta & 0xff,
    0x4e, // 'N'
    0x47, // 'G'
  ];
  for (const b of inputs) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  return hash & 0xfffff;
}

export function normalizeNuugeKeyCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function generateStructuredKeyCode(
  validDays: number | null,
  randomUint20: number,
  now = Date.now(),
): string {
  const nonce = randomUint20 & 0xfffff;
  const daysVal =
    validDays !== null && Number.isFinite(validDays) && validDays > 0
      ? Math.min(3650, Math.floor(validDays))
      : 0;
  const dayByte = Math.floor(now / DAY_MS) & 0xff;
  const meta = ((dayByte << 12) | daysVal) & 0xfffff;
  const check = compute20BitCheck(nonce, meta);
  return `NG-${encode20Bits(nonce)}-${encode20Bits(meta)}-${encode20Bits(check)}`;
}

export function verifyStructuredKeyCode(
  rawKey: string,
  now = Date.now(),
): { valid: boolean; expiresAt: number | null } {
  const code = normalizeNuugeKeyCode(rawKey);
  if (!KEY_PATTERN.test(code)) {
    return { valid: false, expiresAt: null };
  }
  const parts = code.split('-');
  const nonce = decode20Bits(parts[1]);
  const meta = decode20Bits(parts[2]);
  const check = decode20Bits(parts[3]);
  if (nonce < 0 || meta < 0 || check < 0) {
    return { valid: false, expiresAt: null };
  }
  if (compute20BitCheck(nonce, meta) !== check) {
    return { valid: false, expiresAt: null };
  }

  const daysVal = meta & 0xfff;
  if (daysVal === 0) {
    return { valid: true, expiresAt: null };
  }

  const dayByte = (meta >>> 12) & 0xff;
  const nowDay = Math.floor(now / DAY_MS);
  const diff = (nowDay - dayByte) & 0xff;
  const issuedDay = diff <= 180 ? nowDay - diff : nowDay;
  const expiresAt = (issuedDay + daysVal + 1) * DAY_MS;
  return { valid: true, expiresAt };
}
