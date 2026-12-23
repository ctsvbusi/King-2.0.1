import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Clock,
  Crown,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  MailCheck,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import type { ActionResult } from '../hooks/usePlatformStore';
import type { UserAccount } from '../types';
import { SecurityHoneypot, useFormSecurityChallenge } from './SecurityHoneypot';
import { OtpCodeInput } from './OtpCodeInput';
import { TurnstileWidget, isTurnstileSiteKeyConfigured } from './TurnstileWidget';
import {
  fetchAuthStatus,
  fetchOtpStatus,
  serverForgotPassword,
  serverOtpRequestGuard,
  serverOtpVerify,
  type OtpPurpose,
  type ServerAuthStatus,
} from '../utils/buildApi';
import {
  consumeSupabaseUrlAuthError,
  resendSupabaseVerificationEmail,
  sendSupabasePasswordReset,
  setSupabaseRecoveryPending,
  setSupabaseRememberMode,
  setSupabaseSessionTokens,
  signOutSupabaseClient,
  signUpWithSupabaseEmail,
  subscribeSupabaseAuthChanges,
  updateSupabasePassword,
} from '../utils/supabaseClient';

const REMEMBER_EMAIL_KEY = 'ky_remember_email';

type AuthMode = 'login' | 'register' | 'forgot' | 'verify_otp' | 'reset_password' | 'admin_setup';

function maskEmailAddress(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0) return clean || 'votre adresse e-mail';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function evaluatePasswordStrength(pw: string): {
  score: number;
  label: string;
  barColor: string;
  textColor: string;
  criteria: Array<{ label: string; met: boolean }>;
} {
  const criteria = [
    { label: '8 caractères minimum', met: pw.length >= 8 },
    { label: 'Une lettre majuscule', met: /[A-Z]/.test(pw) },
    { label: 'Un chiffre', met: /\d/.test(pw) },
    { label: 'Un caractère spécial', met: /[^A-Za-z0-9]/.test(pw) },
  ];
  const score = criteria.filter((c) => c.met).length;
  if (!pw) {
    return { score: 0, label: 'À définir', barColor: 'bg-white/15', textColor: 'text-[#9CA8A1]', criteria };
  }
  if (score <= 1) {
    return { score, label: 'Faible', barColor: 'bg-[#F87171]', textColor: 'text-[#FCA5A5]', criteria };
  }
  if (score === 2) {
    return { score, label: 'Moyen', barColor: 'bg-[#FBBF24]', textColor: 'text-[#FDE68A]', criteria };
  }
  if (score === 3) {
    return { score, label: 'Fort', barColor: 'bg-[#4ADE80]', textColor: 'text-[#86EFAC]', criteria };
  }
  return { score, label: 'Très fort', barColor: 'bg-[#22F766]', textColor: 'text-[#22F766]', criteria };
}

interface AuthScreenProps {
  onClose?: () => void;
  onLogin: (
    email: string,
    password: string,
    rememberMe?: boolean,
  ) => Promise<ActionResult<UserAccount>>;
  onGoogleLogin?: () => Promise<ActionResult<UserAccount>>;
  onDemoLogin?: (role: 'client' | 'admin') => Promise<ActionResult<UserAccount>>;
  onAdminClaim?: (input: { name: string; email: string; password: string }) => Promise<ActionResult<UserAccount>>;
  onResendVerification?: (input: {
    email: string;
    password?: string;
    website_url_hp?: string;
    challengeToken?: string | null;
    turnstileToken?: string | null;
  }) => Promise<ActionResult<{ alreadyVerified?: boolean; retryAfterSeconds?: number; cooldownSeconds?: number; expiresInSeconds?: number }>>;
  onSuccess: (user: UserAccount) => void;
  contextMessage?: string;
  initialMode?: 'login' | 'register';
}

function KySlashMark({ className = 'w-28 h-20' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 180 112"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="kyNeonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#5BFF92" />
          <stop offset="50%" stopColor="#1BF562" />
          <stop offset="100%" stopColor="#0BB847" />
        </linearGradient>
        <filter id="kySoftGlow" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g filter="url(#kySoftGlow)">
        {/* Dynamic slanted K */}
        <path
          d="M28 14H48L43 44L72 14H96L61 48L84 82H60L45 58L39 64L36 82H16L28 14Z"
          fill="url(#kyNeonGrad)"
        />
        {/* Dynamic slanted Y */}
        <path
          d="M96 14H118L127 42L149 14H172L133 60L129 82H109L113 60L96 14Z"
          fill="url(#kyNeonGrad)"
        />
        {/* Signature emerald underline swoosh */}
        <path
          d="M14 102C48 84 96 76 144 82C116 86 78 90 42 104C32 108 20 107 14 102Z"
          fill="url(#kyNeonGrad)"
        />
      </g>
    </svg>
  );
}

