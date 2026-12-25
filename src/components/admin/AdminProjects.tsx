import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Folder,
  Globe,
  Heart,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  ArtworkKey,
  AttachmentMeta,
  DemoAccessMode,
  DemoType,
  ProjectCategory,
  ProjectItem,
  ProjectRequest,
  ProjectStatus,
  ProjectType,
  UserAccount,
} from '../../types';
import {
  formatBytes,
  formatCompactNumber,
  formatFullDate,
  generateId,
  getProjectStatusMeta,
  getRequestStatusMeta,
} from '../../utils/formatters';
import {
  buildSingleFilePreviewHtml,
  deletePreview,
  extractHtmlTitle,
  savePreview,
} from '../../utils/previewStorage';
import {
  BUILD_ERROR_LABELS,
  BuildApiError,
  deleteBuildOnServer,
  fetchBuildRecord,
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_MB,
  publishBuildOnServer,
  retryBuildOnServer,
  unpublishBuildOnServer,
  uploadArchiveForBuild,
  type ServerBuildRecord,
} from '../../utils/buildApi';
import {
  loadProjectFileMetadata,
  type ProjectFileMetadataSummary,
} from '../../utils/projectFileSync';
import { Avatar } from '../Avatar';
import { ConfirmModal } from '../ConfirmModal';
import { ProjectCardPoster } from '../ProjectCardPoster';
import { SourceCodeExplorer } from '../SourceCodeExplorer';
import { AdminDiagnosticsPanel } from './AdminDiagnosticsPanel';
import { BuildStatusPanel } from './BuildStatusPanel';

interface AdminProjectsProps {
  projects: ProjectItem[];
  requests: ProjectRequest[];
  users: UserAccount[];
  getLikesCount: (project: ProjectItem) => number;
  onUpsertProject: (
    project: Omit<ProjectItem, 'id' | 'createdAt' | 'baseLikes'> & { id?: string },
  ) => void;
  onUpdateStatus: (projectId: string, status: ProjectStatus) => void;
  onTogglePublished: (projectId: string) => { ok: boolean; error?: string } | void;
  onToggleArchived: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenDemo: (project: ProjectItem) => void;
  onToast: (msg: string) => void;
  initialOpenEditor?: {
    projectId: string;
    tab?: EditorTab;
    nonce: number;
  } | null;
  onClearInitialEditor?: () => void;
}

const ARTWORK_OPTIONS: { value: ArtworkKey; label: string }[] = [
  { value: 'ecommerce3d', label: 'E-Commerce 3D' },
  { value: 'aiPrompt', label: 'AI Prompt Studio' },
  { value: 'immo360', label: 'Immo360' },
  { value: 'gestionPwa', label: 'Gestion PWA' },
  { value: 'kofiPay', label: 'Kofi Pay' },
  { value: 'maisonEbene', label: 'Maison Ébène' },
  { value: 'luminaWeb', label: 'Lumina Web' },
  { value: 'agriTrack', label: 'AgriTrack' },
];

const CATEGORY_OPTIONS: ProjectCategory[] = [
  'E-commerce',
  'IA',
  'Productivité',
  'Gestion PWA',
  'Fintech',
  'Vitrine & Portfolio',
];

type EditorTab = 'description' | 'code' | 'publication' | 'import';
type QuickTab =
  | 'all'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'published'
  | 'draft'
  | 'archived';

