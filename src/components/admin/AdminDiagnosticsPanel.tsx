import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  RefreshCw,
  Server,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  BUILD_ERROR_LABELS,
  BUILD_STATUS_LABELS,
  ERROR_ORIGIN_LABELS,
  fetchServerDiagnostics,
  FRAMEWORK_LABELS,
  type ServerDiagnostics,
} from '../../utils/buildApi';
import { formatBytes, formatFullDate, formatMessageTime } from '../../utils/formatters';

function formatUptime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}

export function AdminDiagnosticsPanel() {
  const [data, setData] = useState<ServerDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const diag = await fetchServerDiagnostics();
      setData(diag);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de joindre le serveur.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toolsList = data
    ? [
        { key: 'node', label: 'Node.js', info: data.tools.node },
        { key: 'npm', label: 'npm', info: data.tools.npm },
        { key: 'npx', label: 'npx', info: data.tools.npx },
        { key: 'bun', label: 'bun', info: data.tools.bun },
        { key: 'pnpm', label: 'pnpm', info: data.tools.pnpm },
        { key: 'yarn', label: 'yarn', info: data.tools.yarn },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-semibold text-base text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#20D65A]" />
            Diagnostic serveur & moteur de compilation
          </h3>
          <p className="text-xs text-[#9BA59F] mt-0.5">
            État réel en direct du serveur principal, du worker isolé, de la chaîne d’outils et du stockage.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#141816] border border-[#26322C] hover:border-[#20D65A] text-xs font-semibold text-white transition-colors disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#20D65A]" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-[#20D65A]" />
          )}
          Actualiser
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-[#2A1515] border border-[#5B2727] p-4 flex items-start gap-2.5 text-xs text-[#FCA5A5]">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-white">Serveur inaccessible</p>
            <p>{error}</p>
          </div>
        </div>
      )}

      {loading && !data && (
        <div className="rounded-2xl bg-[#101412] border border-[#222925] p-8 flex items-center justify-center gap-2 text-xs text-[#9BA59F]">
          <Loader2 className="w-4 h-4 animate-spin text-[#20D65A]" />
          Interrogation du serveur et des outils...
        </div>
      )}

      {data && (
        <>
          {/* Storage durability warning */}
          {data.storage.warning && (
            <div className="rounded-xl bg-[#1E190F] border border-[#5D471C] p-3.5 flex items-start gap-2.5 text-xs text-[#FDE68A]">
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-[#FEF3C7]">
                  {data.storage.writable ? 'Stockage local éphémère détecté' : 'Alerte stockage'}
                </p>
                <p className="leading-relaxed">{data.storage.warning}</p>
              </div>
            </div>
          )}

          {/* Core status cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Serveur */}
            <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-[#20D65A]" />
                  Serveur KING
                </span>
                <span className="text-[10px] font-semibold text-[#4ADE80]">En ligne</span>
              </div>
              <p className="font-mono text-sm font-semibold text-white">
                {data.server.nodeVersion} · {data.server.mode}
              </p>
              <div className="text-[11px] text-[#8E9892] space-y-0.5 font-mono">
                <p>Uptime : {formatUptime(data.server.uptimeSeconds)}</p>
                <p>
                  RAM : {data.server.memoryUsedMb} / {data.server.memoryTotalMb} Mo
                </p>
                <p>Limite ZIP : {data.server.maxArchiveMb} Mo</p>
                <p>
                  Proxy : {data.server.proxyConfigured ? 'oui' : 'non'} · CA TLS :{' '}
                  {data.server.caCertConfigured ? 'oui' : 'non'}
                </p>
              </div>
            </div>

            {/* Moteur de compilation */}
            <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[#20D65A]" />
                  Moteur de build
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    data.engine.status === 'busy'
                      ? 'text-[#FBBF24]'
                      : 'text-[#4ADE80]'
                  }`}
                >
                  {data.engine.status === 'busy'
                    ? 'Actif'
                    : data.engine.status === 'external'
                      ? 'Externe'
                      : 'Prêt'}
                </span>
              </div>
              <p className="font-mono text-xs font-semibold text-white">
                Worker isolé (processus séparé)
              </p>
              <div className="text-[11px] text-[#8E9892] space-y-0.5 font-mono">
                <p>
                  Workers : {data.engine.activeWorkers} / {data.engine.maxConcurrentWorkers}
                </p>
                <p>En file : {data.engine.queuedJobs}</p>
                <p>En cours : {data.engine.runningJobs}</p>
                <p>
                  Worker externe : {data.engine.externalWorkerConfigured ? 'configuré' : 'non configuré'}
                </p>
              </div>
            </div>

            {/* Stockage */}
            <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[#20D65A]" />
                  Stockage
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    !data.storage.writable
                      ? 'text-[#F87171]'
                      : data.storage.durable
                        ? 'text-[#4ADE80]'
                        : 'text-[#FBBF24]'
                  }`}
                >
                  {!data.storage.writable
                    ? 'Indisponible'
                    : data.storage.durable
                      ? 'Cloud durable'
                      : 'Local éphémère'}
                </span>
              </div>
              <p className="font-mono text-sm font-semibold text-white tabular-nums">
                {formatBytes(data.storage.totalBytes)}
              </p>
              <div className="text-[11px] text-[#8E9892] space-y-0.5 font-mono">
                <p>Écriture : {data.storage.writable ? 'OK' : 'Échec'}</p>
                <p>
                  Builds : {data.storage.totalBuilds} · Publiés : {data.storage.publishedProjects}
                </p>
                <p>
                  Bucket Cloud : {data.storage.cloudStorageConfigured ? 'configuré' : 'absent'}
                </p>
              </div>
            </div>
          </div>

          {/* Toolchain */}
          <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
              Disponibilité des outils sur le serveur
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {toolsList.map(({ key, label, info }) => (
                <div
                  key={key}
                  className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                    info.available
                      ? 'bg-[#0C140F] border-[#1F3A28]'
                      : 'bg-[#141111] border-[#332121]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white">{label}</p>
                    <p className="text-[10px] font-mono text-[#8E9892] truncate">
                      {info.available ? info.version || 'installé' : 'indisponible'}
                    </p>
                  </div>
                  {info.available ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Last Server Error */}
          <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
              Dernière erreur serveur
            </p>
            {data.lastServerError ? (
              <div className="rounded-xl bg-[#241313] border border-[#4D2424] p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#FCA5A5]">
                  <span>Contexte : {data.lastServerError.context}</span>
                  <span>
                    {formatFullDate(data.lastServerError.ts)} · {formatMessageTime(data.lastServerError.ts)}
                  </span>
                </div>
                <p className="text-xs font-mono text-[#FEE2E2] break-words">
                  {data.lastServerError.message}
                </p>
              </div>
            ) : (
              <p className="text-xs text-[#7EF0A2]">Aucune erreur serveur enregistrée.</p>
            )}
          </div>

          {/* Latest Build & Logs */}
          <div className="rounded-2xl bg-[#101412] border border-[#222925] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F] flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-[#20D65A]" />
                Dernier import & journaux complets
              </p>
              {data.latestBuild && (
                <span className="font-mono text-[10px] text-[#C8D3CC]">
                  Étape : {data.latestBuild.currentStage || '—'} ·{' '}
                  {BUILD_STATUS_LABELS[data.latestBuild.buildStatus]}
                </span>
              )}
            </div>

            {!data.latestBuild ? (
              <p className="text-xs text-[#78827C]">
                Aucun import ZIP enregistré depuis le démarrage du conteneur.
              </p>
            ) : (
              <div className="space-y-2.5">
                <div className="text-xs text-[#C8D3CC] flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                  <span className="text-white font-semibold">{data.latestBuild.projectTitle}</span>
                  <span>v{data.latestBuild.version}</span>
                  <span>{data.latestBuild.fileName}</span>
                  <span>{FRAMEWORK_LABELS[data.latestBuild.framework] || data.latestBuild.framework}</span>
                  <span>{data.latestBuild.packageManager}</span>
                </div>

                {data.latestBuild.errorMessage && (
                  <div className="rounded-xl bg-[#2A1515] border border-[#5B2727] p-3 space-y-1">
                    <p className="text-[11px] font-bold text-[#FCA5A5]">
                      {data.latestBuild.errorCode
                        ? BUILD_ERROR_LABELS[data.latestBuild.errorCode]
                        : 'Erreur'}
                      {data.latestBuild.errorOrigin
                        ? ` · ${ERROR_ORIGIN_LABELS[data.latestBuild.errorOrigin]}`
                        : ''}
                    </p>
                    <p className="text-[11px] font-mono text-[#FEE2E2] whitespace-pre-wrap break-words">
                      {data.latestBuild.errorMessage}
                    </p>
                  </div>
                )}

                <div className="rounded-xl bg-[#070A08] border border-[#1E2621] p-3 max-h-60 overflow-y-auto font-mono text-[10.5px] leading-relaxed space-y-1">
                  {data.latestBuild.logs.length === 0 ? (
                    <p className="text-[#6E7872]">Aucun journal disponible.</p>
                  ) : (
                    data.latestBuild.logs.map((entry, idx) => (
                      <div key={`${entry.ts}_${idx}`} className="flex gap-2 items-start">
                        <span className="text-[#55605A] shrink-0">[{entry.stage}]</span>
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
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
