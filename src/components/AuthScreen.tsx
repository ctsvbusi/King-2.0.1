import { useEffect, useState, type FormEvent } from 'react';
import {
  Crown,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  MailCheck,
  RefreshCw,
  User,
  Users,
} from 'lucide-react';
import type { ActionResult } from '../hooks/usePlatformStore';
import type { UserAccount } from '../types';
import { SecurityHoneypot, useFormSecurityChallenge } from './SecurityHoneypot';
import { fetchAuthStatus, serverForgotPassword, type ServerAuthStatus } from '../utils/buildApi';
import { sendFirebasePasswordReset } from '../utils/firebaseClient';

interface AuthScreenProps {
  onClose?: () => void;
  onLogin: (email: string, password: string) => Promise<ActionResult<UserAccount>>;
  onGoogleLogin?: () => Promise<ActionResult<UserAccount>>;
  onDemoLogin?: (role: 'client' | 'admin') => Promise<ActionResult<UserAccount>>;
  onAdminClaim?: (input: { name: string; email: string; password: string }) => Promise<ActionResult<UserAccount>>;
  onResendVerification?: (input: {
    email: string;
    password: string;
    website_url_hp?: string;
    challengeToken?: string | null;
  }) => Promise<ActionResult<{ alreadyVerified?: boolean }>>;
  onSuccess: (user: UserAccount) => void;
  contextMessage?: string;
}