export function AdminProjects({
  projects,
  requests,
  users,
  getLikesCount,
  onUpsertProject,
  onTogglePublished,
  onToggleArchived,
  onDeleteProject,
  onOpenDemo,
  onToast,
  initialOpenEditor,
  onClearInitialEditor,
}: AdminProjectsProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ProjectType>('all');
  const [quickTab, setQuickTab] = useState<QuickTab>('all');
  const [editingProject, setEditingProject] = useState<ProjectItem | 'new' | null>(null);
  const [editorInitialTab, setEditorInitialTab] = useState<EditorTab>('description');
  const [deleteTarget, setDeleteTarget] = useState<ProjectItem | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  useEffect(() => {
    if (!initialOpenEditor) return;
    const target = projects.find((p) => p.id === initialOpenEditor.projectId);
    if (!target) return;
    setEditorInitialTab(initialOpenEditor.tab ?? 'import');
    setEditingProject(target);
    onClearInitialEditor?.();
  }, [initialOpenEditor, projects, onClearInitialEditor]);

  const counts = useMemo(() => {
    const active = projects.filter((p) => !p.archived);
    return {
      total: active.length,
      apps: active.filter((p) => p.type === 'application').length,
      sites: active.filter((p) => p.type === 'website').length,
      inProgress: active.filter((p) => p.status === 'in_progress').length,
      completed: active.filter((p) => p.status === 'completed').length,
      cancelled: active.filter((p) => p.status === 'cancelled').length,
      published: active.filter((p) => p.isPublished).length,
      draft: active.filter((p) => !p.isPublished).length,
      archived: projects.filter((p) => Boolean(p.archived)).length,
      likes: active.reduce((sum, p) => sum + getLikesCount(p), 0),
    };
  }, [projects, getLikesCount]);

  const quickTabs: { id: QuickTab; label: string; count: number }[] = [
    { id: 'all', label: 'Tous', count: counts.total },
    { id: 'in_progress', label: 'En cours', count: counts.inProgress },
    { id: 'completed', label: 'Terminés', count: counts.completed },
    { id: 'cancelled', label: 'Annulés', count: counts.cancelled },
    { id: 'published', label: 'Publiés', count: counts.published },
    { id: 'draft', label: 'Brouillons', count: counts.draft },
    { id: 'archived', label: 'Archivés', count: counts.archived },
  ];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (quickTab === 'archived') {
        if (!p.archived) return false;
      } else {
        if (p.archived) return false;
        if (quickTab === 'in_progress' && p.status !== 'in_progress') return false;
        if (quickTab === 'completed' && p.status !== 'completed') return false;
        if (quickTab === 'cancelled' && p.status !== 'cancelled') return false;
        if (quickTab === 'published' && !p.isPublished) return false;
        if (quickTab === 'draft' && p.isPublished) return false;
      }
      if (typeFilter !== 'all' && p.type !== typeFilter) return false;
      if (q && !`${p.title} ${p.subtitle} ${p.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [projects, search, typeFilter, quickTab]);

  return (
    <div className="space-y-6 animate-ky-in">
      {/* Header + Create Button */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-xl text-white">Projets & réalisations</h2>
          <p className="text-xs text-[#9BA59F] mt-0.5 tabular-nums">
            Répartition : {counts.apps} applications · {counts.sites} sites web
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDiagnostics(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#141816] border border-[#26322C] hover:border-[#20D65A] text-xs font-semibold text-[#D7E8DC] hover:text-white transition-colors whitespace-nowrap"
          >
            <Activity className="w-4 h-4 text-[#20D65A]" />
            Diagnostic
          </button>
          <button
            onClick={() => setEditingProject('new')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Nouveau projet
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:max-w-[520px] gap-3 sm:gap-4">
        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 space-y-1.5">
          <div className="flex items-center justify-between text-[#9BA59F]">
            <p className="text-xs font-medium">Total des projets</p>
            <Folder className="w-4 h-4 text-[#20D65A]" />
          </div>
          <p className="font-display font-bold text-2xl sm:text-3xl text-white tabular-nums">
            {counts.total}
          </p>
        </div>

        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 space-y-1.5">
          <div className="flex items-center justify-between text-[#9BA59F]">
            <p className="text-xs font-medium">Total des likes</p>
            <Heart className="w-4 h-4 text-[#20D65A] fill-[#20D65A]/20" />
          </div>
          <p
            className="font-display font-bold text-2xl sm:text-3xl text-white tabular-nums"
            title={`${counts.likes.toLocaleString('fr-FR')} likes`}
          >
            {counts.likes.toLocaleString('fr-FR')}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#78827C] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un projet par nom..."
              className="w-full rounded-xl bg-[#141816] border border-[#242D28] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | ProjectType)}
            className="w-full sm:w-auto rounded-xl bg-[#141816] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none shrink-0"
          >
            <option value="all">Tous les types</option>
            <option value="application">Applications</option>
            <option value="website">Sites web</option>
          </select>
        </div>

        {/* Secondary filter pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {quickTabs.map((qt) => (
            <button
              key={qt.id}
              type="button"
              onClick={() => setQuickTab(qt.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                quickTab === qt.id
                  ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                  : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
              }`}
            >
              {qt.label} ({qt.count})
            </button>
          ))}
        </div>
      </div>

      {/* Project Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-10 text-center text-sm text-[#9BA59F]">
          Aucun projet ne correspond à votre recherche.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {filtered.map((project) => {
            const st = getProjectStatusMeta(project.status);
            const likesCount = getLikesCount(project);
            const linkedReq = project.linkedRequestId
              ? requests.find((r) => r.id === project.linkedRequestId)
              : undefined;
            return (
              <article
                key={project.id}
                className="rounded-2xl bg-[#141816] border border-[#222925] overflow-hidden flex flex-col min-w-0"
              >
                <div className="relative h-32 sm:h-40 md:h-44 overflow-hidden bg-[#0A0E0C]">
                  <ProjectCardPoster
                    project={project}
                    subtitle={project.type === 'application' ? 'Application' : 'Site web'}
                    allowUnpublished
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141816]/85 via-transparent to-transparent" />
                  <div className="absolute top-2 left-2 right-2 sm:top-3 sm:left-3 sm:right-3 flex items-center justify-between gap-1.5">
                    <span
                      className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-[11px] font-medium border whitespace-nowrap truncate ${st.bgClass} ${st.textClass}`}
                    >
                      {st.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const res = onTogglePublished(project.id);
                        if (res && !res.ok) return;
                        onToast(project.isPublished ? 'Projet masqué.' : 'Projet publié.');
                      }}
                      className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        project.isPublished
                          ? 'bg-[#102E1A]/95 border-[#20D65A]/50 text-[#7EF0A2]'
                          : 'bg-[#1B201D]/95 border-[#343F39] text-[#9BA59F]'
                      }`}
                    >
                      {project.isPublished ? (
                        <Eye className="w-3 h-3 shrink-0" />
                      ) : (
                        <EyeOff className="w-3 h-3 shrink-0" />
                      )}
                      <span className="hidden min-[400px]:inline">
                        {project.isPublished ? 'Publié' : 'Brouillon'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="p-3 sm:p-4 flex-1 flex flex-col gap-2.5 sm:gap-3">
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <h3 className="font-display font-semibold text-sm sm:text-base text-white truncate">
                        {project.title}
                      </h3>
                      <p className="text-[11px] sm:text-xs text-[#9BA59F] truncate mt-0.5">
                        {project.type === 'application' ? 'Application' : 'Site web'} ·{' '}
                        {project.category} · {formatFullDate(project.createdAt)}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1">
                        <p className="inline-flex items-center gap-1 text-[11px] text-[#7EF0A2] font-mono tabular-nums">
                          <Heart className="w-3 h-3 fill-[#20D65A] text-[#20D65A] shrink-0" />
                          <span>{formatCompactNumber(likesCount)} likes</span>
                        </p>
                        {project.demoAccessMode && project.demoAccessMode !== 'everyone' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#C8D3CC]">
                            <Lock className="w-2.5 h-2.5 text-[#20D65A] shrink-0" />
                            {project.demoAccessMode === 'request_owner'
                              ? 'Client seul'
                              : project.demoAccessMode === 'authenticated'
                                ? 'Connectés'
                                : 'Restreint'}
                          </span>
                        )}
                      </div>
                      {(project.linkedClientName || linkedReq?.clientValidation) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[10.5px]">
                          {project.linkedClientName && (
                            <span className="inline-flex items-center gap-1 text-[#9BA59F] truncate max-w-full">
                              <UserCheck className="w-3 h-3 text-[#20D65A] shrink-0" />
                              <span className="truncate">{project.linkedClientName}</span>
                            </span>
                          )}
                          {linkedReq?.clientValidation === 'approved' && (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#7EF0A2]">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              Validé
                            </span>
                          )}
                          {linkedReq?.clientValidation === 'changes_requested' && (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#FCD34D]">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              À ajuster
                            </span>
                          )}
                        </div>
                      )}
                      {project.buildId && (
                        <p className="text-[10px] font-mono mt-1 truncate">
                          <span
                            className={
                              project.buildStatus === 'succeeded'
                                ? 'text-[#7EF0A2]'
                                : project.buildStatus === 'failed'
                                  ? 'text-[#F87171]'
                                  : 'text-[#FBBF24]'
                            }
                          >
                            Build v{project.buildVersion ?? 1} ·{' '}
                            {project.buildStatus === 'succeeded'
                              ? 'Compilé'
                              : project.buildStatus === 'failed'
                                ? 'Échec'
                                : 'En cours'}
                          </span>
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onToggleArchived(project.id);
                          onToast(
                            project.archived ? 'Projet restauré des archives.' : 'Projet archivé.',
                          );
                        }}
                        className="p-1.5 rounded-lg bg-[#1A201D] border border-[#2C3731] text-[#C8D3CC] hover:text-white hover:border-[#20D65A]/60 shrink-0"
                        title={project.archived ? 'Restaurer' : 'Archiver'}
                        aria-label={project.archived ? 'Restaurer' : 'Archiver'}
                      >
                        {project.archived ? (
                          <ArchiveRestore className="w-3.5 h-3.5 text-[#20D65A]" />
                        ) : (
                          <Archive className="w-3.5 h-3.5 text-[#FBBF24]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(project)}
                        className="p-1.5 rounded-lg bg-[#231515] border border-[#422222] text-[#F87171] hover:bg-[#2F1A1A] shrink-0"
                        title="Supprimer définitivement"
                        aria-label="Supprimer définitivement"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 sm:gap-2 pt-2.5 border-t border-[#1E2521] mt-auto">
                    <button
                      type="button"
                      onClick={() => setEditingProject(project)}
                      className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#1A201D] border border-[#2C3731] hover:border-[#20D65A] text-[11px] sm:text-xs font-semibold text-white transition-colors truncate"
                      aria-label="Modifier"
                    >
                      <Edit3 className="w-3.5 h-3.5 shrink-0" />
                      <span>Modifier</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDemo(project)}
                      className="inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#20D65A] hover:bg-[#27E564] text-[11px] sm:text-xs font-bold text-[#080A09] transition-colors truncate"
                      aria-label="Tester"
                    >
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>Tester</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal aligned with Client ProjectDetailModal */}
      {editingProject && (
        <ProjectEditorModal
          key={`${editingProject === 'new' ? 'new' : editingProject.id}_${editorInitialTab}`}
          initial={editingProject === 'new' ? undefined : editingProject}
          initialTab={editorInitialTab}
          requests={requests}
          users={users}
          likesCount={editingProject === 'new' ? 0 : getLikesCount(editingProject)}
          onClose={() => {
            setEditingProject(null);
            setEditorInitialTab('description');
          }}
          onSave={(payload) => {
            onUpsertProject(payload);
            setEditingProject(null);
            setEditorInitialTab('description');
            onToast(
              editingProject === 'new'
                ? 'Projet créé.'
                : payload.linkedClientId && !payload.isPublished
                  ? `Projet privé mis à jour pour ${payload.linkedClientName || 'le client'}.`
                  : 'Projet mis à jour.',
            );
          }}
        />
      )}

      {/* Delete confirmation */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        destructive
        title="Supprimer ce projet ?"
        description={`Cette action retirera définitivement « ${deleteTarget?.title ?? ''} » de la plateforme.`}
        confirmLabel="Supprimer"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            if (deleteTarget.importedFile?.id) {
              void deletePreview(deleteTarget.importedFile.id);
            }
            if (deleteTarget.buildId) {
              void deleteBuildOnServer(deleteTarget.buildId);
            }
            onDeleteProject(deleteTarget.id);
            onToast('Projet supprimé.');
          }
          setDeleteTarget(null);
        }}
      />
      {/* Technical Diagnostics Modal */}
      {showDiagnostics && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6 bg-black/80 backdrop-blur-sm animate-ky-in"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowDiagnostics(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#0D110F] border border-[#242D28] overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-[#1E2521] flex items-center justify-between gap-3 shrink-0">
              <span className="font-display font-bold text-sm text-white">
                Console technique KING
              </span>
              <button
                type="button"
                onClick={() => setShowDiagnostics(false)}
                className="w-8 h-8 rounded-full bg-[#161C18] border border-[#28322C] flex items-center justify-center text-[#9BA59F] hover:text-white"
                aria-label="Fermer le diagnostic"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <AdminDiagnosticsPanel />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectEditorModal({
  initial,
  initialTab = 'description',
  requests,
  users,
  likesCount,
  onClose,
  onSave,
}: {
  initial?: ProjectItem;
  initialTab?: EditorTab;
  requests: ProjectRequest[];
  users: UserAccount[];
  likesCount: number;
  onClose: () => void;
  onSave: (payload: Omit<ProjectItem, 'id' | 'createdAt' | 'baseLikes'> & { id?: string }) => void;
}) {
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [subtitle, setSubtitle] = useState(initial?.subtitle ?? 'Application web · React');
  const [type, setType] = useState<ProjectType>(initial?.type ?? 'application');
  const [category, setCategory] = useState<ProjectCategory>(initial?.category ?? 'Productivité');
  const [artworkKey, setArtworkKey] = useState<ArtworkKey>(initial?.artworkKey ?? 'gestionPwa');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [objectives, setObjectives] = useState(initial?.objectives ?? '');
  const [features, setFeatures] = useState<string[]>(
    initial?.features ?? ['Design responsive', 'Performance optimisée', 'Interface intuitive'],
  );
  const [newFeature, setNewFeature] = useState('');
  const [techStackText, setTechStackText] = useState(
    (initial?.techStack ?? ['React', 'TypeScript', 'Tailwind CSS']).join(', '),
  );
  const [promptText, setPromptText] = useState(initial?.promptText ?? '');
  const [codeSnippet, setCodeSnippet] = useState(initial?.codeSnippet ?? '');
  const [hasDemo, setHasDemo] = useState(initial?.hasDemo ?? true);
  const [demoType] = useState<DemoType>(
    initial?.demoType ??
      ((initial?.artworkKey === 'agriTrack' ? 'gestionPwa' : initial?.artworkKey ?? 'gestionPwa') as DemoType),
  );
  const [demoUrl, setDemoUrl] = useState(initial?.demoUrl ?? '');
  const [demoAccessMode, setDemoAccessMode] = useState<DemoAccessMode>(
    initial?.demoAccessMode ?? 'everyone',
  );
  const [allowedDemoUserIds, setAllowedDemoUserIds] = useState<string[]>(
    initial?.allowedDemoUserIds ?? [],
  );
  const [allowDownload, setAllowDownload] = useState<boolean>(initial?.allowDownload ?? true);
  const [linkedRequestId] = useState<string | undefined>(initial?.linkedRequestId);
  const [linkedClientId] = useState<string | undefined>(initial?.linkedClientId);
  const [linkedClientName] = useState<string | undefined>(initial?.linkedClientName);
  const [testerSearch, setTesterSearch] = useState('');
  const [videoLabel] = useState(initial?.videoLabel ?? '');
  const [isPublished, setIsPublished] = useState(initial?.isPublished ?? true);
  const [status] = useState<ProjectStatus>(initial?.status ?? 'in_progress');
  const [importedFile, setImportedFile] = useState<AttachmentMeta | undefined>(
    initial?.importedFile,
  );
  const [projectServerId, setProjectServerId] = useState<string | undefined>(initial?.id);
  const [serverBuild, setServerBuild] = useState<ServerBuildRecord | null>(null);
  const [lastZipFile, setLastZipFile] = useState<File | null>(null);
  const [isPublishingBuild, setIsPublishingBuild] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fileMeta, setFileMeta] = useState<ProjectFileMetadataSummary | null>(null);
  const [isLoadingFileMeta, setIsLoadingFileMeta] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [showReadmePreview, setShowReadmePreview] = useState(false);
  const [codeViewMode, setCodeViewMode] = useState<'explorer' | 'snippet'>('explorer');
  const [copiedLocalCode, setCopiedLocalCode] = useState(false);
  const [fileMetaRefreshKey, setFileMetaRefreshKey] = useState(0);

  // Load existing server build & logs when editing a project that has a buildId
  useEffect(() => {
    if (!initial?.buildId) return;
    let cancelled = false;
    fetchBuildRecord(initial.buildId)
      .then((rec) => {
        if (!cancelled) setServerBuild(rec);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initial?.buildId]);

  const titleRef = useRef(title);
  const descriptionRef = useRef(description);
  const objectivesRef = useRef(objectives);
  const codeSnippetRef = useRef(codeSnippet);
  titleRef.current = title;
  descriptionRef.current = description;
  objectivesRef.current = objectives;
  codeSnippetRef.current = codeSnippet;

  const effectiveSourceProjectId = projectServerId ?? initial?.id;
  const effectiveSourceBuildId = serverBuild?.id ?? initial?.buildId;
  const effectiveHasServerSource = Boolean(
    effectiveSourceProjectId &&
      (serverBuild?.hasSourceArchive ||
        initial?.hasSourceArchive ||
        serverBuild?.buildStatus === 'succeeded' ||
        initial?.buildStatus === 'succeeded' ||
        effectiveSourceBuildId),
  );

  // Apply extracted real file metadata into form fields (fill only empty fields unless force=true)
  const applyExtractedMetadata = (
    meta: ProjectFileMetadataSummary,
    force = false,
  ): string[] => {
    const applied: string[] = [];
    if (meta.title && (force || !titleRef.current.trim())) {
      setTitle(meta.title);
      applied.push('nom');
    }
    if (meta.subtitle && force) {
      setSubtitle(meta.subtitle);
      applied.push('sous-titre');
    }
    if (meta.description && (force || !descriptionRef.current.trim())) {
      setDescription(meta.description);
      applied.push('description');
    }
    if (meta.objectives && (force || !objectivesRef.current.trim())) {
      setObjectives(meta.objectives);
      applied.push('objectifs');
    }
    if (meta.features && meta.features.length > 0 && force) {
      setFeatures(meta.features);
      applied.push('fonctionnalités');
    }
    if (meta.techStack && meta.techStack.length > 0 && (force || !initial?.techStack?.length)) {
      setTechStackText(meta.techStack.join(', '));
      applied.push('technologies');
    }
    if (meta.type && force) {
      setType(meta.type);
    }
    if (meta.codeSnippet && (force || !codeSnippetRef.current.trim())) {
      setCodeSnippet(meta.codeSnippet);
      applied.push(meta.codeSourcePath ? `code (${meta.codeSourcePath})` : 'code');
    }
    return applied;
  };

  // Load real project file metadata (server source archive or local imported file)
  useEffect(() => {
    let cancelled = false;
    if (!effectiveSourceProjectId && !importedFile?.id) {
      setFileMeta({
        sourceKind: 'none',
        sourceLabel: 'Aucun fichier lié',
        hasSourceArchive: false,
        metadataFiles: [],
      });
      return;
    }

    setIsLoadingFileMeta(true);
    loadProjectFileMetadata({
      projectId: effectiveHasServerSource ? effectiveSourceProjectId : undefined,
      buildId: effectiveSourceBuildId,
      importedFile,
      accessOptions: {
        buildId: effectiveSourceBuildId,
        userRole: 'admin',
      },
    })
      .then((meta) => {
        if (cancelled) return;
        setFileMeta(meta);
        if (meta.sourceKind === 'none') {
          setCodeViewMode('snippet');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFileMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveSourceProjectId,
    effectiveSourceBuildId,
    effectiveHasServerSource,
    serverBuild?.version,
    serverBuild?.buildStatus,
    importedFile?.id,
    fileMetaRefreshKey,
  ]);

  // Poll build record while compilation is in progress (stable interval independent of typing)
  const activeBuildId = serverBuild?.id;
  const activeBuildStatus = serverBuild?.buildStatus;
  useEffect(() => {
    if (
      !activeBuildId ||
      (activeBuildStatus !== 'queued' &&
        activeBuildStatus !== 'extracting' &&
        activeBuildStatus !== 'installing' &&
        activeBuildStatus !== 'building')
    ) {
      return;
    }
    let cancelled = false;
    const timer = setInterval(() => {
      fetchBuildRecord(activeBuildId)
        .then((rec) => {
          if (cancelled) return;
          setServerBuild(rec);
          if (rec.buildStatus === 'succeeded') {
            setIsImporting(false);
            setHasDemo(true);
            if (!titleRef.current.trim() && rec.detectedTitle) setTitle(rec.detectedTitle);
            if (!descriptionRef.current.trim() && rec.detectedDescription) {
              setDescription(rec.detectedDescription);
            }
            if (rec.detectedTechStack.length > 0) setTechStackText(rec.detectedTechStack.join(', '));
            if (rec.previewUrl) setDemoUrl(rec.previewUrl);
            setCodeViewMode('explorer');
            setFileMetaRefreshKey((k) => k + 1);
            void loadProjectFileMetadata({
              projectId: rec.projectId,
              buildId: rec.id,
              accessOptions: { buildId: rec.id, userRole: 'admin' },
            }).then((meta) => {
              if (cancelled) return;
              setFileMeta(meta);
              const applied = applyExtractedMetadata(meta, false);
              if (applied.length > 0) {
                setSyncNotice(`Champs liés automatiquement aux fichiers : ${applied.join(', ')}.`);
              }
            });
            setImportFeedback({
              kind: 'success',
              text:
                rec.mode === 'static'
                  ? `Archive statique v${rec.version} hébergée avec succès. Aperçu disponible sur ${rec.previewUrl}.`
                  : `Compilation réussie (v${rec.version}) ! Aperçu réel généré et stocké sur ${rec.previewUrl}.`,
            });
          } else if (rec.buildStatus === 'failed') {
            setIsImporting(false);
            setIsPublished(false);
            const label = rec.errorCode ? BUILD_ERROR_LABELS[rec.errorCode] : 'Erreur de compilation';
            setImportFeedback({
              kind: 'error',
              text: `${label} : ${rec.errorMessage || 'Consultez les journaux de compilation.'}`,
            });
          }
        })
        .catch(() => {});
    }, 1200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeBuildId, activeBuildStatus]);

  const handleSyncDescriptionFromFiles = async () => {
    setSyncNotice(null);
    setIsLoadingFileMeta(true);
    try {
      const meta = await loadProjectFileMetadata({
        projectId: effectiveHasServerSource ? effectiveSourceProjectId : undefined,
        buildId: effectiveSourceBuildId,
        importedFile,
        accessOptions: {
          buildId: effectiveSourceBuildId,
          userRole: 'admin',
        },
      });
      setFileMeta(meta);
      if (meta.sourceKind === 'none') {
        setSyncNotice('Aucun fichier source trouvé pour ce projet.');
        return;
      }
      const applied = applyExtractedMetadata(meta, true);
      setSyncNotice(
        applied.length > 0
          ? `Synchronisé depuis les fichiers du projet : ${applied.join(', ')}.`
          : 'Aucune description exploitable trouvée dans les fichiers (README.md, package.json, index.html).',
      );
    } finally {
      setIsLoadingFileMeta(false);
    }
  };

  const usersById = useMemo(() => {
    const map = new Map<string, UserAccount>();
    for (const u of users) map.set(u.id, u);
    return map;
  }, [users]);

  const { requestersList, otherUsersList } = useMemo(() => {
    const q = testerSearch.trim().toLowerCase();
    const requestByClient = new Map<string, ProjectRequest[]>();
    for (const req of requests) {
      const list = requestByClient.get(req.clientId) ?? [];
      list.push(req);
      requestByClient.set(req.clientId, list);
    }

    const reqClients: Array<{
      id: string;
      name: string;
      email: string;
      avatarInitials: string;
      avatarColor: string;
      avatarUrl?: string;
      verified: boolean;
      suspended: boolean;
      latestRequest: ProjectRequest;
      requestCount: number;
    }> = [];

    for (const [clientId, clientReqs] of requestByClient.entries()) {
      const sorted = [...clientReqs].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      const latest = sorted[0];
      const user = usersById.get(clientId);
      if (user?.deletedAt) continue;
      const name = user?.name ?? latest.clientName;
      const email = user?.email ?? latest.clientEmail;
      const matches =
        !q ||
        name.toLowerCase().includes(q) ||
        email.toLowerCase().includes(q) ||
        sorted.some(
          (r) =>
            r.code.toLowerCase().includes(q) ||
            r.projectName.toLowerCase().includes(q),
        );
      if (!matches) continue;
      const parts = name.trim().split(/\s+/);
      const fallbackInitials =
        ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'CL';
      reqClients.push({
        id: clientId,
        name,
        email,
        avatarInitials: user?.avatarInitials ?? fallbackInitials,
        avatarColor: user?.avatarColor ?? '#166534',
        avatarUrl: user?.avatarUrl,
        verified: Boolean(user?.verified),
        suspended: user?.status === 'suspended',
        latestRequest: latest,
        requestCount: sorted.length,
      });
    }

    const others = users.filter((u) => {
      if (u.deletedAt || u.role === 'admin' || requestByClient.has(u.id)) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.handle.toLowerCase().includes(q)
      );
    });

    return { requestersList: reqClients, otherUsersList: others };
  }, [requests, users, usersById, testerSearch]);

  const toggleAllowedUser = (userId: string) => {
    setAllowedDemoUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const accessSummaryLabel = useMemo(() => {
    if (!hasDemo) return 'Démo désactivée';
    switch (demoAccessMode) {
      case 'everyone':
        return 'Tout le monde (public)';
      case 'authenticated':
        return 'Tous les membres connectés';
      case 'request_owner':
        return linkedClientName
          ? `Uniquement ${linkedClientName}`
          : 'Aucun client lié pour le moment';
      case 'selected_users':
        return allowedDemoUserIds.length > 0
          ? `${allowedDemoUserIds.length} personne(s) autorisée(s)`
          : 'Aucune personne sélectionnée';
    }
  }, [hasDemo, demoAccessMode, linkedClientName, allowedDemoUserIds.length]);

  const parsedTechStack = techStackText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const buildPayload = (): Omit<ProjectItem, 'id' | 'createdAt' | 'baseLikes'> & { id?: string } => {
    const trimmedTitle = title.trim();
    const effectiveBuildStatus = serverBuild?.buildStatus ?? initial?.buildStatus;
    const effectiveBuildId = serverBuild?.id ?? initial?.buildId;
    const effectiveBuildSuccess = !effectiveBuildStatus || effectiveBuildStatus === 'succeeded';
    const effectivePublished = effectiveBuildSuccess ? isPublished : false;
    const effectiveHasArtifact =
      effectiveBuildStatus === 'succeeded' || Boolean(importedFile);
    const effectiveHasDemo =
      linkedRequestId && effectiveHasArtifact ? true : hasDemo;
    const effectiveStatus: ProjectStatus =
      linkedRequestId && effectiveHasArtifact ? 'completed' : status;
    return {
      id: projectServerId ?? initial?.id,
      title: trimmedTitle,
      subtitle: subtitle.trim() || (type === 'application' ? 'Application web' : 'Site web'),
      type,
      category,
      artworkKey,
      description: description.trim() || 'Projet numérique conçu par KING YVAN.',
      objectives: objectives.trim() || 'Fournir une expérience moderne, rapide et sécurisée.',
      features:
        features.map((f) => f.trim()).filter(Boolean).length > 0
          ? features.map((f) => f.trim()).filter(Boolean)
          : ['Design responsive', 'Performance optimisée', 'Interface intuitive'],
      techStack:
        parsedTechStack.length > 0 ? parsedTechStack : ['React', 'TypeScript', 'Tailwind CSS'],
      promptText:
        promptText.trim() ||
        `Conçois ${trimmedTitle || 'ce projet'} en thème sombre moderne (#080A09) avec accent vert (#20D65A).`,
      codeSnippet:
        codeSnippet.trim() ||
        `export const app = { name: ${JSON.stringify(trimmedTitle || 'Projet')} };`,
      hasDemo: effectiveHasDemo,
      demoType,
      demoUrl: serverBuild?.previewUrl ?? (demoUrl.trim() || undefined),
      demoAccessMode:
        linkedRequestId && !effectivePublished ? 'request_owner' : demoAccessMode,
      allowedDemoUserIds,
      allowDownload,
      videoLabel: videoLabel.trim() || undefined,
      isPublished: effectivePublished,
      status: effectiveStatus,
      linkedClientId,
      linkedClientName,
      linkedRequestId,
      importedFile,
      buildId: effectiveBuildId,
      buildVersion: serverBuild?.version ?? initial?.buildVersion,
      buildStatus: effectiveBuildStatus,
      publishStatus:
        effectiveBuildId && effectiveBuildStatus === 'succeeded'
          ? effectivePublished
            ? 'published'
            : 'unpublished'
          : serverBuild?.publishStatus ?? initial?.publishStatus,
      previewUrl: serverBuild?.previewUrl ?? initial?.previewUrl,
      lastBuiltAt: serverBuild?.lastBuiltAt ?? initial?.lastBuiltAt,
      buildFramework: serverBuild?.framework ?? initial?.buildFramework,
      buildPackageManager: serverBuild?.packageManager ?? initial?.buildPackageManager,
      buildErrorCode: serverBuild?.errorCode ?? initial?.buildErrorCode,
      buildErrorMessage: serverBuild?.errorMessage ?? initial?.buildErrorMessage,
      hasSourceArchive: serverBuild?.hasSourceArchive ?? initial?.hasSourceArchive,
      sourceFileCount: serverBuild?.sourceStats?.totalFiles ?? initial?.sourceFileCount,
    };
  };

  const launchServerZipBuild = async (file: File, allowStaticWithoutPackageJson = false) => {
    setIsImporting(true);
    setImportFeedback(null);
    setLastZipFile(file);
    try {
      const started = await uploadArchiveForBuild(file, {
        projectId: projectServerId ?? initial?.id,
        projectTitle: title.trim() || file.name.replace(/\.zip$/i, ''),
        allowStaticWithoutPackageJson,
        onProgress: (percent, sentBytes, totalBytes) => {
          setImportFeedback({
            kind: 'success',
            text: `Envoi de « ${file.name} » : ${percent} % (${formatBytes(sentBytes)} / ${formatBytes(totalBytes)})…`,
          });
        },
      });
      setProjectServerId(started.projectId);
      setServerBuild(started);
      setImportedFile({
        id: started.id,
        name: file.name,
        size: file.size,
        type: 'application/zip',
        previewKind: 'html',
      });
      setImportFeedback({
        kind: 'success',
        text: allowStaticWithoutPackageJson
          ? `Archive statique « ${file.name} » en cours d’hébergement (v${started.version})...`
          : `Archive « ${file.name} » envoyée. Compilation isolée en cours (v${started.version})...`,
      });
    } catch (err) {
      setIsImporting(false);
      if (err instanceof BuildApiError) {
        const label = err.errorCode ? BUILD_ERROR_LABELS[err.errorCode] : 'Erreur d’importation';
        setImportFeedback({ kind: 'error', text: `${label} : ${err.message}` });
      } else {
        setImportFeedback({
          kind: 'error',
          text: `Erreur d’envoi de l’archive « ${file.name} ». Vérifiez la connexion au serveur.`,
        });
      }
    }
  };

  const handlePublishBuild = async () => {
    if (!serverBuild || serverBuild.buildStatus !== 'succeeded') return;
    setIsPublishingBuild(true);
    try {
      const payload = buildPayload();
      const { build: published } = await publishBuildOnServer(serverBuild.id, {
        ...payload,
        title: payload.title || serverBuild.detectedTitle || serverBuild.projectTitle,
      });
      setServerBuild(published);
      setIsPublished(true);
      setImportFeedback({
        kind: 'success',
        text: `Build v${published.version} publié ! Accessible depuis tout compte et appareil via ${published.previewUrl}.`,
      });
    } catch (err) {
      setImportFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur de publication.',
      });
    } finally {
      setIsPublishingBuild(false);
    }
  };

  const handleUnpublishBuild = async () => {
    if (!serverBuild) return;
    setIsPublishingBuild(true);
    try {
      const unpublished = await unpublishBuildOnServer(serverBuild.id);
      setServerBuild(unpublished);
      setIsPublished(false);
      setImportFeedback({
        kind: 'success',
        text: `Build v${unpublished.version} retiré de la publication publique.`,
      });
    } catch (err) {
      setImportFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la dépublication.',
      });
    } finally {
      setIsPublishingBuild(false);
    }
  };

  const handleRetryBuild = async () => {
    if (!serverBuild) return;
    setIsImporting(true);
    setImportFeedback(null);
    try {
      const retried = await retryBuildOnServer(serverBuild.id, false);
      setServerBuild(retried);
      setImportFeedback({
        kind: 'success',
        text: `Nouvelle tentative en file d’attente (v${retried.version})...`,
      });
    } catch (err) {
      if (lastZipFile && err instanceof BuildApiError && err.status === 410) {
        await launchServerZipBuild(lastZipFile, false);
        return;
      }
      setIsImporting(false);
      setImportFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Impossible de relancer la compilation.',
      });
    }
  };

  const processImportedFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const isZipFile = ext === 'zip';
    const maxBytes = isZipFile ? MAX_ARCHIVE_BYTES : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      setImportFeedback({
        kind: 'error',
        text: isZipFile
          ? `Archive trop volumineuse (${MAX_ARCHIVE_MB} Mo maximum).`
          : 'Fichier trop volumineux (20 Mo maximum).',
      });
      return;
    }

    if (isZipFile) {
      const baseNameZip = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      if (!title.trim() && baseNameZip) {
        setTitle(baseNameZip);
      }
      await launchServerZipBuild(file, false);
      return;
    }

    setIsImporting(true);
    setImportFeedback(null);

    const fileId = generateId('file');
    const mimeType = file.type || ext || 'application/octet-stream';
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
    if (!title.trim() && baseName) {
      setTitle(baseName);
    }

    const readAsText = (f: File) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error ?? new Error('Lecture impossible'));
        reader.readAsText(f);
      });

    const readAsDataUrl = (f: File) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error ?? new Error('Lecture impossible'));
        reader.readAsDataURL(f);
      });

    try {
      const isHtml = ext === 'html' || ext === 'htm';
      const isSvg = ext === 'svg';
      const isZip = ext === 'zip';
      const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
      const isPdf = ext === 'pdf';
      const isJson = ext === 'json';
      const isCode = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'css'].includes(ext);
      const isText = ['txt', 'md'].includes(ext);

      if (isHtml) {
        const content = await readAsText(file);
        const extractedTitle = extractHtmlTitle(content);
        if (!title.trim() && extractedTitle) {
          setTitle(extractedTitle);
        }
        const saved = await savePreview({
          id: fileId,
          fileName: file.name,
          mimeType: 'text/html',
          kind: 'html',
          content,
          sourceCode: content,
          updatedAt: Date.now(),
        });
        setHasDemo(true);
        setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'text/html', previewKind: 'html' });
        setCodeSnippet(content.slice(0, 12000));
        setImportFeedback({
          kind: saved ? 'success' : 'error',
          text: saved
            ? `Application « ${file.name} » importée. Sa vraie preview interactive est prête dans Tester.`
            : `Application « ${file.name} » importée, mais le stockage local est saturé pour conserver la preview après rechargement.`,
        });
        return;
      }

      if (isSvg) {
        const content = await readAsText(file);
        await savePreview({
          id: fileId,
          fileName: file.name,
          mimeType: 'image/svg+xml',
          kind: 'svg',
          content,
          updatedAt: Date.now(),
        });
        setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'image/svg+xml', previewKind: 'svg' });
        setCodeSnippet(content.slice(0, 12000));
        setImportFeedback({
          kind: 'success',
          text: `Visuel SVG « ${file.name} » importé et prêt pour la preview.`,
        });
        return;
      }

      if (isZip) {
        await launchServerZipBuild(file, false);
        return;
      }

      if (isImage) {
        const dataUrl = await readAsDataUrl(file);
        await savePreview({
          id: fileId,
          fileName: file.name,
          mimeType,
          kind: 'image',
          content: dataUrl,
          updatedAt: Date.now(),
        });
        setImportedFile({ id: fileId, name: file.name, size: file.size, type: mimeType, previewKind: 'image' });
        setImportFeedback({
          kind: 'success',
          text: `Image « ${file.name} » importée et prête pour la preview.`,
        });
        return;
      }

      if (isPdf) {
        const dataUrl = await readAsDataUrl(file);
        await savePreview({
          id: fileId,
          fileName: file.name,
          mimeType: 'application/pdf',
          kind: 'pdf',
          content: dataUrl,
          updatedAt: Date.now(),
        });
        setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'application/pdf', previewKind: 'pdf' });
        setImportFeedback({
          kind: 'success',
          text: `Document PDF « ${file.name} » importé et prêt pour la preview.`,
        });
        return;
      }

      if (isJson) {
        const content = await readAsText(file);
        try {
          const parsed = JSON.parse(content) as Partial<ProjectItem> & {
            html?: string;
            previewHtml?: string;
          };
          const applied: string[] = [];
          if (typeof parsed.title === 'string' && parsed.title.trim()) {
            setTitle(parsed.title.trim());
            applied.push('nom');
          }
          if (typeof parsed.subtitle === 'string' && parsed.subtitle.trim()) {
            setSubtitle(parsed.subtitle.trim());
            applied.push('sous-titre');
          }
          if (typeof parsed.description === 'string' && parsed.description.trim()) {
            setDescription(parsed.description.trim());
            applied.push('description');
          }
          if (typeof parsed.objectives === 'string' && parsed.objectives.trim()) {
            setObjectives(parsed.objectives.trim());
            applied.push('objectifs');
          }
          if (Array.isArray(parsed.features)) {
            const valid = parsed.features.filter((f): f is string => typeof f === 'string' && Boolean(f.trim()));
            if (valid.length > 0) {
              setFeatures(valid);
              applied.push('fonctionnalités');
            }
          }
          if (Array.isArray(parsed.techStack)) {
            const valid = parsed.techStack.filter((t): t is string => typeof t === 'string' && Boolean(t.trim()));
            if (valid.length > 0) {
              setTechStackText(valid.join(', '));
              applied.push('technologies');
            }
          }
          if (typeof parsed.promptText === 'string' && parsed.promptText.trim()) {
            setPromptText(parsed.promptText);
            applied.push('prompt');
          }
          if (typeof parsed.codeSnippet === 'string' && parsed.codeSnippet.trim()) {
            setCodeSnippet(parsed.codeSnippet);
            applied.push('code');
          }
          if (typeof parsed.demoUrl === 'string' && parsed.demoUrl.trim()) {
            setDemoUrl(parsed.demoUrl.trim());
            applied.push('URL de démo');
          }
          if (parsed.type === 'application' || parsed.type === 'website') {
            setType(parsed.type);
          }
          if (parsed.category && CATEGORY_OPTIONS.includes(parsed.category as ProjectCategory)) {
            setCategory(parsed.category as ProjectCategory);
          }
          const embeddedHtml =
            typeof parsed.previewHtml === 'string'
              ? parsed.previewHtml
              : typeof parsed.html === 'string'
                ? parsed.html
                : null;
          if (embeddedHtml && embeddedHtml.trim()) {
            await savePreview({
              id: fileId,
              fileName: file.name,
              mimeType: 'text/html',
              kind: 'html',
              content: embeddedHtml,
              updatedAt: Date.now(),
            });
            setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'application/json', previewKind: 'html' });
            applied.push('preview HTML');
          } else {
            await savePreview({
              id: fileId,
              fileName: file.name,
              mimeType: 'application/json',
              kind: 'text',
              content,
              updatedAt: Date.now(),
            });
            setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'application/json', previewKind: 'text' });
            if (!parsed.codeSnippet) setCodeSnippet(content.slice(0, 12000));
          }
          setImportFeedback({
            kind: 'success',
            text:
              applied.length > 0
                ? `Projet importé depuis « ${file.name} » (${applied.join(', ')} pré-remplis).`
                : `Fichier JSON « ${file.name} » importé et chargé.`,
          });
        } catch {
          await savePreview({
            id: fileId,
            fileName: file.name,
            mimeType: 'application/json',
            kind: 'text',
            content,
            updatedAt: Date.now(),
          });
          setImportedFile({ id: fileId, name: file.name, size: file.size, type: 'application/json', previewKind: 'text' });
          setImportFeedback({
            kind: 'error',
            text: `Fichier « ${file.name} » attaché, mais le JSON n’a pas pu être analysé.`,
          });
        }
        return;
      }

      if (isCode) {
        const content = await readAsText(file);
        setCodeSnippet(content.slice(0, 12000));
        let built: { html: string; modeLabel: string } | null = null;
        let compileError: string | null = null;
        try {
          built = await buildSingleFilePreviewHtml(content, file.name);
        } catch (err) {
          built = null;
          compileError = err instanceof Error ? err.message : 'Erreur de compilation';
        }
        if (built) {
          const saved = await savePreview({
            id: fileId,
            fileName: file.name,
            mimeType: 'text/html',
            kind: 'html',
            content: built.html,
            sourceCode: content,
            updatedAt: Date.now(),
          });
          setHasDemo(true);
          setImportedFile({ id: fileId, name: file.name, size: file.size, type: mimeType, previewKind: 'html' });
          setImportFeedback({
            kind: saved ? 'success' : 'error',
            text: saved
              ? `Fichier « ${file.name} » importé (${built.modeLabel}). Sa preview interactive est prête dans Tester.`
              : `Fichier « ${file.name} » compilé, mais le stockage local est saturé pour conserver la preview après rechargement.`,
          });
        } else {
          await savePreview({
            id: fileId,
            fileName: file.name,
            mimeType,
            kind: 'text',
            content,
            sourceCode: content,
            updatedAt: Date.now(),
          });
          setImportedFile({ id: fileId, name: file.name, size: file.size, type: mimeType, previewKind: 'text' });
          setImportFeedback({
            kind: compileError ? 'error' : 'success',
            text: compileError
              ? `Fichier « ${file.name} » importé en mode code (preview interactive impossible : ${compileError}).`
              : `Fichier « ${file.name} » importé. Son contenu sera affiché dans la preview.`,
          });
        }
        return;
      }

      if (isText) {
        const content = await readAsText(file);
        await savePreview({
          id: fileId,
          fileName: file.name,
          mimeType,
          kind: 'text',
          content,
          sourceCode: content,
          updatedAt: Date.now(),
        });
        setImportedFile({ id: fileId, name: file.name, size: file.size, type: mimeType, previewKind: 'text' });
        setDescription(content.slice(0, 4000));
        setImportFeedback({
          kind: 'success',
          text: `Fichier « ${file.name} » importé et chargé dans la description.`,
        });
        return;
      }

      setImportedFile({ id: fileId, name: file.name, size: file.size, type: mimeType, previewKind: 'unsupported' });
      setImportFeedback({
        kind: 'success',
        text: `Fichier « ${file.name} » (${formatBytes(file.size)}) rattaché au projet.`,
      });
    } catch {
      setImportFeedback({
        kind: 'error',
        text: `Impossible de lire le fichier « ${file.name} ». Réessayez avec un fichier valide.`,
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processImportedFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processImportedFile(file);
  };

  const handleAddFeature = () => {
    const trimmed = newFeature.trim();
    if (!trimmed) return;
    setFeatures((prev) => [...prev, trimmed]);
    setNewFeature('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTab('description');
      setFormError('Le nom du projet est requis.');
      return;
    }
    setFormError(null);
    onSave(buildPayload());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6 bg-black/80 backdrop-blur-sm animate-ky-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="proj-editor-title"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#101412] border border-[#242D28] overflow-hidden shadow-2xl transition-[max-width] duration-200 ${
          tab === 'code' && (fileMeta?.sourceKind === 'server' || fileMeta?.sourceKind === 'local')
            ? 'sm:max-w-4xl'
            : 'sm:max-w-2xl'
        }`}
      >
        {/* Compact modal header without illustrative banner */}
        <div className="px-5 py-4 border-b border-[#1E2521] bg-[#101412] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-xs text-[#20D65A] font-medium truncate">
              {type === 'application' ? 'Application' : 'Site web'} · {category}
            </p>
            <h3
              id="proj-editor-title"
              className="font-display font-bold text-xl sm:text-2xl text-white mt-0.5 truncate"
            >
              {title.trim() || (initial ? 'Modifier le projet' : 'Nouveau projet')}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-[#141816] border-[#28322C] text-white text-xs font-semibold"
              title={`${likesCount.toLocaleString('fr-FR')} likes`}
            >
              <Heart className="w-4 h-4 fill-[#20D65A] text-[#20D65A]" />
              <span className="tabular-nums">{formatCompactNumber(likesCount)}</span>
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-[#151A17] border border-white/10 flex items-center justify-center text-white hover:bg-[#1E2622] transition-colors"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Section Tabs mirroring client ProjectDetailModal */}
        <div className="px-5 border-b border-[#1E2521] flex items-center gap-5 sm:gap-6 overflow-x-auto no-scrollbar shrink-0">
          {[
            { id: 'description' as const, label: 'Description', icon: FileText },
            { id: 'code' as const, label: 'Code', icon: Code2 },
            { id: 'publication' as const, label: 'Démo & Statut', icon: Play },
            { id: 'import' as const, label: 'Importer un projet', icon: Upload },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative inline-flex items-center gap-2 py-3.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-white' : 'text-[#9BA59F] hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#20D65A]' : ''}`} />
                {item.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#20D65A] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {formError && (
            <div className="rounded-xl bg-[#2A1515] border border-[#4A2222] px-4 py-2.5 text-xs text-[#FCA5A5]">
              {formError}
            </div>
          )}

          {tab === 'description' && (
            <>
              {/* Real project files link banner */}
              <div className="rounded-2xl bg-[#0B0F0C] border border-[#222C26] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <FileText className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      <span className="truncate">
                        {isLoadingFileMeta
                          ? 'Analyse des fichiers du projet…'
                          : fileMeta?.sourceKind === 'server' || fileMeta?.sourceKind === 'local'
                            ? fileMeta.sourceLabel
                            : 'Aucun fichier source lié'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8E9892] truncate">
                      {fileMeta?.sourceKind === 'server' || fileMeta?.sourceKind === 'local'
                        ? fileMeta.metadataFiles.length > 0
                          ? `Fichiers détectés : ${fileMeta.metadataFiles.join(', ')}`
                          : 'Fichiers présents, mais aucun README.md / package.json / index.html détecté.'
                        : 'Importez une archive ZIP ou un fichier pour lier automatiquement la description et le code.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {fileMeta?.readmeContent && (
                      <button
                        type="button"
                        onClick={() => setShowReadmePreview((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#151C18] border border-[#27322B] hover:border-[#20D65A] text-[11px] font-medium text-[#D7E8DC] transition-colors"
                      >
                        <Eye className="w-3 h-3 text-[#20D65A]" />
                        {showReadmePreview ? 'Masquer' : `Voir ${fileMeta.readmePath || 'README'}`}
                      </button>
                    )}
                    {fileMeta?.sourceKind === 'server' || fileMeta?.sourceKind === 'local' ? (
                      <button
                        type="button"
                        disabled={isLoadingFileMeta}
                        onClick={() => void handleSyncDescriptionFromFiles()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#122619] border border-[#20D65A]/50 hover:bg-[#173522] text-[11px] font-semibold text-[#86EFAC] disabled:opacity-60 transition-colors"
                      >
                        {isLoadingFileMeta ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        Synchroniser
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab('import')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-[11px] font-semibold text-white transition-colors"
                      >
                        <Upload className="w-3 h-3 text-[#20D65A]" />
                        Importer un projet
                      </button>
                    )}
                  </div>
                </div>

                {syncNotice && (
                  <p className="text-[11px] text-[#7EF0A2] border-t border-[#1B241F] pt-2">
                    {syncNotice}
                  </p>
                )}

                {showReadmePreview && fileMeta?.readmeContent && (
                  <div className="rounded-xl bg-[#070A08] border border-[#1E2621] p-3 max-h-48 overflow-y-auto">
                    <p className="text-[10px] font-mono text-[#78827C] mb-1.5">
                      {fileMeta.readmePath || 'README.md'}
                    </p>
                    <pre className="font-mono text-[11px] text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                      {fileMeta.readmeContent.slice(0, 6000)}
                    </pre>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block">
                  <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                    Nom du projet
                  </span>
                  <input
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Ex. E-Commerce 3D PWA"
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                    Sous-titre
                  </span>
                  <input
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="Ex. Application web · React"
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <label className="block">
                  <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                    Type
                  </span>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as ProjectType)}
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
                  >
                    <option value="application">Application</option>
                    <option value="website">Site web</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                    Catégorie
                  </span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ProjectCategory)}
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
                  >
                    {CATEGORY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                    Visuel
                  </span>
                  <select
                    value={artworkKey}
                    onChange={(e) => setArtworkKey(e.target.value as ArtworkKey)}
                    className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none"
                  >
                    {ARTWORK_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                  Présentation
                </span>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Décrivez l’expérience et la valeur du projet..."
                  className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-[#E4ECE6] placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none resize-none leading-relaxed"
                />
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                  Objectifs
                </span>
                <textarea
                  rows={2}
                  value={objectives}
                  onChange={(e) => setObjectives(e.target.value)}
                  placeholder="Quel résultat concret ce projet doit-il atteindre ?"
                  className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-[#C8D3CC] placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none resize-none leading-relaxed"
                />
              </label>

              {/* Features editor matching client Check list */}
              <div className="space-y-2.5">
                <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Fonctionnalités principales
                </span>
                <ul className="space-y-2">
                  {features.map((feat, idx) => (
                    <li
                      key={`${feat}-${idx}`}
                      className="flex items-center gap-2.5 rounded-xl bg-[#0B0F0C] border border-[#222C26] px-3 py-2 text-sm text-[#E4ECE6]"
                    >
                      <Check className="w-4 h-4 text-[#20D65A] shrink-0" />
                      <input
                        type="text"
                        value={feat}
                        onChange={(e) =>
                          setFeatures((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item)),
                          )
                        }
                        className="flex-1 min-w-0 bg-transparent text-sm text-[#E4ECE6] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setFeatures((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-[#6E7872] hover:text-[#F87171] transition-colors shrink-0"
                        aria-label="Retirer cette fonctionnalité"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newFeature}
                    onChange={(e) => setNewFeature(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddFeature();
                      }
                    }}
                    placeholder="Ajouter une fonctionnalité..."
                    className="flex-1 rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddFeature}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#18201B] border border-[#26312B] hover:border-[#20D65A] text-xs font-medium text-white transition-colors shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#20D65A]" />
                    Ajouter
                  </button>
                </div>
              </div>

              {/* Tech Stack */}
              <label className="block space-y-1.5">
                <span className="block text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Technologies (séparées par des virgules)
                </span>
                <input
                  value={techStackText}
                  onChange={(e) => setTechStackText(e.target.value)}
                  placeholder="React 19, TypeScript, Tailwind CSS"
                  className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] px-3.5 py-2.5 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                />
                {parsedTechStack.length > 0 && (
                  <p className="text-xs text-[#9BA59F] pt-0.5">{parsedTechStack.join(' · ')}</p>
                )}
              </label>
            </>
          )}

          {tab === 'code' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-white">Code du projet</h4>
                  <p className="text-xs text-[#9BA59F] mt-0.5">
                    {isLoadingFileMeta
                      ? 'Chargement des fichiers sources du projet…'
                      : fileMeta?.sourceKind === 'server'
                        ? `Connecté à ${fileMeta.sourceLabel} (lecture seule & téléchargement ZIP).`
                        : fileMeta?.sourceKind === 'local'
                          ? `Connecté au fichier importé « ${fileMeta.localFile?.fileName} ».`
                          : 'Aucun fichier source lié. Vous pouvez éditer un extrait manuel ou importer un projet.'}
                  </p>
                </div>

                {(fileMeta?.sourceKind === 'server' || fileMeta?.sourceKind === 'local') && (
                  <div className="inline-flex rounded-xl bg-[#0B0F0C] border border-[#222C26] p-1 gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCodeViewMode('explorer')}
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        codeViewMode === 'explorer'
                          ? 'bg-[#20D65A] text-[#080A09]'
                          : 'text-[#9BA59F] hover:text-white'
                      }`}
                    >
                      Fichiers du projet
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeViewMode('snippet')}
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        codeViewMode === 'snippet'
                          ? 'bg-[#20D65A] text-[#080A09]'
                          : 'text-[#9BA59F] hover:text-white'
                      }`}
                    >
                      Extrait fiche client
                    </button>
                  </div>
                )}
              </div>

              {codeViewMode === 'explorer' && fileMeta?.sourceKind === 'server' && effectiveSourceProjectId ? (
                <SourceCodeExplorer
                  projectId={effectiveSourceProjectId}
                  projectTitle={title.trim() || initial?.title || 'Projet'}
                  buildId={effectiveSourceBuildId}
                  hasSourceArchive={fileMeta.hasSourceArchive || serverBuild?.hasSourceArchive || initial?.hasSourceArchive}
                  fallbackSnippet={codeSnippet}
                  accessOptions={{
                    buildId: effectiveSourceBuildId,
                    userRole: 'admin',
                  }}
                />
              ) : codeViewMode === 'explorer' && fileMeta?.sourceKind === 'local' && fileMeta.localFile ? (
                <div className="rounded-2xl border border-[#222C26] bg-[#090D0B] overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[#101613] border-b border-[#1E2521] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-mono text-white truncate">
                      <FileCode2 className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      {fileMeta.localFile.fileName}
                    </span>
                    {!fileMeta.localFile.isBinary && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (fileMeta.localFile?.content) {
                              setCodeSnippet(fileMeta.localFile.content.slice(0, 12000));
                              setCodeViewMode('snippet');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#122619] border border-[#20D65A]/50 text-[11px] font-semibold text-[#86EFAC] hover:bg-[#173522]"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Utiliser comme extrait
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(fileMeta.localFile?.content || '').catch(() => {});
                            setCopiedLocalCode(true);
                            setTimeout(() => setCopiedLocalCode(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18201B] border border-[#28332C] text-[11px] text-white hover:border-[#20D65A]"
                        >
                          {copiedLocalCode ? (
                            <Check className="w-3 h-3 text-[#20D65A]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedLocalCode ? 'Copié' : 'Copier'}
                        </button>
                      </div>
                    )}
                  </div>
                  {fileMeta.localFile.isBinary ? (
                    <div className="p-8 text-center text-xs text-[#9BA59F]">
                      Ce fichier ({fileMeta.localFile.mimeType}) est binaire et ne peut pas être affiché en texte.
                    </div>
                  ) : (
                    <pre className="p-4 max-h-[52vh] overflow-auto font-mono text-xs text-[#E2E8F0] leading-relaxed whitespace-pre">
                      {fileMeta.localFile.content.slice(0, 200000)}
                    </pre>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {fileMeta?.sourceKind === 'none' && !isLoadingFileMeta && (
                    <div className="rounded-xl bg-[#0B0F0C] border border-[#222C26] px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BA59F]">
                      <span>
                        Importez une archive ZIP ou un fichier source pour parcourir tous les fichiers du projet ici.
                      </span>
                      <button
                        type="button"
                        onClick={() => setTab('import')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-[11px] font-semibold text-white shrink-0"
                      >
                        <Upload className="w-3 h-3 text-[#20D65A]" />
                        Importer un projet
                      </button>
                    </div>
                  )}

                  {fileMeta?.codeSnippet && (
                    <div className="rounded-xl bg-[#0D1610] border border-[#1E3B28] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#B6F7CB] truncate">
                        Source disponible :{' '}
                        <code className="font-mono text-white">{fileMeta.codeSourcePath || 'fichier principal'}</code>
                      </span>
                      <button
                        type="button"
                        onClick={() => setCodeSnippet(fileMeta.codeSnippet || '')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#122619] border border-[#20D65A]/50 hover:bg-[#173522] text-[11px] font-semibold text-[#86EFAC] shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Charger depuis ce fichier
                      </button>
                    </div>
                  )}

                  <textarea
                    rows={10}
                    value={codeSnippet}
                    onChange={(e) => setCodeSnippet(e.target.value)}
                    placeholder={`export function App() {\n  return <div>...</div>;\n}`}
                    spellCheck={false}
                    className="w-full rounded-2xl bg-[#080B09] border border-[#222C26] p-4 font-mono text-xs text-[#86EFAC] leading-relaxed placeholder:text-[#4F6356] focus:border-[#20D65A] outline-none resize-none"
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'publication' && (
            <div className="space-y-5">
              {/* Qui peut tester ? */}
              <section className="rounded-2xl bg-[#0B0F0C] border border-[#222C26] p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[#20D65A]" />
                      Qui peut tester ce projet ?
                    </h4>
                    <p className="text-xs text-[#9BA59F] mt-0.5">
                      Choisissez l’audience autorisée à lancer la démonstration interactive.
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                      !hasDemo
                        ? 'bg-[#181C1A] border-[#2C3530] text-[#8E9892]'
                        : (demoAccessMode === 'request_owner' && !linkedClientId) ||
                            (demoAccessMode === 'selected_users' && allowedDemoUserIds.length === 0)
                          ? 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]'
                          : 'bg-[#0F2A18] border-[#1F5130] text-[#4ADE80]'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {accessSummaryLabel}
                  </span>
                </div>

                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2.5 ${!hasDemo ? 'opacity-50 pointer-events-none' : ''}`}>
                  {[
                    {
                      id: 'everyone' as const,
                      title: 'Tout le monde',
                      desc: 'Accès public, même sans compte connecté.',
                      icon: Globe,
                    },
                    {
                      id: 'selected_users' as const,
                      title: 'Personnes choisies',
                      desc: 'Sélection précise de clients et demandeurs.',
                      icon: UserCheck,
                    },
                  ].map((option) => {
                    const Icon = option.icon;
                    const active = demoAccessMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setDemoAccessMode(option.id)}
                        aria-pressed={active}
                        className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-3 ${
                          active
                            ? 'bg-[#0F2416] border-[#20D65A] text-white'
                            : 'bg-[#101412] border-[#222925] text-[#C8D3CC] hover:border-[#344039]'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-[#123820] border-[#20D65A]/50 text-[#20D65A]'
                              : 'bg-[#151A17] border-[#252D28] text-[#8E9892]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-semibold truncate">
                              {option.title}
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                active
                                  ? 'border-[#20D65A] bg-[#20D65A] text-[#080A09]'
                                  : 'border-[#39453E]'
                              }`}
                            >
                              {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#8E9892] mt-0.5 leading-snug">
                            {option.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Alerte configuration incomplète */}
                {hasDemo && demoAccessMode === 'request_owner' && !linkedClientId && (
                  <div className="rounded-xl bg-[#2B2210] border border-[#4B3A18] px-3.5 py-2.5 text-xs text-[#FCD34D]">
                    Sélectionnez une demande de projet ci-dessous pour autoriser son client à tester.
                  </div>
                )}
                {hasDemo && demoAccessMode === 'selected_users' && allowedDemoUserIds.length === 0 && (
                  <div className="rounded-xl bg-[#2B2210] border border-[#4B3A18] px-3.5 py-2.5 text-xs text-[#FCD34D]">
                    Cochez au moins une personne ci-dessous pour lui donner accès au test.
                  </div>
                )}

                {/* Sélection de testeurs spécifiques */}
                {demoAccessMode === 'selected_users' && (
                  <div className="border-t border-[#1D2420] pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-white uppercase tracking-wider">
                          Testeurs autorisés ({allowedDemoUserIds.length})
                        </p>
                        <p className="text-[11px] text-[#8E9892]">
                          Connecté aux demandes de projet et aux comptes clients inscrits.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {requestersList.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setAllowedDemoUserIds((prev) => {
                                const merged = new Set([...prev, ...requestersList.map((r) => r.id)]);
                                return Array.from(merged);
                              })
                            }
                            className="px-2.5 py-1 rounded-lg bg-[#141A16] border border-[#26302B] hover:border-[#20D65A] text-[11px] font-semibold text-[#C8D3CC] hover:text-white transition-colors"
                          >
                            Tout cocher (demandes)
                          </button>
                        )}
                        {allowedDemoUserIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setAllowedDemoUserIds([])}
                            className="px-2.5 py-1 rounded-lg bg-[#141A16] border border-[#26302B] hover:border-[#EF4444]/60 text-[11px] font-semibold text-[#9BA59F] hover:text-[#FCA5A5] transition-colors"
                          >
                            Vider
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#6E7872] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={testerSearch}
                        onChange={(e) => setTesterSearch(e.target.value)}
                        placeholder="Rechercher un client, un e-mail ou un code demande (KY-...)..."
                        className="w-full rounded-xl bg-[#101412] border border-[#242D28] pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto space-y-3 pr-1">
                      {/* Groupe 1 : Clients ayant fait une demande */}
                      <div>
                        <p className="text-[11px] font-semibold text-[#20D65A] uppercase tracking-wider mb-1.5">
                          Clients ayant fait une demande ({requestersList.length})
                        </p>
                        {requestersList.length === 0 ? (
                          <p className="text-xs text-[#6E7872] py-2 px-3 rounded-xl bg-[#101412] border border-[#1E2521]">
                            Aucun demandeur trouvé.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {requestersList.map((client) => {
                              const checked = allowedDemoUserIds.includes(client.id);
                              const reqMeta = getRequestStatusMeta(client.latestRequest.status);
                              return (
                                <button
                                  key={client.id}
                                  type="button"
                                  onClick={() => toggleAllowedUser(client.id)}
                                  className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                                    checked
                                      ? 'bg-[#0F2416] border-[#20D65A]/70'
                                      : 'bg-[#101412] border-[#1F2722] hover:border-[#323F38]'
                                  }`}
                                >
                                  <Avatar
                                    initials={client.avatarInitials}
                                    color={client.avatarColor}
                                    avatarUrl={client.avatarUrl}
                                    name={client.name}
                                    size="sm"
                                    verified={client.verified}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-semibold text-white truncate">
                                        {client.name}
                                      </span>
                                      <span className="font-mono text-[10px] text-[#9BA59F]">
                                        {client.latestRequest.code}
                                      </span>
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${reqMeta.bgClass} ${reqMeta.textClass}`}
                                      >
                                        {reqMeta.label}
                                      </span>
                                      {client.suspended && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded border bg-[#2A1515] border-[#4A2222] text-[10px] font-semibold text-[#F87171]">
                                          Suspendu
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-[#8E9892] truncate">
                                      {client.latestRequest.projectName}
                                      {client.requestCount > 1
                                        ? ` · +${client.requestCount - 1} autre(s)`
                                        : ''}{' '}
                                      · {client.email}
                                    </p>
                                  </div>
                                  <span
                                    className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                      checked
                                        ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09]'
                                        : 'bg-[#0B0F0C] border-[#334039]'
                                    }`}
                                  >
                                    {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Groupe 2 : Autres clients inscrits */}
                      <div>
                        <p className="text-[11px] font-semibold text-[#9BA59F] uppercase tracking-wider mb-1.5">
                          Autres clients inscrits ({otherUsersList.length})
                        </p>
                        {otherUsersList.length === 0 ? (
                          <p className="text-xs text-[#6E7872] py-2 px-3 rounded-xl bg-[#101412] border border-[#1E2521]">
                            Aucun autre compte client inscrit.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {otherUsersList.map((user) => {
                              const checked = allowedDemoUserIds.includes(user.id);
                              return (
                                <button
                                  key={user.id}
                                  type="button"
                                  onClick={() => toggleAllowedUser(user.id)}
                                  className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                                    checked
                                      ? 'bg-[#0F2416] border-[#20D65A]/70'
                                      : 'bg-[#101412] border-[#1F2722] hover:border-[#323F38]'
                                  }`}
                                >
                                  <Avatar
                                    initials={user.avatarInitials}
                                    color={user.avatarColor}
                                    avatarUrl={user.avatarUrl}
                                    name={user.name}
                                    size="sm"
                                    verified={user.verified}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-xs font-semibold text-white truncate">
                                        {user.name}
                                      </span>
                                      {user.status === 'suspended' && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded border bg-[#2A1515] border-[#4A2222] text-[10px] font-semibold text-[#F87171]">
                                          Suspendu
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-[#8E9892] truncate">
                                      {user.email}
                                    </p>
                                  </div>
                                  <span
                                    className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                      checked
                                        ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09]'
                                        : 'bg-[#0B0F0C] border-[#334039]'
                                    }`}
                                  >
                                    {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Téléchargement du projet */}
              <section className="rounded-2xl bg-[#0B0F0C] border border-[#222C26] p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Download className="w-4 h-4 text-[#20D65A]" />
                      Téléchargement du projet
                    </h4>
                    <p className="text-xs text-[#9BA59F] mt-0.5">
                      Choisissez si les utilisateurs peuvent télécharger l’archive ZIP du code source. L’administrateur conserve toujours l’accès.
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                      allowDownload
                        ? 'bg-[#0F2A18] border-[#1F5130] text-[#4ADE80]'
                        : 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {allowDownload ? 'Autorisé' : 'Désactivé'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[
                    {
                      value: true,
                      title: 'Téléchargement autorisé',
                      desc: 'Les utilisateurs autorisés à voir le projet peuvent télécharger le ZIP.',
                      icon: Download,
                    },
                    {
                      value: false,
                      title: 'Téléchargement désactivé',
                      desc: 'Le bouton ZIP est masqué et bloqué côté serveur pour les utilisateurs.',
                      icon: Lock,
                    },
                  ].map((option) => {
                    const Icon = option.icon;
                    const active = allowDownload === option.value;
                    return (
                      <button
                        key={String(option.value)}
                        type="button"
                        onClick={() => setAllowDownload(option.value)}
                        aria-pressed={active}
                        className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-3 ${
                          active
                            ? 'bg-[#0F2416] border-[#20D65A] text-white'
                            : 'bg-[#101412] border-[#222925] text-[#C8D3CC] hover:border-[#344039]'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-[#123820] border-[#20D65A]/50 text-[#20D65A]'
                              : 'bg-[#151A17] border-[#252D28] text-[#8E9892]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-semibold truncate">
                              {option.title}
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                active
                                  ? 'border-[#20D65A] bg-[#20D65A] text-[#080A09]'
                                  : 'border-[#39453E]'
                              }`}
                            >
                              {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#8E9892] mt-0.5 leading-snug">
                            {option.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {tab === 'import' && (
            <div className="space-y-4">
              {linkedClientId && !isPublished && (
                <div className="rounded-xl bg-[#0F2416] border border-[#20D65A]/45 px-4 py-3 flex items-start gap-2.5 text-xs text-[#B6F7CB]">
                  <Lock className="w-4 h-4 text-[#20D65A] shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    <span className="font-semibold text-white">Accès privé client :</span> seule{' '}
                    <span className="font-semibold text-white">
                      {linkedClientName || 'la personne associée à cette demande'}
                    </span>{' '}
                    pourra voir et tester ce projet depuis son espace{' '}
                    <span className="font-semibold text-white">Profil</span> après enregistrement.
                  </p>
                </div>
              )}

              <div>
                <h4 className="text-sm font-semibold text-white">Importer un projet</h4>
                <p className="text-xs text-[#9BA59F] mt-0.5">
                  Importez un fichier projet (<code className="font-mono text-[#C8D3CC]">.json</code>,{' '}
                  <code className="font-mono text-[#C8D3CC]">.zip</code>,{' '}
                  <code className="font-mono text-[#C8D3CC]">.html</code>,{' '}
                  <code className="font-mono text-[#C8D3CC]">.ts/.tsx/.js</code>,{' '}
                  <code className="font-mono text-[#C8D3CC]">.md/.txt</code>,{' '}
                  <code className="font-mono text-[#C8D3CC]">.pdf</code> ou image) depuis votre
                  appareil.
                </p>
              </div>

              <input
                ref={importInputRef}
                type="file"
                accept=".json,.zip,.html,.htm,.js,.jsx,.mjs,.cjs,.ts,.tsx,.css,.svg,.md,.txt,.pdf,.png,.jpg,.jpeg,.webp"
                onChange={handleImportInput}
                className="hidden"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors space-y-3 ${
                  isDragging
                    ? 'border-[#20D65A] bg-[#102917]/60'
                    : 'border-[#26322C] bg-[#0B0F0C] hover:border-[#20D65A]/55'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-[#102917] border border-[#1E4C2D] text-[#20D65A] flex items-center justify-center mx-auto">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Glissez-déposez votre fichier ici
                  </p>
                  <p className="text-xs text-[#8E9892]">
                    ou sélectionnez un fichier depuis votre ordinateur ou téléphone ({MAX_ARCHIVE_MB} Mo max pour .zip)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Choisir un fichier
                </button>
              </div>

              {importFeedback && (
                <div
                  className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
                    importFeedback.kind === 'success'
                      ? 'bg-[#0F2417] border-[#20D65A]/45 text-[#B6F7CB]'
                      : 'bg-[#2A1515] border-[#4A2222] text-[#FCA5A5]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importFeedback.text}</span>
                </div>
              )}

              {importedFile && (
                <div className="rounded-2xl bg-[#0B0F0C] border border-[#222C26] p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#102917] border border-[#1E4C2D] text-[#20D65A] flex items-center justify-center shrink-0">
                      <FileCode2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {importedFile.name}
                      </p>
                      <p className="text-xs text-[#8E9892] font-mono tabular-nums mt-0.5">
                        {formatBytes(importedFile.size)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => importInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-[#18201B] border border-[#2C3731] hover:border-[#20D65A] text-xs font-medium text-white transition-colors"
                    >
                      Remplacer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImportedFile(undefined);
                        setImportFeedback(null);
                        setServerBuild(null);
                        setLastZipFile(null);
                      }}
                      className="p-1.5 rounded-lg bg-[#231515] border border-[#422222] text-[#F87171] hover:bg-[#2F1A1A]"
                      aria-label="Retirer le fichier importé"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {serverBuild && (
                <BuildStatusPanel
                  build={serverBuild}
                  isPublishing={isPublishingBuild}
                  onPublish={handlePublishBuild}
                  onUnpublish={handleUnpublishBuild}
                  onRetry={() => void handleRetryBuild()}
                  onRetryStatic={
                    lastZipFile && serverBuild.errorCode === 'missing_package_json' && serverBuild.hasStaticHtml
                      ? () => void launchServerZipBuild(lastZipFile, true)
                      : undefined
                  }
                />
              )}

              <p className="text-[11px] text-[#78827C] leading-relaxed">
                Les archives <strong className="text-[#C8D3CC]">.zip</strong> contenant un{' '}
                <code className="font-mono text-[#C8D3CC]">package.json</code> (React 19,
                TypeScript, Vite, Tailwind CSS 4, Next.js, etc.) sont compilées dans un
                environnement isolé avec gestion des dépendances, conservation des ressources{' '}
                <code className="font-mono text-[#C8D3CC]">public/</code> et stockage partagé
                accessible depuis tout appareil.
              </p>
            </div>
          )}
        </div>

        {/* Actions footer aligned with client ProjectDetailModal */}
        <div className="p-4 sm:p-5 border-t border-[#1E2521] bg-[#0B0E0C] flex shrink-0">
          <button
            type="submit"
            disabled={isImporting}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] text-sm font-semibold transition-colors"
          >
            <Check className="w-4 h-4" />
            {isImporting ? 'Préparation de l’import...' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </div>
  );
}