function AuthBackdropRibbons() {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
      {/* Upper ambient glow behind mascot */}
      <div
        className="absolute -top-24 right-[-10%] w-[520px] h-[520px] lg:right-auto lg:left-[12%] lg:w-[760px] lg:h-[760px] rounded-full opacity-55"
        style={{
          background:
            'radial-gradient(circle, rgba(24,255,98,0.34) 0%, rgba(12,130,52,0.14) 42%, rgba(3,6,4,0) 72%)',
        }}
      />
      {/* Top-left subtle dark emerald curve */}
      <svg
        viewBox="0 0 800 500"
        fill="none"
        className="absolute -top-10 -left-16 w-[560px] lg:w-[820px] opacity-85"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="ribbonTopLeft" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#09150C" />
            <stop offset="55%" stopColor="#125525" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#26FF6B" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="ribbonEdgeGlow" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#19FF64" stopOpacity="0" />
            <stop offset="48%" stopColor="#2DFF70" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#19FF64" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M-60 -20C90 30 220 120 350 280C220 210 100 185 -60 220V-20Z"
          fill="url(#ribbonTopLeft)"
        />
        <path
          d="M-40 280C120 210 245 110 340 -20"
          stroke="url(#ribbonEdgeGlow)"
          strokeWidth="3"
        />
        <path
          d="M-20 320C140 245 270 135 385 -10"
          stroke="url(#ribbonEdgeGlow)"
          strokeWidth="1.5"
          opacity="0.55"
        />
      </svg>

      {/* Bottom luminous green wave ribbons */}
      <svg
        viewBox="0 0 1200 220"
        fill="none"
        className="absolute bottom-0 left-0 right-0 w-full h-[140px] lg:h-[190px] opacity-90"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="bottomWaveLeft" x1="0%" y1="100%" x2="60%" y2="0%">
            <stop offset="0%" stopColor="#1FFF66" stopOpacity="0.9" />
            <stop offset="45%" stopColor="#0E8B36" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#030604" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="bottomWaveRight" x1="100%" y1="100%" x2="40%" y2="0%">
            <stop offset="0%" stopColor="#1BFF63" stopOpacity="0.82" />
            <stop offset="50%" stopColor="#0B7D2F" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#030604" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0 155C140 120 240 190 420 220H0V155Z"
          fill="url(#bottomWaveLeft)"
        />
        <path
          d="M0 175C165 135 300 205 520 220H0V175Z"
          stroke="#2CFF72"
          strokeWidth="1.5"
          strokeOpacity="0.45"
        />
        <path
          d="M1200 135C1050 135 940 195 760 220H1200V135Z"
          fill="url(#bottomWaveRight)"
        />
        <path
          d="M1200 160C1030 155 890 210 700 220H1200V160Z"
          stroke="#2CFF72"
          strokeWidth="1.5"
          strokeOpacity="0.4"
        />
      </svg>
    </div>
  );
}

