import { useMemo } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Ban,
  Briefcase,
  Check,
  CheckCircle2,
  Clock,
  Folder,
  Inbox,
  KeyRound,
  LogOut,
  Settings,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  ActivityEvent,
  AuditLogEntry,
  ProjectItem,
  ProjectRequest,
  UserAccount,
} from '../../types';
import {
  formatCompactNumber,
  formatFullDate,
  formatMessageTime,
  formatRelativeDate,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { Avatar } from '../Avatar';
import { CategoryBarChart, TimeSeriesChart, type TimeSeriesPoint } from './AdminCharts';

interface AdminDashboardProps {
  users: UserAccount[];
  projects: ProjectItem[];
  requests: ProjectRequest[];
  activities: ActivityEvent[];
  auditLogs?: AuditLogEntry[];
  getLikesCount: (project: ProjectItem) => number;
  onOpenRequest: (request: ProjectRequest) => void;
  onGoToRequests: () => void;
  onGoToProjects: () => void;
  onGoToActivity: () => void;
}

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

function buildMonthlySeries(dates: string[], monthsCount = 6): TimeSeriesPoint[] {
  const now = new Date();
  const parsed = dates.map((d) => new Date(d)).filter((d) => !Number.isNaN(+d));
  const series: TimeSeriesPoint[] = [];
  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    series.push({
      label: start.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''),
      hint: start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
      value: parsed.filter((d) => d >= start && d < end).length,
    });
  }
  return series;
}

const CATEGORY_COLORS: Record<string, string> = {
  'E-commerce': '#20D65A',
  IA: '#38BDF8',
  Productivité: '#4ADE80',
  'Gestion PWA': '#FBBF24',
  Fintech: '#A78BFA',
  'Vitrine & Portfolio': '#F472B6',
};

