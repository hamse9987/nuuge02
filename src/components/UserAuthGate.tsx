import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  ShieldAlert,
  LogOut,
  Smartphone,
  Lock,
  Sun,
  Moon,
  MessageCircle,
  Mail,
  User,
  Phone,
  Eye,
  EyeOff,
  CheckCircle2,
  Download,
  Copy,
  Check,
} from 'lucide-react';
import { NuugeLogo } from './NuugeLogo';
import {
  apiGetSupportContact,
  apiUserActivateKey,
  apiUserLogin,
  apiUserRegister,
  apiUserVerifyMe,
  encodeCustomerRequestCode,
  SupportContact,
  UserActivation,
  UserProfile,
} from '../engine/offlineApi';

export type { UserActivation, UserProfile };

interface UserAuthGateProps {
  deviceId: string;
  deviceName: string;
  userToken: string | null;
  userProfile: UserProfile | null;
  prefillKey?: string;
  activationNotice?: string | null;
  darkMode: boolean;
  onToggleDark: () => void;
  onUpdateDeviceName: (name: string) => void;
  onAuthenticated: (payload: {
    token: string;
    user: UserProfile;
    activated: boolean;
    activation: UserActivation | null;
    activationReason?: string | null;
  }) => void;
  onActivated: (payload: { token?: string; user: UserProfile; activation: UserActivation }) => void;
  onSignOut: () => void;
  onOpenAdminPortal: () => void;
}

