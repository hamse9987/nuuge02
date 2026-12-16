/**
 * eDahab USSD pop-up classifier and receipt parser.
 * B (SUCCESS) is always evaluated before A (PIN_PROMPT) so the PIN is never
 * typed into a completed receipt pop-up.
 */

export enum PopupKind {
  PIN_PROMPT = 'PIN_PROMPT',
  SUCCESS = 'SUCCESS',
  NO_DOLLARS = 'NO_DOLLARS',
  DAILY_LIMIT = 'DAILY_LIMIT',
  NETWORK = 'NETWORK',
  RUNNING = 'RUNNING',
  UNKNOWN = 'UNKNOWN',
}

export interface BuyReceipt {
  tix: string | null;
  shillings: number | null;
  balance: number | null;
}

export const LIMIT_ALERT_SOMALI = 'lambarkan xaddigii wuu gaadhee iska badal';

const STACK_SEPARATOR = /\s*-{6,}\s*/;
const WHITESPACE = /[\s\u00A0\u2007\u202F]+/g;
const RUNNING_RE = /ussd code running|running…|running\.\.\.|please wait|fadlan sug|sending\.\.\.|dialing/;
const TIX_RE = /tix\s*:\s*([a-z0-9][a-z0-9.]*[a-z0-9])/i;
const BOUGHT_RE = /sarrifatay\s+([\d,]+)\s*shilling/i;
const BALANCE_PATTERNS = [
  /(?:hadh\w*|haraag\w*|kuu\s+hadhay|ku\s+hadhay|balance)(?:[^0-9$\n]{0,28})?(?:waa|is|:|=)\s*(?:slsh|sh\.?|shilling\w*)?\s*([\d,]+)(?!\s*(?:\$|usd|dollar))/gi,
  /(?:waxaa?\s+)?(?:kuu|ku)\s+hadhay\s*(?:waa|:|=)?\s*(?:slsh|sh\.?|shilling\w*)?\s*([\d,]+)(?!\s*(?:\$|usd|dollar))/gi,
];

export function normalizePopupText(text: string): string {
  return text.toLowerCase().replace(WHITESPACE, ' ').trim();
}

export function latestMessage(text: string): string {
  const parts = text.split(STACK_SEPARATOR);
  for (const part of parts) {
    if (part.trim().length > 0) return part.trim();
  }
  return text.trim();
}

export function classifyPopup(text: string): PopupKind {
  const t = normalizePopupText(latestMessage(text));
  if (!t) return PopupKind.UNKNOWN;
  if (t.includes('ka sarrifatay')) return PopupKind.SUCCESS;
  if (t.includes('ka sarrifanaysaa')) return PopupKind.PIN_PROMPT;
  if (t.includes('kuuguma jiro')) return PopupKind.NO_DOLLARS;
  if (t.includes('xadiga lacagta') || t.includes('dirihu wuxuu gaadhay')) {
    return PopupKind.DAILY_LIMIT;
  }
  if (t.includes('connection problem') || t.includes('invalid mmi')) {
    return PopupKind.NETWORK;
  }
  if (t.length < 80 && RUNNING_RE.test(t)) return PopupKind.RUNNING;
  return PopupKind.UNKNOWN;
}

function parseWhole(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function parseBalance(text: string): number | null {
  let fallback: number | null = null;
  for (const pattern of BALANCE_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const full = match[0] ?? '';
      const rawNum = match[1];
      const idx = match.index ?? 0;
      const prefixTail = full.slice(0, full.length - (rawNum?.length ?? 0)).trimEnd();
      if (prefixTail.endsWith('$')) continue;
      const val = parseWhole(rawNum);
      if (val === null) continue;
      const after = text.slice(idx + full.length, idx + full.length + 18).toLowerCase();
      if (/shilling|slsh|\bsh\.?/.test(full.toLowerCase() + after)) {
        return val;
      }
      if (fallback === null) fallback = val;
    }
  }
  return fallback;
}

export function parseReceipt(text: string): BuyReceipt {
  const latest = latestMessage(text);
  const tixMatch = latest.match(TIX_RE);
  const boughtMatch = latest.match(BOUGHT_RE);
  return {
    tix: tixMatch?.[1] ? tixMatch[1].toUpperCase() : null,
    shillings: parseWhole(boughtMatch?.[1]),
    balance: parseBalance(latest),
  };
}

export function scrubPinFromLog(text: string, pin: string): string {
  if (!pin || pin.length < 4) return text;
  return text.split(pin).join('••••');
}

export const POPUP_METADATA: Record<
  PopupKind,
  { label: string; action: string; tone: 'primary' | 'success' | 'warn' | 'danger' | 'neutral' }
> = {
  [PopupKind.PIN_PROMPT]: {
    label: 'A · PIN Prompt',
    action: 'Type PIN (once per dial) → Press Send',
    tone: 'primary',
  },
  [PopupKind.SUCCESS]: {
    label: 'B · Success Receipt',
    action: 'Count once per Tix → Press OK → Keep same exchanger',
    tone: 'success',
  },
  [PopupKind.NO_DOLLARS]: {
    label: 'C · No Dollars',
    action: 'Press OK → Switch to next exchanger',
    tone: 'warn',
  },
  [PopupKind.DAILY_LIMIT]: {
    label: 'D · Daily Limit Reached',
    action: 'Press OK → Stop loop & trigger limit alert',
    tone: 'danger',
  },
  [PopupKind.NETWORK]: {
    label: 'E · Network / MMI Error',
    action: 'Press OK → Retry same exchanger',
    tone: 'warn',
  },
  [PopupKind.RUNNING]: {
    label: 'F · USSD Code Running',
    action: 'Wait (60s max timeout)',
    tone: 'neutral',
  },
  [PopupKind.UNKNOWN]: {
    label: 'G · Unknown Response',
    action: 'Log response → Close pop-up → Next exchanger',
    tone: 'neutral',
  },
};
