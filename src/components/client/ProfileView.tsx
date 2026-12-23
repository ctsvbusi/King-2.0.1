import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Heart,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  Play,
  Plus,
  Settings,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { ActionResult } from '../../hooks/usePlatformStore';
import type { PWAInstallState } from '../../hooks/usePWAInstall';
import type { ProjectItem, ProjectRequest, UserAccount } from '../../types';
import {
  formatBytes,
  formatFullDate,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { Avatar } from '../Avatar';
import { ProjectCardPoster } from '../ProjectCardPoster';
import type { ProjectDetailTab } from '../ProjectDetailModal';
import { PWAInstallProfileItem } from '../PWAInstallPrompt';

interface ProfileViewProps {
  currentUser: UserAccount | null;
  projects: ProjectItem[];
  requests: ProjectRequest[];
  likedProjectIds: string[];
  onRequireAuth: (message: string) => void;
  onUpdateProfile: (
    patch: Partial<Pick<UserAccount, 'avatarColor' | 'avatarUrl'>>,
  ) => void;
  onChangePassword?: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<ActionResult> | ActionResult;
  onToggleLike: (projectId: string) => void;
  onOpenInHome: (project: ProjectItem) => void;
  onOpenDetail: (project: ProjectItem, tab?: ProjectDetailTab) => void;
  onOpenDemo: (project: ProjectItem) => void;
  onValidateProject: (
    requestId: string,
    decision: 'approved' | 'changes_requested',
    note?: string,
  ) => ActionResult;
  onGoNewProject: () => void;
  onLogout: () => void;
  onRevokeAllSessions?: () => Promise<ActionResult<{ revokedCount: number }>>;
  onNotifyToast: (msg: string) => void;
  pwa?: PWAInstallState;
}

const AVATAR_SWATCHES = ['#166534', '#0F766E', '#1D4ED8', '#334155', '#4D7C0F', '#14532D'];

export function ProfileView({
  currentUser,
  projects,
  requests,
  likedProjectIds,
  onRequireAuth,
  onUpdateProfile,
  onChangePassword,
  onToggleLike,
  onOpenInHome,
  onOpenDetail,
  onOpenDemo,
  onValidateProject,
  onGoNewProject,
  onLogout,
  onRevokeAllSessions,
  onNotifyToast,
  pwa,
}: ProfileViewProps) {
  const [tab, setTab] = useState<'projets' | 'likes'>('projets');
  const [editing, setEditing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<ProjectRequest | null>(null);
  const [testingRequestId, setTestingRequestId] = useState<string | null>(null);
  const [validationNote, setValidationNote] = useState('');

  const [editAvatarUrl, setEditAvatarUrl] = useState<string | undefined>(currentUser?.avatarUrl);
  const [editColor, setEditColor] = useState(currentUser?.avatarColor ?? '#166534');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!currentUser) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 pb-28 text-center space-y-5 animate-ky-in">
        <Avatar initials="KY" color="#166534" name="Visiteur" size="xl" fallbackIcon="user" />
        <div className="space-y-2">
          <h1 className="font-display font-bold text-2xl text-white">Votre espace personnel</h1>
          <p className="text-sm text-[#9BA59F] leading-relaxed">
            Connectez-vous pour retrouver vos demandes de projets, vos réalisations aimées et vos
            briefs.
          </p>
        </div>
        <button
          onClick={() => onRequireAuth('Connectez-vous pour accéder à votre profil.')}
          className="px-6 py-3 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] font-semibold text-sm transition-colors"
        >
          Se connecter / S’inscrire
        </button>
        {pwa && !pwa.isInstalled && (
          <div className="max-w-xs mx-auto pt-2">
            <div className="rounded-2xl bg-[#121614] border border-[#222925] overflow-hidden">
              <PWAInstallProfileItem pwa={pwa} onNotify={onNotifyToast} />
            </div>
          </div>
        )}
      </div>
    );
  }

  const myRequests = requests.filter((r) => r.clientId === currentUser.id);
  const myLikedProjects = projects.filter((p) => likedProjectIds.includes(p.id) && p.isPublished);

  const testingRequest = testingRequestId
    ? myRequests.find((r) => r.id === testingRequestId) ?? null
    : null;
  const testingLinkedProject = testingRequest
    ? projects.find(
        (p) =>
          (testingRequest.convertedProjectId && p.id === testingRequest.convertedProjectId) ||
          p.linkedRequestId === testingRequest.id,
      ) ?? null
    : null;

  const openTestModal = (req: ProjectRequest) => {
    setValidationNote(req.clientValidationNote ?? '');
    setTestingRequestId(req.id);
  };

  const handleValidationDecision = (decision: 'approved' | 'changes_requested') => {
    if (!testingRequest) return;
    if (decision === 'changes_requested' && !validationNote.trim()) {
      onNotifyToast('Précisez brièvement les ajustements souhaités.');
      return;
    }
    const res = onValidateProject(testingRequest.id, decision, validationNote);
    if (!res.ok) {
      onNotifyToast(res.error || 'Action impossible.');
      return;
    }
    onNotifyToast(
      decision === 'approved'
        ? 'Projet validé avec succès !'
        : 'Demande de modifications envoyée.',
    );
    setTestingRequestId(null);
  };

  const openEditModal = () => {
    setEditAvatarUrl(currentUser.avatarUrl);
    setEditColor(currentUser.avatarColor);
    setPhotoError(null);
    setIsDragging(false);
    setEditing(true);
  };

  const processSelectedPhoto = (file: File) => {
    setPhotoError(null);
    if (!file.type.startsWith('image/')) {
      setPhotoError('Veuillez sélectionner un fichier image valide (PNG, JPG, WEBP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setPhotoError('Image trop volumineuse (10 Mo maximum).');
      return;
    }

    setIsProcessingPhoto(true);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) {
        setPhotoError('Impossible de lire ce fichier.');
        setIsProcessingPhoto(false);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSize = 512;
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          setEditAvatarUrl(canvas.toDataURL('image/jpeg', 0.88));
        } else {
          setEditAvatarUrl(dataUrl);
        }
        setIsProcessingPhoto(false);
      };
      img.onerror = () => {
        setPhotoError('Ce format d’image n’est pas pris en charge.');
        setIsProcessingPhoto(false);
      };
      img.src = dataUrl;
    };
    reader.onerror = () => {
      setPhotoError('Erreur lors de la lecture de la photo.');
      setIsProcessingPhoto(false);
    };
    reader.readAsDataURL(file);
  };

  const handlePhotoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processSelectedPhoto(file);
    e.target.value = '';
  };

  const handlePhotoDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processSelectedPhoto(file);
  };

  const handleSaveProfile = (e: FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      avatarUrl: editAvatarUrl,
      avatarColor: editColor,
    });
    setEditing(false);
    onNotifyToast('Photo de profil mise à jour.');
  };

  if (editing) {
    return (
      <div className="max-w-lg mx-auto px-4 lg:px-8 py-6 pb-28 lg:pb-12 space-y-6 animate-ky-in">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] flex items-center justify-center text-[#C8D3CC] hover:text-white hover:border-[#20D65A]/60 transition-colors shrink-0"
            aria-label="Retour au profil"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display font-bold text-base sm:text-lg text-white truncate">
            Photo de profil
          </h1>
          <span className="w-10 shrink-0" aria-hidden="true" />
        </div>

        <form
          onSubmit={handleSaveProfile}
          className="rounded-3xl bg-[#121614] border border-[#222925] p-6 sm:p-8 space-y-6"
        >
          <p className="text-center text-xs sm:text-sm text-[#9BA59F]">
            Importez une photo depuis votre appareil ou changez votre couleur d’avatar.
          </p>

          {/* Live Avatar Preview + Direct Click to Upload */}
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="group relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#20D65A]"
              aria-label="Choisir une nouvelle photo de profil"
            >
              {editAvatarUrl ? (
                <img
                  src={editAvatarUrl}
                  alt={currentUser.name}
                  referrerPolicy="no-referrer"
                  className="w-36 h-36 sm:w-40 sm:h-40 rounded-full object-cover border-2 border-[#2B352F] group-hover:border-[#20D65A] transition-colors"
                />
              ) : (
                <div
                  className="w-36 h-36 sm:w-40 sm:h-40 rounded-full flex items-center justify-center font-display font-bold text-4xl text-white border-2 border-white/15 group-hover:border-[#20D65A] select-none transition-colors"
                  style={{
                    background: `radial-gradient(circle at 30% 25%, ${editColor} 0%, #0D1410 100%)`,
                  }}
                >
                  {currentUser.avatarInitials}
                </div>
              )}
              <span className="absolute bottom-1.5 right-1.5 w-10 h-10 rounded-full bg-[#20D65A] group-hover:bg-[#27E564] text-[#080A09] border-2 border-[#121614] flex items-center justify-center shadow-lg transition-colors">
                <Camera className="w-4.5 h-4.5" />
              </span>
            </button>
          </div>

          {/* Drag & Drop / File Picker Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handlePhotoDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`rounded-2xl border border-dashed p-5 text-center cursor-pointer transition-colors space-y-2 ${
              isDragging
                ? 'border-[#20D65A] bg-[#0F2417]'
                : 'border-[#2C3731] bg-[#0B0E0C] hover:border-[#20D65A]/70'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handlePhotoFileChange}
              className="hidden"
            />
            <div className="w-11 h-11 rounded-2xl bg-[#102418] border border-[#1E3B28] text-[#20D65A] flex items-center justify-center mx-auto">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-white">
              {isProcessingPhoto
                ? 'Traitement de la photo...'
                : editAvatarUrl
                  ? 'Changer la photo'
                  : 'Importer une photo'}
            </p>
            <p className="text-[11px] text-[#7E8882]">
              Glissez une image ici ou cliquez pour parcourir (PNG, JPG, WEBP)
            </p>
          </div>

          {photoError && (
            <div
              className="rounded-xl bg-[#2A1515] border border-[#4A2222] px-4 py-2.5 text-xs text-[#FCA5A5]"
              role="alert"
            >
              {photoError}
            </div>
          )}

          {editAvatarUrl && (
            <button
              type="button"
              onClick={() => {
                setEditAvatarUrl(undefined);
                setPhotoError(null);
              }}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#1A1313] border border-[#3E2424] hover:border-[#F87171]/70 text-xs sm:text-sm font-medium text-[#FCA5A5] transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              Retirer la photo
            </button>
          )}

          {/* Avatar Color Swatches (for users without photo) */}
          {!editAvatarUrl && (
            <div className="space-y-2.5 pt-1">
              <span className="block text-center text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                Couleur de l’avatar
              </span>
              <div className="flex items-center justify-center gap-2.5">
                {AVATAR_SWATCHES.map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    onClick={() => setEditColor(sw)}
                    className={`w-9 h-9 rounded-full border-2 transition-transform ${
                      editColor === sw ? 'border-[#20D65A] scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: sw }}
                    aria-label={`Couleur ${sw}`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="flex-1 py-3 rounded-xl border border-[#2A332E] text-sm font-medium text-[#C8D3CC] hover:bg-[#1B221E] transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isProcessingPhoto}
              className="flex-1 py-3 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-50 text-[#080A09] font-bold text-sm transition-colors"
            >
              Enregistrer
            </button>
          </div>
        </form>
      </div>
    );
  }

  const openSettings = () => {
    setShowPassword(false);
    setPasswordFormOpen(false);
    setCurPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPwdError(null);
    setSettingsOpen(true);
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    if (!onChangePassword) return;
    if (!curPwd) {
      setPwdError('Saisissez votre mot de passe actuel.');
      return;
    }
    if (newPwd.trim().length < 8) {
      setPwdError('Le nouveau mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError('La confirmation ne correspond pas au nouveau mot de passe.');
      return;
    }
    const res = await onChangePassword(curPwd, newPwd);
    if (!res.ok) {
      setPwdError(res.error || 'Modification impossible.');
      return;
    }
    setCurPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPasswordFormOpen(false);
    setShowPassword(false);
    onNotifyToast('Mot de passe mis à jour.');
  };

  if (settingsOpen) {
    return (
      <div className="max-w-2xl mx-auto px-4 lg:px-8 py-6 pb-28 lg:pb-12 space-y-6 animate-ky-in">
        {/* Header — TikTok Settings style */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] flex items-center justify-center text-[#C8D3CC] hover:text-white hover:border-[#20D65A]/60 transition-colors shrink-0"
            aria-label="Retour au profil"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display font-bold text-base sm:text-lg text-white truncate">
            Paramètres et confidentialité
          </h1>
          <span className="w-10 shrink-0" aria-hidden="true" />
        </div>

        {/* Section 1: Infos du compte */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8E9892] px-1">
            Informations du compte
          </h2>
          <div className="rounded-2xl bg-[#121614] border border-[#222925] divide-y divide-[#1E2521] px-4 sm:px-5 text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <User className="w-4 h-4 text-[#20D65A]" />
                Nom
              </span>
              <span className="text-white font-medium truncate">{currentUser.name}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <span className="w-4 text-center font-mono text-[#20D65A] font-bold">@</span>
                Pseudo
              </span>
              <span className="text-white truncate">{currentUser.handle}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <Mail className="w-4 h-4 text-[#20D65A]" />
                E-mail
              </span>
              <span className="text-white truncate">{currentUser.email}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <Phone className="w-4 h-4 text-[#20D65A]" />
                Téléphone
              </span>
              <span className="text-white tabular-nums truncate">
                {currentUser.phone || 'Non renseigné'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <MapPin className="w-4 h-4 text-[#20D65A]" />
                Localisation
              </span>
              <span className="text-white truncate">{currentUser.location}</span>
            </div>
            {currentUser.website && (
              <div className="flex items-center justify-between gap-3 py-3.5">
                <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                  <ExternalLink className="w-4 h-4 text-[#20D65A]" />
                  Site web
                </span>
                <span className="text-[#20D65A] truncate">{currentUser.website}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <CalendarClock className="w-4 h-4 text-[#20D65A]" />
                Membre depuis
              </span>
              <span className="text-white tabular-nums text-right">
                {formatFullDate(currentUser.createdAt)}
              </span>
            </div>
          </div>
        </section>

        {/* Section 2: Sécurité & mot de passe */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8E9892] px-1">
            Sécurité et mot de passe
          </h2>
          <div className="rounded-2xl bg-[#121614] border border-[#222925] divide-y divide-[#1E2521] px-4 sm:px-5">
            <div className="flex items-center justify-between gap-3 py-3.5 text-xs sm:text-sm">
              <span className="inline-flex items-center gap-2.5 text-[#8E9892] shrink-0">
                <Lock className="w-4 h-4 text-[#20D65A]" />
                Mot de passe
              </span>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-white font-mono text-xs truncate">
                  {currentUser.password
                    ? showPassword
                      ? currentUser.password
                      : '•'.repeat(Math.min(Math.max(currentUser.password.length, 8), 12))
                    : 'Non renseigné'}
                </span>
                {currentUser.password && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="p-1.5 rounded-lg bg-[#1A201D] border border-[#2A332E] text-[#9BA59F] hover:text-white hover:border-[#20D65A]/50 transition-colors shrink-0"
                      title={showPassword ? 'Masquer' : 'Afficher'}
                      aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(currentUser.password).then(
                          () => onNotifyToast('Mot de passe copié.'),
                          () => onNotifyToast('Impossible de copier le mot de passe.'),
                        );
                      }}
                      className="p-1.5 rounded-lg bg-[#1A201D] border border-[#2A332E] text-[#9BA59F] hover:text-white hover:border-[#20D65A]/50 transition-colors shrink-0"
                      title="Copier le mot de passe"
                      aria-label="Copier le mot de passe"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {onChangePassword && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordFormOpen((prev) => !prev);
                    setPwdError(null);
                  }}
                  className="w-full flex items-center justify-between gap-3 py-3.5 text-left text-xs sm:text-sm text-white hover:text-[#20D65A] transition-colors"
                >
                  <span className="font-medium">Modifier le mot de passe</span>
                  <ChevronRight
                    className={`w-4 h-4 text-[#78827C] transition-transform ${
                      passwordFormOpen ? 'rotate-90 text-[#20D65A]' : ''
                    }`}
                  />
                </button>
                {passwordFormOpen && (
                  <form onSubmit={handlePasswordSubmit} className="pb-4 space-y-3">
                    <input
                      type="password"
                      value={curPwd}
                      onChange={(e) => setCurPwd(e.target.value)}
                      placeholder="Mot de passe actuel"
                      className="w-full rounded-xl bg-[#0B0E0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
                    />
                    <input
                      type="password"
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      placeholder="Nouveau mot de passe (8 caractères min.)"
                      className="w-full rounded-xl bg-[#0B0E0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
                    />
                    <input
                      type="password"
                      value={confirmPwd}
                      onChange={(e) => setConfirmPwd(e.target.value)}
                      placeholder="Confirmer le nouveau mot de passe"
                      className="w-full rounded-xl bg-[#0B0E0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
                    />
                    {pwdError && (
                      <p className="text-xs text-[#FCA5A5]" role="alert">
                        {pwdError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordFormOpen(false);
                          setPwdError(null);
                        }}
                        className="px-3.5 py-2 rounded-xl border border-[#2A332E] text-xs font-medium text-[#C8D3CC] hover:bg-[#1B221E] transition-colors"
                      >
                        Annuler
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors"
                      >
                        Enregistrer
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Section 3: Actions rapides (TikTok style) */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8E9892] px-1">
            Connexion et accès
          </h2>
          <div className="rounded-2xl bg-[#121614] border border-[#222925] divide-y divide-[#1E2521] overflow-hidden">
            {pwa && <PWAInstallProfileItem pwa={pwa} onNotify={onNotifyToast} />}
            {onRevokeAllSessions && (
              <button
                type="button"
                onClick={async () => {
                  const res = await onRevokeAllSessions();
                  if (!res.ok) {
                    onNotifyToast(res.error || 'Impossible de révoquer les sessions.');
                    return;
                  }
                  const count = res.data?.revokedCount ?? 0;
                  onNotifyToast(
                    count > 0
                      ? `${count} session(s) révoquée(s) sur tous vos appareils.`
                      : 'Toutes vos sessions ont été révoquées.',
                  );
                }}
                className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-left text-sm text-[#FCD34D] hover:bg-[#231F12] transition-colors"
              >
                <span className="inline-flex items-center gap-2.5 font-medium">
                  <Lock className="w-4 h-4" />
                  Déconnecter tous mes appareils
                </span>
                <ChevronRight className="w-4 h-4 text-[#FCD34D]/70" />
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-left text-sm text-[#FCA5A5] hover:bg-[#231515] transition-colors"
            >
              <span className="inline-flex items-center gap-2.5 font-medium">
                <LogOut className="w-4 h-4" />
                Se déconnecter
              </span>
              <ChevronRight className="w-4 h-4 text-[#F87171]/70" />
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 lg:px-8 py-6 pb-28 lg:pb-12 space-y-6 animate-ky-in">
      {/* Top Identity Row */}
      <div className="relative flex flex-col items-center text-center space-y-4">
        <button
          type="button"
          onClick={openSettings}
          className="absolute top-0 right-0 w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/60 flex items-center justify-center text-[#C8D3CC] hover:text-white transition-colors"
          aria-label="Paramètres et confidentialité"
          title="Paramètres et confidentialité"
        >
          <Settings className="w-5 h-5" />
        </button>
        <Avatar
          initials={currentUser.avatarInitials}
          color={currentUser.avatarColor}
          avatarUrl={currentUser.avatarUrl}
          name={currentUser.name}
          size="xl"
          verified={currentUser.verified}
          fallbackIcon="user"
        />

        <div className="space-y-1">
          <div className="flex items-center justify-center gap-2">
            <h1 className="font-display font-bold text-2xl text-white">{currentUser.name}</h1>
          </div>
          <p className="text-sm font-medium text-[#C8D3CC] flex items-center justify-center gap-1.5">
            {currentUser.handle}
            {currentUser.verified && (
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#38BDF8] text-[#080A09]">
                <Check className="w-2.5 h-2.5 stroke-[3]" />
              </span>
            )}
          </p>
        </div>

        {/* 2 Counters */}
        <div className="flex items-center justify-center divide-x divide-[#222925] w-full max-w-[260px]">
          <div className="flex-1 px-4">
            <div className="font-display font-bold text-xl text-white tabular-nums">
              {myRequests.length}
            </div>
            <div className="text-xs text-[#9BA59F]">Projets</div>
          </div>
          <div className="flex-1 px-4">
            <div className="font-display font-bold text-xl text-white tabular-nums">
              {myLikedProjects.length}
            </div>
            <div className="text-xs text-[#9BA59F]">Likes</div>
          </div>
        </div>

        {/* Action buttons — exact mockup #5 */}
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            onClick={openEditModal}
            className="px-4 py-2 rounded-xl bg-[#181D1A] border border-[#28322C] text-xs sm:text-sm font-medium text-white hover:border-[#3A4740] transition-colors whitespace-nowrap"
          >
            Modifier le profil
          </button>
          <button
            onClick={onGoNewProject}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Nouveau projet
          </button>
        </div>

        {/* Quick account actions */}
        <div className="flex items-center gap-3 pt-1">
          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#2A332E] text-xs font-medium text-[#9BA59F] hover:text-white hover:border-[#4A2222] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Déconnexion
          </button>
        </div>
      </div>

      {/* Tabs — 2 onglets conformes au PRD */}
      <div className="border-b border-[#1E2521] grid grid-cols-2">
        {[
          { id: 'projets' as const, label: 'Mes projets', icon: Briefcase },
          { id: 'likes' as const, label: 'Mes likes', icon: Heart },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative flex flex-col sm:flex-row items-center justify-center gap-1.5 py-3 text-xs sm:text-sm font-medium transition-colors ${
                active ? 'text-white' : 'text-[#848E88] hover:text-[#C8D3CC]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#20D65A]' : ''}`} />
              <span className="truncate">{item.label}</span>
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#20D65A] rounded-full" />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {tab === 'projets' && (
        myRequests.length === 0 ? (
          <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center space-y-3">
            <Briefcase className="w-7 h-7 text-[#6E7872] mx-auto" />
            <p className="font-display font-semibold text-white">Aucun projet soumis</p>
            <p className="text-xs text-[#9BA59F]">
              Proposez une idée depuis l’onglet Projet pour la retrouver ici.
            </p>
            <button
              type="button"
              onClick={onGoNewProject}
              className="inline-flex items-center gap-1.5 mt-1 px-4 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Nouveau projet
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 sm:gap-4">
            {myRequests.map((req) => {
              const st = getRequestStatusMeta(req.status);
              const linkedProject = projects.find(
                (p) =>
                  (req.convertedProjectId && p.id === req.convertedProjectId) ||
                  p.linkedRequestId === req.id
              );
              const publishedProject = linkedProject?.isPublished ? linkedProject : undefined;
              const isReadyToTest = linkedProject?.status === 'completed';

              return (
                <div
                  key={req.id}
                  onClick={() => {
                    if (publishedProject) onOpenInHome(publishedProject);
                    else setSelectedRequest(req);
                  }}
                  className="group rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/50 overflow-hidden flex flex-col cursor-pointer transition-all"
                >
                  <div className="relative aspect-[4/3.2] overflow-hidden bg-[#0A0E0C]">
                    <ProjectCardPoster
                      project={linkedProject}
                      title={req.projectName}
                      type={req.type}
                      subtitle={
                        req.projectSubtype ||
                        (req.type === 'application' ? 'Application' : 'Site web')
                      }
                      attachments={req.attachments}
                      allowUnpublished
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141816]/85 via-transparent to-transparent" />
                    <span
                      className={`absolute bottom-2 left-2 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${st.bgClass} ${st.textClass}`}
                    >
                      {st.label}
                    </span>
                    {req.clientValidation === 'approved' && (
                      <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#102E1A]/95 border border-[#20D65A]/50 text-[10px] font-semibold text-[#7EF0A2]">
                        <CheckCircle2 className="w-3 h-3" />
                        Validé
                      </span>
                    )}
                    {req.clientValidation === 'changes_requested' && (
                      <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2E220D]/95 border border-[#F59E0B]/50 text-[10px] font-semibold text-[#FCD34D]">
                        <AlertCircle className="w-3 h-3" />
                        À ajuster
                      </span>
                    )}
                  </div>
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-display font-semibold text-sm text-white truncate">
                        {req.projectName}
                      </p>
                      <p className="text-[11px] text-[#9BA59F] truncate">
                        {req.projectSubtype ||
                          (req.type === 'application' ? 'Application' : 'Site web')}{' '}
                        · {req.code}
                      </p>
                      <p className="text-[10px] text-[#6E7872] truncate">{req.budget}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (publishedProject) onOpenDetail(publishedProject, 'description');
                          else setSelectedRequest(req);
                        }}
                        className="px-2 py-1.5 rounded-lg bg-[#1C2420] border border-[#2C3731] hover:border-[#20D65A] hover:text-[#20D65A] text-[11px] font-semibold text-white transition-colors truncate"
                      >
                        Détails
                      </button>
                      <button
                        type="button"
                        disabled={!isReadyToTest}
                        title={
                          isReadyToTest
                            ? 'Tester et valider votre projet terminé'
                            : 'Disponible une fois le projet terminé'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isReadyToTest) openTestModal(req);
                        }}
                        className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-colors truncate ${
                          isReadyToTest
                            ? 'bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] cursor-pointer'
                            : 'bg-[#171C19] border border-[#252D28] text-[#626C66] cursor-not-allowed'
                        }`}
                      >
                        <Play className="w-3 h-3 fill-current shrink-0" />
                        <span>Tester</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {tab === 'likes' && (
        myLikedProjects.length === 0 ? (
          <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center space-y-2">
            <Heart className="w-7 h-7 text-[#6E7872] mx-auto" />
            <p className="font-display font-semibold text-white">Aucun projet aimé</p>
            <p className="text-xs text-[#9BA59F]">
              Parcourez la galerie Explorer pour enregistrer vos coups de cœur.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 sm:gap-4">
            {myLikedProjects.map((project) => (
              <div
                key={project.id}
                onClick={() => onOpenInHome(project)}
                className="group rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/50 overflow-hidden flex flex-col cursor-pointer transition-all"
              >
                <div className="relative aspect-[4/3.2] overflow-hidden bg-[#0A0E0C]">
                  <ProjectCardPoster project={project} />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141816]/85 via-transparent to-transparent" />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLike(project.id);
                    }}
                    className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 border border-[#20D65A]/50 flex items-center justify-center hover:bg-black/80 transition-colors"
                    aria-label="Retirer le like"
                  >
                    <Heart className="w-3.5 h-3.5 fill-[#20D65A] text-[#20D65A]" />
                  </button>
                  <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-[#102E1A]/90 border border-[#20D65A]/40 text-[10px] font-medium text-[#7EF0A2]">
                    Projet aimé
                  </span>
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="font-display font-semibold text-sm text-white truncate">
                      {project.title}
                    </p>
                    <p className="text-[11px] text-[#9BA59F] truncate mt-0.5">{project.subtitle}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-[#6E7872] truncate">{project.category}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDetail(project, 'description');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1C2420] border border-[#2C3731] hover:border-[#20D65A] hover:text-[#20D65A] text-[11px] font-semibold text-white transition-colors shrink-0"
                    >
                      Détails
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Request Detail Modal */}
      {selectedRequest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-ky-in"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedRequest(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl bg-[#121614] border border-[#253029] overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-[#1E2521] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-[#6E7872]">
                    {selectedRequest.code}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      getRequestStatusMeta(selectedRequest.status).bgClass
                    } ${getRequestStatusMeta(selectedRequest.status).textClass}`}
                  >
                    {getRequestStatusMeta(selectedRequest.status).label}
                  </span>
                </div>
                <h2 className="font-display font-bold text-xl text-white mt-1 truncate">
                  {selectedRequest.projectName}
                </h2>
                <p className="text-xs text-[#9BA59F] mt-0.5">
                  {selectedRequest.projectSubtype ||
                    (selectedRequest.type === 'application' ? 'Application' : 'Site web')}{' '}
                  · Envoyée le {formatFullDate(selectedRequest.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="p-1.5 rounded-lg text-[#9BA59F] hover:text-white shrink-0"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-sm">
              <div className="space-y-1">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                  Description
                </h3>
                <p className="text-[#E4ECE6] leading-relaxed">{selectedRequest.description}</p>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="rounded-xl bg-[#141816] border border-[#222925] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#78827C]">
                    Délai souhaité
                  </span>
                  <span className="block text-xs font-medium text-white mt-1">
                    {selectedRequest.timeline}
                  </span>
                </div>
                <div className="rounded-xl bg-[#141816] border border-[#222925] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#78827C]">
                    Budget estimé
                  </span>
                  <span className="block text-xs font-medium text-[#20D65A] mt-1">
                    {selectedRequest.budget}
                  </span>
                </div>
              </div>

              {selectedRequest.attachments.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                    Pièces jointes
                  </h3>
                  <ul className="space-y-1.5">
                    {selectedRequest.attachments.map((file) => (
                      <li
                        key={file.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#141816] border border-[#222925] text-xs"
                      >
                        <span className="flex items-center gap-2 text-white truncate">
                          <Paperclip className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                          <span className="truncate">{file.name}</span>
                        </span>
                        <span className="text-[#6E7872] font-mono shrink-0">
                          {formatBytes(file.size)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-[#1E2521] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="px-5 py-2.5 rounded-xl bg-[#1C2420] border border-[#2C3731] hover:border-[#20D65A] text-xs font-semibold text-white transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Test & Validation Modal (z-40 so InteractiveDemoModal renders above at z-50) */}
      {testingRequest && testingLinkedProject && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-ky-in"
          role="dialog"
          aria-modal="true"
          onClick={() => setTestingRequestId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl bg-[#121614] border border-[#253029] overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-[#1E2521] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-[#6E7872]">
                    {testingRequest.code}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#102E1A] border border-[#20D65A]/45 text-[#7EF0A2]">
                    Projet terminé
                  </span>
                </div>
                <h2 className="font-display font-bold text-xl text-white mt-1 truncate">
                  {testingRequest.projectName}
                </h2>
                <p className="text-xs text-[#9BA59F] mt-0.5">
                  Testez la démo interactive puis validez votre projet ou demandez des ajustements.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTestingRequestId(null)}
                className="p-1.5 rounded-lg text-[#9BA59F] hover:text-white shrink-0"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
              {testingRequest.clientValidation === 'approved' && (
                <div className="flex items-start gap-2.5 rounded-xl bg-[#0F2417] border border-[#20D65A]/45 p-3.5 text-xs text-[#B6F7CB]">
                  <CheckCircle2 className="w-4 h-4 text-[#20D65A] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">Vous avez validé ce projet</p>
                    {testingRequest.clientValidatedAt && (
                      <p className="text-[#9BD4AE] mt-0.5">
                        Le {formatFullDate(testingRequest.clientValidatedAt)}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {testingRequest.clientValidation === 'changes_requested' && (
                <div className="flex items-start gap-2.5 rounded-xl bg-[#261D0D] border border-[#F59E0B]/40 p-3.5 text-xs text-[#FDE68A]">
                  <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-white">Modifications demandées</p>
                    {testingRequest.clientValidationNote && (
                      <p className="text-[#FCD34D] mt-0.5">{testingRequest.clientValidationNote}</p>
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => onOpenDemo(testingLinkedProject)}
                className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl bg-[#18221D] border border-[#20D65A]/55 hover:bg-[#1E2C24] text-white font-semibold text-sm transition-colors"
              >
                <Play className="w-4 h-4 text-[#20D65A] fill-current" />
                Lancer le test interactif
              </button>

              <label className="block space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                  Commentaire ou ajustements souhaités (requis pour refuser)
                </span>
                <textarea
                  rows={3}
                  value={validationNote}
                  onChange={(e) => setValidationNote(e.target.value)}
                  placeholder="Ex. : Le design est parfait, ou indiquez les éléments à corriger..."
                  className="w-full rounded-xl bg-[#141816] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none resize-none"
                />
              </label>
            </div>

            <div className="p-4 border-t border-[#1E2521] flex flex-col sm:flex-row gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleValidationDecision('changes_requested')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-[#1C201D] border border-[#3E3524] hover:border-[#F59E0B] text-xs sm:text-sm font-semibold text-[#FCD34D] transition-colors"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                À modifier
              </button>
              <button
                type="button"
                onClick={() => handleValidationDecision('approved')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-xs sm:text-sm font-bold text-[#080A09] transition-colors"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Valider le projet
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
