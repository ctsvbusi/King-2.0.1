import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Users,
} from 'lucide-react';
import {
  createSecurityBlock,
  fetchSecurityOverview,
  liftSecurityBlock,
  revokeAllUserSessions,
  revokeSecuritySession,
  type SecurityOverviewPayload,
} from '../../utils/buildApi';

interface AdminSecurityPanelProps {
  onToast: (msg: string) => void;
}

type SecuritySubTab = 'overview' | 'events' | 'sessions' | 'blocks';

const RISK_STYLES: Record<string, string> = {
  low: 'bg-[#10261A] text-[#6EE7B7] border-[#1F4A32]',
  medium: 'bg-[#2A2210] text-[#FCD34D] border-[#4A3B18]',
  high: 'bg-[#2E1A12] text-[#FDBA74] border-[#59301E]',
  critical: 'bg-[#2A1515] text-[#FCA5A5] border-[#542424]',
};

const DECISION_LABELS: Record<string, string> = {
  allowed: 'Autorisé',
  observed: 'Observé',
  delayed: 'Temporisé',
  challenged: 'Vérification requise',
  denied: 'Refusé',
  temp_blocked: 'Blocage temp.',
  banned: 'Banni',
};

export function AdminSecurityPanel({ onToast }: AdminSecurityPanelProps) {
  const [data, setData] = useState<SecurityOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<SecuritySubTab>('overview');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchSecurityOverview();
      setData(payload);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Authentification administrateur serveur requise pour consulter les journaux.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRevokeSession = async (sessionId: string) => {
    setBusyId(sessionId);
    try {
      await revokeSecuritySession(sessionId);
      onToast('Session révoquée côté serveur.');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Révocation impossible.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeUserAll = async (userId: string) => {
    setBusyId(userId);
    try {
      const count = await revokeAllUserSessions(userId);
      onToast(`${count} session(s) révoquée(s).`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Révocation impossible.');
    } finally {
      setBusyId(null);
    }
  };

  const handleLiftBlock = async (blockId: string) => {
    setBusyId(blockId);
    try {
      await liftSecurityBlock(blockId);
      onToast('Blocage levé.');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Impossible de lever ce blocage.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSuspendUser = async (userId: string, label: string) => {
    setBusyId(userId);
    try {
      await createSecurityBlock({
        entityType: 'user',
        target: userId,
        targetLabel: label,
        reason: 'Suspension temporaire depuis le centre de sécurité.',
        permanent: false,
        durationMinutes: 60,
      });
      onToast(`Compte ${label} suspendu temporairement (60 min).`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="rounded-2xl bg-[#111613] border border-[#222B26] p-8 text-center text-sm text-[#9BA59F]">
        Chargement du centre de sécurité…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-[#1D1313] border border-[#4A2222] p-6 space-y-3">
        <div className="flex items-center gap-2.5 text-[#FCA5A5]">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <h2 className="font-display font-semibold text-base">Accès au centre de sécurité refusé</h2>
        </div>
        <p className="text-xs text-[#E5B8B8] leading-relaxed">
          {error || 'Reconnectez-vous avec un compte administrateur vérifié par le serveur.'}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#20D65A] text-[#080A09] text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Réessayer
        </button>
      </div>
    );
  }

  const { integrations, summary, events, sessions, blocks, accounts } = data;

  return (
    <div className="space-y-5 animate-ky-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-xl text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#20D65A]" />
            Sécurité &amp; surveillance
          </h2>
          <p className="text-xs text-[#9BA59F] mt-0.5">
            Données réelles du serveur Express · zéro secret journalisé · blocages appliqués aux API.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#141816] border border-[#26302B] hover:border-[#20D65A] text-xs font-medium text-white transition-colors self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label="Événements enregistrés" value={summary.totalEvents} />
        <KpiCard
          label="Risque élevé / critique"
          value={summary.highRiskEvents}
          accent={summary.highRiskEvents > 0 ? 'warn' : 'ok'}
        />
        <KpiCard
          label="Déclenchements honeypot"
          value={summary.honeypotHits}
          accent={summary.honeypotHits > 0 ? 'warn' : 'neutral'}
        />
        <KpiCard label="Sessions actives" value={summary.activeSessions} accent="ok" />
      </div>

      {/* Sub Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#101512] border border-[#1E2622] w-fit">
        {(
          [
            { id: 'overview', label: 'État & intégrations' },
            { id: 'events', label: `Journal (${events.length})` },
            { id: 'sessions', label: `Sessions (${sessions.length})` },
            { id: 'blocks', label: `Blocages (${blocks.filter((b) => b.status === 'active').length})` },
          ] as { id: SecuritySubTab; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === item.id
                ? 'bg-[#20D65A] text-[#080A09]'
                : 'text-[#9BA59F] hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#111613] border border-[#222B26] p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#20D65A]" />
              Intégrations configurées
            </h3>
            <div className="space-y-2 text-xs">
              <StatusRow
                label="Supabase Auth (vérification serveur officielle)"
                configured={integrations.supabaseAuth.configured}
                note={
                  integrations.supabaseAuth.configured
                    ? 'Actif côté serveur (getUser)'
                    : 'Définir SUPABASE_URL et SUPABASE_ANON_KEY'
                }
              />
              <StatusRow
                label="Supabase PostgreSQL & Storage (serveur)"
                configured={integrations.supabase.configured}
                note={
                  integrations.supabase.configured
                    ? 'Connecté côté serveur'
                    : 'Définir SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY'
                }
              />
              <StatusRow
                label="Mot de passe admin via variable serveur"
                configured={integrations.envAdminPasswordSet}
                note={
                  integrations.envAdminPasswordSet
                    ? 'ADMIN_PASSWORD actif'
                    : 'Recommandé en production'
                }
              />
              <StatusRow
                label="Comptes démo locaux"
                configured={!integrations.demoAuthEnabled}
                note={
                  integrations.demoAuthEnabled
                    ? 'Actifs (mode prévisualisation uniquement)'
                    : 'Désactivés'
                }
              />
            </div>
          </div>

          <div className="rounded-2xl bg-[#111613] border border-[#222B26] p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#20D65A]" />
              Comptes suivis ({accounts.length})
            </h3>
            <div className="divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
              {accounts.map((acc) => (
                <div key={acc.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {acc.name}{' '}
                      <span className="text-[10px] font-mono text-[#7D8882]">({acc.role})</span>
                    </p>
                    <p className="text-[11px] text-[#7D8882] truncate">{acc.email}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === acc.id}
                      onClick={() => void handleRevokeUserAll(acc.id)}
                      className="px-2 py-1 rounded-lg bg-[#1A201D] border border-[#2A352F] text-[11px] text-[#C8D3CC] hover:text-white"
                      title="Révoquer toutes les sessions de ce compte"
                    >
                      Révoquer
                    </button>
                    {acc.role !== 'admin' && acc.status === 'active' && (
                      <button
                        type="button"
                        disabled={busyId === acc.id}
                        onClick={() => void handleSuspendUser(acc.id, acc.name)}
                        className="px-2 py-1 rounded-lg bg-[#2A1815] border border-[#542822] text-[11px] text-[#FCA5A5]"
                      >
                        Suspendre
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'events' && (
        <div className="rounded-2xl bg-[#111613] border border-[#222B26] overflow-hidden">
          {events.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#9BA59F]">
              Aucun événement de sécurité enregistré pour le moment.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#0D120F] text-[#7D8882] border-b border-white/[0.06]">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Risque</th>
                    <th className="py-2.5 px-3 font-medium">Décision</th>
                    <th className="py-2.5 px-3 font-medium">Endpoint / Motif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#9BA59F] whitespace-nowrap">
                        {new Date(ev.ts).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3 text-white font-mono text-[11px] whitespace-nowrap">
                        {ev.eventType}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-semibold ${RISK_STYLES[ev.riskLevel] || RISK_STYLES.low}`}
                        >
                          {ev.riskLevel} ({ev.riskScore})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[#C8D3CC] whitespace-nowrap">
                        {DECISION_LABELS[ev.decision] || ev.decision}
                      </td>
                      <td className="py-2.5 px-3 text-[#9BA59F] max-w-md">
                        <span className="font-mono text-[10px] text-[#6EE7B7] mr-1.5">
                          {ev.method} {ev.endpoint}
                        </span>
                        <span>{ev.reason}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'sessions' && (
        <div className="rounded-2xl bg-[#111613] border border-[#222B26] divide-y divide-white/[0.06]">
          {sessions.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#9BA59F]">Aucune session enregistrée.</p>
          ) : (
            sessions.map((s) => {
              const expired = new Date(s.expiresAt).getTime() <= Date.now();
              const active = !s.revokedAt && !expired;
              return (
                <div
                  key={s.id}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Lock className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      <span className="truncate font-mono">{s.id}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] ${
                          active
                            ? 'bg-[#10261A] text-[#6EE7B7]'
                            : 'bg-[#251A1A] text-[#FCA5A5]'
                        }`}
                      >
                        {s.revokedAt ? 'Révoquée' : expired ? 'Expirée' : 'Active'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#9BA59F]">
                      Utilisateur: <span className="font-mono">{s.userId}</span> ({s.role}) · IP:{' '}
                      <span className="font-mono">{s.ipMasked}</span>
                    </p>
                    <p className="text-[11px] text-[#6E7872] truncate">{s.userAgent}</p>
                  </div>
                  {active && (
                    <button
                      type="button"
                      disabled={busyId === s.id}
                      onClick={() => void handleRevokeSession(s.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#2A1515] border border-[#4A2222] text-xs font-medium text-[#FCA5A5] hover:bg-[#3A1B1B] shrink-0 self-start sm:self-auto"
                    >
                      Révoquer
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'blocks' && (
        <div className="rounded-2xl bg-[#111613] border border-[#222B26] divide-y divide-white/[0.06]">
          {blocks.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#9BA59F]">Aucun blocage actif ou archivé.</p>
          ) : (
            blocks.map((b) => (
              <div
                key={b.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Ban className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                    <span>{b.targetLabel}</span>
                    <span className="text-[10px] font-mono text-[#7D8882]">
                      ({b.entityType} · {b.permanent ? 'permanent' : 'temporaire'} · {b.status})
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9BA59F]">{b.reason}</p>
                  {b.appealNote && (
                    <p className="text-[10px] text-[#6E7872]">{b.appealNote}</p>
                  )}
                </div>
                {b.status === 'active' && (
                  <button
                    type="button"
                    disabled={busyId === b.id}
                    onClick={() => void handleLiftBlock(b.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10261A] border border-[#1F4A32] text-xs font-medium text-[#6EE7B7] hover:bg-[#173624] shrink-0 self-start sm:self-auto"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Lever le blocage
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  accent = 'neutral',
}: {
  label: string;
  value: number;
  accent?: 'ok' | 'warn' | 'neutral';
}) {
  const color =
    accent === 'ok' ? 'text-[#20D65A]' : accent === 'warn' ? 'text-[#FCD34D]' : 'text-white';
  return (
    <div className="rounded-2xl bg-[#111613] border border-[#222B26] p-4 space-y-1">
      <p className="text-[11px] text-[#7D8882]">{label}</p>
      <p className={`font-display font-bold text-2xl tabular-nums ${color}`}>{value}</p>
    </div>
  );
}

function StatusRow({
  label,
  configured,
  note,
}: {
  label: string;
  configured: boolean;
  note: string;
}) {
  return (
    <div className="flex items-start justify-between gap-2 py-1.5 border-b border-white/[0.04] last:border-b-0">
      <span className="text-[#C8D3CC] flex items-center gap-1.5">
        {configured ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5 text-[#FCD34D] shrink-0" />
        )}
        {label}
      </span>
      <span className="text-[11px] text-[#7D8882] text-right shrink-0">{note}</span>
    </div>
  );
}
