import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Folder,
  Heart,
  Inbox,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type { ProjectItem, ProjectRequest, UserAccount } from '../../types';
import { downloadCsvReport, downloadPdfReport } from '../../utils/exportReport';
import {
  formatCompactNumber,
  formatFullDate,
  getProjectStatusMeta,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { CategoryBarChart, TimeSeriesChart, type TimeSeriesPoint } from './AdminCharts';

type PeriodKey = '7d' | '30d' | '3m' | '12m';

interface AdminReportsProps {
  users: UserAccount[];
  projects: ProjectItem[];
  requests: ProjectRequest[];
  getLikesCount?: (project: ProjectItem) => number;
  onToast: (msg: string) => void;
}

const PERIOD_OPTIONS: { id: PeriodKey; label: string; days: number }[] = [
  { id: '7d', label: '7 jours', days: 7 },
  { id: '30d', label: '30 jours', days: 30 },
  { id: '3m', label: '3 mois', days: 90 },
  { id: '12m', label: '12 mois', days: 365 },
];

function buildBuckets(period: PeriodKey, dates: string[]): TimeSeriesPoint[] {
  const now = new Date();
  const parsed = dates.map((d) => new Date(d)).filter((d) => !Number.isNaN(+d));

  if (period === '7d') {
    const out: TimeSeriesPoint[] = [];
    for (let i = 6; i >= 0; i -= 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const nextDay = new Date(day.getTime() + 86400_000);
      const count = parsed.filter((d) => d >= day && d < nextDay).length;
      out.push({
        label: day.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', ''),
        hint: day.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }),
        value: count,
      });
    }
    return out;
  }

  if (period === '30d') {
    const out: TimeSeriesPoint[] = [];
    for (let i = 4; i >= 0; i -= 1) {
      const start = new Date(now.getTime() - (i + 1) * 6 * 86400_000);
      const end = new Date(now.getTime() - i * 6 * 86400_000);
      const count = parsed.filter((d) => d >= start && d <= end).length;
      out.push({
        label: end.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
        hint: `${start.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} – ${end.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}`,
        value: count,
      });
    }
    return out;
  }

  const monthCount = period === '3m' ? 3 : 12;
  const out: TimeSeriesPoint[] = [];
  for (let i = monthCount - 1; i >= 0; i -= 1) {
    const monthStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const count = parsed.filter((d) => d >= monthStart && d < monthEnd).length;
    out.push({
      label: monthStart.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''),
      hint: monthStart.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
      value: count,
    });
  }
  return out;
}

function getClientValidationLabel(val?: ProjectRequest['clientValidation']): string {
  if (val === 'approved') return 'Validé';
  if (val === 'changes_requested') return 'À ajuster';
  return 'En attente';
}

