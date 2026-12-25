import { useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  MonitorSmartphone,
  Palette,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  UserPlus,
  Wrench,
} from 'lucide-react';
import type { AuditLogEntry, ClientTab, NotificationPreferences, PlatformSettings, UserAccount } from '../../types';
import type { ActionResult } from '../../hooks/usePlatformStore';
import { formatFullDate, formatMessageTime } from '../../utils/formatters';
import { getOrCreateBrowserDeviceId } from '../../utils/deviceInfo';
import { ConfirmModal } from '../ConfirmModal';
import { AdminDiagnosticsPanel } from './AdminDiagnosticsPanel';
const ACCENT_SWATCHES = [
  { color: '#20D65A', label: 'Émeraude (défaut)' },
  { color: '#10B981', label: 'Vert jade' },
  { color: '#06B6D4', label: 'Cyan' },
  { color: '#38BDF8', label: 'Bleu ciel' },
  { color: '#A78BFA', label: 'Violet doux' },
];

type SettingsSection =
  | 'general'
  | 'security'
  | 'notifications'
  | 'appearance'
  | 'registration'
  | 'maintenance'
  | 'diagnostics';

interface AdminSettingsProps {
  settings: PlatformSettings;
  adminUser: UserAccount;
  auditLogs?: AuditLogEntry[];
  onUpdateSettings: (patch: Partial<PlatformSettings>) => void;
  onChangePassword: (
    currentPassword: string,
    newPassword: string,
    newEmail?: string,
  ) => Promise<ActionResult<{ message?: string; pendingEmail?: string }>> | ActionResult<{ message?: string; pendingEmail?: string }>;
  onLogout: () => void;
  onResetDemo: () => void;
  onToast: (msg: string) => void;
}

const SECTION_TABS: { id: SettingsSection; label: string; icon: typeof Settings }[] = [
  { id: 'general', label: 'Général', icon: Settings },
  { id: 'security', label: 'Sécurité', icon: ShieldCheck },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'appearance', label: 'Apparence', icon: Palette },
  { id: 'registration', label: 'Inscription', icon: UserPlus },
  { id: 'maintenance', label: 'Maintenance', icon: Wrench },
  { id: 'diagnostics', label: 'Diagnostic', icon: Activity },
];

