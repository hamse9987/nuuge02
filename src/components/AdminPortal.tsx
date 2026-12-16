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
  UserPlus,
  Lock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { NuugeLogo } from './NuugeLogo';
import { ConfirmDialog } from './Sheets';
import { openDirectWhatsAppChat } from '../hooks/useAndroidBridge';
import {
  ActivationKeyRecord,
  AdminStatusResponse,
  AdminUserRecord,
  apiAdminActivateUserNow,
  apiAdminClaim,
  apiAdminCreateKey,
  apiAdminCreateKeyFromCustomerRequest,
  apiAdminCreateUser,
  apiAdminDeleteKey,
  apiAdminDeleteUser,
  apiAdminImportCustomerRequest,
  apiAdminIssueKeyForUser,
  apiAdminLogin,
  apiAdminOverview,
  apiAdminSaveSupportContact,
  apiAdminSetUserMaxDevices,
  apiAdminSetUserPassword,
  apiAdminStatus,
  apiAdminUnbindKey,
  apiAdminUnbindUserDevice,
  apiAdminUpdateKey,
  apiAdminUpdateUserStatus,
  cacheOwnerPasswordForPairing,
  DEFAULT_APK_URL,
  DEFAULT_SUPPORT_WHATSAPP,
  exportOwnerPairingCode,
  getApiBase,
  getCustomApiBase,
  getSuggestedSharedOrigin,
  importOwnerPairingCode,
  KeyStatus,
  parseCustomerRequestText,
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
  const suggested = getSuggestedSharedOrigin();
  if (suggested) return suggested;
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

function getRegistrationLink(): string {
  const origin = getPublicAppOrigin();
  const kind = getOriginKind(origin);
  if (kind === 'local') {
    return DEFAULT_APK_URL;
  }
  const serverParam = getApiBase();
  if (serverParam) {
    return `${origin}/?register=1&server=${encodeURIComponent(serverParam)}`;
  }
  return `${origin}/?register=1`;
}

function getAppDownloadLink(apkUrl?: string): string {
  const clean = (apkUrl ?? '').trim();
  if (!clean || clean.includes('hamse9987/nuuge01/releases')) {
    return DEFAULT_APK_URL;
  }
  return clean;
}

function getAdminPortalLink(): string {
  const origin = getPublicAppOrigin();
  return `${origin}/?admin=1`;
}

function buildAppDownloadMessage(apkUrl?: string, whatsapp?: string): string {
  const origin = getPublicAppOrigin();
  const originKind = getOriginKind(origin);
  const regLink = getRegistrationLink();
  const dlLink = getAppDownloadLink(apkUrl);
  const waNum = (whatsapp ?? '').replace(/\D/g, '') || DEFAULT_SUPPORT_WHATSAPP;
  const lines: string[] = [];

  if (originKind !== 'local') {
    lines.push(
      '1) Ka fur link-gan browser-kaaga si aad isu diiwaangeliso (xogtaadu toos ayay Admin-ka ugu dhacaysaa):',
      regLink,
      '',
      '2) Soo deji Nuuge Android APK si aad mobile-ka ugu shubato:',
      dlLink,
    );
  } else {
    lines.push(
      'Soo deji Nuuge Android APK:',
      dlLink,
    );
  }

  lines.push(
    '',
    `Markaad isdiiwaangeliso, iigala soo xidhiidh WhatsApp-ka (+${waNum}) si aan kuugu furo ama aan kuugu soo diro Active Key-gaaga.`,
  );
  return lines.join('\n');
}

function buildSendMessage(key: ActivationKeyRecord, apkUrl?: string, whatsapp?: string): string {
  const origin = getPublicAppOrigin();
  const originKind = getOriginKind(origin);
  const dlLink = getAppDownloadLink(apkUrl);
  const waNum = (whatsapp ?? '').replace(/\D/g, '') || DEFAULT_SUPPORT_WHATSAPP;
  if (originKind !== 'local') {
    const activateLink = `${origin}/?activate=${encodeURIComponent(key.keyCode)}`;
    return [
      `Nuuge Active Key for ${key.recipientName}: ${key.keyCode}`,
      `Ku soo gal Nuuge APK email-ka iyo password-ka aad isku diiwaangelisay, ka dibna geli furahan (Active Key) ama fur: ${activateLink}`,
      `Soo deji Nuuge Android APK: ${dlLink}`,
      `WhatsApp Support: https://wa.me/${waNum}`,
    ].join('\n');
  }
  return [
    `Nuuge Active Key for ${key.recipientName}: ${key.keyCode}`,
    `Geli furahan (Active Key) gudaha Nuuge Android APK si uu kuugu furmo.`,
    `Soo deji Nuuge Android APK: ${dlLink}`,
    `WhatsApp Support: https://wa.me/${waNum}`,
  ].join('\n');
}

function sanitizeContactDigits(contact: string): string {
  const digits = contact.replace(/\D/g, '');
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `252${digits}`;
  }
  if (digits.length === 10 && (digits.startsWith('06') || digits.startsWith('07'))) {
    return `252${digits.slice(1)}`;
  }
  return digits;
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

  const [supportWhatsapp, setSupportWhatsapp] = useState(DEFAULT_SUPPORT_WHATSAPP);
  const [supportApkUrl, setSupportApkUrl] = useState('');
  const [savingSupport, setSavingSupport] = useState(false);
  const [supportSavedNote, setSupportSavedNote] = useState<string | null>(null);
  const [supportError, setSupportError] = useState<string | null>(null);

  const [keyFilter, setKeyFilter] = useState<'all' | KeyStatus>('all');
  const [search, setSearch] = useState('');

  // Create User (Email & Password) Form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUserValidDays, setNewUserValidDays] = useState('30');
  const [newUserMaxDevices, setNewUserMaxDevices] = useState(1);
  const [newUserActivateNow, setNewUserActivateNow] = useState(true);
  const [creatingUser, setCreatingUser] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [createdUserSummary, setCreatedUserSummary] = useState<{
    user: AdminUserRecord;
    password: string;
    key: ActivationKeyRecord | null;
  } | null>(null);

  // Inline Set User Password
  const [editingPasswordUserId, setEditingPasswordUserId] = useState<string | null>(null);
  const [editingPasswordValue, setEditingPasswordValue] = useState('');
  const [showEditingPassword, setShowEditingPassword] = useState(false);
  const [savingPasswordUserId, setSavingPasswordUserId] = useState<string | null>(null);
  const [updatingMaxDevicesId, setUpdatingMaxDevicesId] = useState<string | null>(null);
  const [passwordEditFeedback, setPasswordEditFeedback] = useState<{
    userId: string;
    ok: boolean;
    text: string;
  } | null>(null);

  // Generate Key Form
  const [recipientName, setRecipientName] = useState('');
  const [recipientContact, setRecipientContact] = useState('');
  const [validDays, setValidDays] = useState('30');
  const [keyMaxDevices, setKeyMaxDevices] = useState(1);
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
  const [reqValidDays, setReqValidDays] = useState('30');
  const [reqMaxDevices, setReqMaxDevices] = useState(1);
  const [reqCreatingKey, setReqCreatingKey] = useState(false);
  const [reqCreatedKey, setReqCreatedKey] = useState<{
    key: ActivationKeyRecord;
    user: AdminUserRecord;
  } | null>(null);
  const [reqImportFeedback, setReqImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [keyGenMode, setKeyGenMode] = useState<'whatsapp' | 'manual'>('whatsapp');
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
          setSupportWhatsapp(data.supportContact.whatsapp || DEFAULT_SUPPORT_WHATSAPP);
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
        apkUrl: DEFAULT_APK_URL,
      });
      if (!data.ok || !data.supportContact) {
        setSupportError(data.error || 'Could not save support settings.');
        return;
      }
      setSupportWhatsapp(data.supportContact.whatsapp || '');
      setSupportApkUrl(data.supportContact.apkUrl || DEFAULT_APK_URL);
      setSupportSavedNote('Saved — customers see this WhatsApp number on activation.');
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
        maxDevices: keyMaxDevices,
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
      setKeyMaxDevices(1);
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

  const updateUserMaxDevices = async (user: AdminUserRecord, maxDevices: number) => {
    if (!adminToken) return;
    setUpdatingMaxDevicesId(user.id);
    try {
      const data = await apiAdminSetUserMaxDevices(adminToken, user.id, maxDevices);
      if (data.ok && data.user) {
        setUsers((prev) => prev.map((u) => (u.id === user.id ? data.user! : u)));
        setKeys((prev) =>
          prev.map((k) =>
            k.assignedEmail === user.email && k.status !== 'revoked'
              ? {
                  ...k,
                  maxDevices,
                  boundDevices:
                    k.boundDevices.length > maxDevices
                      ? k.boundDevices.slice(0, maxDevices)
                      : k.boundDevices,
                }
              : k,
          ),
        );
      }
    } finally {
      setUpdatingMaxDevicesId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCreateUserError(null);
    if (!newUserEmail.trim()) {
      setCreateUserError('Enter customer email.');
      return;
    }
    if (newUserPassword.length < 6) {
      setCreateUserError('Password must be at least 6 characters.');
      return;
    }
    setCreatingUser(true);
    try {
      const parsedValidDays: number | 'lifetime' | 'none' =
        newUserValidDays === 'none'
          ? 'none'
          : newUserValidDays === 'lifetime'
            ? 'lifetime'
            : Number(newUserValidDays);
      const res = await apiAdminCreateUser(adminToken, {
        email: newUserEmail.trim(),
        fullName: newUserName.trim(),
        phone: newUserPhone.trim(),
        password: newUserPassword,
        validDays: parsedValidDays,
        activateNow: parsedValidDays !== 'none' && newUserActivateNow,
        maxDevices: newUserMaxDevices,
      });
      if (!res.ok || !res.user) {
        setCreateUserError(res.error || 'Could not create user.');
        return;
      }
      const createdKey = res.key ?? null;
      setUsers((prev) => [res.user!, ...prev]);
      if (createdKey) {
        setKeys((prev) => [createdKey, ...prev]);
      }
      setCreatedUserSummary({
        user: res.user,
        password: newUserPassword,
        key: createdKey,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPassword('');
      setNewUserMaxDevices(1);
    } finally {
      setCreatingUser(false);
    }
  };

  const handleSaveUserPassword = async (userId: string) => {
    if (!adminToken) return;
    if (editingPasswordValue.length < 6) {
      setPasswordEditFeedback({
        userId,
        ok: false,
        text: 'Password must be at least 6 characters.',
      });
      return;
    }
    setSavingPasswordUserId(userId);
    setPasswordEditFeedback(null);
    try {
      const res = await apiAdminSetUserPassword(adminToken, userId, editingPasswordValue);
      if (!res.ok || !res.user) {
        setPasswordEditFeedback({
          userId,
          ok: false,
          text: res.error || 'Could not update password.',
        });
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === userId ? res.user! : u)));
      setEditingPasswordUserId(null);
      setEditingPasswordValue('');
      setPasswordEditFeedback({
        userId,
        ok: true,
        text: 'Password updated.',
      });
      window.setTimeout(() => {
        setPasswordEditFeedback((prev) => (prev?.userId === userId ? null : prev));
      }, 2500);
    } finally {
      setSavingPasswordUserId(null);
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

  const parsedReqPreview = useMemo(() => {
    if (!reqImportInput.trim()) return null;
    const res = parseCustomerRequestText(reqImportInput);
    return res.ok && res.data ? res.data : null;
  }, [reqImportInput]);

  const handleImportCustomerOnly = async () => {
    if (!reqImportInput.trim()) return;
    setReqImportFeedback(null);
    const res = await apiAdminImportCustomerRequest(adminToken ?? '', reqImportInput, reqMaxDevices);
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
      text: `Waxaa lagu daray ${imported.fullName || imported.email} — hadda ka active garee ama u dir Active Key.`,
    });
  };

  const handleCreateKeyFromWhatsApp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!reqImportInput.trim() || reqCreatingKey) return;
    setReqCreatingKey(true);
    setReqImportFeedback(null);
    try {
      const daysArg = reqValidDays === 'lifetime' ? 'lifetime' : Number(reqValidDays);
      const res = await apiAdminCreateKeyFromCustomerRequest(
        adminToken ?? '',
        reqImportInput,
        daysArg,
        reqMaxDevices,
      );
      if (!res.ok || !res.key || !res.user) {
        setReqImportFeedback({
          ok: false,
          text: res.error || 'Lama samayn karin Active Key xogtan.',
        });
        return;
      }
      const createdKey = res.key;
      const updatedUser = res.user;
      setKeys((prev) => {
        const exists = prev.some((k) => k.id === createdKey.id);
        return exists ? prev.map((k) => (k.id === createdKey.id ? createdKey : k)) : [createdKey, ...prev];
      });
      setUsers((prev) => {
        const exists = prev.some((u) => u.email === updatedUser.email);
        return exists
          ? prev.map((u) => (u.email === updatedUser.email ? updatedUser : u))
          : [updatedUser, ...prev];
      });
      setJustCreated(createdKey);
      setReqCreatedKey({ key: createdKey, user: updatedUser });
      setReqImportInput('');
      setReqImportFeedback({
        ok: true,
        text: `Active Key (${createdKey.keyCode}) waa loo sameeyay ${updatedUser.fullName || updatedUser.email}!`,
      });
    } finally {
      setReqCreatingKey(false);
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
                      Customer Registration Link (toos ayuu kuugu soo dhacayaa)
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={getRegistrationLink()}
                      aria-label="Nuuge customer registration link"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] truncate"
                    />
                    {getOriginKind(getPublicAppOrigin()) === 'local' && (
                      <p className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-muted)] px-3 py-2 rounded-xl leading-relaxed">
                        Haddii aadan server URL hoose ku xidhin, qofka APK-ga isticmaalaya wuxuu fariinta diiwaangelinta (<code className="font-mono-tabular">NUUGE-REQ:...</code>) WhatsApp kuugu soo dirayaa.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => copyText('app-full-invite', buildAppDownloadMessage(supportApkUrl))}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] transition-colors"
                      >
                        {copiedId === 'app-full-invite' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === 'app-full-invite' ? 'Invite Copied!' : 'Copy Invite (Register + APK)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText('app-reg-link', getRegistrationLink())}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)] transition-colors"
                      >
                        {copiedId === 'app-reg-link' ? (
                          <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === 'app-reg-link' ? 'Link Copied!' : 'Copy Register Link'}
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
                        href={`mailto:?subject=${encodeURIComponent('Register & Download Nuuge APK')}&body=${encodeURIComponent(buildAppDownloadMessage(supportApkUrl))}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email
                      </a>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
                      Android APK Download Link
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={getAppDownloadLink(supportApkUrl)}
                        aria-label="Nuuge APK download link"
                        className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] truncate"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('app-dl-link', getAppDownloadLink(supportApkUrl))}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--bg-muted)] hover:bg-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] shrink-0"
                      >
                        {copiedId === 'app-dl-link' ? (
                          <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === 'app-dl-link' ? 'Copied' : 'Copy APK'}
                      </button>
                    </div>
                  </div>

                  {getSuggestedSharedOrigin() && getCustomApiBase() !== getSuggestedSharedOrigin() && (
                    <div className="p-3 rounded-xl bg-[var(--warn-tint)] text-[var(--warn)] space-y-2">
                      <p className="text-[11px] leading-relaxed font-medium">
                        Macaamiishu waxay iska diiwaangeliyaan <strong>Shared App Server</strong>. Taabo badhankan si Admin-kaaga toos loogu xidho oo aad u aragto qof kasta oo isdiiwaangeliya:
                      </p>
                      <button
                        type="button"
                        disabled={serverConnectBusy}
                        onClick={async () => {
                          const shared = getSuggestedSharedOrigin();
                          if (!shared) return;
                          setServerConnectBusy(true);
                          setServerConnectFeedback(null);
                          try {
                            const saved = setCustomApiBase(shared);
                            setCustomServerUrl(saved);
                            const statusRes = await apiAdminStatus(null);
                            if (statusRes.offline || statusRes.offlineMode) {
                              setServerConnectFeedback({
                                ok: false,
                                text: `Shared App server lama gaadhi karo (${statusRes.offlineReason || 'Offline'}).`,
                              });
                              return;
                            }
                            setServerConnectFeedback({
                              ok: true,
                              text: 'Waa lagu xidhay Shared App server-ka! Ku soo gal Admin si aad u aragto dhammaan macaamiisha.',
                            });
                            onSetAdminToken(null);
                          } finally {
                            setServerConnectBusy(false);
                          }
                        }}
                        className="w-full py-2 px-3 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        {serverConnectBusy ? 'Connecting...' : 'Connect to Shared App Server'}
                      </button>
                    </div>
                  )}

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
                      Admin Support WhatsApp
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Customers without an Active Key can message your WhatsApp directly.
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
                          placeholder="Geli lambarkaaga WhatsApp (e.g. 252659985558)"
                          className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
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
                      {savingSupport ? 'Saving...' : 'Save WhatsApp Number'}
                    </button>
                  </form>
                </section>

                {/* Create User (Email & Password — 1 Mobile Only) */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-4">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] flex items-center justify-center shrink-0">
                      <UserPlus className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold">Create User (Email &amp; Password)</h2>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Samee macmiil leh Email &amp; Password — caadiyan waxay ku xidhmaysaa <strong>1 mobile keliya</strong>, adiga ayaana u ogolaan kara mobiles badan haddaad rabto.
                      </p>
                    </div>
                  </div>
                  <form onSubmit={handleCreateUser} className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        value={newUserName}
                        onChange={(e) => {
                          setNewUserName(e.target.value);
                          setCreateUserError(null);
                        }}
                        placeholder="Tusaale: Axmed Cali"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        Email
                      </label>
                      <input
                        type="email"
                        required
                        value={newUserEmail}
                        onChange={(e) => {
                          setNewUserEmail(e.target.value);
                          setCreateUserError(null);
                        }}
                        placeholder="macmiil@gmail.com"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        WhatsApp / Phone (optional)
                      </label>
                      <input
                        type="tel"
                        value={newUserPhone}
                        onChange={(e) => {
                          setNewUserPhone(e.target.value);
                          setCreateUserError(null);
                        }}
                        placeholder="25265..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                        User Password
                      </label>
                      <div className="relative">
                        <input
                          type={showNewUserPassword ? 'text' : 'password'}
                          required
                          value={newUserPassword}
                          onChange={(e) => {
                            setNewUserPassword(e.target.value);
                            setCreateUserError(null);
                          }}
                          placeholder="Ugu yaraan 6 xaraf"
                          className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewUserPassword((v) => !v)}
                          aria-label={showNewUserPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          {showNewUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                          Active Key Validity
                        </label>
                        <select
                          value={newUserValidDays}
                          onChange={(e) => setNewUserValidDays(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                        >
                          <option value="7">7 days</option>
                          <option value="30">30 days</option>
                          <option value="90">90 days</option>
                          <option value="365">1 year</option>
                          <option value="lifetime">Lifetime</option>
                          <option value="none">No Key yet</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                          Allowed Mobiles
                        </label>
                        <select
                          value={String(newUserMaxDevices)}
                          onChange={(e) => setNewUserMaxDevices(Number(e.target.value))}
                          className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                        >
                          <option value="1">1 Mobile Only</option>
                          <option value="2">2 Mobiles</option>
                          <option value="3">3 Mobiles</option>
                          <option value="5">5 Mobiles</option>
                          <option value="10">10 Mobiles</option>
                        </select>
                      </div>
                    </div>
                    {newUserValidDays !== 'none' && (
                      <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={newUserActivateNow}
                          onChange={(e) => setNewUserActivateNow(e.target.checked)}
                          className="rounded border-[var(--border-hairline)] accent-[var(--accent-primary)]"
                        />
                        <span>Activate immediately when user signs in</span>
                      </label>
                    )}
                    {createUserError && <p className="text-xs text-[var(--danger)]">{createUserError}</p>}
                    <button
                      type="submit"
                      disabled={creatingUser}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
                    >
                      <UserPlus className="w-4 h-4" />
                      {creatingUser ? 'Creating...' : 'Create User'}
                    </button>
                  </form>

                  {createdUserSummary && (() => {
                    const maxAllowed = createdUserSummary.user.maxDevices ?? 1;
                    const credLines = [
                      `Nuuge Account (${createdUserSummary.user.fullName || createdUserSummary.user.email})`,
                      `Email: ${createdUserSummary.user.email}`,
                      `Password: ${createdUserSummary.password}`,
                      createdUserSummary.key ? `Active Key: ${createdUserSummary.key.keyCode}` : null,
                      maxAllowed === 1
                        ? 'Fiiro gaar ah: Email-kan waxaa lagu isticmaali karaa 1 mobile keliya (lama wadaagi karo).'
                        : `Fiiro gaar ah: Email-kan waxaa loo ogolaaday ilaa ${maxAllowed} mobile.`,
                    ]
                      .filter(Boolean)
                      .join('\n');
                    const waDigits = sanitizeContactDigits(createdUserSummary.user.phone);
                    return (
                      <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2.5">
                        <div className="text-xs font-semibold text-[var(--accent-primary)]">
                          {maxAllowed === 1
                            ? 'User ready — locked to 1 mobile only'
                            : `User ready — allowed on ${maxAllowed} mobiles`}
                        </div>
                        <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular space-y-1">
                          <div>Email: <strong>{createdUserSummary.user.email}</strong></div>
                          <div>Password: <strong>{createdUserSummary.password}</strong></div>
                          {createdUserSummary.key && (
                            <div>Active Key: <strong>{createdUserSummary.key.keyCode}</strong></div>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => copyText('created-user-creds', credLines)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)]"
                          >
                            {copiedId === 'created-user-creds' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedId === 'created-user-creds' ? 'Copied' : 'Copy Credentials'}
                          </button>
                          <a
                            href={
                              waDigits.length >= 7
                                ? `https://wa.me/${waDigits}?text=${encodeURIComponent(credLines)}`
                                : `https://wa.me/?text=${encodeURIComponent(credLines)}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Send WhatsApp
                          </a>
                        </div>
                      </div>
                    );
                  })()}
                </section>

                {/* Generate & Send Key */}
                <section className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold">Generate & Send Active Key</h2>
                    <div className="inline-flex rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setKeyGenMode('whatsapp')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                          keyGenMode === 'whatsapp'
                            ? 'bg-[var(--accent-primary)] text-white'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        WhatsApp Info
                      </button>
                      <button
                        type="button"
                        onClick={() => setKeyGenMode('manual')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                          keyGenMode === 'manual'
                            ? 'bg-[var(--accent-primary)] text-white'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Manual
                      </button>
                    </div>
                  </div>

                  {keyGenMode === 'whatsapp' ? (
                    <form onSubmit={handleCreateKeyFromWhatsApp} className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-[var(--text-muted)]">
                          Ku dheji xogta macmiilka (Magac, Email, Tel, Phone, NUUGE-REQ)
                        </label>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const txt = await navigator.clipboard?.readText?.();
                              if (txt) {
                                setReqImportInput(txt);
                                setReqImportFeedback(null);
                              }
                            } catch {
                              // Clipboard unavailable
                            }
                          }}
                          className="text-xs font-semibold text-[var(--accent-primary)] shrink-0"
                        >
                          Paste
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        value={reqImportInput}
                        onChange={(e) => {
                          setReqImportInput(e.target.value);
                          setReqImportFeedback(null);
                        }}
                        placeholder={
                          'Magac: Himself abdi\nEmail: hamseabdi111@gmail.com\nTel: 634433913\nPhone: samsung SM-A107F\nNUUGE-REQ:...'
                        }
                        className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)] resize-y"
                      />
                      {parsedReqPreview && (
                        <div className="px-3 py-2 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs space-y-0.5">
                          <div className="font-semibold">
                            {parsedReqPreview.fullName} · {parsedReqPreview.email}
                          </div>
                          <div className="font-mono-tabular text-[11px] opacity-90">
                            {parsedReqPreview.phone ? `Tel: ${parsedReqPreview.phone}` : 'Tel: —'}
                            {parsedReqPreview.deviceName ? ` · ${parsedReqPreview.deviceName}` : ''}
                            {parsedReqPreview.deviceId ? ' · Phone ID ready' : ''}
                          </div>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                            Validity
                          </label>
                          <select
                            value={reqValidDays}
                            onChange={(e) => setReqValidDays(e.target.value)}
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
                            Allowed Mobiles
                          </label>
                          <select
                            value={String(reqMaxDevices)}
                            onChange={(e) => setReqMaxDevices(Number(e.target.value))}
                            className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                          >
                            <option value="1">1 Mobile Only</option>
                            <option value="2">2 Mobiles</option>
                            <option value="3">3 Mobiles</option>
                            <option value="5">5 Mobiles</option>
                            <option value="10">10 Mobiles</option>
                          </select>
                        </div>
                      </div>
                      {reqImportFeedback && (
                        <p
                          className={`text-xs font-medium ${
                            reqImportFeedback.ok ? 'text-[var(--accent-primary)]' : 'text-[var(--danger)]'
                          }`}
                        >
                          {reqImportFeedback.text}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={!reqImportInput.trim() || reqCreatingKey}
                        className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
                      >
                        <KeyRound className="w-4 h-4" />
                        {reqCreatingKey ? 'Creating Active Key...' : 'Create Active Key'}
                      </button>
                    </form>
                  ) : (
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
                      <div className="grid grid-cols-2 gap-2.5">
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
                            Allowed Mobiles
                          </label>
                          <select
                            value={String(keyMaxDevices)}
                            onChange={(e) => setKeyMaxDevices(Number(e.target.value))}
                            className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent-primary)]"
                          >
                            <option value="1">1 Mobile Only</option>
                            <option value="2">2 Mobiles</option>
                            <option value="3">3 Mobiles</option>
                            <option value="5">5 Mobiles</option>
                            <option value="10">10 Mobiles</option>
                          </select>
                        </div>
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
                  )}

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
                        onClick={() => copyText('new-msg', buildSendMessage(justCreated, supportApkUrl))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {copiedId === 'new-msg' ? 'Invite Copied!' : 'Copy Invite'}
                      </button>
                      {justCreated.recipientContact.includes('@') ? (
                        <a
                          href={`mailto:${encodeURIComponent(justCreated.recipientContact)}?subject=${encodeURIComponent('Your Nuuge Active Key & APK')}&body=${encodeURIComponent(buildSendMessage(justCreated, supportApkUrl))}`}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)]"
                        >
                          Email Key
                        </a>
                      ) : sanitizeContactDigits(justCreated.recipientContact).length >= 7 ? (
                        <a
                          href={`https://wa.me/${sanitizeContactDigits(justCreated.recipientContact)}?text=${encodeURIComponent(buildSendMessage(justCreated, supportApkUrl, supportWhatsapp))}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            if (
                              openDirectWhatsAppChat(
                                sanitizeContactDigits(justCreated.recipientContact),
                                buildSendMessage(justCreated, supportApkUrl, supportWhatsapp),
                              )
                            ) {
                              e.preventDefault();
                            }
                          }}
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
                    <span className="text-xs text-[var(--text-muted)]">1 Mobile Default · Admin Controls Multi-Phone</span>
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
                                  · {item.boundDevices.length}/{item.maxDevices} {item.maxDevices === 1 ? 'mobile' : 'mobiles'}
                                </span>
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
                  <div className="px-5 py-3.5 bg-[var(--bg-canvas)]/60 border-b border-[var(--border-hairline)] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Ka samee Active Key fariinta WhatsApp (Magac / Email / Tel / Phone / NUUGE-REQ)
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const txt = await navigator.clipboard?.readText?.();
                            if (txt) {
                              setReqImportInput(txt);
                              setReqImportFeedback(null);
                            }
                          } catch {
                            // Clipboard unavailable
                          }
                        }}
                        className="text-xs font-semibold text-[var(--accent-primary)]"
                      >
                        Paste from Clipboard
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={reqImportInput}
                      onChange={(e) => {
                        setReqImportInput(e.target.value);
                        setReqImportFeedback(null);
                      }}
                      placeholder={'Ku dheji fariinta WhatsApp ee macmiilka (Magac, Email, Tel, Phone, NUUGE-REQ:...)'}
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent-primary)] resize-y"
                    />
                    {parsedReqPreview && (
                      <div className="px-3 py-1.5 rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs font-medium flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-bold">{parsedReqPreview.fullName}</span>
                        <span>· {parsedReqPreview.email}</span>
                        {parsedReqPreview.phone && <span>· {parsedReqPreview.phone}</span>}
                        {parsedReqPreview.deviceName && <span>· {parsedReqPreview.deviceName}</span>}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="WhatsApp key validity"
                        value={reqValidDays}
                        onChange={(e) => setReqValidDays(e.target.value)}
                        className="px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="7">7 days</option>
                        <option value="30">30 days</option>
                        <option value="90">90 days</option>
                        <option value="365">1 year</option>
                        <option value="lifetime">Lifetime</option>
                      </select>
                      <select
                        aria-label="WhatsApp key allowed mobiles"
                        value={String(reqMaxDevices)}
                        onChange={(e) => setReqMaxDevices(Number(e.target.value))}
                        className="px-2.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="1">1 Mobile Only</option>
                        <option value="2">2 Mobiles</option>
                        <option value="3">3 Mobiles</option>
                        <option value="5">5 Mobiles</option>
                        <option value="10">10 Mobiles</option>
                      </select>
                      <button
                        type="button"
                        disabled={!reqImportInput.trim() || reqCreatingKey}
                        onClick={() => handleCreateKeyFromWhatsApp()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {reqCreatingKey ? 'Creating...' : 'Create Active Key'}
                      </button>
                      <button
                        type="button"
                        disabled={!reqImportInput.trim() || reqCreatingKey}
                        onClick={handleImportCustomerOnly}
                        className="px-3 py-2 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)] disabled:opacity-40 shrink-0"
                      >
                        Add User Only
                      </button>
                    </div>
                  </div>
                  {reqImportFeedback && (
                    <div
                      className={`px-5 py-2.5 text-xs font-medium border-b border-[var(--border-hairline)] ${
                        reqImportFeedback.ok
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]'
                          : 'bg-[var(--danger-tint)] text-[var(--danger)]'
                      }`}
                    >
                      {reqImportFeedback.text}
                    </div>
                  )}
                  {reqCreatedKey && (
                    <div className="px-5 py-3 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2.5">
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold text-[var(--accent-primary)]">
                          Active Key Ready — {reqCreatedKey.user.fullName || reqCreatedKey.user.email}
                        </div>
                        <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                          {reqCreatedKey.key.keyCode}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyText('req-key-only', reqCreatedKey.key.keyCode)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                        >
                          {copiedId === 'req-key-only' ? <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === 'req-key-only' ? 'Copied' : 'Copy Key'}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText('req-key-msg', buildSendMessage(reqCreatedKey.key, supportApkUrl))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {copiedId === 'req-key-msg' ? 'Invite Copied!' : 'Copy Invite'}
                        </button>
                        {sanitizeContactDigits(reqCreatedKey.user.phone || reqCreatedKey.key.recipientContact).length >= 7 && (
                          <a
                            href={`https://wa.me/${sanitizeContactDigits(reqCreatedKey.user.phone || reqCreatedKey.key.recipientContact)}?text=${encodeURIComponent(buildSendMessage(reqCreatedKey.key, supportApkUrl, supportWhatsapp))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => {
                              if (
                                openDirectWhatsAppChat(
                                  sanitizeContactDigits(reqCreatedKey.user.phone || reqCreatedKey.key.recipientContact),
                                  buildSendMessage(reqCreatedKey.key, supportApkUrl, supportWhatsapp),
                                )
                              ) {
                                e.preventDefault();
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-white"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Send WhatsApp
                          </a>
                        )}
                        <a
                          href={`mailto:${encodeURIComponent(reqCreatedKey.user.email)}?subject=${encodeURIComponent('Your Nuuge Active Key & APK')}&body=${encodeURIComponent(buildSendMessage(reqCreatedKey.key, supportApkUrl))}`}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                        >
                          Send Email
                        </a>
                      </div>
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
                                    {(() => {
                                      const maxAllowed = u.maxDevices ?? 1;
                                      const devList = u.allowedDevices ?? [];
                                      if (devList.length > 0) {
                                        const names = devList.map((d) => d.deviceName).join(', ');
                                        return `${names} (${devList.length}/${maxAllowed} ${maxAllowed === 1 ? 'mobile' : 'mobiles'})`;
                                      }
                                      if (u.boundDeviceId) {
                                        return `${u.boundDeviceName || 'Phone'} (${u.boundDeviceId.slice(0, 8)}…) · 1/${maxAllowed} ${maxAllowed === 1 ? 'mobile' : 'mobiles'}`;
                                      }
                                      return `No phone locked yet (${maxAllowed} ${maxAllowed === 1 ? 'mobile' : 'mobiles'} max)`;
                                    })()}
                                  </span>
                                  {u.phone && <span>· {u.phone}</span>}
                                  <span>· Registered {new Date(u.createdAt).toLocaleDateString()}</span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <label className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]">
                                  <Lock className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                                  <select
                                    aria-label={`Allowed mobiles for ${u.email}`}
                                    disabled={updatingMaxDevicesId === u.id}
                                    value={String(u.maxDevices ?? 1)}
                                    onChange={(e) => updateUserMaxDevices(u, Number(e.target.value))}
                                    className="bg-transparent text-xs font-semibold focus:outline-none cursor-pointer"
                                  >
                                    <option value="1">1 Mobile Only</option>
                                    <option value="2">Allow 2 Mobiles</option>
                                    <option value="3">Allow 3 Mobiles</option>
                                    <option value="5">Allow 5 Mobiles</option>
                                    <option value="10">Allow 10 Mobiles</option>
                                    {![1, 2, 3, 5, 10].includes(u.maxDevices ?? 1) && (
                                      <option value={String(u.maxDevices)}>
                                        Allow {u.maxDevices} Mobiles
                                      </option>
                                    )}
                                  </select>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingPasswordUserId === u.id) {
                                      setEditingPasswordUserId(null);
                                      setEditingPasswordValue('');
                                    } else {
                                      setEditingPasswordUserId(u.id);
                                      setEditingPasswordValue('');
                                      setPasswordEditFeedback(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--bg-muted)] text-[var(--text-primary)]"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                  Password
                                </button>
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

                            {editingPasswordUserId === u.id && (
                              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-wrap items-center gap-2">
                                <div className="relative flex-1 min-w-[180px]">
                                  <input
                                    type={showEditingPassword ? 'text' : 'password'}
                                    value={editingPasswordValue}
                                    onChange={(e) => setEditingPasswordValue(e.target.value)}
                                    placeholder="New password (min 6 chars)"
                                    className="w-full pl-3 pr-9 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent-primary)]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowEditingPassword((v) => !v)}
                                    aria-label={showEditingPassword ? 'Hide password' : 'Show password'}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                                  >
                                    {showEditingPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  disabled={savingPasswordUserId === u.id}
                                  onClick={() => handleSaveUserPassword(u.id)}
                                  className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-semibold disabled:opacity-40"
                                >
                                  {savingPasswordUserId === u.id ? 'Saving...' : 'Save Password'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPasswordUserId(null);
                                    setEditingPasswordValue('');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-muted)] text-xs font-medium text-[var(--text-muted)]"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}

                            {passwordEditFeedback?.userId === u.id && (
                              <p
                                className={`text-xs font-medium ${
                                  passwordEditFeedback.ok ? 'text-[var(--accent-primary)]' : 'text-[var(--danger)]'
                                }`}
                              >
                                {passwordEditFeedback.text}
                              </p>
                            )}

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
                                        copyText(`u-msg-${u.id}`, buildSendMessage(matchedKeyObj, supportApkUrl))
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-tint)] text-[var(--accent-tint-fg)]"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                      {copiedId === `u-msg-${u.id}` ? 'Invite Copied!' : 'Copy Invite'}
                                    </button>
                                    {sanitizeContactDigits(u.phone).length >= 7 && (
                                      <a
                                        href={`https://wa.me/${sanitizeContactDigits(u.phone)}?text=${encodeURIComponent(buildSendMessage(matchedKeyObj, supportApkUrl, supportWhatsapp))}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => {
                                          if (
                                            openDirectWhatsAppChat(
                                              sanitizeContactDigits(u.phone),
                                              buildSendMessage(matchedKeyObj, supportApkUrl, supportWhatsapp),
                                            )
                                          ) {
                                            e.preventDefault();
                                          }
                                        }}
                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-white"
                                      >
                                        Send WhatsApp
                                      </a>
                                    )}
                                    <a
                                      href={`mailto:${encodeURIComponent(u.email)}?subject=${encodeURIComponent('Your Nuuge Active Key & APK')}&body=${encodeURIComponent(buildSendMessage(matchedKeyObj, supportApkUrl))}`}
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
