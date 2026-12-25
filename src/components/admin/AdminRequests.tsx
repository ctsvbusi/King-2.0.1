import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Folder,
  Globe,
  History,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Paperclip,
  Phone,
  Play,
  Save,
  Search,
  Smartphone,
  Sparkles,
  StickyNote,
  Upload,
  User,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ChatMessage,
  Conversation,
  ProjectItem,
  ProjectRequest,
  RequestStatus,
  UserAccount,
} from '../../types';
import {
  formatBytes,
  formatFullDate,
  formatMessageTime,
  getProjectStatusMeta,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { Avatar } from '../Avatar';
import { ConfirmModal } from '../ConfirmModal';
import { ProjectCardPoster } from '../ProjectCardPoster';

interface AdminRequestsProps {
  requests: ProjectRequest[];
  users: UserAccount[];
  projects: ProjectItem[];
  conversations: Conversation[];
  messages: ChatMessage[];
  selectedRequestId?: string | null;
  onClearSelected: () => void;
  onUpdateStatus: (requestId: string, status: RequestStatus) => void;
  onUpdateNote: (requestId: string, note: string) => void;
  onToggleArchived: (requestId: string) => void;
  onConvertToProject: (requestId: string) => ProjectItem | undefined;
  onOpenProjectImporter?: (projectId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
  onContactClient: (clientId: string, subject: string) => void;
  onOpenDemo: (project: ProjectItem) => void;
  onGoToProjects: () => void;
  onToast: (msg: string) => void;
}

type RequestFilter =
  | 'all'
  | 'new'
  | 'reviewing'
  | 'accepted'
  | 'rejected'
  | 'archived'
  | 'application'
  | 'website';

const FILTER_BUTTONS: { id: RequestFilter; label: string }[] = [
  { id: 'all', label: 'Toutes' },
  { id: 'new', label: 'Nouvelles' },
  { id: 'reviewing', label: 'En étude' },
  { id: 'accepted', label: 'Acceptées' },
  { id: 'rejected', label: 'Refusées' },
  { id: 'archived', label: 'Archivées' },
  { id: 'application', label: 'Applications' },
  { id: 'website', label: 'Sites web' },
];

function getFallbackInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'CL'
  );
}

