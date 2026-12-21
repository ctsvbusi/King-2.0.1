import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Crown,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import type { ActionResult } from '../hooks/usePlatformStore';
import type { UserAccount } from '../types';
import { Logo } from './Logo';
import { SecurityHoneypot, useFormSecurityChallenge } from './SecurityHoneypot';
import { fetchAuthStatus, serverForgotPassword, type ServerAuthStatus } from '../utils/buildApi';

interface AuthScreenProps {
  onClose?: () => void;
  onLogin: (email: string, password: string) => Promise<ActionResult<UserAccount>>;
  onDemoLogin?: (role: 'client' | 'admin') => Promise<ActionResult<UserAccount>>;
  onAdminClaim?: (input: { name: string; email: string; password: string }) => Promise<ActionResult<UserAccount>>;
  onRegister: (input: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    website_url_hp?: string;
    challengeToken?: string | null;
  }) => Promise<ActionResult<UserAccount>>;
  onSuccess: (user: UserAccount) => void;
  contextMessage?: string;
}

const HIGHLIGHTS = [
  {
    index: '01.',
    title: 'Démonstrations interactives',
    description:
      'Testez chaque réalisation en direct sur iPhone, Android, tablette et ordinateur avant de lancer votre projet.',
  },
  {
    index: '02.',
    title: 'Brief & suivi simplifiés',
    description:
      'Soumettez votre idée en quelques étapes et retrouvez toutes vos demandes dans votre espace personnel.',
  },
  {
    index: '03.',
    title: 'Validation directe',
    description:
      'Essayez votre projet terminé, validez la livraison ou signalez des ajustements directement à l’équipe.',
  },
];