export function AdminSettings({
  settings,
  adminUser,
  auditLogs = [],
  onUpdateSettings,
  onChangePassword,
  onLogout,
  onResetDemo,
  onToast,
}: AdminSettingsProps) {
  const [section, setSection] = useState<SettingsSection>('general');

  // General
  const [platformName, setPlatformName] = useState(settings.platformName);
  const [tagline, setTagline] = useState(settings.tagline);
  const [contactEmail, setContactEmail] = useState(settings.contactEmail);
  const [responseSlaText, setResponseSlaText] = useState(settings.responseSlaText);

  // Security
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [pwdSubmitting, setPwdSubmitting] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Notifications
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>({
    newRequest: settings.notificationPrefs?.newRequest ?? true,
    newUser: settings.notificationPrefs?.newUser ?? true,
    newMessage: settings.notificationPrefs?.newMessage ?? true,
    projectPublished: settings.notificationPrefs?.projectPublished ?? true,
  });

  // Appearance
  const [accentColor, setAccentColor] = useState(settings.accentColor ?? '#20D65A');

  // Registration
  const [allowReg, setAllowReg] = useState(settings.allowPublicRegistration);

  // Maintenance
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(
    settings.maintenanceEnabled ?? false,
  );
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    settings.maintenanceMessage ??
      settings.maintenanceNotice ??
      'Une opération de maintenance est en cours. Certaines fonctionnalités peuvent être ralenties.',
  );
  const [maintenanceEta, setMaintenanceEta] = useState(settings.maintenanceEta ?? '');
  const [maintenanceModules, setMaintenanceModules] = useState<Partial<Record<ClientTab, boolean>>>(
    settings.maintenanceModules ?? {},
  );

  const authHistory = auditLogs
    .filter((l) => l.actionType === 'auth_login' || l.actionType === 'auth_logout' || l.actionType === 'password_change')
    .slice(0, 8);

  const browserDeviceId = getOrCreateBrowserDeviceId();
  const connectedAdminDevices = (adminUser.devices ?? []).filter((d) => d.isConnected);
  const currentDevice =
    adminUser.devices?.find((d) => d.id === browserDeviceId) ?? connectedAdminDevices[0] ?? null;

  const handleSaveGeneral = (e: FormEvent) => {
    e.preventDefault();
    onUpdateSettings({ platformName, tagline, contactEmail, responseSlaText });
    onToast('Paramètres généraux enregistrés.');
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pwdSubmitting) return;
    setPwdError(null);
    setPwdSuccess(null);

    const cleanNewEmail = newAdminEmail.trim().toLowerCase();
    const wantsEmail = Boolean(cleanNewEmail && cleanNewEmail !== adminUser.email.trim().toLowerCase());
    const wantsPassword = Boolean(newPwd.trim());

    if (!wantsEmail && !wantsPassword) {
      setPwdError('Veuillez renseigner un nouvel e-mail ou un nouveau mot de passe.');
      return;
    }
    if (wantsEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
      setPwdError('Veuillez saisir une nouvelle adresse e-mail valide.');
      return;
    }
    if (wantsPassword && newPwd.trim().length < 8) {
      setPwdError('Le nouveau mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (wantsPassword && newPwd !== confirmPwd) {
      setPwdError('La confirmation ne correspond pas au nouveau mot de passe.');
      return;
    }
    setPwdSubmitting(true);
    try {
      const res = await onChangePassword(
        currentPwd,
        newPwd,
        wantsEmail ? cleanNewEmail : undefined,
      );
      if (!res.ok) {
        setPwdError(res.error ?? 'Impossible de mettre à jour les identifiants.');
        return;
      }
      const successMsg =
        res.data?.message ||
        (wantsEmail && wantsPassword
          ? 'E-mail et mot de passe mis à jour.'
          : wantsEmail
            ? 'Adresse e-mail mise à jour.'
            : 'Mot de passe mis à jour.');
      setPwdError(null);
      setPwdSuccess(successMsg);
      setNewAdminEmail('');
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      onToast(successMsg);
    } finally {
      setPwdSubmitting(false);
    }
  };

  const handleSaveNotifications = () => {
    onUpdateSettings({ notificationPrefs: notifPrefs });
    onToast('Préférences de notifications enregistrées.');
  };

  const handleSaveAppearance = () => {
    onUpdateSettings({ accentColor });
    onToast('Couleur d’accent enregistrée.');
  };

  const handleSaveRegistration = () => {
    onUpdateSettings({ allowPublicRegistration: allowReg });
    onToast(
      allowReg
        ? 'Inscriptions publiques activées.'
        : 'Inscriptions publiques désactivées.',
    );
  };

  const handleSaveMaintenance = () => {
    onUpdateSettings({
      maintenanceEnabled,
      maintenanceMessage,
      maintenanceNotice: maintenanceMessage,
      maintenanceEta: maintenanceEta.trim(),
      maintenanceModules,
    });
    const activeZones = Object.values(maintenanceModules).filter(Boolean).length;
    onToast(
      maintenanceEnabled
        ? 'Maintenance globale activée (espace administrateur conservé).'
        : activeZones > 0
          ? `Maintenance activée sur ${activeZones} module(s).`
          : 'Maintenance désactivée.',
    );
  };

  return (
    <div className="max-w-5xl space-y-5 sm:space-y-6 animate-ky-in">
      <div>
        <h2 className="font-display font-bold text-xl text-white">Paramètres</h2>
        <p className="text-xs text-[#9BA59F] mt-0.5">
          Chaque réglage ci-dessous agit réellement sur l’état local de la plateforme.
        </p>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {SECTION_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#102418] border-[#20D65A]/60 text-white font-semibold'
                  : 'bg-[#141816] border-[#222925] text-[#9BA59F] hover:text-white'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#20D65A]' : ''}`} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* GÉNÉRAL */}
      {section === 'general' && (
        <form
          onSubmit={handleSaveGeneral}
          className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4"
        >
          <h3 className="font-display font-semibold text-base text-white">Paramètres généraux</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                Nom de la plateforme
              </span>
              <input
                value={platformName}
                onChange={(e) => setPlatformName(e.target.value)}
                className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                Slogan
              </span>
              <input
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
              E-mail de contact
            </span>
            <input
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
              Message de délai de réponse (affiché dans le formulaire projet client)
            </span>
            <input
              value={responseSlaText}
              onChange={(e) => setResponseSlaText(e.target.value)}
              className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
            />
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors"
          >
            <Save className="w-4 h-4" />
            Enregistrer
          </button>
        </form>
      )}

      {/* SÉCURITÉ */}
      {section === 'security' && (
        <div className="space-y-5">
          {/* Password change */}
          <form
            onSubmit={handlePasswordSubmit}
            className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-white">
              <KeyRound className="w-4 h-4 text-[#20D65A]" />
              <h3 className="font-display font-semibold text-base">
                E-mail et mot de passe administrateur
              </h3>
            </div>
            {pwdError && (
              <div className="rounded-xl bg-[#2A1515] border border-[#4A2222] px-4 py-2.5 text-xs text-[#FCA5A5]">
                {pwdError}
              </div>
            )}
            {pwdSuccess && (
              <div className="flex items-start gap-2 rounded-xl bg-[#0F2417] border border-[#1F5530] px-4 py-2.5 text-xs text-[#86EFAC]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#20D65A]" />
                <span>{pwdSuccess}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                  E-mail actuel
                </span>
                <input
                  type="email"
                  readOnly
                  value={adminUser.email}
                  className="w-full rounded-xl bg-[#0B0F0C]/70 border border-[#1E2621] px-3.5 py-2.5 text-sm text-[#C8D3CC] cursor-default outline-none"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                  Nouvel e-mail (optionnel)
                </span>
                <input
                  type="email"
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="Laisser vide pour conserver l’actuel"
                  autoComplete="email"
                  className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                  Mot de passe actuel
                </span>
                <div className="relative">
                  <input
                    type={showCurrentPwd ? 'text' : 'password'}
                    required
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Requis pour valider"
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPwd((v) => !v)}
                    aria-label={showCurrentPwd ? 'Masquer le mot de passe actuel' : 'Afficher le mot de passe actuel'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7B8580] hover:text-white transition-colors"
                  >
                    {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                  Nouveau mot de passe (optionnel)
                </span>
                <div className="relative">
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    minLength={8}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    autoComplete="new-password"
                    placeholder="8 caractères minimum"
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    aria-label={showNewPwd ? 'Masquer le nouveau mot de passe' : 'Afficher le nouveau mot de passe'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7B8580] hover:text-white transition-colors"
                  >
                    {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
                  Confirmer
                </span>
                <div className="relative">
                  <input
                    type={showConfirmPwd ? 'text' : 'password'}
                    minLength={8}
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Confirmer le nouveau"
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] pl-3.5 pr-10 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd((v) => !v)}
                    aria-label={showConfirmPwd ? 'Masquer la confirmation' : 'Afficher la confirmation'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7B8580] hover:text-white transition-colors"
                  >
                    {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            </div>
            <p className="text-[11px] text-[#7B8580]">
              Vous pouvez modifier uniquement l’e-mail, uniquement le mot de passe, ou les deux en même temps.
            </p>
            <button
              type="submit"
              disabled={pwdSubmitting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] text-xs font-bold transition-colors"
            >
              {pwdSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {pwdSubmitting ? 'Mise à jour…' : 'Mettre à jour les identifiants'}
            </button>
          </form>

          {/* Active session & login history */}
          <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4">
            <h3 className="font-display font-semibold text-base text-white">
              Session active & historique des connexions
            </h3>
            <div className="rounded-xl bg-[#0B0F0C] border border-[#1F5530] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-white">
                    Session actuelle — {adminUser.name} ({adminUser.email})
                  </p>
                  <p className="text-[#9BA59F] tabular-nums">
                    Dernière activité : {formatFullDate(adminUser.lastActiveAt)} à{' '}
                    {formatMessageTime(adminUser.lastActiveAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2A1515] border border-[#4A2222] text-[#FCA5A5] text-xs font-semibold hover:bg-[#381C1C] shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Déconnecter la session
                </button>
              </div>

              {currentDevice && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-3 border-t border-[#1D2B22] text-xs">
                  <div className="flex items-center gap-2 min-w-0 text-[#C8D3CC]">
                    <MonitorSmartphone className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                    <span className="truncate">
                      {currentDevice.deviceName || currentDevice.label} · {currentDevice.os}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0 text-[#C8D3CC]">
                    <Globe className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                    <span className="font-mono tabular-nums truncate">
                      {currentDevice.ip || 'IP indisponible'}
                    </span>
                  </div>
                  <div className="text-[#4ADE80] font-medium tabular-nums sm:text-right">
                    {connectedAdminDevices.length} appareil
                    {connectedAdminDevices.length > 1 ? 's' : ''} connecté
                    {connectedAdminDevices.length > 1 ? 's' : ''}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                Derniers événements d’authentification ({authHistory.length})
              </p>
              {authHistory.length === 0 ? (
                <p className="text-xs text-[#6E7872]">
                  Aucun événement d’authentification enregistré dans cette session.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {authHistory.map((log) => (
                    <li
                      key={log.id}
                      className="rounded-xl bg-[#0B0F0C] border border-[#202924] px-3.5 py-2.5 text-xs flex items-center justify-between gap-3"
                    >
                      <span className="text-[#C8D3CC] truncate">{log.description}</span>
                      <span className="text-[10px] text-[#6E7872] tabular-nums shrink-0">
                        {formatFullDate(log.createdAt)} · {formatMessageTime(log.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl bg-[#1A1610] border border-[#4B3A18] p-3.5 flex items-start gap-2.5 text-xs text-[#FDE68A]">
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                L’application fonctionne actuellement en stockage local navigateur. Le hachage
                sécurisé des mots de passe, le contrôle RBAC serveur et la révocation des sessions
                sur d’autres appareils nécessitent un backend dédié.
              </p>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2A1515] border border-[#4A2222] text-[#FCA5A5] text-xs font-semibold hover:bg-[#381C1C]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser les données locales
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NOTIFICATIONS */}
      {section === 'notifications' && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4">
          <h3 className="font-display font-semibold text-base text-white">
            Préférences de notifications administrateur
          </h3>
          <p className="text-xs text-[#9BA59F]">
            Ces interrupteurs contrôlent réellement les alertes générées dans le centre de notifications.
          </p>
          <div className="space-y-3">
            {[
              {
                key: 'newRequest' as const,
                title: 'Nouvelles demandes de projets',
                desc: 'Créer une alerte à chaque demande soumise par un client.',
              },
              {
                key: 'newUser' as const,
                title: 'Nouvelles inscriptions',
                desc: 'Créer une alerte lorsqu’un nouveau compte client est créé.',
              },
              {
                key: 'newMessage' as const,
                title: 'Nouveaux messages clients',
                desc: 'Notifier lorsqu’un client envoie un message dans Discussions.',
              },
              {
                key: 'projectPublished' as const,
                title: 'Publications de projets',
                desc: 'Enregistrer une notification lorsqu’un projet devient publié.',
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-4 rounded-xl bg-[#0B0F0C] border border-[#202924] p-4 cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{item.title}</p>
                  <p className="text-xs text-[#9BA59F] mt-0.5">{item.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={notifPrefs[item.key]}
                  onChange={(e) =>
                    setNotifPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="accent-[#20D65A] w-4 h-4 shrink-0"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={handleSaveNotifications}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold"
          >
            <Save className="w-4 h-4" />
            Enregistrer les préférences
          </button>
        </div>
      )}

      {/* APPARENCE */}
      {section === 'appearance' && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4">
          <h3 className="font-display font-semibold text-base text-white">Apparence</h3>
          <p className="text-xs text-[#9BA59F]">
            Sélectionnez la couleur d’accent globale stockée dans la variable CSS{' '}
            <code className="font-mono text-[#C8D3CC]">--color-ky-emerald</code>. Certains
            composants utilisant une teinte verte fixe restent en émeraude d’origine.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ACCENT_SWATCHES.map((sw) => {
              const selected = accentColor === sw.color;
              return (
                <button
                  key={sw.color}
                  type="button"
                  onClick={() => setAccentColor(sw.color)}
                  className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-colors ${
                    selected
                      ? 'bg-[#15221B] border-white/60 text-white'
                      : 'bg-[#0B0F0C] border-[#202924] text-[#C8D3CC] hover:border-white/30'
                  }`}
                >
                  <span
                    className="w-7 h-7 rounded-full shrink-0 border border-white/20"
                    style={{ backgroundColor: sw.color }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{sw.label}</p>
                    <p className="text-[10px] font-mono text-[#78827C]">{sw.color}</p>
                  </div>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={handleSaveAppearance}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold"
          >
            <Save className="w-4 h-4" />
            Appliquer l’apparence
          </button>
        </div>
      )}

      {/* INSCRIPTION */}
      {section === 'registration' && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4">
          <h3 className="font-display font-semibold text-base text-white">
            Paramètres d’inscription
          </h3>
          <label className="flex items-center justify-between gap-4 rounded-xl bg-[#0B0F0C] border border-[#202924] p-4 cursor-pointer">
            <div>
              <p className="text-sm font-semibold text-white">
                Autoriser l’inscription de nouveaux comptes clients
              </p>
              <p className="text-xs text-[#9BA59F] mt-0.5">
                Lorsqu’elle est désactivée, toute nouvelle tentative d’inscription est bloquée.
              </p>
            </div>
            <input
              type="checkbox"
              checked={allowReg}
              onChange={(e) => setAllowReg(e.target.checked)}
              className="accent-[#20D65A] w-4 h-4 shrink-0"
            />
          </label>
          <button
            type="button"
            onClick={handleSaveRegistration}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold"
          >
            <Save className="w-4 h-4" />
            Enregistrer
          </button>
        </div>
      )}

      {/* MAINTENANCE */}
      {section === 'maintenance' && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6 space-y-4">
          <h3 className="font-display font-semibold text-base text-white">Maintenance</h3>
          <label className="flex items-center justify-between gap-4 rounded-xl bg-[#0B0F0C] border border-[#202924] p-4 cursor-pointer">
            <div>
              <p className="text-sm font-semibold text-white">Activer la maintenance globale</p>
              <p className="text-xs text-[#9BA59F] mt-0.5">
                Affiche la page de maintenance sur tout l’espace client sans bloquer l’administration.
              </p>
            </div>
            <input
              type="checkbox"
              checked={maintenanceEnabled}
              onChange={(e) => setMaintenanceEnabled(e.target.checked)}
              className="accent-[#20D65A] w-4 h-4 shrink-0"
            />
          </label>

          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
              Maintenance ciblée par zone
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'accueil', label: 'Accueil' },
                  { id: 'explorer', label: 'Explorer' },
                  { id: 'projet', label: 'Projet' },
                  { id: 'discussions', label: 'Discussions' },
                  { id: 'profil', label: 'Profil' },
                ] as { id: ClientTab; label: string }[]
              ).map((mod) => (
                <label
                  key={mod.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0F0C] border border-[#202924] px-3 py-2.5 text-xs text-white cursor-pointer"
                >
                  <span>{mod.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(maintenanceModules[mod.id])}
                    onChange={(e) =>
                      setMaintenanceModules((prev) => ({ ...prev, [mod.id]: e.target.checked }))
                    }
                    className="accent-[#20D65A] w-4 h-4 shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
              Disponibilité estimée (optionnel)
            </span>
            <input
              type="text"
              value={maintenanceEta}
              onChange={(e) => setMaintenanceEta(e.target.value)}
              placeholder="Ex. : aujourd’hui à 18 h 00 GMT"
              className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
            />
          </label>

          <label className="block">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] mb-1.5">
              Message affiché aux visiteurs
            </span>
            <textarea
              rows={3}
              value={maintenanceMessage}
              onChange={(e) => setMaintenanceMessage(e.target.value)}
              className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none resize-none"
            />
          </label>
          <button
            type="button"
            onClick={handleSaveMaintenance}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold"
          >
            <Save className="w-4 h-4" />
            Enregistrer la maintenance
          </button>
        </div>
      )}

      {/* DIAGNOSTIC SERVEUR & MOTEUR */}
      {section === 'diagnostics' && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-5 sm:p-6">
          <AdminDiagnosticsPanel />
        </div>
      )}

      <ConfirmModal
        open={confirmReset}
        destructive
        title="Réinitialiser toutes les données locales ?"
        description="Toutes les données enregistrées dans ce navigateur (projets, demandes, comptes locaux, messages, journaux) seront effacées. L’application reviendra à un état vide propre."
        confirmLabel="Réinitialiser"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          onResetDemo();
          onToast('Données locales réinitialisées (état vide propre).');
        }}
      />
    </div>
  );
}