export function AdminRequests({
  requests,
  users,
  projects,
  conversations,
  messages,
  selectedRequestId,
  onClearSelected,
  onUpdateStatus,
  onUpdateNote,
  onToggleArchived,
  onConvertToProject,
  onOpenProjectImporter,
  onOpenUserProfile,
  onContactClient,
  onOpenDemo,
  onGoToProjects,
  onToast,
}: AdminRequestsProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RequestFilter>('all');
  const [activeId, setActiveId] = useState<string | null>(selectedRequestId ?? null);
  const [rejectTarget, setRejectTarget] = useState<ProjectRequest | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const usersById = useMemo(() => {
    const map = new Map<string, UserAccount>();
    for (const u of users) map.set(u.id, u);
    return map;
  }, [users]);

  const effectiveActiveId = selectedRequestId ?? activeId;
  const activeRequest = effectiveActiveId
    ? requests.find((r) => r.id === effectiveActiveId) ?? null
    : null;
  const activeClient = activeRequest ? usersById.get(activeRequest.clientId) : undefined;
  const activeLinkedProject = activeRequest
    ? projects.find(
        (p) =>
          (activeRequest.convertedProjectId && p.id === activeRequest.convertedProjectId) ||
          p.linkedRequestId === activeRequest.id,
      ) ?? null
    : null;
  const activeReferenceProject = activeRequest?.referenceProjectId
    ? projects.find((p) => p.id === activeRequest.referenceProjectId) ?? null
    : null;

  useEffect(() => {
    setNoteDraft(activeRequest?.adminNote ?? '');
  }, [activeRequest?.id, activeRequest?.adminNote]);

  const activeClientMessages = useMemo(() => {
    if (!activeRequest) return [];
    const convIds = new Set(
      conversations.filter((c) => c.clientId === activeRequest.clientId).map((c) => c.id),
    );
    return messages
      .filter((m) => convIds.has(m.conversationId))
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
      .slice(0, 6);
  }, [activeRequest, conversations, messages]);

  const counts = useMemo(() => {
    const nonArchived = requests.filter((r) => !r.archived);
    return {
      total: nonArchived.length,
      newCount: nonArchived.filter((r) => r.status === 'new').length,
      reviewing: nonArchived.filter((r) => r.status === 'reviewing').length,
      accepted: nonArchived.filter((r) => r.status === 'accepted').length,
      archived: requests.filter((r) => Boolean(r.archived)).length,
    };
  }, [requests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...requests]
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
      .filter((r) => {
        if (filter === 'archived') {
          if (!r.archived) return false;
        } else {
          if (r.archived) return false;
          if (filter === 'application' && r.type !== 'application') return false;
          if (filter === 'website' && r.type !== 'website') return false;
          if (
            (filter === 'new' ||
              filter === 'reviewing' ||
              filter === 'accepted' ||
              filter === 'rejected') &&
            r.status !== filter
          ) {
            return false;
          }
        }
        if (q && !`${r.projectName} ${r.clientName} ${r.code}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
  }, [requests, search, filter]);

  const closeDetail = () => {
    setActiveId(null);
    onClearSelected();
  };

  return (
    <div className="space-y-6 animate-ky-in">
      <div>
        <h2 className="font-display font-bold text-xl text-white">Demandes de projets</h2>
        <p className="text-xs text-[#9BA59F] mt-0.5">
          Étudiez les demandes clients et convertissez celles acceptées en projets internes.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Total', value: counts.total, accent: 'text-white' },
          { label: 'Nouvelles', value: counts.newCount, accent: 'text-[#20D65A]' },
          { label: 'En étude', value: counts.reviewing, accent: 'text-[#FBBF24]' },
          { label: 'Acceptées', value: counts.accepted, accent: 'text-[#4ADE80]' },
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

      {/* Search + Filter bar */}
      <div className="space-y-3">
        <div className="relative max-w-xl">
          <Search className="w-4 h-4 text-[#78827C] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par nom du client ou nom du projet..."
            className="w-full rounded-xl bg-[#141816] border border-[#242D28] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
          />
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {FILTER_BUTTONS.map((btn) => (
            <button
              key={btn.id}
              onClick={() => setFilter(btn.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                filter === btn.id
                  ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                  : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
              }`}
            >
              {btn.label}
              {btn.id === 'archived' && counts.archived > 0 ? ` (${counts.archived})` : ''}
            </button>
          ))}
        </div>
      </div>

      {/* Request Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center text-sm text-[#9BA59F]">
          Aucune demande trouvée.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((req) => {
            const st = getRequestStatusMeta(req.status);
            const client = usersById.get(req.clientId);
            const isApp = req.type === 'application';
            const TypeIcon = isApp ? Smartphone : Globe;
            const dateLabel = formatFullDate(req.createdAt);
            const timeLabel = formatMessageTime(req.createdAt);

            return (
              <article
                key={req.id}
                className="group flex flex-col justify-between rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/45 p-4 sm:p-5 gap-4 transition-all"
              >
                {/* Top: Client avatar, name, code & status */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      initials={client?.avatarInitials ?? getFallbackInitials(req.clientName)}
                      color={client?.avatarColor ?? '#166534'}
                      avatarUrl={client?.avatarUrl}
                      name={client?.name ?? req.clientName}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="font-semibold text-sm text-white truncate">
                          {client?.name ?? req.clientName}
                        </p>
                        {client?.verified && (
                          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#78827C]">
                        <span className="font-mono text-[#9BA59F]">{req.code}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 truncate">
                          <TypeIcon className="w-3 h-3 shrink-0 text-[#20D65A]" />
                          {isApp ? 'Application' : 'Site web'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0 whitespace-nowrap ${st.bgClass} ${st.textClass}`}
                  >
                    {st.label}
                  </span>
                </div>

                {/* Project title */}
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-base sm:text-lg text-white truncate group-hover:text-[#7EF0A2] transition-colors">
                    {req.projectName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                    {req.projectSubtype && (
                      <p className="text-xs text-[#9BA59F] truncate">{req.projectSubtype}</p>
                    )}
                    {req.referenceProjectTitle && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#20D65A] truncate max-w-full">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span className="truncate">Réf. : {req.referenceProjectTitle}</span>
                      </span>
                    )}
                    {req.clientValidation === 'approved' && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#7EF0A2]">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        Validé client
                      </span>
                    )}
                    {req.clientValidation === 'changes_requested' && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#FCD34D]">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        À ajuster
                      </span>
                    )}
                  </div>
                </div>

                {/* Date/Time & Budget inset */}
                <div className="rounded-xl bg-[#0D110F] border border-[#1E2622] divide-y divide-[#1A211D] text-xs">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                      <CalendarClock className="w-3.5 h-3.5 text-[#9BA59F] shrink-0" />
                      Date & heure
                    </span>
                    <span className="text-[#E4ECE6] font-medium tabular-nums text-right truncate">
                      {dateLabel} · {timeLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2 text-[#8E9892] shrink-0">
                      <Wallet className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      Budget
                    </span>
                    <span className="text-[#20D65A] font-semibold tabular-nums text-right truncate">
                      {req.budget || 'À définir'}
                    </span>
                  </div>
                </div>

                {/* Footer action */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-[#78827C] truncate">
                    {req.attachments.length > 0
                      ? `${req.attachments.length} pièce${req.attachments.length > 1 ? 's' : ''} jointe${req.attachments.length > 1 ? 's' : ''}`
                      : req.timeline}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveId(req.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#102A18] hover:bg-[#20D65A] border border-[#20D65A]/45 text-[#4ADE80] hover:text-[#080A09] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    Détails
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Request Detail Full-Screen Page aligned with Client Space */}
      {activeRequest && (
        <div
          className="fixed inset-0 z-40 w-full h-[100dvh] bg-[#080A09] flex flex-col overflow-hidden animate-ky-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="req-detail-title"
        >
          {/* Clean compact header without illustrative artwork */}
          <div className="w-full shrink-0 border-b border-[#1E2521] bg-[#0B0E0C] px-4 py-4 sm:px-6 sm:py-5 lg:px-8 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={closeDetail}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#141816] border border-[#26302B] text-xs font-semibold text-white hover:border-[#20D65A] transition-colors"
                aria-label="Retour aux demandes"
              >
                <ArrowLeft className="w-4 h-4" />
                Retour
              </button>
              <button
                type="button"
                onClick={closeDetail}
                className="w-9 h-9 rounded-full bg-[#151A17] border border-white/10 flex items-center justify-center text-white hover:bg-[#1E2622] transition-colors"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono text-[#20D65A] font-semibold">
                  {activeRequest.code}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${getRequestStatusMeta(activeRequest.status).bgClass} ${getRequestStatusMeta(activeRequest.status).textClass}`}
                >
                  {getRequestStatusMeta(activeRequest.status).label}
                </span>
                {activeRequest.clientValidation === 'approved' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#102E1A]/95 border border-[#20D65A]/50 text-[10px] font-semibold text-[#7EF0A2]">
                    <CheckCircle2 className="w-3 h-3" />
                    Validé par le client
                  </span>
                )}
                {activeRequest.clientValidation === 'changes_requested' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2E220D]/95 border border-[#F59E0B]/50 text-[10px] font-semibold text-[#FCD34D]">
                    <AlertCircle className="w-3 h-3" />
                    À ajuster
                  </span>
                )}
              </div>
              <h3
                id="req-detail-title"
                className="font-display font-bold text-xl sm:text-2xl lg:text-3xl text-white mt-1.5 truncate"
              >
                {activeRequest.projectName}
              </h3>
              <p className="text-xs sm:text-sm text-[#9BA59F] mt-1 truncate">
                {activeRequest.projectSubtype ||
                  (activeRequest.type === 'application' ? 'Application' : 'Site web')}{' '}
                · Reçue le {formatFullDate(activeRequest.createdAt)} à{' '}
                {formatMessageTime(activeRequest.createdAt)}
              </p>
            </div>
          </div>

          {/* Full-width scrollable body with responsive 2-column layout */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 text-sm">
            <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-start">
              {/* Primary Content Column */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-5">
                {(activeRequest.referenceProjectTitle || activeReferenceProject) && (
                  <section className="rounded-2xl bg-[#0F2417] border border-[#20D65A]/40 p-4 sm:p-5 space-y-3">
                    <div className="flex items-center gap-2 text-[#20D65A]">
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <h4 className="text-xs font-semibold uppercase tracking-wider">
                        Modèle de référence choisi par le client
                      </h4>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                      {activeReferenceProject && (
                        <div className="w-full sm:w-32 h-24 rounded-xl overflow-hidden border border-[#20D65A]/30 shrink-0">
                          <ProjectCardPoster
                            project={activeReferenceProject}
                            allowUnpublished
                          />
                        </div>
                      )}
                      <div className="flex-1 min-w-0 space-y-1">
                        <p className="font-display font-bold text-base text-white truncate">
                          {activeReferenceProject?.title || activeRequest.referenceProjectTitle}
                        </p>
                        <p className="text-xs text-[#9BD4AE]">
                          {(activeReferenceProject?.type || activeRequest.referenceProjectType) === 'application'
                            ? 'Application'
                            : 'Site web'}
                          {(activeReferenceProject?.category || activeRequest.referenceProjectCategory)
                            ? ` · ${activeReferenceProject?.category || activeRequest.referenceProjectCategory}`
                            : ''}
                        </p>
                        {!activeReferenceProject && (
                          <p className="text-[11px] text-[#78827C]">
                            Ce modèle a été retiré ou archivé du catalogue, mais sa référence est conservée dans la demande.
                          </p>
                        )}
                      </div>
                      {activeReferenceProject?.hasDemo && (
                        <button
                          type="button"
                          onClick={() => onOpenDemo(activeReferenceProject)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Tester le modèle
                        </button>
                      )}
                    </div>
                  </section>
                )}

                <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 sm:p-6 space-y-5">
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                      Description du projet
                    </h4>
                    <p className="text-[#E4ECE6] leading-relaxed whitespace-pre-line">
                      {activeRequest.description}
                    </p>
                  </div>

                  {activeRequest.objectives && (
                    <div className="space-y-1.5 pt-4 border-t border-[#1D2420]">
                      <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                        Objectifs
                      </h4>
                      <p className="text-[#C8D3CC] leading-relaxed">{activeRequest.objectives}</p>
                    </div>
                  )}

                  {activeRequest.featuresText && (
                    <div className="space-y-1.5 pt-4 border-t border-[#1D2420]">
                      <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                        Fonctionnalités souhaitées
                      </h4>
                      <p className="text-[#C8D3CC] leading-relaxed">
                        {activeRequest.featuresText}
                      </p>
                    </div>
                  )}

                  {activeRequest.inspirationLinks && (
                    <div className="space-y-1.5 pt-4 border-t border-[#1D2420]">
                      <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                        Lien d’inspiration
                      </h4>
                      <a
                        href={activeRequest.inspirationLinks}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-[#20D65A] hover:underline break-all"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        {activeRequest.inspirationLinks}
                      </a>
                    </div>
                  )}
                </section>

                {/* Client Validation banner matching Client ProfileView */}
                {activeRequest.clientValidation === 'approved' && (
                  <div className="flex items-start gap-3 rounded-2xl bg-[#0F2417] border border-[#20D65A]/45 p-4 sm:p-5 text-xs text-[#B6F7CB]">
                    <CheckCircle2 className="w-4 h-4 text-[#20D65A] shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-semibold text-white text-sm">Validé par le client</p>
                      {activeRequest.clientValidatedAt && (
                        <p className="text-[#9BD4AE] tabular-nums">
                          Le {formatFullDate(activeRequest.clientValidatedAt)} à{' '}
                          {formatMessageTime(activeRequest.clientValidatedAt)}
                        </p>
                      )}
                      {activeRequest.clientValidationNote && (
                        <p className="text-[#D7FBE3] pt-1 leading-relaxed">
                          {activeRequest.clientValidationNote}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {activeRequest.clientValidation === 'changes_requested' && (
                  <div className="flex items-start gap-3 rounded-2xl bg-[#261D0D] border border-[#F59E0B]/40 p-4 sm:p-5 text-xs text-[#FDE68A]">
                    <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-semibold text-white text-sm">
                        Modifications demandées par le client
                      </p>
                      {activeRequest.clientValidatedAt && (
                        <p className="text-[#FCD34D]/80 tabular-nums">
                          Le {formatFullDate(activeRequest.clientValidatedAt)} à{' '}
                          {formatMessageTime(activeRequest.clientValidatedAt)}
                        </p>
                      )}
                      {activeRequest.clientValidationNote && (
                        <p className="text-[#FDE68A] pt-1 leading-relaxed">
                          {activeRequest.clientValidationNote}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Attachments matching Client ProfileView / NewProjectWizard */}
                {activeRequest.attachments.length > 0 && (
                  <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 sm:p-6 space-y-3">
                    <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                      Pièces jointes ({activeRequest.attachments.length})
                    </h4>
                    <ul className="space-y-2">
                      {activeRequest.attachments.map((att) => (
                        <li
                          key={att.id}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#0B0F0C] border border-[#222B26] text-xs"
                        >
                          <span className="flex items-center gap-2 text-white truncate">
                            <Paperclip className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                            <span className="truncate">{att.name}</span>
                          </span>
                          <span className="text-[#6E7872] font-mono shrink-0 tabular-nums">
                            {formatBytes(att.size)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Internal Admin Notes */}
                <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 sm:p-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <StickyNote className="w-4 h-4 text-[#20D65A]" />
                    <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                      Notes internes (privées)
                    </h4>
                  </div>
                  <textarea
                    rows={3}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Ajoutez vos notes internes, points de négociation ou suivi technique..."
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-[#E4ECE6] placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none resize-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateNote(activeRequest.id, noteDraft);
                        onToast('Notes internes enregistrées.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-xs font-semibold text-white transition-colors"
                    >
                      <Save className="w-3.5 h-3.5 text-[#20D65A]" />
                      Enregistrer les notes
                    </button>
                  </div>
                </section>

                {/* Conversation exchange history */}
                <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 sm:p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[#20D65A]" />
                      <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                        Historique des échanges ({activeClientMessages.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeDetail();
                        onContactClient(activeRequest.clientId, activeRequest.projectName);
                      }}
                      className="text-xs font-medium text-[#20D65A] hover:underline"
                    >
                      Ouvrir la discussion
                    </button>
                  </div>
                  {activeClientMessages.length === 0 ? (
                    <p className="text-xs text-[#6E7872]">
                      Aucun message échangé avec ce client pour le moment.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {activeClientMessages.map((msg) => (
                        <li
                          key={msg.id}
                          className="rounded-xl bg-[#0B0F0C] border border-[#202924] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-semibold ${
                                msg.senderRole === 'admin' ? 'text-[#20D65A]' : 'text-white'
                              }`}
                            >
                              {msg.senderName}
                            </span>
                            <span className="text-[10px] text-[#6E7872] tabular-nums">
                              {formatFullDate(msg.createdAt)} · {formatMessageTime(msg.createdAt)}
                            </span>
                          </div>
                          <p className="text-[#C8D3CC] line-clamp-2">
                            {msg.text || `Pièce jointe : ${msg.attachment?.name ?? ''}`}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Decision history */}
                <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 sm:p-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-[#20D65A]" />
                    <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                      Historique des décisions ({activeRequest.decisionHistory?.length ?? 0})
                    </h4>
                  </div>
                  {!activeRequest.decisionHistory || activeRequest.decisionHistory.length === 0 ? (
                    <p className="text-xs text-[#6E7872]">
                      Aucune décision enregistrée pour le moment.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {activeRequest.decisionHistory.map((h) => (
                        <li
                          key={h.id}
                          className="rounded-xl bg-[#0B0F0C] border border-[#202924] p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#7EF0A2]">{h.action}</span>
                            <span className="text-[10px] text-[#6E7872] tabular-nums">
                              {formatFullDate(h.createdAt)} · {formatMessageTime(h.createdAt)}
                            </span>
                          </div>
                          <p className="text-[#C8D3CC]">{h.detail}</p>
                          <p className="text-[10px] text-[#78827C]">Par {h.actorName}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              {/* Right Sidebar Column: Client, Timeline, Budget & Linked Project */}
              <div className="lg:col-span-5 xl:col-span-4 space-y-5">
                {/* Client identity card */}
                <section className="rounded-2xl bg-[#101412] border border-[#202924] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                      Client
                    </h4>
                    {activeClient && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          activeClient.deletedAt
                            ? 'bg-[#251A1A] border-[#4A2C2C] text-[#FCA5A5]'
                            : activeClient.status === 'suspended'
                              ? 'bg-[#2A1515] border-[#4A2222] text-[#F87171]'
                              : 'bg-[#102E1A] border-[#1F5530] text-[#4ADE80]'
                        }`}
                      >
                        {activeClient.deletedAt
                          ? 'Supprimé'
                          : activeClient.status === 'suspended'
                            ? 'Suspendu'
                            : 'Actif'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3.5 min-w-0">
                    <Avatar
                      initials={
                        activeClient?.avatarInitials ??
                        getFallbackInitials(activeRequest.clientName)
                      }
                      color={activeClient?.avatarColor ?? '#166534'}
                      avatarUrl={activeClient?.avatarUrl}
                      name={activeClient?.name ?? activeRequest.clientName}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="font-display font-bold text-base text-white truncate">
                          {activeClient?.name ?? activeRequest.clientName}
                        </p>
                        {activeClient?.verified && (
                          <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        )}
                      </div>
                      {activeClient?.handle && (
                        <p className="text-xs text-[#9BA59F] truncate">{activeClient.handle}</p>
                      )}
                      {activeClient?.location && (
                        <p className="inline-flex items-center gap-1 text-[11px] text-[#6E7872] mt-0.5 truncate max-w-full">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{activeClient.location}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-3 border-t border-[#1D2420] text-xs">
                    <div className="flex items-center gap-2.5 text-[#C8D3CC] min-w-0">
                      <Mail className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      <span className="truncate">{activeRequest.clientEmail}</span>
                    </div>
                    <div className="flex items-center gap-2.5 text-[#C8D3CC] min-w-0">
                      <Phone className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      <span className="truncate">
                        {activeClient?.phone || activeRequest.clientPhone || 'Téléphone non renseigné'}
                      </span>
                    </div>
                    {activeClient?.website && (
                      <div className="flex items-center gap-2.5 text-[#C8D3CC] min-w-0">
                        <ExternalLink className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                        <span className="text-[#20D65A] truncate">{activeClient.website}</span>
                      </div>
                    )}
                  </div>

                  {activeClient && onOpenUserProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        closeDetail();
                        onOpenUserProfile(activeClient.id);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-white text-xs font-medium transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-[#20D65A]" />
                      Voir le profil complet
                    </button>
                  )}
                </section>

                {/* Timeline & Budget */}
                <section className="space-y-3">
                  <div className="rounded-2xl bg-[#101412] border border-[#202924] p-4 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] flex items-center justify-center text-[#9BA59F] shrink-0">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#78827C]">
                        Délai souhaité
                      </span>
                      <span className="block text-sm font-semibold text-white mt-0.5 truncate">
                        {activeRequest.timeline}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[#101412] border border-[#202924] p-4 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-[#102A18] border border-[#1F5530] flex items-center justify-center text-[#20D65A] shrink-0">
                      <Wallet className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#78827C]">
                        Budget estimé
                      </span>
                      <span className="block text-base font-bold text-[#20D65A] mt-0.5 tabular-nums truncate">
                        {activeRequest.budget}
                      </span>
                    </div>
                  </div>
                </section>

                {/* Linked converted project preview */}
                {activeLinkedProject && (
                  <section className="rounded-2xl bg-[#101412] border border-[#1F5530] p-4 space-y-3.5">
                    <div className="flex items-center gap-3">
                      <div className="w-24 h-20 rounded-xl overflow-hidden shrink-0 border border-[#242D28] bg-[#0A0E0C]">
                        <ProjectCardPoster
                          project={activeLinkedProject}
                          subtitle={
                            activeLinkedProject.type === 'application' ? 'Application' : 'Site web'
                          }
                          allowUnpublished
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="font-display font-semibold text-sm text-white truncate">
                          {activeLinkedProject.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${getProjectStatusMeta(activeLinkedProject.status).bgClass} ${getProjectStatusMeta(activeLinkedProject.status).textClass}`}
                          >
                            {getProjectStatusMeta(activeLinkedProject.status).label}
                          </span>
                          {!activeLinkedProject.isPublished &&
                          activeLinkedProject.demoAccessMode === 'request_owner' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#0F2416] border border-[#20D65A]/45 text-[#7EF0A2]">
                              <Lock className="w-2.5 h-2.5" />
                              Privé · client seul
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#9BA59F]">
                              {activeLinkedProject.isPublished ? 'Publié' : 'Brouillon'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {onOpenProjectImporter && (
                        <button
                          type="button"
                          onClick={() => {
                            closeDetail();
                            onOpenProjectImporter(activeLinkedProject.id);
                          }}
                          className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0F2416] border border-[#20D65A]/60 hover:bg-[#173623] text-[#7EF0A2] text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5 shrink-0" />
                          Importer / mettre à jour le fichier
                        </button>
                      )}
                      {activeLinkedProject.hasDemo && (
                        <button
                          type="button"
                          onClick={() => onOpenDemo(activeLinkedProject)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                          Tester
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          closeDetail();
                          onGoToProjects();
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-white text-xs font-medium transition-colors whitespace-nowrap ${
                          activeLinkedProject.hasDemo ? '' : 'col-span-2'
                        }`}
                      >
                        <Folder className="w-3.5 h-3.5 shrink-0" />
                        Ouvrir Projets
                      </button>
                    </div>
                  </section>
                )}

                {/* Convert CTA when accepted and not yet linked */}
                {activeRequest.status === 'accepted' && !activeLinkedProject && (
                  <button
                    type="button"
                    onClick={() => {
                      const created = onConvertToProject(activeRequest.id);
                      if (created) {
                        onToast('Projet privé créé — importez le fichier pour le client.');
                        closeDetail();
                      }
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl border border-[#20D65A] bg-[#0F2417] hover:bg-[#173623] text-[#7EF0A2] text-sm font-semibold transition-colors"
                  >
                    Convertir en projet
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Full-width Pinned Admin Actions Footer */}
          <div className="p-4 sm:px-6 lg:px-8 border-t border-[#1E2521] bg-[#0B0E0C] grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                onUpdateStatus(activeRequest.id, 'accepted');
                onToast('Demande acceptée. Notification envoyée au client.');
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors whitespace-nowrap"
            >
              <Check className="w-4 h-4 shrink-0" />
              Accepter
            </button>
            <button
              type="button"
              onClick={() => {
                onUpdateStatus(activeRequest.id, 'reviewing');
                onToast('Demande passée en étude.');
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2B2210] border border-[#4B3A18] text-[#FBBF24] text-xs font-semibold hover:bg-[#3A2D14] whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              Mettre en étude
            </button>
            <button
              type="button"
              onClick={() => setRejectTarget(activeRequest)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2A1515] border border-[#4A2222] text-[#F87171] text-xs font-semibold hover:bg-[#381C1C] whitespace-nowrap"
            >
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              Refuser
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleArchived(activeRequest.id);
                onToast(
                  activeRequest.archived ? 'Demande restaurée.' : 'Demande archivée.',
                );
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#18201B] border border-[#2C3731] text-[#C8D3CC] hover:text-white hover:border-[#FBBF24]/50 text-xs font-semibold whitespace-nowrap"
            >
              {activeRequest.archived ? (
                <>
                  <ArchiveRestore className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                  Restaurer
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                  Archiver
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                closeDetail();
                onContactClient(activeRequest.clientId, activeRequest.projectName);
              }}
              className="sm:ml-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1A201D] border border-[#2C3731] text-white text-xs font-medium hover:border-[#20D65A] whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              Contacter
            </button>
          </div>
        </div>
      )}

      {/* Reject Confirmation */}
      <ConfirmModal
        open={Boolean(rejectTarget)}
        destructive
        title="Refuser cette demande ?"
        description={`Le client ${rejectTarget?.clientName ?? ''} recevra une notification l’informant que « ${rejectTarget?.projectName ?? ''} » a été refusée.`}
        confirmLabel="Refuser la demande"
        onCancel={() => setRejectTarget(null)}
        onConfirm={() => {
          if (rejectTarget) {
            onUpdateStatus(rejectTarget.id, 'rejected');
            onToast('Demande refusée. Client notifié.');
          }
          setRejectTarget(null);
        }}
      />
    </div>
  );
}
