import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Ban,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Heart,
  Laptop,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  MonitorSmartphone,
  Phone,
  RotateCcw,
  Search,
  Smartphone,
  Tablet,
  Trash2,
  User,
} from 'lucide-react';
import type {
  AuditLogEntry,
  ChatMessage,
  Conversation,
  LikeRecord,
  ProjectItem,
  ProjectRequest,
  UserAccount,
} from '../../types';
import {
  formatFullDate,
  formatMessageTime,
  formatRelativeDate,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { Avatar } from '../Avatar';
import { ConfirmModal } from '../ConfirmModal';

interface AdminUsersProps {
  users: UserAccount[];
  projects?: ProjectItem[];
  requests: ProjectRequest[];
  likes: LikeRecord[];
  conversations: Conversation[];
  messages: ChatMessage[];
  auditLogs?: AuditLogEntry[];
  initialSelectedUserId?: string | null;
  onClearInitialSelected?: () => void;
  onToggleStatus: (userId: string, reason?: string) => void;
  onDeleteUser: (userId: string) => void;
  onRestoreUser: (userId: string) => void;
  onDisconnectDevice?: (userId: string, deviceId: string) => void;
  onContactClient: (clientId: string, subject?: string) => void;
  onOpenRequest: (requestId: string) => void;
  onToast: (msg: string) => void;
}

type UserFilter = 'all' | 'active' | 'suspended' | 'new' | 'deleted';
type ProfileTab = 'demandes' | 'conversations' | 'infos' | 'appareils';

export function AdminUsers({
  users,
  projects = [],
  requests,
  likes,
  conversations,
  messages,
  auditLogs = [],
  initialSelectedUserId,
  onClearInitialSelected,
  onToggleStatus,
  onDeleteUser,
  onRestoreUser,
  onDisconnectDevice,
  onContactClient,
  onOpenRequest,
  onToast,
}: AdminUsersProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'oldest' | 'alpha'>('recent');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialSelectedUserId ?? null);
  const [profileTab, setProfileTab] = useState<ProfileTab>('demandes');
  const [showPassword, setShowPassword] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<UserAccount | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  useEffect(() => {
    if (!initialSelectedUserId) return;
    setProfileTab('demandes');
    setShowPassword(false);
    setSelectedUserId(initialSelectedUserId);
    onClearInitialSelected?.();
  }, [initialSelectedUserId, onClearInitialSelected]);

  const openUserProfile = (userId: string) => {
    setProfileTab('demandes');
    setShowPassword(false);
    setSelectedUserId(userId);
  };

  const clientUsers = useMemo(() => users.filter((u) => u.role === 'client'), [users]);
  const selectedUser = selectedUserId
    ? clientUsers.find((u) => u.id === selectedUserId) ?? null
    : null;

  const counts = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400_000;
    const nonDeleted = clientUsers.filter((u) => !u.deletedAt);
    return {
      total: nonDeleted.length,
      active: nonDeleted.filter((u) => u.status === 'active').length,
      suspended: nonDeleted.filter((u) => u.status === 'suspended').length,
      recent: nonDeleted.filter((u) => +new Date(u.createdAt) >= weekAgo).length,
      deleted: clientUsers.filter((u) => Boolean(u.deletedAt)).length,
    };
  }, [clientUsers]);

  const filtered = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400_000;
    const q = search.trim().toLowerCase();
    const list = clientUsers.filter((u) => {
      if (filter === 'deleted') {
        if (!u.deletedAt) return false;
      } else {
        if (u.deletedAt) return false;
        if (filter === 'active' && u.status !== 'active') return false;
        if (filter === 'suspended' && u.status !== 'suspended') return false;
        if (filter === 'new' && +new Date(u.createdAt) < weekAgo) return false;
      }
      if (
        q &&
        !`${u.name} ${u.email} ${u.phone ?? ''} ${u.handle}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (sortBy === 'oldest') {
      return [...list].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    }
    if (sortBy === 'alpha') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    }
    return [...list].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }, [clientUsers, search, filter, sortBy]);

  const activeUserRequests = selectedUser
    ? [...requests]
        .filter((r) => r.clientId === selectedUser.id)
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    : [];
  const activeUserLikeRecords = selectedUser
    ? likes.filter((l) => l.userId === selectedUser.id)
    : [];
  const activeUserLikes = activeUserLikeRecords.length;
  const activeUserLikedProjects = selectedUser
    ? activeUserLikeRecords
        .map((like) => ({
          like,
          project: projects.find((p) => p.id === like.projectId),
        }))
        .filter((entry): entry is { like: LikeRecord; project: ProjectItem } => Boolean(entry.project))
    : [];
  const activeUserConvs = selectedUser
    ? conversations.filter((c) => c.clientId === selectedUser.id)
    : [];
  const activeUserLogs = selectedUser
    ? auditLogs
        .filter(
          (l) =>
            l.actorName === selectedUser.name ||
            l.targetName === selectedUser.name ||
            l.description.toLowerCase().includes(selectedUser.email.toLowerCase()),
        )
        .slice(0, 8)
    : [];

  const filterTabs: { id: UserFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Tous', count: counts.total },
    { id: 'active', label: 'Actifs', count: counts.active },
    { id: 'suspended', label: 'Suspendus', count: counts.suspended },
    { id: 'new', label: 'Nouveaux (7 j)', count: counts.recent },
    { id: 'deleted', label: 'Supprimés', count: counts.deleted },
  ];

  const modals = (
    <>
      {/* Suspend modal with optional reason */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-ky-in"
          role="dialog"
          aria-modal="true"
          onClick={() => setSuspendTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#101412] border border-[#242D28] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="font-display font-bold text-lg text-white">
                Suspendre {suspendTarget.name} ?
              </h3>
              <p className="text-xs text-[#9BA59F] mt-1">
                L’utilisateur ne pourra plus se connecter tant que son compte reste suspendu.
              </p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                Motif de suspension (optionnel)
              </span>
              <textarea
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Ex. Comportement inapproprié, demande client..."
                className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#FBBF24] outline-none resize-none"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="px-4 py-2 rounded-xl bg-[#18201B] border border-[#2C3731] text-xs font-medium text-white"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleStatus(suspendTarget.id, suspendReason);
                  onToast(`${suspendTarget.name} a été suspendu.`);
                  setSuspendTarget(null);
                }}
                className="px-4 py-2 rounded-xl bg-[#FBBF24] hover:bg-[#FCD34D] text-[#080A09] text-xs font-bold"
              >
                Confirmer la suspension
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        destructive
        title="Supprimer ce compte client ?"
        description={`Le compte de ${deleteTarget?.name ?? ''} (${deleteTarget?.email ?? ''}) sera déplacé dans la liste « Supprimés » tout en conservant son historique d’échanges et de demandes.`}
        confirmLabel="Supprimer"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteUser(deleteTarget.id);
            if (selectedUserId === deleteTarget.id) {
              setSelectedUserId(null);
            }
            onToast('Compte déplacé dans les utilisateurs supprimés.');
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );

  if (selectedUser) {
    const isDeleted = Boolean(selectedUser.deletedAt);
    const totalMessages = activeUserConvs.reduce(
      (sum, conv) => sum + messages.filter((m) => m.conversationId === conv.id).length,
      0,
    );
    const userDevices = [...(selectedUser.devices ?? [])].sort(
      (a, b) => +new Date(b.lastActiveAt) - +new Date(a.lastActiveAt),
    );
    const connectedDevices = userDevices.filter((d) => d.isConnected);
    const disconnectedDevices = userDevices.filter((d) => !d.isConnected);

    return (
      <div className="max-w-4xl mx-auto py-2 sm:py-4 pb-10 space-y-6 animate-ky-in">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedUserId(null)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#141816] border border-[#222925] text-xs sm:text-sm font-medium text-[#C8D3CC] hover:text-white hover:border-[#20D65A]/60 transition-colors shrink-0"
            aria-label="Retour aux utilisateurs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Utilisateurs</span>
          </button>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 ${
              isDeleted
                ? 'bg-[#251A1A] border-[#4A2C2C] text-[#FCA5A5]'
                : selectedUser.status === 'active'
                  ? 'bg-[#102E1A] border-[#1F5530] text-[#4ADE80]'
                  : 'bg-[#2A1515] border-[#4A2222] text-[#F87171]'
            }`}
          >
            {isDeleted ? 'Supprimé' : selectedUser.status === 'active' ? 'Actif' : 'Suspendu'}
          </span>
        </div>

        {/* Centered Profile Hero — inspired by Client ProfileView */}
        <div className="flex flex-col items-center text-center space-y-4 pt-2">
          <Avatar
            initials={selectedUser.avatarInitials}
            color={selectedUser.avatarColor}
            avatarUrl={selectedUser.avatarUrl}
            name={selectedUser.name}
            size="xl"
            verified={selectedUser.verified}
          />

          <div className="space-y-1 max-w-xl">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white">
              {selectedUser.name}
            </h2>
            <p className="text-sm font-medium text-[#C8D3CC] flex items-center justify-center gap-1.5">
              <span>{selectedUser.handle}</span>
              {selectedUser.verified && (
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#38BDF8] text-[#080A09]">
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              )}
            </p>
            <p className="text-xs text-[#8E9892] flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-0.5">
              <span>{selectedUser.email}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedUser.location}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Actif {formatRelativeDate(selectedUser.lastActiveAt)}
              </span>
            </p>
          </div>

          {selectedUser.suspensionReason && !isDeleted && selectedUser.status === 'suspended' && (
            <p className="text-xs text-[#FCD34D] bg-[#261D0D] border border-[#4B3A18] rounded-xl px-3.5 py-2 max-w-lg">
              Motif de suspension : {selectedUser.suspensionReason}
            </p>
          )}

          {isDeleted && selectedUser.deletedAt && (
            <p className="text-xs text-[#FCA5A5] bg-[#251A1A] border border-[#4A2C2C] rounded-xl px-3.5 py-2 max-w-lg tabular-nums">
              Compte supprimé le {formatFullDate(selectedUser.deletedAt)}. Son historique reste
              consultable ci-dessous.
            </p>
          )}

          {/* Counters strip */}
          <div className="flex items-center justify-center divide-x divide-[#222925] w-full max-w-[340px]">
            <div className="flex-1 px-4">
              <div className="font-display font-bold text-xl text-white tabular-nums">
                {activeUserRequests.length}
              </div>
              <div className="text-xs text-[#9BA59F]">Demandes</div>
            </div>
            <div className="flex-1 px-4">
              <div className="font-display font-bold text-xl text-white tabular-nums">
                {activeUserLikes}
              </div>
              <div className="text-xs text-[#9BA59F]">Likes</div>
            </div>
            <div className="flex-1 px-4">
              <div className="font-display font-bold text-xl text-white tabular-nums">
                {totalMessages}
              </div>
              <div className="text-xs text-[#9BA59F]">Messages</div>
            </div>
          </div>

          {/* Primary & account actions */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {isDeleted ? (
              <button
                type="button"
                onClick={() => {
                  onRestoreUser(selectedUser.id);
                  onToast(`${selectedUser.name} a été restauré.`);
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                Restaurer ce compte
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onContactClient(selectedUser.id)}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  Contacter
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedUser.status === 'active') {
                      setSuspendReason('');
                      setSuspendTarget(selectedUser);
                    } else {
                      onToggleStatus(selectedUser.id);
                      onToast(`${selectedUser.name} a été réactivé.`);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#181D1A] border border-[#28322C] hover:border-[#3A4740] text-xs sm:text-sm font-medium text-white transition-colors whitespace-nowrap"
                >
                  {selectedUser.status === 'active' ? (
                    <>
                      <Ban className="w-4 h-4 text-[#FBBF24] shrink-0" />
                      Suspendre
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4 text-[#20D65A] shrink-0" />
                      Réactiver
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(selectedUser)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D1414] border border-[#3E2424] hover:border-[#F87171]/70 text-xs sm:text-sm font-medium text-[#FCA5A5] transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  Supprimer
                </button>
              </>
            )}
          </div>
        </div>

        {/* Underline Tabs — inspired by Client ProfileView */}
        <div className="border-b border-[#1E2521] flex items-stretch overflow-x-auto no-scrollbar">
          {[
            { id: 'demandes' as const, label: 'Demandes', icon: Briefcase },
            { id: 'conversations' as const, label: 'Conversations', icon: MessageCircle },
            { id: 'infos' as const, label: 'Informations', icon: User },
            { id: 'appareils' as const, label: 'Appareils', icon: MonitorSmartphone },
          ].map((item) => {
            const Icon = item.icon;
            const active = profileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setProfileTab(item.id)}
                className={`relative flex-1 shrink-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-3 sm:px-4 py-3 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? 'text-white' : 'text-[#848E88] hover:text-[#C8D3CC]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#20D65A]' : ''}`} />
                <span>{item.label}</span>
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#20D65A] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        {profileTab === 'demandes' && (
          activeUserRequests.length === 0 ? (
            <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center space-y-2">
              <Briefcase className="w-7 h-7 text-[#6E7872] mx-auto" />
              <p className="font-display font-semibold text-white">Aucune demande soumise</p>
              <p className="text-xs text-[#9BA59F]">
                Les demandes de projets envoyées par ce client apparaîtront ici.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {activeUserRequests.map((req) => {
                const st = getRequestStatusMeta(req.status);
                return (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => onOpenRequest(req.id)}
                    className="group text-left rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/55 p-4 flex flex-col justify-between gap-4 transition-colors"
                  >
                    <div className="space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono text-[#78827C] truncate">
                          {req.code}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${st.bgClass} ${st.textClass}`}
                        >
                          {st.label}
                        </span>
                      </div>
                      <div>
                        <p className="font-display font-semibold text-sm text-white group-hover:text-[#20D65A] transition-colors truncate">
                          {req.projectName}
                        </p>
                        <p className="text-xs text-[#9BA59F] truncate mt-0.5">
                          {req.projectSubtype ||
                            (req.type === 'application' ? 'Application' : 'Site web')}
                          {req.attachments.length > 0
                            ? ` · ${req.attachments.length} pièce${req.attachments.length > 1 ? 's' : ''}`
                            : ''}
                        </p>
                        {req.clientValidation === 'approved' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#7EF0A2] mt-1">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            Validé par le client
                          </span>
                        )}
                        {req.clientValidation === 'changes_requested' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#FCD34D] mt-1">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            À ajuster
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#1E2521] text-xs">
                      <span className="font-semibold text-[#20D65A] tabular-nums truncate">
                        {req.budget || 'À définir'}
                      </span>
                      <span className="text-[11px] text-[#78827C] tabular-nums shrink-0">
                        {formatFullDate(req.createdAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        )}

        {profileTab === 'conversations' && (
          activeUserConvs.length === 0 ? (
            <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center space-y-3">
              <MessageCircle className="w-7 h-7 text-[#6E7872] mx-auto" />
              <p className="font-display font-semibold text-white">Aucune conversation</p>
              <p className="text-xs text-[#9BA59F]">
                Démarrez un échange direct avec ce client pour suivre son projet.
              </p>
              {!isDeleted && (
                <button
                  type="button"
                  onClick={() => onContactClient(selectedUser.id)}
                  className="inline-flex items-center gap-1.5 mt-1 px-4 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Envoyer un message
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {activeUserConvs.map((conv) => {
                const msgCount = messages.filter((m) => m.conversationId === conv.id).length;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => onContactClient(selectedUser.id, conv.subject)}
                    className="group text-left rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/55 p-4 space-y-2 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-display font-semibold text-sm text-white group-hover:text-[#20D65A] transition-colors truncate">
                        {conv.subject}
                      </span>
                      <span className="text-[11px] text-[#78827C] tabular-nums shrink-0">
                        {msgCount} msg
                      </span>
                    </div>
                    <p className="text-xs text-[#9BA59F] line-clamp-2 leading-relaxed">
                      {conv.lastMessageText || 'Aucun message pour le moment.'}
                    </p>
                    <p className="text-[11px] text-[#6E7872] tabular-nums pt-1">
                      {formatRelativeDate(conv.lastMessageAt)}
                    </p>
                  </button>
                );
              })}
            </div>
          )
        )}

        {profileTab === 'infos' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Coordonnées */}
            <section className="rounded-2xl bg-[#141816] border border-[#222925] p-5 space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA59F] pb-3">
                Coordonnées du compte
              </h3>
              <div className="divide-y divide-[#1E2521] text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <User className="w-4 h-4 text-[#20D65A]" />
                    Nom
                  </span>
                  <span className="text-white truncate">{selectedUser.name}</span>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <Mail className="w-4 h-4 text-[#20D65A]" />
                    E-mail
                  </span>
                  <span className="text-white truncate">{selectedUser.email}</span>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <Lock className="w-4 h-4 text-[#20D65A]" />
                    Mot de passe
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-white font-mono text-xs truncate">
                      {selectedUser.password
                        ? showPassword
                          ? selectedUser.password
                          : '•'.repeat(Math.min(Math.max(selectedUser.password.length, 8), 12))
                        : 'Protégé (chiffré)'}
                    </span>
                    {selectedUser.password && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="p-1.5 rounded-lg bg-[#1A201D] border border-[#2A332E] text-[#9BA59F] hover:text-white hover:border-[#20D65A]/50 transition-colors shrink-0"
                          title={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                          aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                        >
                          {showPassword ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(selectedUser.password).then(
                              () => onToast('Mot de passe copié.'),
                              () => onToast('Impossible de copier le mot de passe.'),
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
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <Phone className="w-4 h-4 text-[#20D65A]" />
                    Téléphone
                  </span>
                  <span className="text-white tabular-nums truncate">
                    {selectedUser.phone || 'Non renseigné'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <MapPin className="w-4 h-4 text-[#20D65A]" />
                    Localisation
                  </span>
                  <span className="text-white truncate">{selectedUser.location}</span>
                </div>
                {selectedUser.website && (
                  <div className="flex items-center justify-between gap-3 py-3">
                    <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                      <ExternalLink className="w-4 h-4 text-[#20D65A]" />
                      Site web
                    </span>
                    <span className="text-[#20D65A] truncate">{selectedUser.website}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                    <CalendarClock className="w-4 h-4 text-[#20D65A]" />
                    Inscription
                  </span>
                  <span className="text-white tabular-nums text-right">
                    {formatFullDate(selectedUser.createdAt)} ·{' '}
                    {formatMessageTime(selectedUser.createdAt)}
                  </span>
                </div>
              </div>
            </section>

            {/* Activités récentes */}
            <section className="rounded-2xl bg-[#141816] border border-[#222925] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#20D65A]" />
                  Activités récentes
                </h3>
                <span className="text-[11px] text-[#78827C] tabular-nums">
                  {activeUserLogs.length}
                </span>
              </div>
              {activeUserLogs.length === 0 ? (
                <p className="text-xs text-[#6E7872] py-6 text-center">
                  Aucune activité tracée pour ce compte.
                </p>
              ) : (
                <ul className="divide-y divide-[#1E2521]">
                  {activeUserLogs.map((log) => (
                    <li
                      key={log.id}
                      className="py-3 text-xs flex items-start justify-between gap-3"
                    >
                      <span className="text-[#C8D3CC] leading-relaxed">{log.description}</span>
                      <span className="text-[10px] text-[#6E7872] tabular-nums shrink-0 pt-0.5">
                        {formatFullDate(log.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {/* Projets aimés (parity with client ProfileView Likes tab) */}
            <section className="lg:col-span-2 rounded-2xl bg-[#141816] border border-[#222925] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                  <Heart className="w-3.5 h-3.5 text-[#20D65A]" />
                  Projets aimés
                </h3>
                <span className="text-[11px] text-[#78827C] tabular-nums">
                  {activeUserLikes}
                </span>
              </div>
              {activeUserLikedProjects.length === 0 ? (
                <p className="text-xs text-[#6E7872] py-4 text-center">
                  Aucun projet aimé par ce client pour le moment.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeUserLikedProjects.map(({ like, project }) => (
                    <div
                      key={`${like.userId}_${like.projectId}`}
                      className="rounded-xl bg-[#0D110F] border border-[#1E2622] px-3.5 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{project.title}</p>
                        <p className="text-[10.5px] text-[#8E9892] truncate mt-0.5">
                          {project.type === 'application' ? 'Application' : 'Site web'} ·{' '}
                          {project.category}
                        </p>
                      </div>
                      <span className="text-[10px] text-[#6E7872] tabular-nums shrink-0">
                        {formatFullDate(like.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {profileTab === 'appareils' && (
          <div className="space-y-6">
            {/* Summary line */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BA59F]">
              <p className="tabular-nums">
                {userDevices.length} appareil{userDevices.length > 1 ? 's' : ''} enregistré
                {userDevices.length > 1 ? 's' : ''}
                <span className="mx-2 text-[#4F5953]" aria-hidden="true">
                  ·
                </span>
                <span className={connectedDevices.length > 0 ? 'text-[#4ADE80] font-medium' : ''}>
                  {connectedDevices.length} actuellement connecté
                  {connectedDevices.length > 1 ? 's' : ''}
                </span>
              </p>
            </div>

            {userDevices.length === 0 ? (
              <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center space-y-2">
                <MonitorSmartphone className="w-7 h-7 text-[#6E7872] mx-auto" />
                <p className="font-display font-semibold text-white">
                  Aucun appareil enregistré
                </p>
                <p className="text-xs text-[#9BA59F] max-w-md mx-auto leading-relaxed">
                  Les appareils et sessions navigateur apparaissent automatiquement dès que ce client
                  se connecte à son compte.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Currently connected */}
                {connectedDevices.length > 0 && (
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#20D65A]" />
                      Connectés actuellement ({connectedDevices.length})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {connectedDevices.map((device) => {
                        const DeviceIcon =
                          device.deviceType === 'mobile'
                            ? Smartphone
                            : device.deviceType === 'tablet'
                              ? Tablet
                              : Laptop;
                        const displayName = device.deviceName || device.label;
                        return (
                          <div
                            key={device.id}
                            className="rounded-2xl bg-[#141816] border border-[#1F5530] p-5 space-y-3.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-[#102A18] border border-[#1F5530] text-[#4ADE80] flex items-center justify-center shrink-0">
                                  <DeviceIcon className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <p className="font-display font-semibold text-sm text-white truncate">
                                    {displayName}
                                  </p>
                                  <p className="text-xs text-[#4ADE80] font-medium mt-0.5 tabular-nums">
                                    Connecté · {formatRelativeDate(device.lastActiveAt)}
                                  </p>
                                </div>
                              </div>
                              {onDisconnectDevice && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDisconnectDevice(selectedUser.id, device.id);
                                    onToast(`${displayName} déconnecté.`);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D1414] border border-[#3E2424] hover:border-[#F87171]/70 text-[11px] font-medium text-[#FCA5A5] transition-colors shrink-0"
                                  title="Déconnecter cet appareil"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                  Déconnecter
                                </button>
                              )}
                            </div>

                            <div className="divide-y divide-[#1E2521] text-xs">
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="text-[#8E9892]">Appareil</span>
                                <span className="text-white truncate text-right">
                                  {displayName} · {device.os}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="text-[#8E9892]">Navigateur</span>
                                <span className="text-white truncate">{device.browser}</span>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="inline-flex items-center gap-1.5 text-[#8E9892]">
                                  <Globe className="w-3.5 h-3.5 text-[#20D65A]" />
                                  Adresse IP
                                </span>
                                <span className="text-white font-mono tabular-nums truncate">
                                  {device.ip || 'Indisponible'}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Previously connected / disconnected */}
                {disconnectedDevices.length > 0 && (
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA59F]">
                      Appareils déconnectés ({disconnectedDevices.length})
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {disconnectedDevices.map((device) => {
                        const DeviceIcon =
                          device.deviceType === 'mobile'
                            ? Smartphone
                            : device.deviceType === 'tablet'
                              ? Tablet
                              : Laptop;
                        const displayName = device.deviceName || device.label;
                        return (
                          <div
                            key={device.id}
                            className="rounded-2xl bg-[#141816] border border-[#222925] p-5 space-y-3.5"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl bg-[#1A201D] border border-[#26302B] text-[#8E9892] flex items-center justify-center shrink-0">
                                <DeviceIcon className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="font-display font-semibold text-sm text-white truncate">
                                  {displayName}
                                </p>
                                <p className="text-xs text-[#78827C] mt-0.5 tabular-nums">
                                  Déconnecté{' '}
                                  {device.disconnectedAt
                                    ? `le ${formatFullDate(device.disconnectedAt)}`
                                    : formatRelativeDate(device.lastActiveAt)}
                                </p>
                              </div>
                            </div>

                            <div className="divide-y divide-[#1E2521] text-xs">
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="text-[#8E9892]">Appareil</span>
                                <span className="text-[#C8D3CC] truncate text-right">
                                  {displayName} · {device.os}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="text-[#8E9892]">Navigateur</span>
                                <span className="text-[#C8D3CC] truncate">{device.browser}</span>
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <span className="inline-flex items-center gap-1.5 text-[#8E9892]">
                                  <Globe className="w-3.5 h-3.5 text-[#78827C]" />
                                  Adresse IP
                                </span>
                                <span className="text-[#C8D3CC] font-mono tabular-nums truncate">
                                  {device.ip || 'Indisponible'}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {modals}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-ky-in">
      <div>
        <h2 className="font-display font-bold text-xl text-white">Utilisateurs</h2>
        <p className="text-xs text-[#9BA59F] mt-0.5">
          Consultez, suspendez (avec motif), restaurez ou suivez l’historique des comptes clients.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total utilisateurs', value: counts.total, accent: 'text-white' },
          { label: 'Actifs', value: counts.active, accent: 'text-[#4ADE80]' },
          { label: 'Suspendus', value: counts.suspended, accent: 'text-[#F87171]' },
          { label: 'Nouveaux (7 j)', value: counts.recent, accent: 'text-[#20D65A]' },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 space-y-1.5"
          >
            <p className="text-xs font-medium text-[#9BA59F]">{k.label}</p>
            <p className={`font-display font-bold text-2xl sm:text-3xl tabular-nums ${k.accent}`}>
              {k.value}
            </p>
          </div>
        ))}
      </div>

      {/* Search, filter tabs & sort */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#78827C] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par nom, e-mail ou téléphone..."
              className="w-full rounded-xl bg-[#141816] border border-[#242D28] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'oldest' | 'alpha')}
            className="w-full sm:w-auto rounded-xl bg-[#141816] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none shrink-0"
          >
            <option value="recent">Plus récents</option>
            <option value="oldest">Plus anciens</option>
            <option value="alpha">Ordre alphabétique</option>
          </select>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {filterTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                filter === t.id
                  ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                  : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
      </div>

      {/* User Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center text-sm text-[#9BA59F]">
          Aucun utilisateur dans cette vue.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((user) => {
            const userReqCount = requests.filter((r) => r.clientId === user.id).length;
            const userLikeCount = likes.filter((l) => l.userId === user.id).length;
            const isDeleted = Boolean(user.deletedAt);
            return (
              <article
                key={user.id}
                className="rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/45 p-4 sm:p-5 flex flex-col gap-3.5 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      initials={user.avatarInitials}
                      color={user.avatarColor}
                      avatarUrl={user.avatarUrl}
                      name={user.name}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h3 className="font-display font-semibold text-sm text-white truncate">
                          {user.name}
                        </h3>
                        {user.verified && (
                          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#9BA59F] truncate">{user.handle}</p>
                      <p className="text-[11px] text-[#6E7872] truncate">{user.email}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                      isDeleted
                        ? 'bg-[#251A1A] border-[#4A2C2C] text-[#FCA5A5]'
                        : user.status === 'active'
                          ? 'bg-[#102E1A] border-[#1F5530] text-[#4ADE80]'
                          : 'bg-[#2A1515] border-[#4A2222] text-[#F87171]'
                    }`}
                  >
                    {isDeleted ? 'Supprimé' : user.status === 'active' ? 'Actif' : 'Suspendu'}
                  </span>
                </div>

                {user.suspensionReason && !isDeleted && user.status === 'suspended' && (
                  <p className="text-[11px] text-[#FCD34D] bg-[#261D0D] border border-[#4B3A18] rounded-lg px-2.5 py-1.5 truncate">
                    Motif : {user.suspensionReason}
                  </p>
                )}

                {/* Mini counters */}
                <div className="grid grid-cols-3 divide-x divide-[#1E2521] rounded-xl bg-[#0D110F] border border-[#1E2622] py-2 text-center">
                  <div>
                    <p className="font-display font-bold text-sm text-white tabular-nums">
                      {userReqCount}
                    </p>
                    <p className="text-[10px] text-[#78827C]">Demandes</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-sm text-white tabular-nums">
                      {userLikeCount}
                    </p>
                    <p className="text-[10px] text-[#78827C]">Likes</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-sm text-[#4ADE80] tabular-nums">
                      {(user.devices ?? []).filter((d) => d.isConnected).length}
                    </p>
                    <p className="text-[10px] text-[#78827C]">Connecté(s)</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#78827C] pt-1 border-t border-[#1E2521]">
                  <span className="truncate tabular-nums">
                    {isDeleted && user.deletedAt
                      ? `Supprimé le ${formatFullDate(user.deletedAt)}`
                      : `Inscrit le ${formatFullDate(user.createdAt)}`}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openUserProfile(user.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#102A18] hover:bg-[#20D65A] border border-[#20D65A]/45 text-[#4ADE80] hover:text-[#080A09] text-xs font-semibold transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Détails
                    </button>
                    {isDeleted ? (
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreUser(user.id);
                          onToast(`${user.name} a été restauré.`);
                        }}
                        className="p-1.5 rounded-lg bg-[#102A18] border border-[#1F5530] text-[#4ADE80] hover:bg-[#173D24]"
                        title="Restaurer le compte"
                        aria-label="Restaurer le compte"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (user.status === 'active') {
                              setSuspendReason('');
                              setSuspendTarget(user);
                            } else {
                              onToggleStatus(user.id);
                              onToast(`${user.name} a été réactivé.`);
                            }
                          }}
                          className="p-1.5 rounded-lg bg-[#1A201D] border border-[#2A332E] text-[#C8D3CC] hover:text-white"
                          title={user.status === 'active' ? 'Suspendre' : 'Réactiver'}
                          aria-label={user.status === 'active' ? 'Suspendre' : 'Réactiver'}
                        >
                          {user.status === 'active' ? (
                            <Ban className="w-3.5 h-3.5 text-[#FBBF24]" />
                          ) : (
                            <CheckCircle className="w-3.5 h-3.5 text-[#20D65A]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(user)}
                          className="p-1.5 rounded-lg bg-[#231515] border border-[#422222] text-[#F87171]"
                          title="Supprimer"
                          aria-label="Supprimer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {modals}
    </div>
  );
}
