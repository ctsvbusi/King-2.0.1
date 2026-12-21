import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Heart,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  Play,
  RotateCw,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import type { ProjectItem, UserAccount } from '../types';
import {
  downloadProjectSourceArchive,
  FRAMEWORK_LABELS,
  getAbsolutePreviewUrl,
  type SourceAccessOptions,
} from '../utils/buildApi';
import { formatCompactNumber, formatFullDate } from '../utils/formatters';
import { SandboxedPreviewFrame } from './SandboxedPreviewFrame';
import { SourceCodeExplorer } from './SourceCodeExplorer';

export type ProjectDetailTab = 'description' | 'preview' | 'code';

interface ProjectDetailModalProps {
  project: ProjectItem | null;
  initialTab?: ProjectDetailTab;
  currentUser?: UserAccount | null;
  liked: boolean;
  likesCount: number;
  onClose: () => void;
  onToggleLike: (projectId: string) => void;
  onOpenDemo: (project: ProjectItem) => void;
  onRequestSimilar: (project: ProjectItem) => void;
  onOpenProfile?: () => void;
}

function canUserAccessDemo(project: ProjectItem, user?: UserAccount | null): { allowed: boolean; reason?: string } {
  if (user?.role === 'admin') return { allowed: true };
  const mode = project.demoAccessMode ?? 'everyone';
  if (mode === 'everyone') return { allowed: true };
  if (!user) {
    return { allowed: false, reason: 'Connectez-vous pour tester cette démonstration.' };
  }
  if (mode === 'authenticated') return { allowed: true };
  if (mode === 'request_owner') {
    return project.linkedClientId && user.id === project.linkedClientId
      ? { allowed: true }
      : { allowed: false, reason: 'Ce test est réservé au client associé à ce projet.' };
  }
  if (mode === 'selected_users') {
    return (project.allowedDemoUserIds ?? []).includes(user.id)
      ? { allowed: true }
      : { allowed: false, reason: 'Vous n’êtes pas autorisé à tester cette démonstration.' };
  }
  return { allowed: true };
}

