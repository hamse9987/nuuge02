import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Trash2,
  Sun,
  Moon,
  Play,
  Square,
  Lock,
  AlertCircle,
  BatteryCharging,
  Zap,
  LogOut,
  RefreshCw,
  Menu,
  X,
  ShieldCheck,
  Activity,
  Terminal,
  Smartphone,
  PhoneCall,
  Send,
  Download,
} from 'lucide-react';
import { NuugeLogo } from './components/NuugeLogo';
import { MatrixMeter } from './components/MatrixMeter';
import {
  AmountSheet,
  ConfirmDialog,
  ExchangerSheet,
  PinSheet,
  SimSheet,
} from './components/Sheets';
import { LogView } from './components/LogView';
import { PermissionsView } from './components/PermissionsView';
import { UssdTesterView } from './components/UssdTesterView';
import { UserActivation, UserAuthGate, UserProfile } from './components/UserAuthGate';
import { AdminPortal } from './components/AdminPortal';
import { useBatterySaver } from './hooks/useBatterySaver';
import {
  apiUserVerifyMe,
  DEFAULT_APK_URL,
  loadOfflineSession,
  saveOfflineSession,
  setCustomApiBase,
} from './engine/offlineApi';
import {
  clearNativeUssdBusy,
  hasNativeAndroidBridge,
  launchRealAndroidDial,
  readNativeAndroidDeviceInfo,
  readNativeAndroidSims,
  sendRealAndroidNotification,
  setNativeAndroidSessionPin,
  syncNativeAndroidPermissions,
  updateNativeAndroidSessionBuys,
} from './hooks/useAndroidBridge';
import {
  exchangeCode,
  formatThousands,
  prettyNumber,
} from './core/numbers';
import {
  ALL_SIMS_LIMIT_ALERT_SOMALI,
  classifyPopup,
  isWrongPinError,
  LIMIT_ALERT_SOMALI,
  parseReceipt,
  PopupKind,
  scrubPinFromLog,
} from './core/popups';
import {
  BuyRecord,
  DAILY_LIMIT,
  getCountToday,
  loadState,
  LogEntry,
  LogLevel,
  MAX_BUYS,
  PermissionState,
  PersistedState,
  saveState,
  SimCard,
  simDayKey,
  todayKey,
} from './engine/store';

type ActiveSheet = 'amount' | 'sim' | 'pin' | 'exchanger' | null;
type LoopPhase = 'IDLE' | 'DIAL' | 'PIN_PROMPT' | 'ANSWER';

interface LoopRuntime {
  running: boolean;
  stopping: boolean;
  phase: LoopPhase;
  exchangerIndex: number;
  activeNumber: string | null;
  tries: number;
  sessionBuys: number;
  boughtFlash: boolean;
  popupText: string;
  dialCode: string;
  dialMode: 'native' | 'tel' | null;
  lastStopMessage: string | null;
  lastStopIsError: boolean;
}

