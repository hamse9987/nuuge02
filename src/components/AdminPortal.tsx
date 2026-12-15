import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Copy,
  Check,
  Send,
  ShieldCheck,
  ShieldBan,
  ShieldOff,
  Trash2,
  Smartphone,
  Clock,
  Search,
  LogOut,
  KeyRound,
  ArrowLeft,
  Unlock,
  Sun,
  Moon,
  RefreshCw,
  MessageCircle,
  Mail,
  Download,
  Share2,
} from 'lucide-react';
import { NuugeLogo } from './NuugeLogo';
import { ConfirmDialog } from './Sheets';
import {
  ActivationKeyRecord,
  AdminStatusResponse,
  AdminUserRecord,
  apiAdminActivateUserNow,
  apiAdminClaim,
  apiAdminCreateKey,
  apiAdminDeleteKey,
  apiAdminDeleteUser,
  apiAdminIssueKeyForUser,
  apiAdminLogin,
  apiAdminOverview,
  apiAdminSaveSupportContact,
  apiAdminSetUserMaxDevices,
  apiAdminStatus,
  apiAdminUnbindKey,
  apiAdminUnbindUserDevice,
  apiAdminUpdateKey,
  apiAdminUpdateUserStatus,
  cacheOwnerPasswordForPairing,
  DEFAULT_APK_URL,
  exportOwnerPairingCode,
  getApiBase,
  getCustomApiBase,
  importOfflineCustomerRequest,
  importOwnerPairingCode,
  KeyStatus,
  setCustomApiBase,
  UserStatus,
} from '../engine/offlineApi';

export type { ActivationKeyRecord, AdminUserRecord, KeyStatus, UserStatus };

interface AdminPortalProps {
  adminToken: string | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onSetAdminToken: (token: string | null) => void;
  onBackToUserApp: () => void;
}

