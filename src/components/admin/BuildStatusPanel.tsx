import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  RotateCcw,
  Terminal,
  Upload,
} from 'lucide-react';
import {
  BUILD_ERROR_LABELS,
  BUILD_STATUS_LABELS,
  downloadProjectSourceArchive,
  ERROR_ORIGIN_LABELS,
  FRAMEWORK_LABELS,
  getAbsolutePreviewUrl,
  type ServerBuildRecord,
} from '../../utils/buildApi';
import { formatBytes, formatFullDate } from '../../utils/formatters';

interface BuildStatusPanelProps {
  build: ServerBuildRecord;
  isPublishing?: boolean;
  onPublish?: () => void;
  onUnpublish?: () => void;
  onRetry?: () => void;
  onRetryStatic?: () => void;
}

const STAGES: Array<{ id: ServerBuildRecord['buildStatus']; label: string }> = [
  { id: 'extracting', label: 'Extraction' },
  { id: 'installing', label: 'Dépendances' },
  { id: 'building', label: 'Compilation' },
  { id: 'succeeded', label: 'Vérification' },
];

export function BuildStatusPanel({
  build,
  isPublishing = false,
  onPublish,
  onUnpublish,
  onRetry,
  onRetryStatic,
}: BuildStatusPanelProps) {
  const [logsOpen, setLogsOpen] = useState(build.buildStatus === 'failed');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);

  const isRunning =
    build.buildStatus === 'queued' ||
    build.buildStatus === 'extracting' ||
    build.buildStatus === 'installing' ||
    build.buildStatus === 'building';
  const isSuccess = build.buildStatus === 'succeeded';
  const isFailed = build.buildStatus === 'failed';
  const isPublished = build.publishStatus === 'published';

  const fullPreviewUrl = getAbsolutePreviewUrl(build.previewUrl);

  const currentStageIndex = (() => {
    if (build.buildStatus === 'queued') return 0;
    if (build.buildStatus === 'extracting') return 0;
    if (build.buildStatus === 'installing') return 1;
    if (build.buildStatus === 'building') return 2;
    if (build.buildStatus === 'succeeded') return 4;
    return -1;
  })();

  const handleCopyUrl = () => {
    if (!fullPreviewUrl) return;
    navigator.clipboard?.writeText(fullPreviewUrl).catch(() => {});
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleDownloadSources = async () => {
    setDownloadingZip(true);
    try {
      await downloadProjectSourceArchive(build.projectId, build.projectTitle, {
        buildId: build.id,
        userRole: 'admin',
      });
    } catch {
      // handled silently in admin panel; logs remain visible
    } finally {
      setDownloadingZip(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3.5 ${
        isFailed
          ? 'bg-[#1D1212] border-[#4D2424]'
          : isSuccess
            ? 'bg-[#0B120D] border-[#1E402A]'
            : 'bg-[#0B0F0C] border-[#26322C]'
      }`}
    >
      {/* Header status row */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {isRunning && <Loader2 className="w-4 h-4 animate-spin text-[#20D65A] shrink-0" />}
            {isSuccess && <CheckCircle2 className="w-4 h-4 text-[#20D65A] shrink-0" />}
            {isFailed && <AlertCircle className="w-4 h-4 text-[#F87171] shrink-0" />}
            <span className="text-xs font-semibold text-white">
              {BUILD_STATUS_LABELS[build.buildStatus]}
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#161E19] border border-[#28332C] text-[#C8D3CC]">
              v{build.version}
            </span>
            {isPublished && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-[#102E1A] border border-[#20D65A]/45 text-[#7EF0A2]">
                <Globe className="w-2.5 h-2.5" />
                Publié
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#8E9892] font-mono truncate">
            ID : {build.id} · {FRAMEWORK_LABELS[build.framework] || build.framework} · {build.packageManager}
            {build.durationMs ? ` · ${(build.durationMs / 1000).toFixed(1)}s` : ''}
          </p>
        </div>

        {build.lastBuiltAt && (
          <span className="text-[10px] text-[#78827C] font-mono shrink-0">
            {formatFullDate(build.lastBuiltAt)}
          </span>
        )}
      </div>

      {/* Live Stage Progress */}
      {isRunning && (
        <div className="grid grid-cols-4 gap-1.5">
          {STAGES.map((stage, idx) => {
            const done = currentStageIndex > idx;
            const active = currentStageIndex === idx;
            return (
              <div
                key={stage.id}
                className={`rounded-lg border px-2 py-1.5 text-center text-[10px] font-medium transition-colors ${
                  done
                    ? 'bg-[#102917] border-[#20D65A]/45 text-[#7EF0A2]'
                    : active
                      ? 'bg-[#14261B] border-[#20D65A] text-white'
                      : 'bg-[#111613] border-[#202823] text-[#6E7872]'
                }`}
              >
                {stage.label}
              </div>
            );
          })}
        </div>
      )}

      {/* Detailed Error Diagnosis */}
      {isFailed && (
        <div className="rounded-xl bg-[#2A1515] border border-[#5B2727] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-[#FCA5A5] uppercase tracking-wider">
              {build.errorCode ? BUILD_ERROR_LABELS[build.errorCode] : 'Erreur de compilation'}
            </p>
            {build.errorOrigin && (
              <span className="text-[10px] font-mono text-[#F87171]">
                {ERROR_ORIGIN_LABELS[build.errorOrigin]}
              </span>
            )}
          </div>
          <pre className="text-[11px] font-mono text-[#FEE2E2] whitespace-pre-wrap break-words max-h-40 overflow-y-auto leading-relaxed">
            {build.errorMessage || 'Consultez les journaux de compilation ci-dessous.'}
          </pre>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {onRetry && build.canRetry !== false && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A201D] border border-[#2E3A33] hover:border-[#20D65A] text-[11px] font-semibold text-white transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#20D65A]" />
                Relancer la compilation
              </button>
            )}
            {build.errorCode === 'missing_package_json' && build.hasStaticHtml && onRetryStatic && (
              <button
                type="button"
                onClick={onRetryStatic}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#241C0E] border border-[#6B5120] hover:border-[#FBBF24] text-[11px] font-semibold text-[#FDE68A] transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Héberger tel quel (mode statique sans compilation)
              </button>
            )}
          </div>
        </div>
      )}

      {/* Separated Sources vs Compiled Output Summary */}
      {(build.sourceStats || (isSuccess && build.outputStats)) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          {build.sourceStats && (
            <div className="rounded-xl bg-[#0E1511] border border-[#223027] px-3 py-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[#7EF0A2] font-medium">Sources originales (séparées)</p>
                <p className="font-mono text-white font-semibold tabular-nums mt-0.5">
                  {build.sourceStats.totalFiles} fichiers · {formatBytes(build.sourceStats.totalBytes)}
                </p>
                <p className="text-[10px] text-[#78827C] mt-0.5">
                  {build.sourceStats.textFiles} texte · {build.sourceStats.binaryFiles} binaires
                  {build.sourceStats.skippedSensitiveCount > 0
                    ? ` · ${build.sourceStats.skippedSensitiveCount} sensible(s) exclu(s)`
                    : ''}
                </p>
              </div>
              {build.hasSourceArchive && (
                <button
                  type="button"
                  disabled={downloadingZip}
                  onClick={() => void handleDownloadSources()}
                  className="p-1.5 rounded-lg bg-[#16201A] border border-[#2A3A30] hover:border-[#20D65A] text-[#C8D3CC] hover:text-white shrink-0"
                  title="Télécharger les sources nettoyées (.zip)"
                  aria-label="Télécharger les sources nettoyées"
                >
                  {downloadingZip ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#20D65A]" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[#20D65A]" />
                  )}
                </button>
              )}
            </div>
          )}

          {isSuccess && build.outputStats && (
            <div className="rounded-xl bg-[#101713] border border-[#1E2B22] px-3 py-2">
              <p className="text-[#78827C] font-medium">Version compilée (dist/)</p>
              <p className="font-mono text-white font-semibold tabular-nums mt-0.5">
                {build.outputStats.totalFiles} fichiers · {formatBytes(build.outputStats.totalBytes)}
              </p>
              <p className="text-[10px] text-[#78827C] mt-0.5">
                {build.outputStats.jsCount} JS · {build.outputStats.cssCount} CSS · {build.outputStats.imageCount} img
              </p>
            </div>
          )}
        </div>
      )}

      {/* Detected Versions */}
      {Object.keys(build.detectedVersions).length > 0 && (
        <p className="text-[11px] text-[#8E9892]">
          Stack détectée :{' '}
          <span className="text-[#D7E8DC] font-mono">
            {Object.entries(build.detectedVersions)
              .slice(0, 6)
              .map(([k, v]) => `${k} ${v}`)
              .join(' · ')}
          </span>
        </p>
      )}

      {/* Shareable Preview URL & Publication Gate */}
      {isSuccess && fullPreviewUrl && (
        <div className="rounded-xl bg-[#0F1812] border border-[#1E3F2A] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-[#7EF0A2] uppercase tracking-wider">
              URL de preview partagée
            </p>
            <span className="text-[10px] text-[#8E9892]">
              Accessible multi-comptes & multi-appareils
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              readOnly
              value={fullPreviewUrl}
              className="flex-1 min-w-0 rounded-lg bg-[#080C0A] border border-[#243329] px-2.5 py-1.5 font-mono text-[11px] text-[#D7E8DC] outline-none"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="p-2 rounded-lg bg-[#16201A] border border-[#2A3A30] hover:border-[#20D65A] text-[#C8D3CC] hover:text-white shrink-0"
              title="Copier le lien"
              aria-label="Copier le lien"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-[#20D65A]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <a
              href={fullPreviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-2 rounded-lg bg-[#16201A] border border-[#2A3A30] hover:border-[#20D65A] text-[#C8D3CC] hover:text-white shrink-0"
              title="Ouvrir dans un nouvel onglet"
              aria-label="Ouvrir dans un nouvel onglet"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {onPublish && !isPublished && (
              <button
                type="button"
                disabled={isPublishing}
                onClick={onPublish}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] text-xs font-bold transition-colors"
              >
                {isPublishing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                Publier la preview (v{build.version})
              </button>
            )}
            {onUnpublish && isPublished && (
              <button
                type="button"
                disabled={isPublishing}
                onClick={onUnpublish}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A201D] border border-[#2E3A33] hover:border-[#FBBF24] text-xs font-semibold text-[#C8D3CC] hover:text-white transition-colors"
              >
                Dépublier
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expandable Compilation Logs */}
      <div className="border-t border-[#1D2621] pt-2.5">
        <button
          type="button"
          onClick={() => setLogsOpen((o) => !o)}
          className="w-full flex items-center justify-between gap-2 text-xs text-[#9BA59F] hover:text-white transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Terminal className="w-3.5 h-3.5 text-[#20D65A]" />
            Journaux de compilation ({build.logs.length})
          </span>
          {logsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {logsOpen && (
          <div className="mt-2 rounded-xl bg-[#070A08] border border-[#1E2621] p-3 max-h-56 overflow-y-auto font-mono text-[10.5px] leading-relaxed space-y-1">
            {build.logs.length === 0 ? (
              <p className="text-[#6E7872]">Aucun journal disponible.</p>
            ) : (
              build.logs.map((entry, idx) => (
                <div key={`${entry.ts}_${idx}`} className="flex gap-2 items-start">
                  <span className="text-[#55605A] shrink-0">
                    [{entry.stage}]
                  </span>
                  <span
                    className={`break-words min-w-0 ${
                      entry.level === 'error'
                        ? 'text-[#FCA5A5]'
                        : entry.level === 'warn'
                          ? 'text-[#FCD34D]'
                          : 'text-[#C8D3CC]'
                    }`}
                  >
                    {entry.message}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