export const UserAuthGate: React.FC<UserAuthGateProps> = ({
  deviceId,
  deviceName,
  userToken,
  userProfile,
  prefillKey,
  activationNotice,
  darkMode,
  onToggleDark,
  onUpdateDeviceName,
  onAuthenticated,
  onActivated,
  onSignOut,
  onOpenAdminPortal,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(() => {
    if (typeof window === 'undefined') return 'login';
    const params = new URLSearchParams(window.location.search);
    return params.get('register') === '1' || params.get('invite') === '1' ? 'register' : 'login';
  });
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [keyCode, setKeyCode] = useState(prefillKey ?? '');
  const [showSupport, setShowSupport] = useState(false);
  const [copiedRequest, setCopiedRequest] = useState(false);
  const [profileSavedToast, setProfileSavedToast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(activationNotice ?? null);
  const [support, setSupport] = useState<SupportContact>({ whatsapp: '', email: '', apkUrl: '' });
  const [installPrompt, setInstallPrompt] = useState<{
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  } | null>(null);
  const [appInstalled, setAppInstalled] = useState(false);

  const isIOSDevice =
    typeof navigator !== 'undefined' &&
    (/iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const isStandaloneOrNative =
    typeof window !== 'undefined' &&
    (Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) ||
      window.matchMedia?.('(display-mode: standalone)')?.matches);

  useEffect(() => {
    if (prefillKey) setKeyCode(prefillKey);
  }, [prefillKey]);

  useEffect(() => {
    if (activationNotice) setError(activationNotice);
  }, [activationNotice]);

  useEffect(() => {
    let active = true;
    apiGetSupportContact().then((sc) => {
      if (active) setSupport(sc);
    });
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(
        e as unknown as {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: string }>;
        },
      );
    };
    const onInstalled = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      active = false;
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const needsActivation = Boolean(userToken && userProfile);
  const onActivatedRef = React.useRef(onActivated);
  onActivatedRef.current = onActivated;

  // Poll server while waiting on Step 3 ("Activate your license") so if Admin clicks Activate User, it unlocks automatically
  useEffect(() => {
    if (!needsActivation || !userToken || !userProfile) return;
    let active = true;
    const check = async () => {
      const verify = await apiUserVerifyMe({
        token: userToken,
        deviceId,
        cachedUser: userProfile,
        cachedActivation: null,
      });
      if (!active) return;
      if (verify.ok && verify.user && verify.activation) {
        onActivatedRef.current({ user: verify.user, activation: verify.activation });
      }
    };
    const timer = window.setInterval(check, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [needsActivation, userToken, userProfile, deviceId]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      const cleanDev = deviceName.trim() || 'Android Phone';
      onUpdateDeviceName(cleanDev);

      const result =
        mode === 'register'
          ? await apiUserRegister({
              email: email.trim(),
              fullName: fullName.trim(),
              phone: phone.trim(),
              password,
              deviceId,
              deviceName: cleanDev,
            })
          : await apiUserLogin({
              email: email.trim(),
              password,
              deviceId,
              deviceName: cleanDev,
            });

      if (!result.ok || !result.token || !result.user) {
        setError(result.error || 'Authentication failed.');
        return;
      }

      if (mode === 'register') {
        setProfileSavedToast(true);
        setShowSupport(true);
        window.setTimeout(() => setProfileSavedToast(false), 4000);
      }

      setPassword('');
      setConfirmPassword('');
      onAuthenticated({
        token: result.token,
        user: result.user,
        activated: Boolean(result.activated),
        activation: result.activation ?? null,
        activationReason: result.activationReason ?? null,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userToken) return;
    setBusy(true);
    setError(null);
    try {
      const cleanDev = deviceName.trim() || 'Android Phone';
      const result = await apiUserActivateKey({
        token: userToken,
        keyCode: keyCode.trim().toUpperCase(),
        deviceId,
        deviceName: cleanDev,
        userEmail: userProfile?.email ?? email.trim(),
      });
      if (!result.ok || !result.user || !result.activation) {
        setError(result.error || 'Could not activate license.');
        return;
      }
      onActivated({ token: result.token, user: result.user, activation: result.activation });
    } finally {
      setBusy(false);
    }
  };

  const handlePasteLicense = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          setKeyCode(text.trim().toUpperCase());
          setError(null);
        }
      }
    } catch {
      // Clipboard access denied; user can paste directly into input
    }
  };

  const contactName = (userProfile?.fullName || fullName).trim();
  const contactEmail = (userProfile?.email || email).trim();
  const contactPhone = (userProfile?.phone || phone).trim();
  const requestCode = contactEmail
    ? encodeCustomerRequestCode({
        fullName: contactName,
        email: contactEmail,
        phone: contactPhone,
        deviceId,
        deviceName: (deviceName || 'Android Phone').trim(),
      })
    : '';
  const contactMessage = [
    'Salaan Admin, waxaan iska diiwaangeliyay Nuuge. Fadlan ii active garee license-ka:',
    contactName ? `Magac: ${contactName}` : null,
    contactEmail ? `Email: ${contactEmail}` : null,
    contactPhone ? `Tel: ${contactPhone}` : null,
    `Phone: ${(deviceName || 'Android Phone').trim()}`,
    requestCode || null,
  ]
    .filter(Boolean)
    .join('\n');

  const waHref =
    support.whatsapp.length >= 7
      ? `https://wa.me/${support.whatsapp}?text=${encodeURIComponent(contactMessage)}`
      : `https://wa.me/?text=${encodeURIComponent(contactMessage)}`;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col justify-between p-5 sm:p-6">
      <div className="max-w-md w-full mx-auto flex items-center justify-between pt-2 gap-2">
        <div className="flex items-center gap-2.5">
          <NuugeLogo size={32} />
          <div className="leading-none">
            <span className="font-display text-lg font-bold tracking-tight block">Nuuge</span>
            <span className="text-[10px] font-semibold tracking-widest uppercase text-[var(--accent-primary)]">
              System
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {needsActivation && (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Toggle theme"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <div className="max-w-md w-full mx-auto my-8 space-y-6">
        {isIOSDevice ? (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-6 sm:p-8 space-y-3 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[var(--danger-tint)] text-[var(--danger)] flex items-center justify-center mx-auto">
              <Smartphone className="w-6 h-6" />
            </div>
            <h1 className="font-display text-xl font-bold">Android Only</h1>
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              Nuuge waxaa loogu talagalay taleefannada <strong>Android</strong> oo keliya. Fadlan ku fur taleefan Android ah.
            </p>
          </div>
        ) : !needsActivation ? (
          <div className="space-y-6">
            {!isStandaloneOrNative && !appInstalled && (support.apkUrl || installPrompt || mode === 'register') && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] flex items-center justify-center shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-bold text-[var(--text-primary)]">
                      Install / Download Nuuge App
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      Ku shub app-ka mobaylkaaga ka dibna buuxi diiwaangelinta hoose si xogtaadu ugu dhacdo Admin-ka.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {support.apkUrl && (
                    <a
                      href={support.apkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-bold hover:bg-[var(--accent-hover)] transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Android APK
                    </a>
                  )}
                  {installPrompt && (
                    <button
                      type="button"
                      onClick={async () => {
                        await installPrompt.prompt();
                        await installPrompt.userChoice;
                        setInstallPrompt(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--accent-tint)] text-[var(--accent-tint-fg)] text-xs font-bold hover:opacity-90 transition-opacity"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      Install on Phone
                    </button>
                  )}
                  {!support.apkUrl && !installPrompt && (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Chrome: Taabo <strong>⋮</strong> → <strong>Install app / Add to Home screen</strong>
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h1 className="font-display text-3xl font-extrabold tracking-tight">
                {mode === 'login' ? 'Welcome back' : 'Create your account'}
              </h1>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                {mode === 'login'
                  ? 'Use the email and password you signed up with.'
                  : 'Buuxi xogtaada si ay toos ugu dhacdo Admin-ka, ka dibna laguu furo Active Key.'}
              </p>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <div className="relative">
                  <User className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    autoFocus
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setError(null);
                    }}
                    placeholder="Full name"
                    className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
              )}

              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoFocus={mode === 'login'}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  placeholder="Email"
                  className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              {mode === 'register' && (
                <div className="relative">
                  <Phone className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setError(null);
                    }}
                    placeholder="Phone"
                    className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm font-mono-tabular text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
              )}

              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError(null);
                  }}
                  placeholder="Password"
                  className="w-full pl-11 pr-11 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {mode === 'register' && (
                <div className="relative">
                  <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder="Confirm password"
                    className="w-full pl-11 pr-11 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[var(--danger-tint)] text-[var(--danger)] text-xs font-medium leading-relaxed">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-bold hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors mt-1"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>

            <div className="text-center text-sm text-[var(--text-muted)]">
              {mode === 'login' ? (
                <>
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className="font-semibold text-[var(--accent-primary)] hover:underline underline-offset-4"
                  >
                    Create one
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className="font-semibold text-[var(--accent-primary)] hover:underline underline-offset-4"
                  >
                    Sign in
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-2">
              <h1 className="font-display text-3xl font-extrabold tracking-tight">
                Activate your license
              </h1>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                Xogtaada waa la diray Admin-ka. Geli Active Key-ga uu Admin-ku kuu soo diro, ama sug inta uu toos kuugu furayo.
              </p>
            </div>

            <form onSubmit={handleActivateSubmit} className="space-y-4">
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoFocus
                  value={keyCode}
                  onChange={(e) => {
                    setKeyCode(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  placeholder="License key"
                  className="w-full pl-11 pr-16 py-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm font-semibold font-mono-tabular tracking-wider text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <button
                  type="button"
                  onClick={handlePasteLicense}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[var(--accent-primary)] hover:opacity-80"
                >
                  Paste
                </button>
              </div>

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[var(--danger-tint)] text-[var(--danger)] text-xs font-medium leading-relaxed">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !keyCode.trim()}
                className="w-full py-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-bold hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
              >
                {busy ? 'Activating...' : 'Activate'}
              </button>
            </form>

            <div className="text-center text-sm text-[var(--text-muted)]">
              Need a key?{' '}
              <button
                type="button"
                onClick={() => {
                  const next = !showSupport;
                  setShowSupport(next);
                  if (next) {
                    void apiGetSupportContact().then((sc) => setSupport(sc));
                  }
                }}
                className="font-semibold text-[var(--accent-primary)] hover:underline underline-offset-4"
              >
                Contact support
              </button>
            </div>

            {showSupport && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Signed in as {userProfile?.email}
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {support.whatsapp.length >= 7
                    ? 'Ku dir fariintan WhatsApp-ka Admin-ka si uu markiiba kuu soo diro Active Key-gaaga.'
                    : 'Ku dir fariintan WhatsApp-ka Admin-kaaga (dooro chat-ka Admin-ka) si uu kuugu soo diro Active Key-gaaga.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)] transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    {support.whatsapp.length >= 7
                      ? `Send WhatsApp (+${support.whatsapp})`
                      : 'Send via WhatsApp'}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(contactMessage).catch(() => {});
                      setCopiedRequest(true);
                      window.setTimeout(() => setCopiedRequest(false), 2000);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[var(--bg-muted)] text-[var(--text-primary)] text-xs font-semibold hover:bg-[var(--border-hairline)] transition-colors"
                  >
                    {copiedRequest ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Request
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {profileSavedToast && (
              <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-lg text-xs font-semibold text-[var(--text-primary)]">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span>Profile saved</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="max-w-md w-full mx-auto flex items-center justify-between text-xs text-[var(--text-muted)] pb-2">
        <span>Nuuge · 100 buys/SIM</span>
        <button
          type="button"
          onClick={onOpenAdminPortal}
          className="hover:text-[var(--text-primary)] underline-offset-4 hover:underline transition-colors"
        >
          Admin
        </button>
      </div>
    </div>
  );
};
