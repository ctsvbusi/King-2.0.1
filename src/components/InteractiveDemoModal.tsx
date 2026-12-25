import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  Loader2,
  Monitor,
  Plus,
  RotateCcw,
  ShoppingBag,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import type { ProjectItem } from '../types';
import {
  getPreview,
  isLikelyTruncatedHtml,
  isRenderableHtml,
  isRenderableSvg,
  prepareHtmlSrcDoc,
  wrapSvgPreviewHtml,
  type StoredPreview,
} from '../utils/previewStorage';
import {
  BUILD_ERROR_LABELS,
  getAbsolutePreviewUrl,
} from '../utils/buildApi';
import { SandboxedPreviewFrame } from './SandboxedPreviewFrame';

type ViewportMode = 'iphone' | 'android' | 'tablet' | 'desktop';

interface DeviceModel {
  id: string;
  category: ViewportMode;
  label: string;
  resolution: string;
  width?: number;
  height?: number;
  radius: number;
  borderWidth: number;
  notchType: 'punch-hole' | 'dynamic-island' | 'tablet-cam' | 'browser';
}

const DEVICE_MODELS: DeviceModel[] = [
  // iPhone
  {
    id: 'iphone-16-pro-max',
    category: 'iphone',
    label: 'iPhone 16 Pro Max',
    resolution: '440 × 956',
    width: 440,
    height: 956,
    radius: 48,
    borderWidth: 8,
    notchType: 'dynamic-island',
  },
  {
    id: 'iphone-16-pro',
    category: 'iphone',
    label: 'iPhone 16 Pro',
    resolution: '402 × 874',
    width: 402,
    height: 874,
    radius: 46,
    borderWidth: 8,
    notchType: 'dynamic-island',
  },
  {
    id: 'iphone-15',
    category: 'iphone',
    label: 'iPhone 15',
    resolution: '393 × 852',
    width: 393,
    height: 852,
    radius: 44,
    borderWidth: 8,
    notchType: 'dynamic-island',
  },
  {
    id: 'iphone-se',
    category: 'iphone',
    label: 'iPhone SE',
    resolution: '375 × 667',
    width: 375,
    height: 667,
    radius: 32,
    borderWidth: 8,
    notchType: 'tablet-cam',
  },
  // Android
  {
    id: 'galaxy-s24-ultra',
    category: 'android',
    label: 'Samsung Galaxy S24 Ultra',
    resolution: '412 × 915',
    width: 412,
    height: 915,
    radius: 22,
    borderWidth: 7,
    notchType: 'punch-hole',
  },
  {
    id: 'galaxy-s24',
    category: 'android',
    label: 'Samsung Galaxy S24',
    resolution: '360 × 780',
    width: 360,
    height: 780,
    radius: 34,
    borderWidth: 7,
    notchType: 'punch-hole',
  },
  {
    id: 'pixel-9-pro',
    category: 'android',
    label: 'Google Pixel 9 Pro',
    resolution: '412 × 915',
    width: 412,
    height: 915,
    radius: 40,
    borderWidth: 8,
    notchType: 'punch-hole',
  },
  {
    id: 'xiaomi-14',
    category: 'android',
    label: 'Xiaomi 14',
    resolution: '393 × 873',
    width: 393,
    height: 873,
    radius: 38,
    borderWidth: 7,
    notchType: 'punch-hole',
  },
  // Tablette
  {
    id: 'galaxy-tab-s9',
    category: 'tablet',
    label: 'Samsung Galaxy Tab S9',
    resolution: '800 × 1280',
    width: 800,
    height: 1280,
    radius: 28,
    borderWidth: 10,
    notchType: 'tablet-cam',
  },
  {
    id: 'ipad-pro-11',
    category: 'tablet',
    label: 'iPad Pro 11"',
    resolution: '834 × 1194',
    width: 834,
    height: 1194,
    radius: 34,
    borderWidth: 10,
    notchType: 'tablet-cam',
  },
  {
    id: 'ipad-mini',
    category: 'tablet',
    label: 'iPad Mini',
    resolution: '744 × 1133',
    width: 744,
    height: 1133,
    radius: 30,
    borderWidth: 10,
    notchType: 'tablet-cam',
  },
  // Ordinateur
  {
    id: 'macbook-air-13',
    category: 'desktop',
    label: 'MacBook Air 13"',
    resolution: '1280 × 832',
    width: 1280,
    height: 832,
    radius: 20,
    borderWidth: 6,
    notchType: 'browser',
  },
  {
    id: 'desktop-hd',
    category: 'desktop',
    label: 'Ordinateur HD',
    resolution: '1440 × 900',
    width: 1440,
    height: 900,
    radius: 16,
    borderWidth: 6,
    notchType: 'browser',
  },
];

// Reference max dimensions per category so models keep authentic relative sizes
const CATEGORY_MAX: Record<ViewportMode, { width: number; height: number }> = {
  iphone: { width: 440, height: 956 },
  android: { width: 412, height: 915 },
  tablet: { width: 834, height: 1280 },
  desktop: { width: 1440, height: 900 },
};

const CATEGORY_LABELS: Record<ViewportMode, string> = {
  iphone: 'iPhone',
  android: 'Android',
  tablet: 'Tablette',
  desktop: 'Ordinateur',
};

interface InteractiveDemoModalProps {
  project: ProjectItem | null;
  onClose: () => void;
  onRequestSimilar: (project: ProjectItem) => void;
}

