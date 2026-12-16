import React, { useState } from 'react';
import { CheckCircle2, AlertCircle, ShieldCheck, RefreshCw } from 'lucide-react';
import { PermissionState } from '../engine/store';
import {
  getRealNotificationStatus,
  hasNativeAndroidBridge,
  requestRealPermission,
} from '../hooks/useAndroidBridge';

interface PermissionsViewProps {
  permissions: PermissionState;
  onSetPermission: (key: keyof PermissionState, granted: boolean, detail?: string) => void;
  onSyncAll: () => Promise<void>;
}

const ITEMS: Array<{
  key: keyof PermissionState;
  title: string;
  why: string;
  nativeOnlyNote?: string;
}> = [
  {
    key: 'callPhone',
    title: 'Phone calls (USSD Dialer)',
    why: 'Opens your Android Phone dialer with *119*{exchanger}*{shillings}# directly.',
  },
  {
    key: 'phoneState',
    title: 'Phone state & Keep Awake',
    why: 'Tracks active Somtel SIM slots (100/day per SIM) and keeps Android awake.',
  },
  {
    key: 'notifications',
    title: 'Android Notifications',
    why: 'Requests real OS notification permission for completed buys, SIM switches, and limits.',
  },
  {
    key: 'accessibility',
    title: 'USSD Pop-up Mode',
    why: 'Reads eDahab pop-ups via Android Accessibility (native APK) or Chrome paste/confirm.',
  },
];

export const PermissionsView: React.FC<PermissionsViewProps> = React.memo(({
  permissions,
  onSetPermission,
  onSyncAll,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const missingCount = Object.values(permissions).filter((v) => !v).length;
  const nativeHost = hasNativeAndroidBridge();
  const notifState = getRealNotificationStatus();

  const handleGrantSingle = async (key: keyof PermissionState) => {
    setBusyKey(key);
    setStatusMessage(null);
    try {
      const res = await requestRealPermission(key);
      onSetPermission(key, res.granted, res.detail);
      setStatusMessage(res.detail);
    } finally {
      setBusyKey(null);
    }
  };

  const handleAllowAll = async () => {
    setBusyKey('all');
    setStatusMessage(null);
    try {
      for (const item of ITEMS) {
        if (!permissions[item.key]) {
          const res = await requestRealPermission(item.key);
          onSetPermission(item.key, res.granted, res.detail);
          setStatusMessage(res.detail);
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[var(--text-primary)] tracking-tight">
            Android mobile permissions
          </h2>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            {missingCount === 0
              ? nativeHost
                ? 'All 4 Android OS permissions are granted.'
                : 'Ready on Android Phone (real Phone dialer, OS notifications, and SIM limit tracking).'
              : `${missingCount} permission${missingCount === 1 ? '' : 's'} must be allowed on your Android phone before dialing.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => onSyncAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check Phone
          </button>
          {missingCount > 0 && (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={handleAllowAll}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              {busyKey === 'all' ? 'Requesting on phone...' : 'Allow permissions on phone'}
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="px-4 py-2.5 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs font-medium">
          {statusMessage}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {ITEMS.map((item) => {
          const granted = permissions[item.key];
          const isNotifBlocked = item.key === 'notifications' && notifState === 'denied';
          return (
            <div
              key={item.key}
              className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                    {item.title}
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                      granted ? 'text-[var(--accent-primary)]' : 'text-[var(--danger)]'
                    }`}
                  >
                    {granted ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Allowed
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3.5 h-3.5" />
                        {isNotifBlocked ? 'Blocked' : 'Missing'}
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">{item.why}</p>
                {isNotifBlocked && (
                  <p className="text-[11px] font-medium text-[var(--danger)]">
                    Enable in Android Chrome Site Settings → Notifications.
                  </p>
                )}
              </div>

              <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-end gap-2">
                {granted ? (
                  <button
                    type="button"
                    onClick={() => onSetPermission(item.key, false)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)] transition-colors whitespace-nowrap"
                  >
                    Reset
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => handleGrantSingle(item.key)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {busyKey === item.key ? 'Requesting...' : 'Grant on Phone'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
