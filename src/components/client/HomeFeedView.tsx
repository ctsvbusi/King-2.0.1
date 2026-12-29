import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Code2,
  FileText,
  Globe,
  Heart,
  Loader2,
  Monitor,
  Smartphone,
} from 'lucide-react';
import type { ProjectItem, ProjectType } from '../../types';
import { formatCompactNumber } from '../../utils/formatters';
import {
  getPreview,
  isRenderableHtml,
  isRenderableSvg,
  prepareHtmlSrcDoc,
  wrapSvgPreviewHtml,
} from '../../utils/previewStorage';
import type { ProjectDetailTab } from '../ProjectDetailModal';
import { SandboxedPreviewFrame } from '../SandboxedPreviewFrame';
import { EmptyState } from '../states';

const PREVIEW_URL_RE = /^\/previews\/[a-zA-Z0-9_-]{3,80}(?:\/|$|\?)/;

function getHostedPreviewUrl(project: ProjectItem): string | null {
  if (project.previewUrl && PREVIEW_URL_RE.test(project.previewUrl)) {
    return project.previewUrl;
  }
  if (project.demoUrl && PREVIEW_URL_RE.test(project.demoUrl)) {
    return project.demoUrl;
  }
  return null;
}

function hasLiveCompiledPreview(project: ProjectItem): boolean {
  if (!project.isPublished) return false;
  if (project.buildStatus && project.buildStatus !== 'succeeded') return false;
  return Boolean(getHostedPreviewUrl(project));
}

function canTryLocalImportedPreview(project: ProjectItem): boolean {
  if (!project.isPublished) return false;
  if (project.buildStatus && project.buildStatus !== 'succeeded') return false;
  if (getHostedPreviewUrl(project)) return false;
  if (project.importedFile?.id) return true;
  if (
    project.codeSnippet &&
    (isRenderableHtml(project.codeSnippet) || isRenderableSvg(project.codeSnippet))
  ) {
    return true;
  }
  return false;
}