function GoogleMark({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.3-2.04 3.01l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.47 0-.72-.06-1.42-.19-2.09H12Z"
      />
      <path
        fill="#4285F4"
        d="M12 22c2.75 0 5.06-.91 6.75-2.46l-3.3-2.56c-.91.61-2.08.97-3.45.97-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64C4.57 19.72 8.01 22 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.3 13.75a6.03 6.03 0 0 1 0-3.5V7.61H2.89a10 10 0 0 0 0 8.78l3.41-2.64Z"
      />
      <path
        fill="#34A853"
        d="M12 6.05c1.5 0 2.84.51 3.9 1.52l2.92-2.92C17.05 2.99 14.74 2 12 2 8.01 2 4.57 4.28 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2Z"
      />
    </svg>
  );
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
  onGoogleLogin,
  onDemoLogin,
  onAdminClaim,
  onResendVerification,
  onSuccess,
  contextMessage,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'forgot' | 'admin_setup' | 'verify_email'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);
  const [mascotFailed, setMascotFailed] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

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

  const formGuard = useFormSecurityChallenge(mode === 'forgot' || mode === 'verify_email');

  const switchMode = (nextMode: 'login' | 'forgot' | 'admin_setup' | 'verify_email') => {
    setError(null);
    setForgotMessage(null);
    if (nextMode !== 'verify_email') {
      setVerifyInfo(null);
    }
    setMode(nextMode);
    formGuard.setHoneypotValue('');
    if (nextMode === 'forgot' || nextMode === 'verify_email') {
      void formGuard.refreshChallenge();
    }
    if (nextMode === 'admin_setup') {
      setPassword('');
    }
  };

  const handleResendLink = async () => {
    if (submitting || resendCooldown > 0 || !onResendVerification) return;
    if (!email.trim()) {
      setError('Adresse e-mail manquante.');
      return;
    }
    if (!password) {
      setError('Saisissez votre mot de passe ci-dessous pour renvoyer le lien de confirmation.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await onResendVerification({
        email: email.trim(),
        password,
        website_url_hp: formGuard.honeypotValue,
        challengeToken: formGuard.challengeToken,
      });
      void formGuard.refreshChallenge();
      if (!res.ok) {
        setError(res.error || 'Impossible de renvoyer le lien de vérification.');
        return;
      }
      setVerifyInfo(
        res.message ||
          'Un nouveau lien de vérification vient d’être envoyé à votre adresse e-mail.',
      );
      if (res.data?.alreadyVerified) {
        setResendCooldown(0);
      } else {
        setResendCooldown(60);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setForgotMessage(null);
    setSubmitting(true);

    try {
      if (mode === 'verify_email') {
        await handleResendLink();
        return;
      }

      if (mode === 'admin_setup' && onAdminClaim) {
        const res = await onAdminClaim({ name: name.trim() || 'Administrateur', email, password });
        if (!res.ok || !res.data) {
          setError(res.error || 'Configuration administrateur impossible.');
          return;
        }
        onSuccess(res.data);
        return;
      }

      if (mode === 'forgot') {
        if (!email.trim()) {
          setError('Veuillez saisir votre adresse e-mail.');
          return;
        }
        const res = await serverForgotPassword({
          email,
          website_url_hp: formGuard.honeypotValue,
          challengeToken: formGuard.challengeToken,
        });
        if (!res.ok) {
          setError(res.error || 'Demande impossible.');
          void formGuard.refreshChallenge();
          return;
        }
        const fbReset = await sendFirebasePasswordReset(email);
        if (!fbReset.ok && fbReset.error) {
          setError(fbReset.error);
          return;
        }
        setForgotMessage(
          res.message ||
            'Si un compte est associé à cette adresse e-mail, un lien de réinitialisation a été envoyé.',
        );
        return;
      }

      if (mode === 'login') {
        const res = await onLogin(email, password);
        if (!res.ok || !res.data) {
          if (res.code === 'EMAIL_NOT_VERIFIED') {
            setVerifyInfo(
              res.error ||
                'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien reçu par e-mail avant de vous connecter.',
            );
            setError(null);
            switchMode('verify_email');
            return;
          }
          setError(res.error || 'Connexion impossible.');
          return;
        }
        onSuccess(res.data);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting || googleSubmitting || !onGoogleLogin) return;
    setError(null);
    setForgotMessage(null);
    setGoogleSubmitting(true);
    try {
      const res = await onGoogleLogin();
      if (!res.ok || !res.data) {
        if (res.error) {
          setError(res.error);
        }
        return;
      }
      onSuccess(res.data);
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const quickDemoLogin = async (role: 'client' | 'admin') => {
    if (submitting || googleSubmitting || !onDemoLogin) return;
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
      : mode === 'verify_email'
        ? 'Vérification'
        : mode === 'admin_setup'
          ? 'Admin initial'
          : 'Récupération';

  const subtitleText =
    contextMessage ||
    (mode === 'login'
      ? 'Connectez-vous pour accéder à votre profil.'
      : mode === 'verify_email'
        ? 'Confirmez votre adresse e-mail pour activer votre accès.'
        : mode === 'admin_setup'
          ? 'Définissez le compte administrateur initial (10 caractères min.).'
          : 'Indiquez votre e-mail pour recevoir un lien de réinitialisation.');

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
              {mode === 'verify_email' ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-3 rounded-2xl bg-[#0D2B17]/90 border border-[#20F264]/40 px-4 py-3.5">
                    <MailCheck className="w-5 h-5 text-[#24F56A] shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs sm:text-[13px] text-[#D7F5DF] leading-relaxed">
                      <p className="font-semibold text-white">Vérifiez votre boîte de réception</p>
                      <p>
                        {verifyInfo ||
                          `Un lien de confirmation a été envoyé à ${email || 'votre adresse e-mail'}. Pensez à vérifier vos courriers indésirables.`}
                      </p>
                    </div>
                  </div>

                  <SecurityHoneypot
                    value={formGuard.honeypotValue}
                    onChange={formGuard.setHoneypotValue}
                  />

                  <div className="space-y-2.5">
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
                        className="w-full min-h-[52px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                      />
                    </div>

                    <div className="relative">
                      <Lock className="w-5 h-5 text-[#E8F0EB] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Mot de passe (requis pour renvoyer le lien)"
                        aria-label="Mot de passe"
                        autoComplete="current-password"
                        className="w-full min-h-[52px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-12 py-3 text-[14px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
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
                  </div>

                  {error && (
                    <div
                      className="rounded-2xl bg-[#2A1414]/92 border border-[#5B2727] px-4 py-3 text-xs text-[#FCA5A5] leading-relaxed"
                      role="alert"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="ky-auth-cta w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-[20px] text-[#041108] font-display font-bold text-base transition-all active:scale-[0.99] cursor-pointer"
                  >
                    <span className="whitespace-nowrap">J’ai vérifié — Se connecter</span>
                    <LogIn className="w-5 h-5 stroke-[2.25] shrink-0" />
                  </button>

                  {onResendVerification && (
                    <button
                      type="button"
                      disabled={submitting || resendCooldown > 0}
                      onClick={() => void handleResendLink()}
                      className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-[20px] bg-[#141A16]/90 border border-white/16 hover:border-[#24F56A]/70 text-sm font-semibold text-white transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw className={`w-4 h-4 text-[#24F56A] ${submitting ? 'animate-spin' : ''}`} />
                      <span className="whitespace-nowrap">
                        {resendCooldown > 0
                          ? `Renvoyer le lien (${resendCooldown}s)`
                          : 'Renvoyer l’e-mail de vérification'}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
                {mode === 'forgot' && (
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
                      className="w-full min-h-[52px] rounded-[20px] bg-[#161D19]/88 border border-white/14 pl-12 pr-4 py-3 text-[15px] text-white placeholder:text-[#9CA8A1] focus:border-[#24F56A] focus:bg-[#142018]/92 focus:outline-none focus:ring-1 focus:ring-[#24F56A]/50 transition-colors"
                    />
                  </div>
                )}

                {/* Email Input */}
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
                      placeholder="Mot de passe"
                      aria-label="Mot de passe"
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

                {/* Error & Forgot Status Banners */}
                {error && (
                  <div
                    className="rounded-2xl bg-[#2A1414]/92 border border-[#5B2727] px-4 py-3 text-xs text-[#FCA5A5] leading-relaxed"
                    role="alert"
                  >
                    {error}
                  </div>
                )}

                {mode === 'forgot' && forgotMessage && (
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
                        : mode === 'admin_setup'
                          ? 'Configurer l’admin'
                          : 'Envoyer le lien'}
                  </span>
                  <LogIn className="w-5 h-5 stroke-[2.25] shrink-0" />
                </button>
              </form>
              )}

              {/* Primary Google Sign-In & Optional Server Demo Access */}
              {mode === 'login' && (onGoogleLogin || (authStatus?.demoAuthEnabled && onDemoLogin)) && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-3">
                    <span className="flex-1 h-px bg-white/14" />
                    <span className="text-xs font-medium text-[#C8D3CC] whitespace-nowrap">
                      ou continuer avec
                    </span>
                    <span className="flex-1 h-px bg-white/14" />
                  </div>

                  {onGoogleLogin && (
                    <button
                      type="button"
                      disabled={submitting || googleSubmitting}
                      onClick={() => void handleGoogleSignIn()}
                      className="w-full min-h-[56px] flex items-center gap-4 px-5 py-3 rounded-[20px] bg-[#141A16]/90 border border-white/16 hover:border-[#24F56A]/70 hover:bg-[#16211A]/95 transition-colors text-left disabled:opacity-60 cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center shrink-0 shadow-sm">
                        <GoogleMark className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate">
                          {googleSubmitting ? 'Connexion Google…' : 'Continuer avec Google'}
                        </p>
                        <p className="text-xs text-[#9AA6A0] truncate">
                          Authentification Google vérifiée
                        </p>
                      </div>
                    </button>
                  )}

                  {authStatus?.demoAuthEnabled && onDemoLogin && mode === 'login' && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={submitting || googleSubmitting}
                        onClick={() => void quickDemoLogin('client')}
                        className="min-h-[46px] flex items-center justify-center gap-2 px-3 py-2 rounded-[16px] bg-[#0D130F]/80 border border-white/10 hover:border-[#24F56A]/50 transition-colors text-xs font-semibold text-[#C8D3CC] hover:text-white disabled:opacity-60"
                      >
                        <Users className="w-3.5 h-3.5 text-[#24F56A] shrink-0" />
                        <span className="truncate">Client (démo)</span>
                      </button>

                      <button
                        type="button"
                        disabled={submitting || googleSubmitting}
                        onClick={() => void quickDemoLogin('admin')}
                        className="min-h-[46px] flex items-center justify-center gap-2 px-3 py-2 rounded-[16px] bg-[#0D130F]/80 border border-white/10 hover:border-[#24F56A]/50 transition-colors text-xs font-semibold text-[#C8D3CC] hover:text-white disabled:opacity-60"
                      >
                        <Crown className="w-3.5 h-3.5 text-[#24F56A] shrink-0" />
                        <span className="truncate">Admin (démo)</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Back to login link for secondary modes */}
              {(mode === 'forgot' || mode === 'verify_email') && (
                <p className="text-center text-xs sm:text-[13px] text-[#E4ECE7] pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#22F766] hover:text-[#5BFF92] transition-colors whitespace-nowrap"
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
