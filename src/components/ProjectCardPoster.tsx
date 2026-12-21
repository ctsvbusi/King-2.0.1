import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Globe, Smartphone } from 'lucide-react';
import type { AttachmentMeta, ProjectItem, ProjectType } from '../types';
import {
  getPreview,
  isRenderableHtml,
  isRenderableSvg,
  prepareHtmlSrcDoc,
  wrapSvgPreviewHtml,
} from '../utils/previewStorage';
import { SandboxedPreviewFrame } from './SandboxedPreviewFrame';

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

function hasLiveCompiledPreview(project: ProjectItem, allowUnpublished: boolean): boolean {
  if (!allowUnpublished && !project.isPublished) return false;
  if (project.buildStatus && project.buildStatus !== 'succeeded') return false;
  return Boolean(getHostedPreviewUrl(project));
}

function canTryLocalPreview(project: ProjectItem, allowUnpublished: boolean): boolean {
  if (!allowUnpublished && !project.isPublished) return false;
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

interface ProjectCardPosterProps {
  project?: ProjectItem;
  title?: string;
  type?: ProjectType;
  subtitle?: string;
  techStack?: string[];
  attachments?: AttachmentMeta[];
  allowUnpublished?: boolean;
}

/**
 * Renders the real project visual inside a card thumbnail (scaled sandboxed
 * compiled preview, or imported local image/HTML/SVG) with a clean neutral
 * fallback when no preview exists. Never shows unrelated illustrative artwork.
 */
export function ProjectCardPoster({
  project,
  title,
  type,
  subtitle,
  techStack,
  attachments,
  allowUnpublished = false,
}: ProjectCardPosterProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [localPreview, setLocalPreview] = useState<{
    mode: 'loading' | 'image' | 'html' | 'svg' | 'none';
    src: string | null;
  }>({ mode: 'loading', src: null });

  const displayTitle = project?.title ?? title ?? 'Projet';
  const displayType: ProjectType = project?.type ?? type ?? 'application';
  const displayTechStack = project?.techStack ?? techStack ?? [];

  const hostedUrl =
    project && hasLiveCompiledPreview(project, allowUnpublished)
      ? getHostedPreviewUrl(project)
      : null;

  const firstImageAttachmentId =
    !hostedUrl && !project?.importedFile?.id && attachments
      ? attachments.find((a) => a.type?.startsWith('image/') || a.previewKind === 'image')?.id ?? null
      : null;

  const shouldTryLocal = Boolean(
    !hostedUrl &&
      ((project && canTryLocalPreview(project, allowUnpublished)) || firstImageAttachmentId),
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: '180px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDims({ w: rect.width, h: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !shouldTryLocal) return;
    let cancelled = false;
    setLocalPreview({ mode: 'loading', src: null });

    const run = async () => {
      const candidateId = project?.importedFile?.id ?? firstImageAttachmentId;
      if (candidateId) {
        const stored = await getPreview(candidateId).catch(() => null);
        if (cancelled) return;
        if (stored?.kind === 'image' && stored.content) {
          setLocalPreview({ mode: 'image', src: stored.content });
          return;
        }
        if (stored?.kind === 'html' && stored.content) {
          setLocalPreview({ mode: 'html', src: prepareHtmlSrcDoc(stored.content) });
          return;
        }
        if (stored?.kind === 'svg' && stored.content) {
          setLocalPreview({ mode: 'svg', src: wrapSvgPreviewHtml(stored.content) });
          return;
        }
      }
      if (project?.codeSnippet && isRenderableHtml(project.codeSnippet)) {
        if (!cancelled) {
          setLocalPreview({ mode: 'html', src: prepareHtmlSrcDoc(project.codeSnippet) });
        }
        return;
      }
      if (project?.codeSnippet && isRenderableSvg(project.codeSnippet)) {
        if (!cancelled) {
          setLocalPreview({ mode: 'svg', src: wrapSvgPreviewHtml(project.codeSnippet) });
        }
        return;
      }
      if (!cancelled) setLocalPreview({ mode: 'none', src: null });
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    inView,
    shouldTryLocal,
    project?.id,
    project?.importedFile?.id,
    project?.codeSnippet,
    firstImageAttachmentId,
  ]);

  const virtualWidth = displayType === 'application' ? 390 : 800;
  const scale = dims.w > 0 ? dims.w / virtualWidth : 0;
  const virtualHeight = scale > 0 ? Math.ceil(dims.h / scale) : 0;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden bg-[#0A0E0C] group-hover:scale-[1.03] transition-transform duration-300"
    >
      {hostedUrl && inView && scale > 0 && virtualHeight > 0 ? (
        <div
          className="pointer-events-none select-none overflow-hidden bg-[#090D0B]"
          style={{
            width: `${virtualWidth}px`,
            height: `${virtualHeight}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          aria-hidden="true"
        >
          <SandboxedPreviewFrame
            previewUrl={hostedUrl}
            title={`Aperçu de ${displayTitle}`}
            className="w-full h-full border-0 bg-white"
          />
        </div>
      ) : shouldTryLocal && inView && localPreview.mode === 'image' && localPreview.src ? (
        <img
          src={localPreview.src}
          alt={displayTitle}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      ) : shouldTryLocal &&
        inView &&
        localPreview.mode === 'html' &&
        localPreview.src &&
        scale > 0 &&
        virtualHeight > 0 ? (
        <div
          className="pointer-events-none select-none overflow-hidden bg-white"
          style={{
            width: `${virtualWidth}px`,
            height: `${virtualHeight}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          aria-hidden="true"
        >
          <iframe
            title={`Aperçu de ${displayTitle}`}
            srcDoc={localPreview.src}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
            className="w-full h-full border-0 bg-white"
          />
        </div>
      ) : shouldTryLocal && inView && localPreview.mode === 'svg' && localPreview.src ? (
        <iframe
          title={`Aperçu de ${displayTitle}`}
          srcDoc={localPreview.src}
          sandbox=""
          className="w-full h-full border-0 bg-[#0D120F] pointer-events-none"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center bg-[#0C110E]">
          {project?.buildStatus === 'failed' ? (
            <AlertCircle className="w-6 h-6 text-[#F87171]" />
          ) : displayType === 'application' ? (
            <Smartphone className="w-6 h-6 text-[#5B6860]" />
          ) : (
            <Globe className="w-6 h-6 text-[#5B6860]" />
          )}
          <div className="space-y-0.5 max-w-[90%]">
            <p className="text-[11px] font-semibold text-[#C8D3CC] truncate">{displayTitle}</p>
            <p className="text-[10px] text-[#6E7A73] truncate">
              {project?.buildStatus === 'failed'
                ? 'Échec de compilation'
                : hostedUrl || (shouldTryLocal && localPreview.mode === 'loading')
                  ? 'Chargement de l’aperçu…'
                  : subtitle || 'Aperçu indisponible'}
            </p>
          </div>
          {displayTechStack.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1 mt-0.5">
              {displayTechStack.slice(0, 2).map((tech) => (
                <span
                  key={tech}
                  className="px-1.5 py-0.5 rounded bg-[#151C18] border border-[#242F29] text-[9px] text-[#8FA096]"
                >
                  {tech}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