export function AdminReports({
  users,
  projects,
  requests,
  getLikesCount,
  onToast,
}: AdminReportsProps) {
  const [period, setPeriod] = useState<PeriodKey>('30d');

  const activePeriod = PERIOD_OPTIONS.find((p) => p.id === period) ?? PERIOD_OPTIONS[1];
  const cutoff = useMemo(() => Date.now() - activePeriod.days * 86400_000, [activePeriod.days]);

  const filteredRequests = useMemo(
    () => requests.filter((r) => +new Date(r.createdAt) >= cutoff),
    [requests, cutoff],
  );
  const filteredUsers = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'client' && !u.deletedAt && +new Date(u.createdAt) >= cutoff,
      ),
    [users, cutoff],
  );
  const filteredProjectsCompleted = useMemo(
    () =>
      projects.filter(
        (p) =>
          p.status === 'completed' &&
          !p.archived &&
          +new Date(p.updatedAt ?? p.createdAt) >= cutoff,
      ),
    [projects, cutoff],
  );

  const metrics = useMemo(() => {
    const accepted = filteredRequests.filter((r) => r.status === 'accepted').length;
    const rejected = filteredRequests.filter((r) => r.status === 'rejected').length;
    const pending = filteredRequests.filter(
      (r) => r.status === 'new' || r.status === 'reviewing',
    ).length;
    const totalLikes = projects
      .filter((p) => !p.archived)
      .reduce((sum, p) => sum + (getLikesCount ? getLikesCount(p) : p.baseLikes), 0);
    return {
      received: filteredRequests.length,
      accepted,
      rejected,
      pending,
      completedProjects: filteredProjectsCompleted.length,
      newUsers: filteredUsers.length,
      totalLikes,
    };
  }, [filteredRequests, filteredProjectsCompleted, filteredUsers, projects, getLikesCount]);

  const activitySeries = useMemo(() => {
    const combinedDates = [
      ...filteredRequests.map((r) => r.createdAt),
      ...filteredUsers.map((u) => u.createdAt),
      ...projects
        .filter((p) => +new Date(p.createdAt) >= cutoff)
        .map((p) => p.createdAt),
    ];
    return buildBuckets(period, combinedDates);
  }, [period, filteredRequests, filteredUsers, projects, cutoff]);

  const requestStatusBreakdown = useMemo(
    () => [
      {
        label: 'Nouvelles',
        count: filteredRequests.filter((r) => r.status === 'new').length,
        color: '#20D65A',
      },
      {
        label: 'En étude',
        count: filteredRequests.filter((r) => r.status === 'reviewing').length,
        color: '#FBBF24',
      },
      {
        label: 'Acceptées',
        count: filteredRequests.filter((r) => r.status === 'accepted').length,
        color: '#4ADE80',
      },
      {
        label: 'Refusées',
        count: filteredRequests.filter((r) => r.status === 'rejected').length,
        color: '#F87171',
      },
    ],
    [filteredRequests],
  );

  const handleExportCsv = () => {
    const headers = [
      'Code',
      'Projet',
      'Client',
      'Type',
      'Sous-type',
      'Budget',
      'Statut',
      'Validation client',
      'Date',
    ];
    const rows = filteredRequests.map((r) => [
      r.code,
      r.projectName,
      r.clientName,
      r.type === 'application' ? 'Application' : 'Site web',
      r.projectSubtype || '',
      r.budget,
      getRequestStatusMeta(r.status).label,
      getClientValidationLabel(r.clientValidation),
      formatFullDate(r.createdAt),
    ]);
    const summaryRows: (string | number)[][] = [
      [],
      ['Synthese periode', activePeriod.label],
      ['Demandes recues', metrics.received],
      ['Demandes acceptees', metrics.accepted],
      ['Demandes refusees', metrics.rejected],
      ['Projets termines', metrics.completedProjects],
      ['Nouveaux utilisateurs', metrics.newUsers],
      ['Total likes projets actifs', metrics.totalLikes],
    ];
    downloadCsvReport(
      `rapport-king-yvan-${period}-${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      [...rows, ...summaryRows],
    );
    onToast('Rapport CSV téléchargé.');
  };

  const handleExportPdf = () => {
    const today = new Date().toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    downloadPdfReport(
      `rapport-king-yvan-${period}-${new Date().toISOString().slice(0, 10)}.pdf`,
      'KING YVAN - Rapport d activite',
      `Periode : ${activePeriod.label}  |  Genere le ${today}`,
      [
        {
          title: 'Indicateurs cles sur la periode',
          lines: [
            `Demandes recues : ${metrics.received}`,
            `Demandes acceptees : ${metrics.accepted}`,
            `Demandes refusees : ${metrics.rejected}`,
            `Demandes en attente : ${metrics.pending}`,
            `Projets termines : ${metrics.completedProjects}`,
            `Nouveaux utilisateurs inscrits : ${metrics.newUsers}`,
            `Total likes (projets actifs) : ${metrics.totalLikes}`,
          ],
        },
        {
          title: `Detail des demandes (${filteredRequests.length})`,
          lines:
            filteredRequests.length === 0
              ? ['Aucune demande enregistree sur cette periode.']
              : filteredRequests.slice(0, 14).map(
                  (r) =>
                    `[${r.code}] ${r.projectName} (${r.projectSubtype || (r.type === 'application' ? 'Application' : 'Site web')}) - ${r.clientName} - ${getRequestStatusMeta(r.status).label} - Validation : ${getClientValidationLabel(r.clientValidation)} (${r.budget})`,
                ),
        },
        {
          title: `Projets realises (${projects.filter((p) => !p.archived).length} actifs)`,
          lines: projects
            .filter((p) => !p.archived)
            .slice(0, 10)
            .map((p) => {
              const likes = getLikesCount ? getLikesCount(p) : p.baseLikes;
              return `${p.title} (${p.category}) - ${getProjectStatusMeta(p.status).label} - ${p.isPublished ? 'Publie' : 'Brouillon'} - ${likes} likes`;
            }),
        },
      ],
    );
    onToast('Rapport PDF téléchargé.');
  };

  return (
    <div className="space-y-6 animate-ky-in">
      {/* Header & actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="font-display font-bold text-xl text-white">Rapports & statistiques</h2>
          <p className="text-xs text-[#9BA59F] mt-0.5">
            Données calculées en temps réel à partir des enregistrements de la plateforme.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#141816] border border-[#222925]">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  period === opt.id
                    ? 'bg-[#20D65A] text-[#080A09] font-semibold'
                    : 'text-[#9BA59F] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#141816] border border-[#26302B] hover:border-[#20D65A] text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#20D65A]" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Period KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        {[
          { label: 'Demandes reçues', value: metrics.received, hint: `Sur ${activePeriod.label}`, icon: Inbox, accent: 'text-[#20D65A]' },
          { label: 'Demandes acceptées', value: metrics.accepted, hint: `Sur ${activePeriod.label}`, icon: CheckCircle2, accent: 'text-[#4ADE80]' },
          { label: 'Demandes refusées', value: metrics.rejected, hint: `Sur ${activePeriod.label}`, icon: XCircle, accent: 'text-[#F87171]' },
          { label: 'Projets terminés', value: metrics.completedProjects, hint: `Sur ${activePeriod.label}`, icon: Folder, accent: 'text-[#38BDF8]' },
          { label: 'Nouveaux utilisateurs', value: metrics.newUsers, hint: `Sur ${activePeriod.label}`, icon: UserPlus, accent: 'text-[#20D65A]' },
          { label: 'Likes cumulés', value: formatCompactNumber(metrics.totalLikes), hint: 'Projets actifs', icon: Heart, accent: 'text-[#20D65A]' },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#9BA59F] truncate">{kpi.label}</span>
                <Icon className={`w-4 h-4 shrink-0 ${kpi.accent}`} />
              </div>
              <p className="font-display font-bold text-2xl sm:text-3xl text-white tabular-nums">
                {kpi.value}
              </p>
              <p className="text-[11px] text-[#6E7872]">{kpi.hint}</p>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
        <div className="xl:col-span-8 min-w-0">
          <TimeSeriesChart
            title={`Évolution de l’activité (${activePeriod.label})`}
            subtitle="Cumul des demandes reçues, projets créés et inscriptions clients"
            data={activitySeries}
            unitLabel="action(s)"
          />
        </div>
        <div className="xl:col-span-4 min-w-0">
          <CategoryBarChart
            title="Statuts des demandes"
            subtitle={`Répartition sur ${activePeriod.label}`}
            items={requestStatusBreakdown}
            emptyText="Aucune demande sur cette période."
          />
        </div>
      </div>

      {/* Summary table */}
      <section className="rounded-2xl bg-[#141816] border border-[#222925] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2521] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-[#20D65A] shrink-0" />
            <h3 className="font-display font-semibold text-sm sm:text-base text-white truncate">
              Détail des demandes ({filteredRequests.length})
            </h3>
          </div>
          <span className="text-[11px] text-[#78827C] shrink-0">{activePeriod.label}</span>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#9BA59F]">
            Aucune demande enregistrée sur cette période.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-[#1E2521] text-[10px] uppercase tracking-wider text-[#78827C] bg-[#0F1311]">
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Projet</th>
                  <th className="px-4 py-3 font-semibold">Sous-type</th>
                  <th className="px-4 py-3 font-semibold">Client</th>
                  <th className="px-4 py-3 font-semibold">Budget</th>
                  <th className="px-4 py-3 font-semibold">Statut</th>
                  <th className="px-4 py-3 font-semibold">Validation</th>
                  <th className="px-4 py-3 font-semibold text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C231F] text-xs">
                {filteredRequests.map((req) => {
                  const st = getRequestStatusMeta(req.status);
                  return (
                    <tr key={req.id} className="hover:bg-[#181E1B] transition-colors">
                      <td className="px-4 py-3 font-mono text-[#9BA59F] whitespace-nowrap">
                        {req.code}
                      </td>
                      <td className="px-4 py-3 font-semibold text-white max-w-[200px] truncate">
                        {req.projectName}
                      </td>
                      <td className="px-4 py-3 text-[#9BA59F] whitespace-nowrap">
                        {req.projectSubtype ||
                          (req.type === 'application' ? 'Application' : 'Site web')}
                      </td>
                      <td className="px-4 py-3 text-[#C8D3CC] whitespace-nowrap">
                        {req.clientName}
                      </td>
                      <td className="px-4 py-3 text-[#20D65A] font-semibold tabular-nums whitespace-nowrap">
                        {req.budget}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${st.bgClass} ${st.textClass}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {req.clientValidation === 'approved' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#7EF0A2]">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            Validé
                          </span>
                        ) : req.clientValidation === 'changes_requested' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#FCD34D]">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            À ajuster
                          </span>
                        ) : (
                          <span className="text-[10px] text-[#78827C]">En attente</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-[#8E9892] tabular-nums whitespace-nowrap">
                        {formatFullDate(req.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