const INITIAL_LOOP: LoopRuntime = {
  running: false,
  stopping: false,
  phase: 'IDLE',
  exchangerIndex: 0,
  activeNumber: null,
  tries: 0,
  sessionBuys: 0,
  boughtFlash: false,
  popupText: '',
  dialCode: '',
  dialMode: null,
  lastStopMessage: null,
  lastStopIsError: false,
};

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function App() {
  const [route, setRoute] = useState<string>(() => {
    if (typeof window === 'undefined') return '/';
    const params = new URLSearchParams(window.location.search);
    if (
      window.location.pathname === '/admin' ||
      window.location.hash === '#admin' ||
      params.get('admin') === '1'
    ) {
      return '/admin';
    }
    return window.location.pathname;
  });
  const [state, setState] = useState<PersistedState>(() => {
    const loaded = loadState();
    const nativeDev = readNativeAndroidDeviceInfo();
    return {
      ...loaded,
      deviceId: nativeDev.deviceId || loaded.deviceId,
      deviceName: nativeDev.deviceName || loaded.deviceName,
    };
  });
  const [prefillActivationKey, setPrefillActivationKey] = useState<string>('');

  const [initialSession] = useState(() => loadOfflineSession());
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [userToken, setUserToken] = useState<string | null>(() => initialSession?.token ?? null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(
    () => initialSession?.user ?? null,
  );
  const [userActivation, setUserActivation] = useState<UserActivation | null>(
    () => initialSession?.activation ?? null,
  );
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [editingExchangerIndex, setEditingExchangerIndex] = useState<number | null>(null);
  const [deleteExchangerIdx, setDeleteExchangerIdx] = useState<number | null>(null);
  const [showLimitAlert, setShowLimitAlert] = useState(false);
  const [limitAlertMessage, setLimitAlertMessage] = useState(LIMIT_ALERT_SOMALI);
  const [noticeBanner, setNoticeBanner] = useState<{ title: string; body: string } | null>(null);
  const [startingBusy, setStartingBusy] = useState(false);

  const [loop, setLoop] = useState<LoopRuntime>(INITIAL_LOOP);
  const [rawUssdResponse, setRawUssdResponse] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const battery = useBatterySaver();

  const stateRef = useRef(state);
  stateRef.current = state;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const userTokenRef = useRef(userToken);
  userTokenRef.current = userToken;
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const pendingDialTimerRef = useRef<number | null>(null);
  const closeFallbackTimerRef = useRef<number | null>(null);
  const dialWatchdogTimerRef = useRef<number | null>(null);
  const dialInFlightRef = useRef(false);
  const waitingDialogCloseRef = useRef(false);
  const activeDialIdRef = useRef(0);
  const nativeClosedDialIdRef = useRef(-1);
  const pinLoggedDialIdRef = useRef(-1);
  const busyWaitAttemptsRef = useRef(0);
  const nextDialPlanRef = useRef<{
    exchangerIdx: number;
    sim: SimCard;
    triesSoFar: number;
    statusNote: string;
    delayMs: number;
    dialId: number;
  } | null>(null);
  const onUssdPopupRef = useRef<(rawText: string, isTerminal?: boolean) => void>(() => {});
  const onUssdClosedRef = useRef<() => void>(() => {});
  const onNativeStopRef = useRef<() => void>(() => {});

  const navigate = (path: string) => {
    setRoute(path);
    try {
      if (window.location.protocol !== 'file:' && window.location.pathname !== path) {
        window.history.pushState({}, '', path);
      }
    } catch {
      // Ignore history errors on file:// WebViews
    }
  };

  useEffect(() => {
    const onPopState = () => {
      if (window.location.protocol !== 'file:') {
        setRoute(window.location.pathname);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Debounced storage persistence (lighter during active USSD runs)
  useEffect(() => {
    const debounceMs = loop.running ? 1000 : 250;
    const id = window.setTimeout(() => saveState(state), debounceMs);
    return () => window.clearTimeout(id);
  }, [state, loop.running]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', state.darkMode);
    root.classList.toggle('eco-mode', state.ecoMode);
  }, [state.darkMode, state.ecoMode]);

  const syncAndroidDeviceState = useCallback(() => {
    const nativeSims = readNativeAndroidSims();
    const nativeDev = readNativeAndroidDeviceInfo();
    setState((prev) => {
      const nextPermissions = syncNativeAndroidPermissions(prev.permissions);
      const nextDeviceId = nativeDev.deviceId || prev.deviceId;
      const nextDeviceName = nativeDev.deviceName || prev.deviceName;
      if (!nativeSims || nativeSims.length === 0) {
        return {
          ...prev,
          deviceId: nextDeviceId,
          deviceName: nextDeviceName,
          permissions: nextPermissions,
        };
      }
      const nextSims = nativeSims.map((nativeSim) => {
        const existing = prev.sims.find(
          (s) => s.subId === nativeSim.subId || s.slot === nativeSim.slot,
        );
        return {
          ...nativeSim,
          number: nativeSim.number || existing?.number || '',
        };
      });
      const nextSubId = nextSims.some((s) => s.subId === prev.subId)
        ? prev.subId
        : nextSims[0].subId;
      return {
        ...prev,
        deviceId: nextDeviceId,
        deviceName: nextDeviceName,
        permissions: nextPermissions,
        sims: nextSims,
        subId: nextSubId,
      };
    });
  }, []);

  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        syncAndroidDeviceState();
      }
    };
    const onNativePermissionsUpdated = () => {
      syncAndroidDeviceState();
    };
    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('nuuge-permissions-updated', onNativePermissionsUpdated);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    // Register global hooks for native Android AccessibilityService WebView host
    window.__nuugeOnUssdPopup = (rawText: string, isTerminal?: boolean) => {
      onUssdPopupRef.current(rawText, isTerminal);
    };
    window.__nuugeOnUssdClosed = () => {
      onUssdClosedRef.current();
    };
    window.__nuugeStopFromNative = () => {
      onNativeStopRef.current();
    };

    syncAndroidDeviceState();

    const params = new URLSearchParams(window.location.search);
    const serverParam = params.get('server') || params.get('api');
    if (serverParam) {
      setCustomApiBase(serverParam);
    }
    const inviteKey = params.get('activate');
    if (inviteKey) {
      setPrefillActivationKey(inviteKey.trim().toUpperCase());
    }
    if (serverParam || inviteKey) {
      try {
        if (window.location.protocol !== 'file:') {
          params.delete('server');
          params.delete('api');
          params.delete('activate');
          const qs = params.toString();
          window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
        }
      } catch {
        // Ignore history errors on restricted WebViews
      }
    }
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('nuuge-permissions-updated', onNativePermissionsUpdated);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      delete window.__nuugeOnUssdPopup;
      delete window.__nuugeOnUssdClosed;
      delete window.__nuugeStopFromNative;
      if (pendingDialTimerRef.current !== null) {
        window.clearTimeout(pendingDialTimerRef.current);
        pendingDialTimerRef.current = null;
      }
      if (closeFallbackTimerRef.current !== null) {
        window.clearTimeout(closeFallbackTimerRef.current);
        closeFallbackTimerRef.current = null;
      }
      if (dialWatchdogTimerRef.current !== null) {
        window.clearTimeout(dialWatchdogTimerRef.current);
        dialWatchdogTimerRef.current = null;
      }
      dialInFlightRef.current = false;
      waitingDialogCloseRef.current = false;
      nextDialPlanRef.current = null;
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };
  }, []);

  const appendLog = useCallback((tag: string, level: LogLevel, rawMessage: string) => {
    const scrubbed = scrubPinFromLog(rawMessage, stateRef.current.pinSaved);
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: Date.now(),
      tag,
      level,
      message: scrubbed,
    };
    setState((prev) => ({
      ...prev,
      logs: [entry, ...prev.logs].slice(0, 150),
    }));
  }, []);

  const handleSetPermission = useCallback(
    (key: keyof PermissionState, granted: boolean, detail?: string) => {
      setState((prev) => ({
        ...prev,
        permissions: { ...prev.permissions, [key]: granted },
      }));
      appendLog(
        'permissions',
        granted ? 'success' : 'info',
        detail ?? `${key}: ${granted ? 'granted on Android phone' : 'reset'}`,
      );
    },
    [appendLog],
  );

  const handleSyncAllPermissions = useCallback(async () => {
    syncAndroidDeviceState();
    appendLog('permissions', 'info', 'Checked Android device permission state');
  }, [appendLog, syncAndroidDeviceState]);

  const handleClearLogs = useCallback(() => {
    setState((prev) => ({ ...prev, logs: [] }));
  }, []);

  useEffect(() => {
    if (!initialSession) return;
    let active = true;
    apiUserVerifyMe({
      token: initialSession.token,
      deviceId: stateRef.current.deviceId,
      cachedUser: initialSession.user,
      cachedActivation: initialSession.activation,
    }).then((verify) => {
      if (!active) return;
      if (!verify.ok) {
        setAuthNotice(verify.error || 'Session or Active Key invalid.');
        if (verify.signOut) {
          saveOfflineSession(null);
          setUserToken(null);
          setUserProfile(null);
        }
        setUserActivation(null);
        setState((prev) => ({ ...prev, activation: null }));
        return;
      }
      if (verify.user) setUserProfile(verify.user);
      if (verify.activation) {
        setUserActivation(verify.activation);
        saveOfflineSession({
          token: initialSession.token,
          user: verify.user ?? initialSession.user,
          activation: verify.activation,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [initialSession]);

  const handleUserSignOut = () => {
    setNativeAndroidSessionPin('');
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    saveOfflineSession(null);
    setState((prev) => ({ ...prev, activation: null }));
    setLoop(INITIAL_LOOP);
    setRawUssdResponse('');
    setUserToken(null);
    setUserProfile(null);
    setUserActivation(null);
    setAuthNotice(null);
  };

  /* ---------------- Separated Admin Portal Route (/admin) ---------------- */
  if (route === '/admin') {
    return (
      <AdminPortal
        adminToken={adminToken}
        darkMode={state.darkMode}
        onToggleDark={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
        onSetAdminToken={setAdminToken}
        onBackToUserApp={() => navigate('/')}
      />
    );
  }

  /* ---------------- Separated User Auth & Active Key Gates (/) ---------------- */
  if (!userToken || !userActivation) {
    return (
      <UserAuthGate
        deviceId={state.deviceId}
          deviceName={state.deviceName}
          userToken={userToken}
          userProfile={userProfile}
          prefillKey={prefillActivationKey}
          activationNotice={authNotice}
          darkMode={state.darkMode}
          onToggleDark={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
          onUpdateDeviceName={(name) => setState((prev) => ({ ...prev, deviceName: name }))}
          onAuthenticated={({ token, user, activated, activation, activationReason }) => {
            setUserToken(token);
            setUserProfile(user);
            if (activated && activation) {
              setUserActivation(activation);
              setAuthNotice(null);
              saveOfflineSession({ token, user, activation });
              setState((prev) => ({
                ...prev,
                activation: {
                  ...activation,
                  activatedAt: Date.now(),
                },
              }));
              appendLog('auth', 'success', `Signed in offline (${activation.keyCode})`);
            } else {
              setUserActivation(null);
              setAuthNotice(activationReason ?? null);
            }
          }}
          onActivated={({ token, user, activation }) => {
            const nextToken = token || userToken;
            if (token) setUserToken(token);
            setUserProfile(user);
            setUserActivation(activation);
            setAuthNotice(null);
            if (nextToken) {
              saveOfflineSession({ token: nextToken, user, activation });
            }
            setState((prev) => ({
              ...prev,
              activation: {
                ...activation,
                activatedAt: Date.now(),
              },
            }));
            appendLog('auth', 'success', `Active Key verified (${activation.keyCode})`);
          }}
        onSignOut={handleUserSignOut}
        onOpenAdminPortal={() => navigate('/admin')}
      />
    );
  }

  /* ---------------- Authorized User Single-Window Workspace ---------------- */
  const selectedSim =
    state.sims.find((s) => s.subId === state.subId) ?? state.sims[0] ?? null;
  const countToday = selectedSim ? getCountToday(state, selectedSim.subId) : 0;
  const missingPermissionsCount = Object.values(state.permissions).filter((v) => !v).length;

  const countsBySub: Record<number, number> = {};
  for (const sim of state.sims) {
    countsBySub[sim.subId] = getCountToday(state, sim.subId);
  }

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
  };

  const clearPendingDial = () => {
    if (pendingDialTimerRef.current !== null) {
      window.clearTimeout(pendingDialTimerRef.current);
      pendingDialTimerRef.current = null;
    }
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    if (dialWatchdogTimerRef.current !== null) {
      window.clearTimeout(dialWatchdogTimerRef.current);
      dialWatchdogTimerRef.current = null;
    }
    waitingDialogCloseRef.current = false;
    dialInFlightRef.current = false;
    nativeClosedDialIdRef.current = -1;
    pinLoggedDialIdRef.current = -1;
    busyWaitAttemptsRef.current = 0;
    nextDialPlanRef.current = null;
  };

  const getLimitStopMessage = () => {
    const cur = stateRef.current;
    return cur.autoSwitchSim && cur.sims.length > 1
      ? ALL_SIMS_LIMIT_ALERT_SOMALI
      : LIMIT_ALERT_SOMALI;
  };

  const stopLoop = (reason: string, isError = false, triggerLimitDialog = false) => {
    activeDialIdRef.current += 1;
    clearPendingDial();
    setNativeAndroidSessionPin('');
    releaseWakeLock();
    setLoop((prev) => ({
      ...prev,
      running: false,
      stopping: false,
      phase: 'IDLE',
      boughtFlash: false,
      lastStopMessage: reason,
      lastStopIsError: isError,
    }));
    appendLog('loop', isError ? 'error' : 'info', `Stopped: ${reason}`);
    if (triggerLimitDialog) {
      setLimitAlertMessage(reason);
      void sendRealAndroidNotification('Nuuge · Daily SIM Limit', reason);
      setShowLimitAlert(true);
    }
  };

  const tryAutoSwitchSim = (
    currentSimId: number,
    markCurrentSimFull: boolean,
  ): SimCard | null => {
    const cur = stateRef.current;
    const day = todayKey();
    const updatedCounts = { ...cur.countsBySimDay };
    if (markCurrentSimFull) {
      updatedCounts[simDayKey(currentSimId, day)] = DAILY_LIMIT;
    }

    if (!cur.autoSwitchSim || cur.sims.length <= 1) {
      if (markCurrentSimFull) {
        stateRef.current = { ...cur, countsBySimDay: updatedCounts };
        setState((prev) => ({
          ...prev,
          countsBySimDay: {
            ...prev.countsBySimDay,
            [simDayKey(currentSimId, day)]: DAILY_LIMIT,
          },
        }));
      }
      return null;
    }

    const currentIdx = Math.max(
      0,
      cur.sims.findIndex((s) => s.subId === currentSimId),
    );
    let nextSim: SimCard | null = null;
    for (let offset = 1; offset < cur.sims.length; offset += 1) {
      const candidate = cur.sims[(currentIdx + offset) % cur.sims.length];
      const isNonSomtel = /telesom|golis|hormuud|somlink|amtelsom|airtel|safaricom/i.test(
        candidate.carrier ?? '',
      );
      if (isNonSomtel) continue;
      const candidateCount = updatedCounts[simDayKey(candidate.subId, day)] ?? 0;
      if (candidateCount < DAILY_LIMIT) {
        nextSim = candidate;
        break;
      }
    }

    if (!nextSim) {
      if (markCurrentSimFull) {
        stateRef.current = { ...cur, countsBySimDay: updatedCounts };
        setState((prev) => ({
          ...prev,
          countsBySimDay: {
            ...prev.countsBySimDay,
            [simDayKey(currentSimId, day)]: DAILY_LIMIT,
          },
        }));
      }
      return null;
    }

    const fromSim = cur.sims.find((s) => s.subId === currentSimId);
    const switchMsg = `SIM ${fromSim?.slot ?? currentSimId} reached ${DAILY_LIMIT}/${DAILY_LIMIT} · Auto-switched to ${nextSim.label} (same PIN) & continuing`;
    const switchLog: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      at: Date.now(),
      tag: 'sim',
      level: 'info',
      message: switchMsg,
    };

    const nextState: PersistedState = {
      ...cur,
      subId: nextSim.subId,
      countsBySimDay: updatedCounts,
      logs: [switchLog, ...cur.logs].slice(0, 150),
    };
    stateRef.current = nextState;
    setState((prev) => ({
      ...prev,
      subId: nextSim.subId,
      countsBySimDay: markCurrentSimFull
        ? { ...prev.countsBySimDay, [simDayKey(currentSimId, day)]: DAILY_LIMIT }
        : prev.countsBySimDay,
      logs: [switchLog, ...prev.logs].slice(0, 150),
    }));

    void sendRealAndroidNotification('Nuuge · SIM Auto-Switched', switchMsg);
    return nextSim;
  };

  const armDialWatchdog = (dialId: number) => {
    if (dialWatchdogTimerRef.current !== null) {
      window.clearTimeout(dialWatchdogTimerRef.current);
      dialWatchdogTimerRef.current = null;
    }
    if (!hasNativeAndroidBridge()) return;
    dialWatchdogTimerRef.current = window.setTimeout(() => {
      dialWatchdogTimerRef.current = null;
      const curLoop = loopRef.current;
      const curState = stateRef.current;
      if (
        !curLoop.running ||
        curLoop.stopping ||
        activeDialIdRef.current !== dialId ||
        waitingDialogCloseRef.current
      ) {
        return;
      }
      const activeSim =
        curState.sims.find((s) => s.subId === curState.subId) ?? curState.sims[0];
      if (!activeSim) {
        stopLoop('No SIM selected.', true);
        return;
      }
      const num = curLoop.activeNumber ?? curState.numbers[curLoop.exchangerIndex] ?? '';
      clearNativeUssdBusy();
      appendLog(
        'ussd',
        'warn',
        `No USSD answer within 35s on ${prettyNumber(num)}. Re-dialing safely.`,
      );
      if (pendingDialTimerRef.current !== null) {
        window.clearTimeout(pendingDialTimerRef.current);
        pendingDialTimerRef.current = null;
      }
      dialInFlightRef.current = true;
      const expectedDialId = activeDialIdRef.current;
      pendingDialTimerRef.current = window.setTimeout(() => {
        pendingDialTimerRef.current = null;
        if (
          !loopRef.current.running ||
          loopRef.current.stopping ||
          activeDialIdRef.current !== expectedDialId
        ) {
          dialInFlightRef.current = false;
          return;
        }
        dialInFlightRef.current = false;
        dialExchangerAt(
          curLoop.exchangerIndex,
          activeSim,
          curLoop.tries,
          `Timed out waiting for ${prettyNumber(num)}. Re-dialing ${exchangeCode(num, curState.amount)}...`,
        );
      }, 600);
    }, 35000);
  };

  const dialExchangerAt = (
    exchangerIdx: number,
    sim: SimCard,
    triesSoFar: number,
    statusNote?: string,
  ) => {
    // Hard lock: never fire a new dial while a USSD session or close-wait is still active
    if (dialInFlightRef.current || waitingDialogCloseRef.current) {
      return;
    }
    if (hasNativeAndroidBridge() && window.NuugeAndroid?.isUssdBusy?.()) {
      if (pendingDialTimerRef.current === null && busyWaitAttemptsRef.current < 50) {
        busyWaitAttemptsRef.current += 1;
        const expectedDialId = activeDialIdRef.current;
        pendingDialTimerRef.current = window.setTimeout(() => {
          pendingDialTimerRef.current = null;
          if (
            !loopRef.current.running ||
            loopRef.current.stopping ||
            activeDialIdRef.current !== expectedDialId
          ) {
            return;
          }
          dialExchangerAt(exchangerIdx, sim, triesSoFar, statusNote);
        }, 120);
      }
      return;
    }

    if (pendingDialTimerRef.current !== null) {
      window.clearTimeout(pendingDialTimerRef.current);
      pendingDialTimerRef.current = null;
    }
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    if (dialWatchdogTimerRef.current !== null) {
      window.clearTimeout(dialWatchdogTimerRef.current);
      dialWatchdogTimerRef.current = null;
    }
    waitingDialogCloseRef.current = false;
    nativeClosedDialIdRef.current = -1;
    pinLoggedDialIdRef.current = -1;
    busyWaitAttemptsRef.current = 0;
    nextDialPlanRef.current = null;

    const curState = stateRef.current;
    if (!userTokenRef.current) {
      stopLoop('Signed out.', true);
      return;
    }
    const numbers = curState.numbers;
    if (numbers.length === 0) {
      stopLoop('No exchanger numbers configured.', true);
      return;
    }

    let activeSim = sim;
    if (getCountToday(curState, activeSim.subId) >= DAILY_LIMIT) {
      const switched = tryAutoSwitchSim(activeSim.subId, false);
      if (!switched) {
        stopLoop(getLimitStopMessage(), true, true);
        return;
      }
      activeSim = switched;
    }

    const safeIndex = ((exchangerIdx % numbers.length) + numbers.length) % numbers.length;
    const num = numbers[safeIndex];
    const code = exchangeCode(num, curState.amount);

    dialInFlightRef.current = true;
    const dialMode = launchRealAndroidDial(code, activeSim.subId);
    if (dialMode === 'busy') {
      // Native side reported an ongoing USSD session or cooldown; wait cleanly and retry without incrementing tries
      const expectedDialId = activeDialIdRef.current;
      pendingDialTimerRef.current = window.setTimeout(() => {
        pendingDialTimerRef.current = null;
        dialInFlightRef.current = false;
        if (
          !loopRef.current.running ||
          loopRef.current.stopping ||
          activeDialIdRef.current !== expectedDialId
        ) {
          return;
        }
        dialExchangerAt(exchangerIdx, activeSim, triesSoFar, statusNote);
      }, 150);
      return;
    }

    activeDialIdRef.current += 1;
    const dialId = activeDialIdRef.current;
    const nextTries = triesSoFar + 1;
    const sessionBuys = triesSoFar === 0 ? 0 : loopRef.current.sessionBuys;

    const defaultPopup =
      dialMode === 'native'
        ? `Dialed ${code} on ${activeSim.label}. Waiting for eDahab USSD pop-up...`
        : `Android Phone Dialer opened with ${code} (${activeSim.label}). Enter your PIN on screen, then paste or confirm the eDahab answer below.`;

    const nextLoop: LoopRuntime = {
      running: true,
      stopping: false,
      phase: 'DIAL',
      exchangerIndex: safeIndex,
      activeNumber: num,
      tries: nextTries,
      sessionBuys,
      boughtFlash: false,
      popupText: statusNote ?? defaultPopup,
      dialCode: code,
      dialMode,
      lastStopMessage: null,
      lastStopIsError: false,
    };
    loopRef.current = nextLoop;
    setLoop(nextLoop);
    armDialWatchdog(dialId);
    appendLog(
      'ussd',
      'info',
      `Dialed ${code} on ${activeSim.label} (${dialMode === 'native' ? 'Android SIM' : 'Phone Dialer'})`,
    );
  };

  const proceedToScheduledDial = () => {
    const plan = nextDialPlanRef.current;
    if (!plan) return;
    if (
      !loopRef.current.running ||
      loopRef.current.stopping ||
      plan.dialId !== activeDialIdRef.current
    ) {
      nextDialPlanRef.current = null;
      waitingDialogCloseRef.current = false;
      dialInFlightRef.current = false;
      return;
    }
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    if (pendingDialTimerRef.current !== null) {
      window.clearTimeout(pendingDialTimerRef.current);
      pendingDialTimerRef.current = null;
    }

    // If native bridge is still waiting for the USSD window to close, wait cleanly instead of colliding
    if (hasNativeAndroidBridge() && window.NuugeAndroid?.isUssdBusy?.()) {
      const expectedDialId = plan.dialId;
      closeFallbackTimerRef.current = window.setTimeout(() => {
        closeFallbackTimerRef.current = null;
        if (activeDialIdRef.current !== expectedDialId) return;
        proceedToScheduledDial();
      }, 120);
      return;
    }

    nextDialPlanRef.current = null;
    waitingDialogCloseRef.current = false;

    const expectedDialId = plan.dialId;
    if (plan.delayMs <= 0) {
      dialInFlightRef.current = false;
      dialExchangerAt(plan.exchangerIdx, plan.sim, plan.triesSoFar, plan.statusNote);
      return;
    }
    // Keep dialInFlightRef locked during the post-close cooldown so nothing can fire early
    dialInFlightRef.current = true;
    pendingDialTimerRef.current = window.setTimeout(() => {
      pendingDialTimerRef.current = null;
      if (
        !loopRef.current.running ||
        loopRef.current.stopping ||
        activeDialIdRef.current !== expectedDialId
      ) {
        dialInFlightRef.current = false;
        return;
      }
      dialInFlightRef.current = false;
      dialExchangerAt(plan.exchangerIdx, plan.sim, plan.triesSoFar, plan.statusNote);
    }, plan.delayMs);
  };

  const scheduleNextDial = (
    exchangerIdx: number,
    sim: SimCard,
    triesSoFar: number,
    statusNote: string,
    delayMs = 150,
  ) => {
    if (pendingDialTimerRef.current !== null) {
      window.clearTimeout(pendingDialTimerRef.current);
      pendingDialTimerRef.current = null;
    }
    if (closeFallbackTimerRef.current !== null) {
      window.clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
    if (dialWatchdogTimerRef.current !== null) {
      window.clearTimeout(dialWatchdogTimerRef.current);
      dialWatchdogTimerRef.current = null;
    }

    if (!hasNativeAndroidBridge()) {
      waitingDialogCloseRef.current = false;
      dialInFlightRef.current = false;
      nextDialPlanRef.current = null;
      dialExchangerAt(exchangerIdx, sim, triesSoFar, statusNote);
      return;
    }

    const expectedDialId = activeDialIdRef.current;
    // Stay locked until dialog closes AND cooldown finishes
    dialInFlightRef.current = true;
    waitingDialogCloseRef.current = true;
    nextDialPlanRef.current = {
      exchangerIdx,
      sim,
      triesSoFar,
      statusNote,
      delayMs,
      dialId: expectedDialId,
    };
    setLoop((prev) => ({
      ...prev,
      phase: 'ANSWER',
      popupText: statusNote,
    }));
    if (nativeClosedDialIdRef.current === expectedDialId) {
      proceedToScheduledDial();
      return;
    }
    // Wait up to 4.0s for Android Accessibility to confirm the USSD pop-up fully dismissed
    closeFallbackTimerRef.current = window.setTimeout(() => {
      closeFallbackTimerRef.current = null;
      if (activeDialIdRef.current !== expectedDialId) return;
      proceedToScheduledDial();
    }, 4000);
  };

  const processRealUssdResponse = (
    rawText: string,
    explicitKind?: PopupKind,
    isTerminalFromNative?: boolean,
  ) => {
    const curLoop = loopRef.current;
    const curState = stateRef.current;
    if (!curLoop.running) return;
    if (waitingDialogCloseRef.current && explicitKind === undefined) return;

    const activeSim =
      curState.sims.find((s) => s.subId === curState.subId) ?? curState.sims[0];
    if (!activeSim) {
      stopLoop('No SIM selected.', true);
      return;
    }

    const numbers = curState.numbers;
    if (numbers.length === 0) {
      stopLoop('No exchanger numbers configured.', true);
      return;
    }

    const safeIndex = curLoop.exchangerIndex % numbers.length;
    const num = curLoop.activeNumber ?? numbers[safeIndex];
    const kind = explicitKind ?? classifyPopup(rawText);
    const trimmedText = rawText.trim();
    const parsedBal = trimmedText ? parseReceipt(trimmedText).balance : null;
    if (parsedBal !== null && parsedBal !== curState.lastBalance) {
      const updatedBalState = { ...curState, lastBalance: parsedBal };
      stateRef.current = updatedBalState;
      setState((prev) => ({ ...prev, lastBalance: parsedBal }));
    }

    if (kind === PopupKind.PIN_PROMPT) {
      armDialWatchdog(activeDialIdRef.current);
      const nextPopup =
        trimmedText ||
        `PIN prompt detected for ${prettyNumber(num)}. Entering saved PIN immediately...`;
      setLoop((prev) =>
        prev.phase === 'PIN_PROMPT' && prev.popupText === nextPopup
          ? prev
          : { ...prev, phase: 'PIN_PROMPT', popupText: nextPopup },
      );
      if (pinLoggedDialIdRef.current !== activeDialIdRef.current) {
        pinLoggedDialIdRef.current = activeDialIdRef.current;
        appendLog('ussd', 'info', `PIN prompt on ${prettyNumber(num)} (entering ••••)`);
      }
      return;
    }

    if (kind === PopupKind.RUNNING) {
      const nextPopup = trimmedText || `USSD code running (${curLoop.dialCode})...`;
      setLoop((prev) =>
        prev.phase === 'DIAL' && prev.popupText === nextPopup
          ? prev
          : { ...prev, phase: 'DIAL', popupText: nextPopup },
      );
      return;
    }

    // Never fire a duplicate call on intermediate non-terminal Android screens
    if (kind === PopupKind.UNKNOWN && isTerminalFromNative === false) {
      if (trimmedText) {
        setLoop((prev) =>
          prev.popupText === trimmedText ? prev : { ...prev, popupText: trimmedText },
        );
      }
      return;
    }

    if (kind === PopupKind.SUCCESS) {
      const receipt = trimmedText ? parseReceipt(trimmedText) : { tix: null, shillings: null, balance: null };
      const tixId = receipt.tix ?? `MAN-${Date.now().toString(36).toUpperCase()}`;
      const boughtAmount = receipt.shillings ?? curState.amount;
      const newBal = receipt.balance ?? curState.lastBalance;
      const simId = activeSim.subId;
      const key = simDayKey(simId);
      const seenTix = curState.tixBySimDay[key] ?? [];

      if (seenTix.includes(tixId)) {
        appendLog('ussd', 'warn', `Receipt ${tixId} already recorded today — skipped duplicate.`);
        scheduleNextDial(
          safeIndex,
          activeSim,
          curLoop.tries,
          `OK pressed on ${tixId}. Repeating ${exchangeCode(num, curState.amount)}...`,
          150,
        );
        return;
      }

      const nextCount = (curState.countsBySimDay[key] ?? 0) + 1;
      const nextSessionBuys = curLoop.sessionBuys + 1;
      const newBuy: BuyRecord = {
        at: Date.now(),
        exchanger: num,
        shillings: boughtAmount,
        tix: tixId,
        subId: simId,
      };
      const logEntry: LogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: Date.now(),
        tag: 'buy',
        level: 'success',
        message: `Bought ${formatThousands(boughtAmount)} SLSH from ${prettyNumber(num)} · ${tixId} (${nextCount}/${DAILY_LIMIT})`,
      };

      const updatedState: PersistedState = {
        ...curState,
        buys: [newBuy, ...curState.buys].slice(0, MAX_BUYS),
        countsBySimDay: { ...curState.countsBySimDay, [key]: nextCount },
        tixBySimDay: { ...curState.tixBySimDay, [key]: [...seenTix, tixId] },
        lastBalance: newBal,
        logs: [logEntry, ...curState.logs].slice(0, 150),
      };
      stateRef.current = updatedState;
      setState(updatedState);
      loopRef.current = {
        ...curLoop,
        sessionBuys: nextSessionBuys,
        boughtFlash: true,
      };
      setLoop((prev) => ({
        ...prev,
        sessionBuys: nextSessionBuys,
        boughtFlash: true,
      }));
      updateNativeAndroidSessionBuys(nextSessionBuys);
      setRawUssdResponse('');

      void sendRealAndroidNotification(
        'Nuuge · Buy Recorded',
        `${formatThousands(boughtAmount)} SLSH from ${prettyNumber(num)} (${nextCount}/${DAILY_LIMIT})`,
      );

      if (curLoop.stopping) {
        stopLoop('Stopped after recording last answer.', false);
        return;
      }
      if (nextCount >= DAILY_LIMIT) {
        const switched = tryAutoSwitchSim(simId, true);
        if (switched) {
          scheduleNextDial(
            safeIndex,
            switched,
            curLoop.tries,
            `SIM ${activeSim.slot} hit ${DAILY_LIMIT}/${DAILY_LIMIT}. Switched to ${switched.label} (same PIN) & dialing ${exchangeCode(num, curState.amount)}...`,
            220,
          );
          return;
        }
        stopLoop(getLimitStopMessage(), true, true);
        return;
      }
      if (newBal >= 0 && newBal < curState.amount) {
        stopLoop(
          `Balance (${formatThousands(newBal)} SLSH) is below buy amount (${formatThousands(curState.amount)} SLSH).`,
          true,
        );
        return;
      }

      scheduleNextDial(
        safeIndex,
        activeSim,
        curLoop.tries,
        `Bought ${tixId} (${nextCount}/${DAILY_LIMIT}). Repeating ${exchangeCode(num, curState.amount)}...`,
        150,
      );
      return;
    }

    if (kind === PopupKind.NO_DOLLARS) {
      setRawUssdResponse('');
      appendLog(
        'ussd',
        'warn',
        `${prettyNumber(num)} has insufficient balance / no dollars. Moving to next exchanger.`,
      );
      if (curLoop.stopping) {
        stopLoop('Stopped by user', false);
        return;
      }
      const nextIdx = (safeIndex + 1) % numbers.length;
      scheduleNextDial(
        nextIdx,
        activeSim,
        curLoop.tries,
        `${prettyNumber(num)} has no sufficient balance. Switching to ${prettyNumber(numbers[nextIdx])}...`,
        150,
      );
      return;
    }

    if (kind === PopupKind.DAILY_LIMIT) {
      setRawUssdResponse('');
      const dayKey = simDayKey(activeSim.subId);
      const nextCounts = { ...curState.countsBySimDay, [dayKey]: DAILY_LIMIT };
      const limitLog: LogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: Date.now(),
        tag: 'ussd',
        level: 'warn',
        message: `Carrier limit popup on ${activeSim.label}: "${scrubPinFromLog(trimmedText || LIMIT_ALERT_SOMALI, curState.pinSaved)}" — stopped immediately.`,
      };
      const updatedLimitState: PersistedState = {
        ...curState,
        countsBySimDay: nextCounts,
        logs: [limitLog, ...curState.logs].slice(0, 150),
      };
      stateRef.current = updatedLimitState;
      setState(updatedLimitState);
      stopLoop(LIMIT_ALERT_SOMALI, true, true);
      return;
    }

    if (kind === PopupKind.WRONG_PIN || isWrongPinError(trimmedText)) {
      setRawUssdResponse('');
      const wrongPinMsg =
        'PIN-ku ma saxna ama ma jiro — shaqadii waa la joojiyay, OK-na lama taaban. Fadlan sax eDahab PIN-kaaga.';
      appendLog(
        'ussd',
        'error',
        `PIN-ku ma saxna ama ma jiro (${prettyNumber(num)}). Shaqadii waa la joojiyay iyada oo aan OK la taaban.`,
      );
      stopLoop(wrongPinMsg, true);
      void sendRealAndroidNotification('Nuuge · PIN-ku ma saxna', wrongPinMsg);
      setNoticeBanner({
        title: 'PIN-ku ma saxna',
        body: wrongPinMsg,
      });
      return;
    }

    if (kind === PopupKind.NETWORK) {
      setRawUssdResponse('');
      appendLog(
        'ussd',
        'warn',
        `Error pop-up on ${prettyNumber(num)} — OK pressed. Retrying cleanly.`,
      );
      if (curLoop.stopping) {
        stopLoop('Stopped by user', false);
        return;
      }
      scheduleNextDial(
        safeIndex,
        activeSim,
        curLoop.tries,
        `Error cleared (OK) on ${prettyNumber(num)}. Re-dialing ${exchangeCode(num, curState.amount)}...`,
        300,
      );
      return;
    }

    setRawUssdResponse('');
    appendLog(
      'ussd',
      'warn',
      `Closed pop-up on ${prettyNumber(num)} — retrying same exchanger.`,
    );
    if (curLoop.stopping) {
      stopLoop('Stopped by user', false);
      return;
    }
    scheduleNextDial(
      safeIndex,
      activeSim,
      curLoop.tries,
      `Pop-up closed (OK). Re-dialing ${exchangeCode(num, curState.amount)}...`,
      220,
    );
  };

  onUssdPopupRef.current = (rawText: string, isTerminal?: boolean) => {
    processRealUssdResponse(rawText, undefined, isTerminal);
  };
  onUssdClosedRef.current = () => {
    nativeClosedDialIdRef.current = activeDialIdRef.current;
    proceedToScheduledDial();
  };

  const handleStart = async () => {
    if (loop.running || startingBusy) return;
    if (missingPermissionsCount > 0) {
      scrollToSection('section-permissions');
      setNoticeBanner({
        title: 'Permissions missing',
        body: 'Allow all 4 Android mobile permissions below before starting.',
      });
      return;
    }
    if (!selectedSim) {
      setNoticeBanner({ title: "Can't start yet", body: 'Choose a Somtel SIM card to buy with.' });
      return;
    }
    if (!state.pinSaved) {
      setNoticeBanner({ title: "Can't start yet", body: 'Set your eDahab PIN first.' });
      return;
    }
    if (!state.amount || state.amount <= 0) {
      setNoticeBanner({ title: "Can't start yet", body: 'Enter the SLSH shillings per buy.' });
      return;
    }
    if (state.numbers.length === 0) {
      setNoticeBanner({ title: "Can't start yet", body: 'Add at least one real exchanger number.' });
      return;
    }
    let activeSimForStart = selectedSim;
    if (countToday >= DAILY_LIMIT) {
      const switched = tryAutoSwitchSim(selectedSim.subId, false);
      if (!switched) {
        setLimitAlertMessage(getLimitStopMessage());
        setShowLimitAlert(true);
        return;
      }
      activeSimForStart = switched;
    }

    // Verify User Email + Phone Lock + Active Key (server when online, local engine when offline)
    setStartingBusy(true);
    try {
      const verify = await apiUserVerifyMe({
        token: userToken,
        deviceId: state.deviceId,
        cachedUser: userProfile,
        cachedActivation: userActivation,
      });
      if (!verify.ok) {
        setAuthNotice(verify.error || 'Session or Active Key invalid.');
        if (verify.signOut) {
          saveOfflineSession(null);
          setUserToken(null);
          setUserProfile(null);
        }
        setUserActivation(null);
        setState((prev) => ({ ...prev, activation: null }));
        return;
      }
      if (verify.user) setUserProfile(verify.user);
      if (verify.activation) setUserActivation(verify.activation);
    } finally {
      setStartingBusy(false);
    }

    // Acquire Android Screen Wake Lock while buying session is open
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        wakeLockRef.current = await (
          navigator as unknown as {
            wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
          }
        ).wakeLock.request('screen');
      } catch {
        // Ignore if battery saver or browser denies wake lock
      }
    }

    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    updateNativeAndroidSessionBuys(0);
    setNativeAndroidSessionPin(state.pinSaved);
    appendLog(
      'loop',
      'info',
      `Started Android USSD session on ${activeSimForStart.label} · ${formatThousands(state.amount)} SLSH`,
    );
    dialExchangerAt(0, activeSimForStart, 0);
  };

  const handleRequestStop = () => {
    if (!loop.running || loop.stopping) return;
    stopLoop('Stopped by user', false);
  };

  onNativeStopRef.current = () => {
    if (loopRef.current.running) {
      stopLoop('Stopped by user', false);
    }
  };

  const handleSaveExchanger = (nineDigits: string) => {
    setState((prev) => {
      const next = [...prev.numbers];
      if (editingExchangerIndex !== null) {
        next[editingExchangerIndex] = nineDigits;
      } else {
        next.push(nineDigits);
      }
      return { ...prev, numbers: next };
    });
    setSheet(null);
    setEditingExchangerIndex(null);
  };

  const handleMoveExchanger = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= state.numbers.length) return;
    setState((prev) => {
      const next = [...prev.numbers];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, numbers: next };
    });
  };

  const handleDeleteExchanger = (index: number) => {
    setState((prev) => ({
      ...prev,
      numbers: prev.numbers.filter((_, i) => i !== index),
    }));
    setDeleteExchangerIdx(null);
  };

  const handleResetSimCount = (subId: number) => {
    const key = simDayKey(subId, todayKey());
    setState((prev) => ({
      ...prev,
      countsBySimDay: { ...prev.countsBySimDay, [key]: 0 },
      tixBySimDay: { ...prev.tixBySimDay, [key]: [] },
    }));
  };

  const fullToday = countToday >= DAILY_LIMIT;
  const remainingToday = Math.max(0, DAILY_LIMIT - countToday);

  const statusLabel = loop.stopping
    ? 'Stopping, reading the last answer'
    : loop.running && loop.boughtFlash
      ? `Bought · ${prettyNumber(loop.activeNumber ?? '')}`
      : loop.running
        ? `Trying ${prettyNumber(loop.activeNumber ?? '')}`
        : loop.lastStopMessage
          ? loop.lastStopMessage
          : 'Ready to buy';

  const anchorLinks = [
    { id: 'section-instrument', label: 'Operate' },
    { id: 'section-permissions', label: 'Permissions' },
    { id: 'section-logs', label: 'Activity Log' },
    { id: 'section-tester', label: 'USSD Tester' },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-12">
      {/* Strict 3-Zone Mobile & Desktop Top Bar + Sticky Top Start/Stop Control */}
      <header className="sticky top-0 z-30 bg-[var(--bg-surface)]/95 backdrop-blur-md eco-no-blur border-b border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => scrollToSection('section-instrument')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none"
          >
            <NuugeLogo size={32} />
            <div className="text-left">
              <span className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)] block leading-none">
                Nuuge
              </span>
              <span className="md:hidden text-[11px] font-mono-tabular text-[var(--text-muted)] block mt-0.5">
                SIM {selectedSim?.slot ?? 1} · {countToday}/{DAILY_LIMIT}
              </span>
            </div>
          </button>

          <nav className="hidden md:flex items-center gap-6">
            {anchorLinks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="py-5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, ecoMode: !prev.ecoMode }))}
              title={state.ecoMode ? 'Battery Saver active' : 'Enable Battery Saver'}
              aria-label="Toggle Battery Saver"
              className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl transition-colors ${
                state.ecoMode
                  ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <BatteryCharging className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
              aria-label={state.darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="hidden sm:flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              {state.darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={loop.running}
              onClick={handleUserSignOut}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open Mobile App Menu"
              className="md:hidden inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold"
            >
              <Menu className="w-4 h-4" />
              Menu
            </button>
          </div>
        </div>

        {/* Mobile Quick Navigation Strip */}
        <div className="md:hidden border-t border-[var(--border-hairline)] px-3 py-1.5 grid grid-cols-4 gap-1 bg-[var(--bg-surface)]">
          {anchorLinks.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToSection(item.id)}
              className="py-1.5 text-[11px] font-semibold rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] text-center truncate"
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Single Top Start / Stop Bar */}
        <div className="border-t border-[var(--border-hairline)] px-4 sm:px-6 py-2 bg-[var(--bg-surface)]">
          <div className="max-w-7xl mx-auto">
            <button
              type="button"
              disabled={loop.stopping || startingBusy}
              onClick={loop.running ? handleRequestStop : handleStart}
              className={`w-full h-11 rounded-xl font-display text-sm font-bold text-white flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50 px-4 ${
                loop.running
                  ? 'bg-[var(--danger)] hover:opacity-90'
                  : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              {loop.running ? (
                <>
                  <Square className="w-4 h-4 fill-current shrink-0" />
                  <span>{loop.stopping ? 'Stopping...' : 'Stop'}</span>
                  <span className="px-2 py-0.5 rounded-md bg-black/20 font-mono-tabular text-xs font-extrabold">
                    {loop.sessionBuys}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current shrink-0" />
                  <span>{startingBusy ? 'Verifying...' : 'Start buying'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile App Menu Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex justify-end bg-black/55 backdrop-blur-xs eco-no-blur">
          <div className="w-[84%] max-w-xs h-full bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] flex flex-col justify-between p-5 overflow-y-auto">
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
                <div className="flex items-center gap-2.5">
                  <NuugeLogo size={30} />
                  <div>
                    <div className="font-display text-base font-bold leading-none">Nuuge Menu</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1 truncate max-w-[160px]">
                      {userProfile?.email?.endsWith('@device.nuuge') ||
                      userProfile?.email?.endsWith('@offline.nuuge')
                        ? userProfile?.fullName || userActivation.keyCode
                        : userProfile?.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close Menu"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1">
                <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Navigation
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    scrollToSection('section-instrument');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-semibold hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <Play className="w-4 h-4 text-[var(--accent-primary)]" />
                    Operate ({countToday}/{DAILY_LIMIT})
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                </button>
                <button
                  type="button"
                  disabled={loop.running}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setSheet('sim');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-semibold hover:bg-[var(--bg-muted)] disabled:opacity-45"
                >
                  <span className="flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 text-[var(--accent-primary)]" />
                    Switch SIM Card (SIM {selectedSim?.slot ?? 1})
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    scrollToSection('section-permissions');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-semibold hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)]" />
                    Permissions
                  </span>
                  {missingPermissionsCount > 0 ? (
                    <span className="text-xs font-bold text-[var(--danger)]">
                      {missingPermissionsCount} missing
                    </span>
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    scrollToSection('section-logs');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-semibold hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <Activity className="w-4 h-4 text-[var(--accent-primary)]" />
                    Activity Log ({state.logs.length})
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    scrollToSection('section-tester');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-semibold hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <Terminal className="w-4 h-4 text-[var(--accent-primary)]" />
                    USSD Tester
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                </button>
              </div>

              <div className="space-y-1 pt-2 border-t border-[var(--border-hairline)]">
                <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  App Controls
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setState((prev) => ({ ...prev, autoSwitchSim: !prev.autoSwitchSim }))
                  }
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <RefreshCw className="w-4 h-4 text-[var(--accent-primary)]" />
                    Auto-switch SIM
                  </span>
                  <span className="text-xs font-bold text-[var(--accent-primary)]">
                    {state.autoSwitchSim ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, ecoMode: !prev.ecoMode }))}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    <Zap className="w-4 h-4 text-[var(--accent-primary)]" />
                    Battery Saver
                  </span>
                  <span className="text-xs font-bold text-[var(--accent-primary)]">
                    {state.ecoMode ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, darkMode: !prev.darkMode }))}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium hover:bg-[var(--bg-muted)]"
                >
                  <span className="flex items-center gap-2.5">
                    {state.darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                    Theme
                  </span>
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    {state.darkMode ? 'Dark' : 'Light'}
                  </span>
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={loop.running}
              onClick={() => {
                setMobileMenuOpen(false);
                handleUserSignOut();
              }}
              className="mt-6 w-full py-3 rounded-xl bg-[var(--danger-tint)] text-[var(--danger)] text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </div>
      )}

      {/* Unified User Single Window */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-10">
        {!hasNativeAndroidBridge() && (
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 rounded-2xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]">
            <div className="flex items-center gap-3 text-sm font-medium min-w-0">
              <Smartphone className="w-5 h-5 shrink-0" />
              <span>
                Email-kaagu waa active — soo deji <strong>Nuuge Android APK</strong> si uu taleefankaaga uga shaqeeyo.
              </span>
            </div>
            <a
              href={DEFAULT_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-[var(--accent-primary)] text-white whitespace-nowrap shrink-0 hover:bg-[var(--accent-hover)]"
            >
              <Download className="w-3.5 h-3.5" />
              Download APK
            </a>
          </div>
        )}
        {missingPermissionsCount > 0 && (
          <div className="flex items-center justify-between gap-4 px-5 py-3.5 rounded-2xl bg-[var(--danger-tint)] text-[var(--danger)]">
            <div className="flex items-center gap-3 text-sm font-medium">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>
                {missingPermissionsCount === 1
                  ? '1 system permission is missing before Nuuge can dial.'
                  : `${missingPermissionsCount} system permissions are missing before Nuuge can dial.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => scrollToSection('section-permissions')}
              className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[var(--danger)] text-white whitespace-nowrap shrink-0"
            >
              Fix below
            </button>
          </div>
        )}

        {/* SECTION 1: OPERATE INSTRUMENT, EXCHANGERS, SETUP & RECENT BUYS */}
        <section id="section-instrument" className="scroll-mt-28">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-6">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {loop.running && (
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          loop.stopping ? 'bg-[var(--warn)]' : 'bg-[var(--accent-primary)]'
                        } ${state.ecoMode ? '' : 'animate-pulse'}`}
                      />
                    )}
                    <span
                      className={`text-sm font-semibold truncate ${
                        loop.lastStopIsError && !loop.running
                          ? 'text-[var(--danger)]'
                          : loop.running
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  {loop.running && loop.dialCode ? (
                    <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
                      {loop.dialCode}
                    </span>
                  ) : (
                    <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
                      {userProfile?.email?.endsWith('@device.nuuge') ||
                      userProfile?.email?.endsWith('@offline.nuuge')
                        ? userProfile?.fullName || userActivation.recipientName || 'Activated'
                        : userProfile?.email}{' '}
                      · {userActivation.keyCode}
                    </span>
                  )}
                </div>

                <div className="flex items-baseline justify-between gap-4">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-5xl sm:text-6xl font-extrabold tracking-tight tabular-nums text-[var(--text-primary)]">
                      {countToday}
                    </span>
                    <span className="font-display text-2xl font-bold tabular-nums text-[var(--text-muted)]">
                      /{DAILY_LIMIT}
                    </span>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-sm font-bold tabular-nums ${
                        fullToday ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {fullToday ? 'Daily limit reached' : `${remainingToday} left today`}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5">
                      {selectedSim?.label ?? 'No SIM selected'}
                    </div>
                  </div>
                </div>

                <MatrixMeter
                  count={countToday}
                  running={loop.running}
                  paused={loop.stopping}
                  ecoMode={state.ecoMode}
                />

                <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)] font-mono-tabular">
                  <span>
                    Balance:{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {state.lastBalance >= 0
                        ? `${formatThousands(state.lastBalance)} SLSH`
                        : 'Unknown'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Run buys:{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {loop.sessionBuys}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Run tries:{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {loop.tries}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Power:{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {state.ecoMode ? 'Eco Saver' : 'Standard'}
                      {battery.supported && battery.levelPct !== null
                        ? ` (${battery.levelPct}%)`
                        : ''}
                    </strong>
                  </span>
                </div>

                {loop.running && !hasNativeAndroidBridge() && (
                  <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--accent-primary)]">
                        Real Android USSD · Android Dialer
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (!selectedSim || !loop.dialCode) return;
                          const mode = launchRealAndroidDial(loop.dialCode, selectedSim.subId);
                          appendLog('ussd', 'info', `Re-dialed ${loop.dialCode} via ${mode}`);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] font-semibold hover:opacity-90"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        Dial {loop.dialCode}
                      </button>
                    </div>

                    <p className="text-xs font-mono-tabular text-[var(--text-primary)] leading-relaxed">
                      {loop.popupText}
                    </p>

                    {!hasNativeAndroidBridge() && (
                      <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                        <div className="flex gap-2">
                          <textarea
                            rows={2}
                            value={rawUssdResponse}
                            onChange={(e) => setRawUssdResponse(e.target.value)}
                            placeholder="Ku dheji farriinta eDahab ee ka soo baxday shaashadda ama SMS-ka..."
                            className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                          />
                          <button
                            type="button"
                            disabled={!rawUssdResponse.trim()}
                            onClick={() => processRealUssdResponse(rawUssdResponse)}
                            className="px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 self-stretch"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Process
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-[var(--text-muted)] mr-1">
                            Ama taabo natiijada:
                          </span>
                          <button
                            type="button"
                            onClick={() => processRealUssdResponse('', PopupKind.SUCCESS)}
                            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] hover:opacity-90"
                          >
                            Bought (Ka sarrifatay)
                          </button>
                          <button
                            type="button"
                            onClick={() => processRealUssdResponse('', PopupKind.NO_DOLLARS)}
                            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)]"
                          >
                            No $ (Kuuguma Jiro)
                          </button>
                          <button
                            type="button"
                            onClick={() => processRealUssdResponse('', PopupKind.DAILY_LIMIT)}
                            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-[var(--danger-tint)] text-[var(--danger)] hover:opacity-90"
                          >
                            SIM Limit (Xadiga)
                          </button>
                          <button
                            type="button"
                            onClick={() => processRealUssdResponse('', PopupKind.NETWORK)}
                            className="px-2.5 py-1 text-xs font-medium rounded-lg bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            MMI Error
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                      Exchangers {state.numbers.length > 0 ? `· ${state.numbers.length}` : ''}
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Tried in order, rotating automatically when an exchanger runs out of dollars.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loop.running}
                    onClick={() => {
                      setEditingExchangerIndex(null);
                      setSheet('exchanger');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] hover:opacity-90 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>

                {state.numbers.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                    Add Somtel exchanger numbers to begin automated USD buying.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {state.numbers.map((num, idx) => {
                      const isActive = loop.running && loop.activeNumber === num;
                      return (
                        <div
                          key={`${num}-${idx}`}
                          className={`px-6 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                            isActive ? 'bg-[var(--accent-tint)]/35' : 'hover:bg-[var(--bg-canvas)]/60'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={loop.running}
                            onClick={() => {
                              setEditingExchangerIndex(idx);
                              setSheet('exchanger');
                            }}
                            className="flex items-center gap-4 text-left min-w-0 flex-1 disabled:cursor-default"
                          >
                            <span
                              className={`text-xs font-mono-tabular font-semibold w-6 shrink-0 ${
                                isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-base font-semibold font-mono-tabular text-[var(--text-primary)] truncate">
                              {prettyNumber(num)}
                            </span>
                            {isActive && (
                              <span className="text-xs font-semibold text-[var(--accent-primary)] whitespace-nowrap">
                                Trying
                              </span>
                            )}
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={loop.running || idx === 0}
                              onClick={() => handleMoveExchanger(idx, -1)}
                              aria-label="Move up"
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:opacity-25 transition-colors"
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={loop.running || idx === state.numbers.length - 1}
                              onClick={() => handleMoveExchanger(idx, 1)}
                              aria-label="Move down"
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-muted)] disabled:opacity-25 transition-colors"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={loop.running}
                              onClick={() => setDeleteExchangerIdx(idx)}
                              aria-label="Remove exchanger"
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-tint)] disabled:opacity-25 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Buy setup
                  </h2>
                  {loop.running && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)]">
                      <Lock className="w-3.5 h-3.5" />
                      Locked while running
                    </span>
                  )}
                </div>

                <div className="divide-y divide-[var(--border-hairline)]">
                  <button
                    type="button"
                    disabled={loop.running}
                    onClick={() => setSheet('amount')}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-canvas)]/70 disabled:opacity-70 transition-colors"
                  >
                    <span className="text-sm font-medium text-[var(--text-muted)]">
                      Amount per buy
                    </span>
                    <span className="flex items-center gap-2 text-sm font-bold font-mono-tabular text-[var(--text-primary)]">
                      {state.amount > 0 ? `${formatThousands(state.amount)} SLSH` : 'Not set'}
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={loop.running}
                    onClick={() => setSheet('sim')}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-canvas)]/70 disabled:opacity-70 transition-colors"
                  >
                    <span className="text-sm font-medium text-[var(--text-muted)]">
                      Buyer SIM
                    </span>
                    <span className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] truncate">
                      <span className="truncate">{selectedSim?.label ?? 'Choose SIM'}</span>
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={loop.running}
                    onClick={() => setSheet('pin')}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-canvas)]/70 disabled:opacity-70 transition-colors"
                  >
                    <span className="text-sm font-medium text-[var(--text-muted)]">
                      eDahab PIN
                    </span>
                    <span
                      className={`flex items-center gap-2 text-sm font-semibold ${
                        state.pinSaved ? 'text-[var(--text-primary)]' : 'text-[var(--danger)]'
                      }`}
                    >
                      {state.pinSaved ? 'Saved · ••••' : 'Not set'}
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setState((prev) => ({ ...prev, ecoMode: !prev.ecoMode }))}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-canvas)]/70 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-[var(--accent-primary)]" />
                      <div>
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          Mobile Battery Saver
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          Zero animations, OLED black dark mode, throttled timers
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                        state.ecoMode
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]'
                          : 'bg-[var(--bg-muted)] text-[var(--text-muted)]'
                      }`}
                    >
                      {state.ecoMode ? 'On' : 'Off'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setState((prev) => ({ ...prev, autoSwitchSim: !prev.autoSwitchSim }))
                    }
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-canvas)]/70 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 text-[var(--accent-primary)]" />
                      <div>
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          Auto-switch SIM on limit
                        </div>
                        <div className="text-xs text-[var(--text-muted)]">
                          Switches to next SIM at {DAILY_LIMIT}/{DAILY_LIMIT}; stops immediately if carrier sends limit message
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                        state.autoSwitchSim
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]'
                          : 'bg-[var(--bg-muted)] text-[var(--text-muted)]'
                      }`}
                    >
                      {state.autoSwitchSim ? 'On' : 'Off'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Recent buys
                  </h2>
                  <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
                    Last {MAX_BUYS} kept
                  </span>
                </div>

                {state.buys.length === 0 ? (
                  <div className="p-6 text-sm text-[var(--text-muted)]">
                    Completed buys will appear here with their Tix ID, newest first.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)] max-h-[320px] overflow-y-auto">
                    {state.buys.slice(0, 20).map((buy, i) => (
                      <div
                        key={`${buy.tix}-${i}`}
                        className="px-6 py-3.5 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold font-mono-tabular text-[var(--text-primary)]">
                            {prettyNumber(buy.exchanger)}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] font-mono-tabular mt-0.5 truncate">
                            {buy.tix} ·{' '}
                            {new Date(buy.at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-bold font-mono-tabular text-[var(--accent-primary)]">
                            {formatThousands(buy.shillings)} SLSH
                          </div>
                          <div className="text-xs text-[var(--text-muted)]">
                            SIM {state.sims.find((s) => s.subId === buy.subId)?.slot ?? 1}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: ANDROID MOBILE PERMISSIONS */}
        <section id="section-permissions" className="scroll-mt-20 pt-6 border-t border-[var(--border-hairline)]">
          <PermissionsView
            permissions={state.permissions}
            onSetPermission={handleSetPermission}
            onSyncAll={handleSyncAllPermissions}
          />
        </section>

        {/* SECTION 3: ACTIVITY LOG */}
        <section id="section-logs" className="scroll-mt-20 pt-6 border-t border-[var(--border-hairline)]">
          <LogView
            logs={state.logs}
            onClearLogs={handleClearLogs}
          />
        </section>

        {/* SECTION 4: USSD CLASSIFIER */}
        <section id="section-tester" className="scroll-mt-20 pt-6 border-t border-[var(--border-hairline)]">
          <UssdTesterView />
        </section>
      </main>

      {/* Edit Sheets */}
      {sheet === 'amount' && (
        <AmountSheet
          currentAmount={state.amount}
          onClose={() => setSheet(null)}
          onSave={(val) => {
            setState((prev) => ({ ...prev, amount: val }));
            setSheet(null);
          }}
        />
      )}

      {sheet === 'sim' && (
        <SimSheet
          sims={state.sims}
          selectedSubId={state.subId}
          countsBySub={countsBySub}
          onSelect={(subId) => setState((prev) => ({ ...prev, subId }))}
          onUpdateSimNumber={(subId, simNumber) =>
            setState((prev) => ({
              ...prev,
              sims: prev.sims.map((s) =>
                s.subId === subId
                  ? {
                      ...s,
                      number: simNumber,
                      label: simNumber
                        ? `SIM ${s.slot} · ${s.carrier} (${simNumber})`
                        : `SIM ${s.slot} · ${s.carrier}`,
                    }
                  : s,
              ),
            }))
          }
          onResetSimCount={handleResetSimCount}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet === 'pin' && (
        <PinSheet
          hasPin={Boolean(state.pinSaved)}
          onClose={() => setSheet(null)}
          onSave={(pin) => {
            setState((prev) => ({ ...prev, pinSaved: pin }));
            appendLog('security', 'info', 'eDahab PIN updated locally');
            setSheet(null);
          }}
        />
      )}

      {sheet === 'exchanger' && (
        <ExchangerSheet
          initialNumber={
            editingExchangerIndex !== null ? state.numbers[editingExchangerIndex] : null
          }
          existingNumbers={state.numbers}
          onClose={() => {
            setSheet(null);
            setEditingExchangerIndex(null);
          }}
          onSave={handleSaveExchanger}
        />
      )}

      {/* Dialogs */}
      {deleteExchangerIdx !== null && state.numbers[deleteExchangerIdx] && (
        <ConfirmDialog
          title={`Remove ${prettyNumber(state.numbers[deleteExchangerIdx])}?`}
          body="This exchanger number will be removed from your rotation queue."
          confirmLabel="Remove"
          destructive
          onCancel={() => setDeleteExchangerIdx(null)}
          onConfirm={() => handleDeleteExchanger(deleteExchangerIdx)}
        />
      )}

      {showLimitAlert && (
        <ConfirmDialog
          title={`Daily limit reached (${DAILY_LIMIT}/${DAILY_LIMIT})`}
          body={limitAlertMessage}
          confirmLabel="OK"
          destructive
          onConfirm={() => setShowLimitAlert(false)}
        />
      )}

      {noticeBanner && (
        <ConfirmDialog
          title={noticeBanner.title}
          body={noticeBanner.body}
          confirmLabel="OK"
          onConfirm={() => setNoticeBanner(null)}
        />
      )}
    </div>
  );
}
