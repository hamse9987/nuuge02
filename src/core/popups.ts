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
export const ALL_SIMS_LIMIT_ALERT_SOMALI =
  'Labada kaadhba (ama dhammaan kaadhadhku) waxay gaadheen xadiga shirkadda — shaqadii waa la joojiyay.';

const STACK_SEPARATOR = /\s*-{6,}\s*/;
const WHITESPACE = /[\s\u00A0\u2007\u202F]+/g;
const RUNNING_RE =
  /ussd code running|running…|running\.\.\.|please wait|fadlan sug|sending|dialing|calling|connecting|processing/;
const TIX_RE = /tix\s*:\s*([a-z0-9][a-z0-9.]*[a-z0-9])/i;
const BOUGHT_RE = /sarrifatay\s+([\d,]+)\s*shilling/i;
const BALANCE_PATTERNS = [
  /(?:hadh\w*|haraag\w*|kuu\s+hadhay|ku\s+hadhay|balance)(?:[^0-9$\n]{0,28})?(?:waa|is|:|=)\s*(?:slsh|sh\.?|shilling\w*)?\s*([\d,]+)(?!\s*(?:\$|usd|dollar))/gi,
  /(?:waxaa?\s+)?(?:kuu|ku)\s+hadhay\s*(?:waa|:|=)?\s*(?:slsh|sh\.?|shilling\w*)?\s*([\d,]+)(?!\s*(?:\$|usd|dollar))/gi,
];

const NO_DOLLARS_PHRASES = [
  'kuuguma jir',
  'kuguma jir',
  'uguma jir',
  'kuma jir',
  'kufilan uguma',
  'ku filan uguma',
  'kufilan kuma',
  'ku filan kuma',
  'hadha kufilan',
  'hadhaa kufilan',
  'hadha ku filan',
  'hadhaa ku filan',
  'haraa kufilan',
  'haraa ku filan',
  'haraaga ku filan',
  'hadhaaga ku filan',
  'kuma filna',
  'insufficient',
  'not enough',
];

const ERROR_PHRASES = [
  'connection problem',
  'invalid mmi',
  'mmi',
  'network error',
  'unable to process',
  'request failed',
  'ussd failed',
  'timed out',
  'timeout',
  'khalad',
  'error',
  'failed',
  'try again',
  'isku day',
  'waa la diiday',
  'rejected',
  'cancelled',
  'canceled',
  'incorrect pin',
  'wrong pin',
  'invalid pin',
  'not valid',
  'invalid',
  'mashquul',
  'service unavailable',
  'no service',
  'not registered',
];

const WRONG_PIN_PHRASES = [
  'incorrect pin',
  'wrong pin',
  'invalid pin',
  'pin khalad',
  'pin-kaagu waa khalad',
  'pin kaagu waa khalad',
  'lambarka sirta ahi waa khalad',
  'pin-ka waa khalad',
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

export function isWrongPinError(text: string): boolean {
  const t = normalizePopupText(latestMessage(text));
  if (!t) return false;
  return WRONG_PIN_PHRASES.some((p) => t.includes(p));
}

export function classifyPopup(text: string): PopupKind {
  const t = normalizePopupText(latestMessage(text));
  if (!t) return PopupKind.UNKNOWN;
  if (t.includes('ka sarrifatay')) return PopupKind.SUCCESS;
  if (
    t.includes('xadig') ||
    t.includes('xaddig') ||
    t.includes('dirihu wuxuu gaadhay') ||
    t.includes('daily limit') ||
    t.includes('limit exceeded') ||
    t.includes('maximum limit')
  ) {
    return PopupKind.DAILY_LIMIT;
  }
  if (NO_DOLLARS_PHRASES.some((p) => t.includes(p))) {
    return PopupKind.NO_DOLLARS;
  }
  if (ERROR_PHRASES.some((p) => t.includes(p))) {
    return PopupKind.NETWORK;
  }
  if (
    t.includes('ka sarrifanaysaa') ||
    t.includes('geli pin') ||
    t.includes('gali pin') ||
    t.includes('pin-kaaga') ||
    t.includes('enter pin') ||
    t.includes('enter your pin')
  ) {
    return PopupKind.PIN_PROMPT;
  }
  if (t.length < 100 && RUNNING_RE.test(t)) return PopupKind.RUNNING;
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
    action: 'Type PIN immediately → Press Send',
    tone: 'primary',
  },
  [PopupKind.SUCCESS]: {
    label: 'B · Success Receipt',
    action: 'Count once per Tix → Press OK → Repeat same exchanger',
    tone: 'success',
  },
  [PopupKind.NO_DOLLARS]: {
    label: 'C · Insufficient Balance / No Dollars',
    action: 'Press OK → Move to next exchanger',
    tone: 'warn',
  },
  [PopupKind.DAILY_LIMIT]: {
    label: 'D · Daily Limit Reached',
    action: 'Press OK → Switch SIM or stop & trigger limit alert',
    tone: 'danger',
  },
  [PopupKind.NETWORK]: {
    label: 'E · Network / Error Pop-up',
    action: 'Press OK → Wait for close → Retry cleanly',
    tone: 'warn',
  },
  [PopupKind.RUNNING]: {
    label: 'F · USSD Code Running',
    action: 'Wait for response before dialing again',
    tone: 'neutral',
  },
  [PopupKind.UNKNOWN]: {
    label: 'G · Other Response',
    action: 'Press OK if pop-up → Wait for close → Retry',
    tone: 'neutral',
  },
};
