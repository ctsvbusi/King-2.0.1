/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminActivityLog } from './components/admin/AdminActivityLog';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { AdminDiscussions } from './components/admin/AdminDiscussions';
import { AdminLayout } from './components/admin/AdminLayout';
import { AdminNotifications } from './components/admin/AdminNotifications';
import { AdminProjects } from './components/admin/AdminProjects';
import { AdminReports } from './components/admin/AdminReports';
import { AdminRequests } from './components/admin/AdminRequests';
import { AdminSecurityPanel } from './components/admin/AdminSecurityPanel';
import { AdminSettings } from './components/admin/AdminSettings';
import { AdminUsers } from './components/admin/AdminUsers';
import { AuthScreen } from './components/AuthScreen';
import { DiscussionsView } from './components/client/DiscussionsView';
import { ExploreView } from './components/client/ExploreView';
import { HomeFeedView } from './components/client/HomeFeedView';
import { NewProjectWizard } from './components/client/NewProjectWizard';
import { NotificationsDrawer } from './components/client/NotificationsDrawer';
import { ProfileView } from './components/client/ProfileView';
import { InteractiveDemoModal } from './components/InteractiveDemoModal';
import { IOSInstallGuideModal, PWAInstallBanner } from './components/PWAInstallPrompt';
import { PWAUpdateBanner } from './components/PWAUpdateBanner';
import { ProjectDetailModal, type ProjectDetailTab } from './components/ProjectDetailModal';
import {
  ForbiddenState,
  MaintenanceState,
  ModuleErrorBoundary,
  NotFoundState,
  OfflineState,
} from './components/states';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { usePlatformStore } from './hooks/usePlatformStore';
import { usePWAInstall } from './hooks/usePWAInstall';
import { subscribeSupabaseAuthChanges } from './utils/supabaseClient';
import type {
  AdminTab,
  ClientTab,
  NotificationItem,
  ProjectItem,
  ProjectType,
} from './types';

const KNOWN_CLIENT_PATHS: Record<string, ClientTab> = {
  '/': 'accueil',
  '/accueil': 'accueil',
  '/explorer': 'explorer',
  '/projet': 'projet',
  '/discussions': 'discussions',
  '/profil': 'profil',
};

const MODULE_LABELS: Record<ClientTab, string> = {
  accueil: 'Accueil',
  explorer: 'Explorer',
  projet: 'Projet',
  discussions: 'Discussions',
  profil: 'Profil',
};

function normalizePath(raw: string): string {
  const cleaned = raw.replace(/\/+$/, '');
  return cleaned === '' ? '/' : cleaned;
}