export function InteractiveDemoModal({
  project,
  onClose,
  onRequestSimilar,
}: InteractiveDemoModalProps) {
  const [selectedModelId, setSelectedModelId] = useState<string>('macbook-air-13');
  const [openMenu, setOpenMenu] = useState<ViewportMode | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [loadedPreview, setLoadedPreview] = useState<{
    fileId: string;
    data: StoredPreview | null;
    loading: boolean;
  }>({ fileId: '', data: null, loading: false });
  const [iframeKey, setIframeKey] = useState(0);
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [failedHostedKey, setFailedHostedKey] = useState<string | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const hostedPreviewUrl =
    project?.previewUrl && /^\/previews\/[a-zA-Z0-9_-]+\/?/.test(project.previewUrl)
      ? project.previewUrl
      : project?.demoUrl && /^\/previews\/[a-zA-Z0-9_-]+\/?/.test(project.demoUrl)
        ? project.demoUrl
        : null;
  const hostedKey = project && hostedPreviewUrl ? `${project.id}:${hostedPreviewUrl}` : null;
  const hostedUnavailable = Boolean(hostedKey && failedHostedKey === hostedKey);
  const fullHostedUrl = !hostedUnavailable ? getAbsolutePreviewUrl(hostedPreviewUrl) : null;
  const importedFileId =
    hostedPreviewUrl && !hostedUnavailable ? '' : project?.importedFile?.id ?? '';

  useEffect(() => {
    setViewMode('preview');
    setPreviewError(null);
    if (project) {
      setSelectedModelId(project.type === 'website' ? 'macbook-air-13' : 'galaxy-s24-ultra');
    }
  }, [project?.id, project?.type, hostedPreviewUrl]);

  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      const data = e.data as { type?: string; message?: string; line?: number } | null;
      if (data && data.type === 'ky-preview-error' && typeof data.message === 'string') {
        if (/ResizeObserver loop|Script error\.?$/i.test(data.message)) return;
        const linePart = data.line ? ` (ligne ${data.line})` : '';
        setPreviewError(`${data.message}${linePart}`);
      }
    };
    window.addEventListener('message', handleMsg);
    return () => window.removeEventListener('message', handleMsg);
  }, []);

  useEffect(() => {
    if (!project || !importedFileId || (hostedPreviewUrl && !hostedUnavailable)) {
      setLoadedPreview({ fileId: '', data: null, loading: false });
      return;
    }
    let cancelled = false;
    setLoadedPreview({ fileId: importedFileId, data: null, loading: true });
    getPreview(importedFileId)
      .then((data) => {
        if (!cancelled) {
          setLoadedPreview({ fileId: importedFileId, data, loading: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedPreview({ fileId: importedFileId, data: null, loading: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project, importedFileId, hostedPreviewUrl, hostedUnavailable]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !project) return;
    const updateSize = () => {
      setStageSize({ w: el.clientWidth, h: el.clientHeight });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [project]);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenu]);

  if (!project) return null;

  const activeModel =
    DEVICE_MODELS.find((m) => m.id === selectedModelId) ?? DEVICE_MODELS[0];
  const viewport = activeModel.category;
  const isPhone = viewport === 'iphone' || viewport === 'android';

  const currentStored =
    importedFileId && loadedPreview.fileId === importedFileId ? loadedPreview.data : null;
  const isLoadingPreview =
    Boolean(importedFileId) &&
    (loadedPreview.fileId !== importedFileId || loadedPreview.loading);

  const snippetTruncated = isLikelyTruncatedHtml(project.codeSnippet);
  const snippetIsHtml = !snippetTruncated && isRenderableHtml(project.codeSnippet);
  const snippetIsSvg = !snippetIsHtml && !snippetTruncated && isRenderableSvg(project.codeSnippet);
  const validDemoUrl =
    project.demoUrl && /^https?:\/\//i.test(project.demoUrl.trim())
      ? project.demoUrl.trim()
      : null;

  const sourceCodeForToggle =
    currentStored?.sourceCode ??
    (currentStored?.kind === 'text' ? currentStored.content : undefined) ??
    (project.importedFile && project.codeSnippet?.trim() ? project.codeSnippet : undefined);

  type ActivePreview =
    | { mode: 'loading' }
    | { mode: 'hosted'; src: string; label: string }
    | { mode: 'build_failed'; errorLabel: string; errorMessage: string }
    | { mode: 'html'; srcDoc: string; label: string }
    | { mode: 'svg'; srcDoc: string; label: string }
    | { mode: 'image'; src: string; label: string }
    | { mode: 'pdf'; src: string; label: string }
    | { mode: 'url'; src: string; label: string }
    | { mode: 'text'; content: string; label: string }
    | { mode: 'missing_import'; fileName: string; fallbackCode?: string; truncated?: boolean }
    | { mode: 'builtin' };

  const activePreview: ActivePreview = (() => {
    if (project.buildStatus === 'failed') {
      return {
        mode: 'build_failed',
        errorLabel: project.buildErrorCode
          ? BUILD_ERROR_LABELS[project.buildErrorCode]
          : 'Erreur de compilation',
        errorMessage:
          project.buildErrorMessage ||
          'La compilation du projet a échoué. Ouvrez Modifier → Importer un projet pour consulter les journaux.',
      };
    }
    if (hostedPreviewUrl && !hostedUnavailable && (!project.buildStatus || project.buildStatus === 'succeeded')) {
      return {
        mode: 'hosted',
        src: hostedPreviewUrl,
        label: project.title,
      };
    }
    if (isLoadingPreview) return { mode: 'loading' };
    if (currentStored) {
      if (currentStored.kind === 'html') {
        return { mode: 'html', srcDoc: prepareHtmlSrcDoc(currentStored.content), label: currentStored.fileName };
      }
      if (currentStored.kind === 'svg') {
        return { mode: 'svg', srcDoc: wrapSvgPreviewHtml(currentStored.content), label: currentStored.fileName };
      }
      if (currentStored.kind === 'image') {
        return { mode: 'image', src: currentStored.content, label: currentStored.fileName };
      }
      if (currentStored.kind === 'pdf') {
        return { mode: 'pdf', src: currentStored.content, label: currentStored.fileName };
      }
      if (currentStored.kind === 'text') {
        return { mode: 'text', content: currentStored.content, label: currentStored.fileName };
      }
    }
    if (snippetIsHtml) {
      return {
        mode: 'html',
        srcDoc: prepareHtmlSrcDoc(project.codeSnippet),
        label: project.importedFile?.name ?? project.title,
      };
    }
    if (snippetIsSvg) {
      return {
        mode: 'svg',
        srcDoc: wrapSvgPreviewHtml(project.codeSnippet),
        label: project.importedFile?.name ?? project.title,
      };
    }
    if (validDemoUrl) {
      return { mode: 'url', src: validDemoUrl, label: validDemoUrl };
    }
    if (project.importedFile || hostedUnavailable) {
      return {
        mode: 'missing_import',
        fileName: project.importedFile?.name ?? project.title,
        fallbackCode: project.codeSnippet?.trim() ? project.codeSnippet : undefined,
        truncated: snippetTruncated,
      };
    }
    return { mode: 'builtin' };
  })();

  const isEdgeToEdgePreview =
    activePreview.mode === 'hosted' ||
    activePreview.mode === 'html' ||
    activePreview.mode === 'svg' ||
    activePreview.mode === 'pdf' ||
    activePreview.mode === 'url' ||
    activePreview.mode === 'image';

  const canReload =
    activePreview.mode === 'hosted' ||
    activePreview.mode === 'html' ||
    activePreview.mode === 'svg' ||
    activePreview.mode === 'url';

  const browserBarText =
    activePreview.mode === 'hosted'
      ? fullHostedUrl || activePreview.src
      : activePreview.mode === 'builtin'
        ? project.demoUrl || project.title
        : project.importedFile?.name || validDemoUrl || project.title;

  // Exact proportional scaling so every model matches its real resolution & aspect ratio
  const isFluid = !activeModel.width || !activeModel.height;
  let deviceScale = 1;
  if (!isFluid && stageSize.w > 0 && stageSize.h > 0) {
    const refMax = CATEGORY_MAX[activeModel.category];
    const maxW = stageSize.w * 0.9;
    const maxH = stageSize.h * 0.9;
    const rawScale = Math.min(maxW / refMax.width, maxH / refMax.height, 1);
    const fitScale = Math.min(maxW / activeModel.width!, maxH / activeModel.height!, 1);
    deviceScale = Math.min(rawScale, fitScale);
  }
  const scaledW = isFluid ? undefined : Math.round(activeModel.width! * deviceScale);
  const scaledH = isFluid ? undefined : Math.round(activeModel.height! * deviceScale);

  const handleCategoryClick = (category: ViewportMode) => {
    if (viewport !== category) {
      const firstOfCategory = DEVICE_MODELS.find((m) => m.category === category);
      if (firstOfCategory) setSelectedModelId(firstOfCategory.id);
      setOpenMenu(category);
    } else {
      setOpenMenu((prev) => (prev === category ? null : category));
    }
  };

  const menuModels = openMenu
    ? DEVICE_MODELS.filter((m) => m.category === openMenu)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#080A09] animate-ky-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Démonstration ${project.title}`}
    >
      {/* Top Preview Bar */}
      <header className="h-16 px-3 sm:px-6 border-b border-[#1D2420] flex items-center justify-between gap-2 sm:gap-4 bg-[#0B0E0C] shrink-0 relative z-20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[#C8D3CC] hover:text-white hover:bg-[#161C18] transition-colors shrink-0"
            aria-label="Retour"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="font-display font-semibold text-sm sm:text-base text-white truncate">
              {project.title}
            </h2>
            <p className="text-xs text-[#9BA59F] truncate">{activeModel.label}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Device Switcher with model dropdowns */}
          <div ref={switcherRef} className="relative">
            <div
              className="inline-flex items-center p-1 rounded-xl bg-[#141816] border border-[#232B26] gap-0.5"
              role="group"
              aria-label="Choisir un modèle d'appareil"
            >
              {(
                [
                  { id: 'iphone' as const, Icon: Smartphone, label: 'iPhone' },
                  { id: 'android' as const, Icon: Smartphone, label: 'Android' },
                  { id: 'tablet' as const, Icon: Tablet, label: 'Tablette' },
                  { id: 'desktop' as const, Icon: Monitor, label: 'Ordinateur' },
                ] as const
              ).map(({ id, Icon, label }) => {
                const isActive = viewport === id;
                const isExpanded = openMenu === id;
                return (
                  <button
                    key={id}
                    onClick={() => handleCategoryClick(id)}
                    className={`h-8 px-2 sm:px-2.5 rounded-lg inline-flex items-center gap-1 transition-colors ${
                      isActive
                        ? 'bg-[#102917] text-[#20D65A] border border-[#20D65A]/50'
                        : 'text-[#9BA59F] hover:text-white border border-transparent'
                    }`}
                    title={`Modèles ${label}`}
                    aria-label={`Modèles ${label}`}
                    aria-expanded={isExpanded}
                    aria-haspopup="listbox"
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="hidden lg:inline text-xs font-medium">{label}</span>
                    {isActive && (
                      <ChevronDown
                        className={`w-3 h-3 shrink-0 transition-transform ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Dropdown Model Picker */}
            {openMenu && (
              <div
                className="absolute right-0 top-full mt-2 w-64 max-h-80 overflow-y-auto no-scrollbar rounded-2xl bg-[#0F1411] border border-[#232B26] shadow-[0_24px_60px_rgba(0,0,0,0.85)] p-1.5 z-50 animate-ky-in"
                role="listbox"
                aria-label={`Modèles ${CATEGORY_LABELS[openMenu]}`}
              >
                <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6E7872]">
                  Modèles {CATEGORY_LABELS[openMenu]}
                </div>
                <div className="space-y-0.5">
                  {menuModels.map((model) => {
                    const selected = model.id === activeModel.id;
                    return (
                      <button
                        key={model.id}
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setSelectedModelId(model.id);
                          setOpenMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-left transition-colors ${
                          selected
                            ? 'bg-[#102917] text-white border border-[#20D65A]/45'
                            : 'text-[#C8D3CC] hover:bg-[#161D19] border border-transparent'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium truncate">{model.label}</p>
                          <p className="text-[10px] font-mono text-[#7C8780] tabular-nums">
                            {model.resolution}
                          </p>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {sourceCodeForToggle && activePreview.mode === 'html' && (
            <div className="hidden md:inline-flex items-center p-0.5 rounded-xl bg-[#141816] border border-[#232B26] shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-[#102917] text-[#20D65A] border border-[#20D65A]/45'
                    : 'text-[#9BA59F] hover:text-white border border-transparent'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Aperçu
              </button>
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  viewMode === 'code'
                    ? 'bg-[#102917] text-[#20D65A] border border-[#20D65A]/45'
                    : 'text-[#9BA59F] hover:text-white border border-transparent'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Code
              </button>
            </div>
          )}

          {canReload && viewMode === 'preview' && (
            <button
              type="button"
              onClick={() => {
                setPreviewError(null);
                setIframeKey((k) => k + 1);
              }}
              className="w-9 h-9 rounded-xl flex items-center justify-center bg-[#141816] border border-[#232B26] text-[#C8D3CC] hover:text-white hover:border-[#20D65A] transition-colors shrink-0"
              title="Recharger l’aperçu"
              aria-label="Recharger l’aperçu"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}

          {activePreview.mode === 'hosted' && fullHostedUrl && (
            <a
              href={fullHostedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-9 h-9 rounded-xl flex items-center justify-center bg-[#141816] border border-[#232B26] text-[#C8D3CC] hover:text-white hover:border-[#20D65A] transition-colors shrink-0"
              title="Ouvrir la preview dans un nouvel onglet"
              aria-label="Ouvrir la preview dans un nouvel onglet"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}

          <button
            onClick={() => {
              onClose();
              onRequestSimilar(project);
            }}
            className="hidden sm:inline-flex items-center px-3.5 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-semibold transition-colors whitespace-nowrap"
          >
            Projet similaire
          </button>
        </div>
      </header>

      {/* Center Device Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 overflow-hidden flex items-center justify-center bg-[#0C100D] ky-grid-bg"
      >
        <div
          style={
            isFluid
              ? { width: '90%', height: '90%' }
              : { width: `${scaledW}px`, height: `${scaledH}px` }
          }
          className="relative shrink-0 transition-[width,height] duration-300"
        >
          <div
            style={
              isFluid
                ? {
                    width: '100%',
                    height: '100%',
                    borderRadius: `${activeModel.radius}px`,
                    borderWidth: `${activeModel.borderWidth}px`,
                  }
                : {
                    width: `${activeModel.width}px`,
                    height: `${activeModel.height}px`,
                    transform: `scale(${deviceScale})`,
                    transformOrigin: 'top left',
                    borderRadius: `${activeModel.radius}px`,
                    borderWidth: `${activeModel.borderWidth}px`,
                  }
            }
            className="bg-[#080A09] border-[#262E2A] shadow-[0_32px_90px_rgba(0,0,0,0.85),0_0_60px_-20px_rgba(32,214,90,0.3)] overflow-hidden flex flex-col box-border"
          >
            {/* Model-specific top bezel / status bar */}
            <div className="h-9 px-4 bg-[#0C100D] border-b border-[#1A211D] flex items-center justify-between text-[11px] text-[#9BA59F] shrink-0 gap-2">
              <span className="font-mono truncate">
                {isPhone ? '09:41' : activeModel.label}
              </span>
              {activeModel.notchType === 'dynamic-island' ? (
                <span className="w-24 h-5 rounded-full bg-black border border-[#243029] shrink-0" />
              ) : activeModel.notchType === 'punch-hole' ? (
                <span className="w-3.5 h-3.5 rounded-full bg-black border border-[#243029] shrink-0" />
              ) : activeModel.notchType === 'tablet-cam' ? (
                <span className="w-2.5 h-2.5 rounded-full bg-[#1C241F] border border-[#2E3A33] shrink-0" />
              ) : (
                <span className="font-mono text-[11px] text-[#6E7872] truncate">
                  {browserBarText}
                </span>
              )}
              <span className="text-[#20D65A] font-medium shrink-0 font-mono text-[10px]">
                {activeModel.resolution}
              </span>
            </div>

            <div
              className={`relative flex-1 min-h-0 ${
                isEdgeToEdgePreview && viewMode === 'preview'
                  ? 'overflow-hidden bg-white flex flex-col'
                  : 'overflow-y-auto p-4 sm:p-5 bg-[#080A09]'
              }`}
            >
              {activePreview.mode === 'loading' && (
                <div className="h-full min-h-[240px] flex flex-col items-center justify-center gap-3 text-[#9BA59F]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#20D65A]" />
                  <p className="text-xs font-medium">Chargement de l’aperçu...</p>
                </div>
              )}

              {activePreview.mode === 'html' && viewMode === 'code' && sourceCodeForToggle && (
                <div className="space-y-3 h-full flex flex-col">
                  <div className="flex items-center gap-2 text-xs text-[#9BA59F] shrink-0">
                    <FileCode2 className="w-4 h-4 text-[#20D65A]" />
                    <span className="font-mono text-white truncate">{activePreview.label}</span>
                  </div>
                  <pre className="flex-1 min-h-0 overflow-auto rounded-xl bg-[#0D120F] border border-[#1E2621] p-3.5 font-mono text-[11px] leading-relaxed text-[#A7F3C0] whitespace-pre-wrap break-words">
                    {sourceCodeForToggle}
                  </pre>
                </div>
              )}

              {activePreview.mode === 'build_failed' && (
                <div className="h-full flex items-center justify-center p-4">
                  <div className="max-w-lg w-full rounded-2xl bg-[#241212] border border-[#5B2727] p-5 space-y-3">
                    <div className="flex items-start gap-3">
                      <AlertCircle className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-semibold text-white">
                          {activePreview.errorLabel}
                        </p>
                        <p className="text-xs text-[#FCA5A5]">
                          La preview réelle est indisponible tant que la compilation n’a pas réussi.
                        </p>
                      </div>
                    </div>
                    <pre className="rounded-xl bg-[#110A0A] border border-[#3E1F1F] p-3 font-mono text-[11px] text-[#FEE2E2] whitespace-pre-wrap break-words max-h-60 overflow-auto">
                      {activePreview.errorMessage}
                    </pre>
                  </div>
                </div>
              )}

              {activePreview.mode === 'hosted' && (
                <SandboxedPreviewFrame
                  previewUrl={activePreview.src}
                  title={`Aperçu compilé de ${activePreview.label}`}
                  reloadKey={iframeKey}
                  className="w-full h-full flex-1 border-0 bg-white"
                  onRuntimeError={(message, line) => {
                    if (/ResizeObserver loop|Script error\.?$/i.test(message)) return;
                    const linePart = line ? ` (ligne ${line})` : '';
                    setPreviewError(`${message}${linePart}`);
                  }}
                  onLoadError={({ status }) => {
                    if (status === 404 && hostedKey) {
                      setFailedHostedKey(hostedKey);
                    }
                  }}
                />
              )}

              {activePreview.mode === 'html' && viewMode === 'preview' && (
                <iframe
                  key={`${project.id}_${iframeKey}`}
                  title={`Aperçu de ${activePreview.label}`}
                  srcDoc={activePreview.srcDoc}
                  sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
                  allow="fullscreen; xr-spatial-tracking; autoplay; gyroscope; accelerometer"
                  className="w-full h-full flex-1 border-0 bg-white"
                />
              )}

              {previewError && viewMode === 'preview' && (
                <div className="absolute bottom-3 left-3 right-3 z-20 rounded-xl bg-[#2A1515]/95 backdrop-blur-md border border-[#5B2727] px-3.5 py-2.5 flex items-start gap-2.5 shadow-xl">
                  <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold text-[#FCA5A5]">
                      Erreur détectée dans l’application importée
                    </p>
                    <p className="text-[11px] font-mono text-[#FEE2E2] break-words mt-0.5">
                      {previewError}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewError(null)}
                    className="text-[#FCA5A5] hover:text-white p-0.5 shrink-0"
                    aria-label="Fermer l’erreur"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {activePreview.mode === 'svg' && (
                <iframe
                  key={`${project.id}_${iframeKey}`}
                  title={`Aperçu SVG de ${activePreview.label}`}
                  srcDoc={activePreview.srcDoc}
                  sandbox=""
                  className="w-full h-full flex-1 border-0 bg-[#0D120F]"
                />
              )}

              {activePreview.mode === 'image' && (
                <div className="w-full h-full flex-1 bg-[#080A09] flex items-center justify-center p-2">
                  <img
                    src={activePreview.src}
                    alt={activePreview.label}
                    className="max-w-full max-h-full object-contain rounded-lg"
                  />
                </div>
              )}

              {activePreview.mode === 'pdf' && (
                <iframe
                  key={`${project.id}_${iframeKey}`}
                  title={`Aperçu PDF de ${activePreview.label}`}
                  src={activePreview.src}
                  className="w-full h-full flex-1 border-0 bg-[#1A1F1C]"
                />
              )}

              {activePreview.mode === 'url' && (
                <iframe
                  key={`${project.id}_${iframeKey}`}
                  title={`Aperçu de ${activePreview.label}`}
                  src={activePreview.src}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  referrerPolicy="no-referrer"
                  className="w-full h-full flex-1 border-0 bg-white"
                />
              )}

              {activePreview.mode === 'text' && (
                <div className="space-y-3 h-full flex flex-col">
                  <div className="flex items-center gap-2 text-xs text-[#9BA59F] shrink-0">
                    <FileCode2 className="w-4 h-4 text-[#20D65A]" />
                    <span className="font-mono text-white truncate">{activePreview.label}</span>
                  </div>
                  <pre className="flex-1 min-h-0 overflow-auto rounded-xl bg-[#0D120F] border border-[#1E2621] p-3.5 font-mono text-[11px] leading-relaxed text-[#A7F3C0] whitespace-pre-wrap break-words">
                    {activePreview.content}
                  </pre>
                </div>
              )}

              {activePreview.mode === 'missing_import' && (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#241C0E] border border-[#4D3B19] p-4 flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-white">
                        Aperçu réel indisponible pour « {activePreview.fileName} »
                      </p>
                      <p className="text-xs text-[#D6C7A3] leading-relaxed">
                        Ce fichier a été importé avant l’activation de l’aperçu réel (ou n’a pas
                        pu être lu). Réimportez-le une fois depuis{' '}
                        <strong className="text-white">Modifier → Importer un projet</strong> pour
                        afficher votre vraie application ici (formats interactifs :{' '}
                        <code className="font-mono">.html</code>,{' '}
                        <code className="font-mono">.zip</code> avec{' '}
                        <code className="font-mono">index.html</code>,{' '}
                        <code className="font-mono">.svg</code>,{' '}
                        <code className="font-mono">.pdf</code> ou images).
                      </p>
                    </div>
                  </div>
                  {activePreview.fallbackCode && (
                    <pre className="overflow-auto max-h-96 rounded-xl bg-[#0D120F] border border-[#1E2621] p-3.5 font-mono text-[11px] leading-relaxed text-[#86EFAC] whitespace-pre-wrap break-words">
                      {activePreview.fallbackCode}
                    </pre>
                  )}
                </div>
              )}

              {activePreview.mode === 'builtin' && (
                <>
                  {project.demoType === 'ecommerce3d' && <Ecommerce3DDemo />}
                  {project.demoType === 'aiPrompt' && <AiPromptDemo />}
                  {project.demoType === 'immo360' && <Immo360Demo />}
                  {project.demoType === 'gestionPwa' && <GestionPwaDemo />}
                  {project.demoType === 'kofiPay' && <KofiPayDemo />}
                  {project.demoType === 'maisonEbene' && <MaisonEbeneDemo />}
                  {project.demoType === 'luminaWeb' && <LuminaWebDemo />}
                </>
              )}
            </div>

            {/* Phone bottom home indicator / gesture pill */}
            {isPhone && (
              <div className="h-5 bg-[#080A09] flex items-center justify-center shrink-0">
                <span
                  className={`${viewport === 'iphone' ? 'w-32' : 'w-24'} h-1 rounded-full bg-white/25`}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Ecommerce3DDemo() {
  const [angle, setAngle] = useState(24);
  const [cart, setCart] = useState(1);
  const [variant, setVariant] = useState<'Émeraude' | 'Obsidienne' | 'Titane'>('Émeraude');
  const price = variant === 'Émeraude' ? 45000 : variant === 'Obsidienne' ? 49000 : 52000;

  return (
    <div className="h-full flex flex-col justify-between gap-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs text-[#20D65A] font-medium">Collection 3D</p>
          <h3 className="font-display font-bold text-lg text-white">Cube Audio Edition</h3>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#141816] border border-[#222925] text-xs font-mono text-white">
          <ShoppingBag className="w-3.5 h-3.5 text-[#20D65A]" />
          <span className="tabular-nums">{cart}</span>
        </div>
      </div>

      {/* Interactive rotating cube */}
      <div className="flex flex-col items-center justify-center py-6 rounded-2xl bg-[#0D1410] border border-[#1E2B22]">
        <div className="relative flex items-center justify-center w-44 h-44">
          <div
            className="w-28 h-28 rounded-2xl border-2 flex items-center justify-center transition-transform duration-300 shadow-[0_0_50px_-6px_rgba(32,214,90,0.45)]"
            style={{
              transform: `perspective(600px) rotateY(${angle}deg) rotateX(12deg)`,
              background:
                variant === 'Émeraude'
                  ? 'linear-gradient(135deg, rgba(32,214,90,0.38), rgba(10,36,20,0.92))'
                  : variant === 'Obsidienne'
                    ? 'linear-gradient(135deg, rgba(70,82,76,0.6), rgba(12,15,13,0.95))'
                    : 'linear-gradient(135deg, rgba(160,180,170,0.45), rgba(20,28,24,0.92))',
              borderColor: variant === 'Émeraude' ? '#20D65A' : variant === 'Obsidienne' ? '#4B5563' : '#94A3B8',
            }}
          >
            <ShoppingBag className="w-10 h-10 text-white" />
          </div>
        </div>
        <div className="w-full max-w-[220px] mt-4">
          <div className="flex justify-between text-[11px] text-[#9BA59F] mb-1">
            <span>Rotation 3D</span>
            <span className="font-mono tabular-nums">{angle}°</span>
          </div>
          <input
            type="range"
            min={-90}
            max={90}
            value={angle}
            onChange={(e) => setAngle(Number(e.target.value))}
            className="w-full accent-[#20D65A]"
            aria-label="Pivoter le produit"
          />
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          {(['Émeraude', 'Obsidienne', 'Titane'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setVariant(v)}
              className={`flex-1 py-2 text-xs font-medium rounded-xl border transition-colors ${
                variant === v
                  ? 'bg-[#102917] border-[#20D65A] text-white'
                  : 'bg-[#141816] border-[#222925] text-[#9BA59F] hover:text-white'
              }`}
            >
              {v}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#1D2420]">
          <div>
            <p className="text-xs text-[#9BA59F]">Prix unitaire</p>
            <p className="font-mono font-bold text-base text-white tabular-nums">
              {price.toLocaleString('fr-FR')} FCFA
            </p>
          </div>
          <button
            onClick={() => setCart((c) => c + 1)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Ajouter
          </button>
        </div>
      </div>
    </div>
  );
}

function AiPromptDemo() {
  const [role, setRole] = useState('Architecte produit');
  const [goal, setGoal] = useState('Structurer un cahier des charges mobile-first');
  const [tone, setTone] = useState('Clair et direct');
  const [copied, setCopied] = useState(false);

  const generated = `Rôle : ${role}\nObjectif : ${goal}\nTon souhaité : ${tone}\n\nConsignes :\n1. Décris les parcours utilisateurs essentiels.\n2. Liste les fonctionnalités prioritaires (P0, P1).\n3. Propose un découpage responsive mobile et ordinateur.`;

  const copyPrompt = () => {
    navigator.clipboard?.writeText(generated).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-display font-bold text-lg text-white">Générateur de brief</h3>
        <p className="text-xs text-[#9BA59F] mt-0.5">Modifiez les paramètres pour composer le prompt.</p>
      </div>
      <div className="space-y-3">
        <label className="block">
          <span className="text-xs text-[#9BA59F]">Rôle expert</span>
          <input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="mt-1 w-full rounded-xl bg-[#141816] border border-[#242D28] px-3 py-2 text-sm text-white focus:border-[#20D65A] outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs text-[#9BA59F]">Objectif</span>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            className="mt-1 w-full rounded-xl bg-[#141816] border border-[#242D28] px-3 py-2 text-sm text-white focus:border-[#20D65A] outline-none"
          />
        </label>
        <div className="flex gap-2">
          {['Clair et direct', 'Exécutif', 'Technique'].map((t) => (
            <button
              key={t}
              onClick={() => setTone(t)}
              className={`flex-1 py-1.5 px-2 text-xs rounded-lg border transition-colors ${
                tone === t
                  ? 'bg-[#102917] border-[#20D65A] text-white'
                  : 'bg-[#141816] border-[#242D28] text-[#9BA59F]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-[#0F1712] border border-[#20D65A]/30 p-3.5">
        <pre className="whitespace-pre-wrap font-mono text-xs text-[#D7E8DC] leading-relaxed">
          {generated}
        </pre>
      </div>

      <button
        onClick={copyPrompt}
        className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors"
      >
        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        {copied ? 'Prompt copié' : 'Copier le prompt'}
      </button>
    </div>
  );
}

function Immo360Demo() {
  const rooms = [
    { id: 'salon', name: 'Séjour panoramique', area: '48 m²', floor: 'RDC', light: 'Exposition Sud' },
    { id: 'suite', name: 'Suite parentale', area: '32 m²', floor: 'Étage 1', light: 'Balcon privé' },
    { id: 'cuisine', name: 'Cuisine ouverte', area: '22 m²', floor: 'RDC', light: 'Îlot central' },
    { id: 'terrasse', name: 'Terrasse jardin', area: '28 m²', floor: 'RDC', light: 'Accès piscine' },
  ];
  const [selected, setSelected] = useState(rooms[0]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs text-[#20D65A]">Villa Horizon · Cocody</p>
        <h3 className="font-display font-bold text-lg text-white">Plan interactif</h3>
      </div>

      <div className="grid grid-cols-2 gap-2.5 p-3 rounded-2xl bg-[#0D1410] border border-[#1E2B22]">
        {rooms.map((room) => (
          <button
            key={room.id}
            onClick={() => setSelected(room)}
            className={`p-4 rounded-xl text-left border transition-all ${
              selected.id === room.id
                ? 'bg-[#12321D] border-[#20D65A] text-white'
                : 'bg-[#141A16] border-[#232D27] text-[#9BA59F] hover:text-white'
            }`}
          >
            <div className="text-xs font-semibold">{room.name}</div>
            <div className="mt-1 font-mono text-[11px] tabular-nums opacity-80">{room.area}</div>
          </button>
        ))}
      </div>

      <div className="rounded-2xl bg-[#141816] border border-[#222925] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-display font-semibold text-white">{selected.name}</span>
          <span className="font-mono text-sm text-[#20D65A] tabular-nums">{selected.area}</span>
        </div>
        <p className="text-xs text-[#9BA59F]">
          {selected.floor} · {selected.light}
        </p>
      </div>
    </div>
  );
}

function GestionPwaDemo() {
  const [filter, setFilter] = useState<'all' | 'paid' | 'pending'>('all');
  const orders = [
    { id: '#1042', client: 'Atelier Nova', amount: 185000, status: 'paid' as const },
    { id: '#1043', client: 'Studio Kora', amount: 92000, status: 'pending' as const },
    { id: '#1044', client: 'Boutique Ébène', amount: 240000, status: 'paid' as const },
    { id: '#1045', client: 'AgriPlus', amount: 120000, status: 'pending' as const },
  ];
  const visible = orders.filter((o) => (filter === 'all' ? true : o.status === filter));
  const total = visible.reduce((acc, o) => acc + o.amount, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-[#9BA59F]">Total affiché</p>
          <p className="font-mono font-bold text-xl text-white tabular-nums">
            {total.toLocaleString('fr-FR')} FCFA
          </p>
        </div>
        <button
          onClick={() => setFilter('all')}
          className="p-2 rounded-lg text-[#9BA59F] hover:text-white bg-[#141816] border border-[#222925]"
          aria-label="Réinitialiser le filtre"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex gap-1.5 p-1 rounded-xl bg-[#141816] border border-[#222925]">
        {[
          { k: 'all', l: 'Toutes' },
          { k: 'paid', l: 'Payées' },
          { k: 'pending', l: 'En attente' },
        ].map((tab) => (
          <button
            key={tab.k}
            onClick={() => setFilter(tab.k as 'all' | 'paid' | 'pending')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              filter === tab.k ? 'bg-[#20D65A] text-[#080A09]' : 'text-[#9BA59F] hover:text-white'
            }`}
          >
            {tab.l}
          </button>
        ))}
      </div>

      <div className="divide-y divide-[#1D2420] rounded-2xl bg-[#141816] border border-[#222925]">
        {visible.map((order) => (
          <div key={order.id} className="px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-white">{order.client}</p>
              <p className="text-xs font-mono text-[#6E7872]">{order.id}</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-sm text-white tabular-nums">
                {order.amount.toLocaleString('fr-FR')} F
              </p>
              <p className={`text-[11px] ${order.status === 'paid' ? 'text-[#20D65A]' : 'text-[#FBBF24]'}`}>
                {order.status === 'paid' ? 'Payée' : 'En attente'}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function KofiPayDemo() {
  const [amount, setAmount] = useState(150000);
  const fee = Math.round(amount * 0.015);
  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs text-[#20D65A] font-medium">Simulateur de transfert</p>
        <h3 className="font-display font-bold text-lg text-white">Kofi Pay Portal</h3>
      </div>
      <div className="rounded-2xl bg-[#141816] border border-[#222925] p-4 space-y-3">
        <label className="block">
          <span className="text-xs text-[#9BA59F]">Montant à envoyer (FCFA)</span>
          <input
            type="number"
            min={1000}
            step={5000}
            value={amount}
            onChange={(e) => setAmount(Math.max(0, Number(e.target.value)))}
            className="mt-1.5 w-full rounded-xl bg-[#0B0E0C] border border-[#28322C] px-3 py-2.5 font-mono text-lg text-white tabular-nums focus:border-[#20D65A] outline-none"
          />
        </label>
        <div className="flex justify-between text-xs text-[#9BA59F]">
          <span>Frais (1,5%)</span>
          <span className="font-mono text-white tabular-nums">{fee.toLocaleString('fr-FR')} FCFA</span>
        </div>
        <div className="flex justify-between text-sm font-semibold text-white pt-2 border-t border-[#222925]">
          <span>Montant reçu</span>
          <span className="font-mono text-[#20D65A] tabular-nums">
            {Math.max(0, amount - fee).toLocaleString('fr-FR')} FCFA
          </span>
        </div>
      </div>
    </div>
  );
}

function MaisonEbeneDemo() {
  const [size, setSize] = useState<'S' | 'M' | 'L'>('M');
  const [added, setAdded] = useState(false);
  return (
    <div className="space-y-4">
      <div className="h-44 rounded-2xl bg-gradient-to-tr from-[#0C120E] via-[#173322] to-[#0E1410] border border-[#233228] flex flex-col justify-end p-5">
        <p className="text-[11px] tracking-[0.18em] text-[#20D65A] uppercase">Capsule 2027</p>
        <h3 className="font-display font-bold text-xl text-white">Veste Lin Ébène</h3>
      </div>
      <div className="flex gap-2">
        {(['S', 'M', 'L'] as const).map((s) => (
          <button
            key={s}
            onClick={() => {
              setSize(s);
              setAdded(false);
            }}
            className={`flex-1 py-2.5 rounded-xl border text-sm font-semibold transition-colors ${
              size === s
                ? 'bg-[#102917] border-[#20D65A] text-white'
                : 'bg-[#141816] border-[#222925] text-[#9BA59F]'
            }`}
          >
            {s}
          </button>
        ))}
      </div>
      <button
        onClick={() => setAdded(true)}
        className="w-full py-3 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors"
      >
        {added ? `Ajouté en taille ${size}` : `Précommander · Taille ${size}`}
      </button>
    </div>
  );
}

function LuminaWebDemo() {
  const [tab, setTab] = useState<'Tous' | 'Résidentiel' | 'Studio'>('Tous');
  const items = [
    { name: 'Villa Lagune', type: 'Résidentiel', year: '2026' },
    { name: 'Loft Plateau', type: 'Studio', year: '2026' },
    { name: 'Résidence Vert', type: 'Résidentiel', year: '2025' },
  ].filter((x) => tab === 'Tous' || x.type === tab);

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(['Tous', 'Résidentiel', 'Studio'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === t ? 'bg-[#20D65A] text-[#080A09]' : 'bg-[#141816] text-[#9BA59F] border border-[#222925]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="space-y-2.5">
        {items.map((item) => (
          <div key={item.name} className="p-4 rounded-2xl bg-[#141816] border border-[#222925] flex justify-between items-center">
            <div>
              <p className="font-display font-semibold text-white">{item.name}</p>
              <p className="text-xs text-[#9BA59F]">{item.type}</p>
            </div>
            <span className="font-mono text-xs text-[#6E7872]">{item.year}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
