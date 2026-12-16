import { PermissionState, SimCard } from '../engine/store';

export interface NuugeAndroidNativeBridge {
  hasCallPermission?: () => boolean;
  requestCallPermission?: () => boolean | Promise<boolean>;
  hasPhoneStatePermission?: () => boolean;
  requestPhoneStatePermission?: () => boolean | Promise<boolean>;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => boolean | Promise<boolean>;
  hasAccessibilityEnabled?: () => boolean;
  openAccessibilitySettings?: () => void;
  setSessionPin?: (pin: string) => void;
  updateSessionBuys?: (buys: number) => void;
  showNotification?: (title: string, body: string) => void;
  dialUssd?: (ussdCode: string, subId: number) => boolean;
  isUssdBusy?: () => boolean;
  clearUssdBusy?: () => void;
  getSimsJson?: () => string;
  getDeviceId?: () => string;
  getDeviceName?: () => string;
  openWhatsAppChat?: (phoneDigits: string, message: string) => boolean;
}

declare global {
  interface Window {
    NuugeAndroid?: NuugeAndroidNativeBridge;
    __nuugeOnUssdPopup?: (rawText: string, isTerminal?: boolean) => void;
    __nuugeOnUssdClosed?: () => void;
    __nuugeStopFromNative?: () => void;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
}

export function hasNativeAndroidBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.NuugeAndroid);
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.Capacitor?.isNativePlatform?.()) return true;
  return Boolean(window.Capacitor && window.Capacitor.getPlatform?.() !== 'web');
}

function isAndroidWebView(): boolean {
  if (isCapacitorNative()) return true;
  if (typeof navigator === 'undefined') return false;
  return /\bwv\b/i.test(navigator.userAgent);
}

function waitForNativePermissionResult(checkFn: () => boolean, timeoutMs = 20000): Promise<boolean> {
  if (checkFn()) return Promise.resolve(true);
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('nuuge-permissions-updated', onUpdate);
      window.removeEventListener('focus', onUpdate);
      window.clearTimeout(timer);
      resolve(checkFn());
    };
    const onUpdate = () => finish();
    const timer = window.setTimeout(finish, timeoutMs);
    window.addEventListener('nuuge-permissions-updated', onUpdate);
    window.addEventListener('focus', onUpdate);
  });
}

export function getRealNotificationStatus(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  if (window.NuugeAndroid?.hasNotificationPermission) {
    return window.NuugeAndroid.hasNotificationPermission() ? 'granted' : 'default';
  }
  if (isAndroidWebView()) return 'unsupported';
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestRealPermission(
  key: keyof PermissionState,
): Promise<{ granted: boolean; detail: string }> {
  const bridge = typeof window !== 'undefined' ? window.NuugeAndroid : undefined;

  if (key === 'notifications') {
    if (bridge?.requestNotificationPermission) {
      const immediate = await Promise.resolve(bridge.requestNotificationPermission());
      const ok = immediate
        ? true
        : await waitForNativePermissionResult(() => Boolean(bridge.hasNotificationPermission?.()));
      return {
        granted: ok,
        detail: ok
          ? 'Android notifications granted.'
          : 'Allow Notifications when prompted or in Android App Settings.',
      };
    }
    if (isAndroidWebView() || typeof window === 'undefined' || !('Notification' in window)) {
      return {
        granted: true,
        detail: 'In-app Android alerts enabled.',
      };
    }
    if (Notification.permission === 'granted') {
      return { granted: true, detail: 'Notifications already allowed on this Android device.' };
    }
    if (Notification.permission === 'denied') {
      return {
        granted: false,
        detail: 'Blocked by browser/Android. Open Chrome Site Settings → Notifications → Allow.',
      };
    }
    try {
      const result = await Notification.requestPermission();
      return {
        granted: result === 'granted',
        detail:
          result === 'granted'
            ? 'Android notifications enabled.'
            : 'Notification permission was dismissed or blocked.',
      };
    } catch {
      return {
        granted: true,
        detail: 'In-app Android alerts enabled.',
      };
    }
  }

  if (key === 'callPhone') {
    if (bridge?.requestCallPermission) {
      const immediate = await Promise.resolve(bridge.requestCallPermission());
      const ok = immediate
        ? true
        : await waitForNativePermissionResult(() => Boolean(bridge.hasCallPermission?.()));
      return {
        granted: ok,
        detail: ok ? 'CALL_PHONE permission granted on Android.' : 'Grant Phone Calls permission on your phone.',
      };
    }
    const isAndroid =
      typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
    return {
      granted: true,
      detail: isAndroid
        ? 'Android Phone Dialer (tel: USSD) ready.'
        : 'Dialer link (tel:) enabled.',
    };
  }

  if (key === 'phoneState') {
    if (bridge?.requestPhoneStatePermission) {
      const immediate = await Promise.resolve(bridge.requestPhoneStatePermission());
      const ok = immediate
        ? true
        : await waitForNativePermissionResult(() => Boolean(bridge.hasPhoneStatePermission?.()));
      return {
        granted: ok,
        detail: ok
          ? 'READ_PHONE_STATE SIM access granted.'
          : 'Grant Phone State permission on your phone.',
      };
    }
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        const lock = await (
          navigator as unknown as {
            wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
          }
        ).wakeLock.request('screen');
        await lock.release().catch(() => undefined);
      } catch {
        // Ignore if wake lock rejected while unfocused or in WebView
      }
    }
    return {
      granted: true,
      detail: 'Android SIM slot tracking & keep-awake enabled.',
    };
  }

  // key === 'accessibility'
  if (bridge?.openAccessibilitySettings) {
    bridge.openAccessibilitySettings();
    const enabled = await waitForNativePermissionResult(
      () => Boolean(bridge.hasAccessibilityEnabled?.()),
      30000,
    );
    return {
      granted: enabled,
      detail: enabled
        ? 'Nuuge USSD Reader Accessibility Service active.'
        : 'Enable "Nuuge USSD Reader" in Android Accessibility Settings, then return to Nuuge.',
    };
  }

  return {
    granted: true,
    detail: 'Android USSD mode enabled (launches real Phone dialer + parses eDahab pop-ups).',
  };
}