export default function App() {
  const store = usePlatformStore();
  const pwa = usePWAInstall();
  const { db, currentUser } = store;

  const [space, setSpace] = useState<'client' | 'admin'>(() =>
    typeof window !== 'undefined' && normalizePath(window.location.pathname) === '/admin'
      ? 'admin'
      : 'client',
  );
  const [clientTab, setClientTab] = useState<ClientTab>(() => {
    if (typeof window === 'undefined') return 'accueil';
    return KNOWN_CLIENT_PATHS[normalizePath(window.location.pathname)] ?? 'accueil';
  });
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : normalizePath(window.location.pathname),
  );
  const [adminTab, setAdminTab] = useState<AdminTab>('projects');

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMessage, setAuthMessage] = useState<string | undefined>(undefined);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);

  const [detailState, setDetailState] = useState<{
    project: ProjectItem | null;
    tab: ProjectDetailTab;
  }>({ project: null, tab: 'description' });
  const [demoProject, setDemoProject] = useState<ProjectItem | null>(null);

  const [wizardDraft, setWizardDraft] = useState<
    | {
        type?: ProjectType;
        projectName?: string;
        description?: string;
        referenceProject?: ProjectItem;
      }
    | undefined
  >(undefined);
  const [wizardKey, setWizardKey] = useState(0);

  const [adminSelectedRequestId, setAdminSelectedRequestId] = useState<string | null>(null);
  const [adminSelectedConvId, setAdminSelectedConvId] = useState<string | null>(null);
  const [adminSelectedUserId, setAdminSelectedUserId] = useState<string | null>(null);
  const [adminInitialProjectEditor, setAdminInitialProjectEditor] = useState<{
    projectId: string;
    tab?: 'description' | 'code' | 'publication' | 'import';
    nonce: number;
  } | null>(null);
  const [homeTargetProject, setHomeTargetProject] = useState<{
    id: string;
    nonce: number;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const handleReconnectResync = useCallback(() => {
    void store.syncSharedProjectsFromServer();
  }, [store.syncSharedProjectsFromServer]);

  const network = useNetworkStatus(handleReconnectResync);

  const navigateClientTab = useCallback((tab: ClientTab) => {
    setSpace('client');
    setClientTab(tab);
    const nextPath = tab === 'accueil' ? '/' : `/${tab}`;
    setCurrentPath(nextPath);
    if (typeof window !== 'undefined' && normalizePath(window.location.pathname) !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
  }, []);

  const goHome = useCallback(() => {
    navigateClientTab('accueil');
  }, [navigateClientTab]);

  // Listen to browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      const p = normalizePath(window.location.pathname);
      setCurrentPath(p);
      if (p === '/admin') {
        setSpace('admin');
      } else if (KNOWN_CLIENT_PATHS[p]) {
        setSpace('client');
        setClientTab(KNOWN_CLIENT_PATHS[p]);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Open auth screen automatically when returning from a Supabase password recovery email link
  useEffect(() => {
    const unsubscribe = subscribeSupabaseAuthChanges((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMessage('Définissez votre nouveau mot de passe sécurisé.');
        setAuthModalOpen(true);
      }
    });
    return unsubscribe;
  }, []);

  // Automatically redirect to /admin on a fresh sign-in into a server-verified admin account
  // (covers Google OAuth / Supabase callback as well as password login) without trapping
  // an already signed-in admin who navigates back to the client view.
  const prevAuthUserIdRef = useRef<string | null>(null);
  const authInitializedRef = useRef(false);
  useEffect(() => {
    const nextId = currentUser?.id ?? null;
    if (!authInitializedRef.current) {
      authInitializedRef.current = true;
      prevAuthUserIdRef.current = nextId;
      return;
    }
    const prevId = prevAuthUserIdRef.current;
    prevAuthUserIdRef.current = nextId;
    if (!prevId && nextId && currentUser?.role === 'admin' && space !== 'admin') {
      setSpace('admin');
      setCurrentPath('/admin');
      if (typeof window !== 'undefined' && normalizePath(window.location.pathname) !== '/admin') {
        window.history.pushState({}, '', '/admin');
      }
      setAdminTab('projects');
    }
  }, [currentUser?.id, currentUser?.role, space]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Sync dynamic accent CSS variable from settings
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--color-ky-emerald',
      db.settings.accentColor || '#20D65A',
    );
  }, [db.settings.accentColor]);

  const openAuth = (message?: string, initialMode: 'login' | 'register' = 'login') => {
    setAuthMessage(message);
    setAuthInitialMode(initialMode);
    setAuthModalOpen(true);
  };

  const handleToggleLike = (projectId: string) => {
    if (!currentUser) {
      openAuth('Connectez-vous pour aimer ce projet et le retrouver dans votre profil.');
      return;
    }
    const res = store.toggleLike(projectId);
    if (!res.ok) {
      showToast(res.error || 'Action impossible.');
      return;
    }
    showToast(res.data ? 'Projet ajouté à vos likes.' : 'Like retiré.');
  };

  const handleRequestSimilar = (project: ProjectItem) => {
    setDetailState({ project: null, tab: 'description' });
    setDemoProject(null);
    setWizardDraft({
      type: project.type,
      projectName: `${project.title} — Version personnalisée`,
      description: `Je souhaite un projet similaire à « ${project.title} » adapté à mon activité.`,
      referenceProject: project,
    });
    setWizardKey((k) => k + 1);
    setSpace('client');
    setClientTab('projet');
  };

  const handleOpenNewProject = () => {
    setWizardDraft(undefined);
    setWizardKey((k) => k + 1);
    setSpace('client');
    setClientTab('projet');
  };

  const handleOpenProjectInHome = (project: ProjectItem) => {
    setHomeTargetProject({ id: project.id, nonce: Date.now() });
    setSpace('client');
    setClientTab('accueil');
  };

  const handleOpenClientDemo = (project: ProjectItem) => {
    if (currentUser?.role === 'admin') {
      setDemoProject(project);
      return;
    }
    const mode = project.demoAccessMode ?? 'everyone';
    if (mode === 'everyone') {
      setDemoProject(project);
      return;
    }
    if (!currentUser) {
      openAuth('Connectez-vous pour tester cette démonstration.');
      return;
    }
    if (mode === 'authenticated') {
      setDemoProject(project);
      return;
    }
    if (mode === 'request_owner') {
      if (project.linkedClientId && currentUser.id === project.linkedClientId) {
        setDemoProject(project);
      } else {
        showToast('Ce test est réservé au client associé à ce projet.');
      }
      return;
    }
    if (mode === 'selected_users') {
      if ((project.allowedDemoUserIds ?? []).includes(currentUser.id)) {
        setDemoProject(project);
      } else {
        showToast('Vous n’êtes pas autorisé à tester cette démonstration.');
      }
    }
  };

  const clientNotifications = currentUser
    ? db.notifications.filter((n) => n.recipientId === currentUser.id)
    : [];
  const clientUnreadNotifs = clientNotifications.filter((n) => !n.read).length;

  const clientUnreadMessages = currentUser
    ? db.conversations
        .filter((c) => c.clientId === currentUser.id)
        .reduce((sum, c) => sum + c.unreadByClient, 0)
    : 0;

  const adminNotifications = db.notifications.filter((n) => n.recipientId === 'admin');
  const adminUnreadNotifs = adminNotifications.filter((n) => !n.archived && !n.read).length;
  const adminUnreadMessages = db.conversations
    .filter((c) => !c.archived)
    .reduce((sum, c) => sum + c.unreadByAdmin, 0);
  const newRequestsCount = db.requests.filter((r) => !r.archived && r.status === 'new').length;

  const myLikedProjectIds = currentUser
    ? db.likes.filter((l) => l.userId === currentUser.id).map((l) => l.projectId)
    : [];

  const handleClientNotifNavigate = (item: NotificationItem) => {
    if (item.targetSection === 'discussions') setClientTab('discussions');
    else setClientTab('profil');
  };

  const handleAdminNotifNavigate = (item: NotificationItem) => {
    if (item.targetSection === 'requests') {
      setAdminSelectedRequestId(item.targetId ?? null);
      setAdminTab('requests');
    } else if (item.targetSection === 'discussions') {
      setAdminSelectedConvId(item.targetId ?? null);
      setAdminTab('discussions');
    } else if (item.targetSection === 'users') {
      setAdminSelectedUserId(item.targetId ?? null);
      setAdminTab('users');
    } else if (item.targetSection === 'projects') {
      setAdminTab('projects');
    } else {
      setAdminTab('projects');
    }
  };

  const clientNavItems: { id: ClientTab; label: string }[] = [
    { id: 'accueil', label: 'Accueil' },
    { id: 'explorer', label: 'Explorer' },
    { id: 'projet', label: 'Projet' },
    { id: 'discussions', label: 'Discussions' },
    { id: 'profil', label: 'Profil' },
  ];

  const isKnownClientRoute = Boolean(KNOWN_CLIENT_PATHS[currentPath]);
  const isAdminRoute = space === 'admin' || currentPath === '/admin';
  const showTechnicalId = Boolean(import.meta.env.DEV || currentUser?.role === 'admin');

  // Explicit 403 Forbidden page if a non-admin visits /admin directly
  if (isAdminRoute && (!currentUser || currentUser.role !== 'admin')) {
    return (
      <>
        <ForbiddenState
          title="Espace administrateur protégé"
          description="Vous devez être connecté avec un compte administrateur vérifié pour accéder à cette section."
          onGoHome={goHome}
          onLogin={() => openAuth('Connectez-vous avec un compte administrateur.')}
        />
        {authModalOpen && (
          <ModuleErrorBoundary
            moduleName="Authentification"
            showTechnicalId={showTechnicalId}
            onBack={() => setAuthModalOpen(false)}
          >
            <AuthScreen
              onClose={() => setAuthModalOpen(false)}
              contextMessage={authMessage}
              onLogin={store.login}
              onRegister={store.register}
              onGoogleLogin={store.googleLogin}
              onDemoLogin={store.demoLogin}
              onAdminClaim={store.claimAdmin}
              onResendVerification={store.resendVerification}
              onSuccess={(user) => {
                setAuthModalOpen(false);
                setAuthMessage(undefined);
                if (user.role === 'admin') {
                  setSpace('admin');
                  setCurrentPath('/admin');
                  if (
                    typeof window !== 'undefined' &&
                    normalizePath(window.location.pathname) !== '/admin'
                  ) {
                    window.history.pushState({}, '', '/admin');
                  }
                  setAdminTab('projects');
                  showToast(`Bienvenue, ${user.name} (Espace administrateur).`);
                } else {
                  showToast('Ce compte ne dispose pas des droits administrateur.');
                }
              }}
            />
          </ModuleErrorBoundary>
        )}
        <Toast toast={toast} />
      </>
    );
  }

  // Explicit 404 Not Found page for unknown routes
  if (!isAdminRoute && !isKnownClientRoute) {
    return <NotFoundState path={currentPath} onGoHome={goHome} />;
  }

  // Admin Space
  if (space === 'admin' && currentUser?.role === 'admin') {
    return (
      <>
        {!network.isOnline && (
          <OfflineState
            variant="banner"
            checking={network.checking}
            onRetry={() => void network.checkConnection()}
          />
        )}
        <AdminLayout
          activeTab={adminTab}
          currentUser={currentUser}
          unreadNotifications={adminUnreadNotifs}
          unreadMessages={adminUnreadMessages}
          newRequestsCount={newRequestsCount}
          onSelectTab={(t) => {
            if (t !== 'requests') setAdminSelectedRequestId(null);
            if (t !== 'users') setAdminSelectedUserId(null);
            setAdminTab(t);
          }}
          onBackToClient={() => {
            navigateClientTab('profil');
          }}
          onLogout={() => {
            store.logout();
            navigateClientTab('accueil');
            showToast('Déconnecté.');
          }}
        >
          <ModuleErrorBoundary
            key={`admin_${adminTab}`}
            moduleName={`Administration — ${adminTab}`}
            showTechnicalId={true}
            onBack={() => setAdminTab('projects')}
            backLabel="Retour aux projets"
          >
          {adminTab === 'dashboard' && (
            <AdminDashboard
              users={db.users}
              projects={db.projects}
              requests={db.requests}
              activities={db.activities}
              auditLogs={db.auditLogs}
              getLikesCount={store.getProjectLikesCount}
              onOpenRequest={(req) => {
                setAdminSelectedRequestId(req.id);
                setAdminTab('requests');
              }}
              onGoToRequests={() => setAdminTab('requests')}
              onGoToProjects={() => setAdminTab('projects')}
              onGoToActivity={() => setAdminTab('activity')}
            />
          )}

          {adminTab === 'projects' && (
            <AdminProjects
              projects={db.projects}
              requests={db.requests}
              users={db.users}
              getLikesCount={store.getProjectLikesCount}
              onUpsertProject={(payload) => {
                store.upsertProject(payload);
              }}
              onUpdateStatus={(id, status) => {
                store.updateProjectStatus(id, status);
              }}
              onTogglePublished={(id) => {
                const res = store.toggleProjectPublished(id);
                if (!res.ok) {
                  showToast(res.error || 'Publication impossible.');
                }
                return res;
              }}
              onToggleArchived={(id) => {
                store.toggleProjectArchived(id);
              }}
              onDeleteProject={(id) => {
                store.deleteProject(id);
              }}
              onOpenDemo={(project) => setDemoProject(project)}
              onToast={showToast}
              initialOpenEditor={adminInitialProjectEditor}
              onClearInitialEditor={() => setAdminInitialProjectEditor(null)}
            />
          )}

          {adminTab === 'requests' && (
            <AdminRequests
              requests={db.requests}
              users={db.users}
              projects={db.projects}
              conversations={db.conversations}
              messages={db.messages}
              selectedRequestId={adminSelectedRequestId}
              onClearSelected={() => setAdminSelectedRequestId(null)}
              onUpdateStatus={(id, status) => {
                store.updateRequestStatus(id, status);
              }}
              onUpdateNote={(id, note) => {
                store.updateRequestNote(id, note);
              }}
              onToggleArchived={(id) => {
                store.toggleRequestArchived(id);
              }}
              onConvertToProject={(id) => {
                const res = store.convertRequestToProject(id);
                if (!res.ok || !res.data) {
                  showToast(res.error || 'Conversion impossible.');
                  return undefined;
                }
                setAdminSelectedRequestId(null);
                setAdminInitialProjectEditor({
                  projectId: res.data.id,
                  tab: 'import',
                  nonce: Date.now(),
                });
                setAdminTab('projects');
                return res.data;
              }}
              onOpenProjectImporter={(projectId) => {
                setAdminSelectedRequestId(null);
                setAdminInitialProjectEditor({
                  projectId,
                  tab: 'import',
                  nonce: Date.now(),
                });
                setAdminTab('projects');
              }}
              onOpenUserProfile={(userId) => {
                setAdminSelectedRequestId(null);
                setAdminSelectedUserId(userId);
                setAdminTab('users');
              }}
              onContactClient={(clientId, subject) => {
                const client = db.users.find((u) => u.id === clientId);
                if (!client) return;
                const convId = store.ensureConversationForClient(client, subject);
                setAdminSelectedConvId(convId);
                setAdminTab('discussions');
              }}
              onOpenDemo={(project) => setDemoProject(project)}
              onGoToProjects={() => setAdminTab('projects')}
              onToast={showToast}
            />
          )}

          {adminTab === 'users' && (
            <AdminUsers
              users={db.users}
              projects={db.projects}
              requests={db.requests}
              likes={db.likes}
              conversations={db.conversations}
              messages={db.messages}
              auditLogs={db.auditLogs}
              initialSelectedUserId={adminSelectedUserId}
              onClearInitialSelected={() => setAdminSelectedUserId(null)}
              onToggleStatus={(id, reason) => {
                store.toggleUserStatus(id, reason);
              }}
              onDeleteUser={(id) => {
                store.deleteUser(id);
              }}
              onRestoreUser={(id) => {
                store.restoreUser(id);
              }}
              onDisconnectDevice={(userId, deviceId) => {
                store.disconnectUserDevice(userId, deviceId);
              }}
              onContactClient={(clientId, subject) => {
                const client = db.users.find((u) => u.id === clientId);
                if (!client) return;
                const convId = store.ensureConversationForClient(client, subject);
                setAdminSelectedConvId(convId);
                setAdminTab('discussions');
              }}
              onOpenRequest={(requestId) => {
                setAdminSelectedRequestId(requestId);
                setAdminTab('requests');
              }}
              onToast={showToast}
            />
          )}

          {adminTab === 'discussions' && (
            <AdminDiscussions
              conversations={db.conversations}
              messages={db.messages}
              users={db.users}
              requests={db.requests}
              initialConversationId={adminSelectedConvId}
              onSendMessage={(convId, text, attachment) => {
                store.sendMessage(convId, text, attachment);
              }}
              onMarkRead={(convId) => {
                store.markConversationRead(convId);
              }}
              onToggleImportant={(convId) => {
                store.toggleConversationImportant(convId);
              }}
              onToggleArchived={(convId) => {
                store.toggleConversationArchived(convId);
              }}
              onOpenRequest={(requestId) => {
                setAdminSelectedRequestId(requestId);
                setAdminTab('requests');
              }}
              onOpenUserProfile={(userId) => {
                setAdminSelectedUserId(userId);
                setAdminTab('users');
              }}
              onToast={showToast}
            />
          )}

          {adminTab === 'notifications' && (
            <AdminNotifications
              notifications={adminNotifications}
              onMarkRead={store.markNotificationRead}
              onToggleRead={store.toggleNotificationRead}
              onToggleArchived={store.toggleNotificationArchived}
              onMarkAllRead={store.markAllNotificationsRead}
              onNavigate={handleAdminNotifNavigate}
            />
          )}

          {adminTab === 'reports' && (
            <AdminReports
              users={db.users}
              projects={db.projects}
              requests={db.requests}
              getLikesCount={store.getProjectLikesCount}
              onToast={showToast}
            />
          )}

          {adminTab === 'activity' && (
            <AdminActivityLog logs={db.auditLogs ?? []} />
          )}

          {adminTab === 'security' && (
            <AdminSecurityPanel onToast={showToast} />
          )}

          {adminTab === 'settings' && (
            <AdminSettings
              settings={db.settings}
              adminUser={currentUser}
              auditLogs={db.auditLogs}
              onUpdateSettings={(patch) => store.updateSettings(patch)}
              onChangePassword={store.changeAdminPassword}
              onLogout={() => {
                store.logout();
                setSpace('client');
                setClientTab('accueil');
                showToast('Déconnecté.');
              }}
              onResetDemo={() => {
                store.resetDemoData();
                setSpace('client');
                setClientTab('accueil');
              }}
              onToast={showToast}
            />
          )}
          </ModuleErrorBoundary>
        </AdminLayout>

        <ModuleErrorBoundary
          moduleName="Démonstration interactive"
          showTechnicalId={true}
          compact
          onBack={() => setDemoProject(null)}
        >
          <InteractiveDemoModal
            project={demoProject}
            onClose={() => setDemoProject(null)}
            onRequestSimilar={handleRequestSimilar}
          />
        </ModuleErrorBoundary>

        <PWAUpdateBanner
          visible={pwa.updateAvailable}
          isUpdating={pwa.isUpdating}
          onUpdate={pwa.applyUpdate}
          onDismiss={pwa.dismissUpdate}
        />

        <Toast toast={toast} />
      </>
    );
  }

  // Global full-screen maintenance page for clients (admins remain unaffected)
  if (db.settings.maintenanceEnabled) {
    return (
      <>
        {!network.isOnline && (
          <OfflineState
            variant="banner"
            checking={network.checking}
            onRetry={() => void network.checkConnection()}
          />
        )}
        <MaintenanceState
          fullScreen
          message={
            db.settings.maintenanceMessage ||
            db.settings.maintenanceNotice ||
            'Une opération de maintenance est actuellement en cours.'
          }
          etaText={db.settings.maintenanceEta || undefined}
          onRetry={() => void network.checkConnection()}
        />
        <Toast toast={toast} />
      </>
    );
  }

  // Client Space
  const isFullFeed = clientTab === 'accueil';
  const isCurrentModuleUnderMaintenance = Boolean(db.settings.maintenanceModules?.[clientTab]);

  return (
    <div
      className={`bg-[#080A09] text-white flex flex-col ${
        isFullFeed ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      {/* Non-blocking offline banner preserving local drafts */}
      {!network.isOnline && (
        <OfflineState
          variant="banner"
          checking={network.checking}
          onRetry={() => void network.checkConnection()}
        />
      )}

      {/* Main Client Content — each module isolated in its own Error Boundary & maintenance guard */}
      <main className={`flex-1 ${isFullFeed ? 'min-h-0 pb-16 overflow-hidden' : ''}`}>
        {isCurrentModuleUnderMaintenance ? (
          <MaintenanceState
            moduleLabel={MODULE_LABELS[clientTab]}
            message={
              db.settings.maintenanceMessage ||
              db.settings.maintenanceNotice ||
              'Cette section est temporairement en maintenance. Les autres onglets restent accessibles.'
            }
            etaText={db.settings.maintenanceEta || undefined}
            onRetry={() => void network.checkConnection()}
            onBack={clientTab !== 'accueil' ? goHome : undefined}
          />
        ) : (
        <ModuleErrorBoundary
          key={`client_${clientTab}`}
          moduleName={MODULE_LABELS[clientTab]}
          showTechnicalId={showTechnicalId}
          onBack={clientTab !== 'accueil' ? goHome : undefined}
          backLabel="Retour à l’accueil"
        >
        {clientTab === 'accueil' && (
          <HomeFeedView
            projects={db.projects}
            initialProjectTarget={homeTargetProject}
            isLiked={store.isProjectLiked}
            getLikesCount={store.getProjectLikesCount}
            onToggleLike={handleToggleLike}
            onOpenDetail={(project, tab = 'description') => setDetailState({ project, tab })}
            onOpenDemo={handleOpenClientDemo}
            onGoExplore={() => setClientTab('explorer')}
            onGoNewProject={handleOpenNewProject}
          />
        )}

        {clientTab === 'explorer' && (
          <ExploreView
            projects={db.projects}
            isLiked={store.isProjectLiked}
            getLikesCount={store.getProjectLikesCount}
            onToggleLike={handleToggleLike}
            onOpenInHome={handleOpenProjectInHome}
            onOpenDetail={(project, tab = 'description') => setDetailState({ project, tab })}
            onOpenDemo={handleOpenClientDemo}
          />
        )}

        {clientTab === 'projet' && (
          <NewProjectWizard
            key={wizardKey}
            currentUser={currentUser}
            initialDraft={wizardDraft}
            responseSlaText={db.settings.responseSlaText}
            onRequireAuth={(msg, mode) => openAuth(msg, mode)}
            onSubmitRequest={store.submitProjectRequest}
            onGoHome={() => setClientTab('accueil')}
            onGoProfile={() => setClientTab('profil')}
          />
        )}

        {clientTab === 'discussions' && (
          <DiscussionsView
            currentUser={currentUser}
            conversations={db.conversations}
            messages={db.messages}
            onRequireAuth={(msg) => openAuth(msg)}
            onStartConversation={() =>
              currentUser ? store.ensureConversationForClient(currentUser) : ''
            }
            onSendMessage={(convId, text, attachment) => {
              const res = store.sendMessage(convId, text, attachment);
              if (!res.ok && res.error) showToast(res.error);
            }}
            onMarkRead={store.markConversationRead}
            onBack={() => setClientTab('accueil')}
            onGoNewProject={handleOpenNewProject}
            onGoExplore={() => setClientTab('explorer')}
            onNotifyToast={showToast}
          />
        )}

        {clientTab === 'profil' && (
          <ProfileView
            currentUser={currentUser}
            projects={db.projects}
            requests={db.requests}
            likedProjectIds={myLikedProjectIds}
            onRequireAuth={(msg) => openAuth(msg)}
            onUpdateProfile={(patch) => store.updateProfile(patch)}
            onChangePassword={(cur, next) => store.changeOwnPassword(cur, next)}
            onToggleLike={handleToggleLike}
            onOpenInHome={handleOpenProjectInHome}
            onOpenDetail={(project, tab = 'description') => setDetailState({ project, tab })}
            onOpenDemo={handleOpenClientDemo}
            onValidateProject={(requestId, decision, note) =>
              store.validateClientProject(requestId, decision, note)
            }
            onGoNewProject={handleOpenNewProject}
            onOpenAdmin={
              currentUser?.role === 'admin'
                ? () => {
                    setSpace('admin');
                    setCurrentPath('/admin');
                    if (
                      typeof window !== 'undefined' &&
                      normalizePath(window.location.pathname) !== '/admin'
                    ) {
                      window.history.pushState({}, '', '/admin');
                    }
                    setAdminTab('projects');
                  }
                : undefined
            }
            onLogout={() => {
              store.logout();
              setClientTab('accueil');
              showToast('Vous êtes déconnecté.');
            }}
            onRevokeAllSessions={async () => {
              const res = await store.revokeAllMySessions();
              if (res.ok) setClientTab('accueil');
              return res;
            }}
            onNotifyToast={showToast}
            pwa={pwa}
          />
        )}
        </ModuleErrorBoundary>
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-30 bg-[#0E110F]/96 backdrop-blur-md border-t border-white/[0.07] pb-safe"
        aria-label="Navigation principale"
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 h-16 items-center px-1">
          {clientNavItems.map((item) => {
            const active = clientTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateClientTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className="group relative flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-xl transition-transform duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#22E564]/60"
              >
                <span className="relative flex items-center justify-center w-7 h-6">
                  <NavIcon
                    id={item.id}
                    active={active}
                    className={`w-[24px] h-[24px] transition-colors duration-150 ${
                      active
                        ? 'text-[#22E564]'
                        : 'text-[#8E9892] group-hover:text-[#C5CCC8]'
                    }`}
                  />
                  {item.id === 'discussions' && clientUnreadMessages > 0 && (
                    <span
                      className="absolute -top-0.5 right-0 w-2.5 h-2.5 rounded-full bg-[#22E564] ring-2 ring-[#0E110F]"
                      aria-label={`${clientUnreadMessages} message(s) non lu(s)`}
                    />
                  )}
                </span>
                <span
                  className={`text-[11px] leading-none tracking-[0.01em] transition-colors duration-150 ${
                    active
                      ? 'text-[#22E564] font-semibold'
                      : 'text-[#8E9892] font-medium group-hover:text-[#C5CCC8]'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Overlays — each isolated in its own Error Boundary */}
      <ModuleErrorBoundary
        moduleName="Détail du projet"
        showTechnicalId={showTechnicalId}
        silentFallback={null}
      >
        <ProjectDetailModal
          key={detailState.project ? `${detailState.project.id}_${detailState.tab}` : 'closed'}
          project={detailState.project}
          initialTab={detailState.tab}
          currentUser={currentUser}
          liked={detailState.project ? store.isProjectLiked(detailState.project.id) : false}
          likesCount={detailState.project ? store.getProjectLikesCount(detailState.project) : 0}
          onClose={() => setDetailState({ project: null, tab: 'description' })}
          onToggleLike={handleToggleLike}
          onOpenDemo={handleOpenClientDemo}
          onRequestSimilar={handleRequestSimilar}
        />
      </ModuleErrorBoundary>

      <ModuleErrorBoundary
        moduleName="Démonstration interactive"
        showTechnicalId={showTechnicalId}
        silentFallback={null}
      >
        <InteractiveDemoModal
          project={demoProject}
          onClose={() => setDemoProject(null)}
          onRequestSimilar={handleRequestSimilar}
        />
      </ModuleErrorBoundary>

      <ModuleErrorBoundary
        moduleName="Notifications"
        showTechnicalId={showTechnicalId}
        silentFallback={null}
      >
        <NotificationsDrawer
          open={notifDrawerOpen}
          notifications={clientNotifications}
          onClose={() => setNotifDrawerOpen(false)}
          onMarkRead={store.markNotificationRead}
          onMarkAllRead={store.markAllNotificationsRead}
          onNavigate={handleClientNotifNavigate}
        />
      </ModuleErrorBoundary>

      {authModalOpen && (
        <ModuleErrorBoundary
          moduleName="Authentification"
          showTechnicalId={showTechnicalId}
          onBack={() => setAuthModalOpen(false)}
        >
          <AuthScreen
            onClose={() => setAuthModalOpen(false)}
            contextMessage={authMessage}
            initialMode={authInitialMode}
            onLogin={store.login}
            onRegister={store.register}
            onGoogleLogin={store.googleLogin}
            onDemoLogin={store.demoLogin}
            onAdminClaim={store.claimAdmin}
            onResendVerification={store.resendVerification}
            onSuccess={(user) => {
              setAuthModalOpen(false);
              setAuthMessage(undefined);
              if (user.role === 'admin') {
                setSpace('admin');
                setCurrentPath('/admin');
                if (typeof window !== 'undefined') window.history.pushState({}, '', '/admin');
                setAdminTab('projects');
                showToast(`Bienvenue, ${user.name} (Espace administrateur).`);
              } else {
                showToast(`Bienvenue, ${user.name} !`);
              }
            }}
          />
        </ModuleErrorBoundary>
      )}

      {!authModalOpen && !demoProject && !detailState.project && !notifDrawerOpen && (
        <PWAInstallBanner pwa={pwa} onNotify={showToast} />
      )}

      <IOSInstallGuideModal
        open={pwa.iosGuideOpen}
        isIOSSafari={pwa.isIOSSafari}
        onClose={pwa.closeIOSGuide}
      />

      <PWAUpdateBanner
        visible={pwa.updateAvailable}
        isUpdating={pwa.isUpdating}
        onUpdate={pwa.applyUpdate}
        onDismiss={pwa.dismissUpdate}
      />

      <Toast toast={toast} />
    </div>
  );
}

