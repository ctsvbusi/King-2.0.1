import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Folder,
  Inbox,
  KeyRound,
  LogIn,
  Search,
  Settings,
  UserCog,
  XCircle,
} from 'lucide-react';
import type { AuditActionType, AuditLogEntry } from '../../types';
import { formatFullDate, formatMessageTime, formatRelativeDate } from '../../utils/formatters';

interface AdminActivityLogProps {
  logs: AuditLogEntry[];
}

type ActionGroup = 'all' | 'auth' | 'projects' | 'requests' | 'users' | 'settings';
type LogPeriod = 'all' | '24h' | '7d' | '30d';

function getActionMeta(actionType: AuditActionType): {
  label: string;
  group: Exclude<ActionGroup, 'all'>;
  icon: typeof Activity;
  badgeClass: string;
} {
  switch (actionType) {
    case 'auth_login':
      return {
        label: 'Connexion',
        group: 'auth',
        icon: LogIn,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#4ADE80]',
      };
    case 'auth_logout':
      return {
        label: 'Déconnexion',
        group: 'auth',
        icon: LogIn,
        badgeClass: 'bg-[#19201C] border-[#2C3731] text-[#C8D3CC]',
      };
    case 'password_change':
      return {
        label: 'Mot de passe',
        group: 'auth',
        icon: KeyRound,
        badgeClass: 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]',
      };
    case 'project_create':
      return {
        label: 'Projet créé',
        group: 'projects',
        icon: Folder,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#20D65A]',
      };
    case 'project_update':
      return {
        label: 'Projet modifié',
        group: 'projects',
        icon: Folder,
        badgeClass: 'bg-[#13222A] border-[#1F4052] text-[#38BDF8]',
      };
    case 'project_publish':
      return {
        label: 'Publication',
        group: 'projects',
        icon: Folder,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#4ADE80]',
      };
    case 'project_archive':
      return {
        label: 'Archivage projet',
        group: 'projects',
        icon: Folder,
        badgeClass: 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]',
      };
    case 'project_delete':
      return {
        label: 'Projet supprimé',
        group: 'projects',
        icon: Folder,
        badgeClass: 'bg-[#2A1515] border-[#4A2222] text-[#F87171]',
      };
    case 'request_create':
      return {
        label: 'Nouvelle demande',
        group: 'requests',
        icon: Inbox,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#20D65A]',
      };
    case 'request_update':
      return {
        label: 'Demande modifiée',
        group: 'requests',
        icon: Inbox,
        badgeClass: 'bg-[#13222A] border-[#1F4052] text-[#38BDF8]',
      };
    case 'request_accept':
      return {
        label: 'Demande acceptée',
        group: 'requests',
        icon: Inbox,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#4ADE80]',
      };
    case 'request_reject':
      return {
        label: 'Demande refusée',
        group: 'requests',
        icon: Inbox,
        badgeClass: 'bg-[#2A1515] border-[#4A2222] text-[#F87171]',
      };
    case 'request_archive':
      return {
        label: 'Archivage demande',
        group: 'requests',
        icon: Inbox,
        badgeClass: 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]',
      };
    case 'user_suspend':
      return {
        label: 'Compte suspendu',
        group: 'users',
        icon: UserCog,
        badgeClass: 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]',
      };
    case 'user_restore':
      return {
        label: 'Compte restauré',
        group: 'users',
        icon: UserCog,
        badgeClass: 'bg-[#102917] border-[#1F5530] text-[#4ADE80]',
      };
    case 'user_update':
      return {
        label: 'Profil mis à jour',
        group: 'users',
        icon: UserCog,
        badgeClass: 'bg-[#13222A] border-[#1F4052] text-[#38BDF8]',
      };
    case 'user_delete':
      return {
        label: 'Compte supprimé',
        group: 'users',
        icon: UserCog,
        badgeClass: 'bg-[#2A1515] border-[#4A2222] text-[#F87171]',
      };
    case 'settings_update':
      return {
        label: 'Paramètres',
        group: 'settings',
        icon: Settings,
        badgeClass: 'bg-[#19201C] border-[#2C3731] text-[#DCE3DF]',
      };
  }
}

const GROUP_OPTIONS: { id: ActionGroup; label: string }[] = [
  { id: 'all', label: 'Toutes' },
  { id: 'auth', label: 'Accès' },
  { id: 'projects', label: 'Projets' },
  { id: 'requests', label: 'Demandes' },
  { id: 'users', label: 'Utilisateurs' },
  { id: 'settings', label: 'Paramètres' },
];