export function syncNativeAndroidPermissions(current: PermissionState): PermissionState {
  const bridge = typeof window !== 'undefined' ? window.NuugeAndroid : undefined;
  const webViewOrCap = isAndroidWebView();
  const notifGranted =
    bridge?.hasNotificationPermission !== undefined
      ? bridge.hasNotificationPermission()
      : webViewOrCap || typeof Notification === 'undefined'
        ? current.notifications
        : Notification.permission === 'granted';

  if (!bridge) {
    return {
      ...current,
      notifications: notifGranted,
    };
  }

  return {
    callPhone: bridge.hasCallPermission ? bridge.hasCallPermission() : current.callPhone,
    phoneState: bridge.hasPhoneStatePermission ? bridge.hasPhoneStatePermission() : current.phoneState,
    notifications: notifGranted,
    accessibility: bridge.hasAccessibilityEnabled
      ? bridge.hasAccessibilityEnabled()
      : current.accessibility,
  };
}

export function setNativeAndroidSessionPin(pin: string): void {
  try {
    window.NuugeAndroid?.setSessionPin?.(pin);
  } catch {
    // Ignore when native bridge is absent
  }
}

export function updateNativeAndroidSessionBuys(buys: number): void {
  try {
    window.NuugeAndroid?.updateSessionBuys?.(buys);
  } catch {
    // Ignore when native bridge is absent
  }
}

export function clearNativeUssdBusy(): void {
  try {
    window.NuugeAndroid?.clearUssdBusy?.();
  } catch {
    // Ignore when native bridge is absent
  }
}

export function readNativeAndroidSims(): SimCard[] | null {
  try {
    const raw = window.NuugeAndroid?.getSimsJson?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as SimCard[]) : null;
  } catch {
    return null;
  }
}

export function readNativeAndroidDeviceInfo(): {
  deviceId: string | null;
  deviceName: string | null;
} {
  try {
    const rawId = window.NuugeAndroid?.getDeviceId?.()?.trim() ?? '';
    const rawName = window.NuugeAndroid?.getDeviceName?.()?.trim() ?? '';
    return {
      deviceId: rawId.length >= 8 ? rawId.slice(0, 80) : null,
      deviceName: rawName.length > 0 ? rawName.slice(0, 80) : null,
    };
  } catch {
    return { deviceId: null, deviceName: null };
  }
}

export function launchRealAndroidDial(ussdCode: string, subId: number): 'native' | 'busy' | 'tel' {
  if (typeof window !== 'undefined' && window.NuugeAndroid?.dialUssd) {
    try {
      const ok = window.NuugeAndroid.dialUssd(ussdCode, subId);
      return ok ? 'native' : 'busy';
    } catch {
      return 'busy';
    }
  }
  const encoded = ussdCode.replace(/#/g, '%23');
  const link = document.createElement('a');
  link.href = `tel:${encoded}`;
  link.style.position = 'fixed';
  link.style.left = '-9999px';
  link.style.top = '-9999px';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return 'tel';
}

export function normalizeWhatsAppDigits(raw: string): string {
  let digits = (raw || '').replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `252${digits.slice(1)}`;
  } else if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    digits = `252${digits}`;
  }
  return digits.slice(0, 18);
}

export function openDirectWhatsAppChat(phoneDigits: string, text: string): boolean {
  if (typeof window === 'undefined') return false;
  const normalized = normalizeWhatsAppDigits(phoneDigits);
  if (normalized.length < 7) return false;
  try {
    if (window.NuugeAndroid?.openWhatsAppChat) {
      return Boolean(window.NuugeAndroid.openWhatsAppChat(normalized, text));
    }
  } catch {
    // Fall back to link navigation
  }
  return false;
}

export async function sendRealAndroidNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (window.NuugeAndroid?.showNotification) {
    try {
      window.NuugeAndroid.showNotification(title, body);
      return;
    } catch {
      // Fallback below
    }
  }
  if (isAndroidWebView() || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'nuuge-ussd-event',
        });
        return;
      }
    }
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    // Ignore OS notification errors on restricted environments
  }
}