function NavIcon({
  id,
  active,
  className,
}: {
  id: ClientTab;
  active: boolean;
  className?: string;
}) {
  if (id === 'accueil') {
    if (active) {
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M11.1 3.2a1.4 1.4 0 0 1 1.8 0l7.4 6.3a1.4 1.4 0 0 1 .5 1.07V19a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2v-8.43a1.4 1.4 0 0 1 .5-1.07l7.4-6.3Z"
            fill="currentColor"
          />
          <path
            d="M9.7 21v-4.6a2.3 2.3 0 0 1 4.6 0V21H9.7Z"
            fill="#0E110F"
          />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M4.2 10.6 11.15 4.7a1.3 1.3 0 0 1 1.7 0l6.95 5.9v8.1a1.5 1.5 0 0 1-1.5 1.5h-4v-4.6a1.3 1.3 0 0 0-1.3-1.3h-2a1.3 1.3 0 0 0-1.3 1.3v4.6h-4a1.5 1.5 0 0 1-1.5-1.5v-8.1Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (id === 'explorer') {
    if (active) {
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="currentColor" />
          <path
            d="m15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z"
            fill="#0E110F"
          />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.6" stroke="currentColor" strokeWidth="1.75" />
        <path
          d="m15.4 8.6-2 4.8-4.8 2 2-4.8 4.8-2Z"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (id === 'projet') {
    if (active) {
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M8.5 6.8V5.6A1.6 1.6 0 0 1 10.1 4h3.8a1.6 1.6 0 0 1 1.6 1.6v1.2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect x="3" y="7" width="18" height="12.6" rx="2.4" fill="currentColor" />
          <path
            d="M3 11.4c2.8 1.55 6 2.35 9 2.35s6.2-.8 9-2.35"
            stroke="#0E110F"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <rect x="10.8" y="12.2" width="2.4" height="2.4" rx="0.5" fill="#0E110F" />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M8.5 7V5.6A1.6 1.6 0 0 1 10.1 4h3.8a1.6 1.6 0 0 1 1.6 1.6V7"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <rect
          x="3.4"
          y="7"
          width="17.2"
          height="12.2"
          rx="2.3"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <path
          d="M3.6 11.4c2.65 1.4 5.55 2.1 8.4 2.1s5.75-.7 8.4-2.1"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M11.2 13.5h1.6"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (id === 'discussions') {
    if (active) {
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M15.6 8.3c2.85 0 5.15 1.92 5.15 4.3 0 1.07-.46 2.05-1.23 2.8l.63 2.55-2.64-1.02c-.6.17-1.24.26-1.91.26-2.85 0-5.15-1.92-5.15-4.3 0-2.37 2.3-4.59 5.15-4.59Z"
            fill="currentColor"
            opacity="0.72"
          />
          <path
            d="M9.6 5.2c3.55 0 6.4 2.35 6.4 5.25s-2.85 5.25-6.4 5.25c-.82 0-1.6-.13-2.32-.36L3.9 16.95l.88-3.05c-.97-.93-1.58-2.13-1.58-3.45 0-2.9 2.85-5.25 6.4-5.25Z"
            fill="currentColor"
            stroke="#0E110F"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <path
          d="M15.4 9.5c2.95 0 5.35 1.9 5.35 4.25 0 1.04-.46 1.99-1.23 2.73l.63 2.42-2.65-.98c-.65.2-1.36.3-2.1.3-2.34 0-4.33-1.2-5.05-2.87"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M9.6 5.6c3.35 0 6.05 2.2 6.05 4.95s-2.7 4.95-6.05 4.95c-.78 0-1.52-.12-2.2-.33L4.2 16.7l.82-2.82c-.92-.86-1.47-1.99-1.47-3.33 0-2.75 2.7-4.95 6.05-4.95Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // profil
  if (active) {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
        <circle cx="12" cy="8.1" r="3.7" fill="currentColor" />
        <path
          d="M4.8 19.2c0-3.35 3.22-5.8 7.2-5.8s7.2 2.45 7.2 5.8c0 .55-.45 1-1 1H5.8a1 1 0 0 1-1-1Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <circle cx="12" cy="8.1" r="3.5" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M5.2 19.6c0-3.2 3.05-5.6 6.8-5.6s6.8 2.4 6.8 5.6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Toast({ toast }: { toast: string | null }) {
  if (!toast) return null;
  return (
    <div
      className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-xl bg-[#102917] border border-[#20D65A]/55 text-xs sm:text-sm font-medium text-white shadow-2xl whitespace-nowrap animate-ky-in"
      role="status"
      aria-live="polite"
    >
      {toast}
    </div>
  );
}