function getPublicAppOrigin(): string {
  const apiBase = getApiBase();
  if (apiBase) return apiBase;
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

function getOriginKind(origin: string): 'local' | 'dev-preview' | 'public' {
  const lower = origin.toLowerCase();
  if (
    !lower ||
    lower.startsWith('file:') ||
    lower.startsWith('capacitor:') ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(lower)
  ) {
    return 'local';
  }
  if (lower.includes('ais-dev-')) {
    return 'dev-preview';
  }
  return 'public';
}

function getAppDownloadLink(apkUrl?: string): string {
  const origin = getPublicAppOrigin();
  if (getOriginKind(origin) === 'public') {
    return `${origin}/?register=1`;
  }
  return (apkUrl && apkUrl.trim()) || DEFAULT_APK_URL;
}

function getAdminPortalLink(): string {
  const origin = getPublicAppOrigin();
  return `${origin}/?admin=1`;
}

function buildAppDownloadMessage(apkUrl?: string): string {
  const origin = getPublicAppOrigin();
  const originKind = getOriginKind(origin);
  const effectiveApk = (apkUrl && apkUrl.trim()) || DEFAULT_APK_URL;
  const appUrl = getAppDownloadLink(effectiveApk);
  const lines: string[] = [];

  if (originKind === 'public') {
    lines.push('Fur Nuuge Mobile oo iska diiwaangeli:', appUrl);
    if (effectiveApk) {
      lines.push('', 'Haddii aad rabto Android APK toos ah:', effectiveApk);
    }
  } else {
    lines.push('Soo deji oo ku shub Nuuge Android APK:', effectiveApk);
  }

  lines.push(
    '',
    'Markaad ku shubto app-ka, buuxi xogtaada ka dibna taabo Send via WhatsApp si Admin-ku kuugu soo diro Active Key.',
  );
  return lines.join('\n');
}

function buildSendMessage(key: ActivationKeyRecord): string {
  const origin = getPublicAppOrigin();
  const originKind = getOriginKind(origin);
  if (originKind === 'public') {
    const activateLink = `${origin}/?activate=${encodeURIComponent(key.keyCode)}`;
    return `Nuuge Active Key for ${key.recipientName}: ${key.keyCode}\nSign in with your email & password, then enter this key or open: ${activateLink}`;
  }
  return `Nuuge Active Key for ${key.recipientName}: ${key.keyCode}\nGeli furahan (Active Key) gudaha app-ka Nuuge si uu kuugu furmo.`;
}

function sanitizeContactDigits(contact: string): string {
  return contact.replace(/\D/g, '');
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminToken,
  darkMode,
  onToggleDark,
  onSetAdminToken,
  onBackToUserApp,
}) => {
  const [authStatus, setAuthStatus] = useState<AdminStatusResponse | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [keys, setKeys] = useState<ActivationKeyRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [supportWhatsapp, setSupportWhatsapp] = useState('');
  const [supportApkUrl, setSupportApkUrl] = useState('');
  const [savingSupport, setSavingSupport] = useState(false);
  const [supportSavedNote, setSupportSavedNote] = useState<string | null>(null);
  const [supportError, setSupportError] = useState<string | null>(null);

  const [keyFilter, setKeyFilter] = useState<'all' | KeyStatus>('all');
  const [search, setSearch] = useState('');

  // Generate Key Form
  const [recipientName, setRecipientName] = useState('');
  const [recipientContact, setRecipientContact] = useState('');
  const [validDays, setValidDays] = useState('30');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [justCreated, setJustCreated] = useState<ActivationKeyRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteKeyTarget, setDeleteKeyTarget] = useState<ActivationKeyRecord | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<AdminUserRecord | null>(null);
  const [serverOffline, setServerOffline] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  const [checkingServer, setCheckingServer] = useState(true);
  const [customServerUrl, setCustomServerUrl] = useState(() => getCustomApiBase());
  const [pairingInput, setPairingInput] = useState('');
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [pairingConfirmPass, setPairingConfirmPass] = useState('');
  const [pairingConfirmErr, setPairingConfirmErr] = useState<string | null>(null);
  const [reqImportInput, setReqImportInput] = useState('');
  const [reqImportFeedback, setReqImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [serverConnectBusy, setServerConnectBusy] = useState(false);
  const [serverConnectFeedback, setServerConnectFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const pairParam = params.get('pair');
    if (pairParam) {
      const res = importOwnerPairingCode(pairParam);
      if (res.ok) {
        if (res.supportContact?.whatsapp) setSupportWhatsapp(res.supportContact.whatsapp);
        if (res.supportContact?.apkUrl) setSupportApkUrl(res.supportContact.apkUrl);
      }
      try {
        if (window.location.protocol !== 'file:') {
          params.delete('pair');
          const nextQs = params.toString();
          window.history.replaceState({}, '', `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}`);
        }
      } catch {
        // Ignore history errors
      }
    }
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    setCheckingServer(true);
    try {
      const { status, offline, offlineMode: isOfflineMode, offlineReason: reason } =
        await apiAdminStatus(adminToken);
      setServerOffline(offline);
      setOfflineMode(Boolean(isOfflineMode));
      setOfflineReason(offline ? (reason ?? null) : null);
      setAuthStatus(status);
      if (adminToken && !status.authenticated) onSetAdminToken(null);
    } finally {
      setCheckingServer(false);
    }
  }, [adminToken, onSetAdminToken]);

  const fetchOverview = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    try {
      const data = await apiAdminOverview(adminToken);
      if (data.unauthorized) {
        onSetAdminToken(null);
        return;
      }
      if (data.ok) {
        setKeys(data.keys ?? []);
        setUsers(data.users ?? []);
        if (data.supportContact) {
          setSupportWhatsapp(data.supportContact.whatsapp || '');
          setSupportApkUrl(data.supportContact.apkUrl || '');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [adminToken, onSetAdminToken]);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (!adminToken) return;
    fetchOverview();
    const timer = window.setInterval(() => {
      fetchOverview();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [adminToken, fetchOverview]);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) {
      setAuthError('Choose a password with at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await apiAdminClaim(password);
      if (!data.ok || !data.token) {
        setAuthError(data.error || 'Could not claim admin password.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      onSetAdminToken(data.token);
      setAuthStatus({ hasEnvPassword: false, isClaimed: true, authenticated: true });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await apiAdminLogin(password);
      if (!data.ok || !data.token) {
        setAuthError(data.error || 'Invalid admin password.');
        return;
      }
      setPassword('');
      onSetAdminToken(data.token);
      setAuthStatus((prev) =>
        prev
          ? { ...prev, authenticated: true }
          : { hasEnvPassword: false, isClaimed: true, authenticated: true },
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveSupportContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setSavingSupport(true);
    setSupportError(null);
    setSupportSavedNote(null);
    try {
      const data = await apiAdminSaveSupportContact(adminToken, {
        whatsapp: supportWhatsapp.trim(),
        email: '',
        apkUrl: supportApkUrl.trim(),
      });
      if (!data.ok || !data.supportContact) {
        setSupportError(data.error || 'Could not save support settings.');
        return;
      }
      setSupportWhatsapp(data.supportContact.whatsapp || '');
      setSupportApkUrl(data.supportContact.apkUrl || '');
      setSupportSavedNote('Saved — customers see your WhatsApp & APK download link.');
      window.setTimeout(() => setSupportSavedNote(null), 2500);
    } finally {
      setSavingSupport(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    if (!recipientName.trim()) {
      setFormError('Enter recipient name.');
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      const data = await apiAdminCreateKey(adminToken, {
        recipientName: recipientName.trim(),
        recipientContact: recipientContact.trim(),
        validDays: validDays === 'lifetime' ? null : Number(validDays),
        maxDevices: 1,
        notes: notes.trim(),
      });
      if (!data.ok || !data.key) {
        setFormError(data.error || 'Failed to generate key.');
        return;
      }
      setJustCreated(data.key);
      setKeys((prev) => [data.key!, ...prev]);
      setRecipientName('');
      setRecipientContact('');
      setNotes('');
    } finally {
      setCreating(false);
    }
  };

  const updateKeyRecord = async (id: string, patch: { status?: KeyStatus; extendDays?: number }) => {
    if (!adminToken) return;
    const data = await apiAdminUpdateKey(adminToken, id, patch);
    if (data.ok && data.key) {
      setKeys((prev) => prev.map((k) => (k.id === id ? data.key! : k)));
    }
  };

  const unbindKey = async (id: string) => {
    if (!adminToken) return;
    if (await apiAdminUnbindKey(adminToken, id)) {
      await fetchOverview();
    }
  };

  const deleteKey = async (id: string) => {
    if (!adminToken) return;
    if (await apiAdminDeleteKey(adminToken, id)) {
      await fetchOverview();
      if (justCreated?.id === id) setJustCreated(null);
    }
    setDeleteKeyTarget(null);
  };

  const updateUserStatus = async (id: string, status: UserStatus) => {
    if (!adminToken) return;
    const data = await apiAdminUpdateUserStatus(adminToken, id, status);
    if (data.ok && data.user) {
      setUsers((prev) => prev.map((u) => (u.id === id ? data.user! : u)));
    }
  };

  const resetUserPhoneLock = async (id: string) => {
    if (!adminToken) return;
    const data = await apiAdminUnbindUserDevice(adminToken, id);
    if (data.ok && data.user) {
      setUsers((prev) => prev.map((u) => (u.id === id ? data.user! : u)));
    }
  };

  const updateUserMaxDevices = async (id: string, maxDevices: number) => {
    if (!adminToken) return;
    const data = await apiAdminSetUserMaxDevices(adminToken, id, maxDevices);
    if (data.ok && data.user) {
      setUsers((prev) => prev.map((u) => (u.id === id ? data.user! : u)));
      void fetchOverview();
    }
  };

  const [issuingUserId, setIssuingUserId] = useState<string | null>(null);
  const [userValidityMap, setUserValidityMap] = useState<Record<string, string>>({});

  const issueKeyForUser = async (user: AdminUserRecord) => {
    if (!adminToken) return;
    setIssuingUserId(user.id);
    try {
      const selectedDays = userValidityMap[user.id] ?? '30';
      const data = await apiAdminIssueKeyForUser(
        adminToken,
        user,
        selectedDays === 'lifetime' ? 'lifetime' : Number(selectedDays),
      );
      if (data.ok && data.key && data.user) {
        setKeys((prev) => [data.key!, ...prev]);
        setUsers((prev) => prev.map((u) => (u.id === user.id ? data.user! : u)));
        setJustCreated(data.key);
      }
    } finally {
      setIssuingUserId(null);
    }
  };

  const activateUserNow = async (user: AdminUserRecord) => {
    if (!adminToken) return;
    setIssuingUserId(user.id);
    try {
      const selectedDays = userValidityMap[user.id] ?? '30';
      const data = await apiAdminActivateUserNow(
        adminToken,
        user,
        selectedDays === 'lifetime' ? 'lifetime' : Number(selectedDays),
      );
      if (data.ok && data.key && data.user) {
        setKeys((prev) => {
          const exists = prev.some((k) => k.id === data.key!.id);
          return exists
            ? prev.map((k) => (k.id === data.key!.id ? data.key! : k))
            : [data.key!, ...prev];
        });
        setUsers((prev) => prev.map((u) => (u.id === user.id ? data.user! : u)));
        setJustCreated(data.key);
      }
    } finally {
      setIssuingUserId(null);
    }
  };

  const deleteUser = async (id: string) => {
    if (!adminToken) return;
    if (await apiAdminDeleteUser(adminToken, id)) {
      setUsers((prev) => prev.filter((u) => u.id !== id));
    }
    setDeleteUserTarget(null);
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return keys.filter((k) => {
      if (keyFilter !== 'all' && k.status !== keyFilter) return false;
      if (!q) return true;
      return (
        k.recipientName.toLowerCase().includes(q) ||
        k.keyCode.toLowerCase().includes(q) ||
        (k.assignedEmail ?? '').toLowerCase().includes(q)
      );
    });
  }, [keys, keyFilter, search]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        (u.activeKeyCode ?? '').toLowerCase().includes(q) ||
        (u.issuedKeyCode ?? '').toLowerCase().includes(q) ||
        (u.boundDeviceName ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, search]);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-16">
      <header className="sticky top-0 z-30 bg-[var(--bg-surface)]/95 backdrop-blur-md eco-no-blur border-b border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <NuugeLogo size={32} />
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
              Nuuge Admin
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle theme"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {adminToken && (
              <>
                <button
                  type="button"
                  onClick={fetchOverview}
                  title="Refresh users & keys"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)] whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => onSetAdminToken(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Lock Admin
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onBackToUserApp}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              User App
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-8">
        {!adminToken ? (
          <div className="max-w-md mx-auto mt-6 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-lg font-bold">
                  {serverOffline
                    ? 'Unlock Admin on Phone'
                    : authStatus && !authStatus.hasEnvPassword && !authStatus.isClaimed
                      ? 'Set Admin Password'
                      : 'Admin Portal Sign In'}
                </h1>
                <p className="text-xs text-[var(--text-muted)]">
                  {serverOffline
                    ? 'Geli Owner Code-kaaga hal mar si password-kaagu uga shaqeeyo mobaylkan offline.'
                    : offlineMode
                      ? 'Offline Owner Mode — sign in with your owner password without internet.'
                      : 'Separated from the user app. Generate Active Keys and control user phone locks.'}
                </p>
              </div>
            </div>

            {checkingServer && !authStatus ? (
              <div className="p-4 rounded-xl bg-[var(--bg-muted)] text-xs text-[var(--text-muted)] flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                <span>Connecting to Nuuge owner server...</span>
              </div>
            ) : serverOffline ? (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPairingError(null);
                    const res = importOwnerPairingCode(pairingInput);
                    if (!res.ok) {
                      setPairingError(res.error || 'Owner Code khaldan.');
                      return;
                    }
                    setPairingInput('');
                    if (customServerUrl) {
                      setCustomApiBase('');
                      setCustomServerUrl('');
                    }
                    if (res.supportContact?.whatsapp) {
                      setSupportWhatsapp(res.supportContact.whatsapp);
                    }
                    if (res.supportContact?.apkUrl) {
                      setSupportApkUrl(res.supportContact.apkUrl);
                    }
                    void fetchAuthStatus();
                  }}
                  className="space-y-2.5"
                >
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Owner Code (hal mar keliya)
                  </label>
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Ka soo koobiyee <strong>Phone APK Admin Code</strong> gudaha Admin-kaaga web-ka, ku dheji halkan — isla markiiba password-kaaga ayaa mobaylkan ka shaqaynaya offline.
                  </p>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={pairingInput}
                        onChange={(e) => {
                          setPairingInput(e.target.value);
                          setPairingError(null);
                        }}
                        placeholder="NUUGE-OWNER:..."
                        className="w-full pl-3 pr-14 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const txt = await navigator.clipboard?.readText?.();
                            if (txt) {
                              setPairingInput(txt.trim());
                              setPairingError(null);
                            }
                          } catch {
                            // Clipboard permission denied
                          }
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[var(--accent-primary)]"
                      >
                        Paste
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={!pairingInput.trim()}
                      className="px-4 py-2.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-bold hover:bg-[var(--accent-hover)] disabled:opacity-40"
                    >
                      Unlock
                    </button>
                  </div>
                  {pairingError && <p className="text-xs text-[var(--danger)]">{pairingError}</p>}
                </form>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                  <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Ama ku xidh Server URL haddii aad server deploy garaysay:
                    {offlineReason && (
                      <span className="block font-mono-tabular opacity-80 mt-0.5 break-all">
                        ({offlineReason})
                      </span>
                    )}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (/NUUGE-OWNER:[A-Za-z0-9_-]+/.test(customServerUrl)) {
                        const res = importOwnerPairingCode(customServerUrl);
                        if (res.ok) {
                          setCustomApiBase('');
                          setCustomServerUrl('');
                          if (res.supportContact?.whatsapp) {
                            setSupportWhatsapp(res.supportContact.whatsapp);
                          }
                          if (res.supportContact?.apkUrl) {
                            setSupportApkUrl(res.supportContact.apkUrl);
                          }
                          void fetchAuthStatus();
                        } else {
                          setPairingError(res.error || 'Owner Code khaldan.');
                        }
                        return;
                      }
                      const saved = setCustomApiBase(customServerUrl);
                      setCustomServerUrl(saved);
                      void fetchAuthStatus();
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={customServerUrl}
                      onChange={(e) => setCustomServerUrl(e.target.value)}
                      placeholder="https://your-deployed-server.run.app"
                      className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)]"
                    >
                      Connect
                    </button>
                    {customServerUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomApiBase('');
                          setCustomServerUrl('');
                          void fetchAuthStatus();
                        }}
                        className="px-2.5 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-muted)] text-xs font-semibold hover:text-[var(--danger)]"
                      >
                        Clear
                      </button>
                    )}
                  </form>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={checkingServer}
                      onClick={() => fetchAuthStatus()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingServer ? 'animate-spin' : ''}`} />
                      {checkingServer ? 'Checking...' : 'Retry Server'}
                    </button>
                    {typeof window !== 'undefined' && window.self !== window.top && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)]"
                      >
                        Open in New Tab
                      </a>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <form
                onSubmit={
                  authStatus && !authStatus.hasEnvPassword && !authStatus.isClaimed
                    ? handleClaimAdmin
                    : handleLoginAdmin
                }
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
                    Admin Password
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setAuthError(null);
                    }}
                    placeholder="Tusaale: AdminPass@2026 (ugu yaraan 6 xaraf)"
                    className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                {authStatus && !authStatus.hasEnvPassword && !authStatus.isClaimed && (
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
                      Confirm Admin Password
                    </label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        setAuthError(null);
                      }}
                      placeholder="Tusaale: Ku celi Admin Password-ka"
                      className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>
                )}

                {authError && <p className="text-xs font-medium text-[var(--danger)]">{authError}</p>}

                <button
                  type="submit"
                  disabled={authBusy || !password}
                  className="w-full py-3 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-bold hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
                >
                  {authBusy
                    ? 'Verifying...'
                    : authStatus && !authStatus.hasEnvPassword && !authStatus.isClaimed
                      ? 'Claim Admin Access'
                      : 'Enter Admin Portal'}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4">
                <div className="text-xs text-[var(--text-muted)]">Registered Users</div>
                <div className="mt-1 font-display text-2xl font-bold tabular-nums">{users.length}</div>
              </div>
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4">
                <div className="text-xs text-[var(--text-muted)]">Total Active Keys</div>
                <div className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--accent-primary)]">
                  {keys.filter((k) => k.status === 'active').length}
                </div>
              </div>
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4">
                <div className="text-xs text-[var(--text-muted)]">Unused Keys</div>
                <div className="mt-1 font-display text-2xl font-bold tabular-nums">
                  {keys.filter((k) => k.status === 'unused').length}
                </div>
              </div>
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4">
                <div className="text-xs text-[var(--text-muted)]">Blocked Keys / Users</div>
                <div className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--danger)]">
                  {keys.filter((k) => k.status === 'suspended' || k.status === 'revoked').length}
                </div>
              </div>
            </div>

            {/* Search Filter */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-muted)] self-start">
                {(['all', 'active', 'unused', 'suspended', 'revoked'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setKeyFilter(tab)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize transition-colors ${
                      keyFilter === tab
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tusaale: magac, email, tel, ama NG-ABCD-..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Download Link + Support Contact + Generate Key */}
              <div className="lg:col-span-4 space-y-6">
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-4">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] flex items-center justify-center shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold">
                        Share Nuuge Links
                      </h2>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        U dir link-ga macaamiisha si ay u install-gareeyaan una buuxiyaan xogtooda — isla marka ay buuxiyaan waxay toos kuugu soo dhacayaan <strong>Registered Users</strong>.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      Customer App &amp; Registration Link
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={getAppDownloadLink(supportApkUrl)}
                      aria-label="Nuuge customer registration and app link"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] truncate"
                    />
                    {getOriginKind(getPublicAppOrigin()) !== 'public' && (
                      <p className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-muted)] px-3 py-2 rounded-xl leading-relaxed">
                        Link-gan waa midka APK-ga offline-ka ah. Qofku wuu soo dejisan karaa kuna shuban karaa mobile-kiisa, ka dibna fariinta diiwaangelinta (<code className="font-mono-tabular">NUUGE-REQ:...</code>) ayuu WhatsApp kuugu soo dirayaa.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => copyText('app-dl-link', getAppDownloadLink(supportApkUrl))}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] transition-colors"
                      >
                        {copiedId === 'app-dl-link' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === 'app-dl-link' ? 'Link Copied!' : 'Copy Customer Link'}
                      </button>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(buildAppDownloadMessage(supportApkUrl))}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs font-semibold"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                      <a
                        href={`mailto:?subject=${encodeURIComponent('Download & Register on Nuuge')}&body=${encodeURIComponent(buildAppDownloadMessage(supportApkUrl))}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email
                      </a>
                    </div>
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setServerConnectBusy(true);
                      setServerConnectFeedback(null);
                      try {
                        const saved = setCustomApiBase(customServerUrl);
                        setCustomServerUrl(saved);
                        if (!saved) {
                          setServerConnectFeedback({
                            ok: true,
                            text: 'Server URL waa la nadiifiyay (Offline Mode).',
                          });
                          void fetchAuthStatus();
                          return;
                        }
                        const statusRes = await apiAdminStatus(null);
                        if (statusRes.offline || statusRes.offlineMode) {
                          setServerConnectFeedback({
                            ok: false,
                            text: `Server-ka lama gaadhi karo (${statusRes.offlineReason || '404 / Offline'}). Hubi inaad Deploy garaysay app-ka oo URL-ku sax yahay.`,
                          });
                          return;
                        }
                        setServerConnectFeedback({
                          ok: true,
                          text: 'Waa lagu xidhay server-ka! Hadda Customer Link-gaagu wuxuu ka shaqaynayaa mobile kasta.',
                        });
                        if (adminToken?.startsWith('local-admin:')) {
                          onSetAdminToken(null);
                        } else {
                          void fetchAuthStatus();
                        }
                      } finally {
                        setServerConnectBusy(false);
                      }
                    }}
                    className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5"
                  >
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      Public Server URL (si dadka kale toos kuugu soo dhacaan)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="url"
                        autoCapitalize="none"
                        autoCorrect="off"
                        value={customServerUrl}
                        onChange={(e) => {
                          setCustomServerUrl(e.target.value);
                          setServerConnectFeedback(null);
                        }}
                        placeholder="https://your-deployed-app.run.app"
                        className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                      <button
                        type="submit"
                        disabled={serverConnectBusy}
                        className="px-3 py-2 rounded-xl bg-[var(--bg-muted)] hover:bg-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] shrink-0 disabled:opacity-50"
                      >
                        {serverConnectBusy ? 'Checking...' : 'Connect'}
                      </button>
                    </div>
                    {serverConnectFeedback && (
                      <p
                        className={`text-[11px] leading-relaxed ${
                          serverConnectFeedback.ok ? 'text-[var(--accent-primary)]' : 'text-[var(--danger)]'
                        }`}
                      >
                        {serverConnectFeedback.text}
                      </p>
                    )}
                  </form>

                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      Your Admin Link (kaaga gaarka ah)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={getAdminPortalLink()}
                        aria-label="Nuuge admin portal link"
                        className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] truncate"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('admin-link', getAdminPortalLink())}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--bg-muted)] hover:bg-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] shrink-0"
                      >
                        {copiedId === 'admin-link' ? (
                          <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === 'admin-link' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      Phone APK Admin Code (ku fur Admin mobaylkaaga offline)
                    </label>
                    {(() => {
                      const pairingCode = exportOwnerPairingCode({
                        whatsapp: supportWhatsapp,
                        email: '',
                        apkUrl: supportApkUrl,
                      });
                      if (pairingCode) {
                        return (
                          <div className="flex gap-2">
                            <input
                              type="text"
                              readOnly
                              value={pairingCode}
                              aria-label="Phone APK Admin pairing code"
                              className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] truncate"
                            />
                            <button
                              type="button"
                              onClick={() => copyText('owner-pair-code', pairingCode)}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs font-semibold shrink-0"
                            >
                              {copiedId === 'owner-pair-code' ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedId === 'owner-pair-code' ? 'Copied' : 'Copy Code'}
                            </button>
                            <a
                              href={`https://wa.me/?text=${encodeURIComponent(pairingCode)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="U dir WhatsApp-kaaga si aad mobile-kaaga ugaga dhejiso"
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold shrink-0"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        );
                      }
                      return (
                        <div className="flex gap-2">
                          <input
                            type="password"
                            value={pairingConfirmPass}
                            onChange={(e) => {
                              setPairingConfirmPass(e.target.value);
                              setPairingConfirmErr(null);
                            }}
                            placeholder="Geli Admin password si aad u hesho Phone Code"
                            className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent-primary)]"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              if (pairingConfirmPass.length < 6) {
                                setPairingConfirmErr('Geli Admin password-kaaga.');
                                return;
                              }
                              const check = await apiAdminLogin(pairingConfirmPass);
                              if (!check.ok) {
                                setPairingConfirmErr(check.error || 'Password khaldan.');
                                return;
                              }
                              await cacheOwnerPasswordForPairing(pairingConfirmPass);
                              setPairingConfirmPass('');
                            }}
                            className="px-3 py-2 rounded-xl bg-[var(--bg-muted)] text-xs font-semibold"
                          >
                            Generate
                          </button>
                        </div>
                      );
                    })()}
                    {pairingConfirmErr && (
                      <p className="text-[11px] text-[var(--danger)]">{pairingConfirmErr}</p>
                    )}
                  </div>

                  {offlineMode && (
                    <p className="text-[11px] text-[var(--warn)] bg-[var(--warn-tint)] px-3 py-2 rounded-xl leading-relaxed">
                      Offline Mode: Macaamiisha APK-ga isticmaalaya waxay fariinta diiwaangelinta kuugu soo diri karaan WhatsApp (<code className="font-mono-tabular">NUUGE-REQ:...</code>), ka dibna hoos ku dheji si aad Active Key ugu dirto.
                    </p>
                  )}
                </section>

                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-3.5">
                  <div>
                    <h2 className="font-display text-base font-bold">
                      Admin WhatsApp &amp; APK Link
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Lambarka WhatsApp-ka iyo link-ga Android APK (ikhtiyaari) ee macaamiishu ka arkaan bogga diiwaangelinta.
                    </p>
                  </div>
                  <form onSubmit={handleSaveSupportContact} className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Your WhatsApp Number
                      </label>
                      <div className="relative">
                        <MessageCircle className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          required
                          value={supportWhatsapp}
                          onChange={(e) => {
                            setSupportWhatsapp(e.target.value);
                            setSupportError(null);
                          }}
                          placeholder="Geli lambarkaaga WhatsApp (e.g. 252657...)"
                          className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Android APK Download URL (optional)
                      </label>
                      <div className="relative">
                        <Download className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="url"
                          value={supportApkUrl}
                          onChange={(e) => {
                            setSupportApkUrl(e.target.value);
                            setSupportError(null);
                          }}
                          placeholder="https://github.com/.../app-debug.apk"
                          className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                        />
                      </div>
                    </div>
                    {supportError && <p className="text-xs text-[var(--danger)]">{supportError}</p>}
                    {supportSavedNote && (
                      <p className="text-xs font-medium text-[var(--accent-primary)]">{supportSavedNote}</p>
                    )}
                    <button
                      type="submit"
                      disabled={savingSupport}
                      className="w-full py-2 rounded-xl bg-[var(--bg-muted)] hover:bg-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-40 transition-colors"
                    >
                      {savingSupport ? 'Saving...' : 'Save Support & APK Settings'}
                    </button>
                  </form>
                </section>

                {/* Generate & Send Key */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-4">
                  <h2 className="font-display text-base font-bold">Generate & Send Active Key</h2>
                <form onSubmit={handleCreateKey} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      Recipient Name
                    </label>
                    <input
                      type="text"
                      value={recipientName}
                      onChange={(e) => {
                        setRecipientName(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="Tusaale: Xamse Cabdi"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      Phone or Email (for sending)
                    </label>
                    <input
                      type="text"
                      value={recipientContact}
                      onChange={(e) => setRecipientContact(e.target.value)}
                      placeholder="Geli lambarka WhatsApp ama Email"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      Validity
                    </label>
                    <select
                      value={validDays}
                      onChange={(e) => setValidDays(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                      <option value="7">7 days</option>
                      <option value="30">30 days</option>
                      <option value="90">90 days</option>
                      <option value="365">1 year</option>
                      <option value="lifetime">Lifetime</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      Note (optional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Tusaale: Macmiil cusub · 30 maalmood"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>
                  {formError && <p className="text-xs text-[var(--danger)]">{formError}</p>}
                  <button
                    type="submit"
                    disabled={creating}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    {creating ? 'Generating...' : 'Generate Active Key'}
                  </button>
                </form>

                {justCreated && (
                  <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                    <div className="text-xs font-semibold text-[var(--accent-primary)]">
                      Key ready for {justCreated.recipientName}
                    </div>
                    <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-bold text-sm">{justCreated.keyCode}</span>
                      <button
                        type="button"
                        onClick={() => copyText('new-key', justCreated.keyCode)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[var(--bg-muted)]"
                      >
                        {copiedId === 'new-key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedId === 'new-key' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => copyText('new-msg', buildSendMessage(justCreated))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {copiedId === 'new-msg' ? 'Invite Copied!' : 'Copy Invite'}
                      </button>
                      {justCreated.recipientContact.includes('@') ? (
                        <a
                          href={`mailto:${encodeURIComponent(justCreated.recipientContact)}?subject=${encodeURIComponent('Your Nuuge Active Key')}&body=${encodeURIComponent(buildSendMessage(justCreated))}`}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)]"
                        >
                          Email Key
                        </a>
                      ) : sanitizeContactDigits(justCreated.recipientContact).length >= 7 ? (
                        <a
                          href={`https://wa.me/${sanitizeContactDigits(justCreated.recipientContact)}?text=${encodeURIComponent(buildSendMessage(justCreated))}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)]"
                        >
                          WhatsApp Key
                        </a>
                      ) : null}
                    </div>
                  </div>
                )}
                </section>
              </div>

              {/* Keys & Users Lists */}
              <div className="lg:col-span-8 space-y-6">
                {/* Keys List */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
                    <h2 className="font-display text-base font-bold">
                      Active Keys ({filteredKeys.length})
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">1 key = 1 email / phone</span>
                  </div>
                  {loading && keys.length === 0 ? (
                    <div className="p-8 text-center text-sm text-[var(--text-muted)]">Loading...</div>
                  ) : filteredKeys.length === 0 ? (
                    <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                      No activation keys match your filter.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {filteredKeys.map((item) => {
                        const expired = item.expiresAt !== null && item.expiresAt <= Date.now();
                        return (
                          <div key={item.id} className="p-5 flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-display text-sm font-bold">{item.recipientName}</span>
                                <span className="text-[var(--border-hairline)]">·</span>
                                <span
                                  className={`text-xs font-semibold capitalize ${
                                    item.status === 'active' && !expired
                                      ? 'text-[var(--accent-primary)]'
                                      : item.status === 'unused'
                                        ? 'text-[var(--text-muted)]'
                                        : item.status === 'suspended'
                                          ? 'text-[var(--warn)]'
                                          : 'text-[var(--danger)]'
                                  }`}
                                >
                                  {expired ? 'Expired' : item.status}
                                </span>
                              </div>
                              <div className="text-xs font-mono-tabular text-[var(--text-muted)] flex flex-wrap gap-2">
                                <span className="text-[var(--text-primary)] font-semibold">{item.keyCode}</span>
                                {item.assignedEmail && <span>· {item.assignedEmail}</span>}
                                <span>
                                  · {item.expiresAt ? `Exp ${new Date(item.expiresAt).toLocaleDateString()}` : 'Lifetime'}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => copyText(item.id, buildSendMessage(item))}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-muted)]"
                              >
                                {copiedId === item.id ? <Check className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                                {copiedId === item.id ? 'Copied' : 'Send'}
                              </button>
                              {item.status !== 'active' && item.status !== 'unused' ? (
                                <button
                                  type="button"
                                  onClick={() => updateKeyRecord(item.id, { status: 'active' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  Authorize
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => updateKeyRecord(item.id, { status: 'suspended' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--warn-tint)] text-[var(--warn)]"
                                >
                                  <ShieldOff className="w-3.5 h-3.5" />
                                  Suspend
                                </button>
                              )}
                              {item.status !== 'revoked' && (
                                <button
                                  type="button"
                                  onClick={() => updateKeyRecord(item.id, { status: 'revoked' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--danger-tint)] text-[var(--danger)]"
                                >
                                  <ShieldBan className="w-3.5 h-3.5" />
                                  Revoke
                                </button>
                              )}
                              {item.expiresAt !== null && (
                                <button
                                  type="button"
                                  onClick={() => updateKeyRecord(item.id, { extendDays: 30 })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-muted)]"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  +30d
                                </button>
                              )}
                              {(item.assignedEmail || item.boundDevices.length > 0) && (
                                <button
                                  type="button"
                                  onClick={() => unbindKey(item.id)}
                                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-muted)] text-[var(--text-muted)]"
                                >
                                  Unbind
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeleteKeyTarget(item)}
                                aria-label="Delete key"
                                className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-tint)]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Registered Users — Direct Issue & Send Key + Phone Lock Control */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-bold">
                        Registered Users ({filteredUsers.length})
                      </h2>
                      <p className="text-xs text-[var(--text-muted)]">
                        Anyone who registers appears here so you can generate and send their Active Key directly.
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[var(--warn)]">
                      {users.filter((u) => !u.activeKeyCode && !u.issuedKeyCode).length} waiting for key
                    </span>
                  </div>
                  <div className="px-5 py-3 bg-[var(--bg-canvas)]/60 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row gap-2 sm:items-center">
                    <input
                      type="text"
                      value={reqImportInput}
                      onChange={(e) => {
                        setReqImportInput(e.target.value);
                        setReqImportFeedback(null);
                      }}
                      placeholder="Ku dheji fariinta WhatsApp ee macmiilka (NUUGE-REQ:...)"
                      className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                    <button
                      type="button"
                      disabled={!reqImportInput.trim()}
                      onClick={() => {
                        const res = importOfflineCustomerRequest(reqImportInput);
                        if (!res.ok || !res.user) {
                          setReqImportFeedback({
                            ok: false,
                            text: res.error || 'Lama helin xogta macmiilka.',
                          });
                          return;
                        }
                        const imported = res.user;
                        setUsers((prev) => {
                          const exists = prev.some((u) => u.email === imported.email);
                          return exists
                            ? prev.map((u) => (u.email === imported.email ? imported : u))
                            : [imported, ...prev];
                        });
                        setReqImportInput('');
                        setReqImportFeedback({
                          ok: true,
                          text: `Waxaa lagu daray ${imported.fullName || imported.email} — hadda u samee Active Key.`,
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 shrink-0"
                    >
                      Add from WhatsApp
                    </button>
                  </div>
                  {reqImportFeedback && (
                    <div
                      className={`px-5 py-2 text-xs font-medium border-b border-[var(--border-hairline)] ${
                        reqImportFeedback.ok
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]'
                          : 'bg-[var(--danger-tint)] text-[var(--danger)]'
                      }`}
                    >
                      {reqImportFeedback.text}
                    </div>
                  )}
                  {filteredUsers.length === 0 ? (
                    <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                      No users have registered yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {filteredUsers.map((u) => {
                        const effectiveKeyCode = u.activeKeyCode || u.issuedKeyCode;
                        const matchedKeyObj = effectiveKeyCode
                          ? keys.find((k) => k.keyCode === effectiveKeyCode)
                          : null;
                        const waitingForKey = !u.activeKeyCode && !u.issuedKeyCode;
                        const waitingActivation = !u.activeKeyCode && Boolean(u.issuedKeyCode);

                        return (
                          <div key={u.id} className="p-5 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                                    {u.fullName || u.email}
                                  </span>
                                  {u.fullName && (
                                    <span className="text-xs font-mono-tabular text-[var(--text-muted)]">
                                      ({u.email})
                                    </span>
                                  )}
                                  <span className="text-[var(--border-hairline)]">·</span>
                                  <span
                                    className={`text-xs font-semibold ${
                                      u.status !== 'active'
                                        ? 'text-[var(--danger)] capitalize'
                                        : u.activeKeyCode
                                          ? 'text-[var(--accent-primary)]'
                                          : waitingActivation
                                            ? 'text-[var(--accent-primary)]'
                                            : 'text-[var(--warn)]'
                                    }`}
                                  >
                                    {u.status !== 'active'
                                      ? u.status
                                      : u.activeKeyCode
                                        ? 'Activated'
                                        : waitingActivation
                                          ? 'Key sent · Waiting user entry'
                                          : 'Needs Active Key'}
                                  </span>
                                </div>

                                <div className="text-xs text-[var(--text-muted)] font-mono-tabular flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1">
                                    <Smartphone className="w-3.5 h-3.5" />
                                    {u.allowedDevices && u.allowedDevices.length > 0
                                      ? `${u.allowedDevices.map((d) => d.deviceName).join(', ')} (${u.allowedDevices.length}/${u.maxDevices ?? 1} phone${(u.maxDevices ?? 1) > 1 ? 's' : ''})`
                                      : u.boundDeviceId
                                        ? `${u.boundDeviceName || 'Phone'} (${u.boundDeviceId.slice(0, 8)}…) · 1/${u.maxDevices ?? 1} phone`
                                        : `No phone locked (max ${u.maxDevices ?? 1})`}
                                  </span>
                                  {u.phone && <span>· {u.phone}</span>}
                                  <span>· Registered {new Date(u.createdAt).toLocaleDateString()}</span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  aria-label={`Allowed phones for ${u.email}`}
                                  value={u.maxDevices ?? 1}
                                  onChange={(e) => updateUserMaxDevices(u.id, Number(e.target.value))}
                                  className="px-2 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                >
                                  <option value={1}>1 Phone only</option>
                                  <option value={2}>Allow 2 Phones</option>
                                  <option value={3}>Allow 3 Phones</option>
                                  <option value={5}>Allow 5 Phones</option>
                                </select>
                                {(u.boundDeviceId || (u.allowedDevices && u.allowedDevices.length > 0)) && (
                                  <button
                                    type="button"
                                    onClick={() => resetUserPhoneLock(u.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                                  >
                                    <Unlock className="w-3.5 h-3.5" />
                                    Reset Phone
                                  </button>
                                )}
                                {u.status !== 'active' ? (
                                  <button
                                    type="button"
                                    onClick={() => updateUserStatus(u.id, 'active')}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                                  >
                                    Authorize
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => updateUserStatus(u.id, 'suspended')}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--warn-tint)] text-[var(--warn)]"
                                  >
                                    Suspend
                                  </button>
                                )}
                                {u.status !== 'revoked' && (
                                  <button
                                    type="button"
                                    onClick={() => updateUserStatus(u.id, 'revoked')}
                                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--danger-tint)] text-[var(--danger)]"
                                  >
                                    Revoke
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDeleteUserTarget(u)}
                                  aria-label="Delete user"
                                  className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-tint)]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {/* Direct Generate / Send Key Action Bar right on the user row */}
                            <div className="pt-2.5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2.5">
                              {effectiveKeyCode && matchedKeyObj ? (
                                <>
                                  <div className="flex items-center gap-2 text-xs font-mono-tabular">
                                    <span className="text-[var(--text-muted)]">Key:</span>
                                    <span className="font-bold text-[var(--text-primary)]">
                                      {effectiveKeyCode}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => copyText(`u-key-${u.id}`, effectiveKeyCode)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                                    >
                                      {copiedId === `u-key-${u.id}` ? (
                                        <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                      {copiedId === `u-key-${u.id}` ? 'Copied' : 'Copy Key'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyText(`u-msg-${u.id}`, buildSendMessage(matchedKeyObj))
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                      {copiedId === `u-msg-${u.id}` ? 'Invite Copied!' : 'Copy Invite'}
                                    </button>
                                    {sanitizeContactDigits(u.phone).length >= 7 && (
                                      <a
                                        href={`https://wa.me/${sanitizeContactDigits(u.phone)}?text=${encodeURIComponent(buildSendMessage(matchedKeyObj))}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-white"
                                      >
                                        Send WhatsApp
                                      </a>
                                    )}
                                    <a
                                      href={`mailto:${encodeURIComponent(u.email)}?subject=${encodeURIComponent('Your Nuuge Active Key')}&body=${encodeURIComponent(buildSendMessage(matchedKeyObj))}`}
                                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                                    >
                                      Send Email
                                    </a>
                                  </div>
                                </>
                              ) : (
                                <div className="w-full flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs text-[var(--text-muted)]">
                                    {waitingForKey
                                      ? 'Generate an Active Key bound to this email and send it:'
                                      : 'Issue a new Active Key for this user:'}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      value={userValidityMap[u.id] ?? '30'}
                                      onChange={(e) =>
                                        setUserValidityMap((prev) => ({
                                          ...prev,
                                          [u.id]: e.target.value,
                                        }))
                                      }
                                      className="px-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
                                    >
                                      <option value="7">7 days</option>
                                      <option value="30">30 days</option>
                                      <option value="90">90 days</option>
                                      <option value="365">1 year</option>
                                      <option value="lifetime">Lifetime</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={issuingUserId === u.id}
                                      onClick={() => activateUserNow(u)}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
                                    >
                                      <ShieldCheck className="w-3.5 h-3.5" />
                                      {issuingUserId === u.id ? 'Activating...' : 'Activate User'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={issuingUserId === u.id}
                                      onClick={() => issueKeyForUser(u)}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] hover:opacity-90 disabled:opacity-40"
                                    >
                                      <KeyRound className="w-3.5 h-3.5" />
                                      Create &amp; Send Key
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}
      </main>

      {deleteKeyTarget && (
        <ConfirmDialog
          title={`Delete key ${deleteKeyTarget.keyCode}?`}
          body={`Key for ${deleteKeyTarget.recipientName} will be deleted permanently.`}
          confirmLabel="Delete key"
          destructive
          onCancel={() => setDeleteKeyTarget(null)}
          onConfirm={() => deleteKey(deleteKeyTarget.id)}
        />
      )}

      {deleteUserTarget && (
        <ConfirmDialog
          title={`Delete user ${deleteUserTarget.email}?`}
          body="This user account and its phone lock will be removed."
          confirmLabel="Delete user"
          destructive
          onCancel={() => setDeleteUserTarget(null)}
          onConfirm={() => deleteUser(deleteUserTarget.id)}
        />
      )}
    </div>
  );
};
