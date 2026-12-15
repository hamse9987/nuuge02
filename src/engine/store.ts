/**
 * Nuuge Persistent Store (localStorage).
 * Daily limit per buyer SIM: 100 buys/day.
 * Starts completely clean with zero sample exchangers, sample numbers, or fake buys.
 */

export const DAILY_LIMIT = 100;
export const MAX_BUYS = 100;
export const LOG_RETENTION_DAYS = 3;

export interface SimCard {
  subId: number;
  slot: number;
  label: string;
  carrier: string;
  number: string;
}

export interface BuyRecord {
  at: number;
  exchanger: string;
  shillings: number;
  tix: string;
  subId: number;
  usdEstimate?: number;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface LogEntry {
  id: string;
  at: number;
  tag: string;
  level: LogLevel;
  message: string;
}

export interface PermissionState {
  callPhone: boolean;
  phoneState: boolean;
  notifications: boolean;
  accessibility: boolean;
}

export interface SavedActivationInfo {
  keyCode: string;
  recipientName: string;
  status: string;
  expiresAt: number | null;
  activatedAt: number;
}

export interface PersistedState {
  numbers: string[];
  amount: number;
  subId: number;
  sims: SimCard[];
  pinSaved: string;
  buys: BuyRecord[];
  countsBySimDay: Record<string, number>;
  tixBySimDay: Record<string, string[]>;
  lastBalance: number;
  logs: LogEntry[];
  permissions: PermissionState;
  darkMode: boolean;
  ecoMode: boolean;
  autoSwitchSim: boolean;
  deviceId: string;
  deviceName: string;
  activation: SavedActivationInfo | null;
}

const STORAGE_KEY = 'nuuge_app_state_v2';
const LEGACY_STORAGE_KEY = 'nuuge_app_state_v1';

export function todayKey(now = Date.now()): string {
  const d = new Date(now);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function simDayKey(subId: number, day = todayKey()): string {
  return `${subId}_${day}`;
}

function createDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function detectAndroidDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Android Phone';
  const ua = navigator.userAgent;
  const modelMatch = ua.match(/Android\s[\d.]+;\s([^;)]+)/i);
  if (modelMatch?.[1]) {
    return modelMatch[1].trim().slice(0, 40);
  }
  if (/Android/i.test(ua)) return 'Android Phone';
  return 'Android Device';
}

export const DEFAULT_SIMS: SimCard[] = [
  { subId: 101, slot: 1, label: 'SIM 1 · Somtel', carrier: 'Somtel', number: '' },
  { subId: 102, slot: 2, label: 'SIM 2 · Somtel', carrier: 'Somtel', number: '' },
];

export function createInitialState(): PersistedState {
  return {
    numbers: [],
    amount: 0,
    subId: 101,
    sims: DEFAULT_SIMS,
    pinSaved: '',
    buys: [],
    countsBySimDay: {},
    tixBySimDay: {},
    lastBalance: -1,
    logs: [],
    permissions: {
      callPhone: false,
      phoneState: false,
      notifications:
        typeof Notification !== 'undefined' && Notification.permission === 'granted',
      accessibility: false,
    },
    darkMode: false,
    ecoMode: true,
    autoSwitchSim: true,
    deviceId: createDeviceId(),
    deviceName: detectAndroidDeviceName(),
    activation: null,
  };
}

export function loadState(): PersistedState {
  const base = createInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // Carry forward device identity & UI prefs from v1 while dropping sample data
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as Partial<PersistedState>;
        const migrated: PersistedState = {
          ...base,
          darkMode: typeof legacy.darkMode === 'boolean' ? legacy.darkMode : base.darkMode,
          ecoMode: typeof legacy.ecoMode === 'boolean' ? legacy.ecoMode : base.ecoMode,
          autoSwitchSim:
            typeof legacy.autoSwitchSim === 'boolean'
              ? legacy.autoSwitchSim
              : base.autoSwitchSim,
          deviceId:
            typeof legacy.deviceId === 'string' && legacy.deviceId.length >= 8
              ? legacy.deviceId
              : base.deviceId,
          deviceName:
            typeof legacy.deviceName === 'string' &&
            legacy.deviceName &&
            !/iOS|iPhone|iPad/i.test(legacy.deviceName)
              ? legacy.deviceName
              : base.deviceName,
        };
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        saveState(migrated);
        return migrated;
      }
      return base;
    }

    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const cutoff = Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const logs = Array.isArray(parsed.logs)
      ? parsed.logs.filter((entry) => entry && entry.at >= cutoff)
      : [];

    const notifGranted =
      typeof Notification !== 'undefined' && Notification.permission === 'granted';

    return {
      ...base,
      ...parsed,
      sims: Array.isArray(parsed.sims) && parsed.sims.length > 0 ? parsed.sims : base.sims,
      numbers: Array.isArray(parsed.numbers) ? parsed.numbers : [],
      buys: Array.isArray(parsed.buys) ? parsed.buys.slice(0, MAX_BUYS) : [],
      logs,
      permissions: {
        ...base.permissions,
        ...(parsed.permissions || {}),
        notifications: notifGranted,
      },
      deviceId:
        typeof parsed.deviceId === 'string' && parsed.deviceId.length >= 8
          ? parsed.deviceId
          : base.deviceId,
      deviceName:
        typeof parsed.deviceName === 'string' && parsed.deviceName
          ? parsed.deviceName
          : base.deviceName,
      ecoMode: typeof parsed.ecoMode === 'boolean' ? parsed.ecoMode : true,
      autoSwitchSim: typeof parsed.autoSwitchSim === 'boolean' ? parsed.autoSwitchSim : true,
      activation: parsed.activation ?? null,
    };
  } catch {
    return base;
  }
}

export function saveState(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCountToday(state: PersistedState, subId: number): number {
  return state.countsBySimDay[simDayKey(subId)] ?? 0;
}