export function AuthScreen({
  onLogin,
  onDemoLogin,
  onAdminClaim,
  onResendVerification,
  onSuccess,
  contextMessage,
  initialMode = 'login',
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [otpPurpose, setOtpPurpose] = useState<OtpPurpose>('signup');
  const [otpCode, setOtpCode] = useState('');
  const [otpExpiresIn, setOtpExpiresIn] = useState(0);
  const [otpRemainingAttempts, setOtpRemainingAttempts] = useState(5);
  const [otpRemainingSends, setOtpRemainingSends] = useState<number | null>(null);
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [email, setEmail] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [rememberMe, setRememberMe] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return Boolean(window.localStorage.getItem(REMEMBER_EMAIL_KEY));
    } catch {
      return false;
    }
  });
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);
  const [mascotFailed, setMascotFailed] = useState(false);

  const showTurnstile =
    Boolean(authStatus?.turnstileEnabled) && isTurnstileSiteKeyConfigured() && captchaRequired;
  const passwordStrength = evaluatePasswordStrength(password);

  useEffect(() => {
    if (resendCooldown <= 0 && otpExpiresIn <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      setOtpExpiresIn((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown > 0, otpExpiresIn > 0]);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthStatus().then((status) => {
      if (!cancelled) {
        setAuthStatus(status);
        if (status.adminSetupRequired && onAdminClaim) {
          setMode('admin_setup');
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [onAdminClaim]);

  // Sync cooldown/expiry from persistent server store when entering OTP view or changing email
  useEffect(() => {
    if (mode !== 'verify_otp') return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) return;
    let cancelled = false;
    void fetchOtpStatus(cleanEmail, otpPurpose).then((status) => {
      if (cancelled || !status) return;
      setResendCooldown(status.cooldownSeconds);
      setOtpExpiresIn(status.expiresInSeconds);
      setOtpRemainingSends(status.remainingSends);
      setOtpRemainingAttempts(status.remainingAttempts);
      if (status.captchaRequired) setCaptchaRequired(true);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, otpPurpose, email]);

  useEffect(() => {
    const urlError = consumeSupabaseUrlAuthError();
    if (urlError) {
      setError(urlError);
    }
    const unsubscribe = subscribeSupabaseAuthChanges((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setSupabaseRecoveryPending(true);
        setError(null);
        setPassword('');
        setConfirmPassword('');
        setMode('reset_password');
      }
    });
    return unsubscribe;
  }, []);

  const formGuard = useFormSecurityChallenge(
    mode === 'register' || mode === 'forgot' || mode === 'verify_otp',
  );

  const switchMode = (nextMode: AuthMode, nextPurpose?: OtpPurpose) => {
    setError(null);
    setForgotMessage(null);
    if (nextMode !== 'verify_otp') {
      setVerifyInfo(null);
      setOtpCode('');
    }
    if (nextMode === 'login') {
      setSupabaseRecoveryPending(false);
    }
    if (nextPurpose) {
      setOtpPurpose(nextPurpose);
    }
    setTurnstileToken(null);
    setTurnstileResetKey((k) => k + 1);
    setMode(nextMode);
    formGuard.setHoneypotValue('');
    if (nextMode === 'register' || nextMode === 'forgot' || nextMode === 'verify_otp') {
      void formGuard.refreshChallenge();
    }
    if (nextMode === 'admin_setup' || nextMode === 'reset_password' || nextMode === 'register') {
      setPassword('');
      setConfirmPassword('');
    }
  };

  const handleResendOtp = async () => {
    if (submitting || resendCooldown > 0) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Adresse e-mail manquante.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (otpPurpose === 'signup' && onResendVerification) {
        const res = await onResendVerification({
          email: cleanEmail,
          password,
          website_url_hp: formGuard.honeypotValue,
          challengeToken: formGuard.challengeToken,
          turnstileToken,
        });
        void formGuard.refreshChallenge();
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        if (!res.ok) {
          if (res.data?.retryAfterSeconds) {
            setResendCooldown(res.data.retryAfterSeconds);
          }
          setError(res.error || 'Impossible de renvoyer le code.');
          return;
        }
        setVerifyInfo(
          res.message || 'Un nouveau code de vérification à 6 chiffres vient d’être envoyé.',
        );
        setOtpCode('');
        setOtpRemainingAttempts(authStatus?.otpPolicy?.maxVerifyAttempts ?? 5);
        setResendCooldown(res.data?.alreadyVerified ? 0 : (res.data?.cooldownSeconds ?? 60));
        if (res.data?.expiresInSeconds) {
          setOtpExpiresIn(res.data.expiresInSeconds);
        }
        return;
      }

      const guard = await serverOtpRequestGuard({
        email: cleanEmail,
        purpose: otpPurpose,
        website_url_hp: formGuard.honeypotValue,
        challengeToken: formGuard.challengeToken,
        turnstileToken,
      });
      void formGuard.refreshChallenge();
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
      if (!guard.ok) {
        if (guard.retryAfterSeconds) setResendCooldown(guard.retryAfterSeconds);
        if (guard.captchaRequired) setCaptchaRequired(true);
        setError(guard.error);
        return;
      }
      if (otpPurpose === 'recovery') {
        const sbReset = await sendSupabasePasswordReset(cleanEmail);
        if (!sbReset.ok && sbReset.error) {
          setError(sbReset.error);
          return;
        }
      } else {
        const sbResend = await resendSupabaseVerificationEmail(cleanEmail);
        if (!sbResend.ok) {
          setError(sbResend.error);
          return;
        }
      }
      setVerifyInfo(guard.message);
      setOtpCode('');
      setOtpRemainingAttempts(authStatus?.otpPolicy?.maxVerifyAttempts ?? 5);
      setResendCooldown(guard.cooldownSeconds);
      setOtpExpiresIn(guard.expiresInSeconds);
      setOtpRemainingSends(guard.remainingSends);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (codeOverride?: string) => {
    const cleanCode = (codeOverride ?? otpCode).replace(/\D/g, '');
    if (submitting) return;
    if (cleanCode.length !== 6) {
      setError('Code incorrect. Vérifiez votre saisie.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Adresse e-mail manquante.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const verify = await serverOtpVerify({
        email: cleanEmail,
        purpose: otpPurpose,
        code: cleanCode,
      });
      if (!verify.ok) {
        if (typeof verify.remainingAttempts === 'number') {
          setOtpRemainingAttempts(verify.remainingAttempts);
        }
        if (verify.code === 'OTP_LOCKED') {
          setOtpCode('');
        }
        if (verify.code === 'OTP_EXPIRED') {
          setOtpExpiresIn(0);
        }
        setError(verify.error);
        return;
      }

      // Success!
      if (otpPurpose === 'recovery') {
        if (verify.accessToken && verify.refreshToken) {
          setSupabaseRecoveryPending(true);
          const sessRes = await setSupabaseSessionTokens({
            accessToken: verify.accessToken,
            refreshToken: verify.refreshToken,
          });
          if (!sessRes.ok) {
            setSupabaseRecoveryPending(false);
            setError(sessRes.error || 'Session de récupération invalide. Veuillez recommencer.');
            return;
          }
          setOtpCode('');
          setPassword('');
          setConfirmPassword('');
          setForgotMessage('Vérification réussie.');
          setMode('reset_password');
          return;
        }
        setForgotMessage('Vérification réussie. Vous pouvez définir votre nouveau mot de passe.');
        setMode('reset_password');
        return;
      }

      // Signup verification success
      setOtpCode('');
      setSupabaseRecoveryPending(false);
      setSupabaseRememberMode(rememberMe);
      if (verify.accessToken && verify.refreshToken) {
        const sessRes = await setSupabaseSessionTokens({
          accessToken: verify.accessToken,
          refreshToken: verify.refreshToken,
        });
        if (sessRes.ok) {
          setVerifyInfo('Vérification réussie.');
          return;
        }
      }
      setForgotMessage('Vérification réussie. Vous pouvez maintenant vous connecter.');
      setMode('login');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setForgotMessage(null);

    if (mode === 'verify_otp') {
      await handleVerifyOtp();
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'admin_setup' && onAdminClaim) {
        const res = await onAdminClaim({ name: name.trim() || 'Administrateur', email, password });
        if (!res.ok || !res.data) {
          setError(res.error || 'Configuration administrateur impossible.');
          return;
        }
        onSuccess(res.data);
        return;
      }

      if (mode === 'reset_password') {
        if (password.length < 8) {
          setError('Le nouveau mot de passe doit contenir au moins 8 caractères.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Les deux mots de passe ne correspondent pas.');
          return;
        }
        const upd = await updateSupabasePassword(password);
        if (!upd.ok) {
          setError(upd.error);
          return;
        }
        // Revoke other active sessions after a password reset for safety
        await signOutSupabaseClient('global');
        setSupabaseRecoveryPending(false);
        setPassword('');
        setConfirmPassword('');
        setForgotMessage(
          'Votre mot de passe a été mis à jour. Les autres sessions ont été fermées. Vous pouvez maintenant vous connecter.',
        );
        setMode('login');
        return;
      }

      if (mode === 'register') {
        const cleanLastName = lastName.trim();
        const cleanFirstName = firstName.trim();
        const cleanName = `${cleanFirstName} ${cleanLastName}`.trim();
        const compactPhone = phone.replace(/[\s().-]/g, '');
        const cleanEmail = email.trim().toLowerCase();
        if (cleanLastName.length < 2) {
          setError('Veuillez saisir votre nom (2 caractères minimum).');
          return;
        }
        if (cleanFirstName.length < 2) {
          setError('Veuillez saisir votre prénom (2 caractères minimum).');
          return;
        }
        if (!/^\+?[0-9]{8,15}$/.test(compactPhone)) {
          setError('Veuillez saisir un numéro de téléphone valide (8 à 15 chiffres).');
          return;
        }
        if (!cleanEmail || !cleanEmail.includes('@')) {
          setError('Veuillez saisir une adresse e-mail valide.');
          return;
        }
        if (password.length < 8) {
          setError('Le mot de passe doit contenir au moins 8 caractères.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Les deux mots de passe ne correspondent pas.');
          return;
        }
        const guard = await serverOtpRequestGuard({
          email: cleanEmail,
          purpose: 'signup',
          website_url_hp: formGuard.honeypotValue,
          challengeToken: formGuard.challengeToken,
          turnstileToken,
        });
        void formGuard.refreshChallenge();
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        if (!guard.ok) {
          if (guard.captchaRequired) setCaptchaRequired(true);
          if (guard.retryAfterSeconds) setResendCooldown(guard.retryAfterSeconds);
          setError(guard.error || 'Demande d’inscription impossible pour le moment.');
          return;
        }
        const sbSignUp = await signUpWithSupabaseEmail({
          name: cleanName,
          firstName: cleanFirstName,
          lastName: cleanLastName,
          phone: compactPhone,
          email: cleanEmail,
          password,
        });
        if (!sbSignUp.ok) {
          setError(sbSignUp.error);
          return;
        }
        setPassword('');
        setConfirmPassword('');
        setLastName('');
        setFirstName('');
        setPhone('');
        if (sbSignUp.requiresEmailVerification) {
          setVerifyInfo(
            'Compte créé ! Nous avons envoyé un code de vérification à 6 chiffres à votre adresse e-mail.',
          );
          setOtpPurpose('signup');
          setOtpCode('');
          setOtpRemainingAttempts(authStatus?.otpPolicy?.maxVerifyAttempts ?? 5);
          setResendCooldown(guard.cooldownSeconds);
          setOtpExpiresIn(guard.expiresInSeconds);
          setOtpRemainingSends(guard.remainingSends);
          setMode('verify_otp');
          return;
        }
        setForgotMessage('Votre compte a été créé. Vous pouvez maintenant vous connecter.');
        setMode('login');
        return;
      }

      if (mode === 'forgot') {
        const cleanEmail = email.trim().toLowerCase();
        if (!cleanEmail) {
          setError('Veuillez saisir votre adresse e-mail.');
          return;
        }
        const res = await serverForgotPassword({
          email: cleanEmail,
          website_url_hp: formGuard.honeypotValue,
          challengeToken: formGuard.challengeToken,
          turnstileToken,
        });
        void formGuard.refreshChallenge();
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        if (!res.ok) {
          if (res.captchaRequired) setCaptchaRequired(true);
          if (res.retryAfterSeconds) setResendCooldown(res.retryAfterSeconds);
          setError(res.error || 'Demande impossible.');
          return;
        }
        const sbReset = await sendSupabasePasswordReset(cleanEmail);
        if (!sbReset.ok && sbReset.error) {
          setError(sbReset.error);
          return;
        }
        setVerifyInfo(
          res.message ||
            'Si un compte est associé à cette adresse e-mail, un code de vérification à 6 chiffres a été envoyé.',
        );
        setOtpPurpose('recovery');
        setOtpCode('');
        setOtpRemainingAttempts(authStatus?.otpPolicy?.maxVerifyAttempts ?? 5);
        setResendCooldown(res.cooldownSeconds ?? 60);
        setOtpExpiresIn(res.expiresInSeconds ?? 300);
        setOtpRemainingSends(typeof res.remainingSends === 'number' ? res.remainingSends : null);
        setMode('verify_otp');
        return;
      }

      if (mode === 'login') {
        const res = await onLogin(email, password, rememberMe);
        if (!res.ok || !res.data) {
          if (res.code === 'EMAIL_NOT_VERIFIED') {
            setVerifyInfo(
              res.error ||
                'Nous avons envoyé un code à votre adresse e-mail pour activer votre accès.',
            );
            setOtpPurpose('signup');
            setOtpCode('');
            setError(null);
            setMode('verify_otp');
            return;
          }
          setError(res.error || 'Connexion impossible.');
          return;
        }
        try {
          if (rememberMe && email.trim()) {
            window.localStorage.setItem(REMEMBER_EMAIL_KEY, email.trim().toLowerCase());
          } else {
            window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
          }
        } catch {
          // ignore storage errors
        }
        onSuccess(res.data);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const quickDemoLogin = async (role: 'client' | 'admin') => {
    if (submitting || !onDemoLogin) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await onDemoLogin(role);
      if (!res.ok || !res.data) {
        setError(res.error || 'Connexion démo impossible.');
        return;
      }
      onSuccess(res.data);
    } finally {
      setSubmitting(false);
    }
  };

  const titleText =
    mode === 'login'
      ? 'Connexion'
      : mode === 'register'
        ? 'Créer un compte'
        : mode === 'verify_otp'
          ? 'Vérification de votre adresse e-mail'
          : mode === 'reset_password'
            ? 'Nouveau mot de passe'
            : mode === 'admin_setup'
              ? 'Admin initial'
              : 'Mot de passe oublié ?';

  const subtitleText =
    contextMessage ||
    (mode === 'login'
      ? 'Connectez-vous pour accéder à votre profil.'
      : mode === 'register'
        ? 'Rejoignez la plateforme en quelques secondes avec vérification e-mail sécurisée.'
        : mode === 'verify_otp'
          ? 'Nous avons envoyé un code à votre adresse e-mail.'
          : mode === 'reset_password'
            ? 'Choisissez un nouveau mot de passe sécurisé pour protéger votre compte.'
            : mode === 'admin_setup'
              ? 'Définissez le compte administrateur initial (10 caractères min.).'
              : 'Indiquez votre adresse e-mail pour recevoir un code de vérification à 6 chiffres.');

  return (
    <div className="fixed inset-0 z-50 w-full h-[100dvh] overflow-y-auto bg-[#030604] text-white animate-ky-in">
      <AuthBackdropRibbons />

      <div className="relative z-10 min-h-[100dvh] w-full flex flex-col justify-center px-4 sm:px-6 lg:px-12 py-6">
        {/* Main Responsive Content */}
        <main className="w-full max-w-[440px] lg:max-w-[1080px] mx-auto my-auto flex flex-col lg:grid lg:grid-cols-12 lg:items-center lg:gap-12 pt-1 pb-4">
          {/* Hero Section (Mascot + KY Mark + Title) */}
          <div className="relative lg:col-span-6 flex flex-col justify-end lg:justify-center">
            {/* Mobile Hero Composition (matches reference screenshot closely) */}
            <div className="relative flex items-end justify-between min-h-[225px] sm:min-h-[260px] lg:hidden overflow-visible -mb-2 px-1">
              <div className="relative z-10 max-w-[58%] pb-5 space-y-2.5">
                <div className="flex justify-end -mr-8 -mb-1 pointer-events-none">
                  <KySlashMark className="w-24 h-16 sm:w-28 sm:h-20" />
                </div>
                <h1 className="font-display font-extrabold text-[2.15rem] sm:text-[2.4rem] leading-[1.05] tracking-tight text-white [text-wrap:balance]">
                  {titleText}
                </h1>
                <p className="text-[13px] sm:text-sm text-[#D6DFDA] leading-snug max-w-[215px]">
                  {subtitleText}
                </p>
                <div className="ky-auth-bar-glow h-[3.5px] w-14 rounded-full mt-3" />
              </div>

              {!mascotFailed ? (
                <div className="pointer-events-none select-none absolute -right-4 sm:-right-2 bottom-0 w-[60%] max-w-[260px] aspect-[486/532]">
                  <img
                    src="/assets/ky-auth-mascot.png"
                    alt="Mascotte King Yvan"
                    referrerPolicy="no-referrer"
                    onError={() => setMascotFailed(true)}
                    className="w-full h-full object-cover object-top ky-auth-mascot-mask drop-shadow-[0_0_24px_rgba(24,255,98,0.28)]"
                  />
                </div>
              ) : (
                <div className="pointer-events-none w-36 h-36 rounded-full bg-[#0C2613] border border-[#24F56A]/35 mb-4" />
              )}
            </div>

            {/* Desktop Hero Composition */}
            <div className="hidden lg:flex flex-col items-start gap-6 relative">
              <div className="relative w-full max-w-[520px] flex items-end gap-4">
                <div className="relative z-10 flex-1 space-y-4 pb-4">
                  <KySlashMark className="w-40 h-24 -ml-2" />
                  <h1 className="font-display font-extrabold text-[3.35rem] leading-[1.04] tracking-tight text-white [text-wrap:balance]">
                    {titleText}
                  </h1>
                  <p className="text-base text-[#C9D6CE] leading-relaxed max-w-sm">
                    {subtitleText}
                  </p>
                  <div className="ky-auth-bar-glow h-1 w-20 rounded-full mt-4" />
                </div>

                {!mascotFailed && (
                  <div className="pointer-events-none select-none w-[295px] xl:w-[335px] shrink-0 aspect-[486/532] -ml-10">
                    <img
                      src="/assets/ky-auth-mascot.png"
                      alt="Mascotte King Yvan"
                      referrerPolicy="no-referrer"
                      onError={() => setMascotFailed(true)}
                      className="w-full h-full object-cover object-top ky-auth-mascot-mask drop-shadow-[0_0_32px_rgba(24,255,98,0.3)]"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center gap-4 pt-2">
                <span className="ky-auth-bar-glow h-[3px] w-10 rounded-full" aria-hidden="true" />
                <div className="flex items-center gap-3 text-sm font-medium text-[#EBF2EE] tracking-wide">
                  <span>Achetez</span>
                  <span aria-hidden="true" className="text-[#24F56A]">
                    ·
                  </span>
                  <span>Vendez</span>
                  <span aria-hidden="true" className="text-[#24F56A]">
                    ·
                  </span>
                  <span>Échangez</span>
                </div>
                <span className="ky-auth-bar-glow h-[3px] w-10 rounded-full" aria-hidden="true" />
              </div>
            </div>
          </div>

          {/* Neon Emerald Glassmorphic Form Card */}
          <div className="relative z-20 lg:col-span-6 w-full lg:max-w-[450px] lg:ml-auto">
            <div className="ky-auth-card rounded-[28px] p-5 sm:p-7 space-y-5">
              {(mode === 'login' || mode === 'register') && (
                <div
                  className="grid grid-cols-2 gap-1.5 rounded-[18px] bg-[#0B120E]/90 border border-white/12 p-1"
                  role="tablist"
                  aria-label="Mode d’authentification"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    onClick={() => switchMode('login')}
                    className={`min-h-[42px] rounded-[14px] text-xs sm:text-sm font-display font-bold transition-all cursor-pointer ${
                      mode === 'login'
                        ? 'bg-[#20D65A] text-[#041108] shadow-[0_0_16px_rgba(32,214,90,0.3)]'
                        : 'text-[#B7C4BC] hover:text-white'
                    }`}
                  >
                    Connexion
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => switchMode('register')}
                    className={`min-h-[42px] rounded-[14px] text-xs sm:text-sm font-display font-bold transition-all cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[#20D65A] text-[#041108] shadow-[0_0_16px_rgba(32,214,90,0.3)]'
                        : 'text-[#B7C4BC] hover:text-white'
                    }`}
                  >
                    Créer un compte
                  </button>
                </div>
              )}

              {mode === 'verify_otp' ? (
                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                  <div className="flex items-start gap-3 rounded-2xl bg-[#0D2B17]/90 border border-[#20F264]/40 px-4 py-3.5">
                    <MailCheck className="w-5 h-5 text-[#24F56A] shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs sm:text-[13px] text-[#D7F5DF] leading-relaxed">
                      <p className="font-semibold text-white">
                        {verifyInfo || 'Nous avons envoyé un code à votre adresse e-mail.'}
                      </p>
                      <p className="text-[#B8D7C2]">
                        Destinataire :{' '}
                        <span className="font-semibold text-white">{maskEmailAddress(email)}</span>
                      </p>
                    </div>
                  </div>

                  <SecurityHoneypot
                    value={formGuard.honeypotValue}
                    onChange={formGuard.setHoneypotValue}
                  />

                  <div className="space-y-2.5">
                    <OtpCodeInput
                      value={otpCode}
                      onChange={(next) => {
                        setOtpCode(next);
                        if (error) setError(null);
                      }}
                      disabled={submitting}
                      invalid={Boolean(error)}
                      onComplete={(completeCode) => {
                        void handleVerifyOtp(completeCode);
                      }}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] sm:text-xs text-[#A8B7AE]">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#24F56A]" />
                        {otpExpiresIn > 0
                          ? `Code valable : ${formatMmSs(otpExpiresIn)}`
                          : 'Code expiré ou en attente'}
                      </span>
                      {otpRemainingAttempts < 5 && (
                        <span className={otpRemainingAttempts <= 1 ? 'text-[#FCA5A5] font-semibold' : 'text-[#FDE68A]'}>
                          {otpRemainingAttempts > 0
                            ? `${otpRemainingAttempts} tentative(s) restante(s)`
                            : 'Code verrouillé'}
                        </span>
                      )}
                    </div>
                  </div>

                  <TurnstileWidget
                    visible={showTurnstile}
                    resetKey={turnstileResetKey}
                    onVerify={(tok) => setTurnstileToken(tok)}
                    onExpire={() => setTurnstileToken(null)}
                    onError={() => setTurnstileToken(null)}
                  />

                  {error && (
                    <div
                      className="rounded-2xl bg-[#2A1414]/92 border border-[#5B2727] px-4 py-3 text-xs text-[#FCA5A5] leading-relaxed"
                      role="alert"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || otpCode.replace(/\D/g, '').length !== 6}
                    className="ky-auth-cta w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-[20px] text-[#041108] font-display font-bold text-base transition-all active:scale-[0.99] disabled:opacity-55 cursor-pointer"
                  >
                    <ShieldCheck className="w-5 h-5 stroke-[2.25] shrink-0" />
                    <span className="whitespace-nowrap">
                      {submitting ? 'Vérification…' : 'Vérifier le code'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting || resendCooldown > 0}
                    onClick={() => void handleResendOtp()}
                    className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-[20px] bg-[#141A16]/90 border border-white/16 hover:border-[#24F56A]/70 text-sm font-semibold text-white transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 text-[#24F56A] ${submitting ? 'animate-spin' : ''}`} />
                    <span className="whitespace-nowrap tabular-nums">
                      {resendCooldown > 0
                        ? `Renvoyer le code dans ${resendCooldown} secondes`
                        : 'Renvoyer le code'}
                    </span>
                  </button>

                  {otpRemainingSends !== null && otpRemainingSends <= 1 && (
                    <p className="text-center text-[11px] text-[#9CA8A1]">
                      {otpRemainingSends === 0
                        ? 'Limite d’envois atteinte pour les 15 prochaines minutes.'
                        : 'Dernier renvoi disponible pour les 15 prochaines minutes.'}
                    </p>
                  )}
                </form>
              ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
                {(mode === 'forgot' || mode === 'register') && (
                  <SecurityHoneypot
                    value={formGuard.honeypotValue}
                    onChange={formGuard.setHoneypotValue}
                  />
                )}

                {mode === 'admin_setup' && (
                  <div className="relative">
                    <User className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Nom complet"
                      aria-label="Nom complet"
                      autoComplete="name"
                      className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                    />
                  </div>
                )}

                {mode === 'register' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="relative">
                        <User className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          placeholder="Nom"
                          aria-label="Nom"
                          autoComplete="family-name"
                          className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                        />
                      </div>

                      <div className="relative">
                        <User className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          placeholder="Prénom"
                          aria-label="Prénom"
                          autoComplete="given-name"
                          className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <Phone className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="tel"
                        inputMode="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Numéro de téléphone"
                        aria-label="Numéro de téléphone"
                        autoComplete="tel"
                        className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                      />
                    </div>
                  </>
                )}

                {/* Email Input */}
                {mode !== 'reset_password' && (
                  <div className="relative">
                    <User className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Adresse e-mail"
                      aria-label="Adresse e-mail"
                      autoComplete="email"
                      className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                    />
                  </div>
                )}

                {/* Password Input */}
                {mode !== 'forgot' && (
                  <div className="relative">
                    <Lock className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'reset_password' ? 'Nouveau mot de passe' : 'Mot de passe'}
                      aria-label={mode === 'reset_password' ? 'Nouveau mot de passe' : 'Mot de passe'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-12 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#D8E2DC] hover:text-white transition-colors"
                      aria-label={
                        showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                      }
                    >
                      {showPassword ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                    </button>
                  </div>
                )}

                {mode === 'forgot' && (
                  <TurnstileWidget
                    visible={showTurnstile}
                    resetKey={turnstileResetKey}
                    onVerify={(tok) => setTurnstileToken(tok)}
                    onExpire={() => setTurnstileToken(null)}
                    onError={() => setTurnstileToken(null)}
                  />
                )}

                {/* Remember Me & Forgot Password Row (login mode) */}
                {mode === 'login' && (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
                    <label
                      htmlFor="auth-remember-me"
                      className="inline-flex items-center gap-2.5 min-h-[40px] cursor-pointer select-none group"
                    >
                      <span className="relative flex items-center justify-center w-[18px] h-[18px] shrink-0">
                        <input
                          id="auth-remember-me"
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="peer sr-only"
                        />
                        <span className="w-[18px] h-[18px] rounded-[6px] border border-white/25 bg-[#161D19]/90 peer-checked:bg-[#20D65A] peer-checked:border-[#20D65A] peer-focus-visible:ring-2 peer-focus-visible:ring-[#24F56A]/60 transition-colors" />
                        <Check
                          className="absolute w-3.5 h-3.5 text-[#041108] stroke-[3] opacity-0 peer-checked:opacity-100 pointer-events-none transition-opacity"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="text-xs sm:text-[13px] text-[#C8D3CC] group-hover:text-white transition-colors whitespace-nowrap">
                        Se souvenir de moi
                      </span>
                    </label>

                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="min-h-[40px] inline-flex items-center text-xs sm:text-[13px] font-semibold text-[#22F766] hover:text-[#5BFF92] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Mot de passe oublié ?
                    </button>
                  </div>
                )}

                {/* Confirm Password Input + Live Strength Indicator (register & recovery modes) */}
                {(mode === 'reset_password' || mode === 'register') && (
                  <div className="space-y-3">
                    <div className="relative">
                      <Lock className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirmer le mot de passe"
                        aria-label="Confirmer le mot de passe"
                        autoComplete="new-password"
                        className="w-full min-h-[54px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-12 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                      />
                    </div>

                    <div className="rounded-2xl bg-[#0D1410]/85 border border-white/10 p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#B7C4BC]">Force du mot de passe</span>
                        <span className={`font-semibold ${passwordStrength.textColor}`}>
                          {passwordStrength.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                        {[1, 2, 3, 4].map((step) => (
                          <span
                            key={step}
                            className={`h-1.5 rounded-full transition-colors ${
                              passwordStrength.score >= step
                                ? passwordStrength.barColor
                                : 'bg-white/12'
                            }`}
                          />
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-1 pt-0.5">
                        {passwordStrength.criteria.map((item) => (
                          <span
                            key={item.label}
                            className={`inline-flex items-center gap-1.5 text-[11px] ${
                              item.met ? 'text-[#86EFAC]' : 'text-[#8A9890]'
                            }`}
                          >
                            <Check
                              className={`w-3 h-3 shrink-0 ${
                                item.met ? 'text-[#22F766]' : 'text-white/25'
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {mode === 'register' && (
                  <TurnstileWidget
                    visible={showTurnstile}
                    resetKey={turnstileResetKey}
                    onVerify={(tok) => setTurnstileToken(tok)}
                    onExpire={() => setTurnstileToken(null)}
                    onError={() => setTurnstileToken(null)}
                  />
                )}

                {/* Error & Status Banners */}
                {error && (
                  <div
                    className="rounded-2xl bg-[#2A1414]/92 border border-[#5B2727] px-4 py-3 text-xs text-[#FCA5A5] leading-relaxed"
                    role="alert"
                  >
                    {error}
                  </div>
                )}

                {forgotMessage && (mode === 'forgot' || mode === 'login' || mode === 'reset_password') && (
                  <div className="rounded-2xl bg-[#0D2B17]/92 border border-[#20F264]/45 px-4 py-3 text-xs text-[#86EFAC] leading-relaxed">
                    {forgotMessage}
                  </div>
                )}

                {/* Primary CTA */}
                <button
                  type="submit"
                  disabled={submitting}
                  className="ky-auth-cta w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-[20px] text-[#041108] font-display font-bold text-base transition-all active:scale-[0.99] disabled:opacity-65 cursor-pointer mt-2"
                >
                  <span className="whitespace-nowrap">
                    {submitting
                      ? 'Vérification…'
                      : mode === 'login'
                        ? 'Se connecter'
                        : mode === 'register'
                          ? 'Créer mon compte'
                          : mode === 'reset_password'
                            ? 'Enregistrer mon nouveau mot de passe'
                            : mode === 'admin_setup'
                              ? 'Configurer l’admin'
                              : 'Continuer'}
                  </span>
                  {mode === 'register' ? (
                    <UserPlus className="w-5 h-5 stroke-[2.25] shrink-0" />
                  ) : (
                    <LogIn className="w-5 h-5 stroke-[2.25] shrink-0" />
                  )}
                </button>
              </form>
              )}

              {/* Optional Server Demo Access */}
              {mode === 'login' && authStatus?.demoAuthEnabled && onDemoLogin && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-3">
                    <span className="flex-1 h-px bg-white/14" />
                    <span className="text-xs font-medium text-[#C8D3CC] whitespace-nowrap">
                      ou continuer avec
                    </span>
                    <span className="flex-1 h-px bg-white/14" />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void quickDemoLogin('client')}
                      className="min-h-[46px] flex items-center justify-center gap-2 px-3 py-2 rounded-[16px] bg-[#0D130F]/80 border border-white/10 hover:border-[#24F56A]/50 transition-colors text-xs font-semibold text-[#C8D3CC] hover:text-white disabled:opacity-60"
                    >
                      <Users className="w-3.5 h-3.5 text-[#24F56A] shrink-0" />
                      <span className="truncate">Client (démo)</span>
                    </button>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void quickDemoLogin('admin')}
                      className="min-h-[46px] flex items-center justify-center gap-2 px-3 py-2 rounded-[16px] bg-[#0D130F]/80 border border-white/10 hover:border-[#24F56A]/50 transition-colors text-xs font-semibold text-[#C8D3CC] hover:text-white disabled:opacity-60"
                    >
                      <Crown className="w-3.5 h-3.5 text-[#24F56A] shrink-0" />
                      <span className="truncate">Admin (démo)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Contextual switch link between login and account creation */}
              {mode === 'login' && (
                <p className="text-center text-xs sm:text-[13px] text-[#C8D3CC] pt-1">
                  Pas encore de compte ?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-semibold text-[#22F766] hover:text-[#5BFF92] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Créer un compte
                  </button>
                </p>
              )}

              {mode === 'register' && (
                <p className="text-center text-xs sm:text-[13px] text-[#C8D3CC] pt-1">
                  Déjà un compte ?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#22F766] hover:text-[#5BFF92] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Se connecter
                  </button>
                </p>
              )}

              {/* Back to login link for secondary modes */}
              {(mode === 'forgot' || mode === 'verify_otp' || mode === 'reset_password') && (
                <p className="text-center text-xs sm:text-[13px] text-[#E4ECE7] pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#22F766] hover:text-[#5BFF92] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Retour à la connexion
                  </button>
                </p>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