function LocalImportedPreviewFrame({ project }: { project: ProjectItem }) {
  const [state, setState] = useState<{
    loading: boolean;
    mode: 'html' | 'svg' | 'none';
    srcDoc: string | null;
  }>({ loading: true, mode: 'none', srcDoc: null });

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, mode: 'none', srcDoc: null });

    const run = async () => {
      if (project.importedFile?.id) {
        const stored = await getPreview(project.importedFile.id).catch(() => null);
        if (cancelled) return;
        if (stored?.kind === 'html') {
          setState({ loading: false, mode: 'html', srcDoc: prepareHtmlSrcDoc(stored.content) });
          return;
        }
        if (stored?.kind === 'svg') {
          setState({ loading: false, mode: 'svg', srcDoc: wrapSvgPreviewHtml(stored.content) });
          return;
        }
      }
      if (project.codeSnippet && isRenderableHtml(project.codeSnippet)) {
        if (!cancelled) {
          setState({ loading: false, mode: 'html', srcDoc: prepareHtmlSrcDoc(project.codeSnippet) });
        }
        return;
      }
      if (project.codeSnippet && isRenderableSvg(project.codeSnippet)) {
        if (!cancelled) {
          setState({ loading: false, mode: 'svg', srcDoc: wrapSvgPreviewHtml(project.codeSnippet) });
        }
        return;
      }
      if (!cancelled) {
        setState({ loading: false, mode: 'none', srcDoc: null });
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [project.id, project.importedFile?.id, project.codeSnippet]);

  if (state.loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[#090D0B] text-[#9BA59F]">
        <Loader2 className="w-5 h-5 animate-spin text-[#20D65A]" />
        <p className="text-[11px] font-medium">Chargement…</p>
      </div>
    );
  }

  if (state.mode === 'html' && state.srcDoc) {
    return (
      <iframe
        title={project.title}
        srcDoc={state.srcDoc}
        sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
        className="block w-full h-full border-0 bg-white"
      />
    );
  }

  if (state.mode === 'svg' && state.srcDoc) {
    return (
      <iframe
        title={project.title}
        srcDoc={state.srcDoc}
        sandbox=""
        className="block w-full h-full border-0 bg-[#0D120F]"
      />
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 p-6 text-center bg-[#0B0F0C]">
      <AlertCircle className="w-6 h-6 text-[#F87171]" />
      <p className="text-xs font-semibold text-white">Aperçu indisponible</p>
      <p className="text-[11px] text-[#8E9892] leading-relaxed">
        Aucun aperçu interactif n’est encore associé à ce projet.
      </p>
    </div>
  );
}

const PC_VIRTUAL_WIDTH = 1280;
const PC_BASE_HEIGHT = 12;

function WebsitePcFrame({
  project,
  isScaledPreview,
  children,
}: {
  project: ProjectItem;
  isScaledPreview: boolean;
  children: React.ReactNode;
}) {
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const parent = el.parentElement;
    const applySize = () => {
      const nextW = el.clientWidth;
      let nextH = el.clientHeight;
      const isMobileLayout = typeof window !== 'undefined' && window.innerWidth < 640;
      if (isMobileLayout && parent) {
        const cs = window.getComputedStyle(parent);
        const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        const gap = parseFloat(cs.rowGap) || 0;
        let siblingsH = 0;
        let visibleCount = 0;
        for (const child of Array.from(parent.children)) {
          if (child === el) continue;
          const childEl = child as HTMLElement;
          if (childEl.offsetHeight > 0 && window.getComputedStyle(childEl).position !== 'absolute') {
            siblingsH += childEl.offsetHeight;
            visibleCount += 1;
          }
        }
        const totalGaps = visibleCount * gap;
        nextH = Math.max(120, parent.clientHeight - padY - siblingsH - totalGaps);
      }
      if (nextW > 0 && nextH > 0) {
        setBoxSize((prev) =>
          Math.abs(prev.w - nextW) < 0.25 && Math.abs(prev.h - nextH) < 0.25
            ? prev
            : { w: nextW, h: nextH }
        );
      }
    };
    applySize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', applySize);
      return () => window.removeEventListener('resize', applySize);
    }
    const ro = new ResizeObserver(applySize);
    ro.observe(el);
    if (parent) ro.observe(parent);
    window.addEventListener('resize', applySize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', applySize);
    };
  }, []);

  const ready = boxSize.w > 0 && boxSize.h > 0;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const applySize = (nextW: number, nextH: number) => {
      if (nextW > 0 && nextH > 0) {
        setViewportSize((prev) =>
          Math.abs(prev.w - nextW) < 0.25 && Math.abs(prev.h - nextH) < 0.25
            ? prev
            : { w: nextW, h: nextH }
        );
      }
    };
    const update = () => applySize(el.clientWidth, el.clientHeight);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr && cr.width > 0 && cr.height > 0) {
        applySize(cr.width, cr.height);
      } else {
        update();
      }
    });
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [ready]);

  // Maximize the true 16:10 laptop frame inside the available free space without overflowing
  const isCompact = boxSize.w < 480;
  const maxMonitorW = Math.min(boxSize.w, 1020);
  const maxMonitorH = Math.max(110, boxSize.h - PC_BASE_HEIGHT);
  let monitorW = maxMonitorW;
  let monitorH = monitorW * (10 / 16);
  if (monitorH > maxMonitorH) {
    monitorH = maxMonitorH;
    monitorW = monitorH * (16 / 10);
  }

  const bezelPad = isCompact ? 4 : 6;
  const chromeHeight = isCompact ? 24 : 30;
  const fallbackInnerW = Math.max(1, monitorW - bezelPad * 2 - 2);
  const fallbackInnerH = Math.max(1, monitorH - bezelPad * 2 - chromeHeight - 2);
  const screenW = viewportSize.w > 0 ? viewportSize.w : fallbackInnerW;
  const screenH = viewportSize.h > 0 ? viewportSize.h : fallbackInnerH;
  const scale = screenW / PC_VIRTUAL_WIDTH;
  const virtualHeight = scale > 0 ? screenH / scale : 0;

  return (
    <div
      ref={stageBoxRef}
      className="relative w-full sm:h-full flex flex-col items-center justify-center shrink-0 sm:shrink"
      aria-label={`Aperçu PC de ${project.title}`}
    >
      {ready && (
        <div
          className="flex flex-col items-center shrink-0 max-w-full"
          style={{ width: `${monitorW}px` }}
        >
          {/* PC Laptop Screen Bezel */}
          <div
            className="relative w-full flex flex-col rounded-t-xl sm:rounded-t-2xl rounded-b-[4px] bg-[#161C19] ring-1 ring-white/20 shadow-[0_32px_80px_-16px_rgba(0,0,0,0.95),0_0_0_1px_rgba(32,214,90,0.1)]"
            style={{
              height: `${monitorH}px`,
              padding: `${bezelPad}px`,
            }}
          >
            {/* Inner PC Browser Window */}
            <div className="relative flex-1 min-h-0 w-full rounded-[7px] sm:rounded-[10px] overflow-hidden bg-[#070A08] flex flex-col border border-white/[0.06]">
              {/* Desktop Browser Chrome Bar */}
              <div
                className="shrink-0 px-2 sm:px-3.5 bg-[#0D1310] border-b border-white/[0.08] flex items-center gap-2 sm:gap-3"
                style={{ height: `${chromeHeight}px` }}
              >
                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0" aria-hidden="true">
                  <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-[#FF5F57]/90" />
                  <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-[#FEBC2E]/90" />
                  <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-[#28C840]/90" />
                </div>
                <div className="flex-1 min-w-0 max-w-md mx-auto h-4 sm:h-5 px-2 sm:px-2.5 rounded-md bg-[#060908] border border-white/[0.08] flex items-center justify-center gap-1.5">
                  <Globe className="w-2.5 h-2.5 text-[#20D65A] shrink-0" />
                  <span className="text-[9.5px] sm:text-[10px] font-mono text-[#A6B2AA] truncate">
                    {getDisplayAddress(project)}
                  </span>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1 text-[9.5px] font-mono uppercase tracking-wider text-[#78847D] shrink-0">
                  <Monitor className="w-3 h-3 text-[#20D65A]/80" />
                  PC
                </span>
              </div>

              {/* PC Viewport: exact 1280px virtual desktop scaled to fit actual screen box */}
              <div
                ref={viewportRef}
                className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#070A08]"
              >
                {isScaledPreview ? (
                  <div
                    style={{
                      width: `${PC_VIRTUAL_WIDTH}px`,
                      height: `${virtualHeight}px`,
                      transform: `scale(${scale})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    {children}
                  </div>
                ) : (
                  children
                )}
              </div>
            </div>
          </div>

          {/* Realistic Laptop Hinge & Metallic Base */}
          <div
            aria-hidden="true"
            className="relative flex items-start justify-center rounded-b-xl bg-gradient-to-b from-[#2A342E] via-[#1C231F] to-[#101512] border-x border-b border-white/15 shadow-[0_18px_36px_-10px_rgba(0,0,0,0.9)]"
            style={{
              width: `${Math.min(boxSize.w, Math.round(monitorW * 1.07))}px`,
              maxWidth: '100%',
              height: `${PC_BASE_HEIGHT}px`,
            }}
          >
            <span className="w-16 sm:w-24 h-1.5 rounded-b-md bg-[#090C0A]/90 border-x border-b border-white/10" />
          </div>
        </div>
      )}
    </div>
  );
}

const ANDROID_VIRTUAL_WIDTH = 390;

function AndroidScaledViewport({
  isScaledPreview,
  children,
}: {
  isScaledPreview: boolean;
  children: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const applySize = (nextW: number, nextH: number) => {
      if (nextW > 0 && nextH > 0) {
        setBoxSize((prev) =>
          Math.abs(prev.w - nextW) < 0.25 && Math.abs(prev.h - nextH) < 0.25
            ? prev
            : { w: nextW, h: nextH }
        );
      }
    };
    const update = () => applySize(el.clientWidth, el.clientHeight);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr && cr.width > 0 && cr.height > 0) {
        applySize(cr.width, cr.height);
      } else {
        update();
      }
    });
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const ready = boxSize.w > 0 && boxSize.h > 0;
  const scale = ready ? boxSize.w / ANDROID_VIRTUAL_WIDTH : 1;
  const virtualHeight = ready ? boxSize.h / scale : 0;

  return (
    <div
      ref={boxRef}
      className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#070A08]"
    >
      {isScaledPreview ? (
        ready ? (
          <div
            style={{
              width: `${ANDROID_VIRTUAL_WIDTH}px`,
              height: `${virtualHeight}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            {children}
          </div>
        ) : null
      ) : (
        children
      )}
    </div>
  );
}

function getDisplayAddress(project: ProjectItem): string {
  const raw = project.demoUrl?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`;
    } catch {
      return raw.replace(/^https?:\/\//i, '');
    }
  }
  const slug = project.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'site'}.kingyvan.app`;
}

interface HomeFeedViewProps {
  projects: ProjectItem[];
  initialProjectTarget?: { id: string; nonce: number } | null;
  isLiked: (projectId: string) => boolean;
  getLikesCount: (project: ProjectItem) => number;
  onToggleLike: (projectId: string) => void;
  onOpenDetail: (project: ProjectItem, tab?: ProjectDetailTab) => void;
  onOpenDemo: (project: ProjectItem) => void;
  onGoExplore: () => void;
  onGoNewProject: () => void;
}

export function HomeFeedView({
  projects,
  initialProjectTarget,
  isLiked,
  getLikesCount,
  onToggleLike,
  onOpenDetail,
  onOpenDemo,
  onGoExplore,
  onGoNewProject,
}: HomeFeedViewProps) {
  const publishedApps = projects.filter(
    (p) => p.isPublished && !p.archived && p.type === 'application'
  );
  const publishedWebsites = projects.filter(
    (p) => p.isPublished && !p.archived && p.type === 'website'
  );

  const initialTargetProject = initialProjectTarget
    ? projects.find((p) => p.id === initialProjectTarget.id && p.isPublished && !p.archived)
    : undefined;
  const [activeType, setActiveType] = useState<ProjectType>(
    initialTargetProject?.type === 'website' ? 'website' : 'application'
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const feedRef = useRef<HTMLDivElement>(null);
  const pendingTargetIdRef = useRef<string | null>(initialTargetProject?.id ?? null);

  const filtered = activeType === 'website' ? publishedWebsites : publishedApps;

  const handleSelectType = (nextType: ProjectType) => {
    pendingTargetIdRef.current = null;
    if (activeType === nextType) {
      setCurrentIndex(0);
      if (feedRef.current) feedRef.current.scrollTop = 0;
      return;
    }
    setCurrentIndex(0);
    setActiveType(nextType);
  };

  const scrollToSlide = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const container = feedRef.current;
      if (!container || filtered.length === 0) return;
      const clamped = Math.max(0, Math.min(index, filtered.length - 1));
      container.scrollTo({
        top: clamped * container.clientHeight,
        behavior,
      });
      setCurrentIndex(clamped);
    },
    [filtered.length]
  );

  // Handle direct jump requests when a user clicks a project card in Explorer
  useEffect(() => {
    if (!initialProjectTarget) return;
    const target = projects.find((p) => p.id === initialProjectTarget.id && p.isPublished);
    if (!target) return;
    pendingTargetIdRef.current = target.id;
    if (activeType !== target.type) {
      setActiveType(target.type);
    } else {
      const idx = filtered.findIndex((p) => p.id === target.id);
      if (idx >= 0) {
        pendingTargetIdRef.current = null;
        requestAnimationFrame(() => scrollToSlide(idx, 'auto'));
      }
    }
  }, [initialProjectTarget?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset vertical scroll position or jump to pending target when switching category
  useEffect(() => {
    if (pendingTargetIdRef.current) {
      const targetIdx = filtered.findIndex((p) => p.id === pendingTargetIdRef.current);
      if (targetIdx >= 0) {
        pendingTargetIdRef.current = null;
        requestAnimationFrame(() => scrollToSlide(targetIdx, 'auto'));
        return;
      }
    }
    setCurrentIndex(0);
    if (feedRef.current) {
      feedRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep active slide synced during touch/wheel vertical scrolling
  const handleScroll = () => {
    const container = feedRef.current;
    if (!container || container.clientHeight === 0) return;
    const nextIdx = Math.round(container.scrollTop / container.clientHeight);
    if (nextIdx !== currentIndex && nextIdx >= 0 && nextIdx < filtered.length) {
      setCurrentIndex(nextIdx);
    }
  };

  // Keyboard vertical navigation (ArrowDown / ArrowUp / PageDown / PageUp)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (filtered.length <= 1) return;

      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        scrollToSlide(currentIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        scrollToSlide(currentIndex - 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentIndex, filtered.length, scrollToSlide]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#060807] animate-ky-in">
      {/* Top Segment Tabs */}
      <div className="absolute top-0 left-0 right-0 z-30 h-11 bg-[#080A09]/95 backdrop-blur-md border-b border-white/5 flex items-center justify-center">
        <div
          className="flex items-center justify-center gap-6 sm:gap-10 px-4"
          role="tablist"
          aria-label="Catégories de projets"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeType === 'application'}
            onClick={() => handleSelectType('application')}
            className={`relative h-11 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold tracking-[0.06em] uppercase transition-colors cursor-pointer ${
              activeType === 'application' ? 'text-white' : 'text-white/55 hover:text-white/90'
            }`}
          >
            <Smartphone
              className={`w-3.5 h-3.5 shrink-0 ${
                activeType === 'application' ? 'text-[#20D65A]' : 'text-white/45'
              }`}
            />
            <span>Applications</span>
            <span
              className={`text-[10.5px] font-mono tabular-nums ${
                activeType === 'application' ? 'text-[#7EF0A2]' : 'text-white/40'
              }`}
            >
              ({publishedApps.length})
            </span>
            {activeType === 'application' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#20D65A] rounded-full" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeType === 'website'}
            onClick={() => handleSelectType('website')}
            className={`relative h-11 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold tracking-[0.06em] uppercase transition-colors cursor-pointer ${
              activeType === 'website' ? 'text-white' : 'text-white/55 hover:text-white/90'
            }`}
          >
            <Monitor
              className={`w-3.5 h-3.5 shrink-0 ${
                activeType === 'website' ? 'text-[#20D65A]' : 'text-white/45'
              }`}
            />
            <span>Sites web</span>
            <span
              className={`text-[10.5px] font-mono tabular-nums ${
                activeType === 'website' ? 'text-[#7EF0A2]' : 'text-white/40'
              }`}
            >
              ({publishedWebsites.length})
            </span>
            {activeType === 'website' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#20D65A] rounded-full" />
            )}
          </button>
        </div>
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="w-full h-full flex items-center justify-center px-6 pt-12">
          <EmptyState
            title="Aucun projet publié dans cette catégorie"
            description="Dès qu’un projet réel sera publié, il apparaîtra ici avec son aperçu interactif."
            actionLabel="Proposer un projet"
            onAction={onGoNewProject}
            secondaryActionLabel="Explorer"
            onSecondaryAction={onGoExplore}
          />
        </div>
      ) : (
        <>
          {/* Full-Viewport Vertical Snap Feed */}
          <div
            key={activeType}
            ref={feedRef}
            onScroll={handleScroll}
            className="w-full h-full overflow-y-auto overflow-x-hidden snap-y snap-mandatory no-scrollbar scroll-smooth"
            role="feed"
            aria-label={activeType === 'website' ? 'Fil de sites web' : 'Fil d’applications'}
          >
            {filtered.map((project, idx) => {
              const liked = isLiked(project.id);
              const likesCount = getLikesCount(project);
              const isVisible = idx === currentIndex;
              const isWebsite = project.type === 'website';
              const hostedUrl = getHostedPreviewUrl(project);
              const liveCompiledReady = hasLiveCompiledPreview(project) && Boolean(hostedUrl);
              const localImportedReady = canTryLocalImportedPreview(project);
              const isInteractive = liveCompiledReady || localImportedReady;
              const isBuildFailed = project.buildStatus === 'failed';

              const screenContent = isInteractive ? (
                isVisible ? (
                  liveCompiledReady ? (
                    <SandboxedPreviewFrame
                      previewUrl={hostedUrl!}
                      title={project.title}
                      className="block w-full h-full border-0 bg-white"
                    />
                  ) : (
                    <LocalImportedPreviewFrame project={project} />
                  )
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 p-6 text-center bg-[#090D0B]">
                    <div className="w-11 h-11 rounded-2xl bg-[#101813] border border-[#1E2B22] flex items-center justify-center">
                      {isWebsite ? (
                        <Monitor className="w-5 h-5 text-[#20D65A]" />
                      ) : (
                        <Smartphone className="w-5 h-5 text-[#20D65A]" />
                      )}
                    </div>
                    <p className="text-xs font-semibold text-white line-clamp-2">
                      {project.title}
                    </p>
                    <p className="text-[11px] text-[#7E8882]">
                      {isWebsite
                        ? 'Faites défiler pour charger l’écran PC'
                        : 'Faites défiler pour charger l’écran réel'}
                    </p>
                  </div>
                )
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0B0F0C]">
                  <div
                    className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${
                      isBuildFailed
                        ? 'bg-[#1A1313] border-[#3E2424]'
                        : 'bg-[#101713] border-[#1E2B22]'
                    }`}
                  >
                    {isBuildFailed ? (
                      <AlertCircle className="w-5 h-5 text-[#F87171]" />
                    ) : isWebsite ? (
                      <Monitor className="w-5 h-5 text-[#20D65A]" />
                    ) : (
                      <Smartphone className="w-5 h-5 text-[#20D65A]" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs sm:text-sm font-semibold text-white">
                      {isBuildFailed ? 'Compilation échouée' : project.title}
                    </p>
                    <p className="text-[11px] sm:text-xs text-[#8E9892] leading-relaxed max-w-xs">
                      {isBuildFailed
                        ? project.buildErrorMessage ||
                          'La preview réelle est indisponible pour ce projet.'
                        : isWebsite
                          ? 'Aucun aperçu de site web importé pour le moment.'
                          : 'Aucun écran de projet importé pour le moment.'}
                    </p>
                    {!isBuildFailed && project.techStack.length > 0 && (
                      <p className="text-[10px] font-mono text-[#7EF0A2] pt-1">
                        {project.techStack.slice(0, 3).join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              );

              return (
                <section
                  key={project.id}
                  className="relative w-full h-full shrink-0 snap-start snap-always overflow-hidden flex flex-col pt-11 bg-[radial-gradient(ellipse_at_top,_#112217_0%,_#080B09_55%,_#050706_100%)]"
                >
                  {/* Center Stage: mobile Websites stack dots / full-width 16:10 laptop (10px margins) / horizontal actions; Applications and desktop unchanged */}
                  <div
                    className={`relative flex-1 min-h-0 w-full flex items-center justify-center sm:px-24 md:px-28 ${
                      isWebsite
                        ? 'flex-col sm:flex-row gap-4 sm:gap-0 px-[10px] py-3 sm:py-5'
                        : 'pl-8 pr-[78px] py-3.5 sm:py-5'
                    }`}
                  >
                    {isWebsite ? (
                      <WebsitePcFrame
                        project={project}
                        isScaledPreview={isInteractive && isVisible}
                      >
                        {screenContent}
                      </WebsitePcFrame>
                    ) : (
                      <div
                        className="relative h-full max-h-[650px] max-w-full aspect-[9/19] flex flex-col rounded-[28px] sm:rounded-[34px] bg-[#131815] p-[4px] sm:p-[6px] ring-1 ring-white/15 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9),0_0_0_1px_rgba(32,214,90,0.08)]"
                        aria-label={`Aperçu Android de ${project.title}`}
                      >
                        {/* Side hardware button accents */}
                        <span
                          aria-hidden="true"
                          className="absolute -right-[2px] top-[24%] w-[2px] h-10 rounded-r bg-[#2B352F]"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute -right-[2px] top-[38%] w-[2px] h-6 rounded-r bg-[#2B352F]"
                        />

                        {/* Inner Android screen */}
                        <div className="relative flex-1 min-h-0 w-full rounded-[24px] sm:rounded-[28px] overflow-hidden bg-[#070A08] flex flex-col">
                          {/* Android punch-hole camera bezel strip */}
                          <div className="shrink-0 h-4 sm:h-5 bg-[#050706] flex items-center justify-center relative z-10 border-b border-white/[0.04]">
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-2.5 rounded-full bg-[#181E1B] ring-1 ring-white/10"
                            />
                          </div>

                          {/* Real Project Screen Content — 390px virtual phone viewport scaled to fit frame */}
                          <AndroidScaledViewport isScaledPreview={isInteractive && isVisible}>
                            {screenContent}
                          </AndroidScaledViewport>

                          {/* Android bottom gesture navigation pill (outside iframe) */}
                          <div className="shrink-0 h-3 sm:h-4 bg-[#050706] flex items-center justify-center border-t border-white/[0.04]">
                            <span
                              aria-hidden="true"
                              className="w-16 sm:w-20 h-1 rounded-full bg-white/30"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Action buttons: horizontal centered below frame (16px gap) on mobile Sites web; right vertical column otherwise */}
                    <div
                      className={
                        isWebsite
                          ? 'z-20 flex flex-row sm:flex-col items-center justify-center gap-4 shrink-0 sm:absolute sm:right-6 sm:top-1/2 sm:-translate-y-1/2'
                          : 'absolute right-2 sm:right-6 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-3 sm:gap-4 w-[62px] sm:w-auto'
                      }
                      role="toolbar"
                      aria-label="Actions du projet"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleLike(project.id)}
                        className="flex flex-col items-center gap-1 group"
                        aria-label={liked ? 'Retirer le like' : 'Aimer le projet'}
                      >
                        <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#101613]/90 backdrop-blur-md border border-white/15 flex items-center justify-center group-hover:border-[#20D65A] transition-colors shadow-[0_6px_18px_-6px_rgba(0,0,0,0.8)]">
                          <Heart
                            className={`w-4.5 h-4.5 sm:w-5 sm:h-5 transition-transform active:scale-90 ${
                              liked ? 'fill-[#20D65A] text-[#20D65A]' : 'text-white'
                            }`}
                          />
                        </span>
                        <span className="text-[10.5px] sm:text-[11px] font-semibold text-white tabular-nums leading-tight">
                          {formatCompactNumber(likesCount)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenDetail(project, 'code')}
                        className="flex flex-col items-center gap-1 group"
                        aria-label="Voir le code"
                      >
                        <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#101613]/90 backdrop-blur-md border border-white/15 flex items-center justify-center group-hover:border-[#20D65A] transition-colors shadow-[0_6px_18px_-6px_rgba(0,0,0,0.8)]">
                          <Code2 className="w-4.5 h-4.5 sm:w-5 sm:h-5 text-white" />
                        </span>
                        <span className="text-[10.5px] sm:text-[11px] font-medium text-[#E4ECE6] leading-tight">
                          Code
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenDetail(project, 'description')}
                        className="flex flex-col items-center gap-1 group"
                        aria-label="Voir la description"
                      >
                        <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#101613]/90 backdrop-blur-md border border-white/15 flex items-center justify-center group-hover:border-[#20D65A] transition-colors shadow-[0_6px_18px_-6px_rgba(0,0,0,0.8)]">
                          <FileText className="w-4.5 h-4.5 sm:w-5 sm:h-5 text-white" />
                        </span>
                        <span className="text-[10px] sm:text-[11px] font-medium text-[#E4ECE6] leading-tight tracking-tight sm:tracking-normal">
                          Description
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Bottom Title + Primary CTA bar */}
                  <div className="shrink-0 bg-[#080A09]/95 border-t border-[#1A231E] px-4 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenDetail(project, 'description')}
                      className="text-left min-w-0 flex-1 pr-1"
                    >
                      <h1 className="font-display font-bold text-base sm:text-xl text-white truncate">
                        {project.title}
                      </h1>
                      <p className="text-[11px] sm:text-xs text-[#9BA59F] truncate mt-0.5">
                        {project.subtitle}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        project.hasDemo
                          ? onOpenDemo(project)
                          : onOpenDetail(project, 'description')
                      }
                      className="inline-flex items-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs sm:text-sm font-bold transition-colors shrink-0 whitespace-nowrap shadow-[0_8px_24px_-6px_rgba(32,214,90,0.45)]"
                    >
                      {project.hasDemo ? 'Tester le projet' : 'Découvrir'}
                      <ArrowRight className="w-4 h-4 shrink-0" />
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          {/* Left-side vertical navigation arrows (desktop only; pagination dots hidden for both tabs) */}
          {filtered.length > 1 && (
            <div className="hidden sm:flex absolute left-5 top-1/2 -translate-y-1/2 z-20 flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => scrollToSlide(currentIndex - 1)}
                disabled={currentIndex === 0}
                className="flex w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/10 items-center justify-center text-white hover:border-[#20D65A] disabled:opacity-30 disabled:pointer-events-none transition-colors"
                aria-label="Projet précédent"
              >
                <ChevronUp className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => scrollToSlide(currentIndex + 1)}
                disabled={currentIndex === filtered.length - 1}
                className="flex w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/10 items-center justify-center text-white hover:border-[#20D65A] disabled:opacity-30 disabled:pointer-events-none transition-colors"
                aria-label="Projet suivant"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