export function AuthScreen({
  onClose,
  onLogin,
  onDemoLogin,
  onAdminClaim,
  onRegister,
  onSuccess,
  contextMessage,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'admin_setup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);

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

  const formGuard = useFormSecurityChallenge(mode === 'register' || mode === 'forgot');

  const switchMode = (nextMode: 'login' | 'register' | 'forgot' | 'admin_setup') => {
    setError(null);
    setForgotMessage(null);
    setMode(nextMode);
    formGuard.setHoneypotValue('');
    if (nextMode === 'register' || nextMode === 'forgot') {
      void formGuard.refreshChallenge();
    }
    if (nextMode === 'register' || nextMode === 'admin_setup') {
      setEmail('');
      setPassword('');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setForgotMessage(null);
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
        setForgotMessage(
          res.message ||
            'Si un compte est associé à cette adresse e-mail, les instructions ont été préparées.',
        );
        return;
      }

      if (mode === 'login') {
        const res = await onLogin(email, password);
        if (!res.ok || !res.data) {
          setError(res.error || 'Connexion impossible.');
          return;
        }
        onSuccess(res.data);
        return;
      }

      const res = await onRegister({
        name,
        email,
        password,
        phone,
        website_url_hp: formGuard.honeypotValue,
        challengeToken: formGuard.challengeToken,
      });
      if (!res.ok || !res.data) {
        setError(res.error || 'Inscription impossible.');
        void formGuard.refreshChallenge();
        return;
      }
      onSuccess(res.data);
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

  return (
    <div className="fixed inset-0 z-50 w-full h-[100dvh] overflow-y-auto bg-[#080A09] animate-ky-in">
      <div className="min-h-[100dvh] w-full grid grid-cols-1 lg:grid-cols-12">
        {/* Left Full-Height Brand & Editorial Showcase Panel (Desktop) */}
        <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative flex-col justify-between p-10 xl:p-16 bg-[#0B0F0D] border-r border-white/[0.07] overflow-hidden">
          {/* Subtle architectural grid & ambient glow */}
          <div className="pointer-events-none absolute inset-0 ky-grid-bg opacity-80" aria-hidden="true" />
          <div
            className="pointer-events-none absolute -top-24 -left-24 w-[520px] h-[520px] rounded-full opacity-25"
            style={{
              background:
                'radial-gradient(circle, rgba(32,214,90,0.38) 0%, rgba(11,15,13,0) 68%)',
            }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute -bottom-32 right-0 w-[460px] h-[460px] rounded-full opacity-20"
            style={{
              background:
                'radial-gradient(circle, rgba(32,214,90,0.3) 0%, rgba(11,15,13,0) 70%)',
            }}
            aria-hidden="true"
          />

          <div className="relative z-10 flex items-center justify-between">
            <Logo size="md" />
            <span className="text-xs font-medium text-[#7D8882] tracking-wide">
              Digital Experience Platform
            </span>
          </div>

          <div className="relative z-10 max-w-xl my-auto py-12 space-y-10">
            <div className="space-y-4">
              <h2 className="font-display font-bold text-[clamp(2.25rem,3.4vw,3.35rem)] leading-[1.08] tracking-tight text-white [text-wrap:balance]">
                Concevez, testez et pilotez vos projets numériques.
              </h2>
              <p className="text-base text-[#9BA59F] leading-relaxed max-w-lg">
                Un espace complet pour explorer nos réalisations interactives, soumettre votre
                cahier des charges et valider chaque livraison simplement.
              </p>
            </div>

            <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
              {HIGHLIGHTS.map((item) => (
                <div key={item.index} className="py-5 flex items-start gap-4">
                  <span className="text-sm font-mono font-medium text-[#20D65A] tabular-nums pt-0.5 shrink-0">
                    {item.index}
                  </span>
                  <div className="space-y-1">
                    <h3 className="font-display font-semibold text-base text-white">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[#9BA59F] leading-relaxed">{item.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="relative z-10 flex items-center gap-3 text-xs text-[#7D8882]">
            <span>Applications mobiles</span>
            <span aria-hidden="true">·</span>
            <span>Sites e-commerce</span>
            <span aria-hidden="true">·</span>
            <span>Outils sur mesure</span>
          </div>
        </aside>

        {/* Right Full-Height Authentication Form Panel */}
        <section className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between min-h-[100dvh] w-full bg-[#080A09] px-5 sm:px-10 lg:px-12 xl:px-16 py-6 sm:py-8 lg:py-10">
          {/* Top Controls */}
          <div className="flex items-center justify-between w-full">
            <div className="lg:hidden">
              <Logo size="sm" />
            </div>
            <span className="hidden lg:inline text-xs font-medium text-[#7D8882]">FR</span>
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-xl bg-[#111613] border border-[#222B26] flex items-center justify-center text-[#C8D3CC] hover:text-white hover:border-[#34423A] transition-colors shrink-0"
                aria-label="Fermer la fenêtre de connexion"
              >
                <X className="w-5 h-5" />
              </button>
            ) : (
              <span className="w-10 h-10" aria-hidden="true" />
            )}
          </div>

          {/* Main Centered Form Content */}
          <div className="w-full max-w-md xl:max-w-[440px] mx-auto my-auto py-8 sm:py-10 space-y-6">
            <div className="space-y-2">
              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9BA59F] hover:text-white transition-colors mb-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Retour à la connexion
                </button>
              )}
              <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-white [text-wrap:balance]">
                {mode === 'login'
                  ? 'Connexion'
                  : mode === 'register'
                    ? 'Créer un compte'
                    : mode === 'admin_setup'
                      ? 'Configuration administrateur'
                      : 'Mot de passe oublié'}
              </h1>
              <p className="text-sm text-[#9BA59F] leading-relaxed">
                {contextMessage ||
                  (mode === 'login'
                    ? 'Accédez à vos projets, likes et discussions.'
                    : mode === 'register'
                      ? 'Créez votre compte pour suivre et valider vos projets.'
                      : mode === 'admin_setup'
                        ? 'Définissez le compte administrateur initial (mot de passe 10 caractères minimum). Cette étape est unique.'
                        : 'Indiquez votre adresse e-mail pour recevoir un lien de réinitialisation.')}
              </p>
            </div>

            {/* Interactive Mode Switcher */}
            {mode !== 'forgot' && mode !== 'admin_setup' && (
              <div className="grid grid-cols-2 p-1 rounded-xl bg-[#101512] border border-[#1E2622]">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-[#20D65A] text-[#080A09]'
                      : 'text-[#9BA59F] hover:text-white'
                  }`}
                >
                  Se connecter
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-[#20D65A] text-[#080A09]'
                      : 'text-[#9BA59F] hover:text-white'
                  }`}
                >
                  S’inscrire
                </button>
              </div>
            )}

            {/* Auth Form */}
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {(mode === 'register' || mode === 'forgot') && (
                <SecurityHoneypot
                  value={formGuard.honeypotValue}
                  onChange={formGuard.setHoneypotValue}
                />
              )}
              {(mode === 'register' || mode === 'admin_setup') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#C8D3CC]">Nom complet</span>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#6E7872] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Jean-Marc Koffi"
                        className="w-full rounded-xl bg-[#101512] border border-[#232C27] pl-10 pr-3.5 py-3 text-sm text-white placeholder:text-[#5B645F] focus:border-[#20D65A] focus:ring-1 focus:ring-[#20D65A]/40 outline-none transition-colors"
                      />
                    </div>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#C8D3CC]">
                      Téléphone (facultatif)
                    </span>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-[#6E7872] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+225 07 00 00 00"
                        className="w-full rounded-xl bg-[#101512] border border-[#232C27] pl-10 pr-3.5 py-3 text-sm text-white placeholder:text-[#5B645F] focus:border-[#20D65A] focus:ring-1 focus:ring-[#20D65A]/40 outline-none transition-colors"
                      />
                    </div>
                  </label>
                </div>
              )}

              <label className="block space-y-1.5">
                <span className="block text-xs font-medium text-[#C8D3CC]">Adresse e-mail</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#6E7872] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="vous@exemple.com"
                    className="w-full rounded-xl bg-[#101512] border border-[#232C27] pl-10 pr-4 py-3.5 text-sm text-white placeholder:text-[#5B645F] focus:border-[#20D65A] focus:ring-1 focus:ring-[#20D65A]/40 outline-none transition-colors"
                  />
                </div>
              </label>

              {mode !== 'forgot' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-[#C8D3CC]">
                      Mot de passe
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs text-[#9BA59F] hover:text-[#20D65A] transition-colors"
                      >
                        Mot de passe oublié ?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#6E7872] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full rounded-xl bg-[#101512] border border-[#232C27] pl-10 pr-11 py-3.5 text-sm text-white placeholder:text-[#5B645F] focus:border-[#20D65A] focus:ring-1 focus:ring-[#20D65A]/40 outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#9BA59F] hover:text-white transition-colors"
                      aria-label={
                        showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                      }
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div
                  className="rounded-xl bg-[#2A1515] border border-[#4A2222] px-4 py-3 text-xs text-[#FCA5A5]"
                  role="alert"
                >
                  {error}
                </div>
              )}

              {mode === 'forgot' && forgotMessage && (
                <div className="rounded-xl bg-[#0F2A18] border border-[#1F5130] px-4 py-3 text-xs text-[#86EFAC] leading-relaxed">
                  {forgotMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] font-bold text-sm transition-colors mt-1"
              >
                {submitting
                  ? 'Vérification…'
                  : mode === 'login'
                    ? 'Se connecter'
                    : mode === 'register'
                      ? 'Créer mon compte'
                      : mode === 'admin_setup'
                        ? 'Créer le compte administrateur'
                        : 'Envoyer le lien'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Quick Demo Login Divider — rendered ONLY when server enables non-production demoAuthEnabled */}
            {authStatus?.demoAuthEnabled && onDemoLogin && mode === 'login' && (
              <div className="pt-2 space-y-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex-1 h-px bg-white/[0.08]" />
                  <span className="text-xs text-[#7D8882] whitespace-nowrap">
                    Accès rapide démo (local)
                  </span>
                  <span className="flex-1 h-px bg-white/[0.08]" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void quickDemoLogin('client')}
                    className="group flex items-center gap-3 p-3.5 rounded-xl bg-[#101512] border border-[#222B26] hover:border-[#20D65A]/60 transition-colors text-left disabled:opacity-60"
                  >
                    <div className="w-9 h-9 rounded-lg bg-[#0F2A18] flex items-center justify-center text-[#20D65A] shrink-0">
                      <Users className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-white truncate">Espace client</p>
                      <p className="text-[11px] text-[#7D8882] truncate">Session démo serveur</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void quickDemoLogin('admin')}
                    className="group flex items-center gap-3 p-3.5 rounded-xl bg-[#101512] border border-[#222B26] hover:border-[#20D65A]/60 transition-colors text-left disabled:opacity-60"
                  >
                    <div className="w-9 h-9 rounded-lg bg-[#0F2A18] flex items-center justify-center text-[#20D65A] shrink-0">
                      <Crown className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-white truncate">Administrateur</p>
                      <p className="text-[11px] text-[#7D8882] truncate">Session démo serveur</p>
                    </div>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Footnote */}
          <p className="text-xs text-[#6E7872] flex items-center justify-center gap-1.5 w-full pt-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
            <span>Authentification vérifiée côté serveur · Session HttpOnly</span>
          </p>
        </section>
      </div>
    </div>
  );
}