export function AdminDashboard({
  users,
  projects,
  requests,
  activities,
  auditLogs = [],
  getLikesCount,
  onOpenRequest,
  onGoToRequests,
  onGoToProjects,
  onGoToActivity,
}: AdminDashboardProps) {
  const activeUsers = useMemo(() => users.filter((u) => !u.deletedAt), [users]);
  const clientUsers = useMemo(() => activeUsers.filter((u) => u.role === 'client'), [activeUsers]);
  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const weekAgo = Date.now() - 7 * 86400_000;
  const totalProjects = activeProjects.length;
  const inProgressProjects = activeProjects.filter((p) => p.status === 'in_progress').length;
  const completedProjects = activeProjects.filter((p) => p.status === 'completed').length;
  const cancelledProjects = activeProjects.filter((p) => p.status === 'cancelled').length;

  const totalRequests = requests.length;
  const pendingRequests = requests.filter(
    (r) => r.status === 'new' || r.status === 'reviewing',
  ).length;

  const totalUsers = activeUsers.length;
  const newUsers = clientUsers.filter((u) => +new Date(u.createdAt) >= weekAgo).length;
  const totalLikes = activeProjects.reduce((sum, p) => sum + getLikesCount(p), 0);

  const usersById = useMemo(() => {
    const map = new Map<string, UserAccount>();
    for (const u of users) map.set(u.id, u);
    return map;
  }, [users]);

  const requestsEvolution = useMemo(
    () => buildMonthlySeries(requests.map((r) => r.createdAt), 6),
    [requests],
  );

  const signupsEvolution = useMemo(
    () => buildMonthlySeries(clientUsers.map((u) => u.createdAt), 6),
    [clientUsers],
  );

  const projectsByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of activeProjects) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([label, count]) => ({
        label,
        count,
        color: CATEGORY_COLORS[label] ?? '#20D65A',
      }))
      .sort((a, b) => b.count - a.count);
  }, [activeProjects]);

  const latestRequests = [...requests]
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    .slice(0, 5);

  const recentFeed = useMemo(() => {
    if (auditLogs.length > 0) {
      return [...auditLogs]
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
        .slice(0, 6)
        .map((log) => ({
          id: log.id,
          kind: log.actionType.startsWith('project')
            ? ('publication' as const)
            : log.actionType.startsWith('user') || log.actionType === 'auth_login'
              ? ('registration' as const)
              : log.actionType === 'auth_logout'
                ? ('logout' as const)
                : log.actionType === 'password_change'
                  ? ('password' as const)
                  : log.actionType === 'settings_update'
                    ? ('settings' as const)
                    : ('request' as const),
          title: log.actorName,
          detail: log.description,
          createdAt: log.createdAt,
        }));
    }
    return [...activities]
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
      .slice(0, 6)
      .map((act) => ({
        id: act.id,
        kind: act.type as 'registration' | 'request' | 'publication' | 'logout' | 'password' | 'settings',
        title: act.title,
        detail: act.detail,
        createdAt: act.createdAt,
      }));
  }, [auditLogs, activities]);

  const kpis = [
    { label: 'Total projets', value: totalProjects, hint: `${formatCompactNumber(totalLikes)} likes cumulés`, icon: Folder, accent: 'text-[#20D65A]' },
    { label: 'Projets en cours', value: inProgressProjects, hint: 'Réalisations actives', icon: Clock, accent: 'text-[#FBBF24]' },
    { label: 'Projets terminés', value: completedProjects, hint: 'Livrés / achevés', icon: CheckCircle2, accent: 'text-[#4ADE80]' },
    { label: 'Projets annulés', value: cancelledProjects, hint: 'Hors production', icon: Ban, accent: 'text-[#F87171]' },
    { label: 'Total demandes', value: totalRequests, hint: 'Briefs enregistrés', icon: Inbox, accent: 'text-[#20D65A]' },
    { label: 'Demandes en attente', value: pendingRequests, hint: 'Nouvelles ou en étude', icon: Clock, accent: 'text-[#FBBF24]' },
    { label: 'Total utilisateurs', value: totalUsers, hint: 'Comptes actifs (hors supprimés)', icon: Users, accent: 'text-[#38BDF8]' },
    { label: 'Nouveaux utilisateurs', value: newUsers, hint: 'Inscrits ces 7 derniers jours', icon: UserPlus, accent: 'text-[#20D65A]' },
  ];

  return (
    <div className="space-y-6 animate-ky-in">
      {/* 8 Complete Real KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-[#9BA59F]">
                <span className="text-[11px] sm:text-xs font-medium truncate">{kpi.label}</span>
                <Icon className={`w-4 h-4 shrink-0 ${kpi.accent}`} />
              </div>
              <div className="font-display font-bold text-2xl sm:text-3xl text-white tabular-nums">
                {kpi.value}
              </div>
              <p className="text-[11px] text-[#6E7872] truncate">{kpi.hint}</p>
            </div>
          );
        })}
      </div>

      {/* Real Evolution & Distribution Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
        <div className="xl:col-span-4 min-w-0">
          <TimeSeriesChart
            title="Évolution des demandes"
            subtitle="6 derniers mois"
            data={requestsEvolution}
            accentColor="#20D65A"
            unitLabel="demande(s)"
          />
        </div>
        <div className="xl:col-span-4 min-w-0">
          <TimeSeriesChart
            title="Évolution des inscriptions"
            subtitle="Nouveaux comptes clients (6 mois)"
            data={signupsEvolution}
            accentColor="#38BDF8"
            unitLabel="compte(s)"
          />
        </div>
        <div className="xl:col-span-4 min-w-0">
          <CategoryBarChart
            title="Projets par catégorie"
            subtitle="Répartition des projets actifs"
            items={projectsByCategory}
            emptyText="Aucun projet actif."
          />
        </div>
      </div>

      {/* Latest Requests & Recent Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
        <section className="xl:col-span-7 rounded-2xl bg-[#141816] border border-[#222925] overflow-hidden min-w-0">
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#1E2521] flex items-center justify-between gap-2">
            <h2 className="font-display font-semibold text-base text-white">Dernières demandes</h2>
            <button
              type="button"
              onClick={onGoToRequests}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#20D65A] hover:underline"
            >
              Voir tout
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {latestRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#9BA59F]">
              Aucune demande enregistrée.
            </div>
          ) : (
            <div className="divide-y divide-[#1D2420]">
              {latestRequests.map((req) => {
                const st = getRequestStatusMeta(req.status);
                const client = usersById.get(req.clientId);
                return (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => onOpenRequest(req)}
                    className="w-full px-4 sm:px-5 py-3.5 flex items-center gap-3 sm:gap-3.5 hover:bg-[#191F1C] transition-colors text-left"
                  >
                    <Avatar
                      initials={client?.avatarInitials ?? getFallbackInitials(req.clientName)}
                      color={client?.avatarColor ?? '#166534'}
                      avatarUrl={client?.avatarUrl}
                      name={client?.name ?? req.clientName}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {req.projectName}
                        </p>
                        <span className="hidden sm:inline text-[10px] font-mono text-[#6E7872] shrink-0">
                          {req.code}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-[#9BA59F] truncate mt-0.5">
                        <span className="truncate">{client?.name ?? req.clientName}</span>
                        {client?.verified && (
                          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                          </span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="truncate">
                          {req.projectSubtype ||
                            (req.type === 'application' ? 'Application' : 'Site web')}
                        </span>
                        <span aria-hidden="true" className="hidden sm:inline">·</span>
                        <span className="hidden sm:inline truncate tabular-nums">
                          {formatFullDate(req.createdAt)} à {formatMessageTime(req.createdAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <p className="text-[11px] font-semibold text-[#20D65A] tabular-nums truncate">
                          {req.budget}
                        </p>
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
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0 whitespace-nowrap ${st.bgClass} ${st.textClass}`}
                    >
                      {st.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="xl:col-span-5 rounded-2xl bg-[#141816] border border-[#222925] overflow-hidden flex flex-col min-w-0">
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#1E2521] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="w-4 h-4 text-[#20D65A] shrink-0" />
              <h2 className="font-display font-semibold text-base text-white truncate">
                Activités récentes
              </h2>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onGoToProjects}
                className="text-xs text-[#9BA59F] hover:text-white hidden sm:inline"
              >
                Projets
              </button>
              <button
                type="button"
                onClick={onGoToActivity}
                className="text-xs font-medium text-[#20D65A] hover:underline"
              >
                Journal
              </button>
            </div>
          </div>
          <div className="p-4 space-y-3 flex-1">
            {recentFeed.length === 0 ? (
              <p className="text-sm text-[#9BA59F] text-center py-6">Aucune activité récente.</p>
            ) : (
              recentFeed.map((act) => {
                const Icon =
                  act.kind === 'registration'
                    ? UserPlus
                    : act.kind === 'publication'
                      ? Briefcase
                      : act.kind === 'logout'
                        ? LogOut
                        : act.kind === 'password'
                          ? KeyRound
                          : act.kind === 'settings'
                            ? Settings
                            : Inbox;
                return (
                  <div
                    key={act.id}
                    className="flex items-start gap-3 p-2.5 rounded-xl bg-[#0D110F] border border-[#1C231F]"
                  >
                    <div className="w-8 h-8 rounded-lg bg-[#102917] border border-[#1E4C2D] flex items-center justify-center text-[#20D65A] shrink-0 mt-0.5">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-white truncate">{act.title}</p>
                        <span className="text-[10px] text-[#6E7872] shrink-0 tabular-nums">
                          {formatRelativeDate(act.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[#9BA59F] truncate mt-0.5">{act.detail}</p>
                      <p className="text-[10px] text-[#6E7872] mt-0.5 tabular-nums">
                        {formatFullDate(act.createdAt)} · {formatMessageTime(act.createdAt)}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