export function ProjectDetailModal({
  project,
  initialTab = 'description',
  currentUser,
  liked,
  likesCount,
  onClose,
  onToggleLike,
  onOpenDemo,
  onRequestSimilar,
  onOpenProfile,
}: ProjectDetailModalProps) {
  const [tab, setTab] = useState<ProjectDetailTab>(initialTab);
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const accessOptions: SourceAccessOptions = useMemo(
    () => ({
      buildId: project?.buildId,
      userRole: currentUser?.role,
      userId: currentUser?.id,
    }),
    [project?.buildId, currentUser?.role, currentUser?.id],
  );

  if (!project) return null;

  const isWideTab = tab === 'code' || tab === 'preview';
  const demoUrl = project.previewUrl || project.demoUrl || '';
  const absolutePreviewUrl = demoUrl ? getAbsolutePreviewUrl(demoUrl) : null;
  const isBuildFailed = project.buildStatus === 'failed';
  const demoAccess = canUserAccessDemo(project, currentUser);

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setDownloadError(null);
    try {
      await downloadProjectSourceArchive(project.id, project.title, accessOptions);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Impossible de télécharger l’archive ZIP.',
      );
    } finally {
      setDownloadingZip(false);
    }
  };

  const tabs: Array<{ id: ProjectDetailTab; label: string; icon: typeof FileText }> = [
    { id: 'description', label: 'Présentation', icon: FileText },
    { id: 'preview', label: 'Preview', icon: Eye },
    { id: 'code', label: 'Code source', icon: Code2 },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 lg:p-6 bg-black/80 backdrop-blur-sm animate-ky-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="proj-detail-title"
      onClick={onClose}
    >
      <div
        className={`w-full ${
          isWideTab ? 'sm:max-w-5xl' : 'sm:max-w-2xl'
        } max-h-[94vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#101412] border border-[#242D28] overflow-hidden shadow-2xl transition-[max-width] duration-200`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact modal header without illustrative banner */}
        <div className="px-5 py-4 border-b border-[#1E2521] bg-[#101412] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-xs text-[#20D65A] font-medium truncate">
              {project.type === 'application' ? 'Application' : 'Site web'} · {project.category}
              {project.buildVersion ? ` · v${project.buildVersion}` : ''}
            </p>
            <h2
              id="proj-detail-title"
              className="font-display font-bold text-xl sm:text-2xl text-white mt-0.5 truncate"
            >
              {project.title}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenProfile && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenProfile();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border bg-[#141816] border-[#28322C] text-white hover:border-[#20D65A] hover:text-[#20D65A] text-xs font-semibold transition-colors shrink-0"
                aria-label="Profil"
                title="Profil"
              >
                <User className="w-4 h-4" />
                <span className="hidden sm:inline">Profil</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleLike(project.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors shrink-0 ${
                liked
                  ? 'bg-[#20D65A]/15 border-[#20D65A] text-[#20D65A]'
                  : 'bg-[#141816] border-[#28322C] text-white hover:border-[#3A4740]'
              }`}
              aria-label={liked ? 'Retirer le like' : 'Aimer ce projet'}
            >
              <Heart className={`w-4 h-4 ${liked ? 'fill-[#20D65A] text-[#20D65A]' : ''}`} />
              <span className="tabular-nums">{formatCompactNumber(likesCount)}</span>
            </button>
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

        {/* Section Tabs */}
        <div className="px-5 border-b border-[#1E2521] flex items-center gap-5 sm:gap-6 overflow-x-auto shrink-0">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative inline-flex items-center gap-2 py-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-white' : 'text-[#9BA59F] hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#20D65A]' : ''}`} />
                {item.label}
                {item.id === 'code' && project.sourceFileCount ? (
                  <span className="text-[10px] font-mono text-[#78827C] hidden sm:inline">
                    ({project.sourceFileCount})
                  </span>
                ) : null}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#20D65A] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 min-h-0">
          {tab === 'description' && (
            <>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Présentation
                </h3>
                <p className="text-sm text-[#E4ECE6] leading-relaxed">{project.description}</p>
              </div>

              {(project.buildFramework || project.buildVersion || project.sourceFileCount || project.lastBuiltAt) && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  {project.buildFramework && (
                    <div className="rounded-xl bg-[#0B0F0C] border border-[#1E2521] p-2.5">
                      <p className="text-[10.5px] text-[#78827C]">Environnement</p>
                      <p className="text-white font-medium mt-0.5 truncate">
                        {FRAMEWORK_LABELS[project.buildFramework] || project.buildFramework}
                      </p>
                    </div>
                  )}
                  {project.buildVersion && (
                    <div className="rounded-xl bg-[#0B0F0C] border border-[#1E2521] p-2.5">
                      <p className="text-[10.5px] text-[#78827C]">Version</p>
                      <p className="text-white font-mono font-medium mt-0.5">v{project.buildVersion}</p>
                    </div>
                  )}
                  {project.sourceFileCount ? (
                    <div className="rounded-xl bg-[#0B0F0C] border border-[#1E2521] p-2.5">
                      <p className="text-[10.5px] text-[#78827C]">Fichiers sources</p>
                      <p className="text-white font-mono font-medium mt-0.5 tabular-nums">
                        {project.sourceFileCount} fichiers
                      </p>
                    </div>
                  ) : null}
                  {project.lastBuiltAt && (
                    <div className="rounded-xl bg-[#0B0F0C] border border-[#1E2521] p-2.5">
                      <p className="text-[10.5px] text-[#78827C]">Dernière compilation</p>
                      <p className="text-white text-[11px] font-medium mt-0.5 truncate">
                        {formatFullDate(project.lastBuiltAt)}
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Objectifs
                </h3>
                <p className="text-sm text-[#C8D3CC] leading-relaxed">{project.objectives}</p>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Fonctionnalités principales
                </h3>
                <ul className="space-y-2">
                  {project.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-sm text-[#E4ECE6]">
                      <Check className="w-4 h-4 text-[#20D65A] shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#9BA59F] uppercase tracking-wider">
                  Technologies
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {project.techStack.map((tech) => (
                    <span
                      key={tech}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[#0B0F0C] border border-[#1E2521] text-[#D7E8DC]"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'preview' && (
            <div className="space-y-3">
              {!demoAccess.allowed ? (
                <div className="rounded-2xl border border-[#3B2E14] bg-[#161209] p-8 text-center space-y-2">
                  <Lock className="w-6 h-6 text-[#FBBF24] mx-auto" />
                  <p className="text-sm font-semibold text-white">Aperçu interactif restreint</p>
                  <p className="text-xs text-[#C8D3CC] max-w-md mx-auto">{demoAccess.reason}</p>
                </div>
              ) : isBuildFailed ? (
                <div className="rounded-2xl border border-[#4D2424] bg-[#1D1212] p-6 text-center space-y-2">
                  <AlertCircle className="w-6 h-6 text-[#F87171] mx-auto" />
                  <p className="text-sm font-semibold text-white">
                    La compilation de cette preview a échoué
                  </p>
                  <p className="text-xs text-[#FCA5A5] max-w-lg mx-auto">
                    {project.buildErrorMessage ||
                      'Aucune version compilée fonctionnelle n’est disponible pour le moment. Vous pouvez toujours explorer le code source dans l’onglet « Code source ».'}
                  </p>
                </div>
              ) : absolutePreviewUrl ? (
                <>
                  {/* Preview toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0B0F0C] border border-[#1E2521] px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewportMode('desktop')}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          viewportMode === 'desktop'
                            ? 'bg-[#122619] border border-[#20D65A]/60 text-white'
                            : 'text-[#8E9892] hover:text-white border border-transparent'
                        }`}
                      >
                        <Monitor className="w-3.5 h-3.5" />
                        Ordinateur
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewportMode('mobile')}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          viewportMode === 'mobile'
                            ? 'bg-[#122619] border border-[#20D65A]/60 text-white'
                            : 'text-[#8E9892] hover:text-white border border-transparent'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        Mobile
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIframeReloadKey((k) => k + 1)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141A16] border border-[#242E28] hover:border-[#20D65A] text-xs text-[#D7E8DC]"
                        title="Recharger la preview"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        Recharger
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenDemo(project);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141A16] border border-[#242E28] hover:border-[#20D65A] text-xs text-[#D7E8DC]"
                        title="Ouvrir en plein écran"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        Plein écran
                      </button>
                      <a
                        href={absolutePreviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg bg-[#141A16] border border-[#242E28] hover:border-[#20D65A] text-[#D7E8DC]"
                        title="Ouvrir dans un nouvel onglet"
                        aria-label="Ouvrir dans un nouvel onglet"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>

                  {/* Strictly sandboxed iframe container */}
                  <div className="rounded-2xl border border-[#222C26] bg-[#070A08] p-2 sm:p-3 flex justify-center">
                    <div
                      className={`rounded-xl overflow-hidden bg-white border border-[#222C26] transition-all duration-200 ${
                        viewportMode === 'mobile'
                          ? 'w-[375px] max-w-full h-[560px]'
                          : 'w-full h-[520px]'
                      }`}
                    >
                      {/\/previews\/[a-zA-Z0-9_-]+(?:\/|$|\?)/.test(demoUrl) ? (
                        <SandboxedPreviewFrame
                          previewUrl={demoUrl}
                          title={`Preview interactive — ${project.title}`}
                          reloadKey={iframeReloadKey}
                          className="w-full h-full border-0 bg-white"
                        />
                      ) : (
                        <iframe
                          key={`${project.buildId || project.id}_${iframeReloadKey}`}
                          src={absolutePreviewUrl}
                          title={`Preview interactive — ${project.title}`}
                          sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
                          className="w-full h-full border-0 bg-white"
                        />
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-[#222C26] bg-[#0B0F0C] p-8 text-center space-y-3">
                  <Play className="w-8 h-8 text-[#20D65A] mx-auto" />
                  <p className="text-sm font-semibold text-white">Démonstration interactive prête</p>
                  <p className="text-xs text-[#9BA59F] max-w-md mx-auto">
                    Lancez la démonstration interactive pour tester ce projet en plein écran.
                  </p>
                  {project.hasDemo && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenDemo(project);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-semibold"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Lancer la preview
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'code' && (
            <SourceCodeExplorer
              projectId={project.id}
              projectTitle={project.title}
              buildId={project.buildId}
              hasSourceArchive={project.hasSourceArchive}
              allowDownload={project.allowDownload}
              fallbackSnippet={project.codeSnippet}
              accessOptions={accessOptions}
            />
          )}

        </div>

        {downloadError && (
          <div className="px-5 py-2 bg-[#2A1515] border-t border-[#5B2727] text-xs text-[#FCA5A5]">
            {downloadError}
          </div>
        )}

        {/* Actions footer */}
        <div className="p-4 sm:p-5 border-t border-[#1E2521] bg-[#0B0E0C] flex flex-col sm:flex-row gap-2.5 shrink-0">
          {project.hasDemo && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDemo(project);
              }}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors"
            >
              <Play className="w-4 h-4 fill-current" />
              Tester le projet
            </button>
          )}
          {project.hasSourceArchive &&
            (project.allowDownload !== false || currentUser?.role === 'admin') && (
            <button
              type="button"
              disabled={downloadingZip}
              onClick={() => void handleDownloadZip()}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#2C3731] bg-[#141816] hover:border-[#20D65A] disabled:opacity-60 text-white text-sm font-medium transition-colors"
            >
              {downloadingZip ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#20D65A]" />
              ) : (
                <Download className="w-4 h-4 text-[#20D65A]" />
              )}
              Télécharger ZIP
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onRequestSimilar(project);
            }}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#2C3731] bg-[#141816] hover:bg-[#1A211D] text-white text-sm font-medium transition-colors"
          >
            Demander un projet similaire
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
