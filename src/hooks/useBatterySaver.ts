import { useEffect, useState } from 'react';

export interface BatteryTelemetry {
  supported: boolean;
  levelPct: number | null;
  charging: boolean | null;
  isPageHidden: boolean;
  isLowPowerRecommended: boolean;
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

export function useBatterySaver(): BatteryTelemetry {
  const [isPageHidden, setIsPageHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false,
  );
  const [battery, setBattery] = useState<{
    supported: boolean;
    levelPct: number | null;
    charging: boolean | null;
  }>({
    supported: false,
    levelPct: null,
    charging: null,
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      setIsPageHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    let active = true;
    let manager: BatteryManagerLike | null = null;

    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof nav.getBattery !== 'function') {
      return undefined;
    }

    const sync = (m: BatteryManagerLike) => {
      if (!active) return;
      setBattery({
        supported: true,
        levelPct: Math.round(m.level * 100),
        charging: m.charging,
      });
    };

    const onUpdate = () => {
      if (manager) sync(manager);
    };

    nav
      .getBattery()
      .then((m) => {
        if (!active) return;
        manager = m;
        sync(m);
        m.addEventListener('levelchange', onUpdate);
        m.addEventListener('chargingchange', onUpdate);
      })
      .catch(() => {
        // Ignore unsupported Battery API errors
      });

    return () => {
      active = false;
      if (manager) {
        manager.removeEventListener('levelchange', onUpdate);
        manager.removeEventListener('chargingchange', onUpdate);
      }
    };
  }, []);

  const isLowPowerRecommended =
    battery.supported &&
    battery.levelPct !== null &&
    battery.levelPct <= 25 &&
    battery.charging === false;

  return {
    supported: battery.supported,
    levelPct: battery.levelPct,
    charging: battery.charging,
    isPageHidden,
    isLowPowerRecommended,
  };
}