export function AdminActivityLog({ logs }: AdminActivityLogProps) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<ActionGroup>('all');
  const [period, setPeriod] = useState<LogPeriod>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const cutoff =
      period === '24h'
        ? now - 86400_000
        : period === '7d'
          ? now - 7 * 86400_000
          : period === '30d'
            ? now - 30 * 86400_000
            : 0;

    return [...logs]
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
      .filter((entry) => {
        if (cutoff && +new Date(entry.createdAt) < cutoff) return false;
        const meta = getActionMeta(entry.actionType);
        if (group !== 'all' && meta.group !== group) return false;
        if (
          q &&
          !`${entry.actorName} ${entry.description} ${entry.targetName ?? ''} ${meta.label}`
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [logs, search, group, period]);

  return (
    <div className="space-y-5 animate-ky-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="font-display font-bold text-xl text-white">Journal d’activité</h2>
          <p className="text-xs text-[#9BA59F] mt-0.5">
            Traçabilité réelle des actions effectuées dans cette session navigateur (stockage local).
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#141816] border border-[#222925] text-xs font-mono text-[#C8D3CC] tabular-nums self-start sm:self-auto">
          <Activity className="w-3.5 h-3.5 text-[#20D65A]" />
          {filtered.length} entrée{filtered.length > 1 ? 's' : ''}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row gap-2.5 sm:gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#78827C] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un utilisateur, un projet ou une action..."
            className="w-full rounded-xl bg-[#141816] border border-[#242D28] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
          />
        </div>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value as LogPeriod)}
          className="rounded-xl bg-[#141816] border border-[#242D28] px-3 py-2.5 text-sm text-white focus:border-[#20D65A] outline-none shrink-0"
        >
          <option value="all">Toute la période</option>
          <option value="24h">Dernières 24 h</option>
          <option value="7d">7 derniers jours</option>
          <option value="30d">30 derniers jours</option>
        </select>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {GROUP_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setGroup(opt.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
              group === opt.id
                ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Table / Cards */}
      <div className="rounded-2xl bg-[#141816] border border-[#222925] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Activity className="w-7 h-7 text-[#6E7872] mx-auto" />
            <p className="text-sm text-[#9BA59F]">Aucune entrée enregistrée pour ces critères.</p>
            <p className="text-xs text-[#6E7872]">
              Les actions effectuées dès maintenant (connexions, modifications, statuts, suppressions) apparaîtront ici automatiquement.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2521] bg-[#0F1311] text-[10px] uppercase tracking-wider text-[#78827C]">
                    <th className="px-4 py-3 font-semibold">Action</th>
                    <th className="px-4 py-3 font-semibold">Acteur</th>
                    <th className="px-4 py-3 font-semibold">Détail</th>
                    <th className="px-4 py-3 font-semibold">Date & heure</th>
                    <th className="px-4 py-3 font-semibold text-right">Résultat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C231F] text-xs">
                  {filtered.map((entry) => {
                    const meta = getActionMeta(entry.actionType);
                    const Icon = meta.icon;
                    return (
                      <tr key={entry.id} className="hover:bg-[#181E1B] transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold border ${meta.badgeClass}`}
                          >
                            <Icon className="w-3 h-3 shrink-0" />
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-semibold text-white">{entry.actorName}</p>
                          <p className="text-[10px] text-[#78827C] uppercase">
                            {entry.actorRole === 'admin' ? 'Admin' : 'Client'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-[#C8D3CC] max-w-[340px]">
                          <p className="truncate">{entry.description}</p>
                        </td>
                        <td className="px-4 py-3 text-[#8E9892] tabular-nums whitespace-nowrap">
                          {formatFullDate(entry.createdAt)} · {formatMessageTime(entry.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {entry.result === 'success' ? (
                            <span className="inline-flex items-center gap-1 text-[#4ADE80] font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Succès
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#F87171] font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              Erreur
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#1C231F]">
              {filtered.map((entry) => {
                const meta = getActionMeta(entry.actionType);
                const Icon = meta.icon;
                return (
                  <div key={entry.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${meta.badgeClass}`}
                      >
                        <Icon className="w-3 h-3 shrink-0" />
                        {meta.label}
                      </span>
                      <span className="text-[10px] text-[#78827C] tabular-nums">
                        {formatRelativeDate(entry.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#E4ECE6] leading-relaxed">{entry.description}</p>
                    <div className="flex items-center justify-between text-[11px] text-[#78827C] tabular-nums">
                      <span>
                        {entry.actorName} ({entry.actorRole === 'admin' ? 'Admin' : 'Client'})
                      </span>
                      <span>
                        {formatFullDate(entry.createdAt)} · {formatMessageTime(entry.createdAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
