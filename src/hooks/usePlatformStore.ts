import { useCallback, useEffect, useRef, useState } from 'react';
import { SEED_DATABASE } from '../data/seedData';
import type {
  AppDatabase,
  AttachmentMeta,
  AuditActionType,
  AuditLogEntry,
  HistoryEntry,
  PlatformSettings,
  ProjectItem,
  ProjectRequest,
  ProjectStatus,
  ProjectType,
  RequestStatus,
  UserAccount,
  UserRole,
} from '../types';
import { generateId, generateRequestCode } from '../utils/formatters';
import {
  detectCurrentDevice,
  fetchClientDeviceDetails,
  getOrCreateBrowserDeviceId,
  markDeviceDisconnected,
  upsertDeviceSession,
} from '../utils/deviceInfo';
import {
  deleteSharedProjectOnServer,
  fetchSharedProjects,
  mapSharedSnapshotToProject,
  publishBuildOnServer,
  serverAdminClaim,
  serverChangePassword,
  serverCheckSession,
  serverDemoLogin,
  serverFirebaseGoogleLogin,
  serverLogin,
  serverLogout,
  serverRegister,
  syncSharedProjectMetadata,
  unpublishBuildOnServer,
} from '../utils/buildApi';
import { signInWithGooglePopup, signOutFirebaseClient } from '../utils/firebaseClient';

const STORAGE_KEY = 'king_yvan_platform_v2';
const SESSION_KEY = 'king_yvan_session_user_id';
const SEED_V3_FLAG = 'king_yvan_seed_v3_projects';

function createAuditEntry(
  actionType: AuditActionType,
  actorName: string,
  actorRole: UserRole,
  description: string,
  targetName?: string,
  result: 'success' | 'error' = 'success',
): AuditLogEntry {
  return {
    id: generateId('log'),
    actionType,
    actorName,
    actorRole,
    targetName,
    description,
    result,
    createdAt: new Date().toISOString(),
  };
}

function createHistoryEntry(action: string, detail: string, actorName: string): HistoryEntry {
  return {
    id: generateId('hist'),
    action,
    detail,
    actorName,
    createdAt: new Date().toISOString(),
  };
}

function normalizeDatabase(raw: AppDatabase): AppDatabase {
  const seedAdmin = SEED_DATABASE.users.find((u) => u.id === 'user_admin_demo');
  const seedClient = SEED_DATABASE.users.find((u) => u.id === 'user_client_demo');
  let users = Array.isArray(raw.users)
    ? raw.users.map((u) => ({ ...u, password: '' })) // Scrub any legacy plaintext passwords stored in browser
    : [...SEED_DATABASE.users];

  if (seedAdmin) {
    const idx = users.findIndex(
      (u) => u.id === seedAdmin.id || u.email.trim().toLowerCase() === seedAdmin.email.toLowerCase(),
    );
    if (idx >= 0) {
      const existing = users[idx];
      users[idx] = {
        ...existing,
        id: seedAdmin.id,
        email: seedAdmin.email,
        role: 'admin',
        status: 'active',
        deletedAt: undefined,
        password: '',
      };
    } else {
      users = [{ ...seedAdmin, password: '' }, ...users];
    }
  }

  if (seedClient && !users.some((u) => u.email.trim().toLowerCase() === seedClient.email.toLowerCase())) {
    users = [{ ...seedClient, password: '' }, ...users];
  }

  return {
    ...raw,
    users,
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    settings: {
      ...raw.settings,
      maintenanceEnabled: raw.settings.maintenanceEnabled ?? false,
      maintenanceMessage:
        raw.settings.maintenanceMessage ?? raw.settings.maintenanceNotice ?? '',
      accentColor: raw.settings.accentColor ?? '#20D65A',
      notificationPrefs: {
        newRequest: raw.settings.notificationPrefs?.newRequest ?? true,
        newUser: raw.settings.notificationPrefs?.newUser ?? true,
        newMessage: raw.settings.notificationPrefs?.newMessage ?? true,
        projectPublished: raw.settings.notificationPrefs?.projectPublished ?? true,
      },
    },
  };
}

function loadDatabase(): AppDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(SEED_V3_FLAG, '1');
      return normalizeDatabase(SEED_DATABASE);
    }
    const parsed = JSON.parse(raw) as AppDatabase;
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.projects)) {
      return normalizeDatabase(SEED_DATABASE);
    }
    // One-time merge for newly added catalog projects so existing browser state keeps user data
    if (!localStorage.getItem(SEED_V3_FLAG)) {
      const existingIds = new Set(parsed.projects.map((p) => p.id));
      const newSeedProjects = SEED_DATABASE.projects.filter((p) => !existingIds.has(p.id));
      localStorage.setItem(SEED_V3_FLAG, '1');
      if (newSeedProjects.length > 0) {
        return normalizeDatabase({
          ...parsed,
          projects: [...parsed.projects, ...newSeedProjects],
        });
      }
    }
    return normalizeDatabase(parsed);
  } catch {
    return normalizeDatabase(SEED_DATABASE);
  }
}

function loadSessionUserId(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export interface CreateRequestInput {
  type: ProjectType;
  projectSubtype?: string;
  projectName: string;
  description: string;
  objectives: string;
  featuresText: string;
  inspirationLinks: string;
  attachments: AttachmentMeta[];
  timeline: string;
  budget: string;
}

export interface ActionResult<T = void> {
  ok: boolean;
  error?: string;
  data?: T;
}

export function usePlatformStore() {
  const [db, setDb] = useState<AppDatabase>(() => loadDatabase());
  const [sessionUserId, setSessionUserId] = useState<string | null>(() => loadSessionUserId());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [db]);

  useEffect(() => {
    try {
      if (sessionUserId) {
        localStorage.setItem(SESSION_KEY, sessionUserId);
      } else {
        localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore
    }
  }, [sessionUserId]);

  // Sync shared compiled projects from server storage so every account & device sees them
  const syncSharedProjectsFromServer = useCallback(async () => {
    const snapshots = await fetchSharedProjects();
    if (snapshots.length === 0) return;
    setDb((prev) => {
      const nextProjects = [...prev.projects];
      let changed = false;
      for (const snap of snapshots) {
        const mapped = mapSharedSnapshotToProject(snap);
        const idx = nextProjects.findIndex((p) => p.id === snap.id);
        if (idx >= 0) {
          const cur = nextProjects[idx];
          if (
            cur.buildId !== mapped.buildId ||
            cur.buildVersion !== mapped.buildVersion ||
            cur.previewUrl !== mapped.previewUrl ||
            cur.publishStatus !== mapped.publishStatus ||
            cur.isPublished !== mapped.isPublished ||
            cur.buildStatus !== mapped.buildStatus ||
            cur.allowDownload !== mapped.allowDownload
          ) {
            nextProjects[idx] = { ...cur, ...mapped, importedFile: cur.importedFile };
            changed = true;
          }
        } else {
          nextProjects.unshift(mapped);
          changed = true;
        }
      }
      return changed ? { ...prev, projects: nextProjects } : prev;
    });
  }, []);

  useEffect(() => {
    void syncSharedProjectsFromServer();
  }, [syncSharedProjectsFromServer]);

  // Verify & restore real server session (HttpOnly cookie) on mount so page refresh never leaves a ghost session
  useEffect(() => {
    let cancelled = false;
    void serverCheckSession().then((res) => {
      if (cancelled) return;
      if (res.ok) {
        const srvUser = res.user;
        const now = new Date().toISOString();
        setDb((prev) => {
          const existing = prev.users.find(
            (u) => u.id === srvUser.id || u.email.trim().toLowerCase() === srvUser.email.toLowerCase(),
          );
          const parts = srvUser.name.trim().split(/\s+/);
          const initials =
            ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'KY';
          const syncedUser: UserAccount = {
            id: srvUser.id,
            name: srvUser.name,
            handle: srvUser.handle || existing?.handle || '@membre',
            email: srvUser.email,
            password: '',
            phone: existing?.phone,
            bio: existing?.bio || 'Membre de la plateforme',
            location: existing?.location || 'Abidjan, Côte d’Ivoire',
            website: existing?.website,
            avatarInitials: existing?.avatarInitials || initials,
            avatarColor: existing?.avatarColor || (srvUser.role === 'admin' ? '#15803D' : '#166534'),
            avatarUrl: existing?.avatarUrl,
            role: srvUser.role,
            status: srvUser.status === 'active' ? 'active' : 'suspended',
            verified: srvUser.emailVerified,
            createdAt: existing?.createdAt || srvUser.createdAt,
            lastActiveAt: now,
            devices: existing?.devices,
          };
          const exists = prev.users.some((u) => u.id === syncedUser.id);
          return {
            ...prev,
            users: exists
              ? prev.users.map((u) => (u.id === syncedUser.id ? syncedUser : u))
              : [syncedUser, ...prev.users],
          };
        });
        setSessionUserId(srvUser.id);
      } else if (res.status === 401 || res.status === 403) {
        // Real server rejected/expired session -> clear stale UI session state immediately
        setSessionUserId(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentUser: UserAccount | null = sessionUserId
    ? db.users.find((u) => u.id === sessionUserId) ?? null
    : null;

  // Enforce automatic sign-out if current user gets suspended/deleted
  useEffect(() => {
    if (
      sessionUserId &&
      (!currentUser || currentUser.status === 'suspended' || Boolean(currentUser.deletedAt))
    ) {
      setSessionUserId(null);
    }
  }, [sessionUserId, currentUser]);

  const enrichedSessionRef = useRef<string | null>(null);

  // Keep the current browser device registered with real model & server IP for the active session
  useEffect(() => {
    if (!sessionUserId || !currentUser || currentUser.status !== 'active' || currentUser.deletedAt) {
      enrichedSessionRef.current = null;
      return;
    }
    const browserId = getOrCreateBrowserDeviceId();
    const existing = currentUser.devices?.find((d) => d.id === browserId);
    if (!existing || !existing.isConnected) {
      const now = new Date().toISOString();
      const currentDevice = detectCurrentDevice(currentUser.location, now);
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id
            ? {
                ...u,
                devices: upsertDeviceSession(u.devices, currentDevice),
              }
            : u,
        ),
      }));
    }

    const enrichmentKey = `${currentUser.id}:${browserId}`;
    if (enrichedSessionRef.current === enrichmentKey) return;
    enrichedSessionRef.current = enrichmentKey;

    let cancelled = false;
    void fetchClientDeviceDetails().then((details) => {
      if (cancelled) return;
      const detected = detectCurrentDevice(currentUser.location);
      const nextName = details.deviceName || detected.deviceName || detected.label;
      const nextOs = details.os || detected.os;
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) => {
          if (u.id !== currentUser.id) return u;
          const updated = upsertDeviceSession(u.devices, {
            ...detected,
            deviceName: nextName,
            label: nextName,
            os: nextOs,
            ip: details.ip || detected.ip,
          });
          return { ...u, devices: updated };
        }),
      }));
    });

    return () => {
      cancelled = true;
    };
  }, [sessionUserId, currentUser?.id, currentUser?.status, currentUser?.deletedAt]);

  const login = useCallback(
    async (email: string, password: string): Promise<ActionResult<UserAccount>> => {
      const normalized = email.trim().toLowerCase();
      const serverRes = await serverLogin(normalized, password);
      if (!serverRes.ok) {
        return { ok: false, error: serverRes.error };
      }

      const srvUser = serverRes.data.user;
      const existing = db.users.find(
        (u) => u.id === srvUser.id || u.email.trim().toLowerCase() === srvUser.email.toLowerCase(),
      );
      const now = new Date().toISOString();
      const currentDevice = detectCurrentDevice(existing?.location || 'Abidjan, Côte d’Ivoire', now);
      const parts = srvUser.name.trim().split(/\s+/);
      const initials =
        ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'KY';

      const activeUser: UserAccount = {
        id: srvUser.id,
        name: srvUser.name,
        handle: srvUser.handle || existing?.handle || '@membre',
        email: srvUser.email,
        password: '', // Never persist passwords in browser state/localStorage
        phone: existing?.phone,
        bio: existing?.bio || 'Membre KING YVAN Digital Experience Platform',
        location: existing?.location || 'Abidjan, Côte d’Ivoire',
        website: existing?.website,
        avatarInitials: existing?.avatarInitials || initials,
        avatarColor: existing?.avatarColor || (srvUser.role === 'admin' ? '#15803D' : '#166534'),
        avatarUrl: existing?.avatarUrl,
        role: srvUser.role, // Strictly server-verified role
        status: srvUser.status === 'active' ? 'active' : 'suspended',
        verified: srvUser.emailVerified,
        createdAt: existing?.createdAt || srvUser.createdAt,
        lastActiveAt: now,
        devices: upsertDeviceSession(existing?.devices, currentDevice),
      };

      const log = createAuditEntry(
        'auth_login',
        activeUser.name,
        activeUser.role,
        `Connexion vérifiée côté serveur (${activeUser.email})`,
        activeUser.name,
      );
      setDb((prev) => {
        const exists = prev.users.some((u) => u.id === activeUser.id);
        return {
          ...prev,
          users: exists
            ? prev.users.map((u) => (u.id === activeUser.id ? activeUser : u))
            : [activeUser, ...prev.users],
          auditLogs: [log, ...(prev.auditLogs ?? [])].slice(0, 250),
        };
      });
      setSessionUserId(activeUser.id);
      void syncSharedProjectsFromServer();
      return { ok: true, data: activeUser };
    },
    [db.users, syncSharedProjectsFromServer],
  );

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      phone?: string;
      website_url_hp?: string;
      challengeToken?: string | null;
    }): Promise<ActionResult<UserAccount>> => {
      if (!db.settings.allowPublicRegistration) {
        return { ok: false, error: 'Les nouvelles inscriptions sont temporairement désactivées.' };
      }
      const serverRes = await serverRegister({
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        password: input.password,
        website_url_hp: input.website_url_hp,
        challengeToken: input.challengeToken,
      });
      if (!serverRes.ok) {
        return { ok: false, error: serverRes.error };
      }
      const srvUser = serverRes.data.user;
      const parts = srvUser.name.trim().split(/\s+/);
      const initials =
        ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'KY';
      const now = new Date().toISOString();
      const currentDevice = detectCurrentDevice('Abidjan, Côte d’Ivoire', now);
      const newUser: UserAccount = {
        id: srvUser.id,
        name: srvUser.name,
        handle: srvUser.handle || '@client',
        email: srvUser.email,
        password: '', // Never store passwords client-side
        phone: input.phone?.trim() || undefined,
        bio: 'Membre KING YVAN Digital Experience Platform',
        location: 'Abidjan, Côte d’Ivoire',
        avatarInitials: initials,
        avatarColor: '#166534',
        role: srvUser.role, // Server always forces 'client'
        status: 'active',
        verified: srvUser.emailVerified,
        createdAt: srvUser.createdAt || now,
        lastActiveAt: now,
        devices: [currentDevice],
      };

      const allowNewUserNotif = db.settings.notificationPrefs?.newUser ?? true;
      setDb((prev) => ({
        ...prev,
        users: [newUser, ...prev.users.filter((u) => u.id !== newUser.id)],
        notifications: allowNewUserNotif
          ? [
              {
                id: generateId('notif'),
                recipientId: 'admin',
                type: 'new_user',
                title: 'Nouvelle inscription',
                message: `${newUser.name} (${newUser.email}) a rejoint la plateforme.`,
                targetSection: 'users',
                targetId: newUser.id,
                read: false,
                createdAt: now,
              },
              ...prev.notifications,
            ]
          : prev.notifications,
        activities: [
          {
            id: generateId('act'),
            type: 'registration',
            title: 'Nouvelle inscription',
            detail: `${newUser.name} · ${newUser.email}`,
            createdAt: now,
          },
          ...prev.activities,
        ],
        auditLogs: [
          createAuditEntry(
            'auth_login',
            newUser.name,
            newUser.role,
            `Inscription vérifiée côté serveur (${newUser.email})`,
            newUser.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      setSessionUserId(newUser.id);
      void syncSharedProjectsFromServer();
      return { ok: true, data: newUser };
    },
    [db.settings.allowPublicRegistration, db.settings.notificationPrefs?.newUser, syncSharedProjectsFromServer],
  );

  const applyServerAuthenticatedUser = useCallback(
    (
      srvUser: {
        id: string;
        name: string;
        handle?: string;
        email: string;
        role: UserRole;
        status: string;
        emailVerified: boolean;
        createdAt?: string;
      },
      extra?: { avatarUrl?: string | null },
    ): UserAccount => {
      const existing = db.users.find(
        (u) => u.id === srvUser.id || u.email.trim().toLowerCase() === srvUser.email.toLowerCase(),
      );
      const now = new Date().toISOString();
      const currentDevice = detectCurrentDevice(existing?.location || 'Abidjan, Côte d’Ivoire', now);
      const parts = srvUser.name.trim().split(/\s+/);
      const initials =
        ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || 'KY';

      const activeUser: UserAccount = {
        id: srvUser.id,
        name: srvUser.name,
        handle: srvUser.handle || existing?.handle || '@membre',
        email: srvUser.email,
        password: '',
        phone: existing?.phone,
        bio: existing?.bio || 'Membre de la plateforme',
        location: existing?.location || 'Abidjan, Côte d’Ivoire',
        website: existing?.website,
        avatarInitials: existing?.avatarInitials || initials,
        avatarColor: existing?.avatarColor || (srvUser.role === 'admin' ? '#15803D' : '#166534'),
        avatarUrl: existing?.avatarUrl || extra?.avatarUrl || undefined,
        role: srvUser.role,
        status: srvUser.status === 'active' ? 'active' : 'suspended',
        verified: srvUser.emailVerified,
        createdAt: existing?.createdAt || srvUser.createdAt || now,
        lastActiveAt: now,
        devices: upsertDeviceSession(existing?.devices, currentDevice),
      };

      const log = createAuditEntry(
        'auth_login',
        activeUser.name,
        activeUser.role,
        `Connexion vérifiée côté serveur (${activeUser.email})`,
        activeUser.name,
      );
      setDb((prev) => {
        const exists = prev.users.some((u) => u.id === activeUser.id);
        return {
          ...prev,
          users: exists
            ? prev.users.map((u) => (u.id === activeUser.id ? activeUser : u))
            : [activeUser, ...prev.users],
          auditLogs: [log, ...(prev.auditLogs ?? [])].slice(0, 250),
        };
      });
      setSessionUserId(activeUser.id);
      void syncSharedProjectsFromServer();
      return activeUser;
    },
    [db.users, syncSharedProjectsFromServer],
  );

  const demoLogin = useCallback(
    async (role: 'client' | 'admin'): Promise<ActionResult<UserAccount>> => {
      const serverRes = await serverDemoLogin(role);
      if (!serverRes.ok) {
        return { ok: false, error: serverRes.error };
      }
      return { ok: true, data: applyServerAuthenticatedUser(serverRes.data.user) };
    },
    [applyServerAuthenticatedUser],
  );

  const claimAdmin = useCallback(
    async (input: { name: string; email: string; password: string }): Promise<ActionResult<UserAccount>> => {
      const serverRes = await serverAdminClaim(input);
      if (!serverRes.ok) {
        return { ok: false, error: serverRes.error };
      }
      return { ok: true, data: applyServerAuthenticatedUser(serverRes.data.user) };
    },
    [applyServerAuthenticatedUser],
  );

  const googleLogin = useCallback(async (): Promise<ActionResult<UserAccount>> => {
    const popup = await signInWithGooglePopup();
    if (!popup.ok) {
      return { ok: false, error: popup.cancelled ? '' : popup.error };
    }
    const serverRes = await serverFirebaseGoogleLogin(popup.idToken);
    if (!serverRes.ok) {
      void signOutFirebaseClient();
      return { ok: false, error: serverRes.error };
    }
    return {
      ok: true,
      data: applyServerAuthenticatedUser(serverRes.data.user, {
        avatarUrl: serverRes.data.picture || popup.photoURL,
      }),
    };
  }, [applyServerAuthenticatedUser]);

  const logout = useCallback(() => {
    void serverLogout();
    void signOutFirebaseClient();
    if (currentUser) {
      const now = new Date().toISOString();
      const browserId = getOrCreateBrowserDeviceId();
      const log = createAuditEntry(
        'auth_logout',
        currentUser.name,
        currentUser.role,
        `Déconnexion (${currentUser.email})`,
        currentUser.name,
      );
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id
            ? {
                ...u,
                devices: markDeviceDisconnected(u.devices, browserId, now),
              }
            : u,
        ),
        auditLogs: [log, ...(prev.auditLogs ?? [])].slice(0, 250),
      }));
    }
    setSessionUserId(null);
  }, [currentUser]);

  const updateProfile = useCallback(
    (patch: Partial<Pick<UserAccount, 'name' | 'bio' | 'location' | 'phone' | 'website' | 'avatarColor' | 'avatarUrl'>>): ActionResult => {
      if (!currentUser || currentUser.status === 'suspended') {
        return { ok: false, error: 'Connexion requise.' };
      }
      const nextName = patch.name?.trim() || currentUser.name;
      const parts = nextName.split(/\s+/);
      const initials = ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || currentUser.avatarInitials;
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id
            ? {
                ...u,
                ...patch,
                name: nextName,
                avatarInitials: initials,
              }
            : u,
        ),
        conversations: prev.conversations.map((c) =>
          c.clientId === currentUser.id
            ? {
                ...c,
                clientName: nextName,
                clientAvatarInitials: initials,
                clientAvatarColor: patch.avatarColor ?? uFallbackColor(c.clientAvatarColor),
              }
            : c,
        ),
        auditLogs: [
          createAuditEntry(
            'user_update',
            nextName,
            currentUser.role,
            `Mise à jour du profil (${Object.keys(patch).join(', ') || 'informations'})`,
            nextName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [currentUser],
  );

  const toggleLike = useCallback(
    (projectId: string): ActionResult<boolean> => {
      if (!currentUser) {
        return { ok: false, error: 'Connectez-vous pour aimer ce projet.' };
      }
      if (currentUser.status === 'suspended') {
        return { ok: false, error: 'Votre compte est suspendu.' };
      }
      const exists = db.likes.some((l) => l.userId === currentUser.id && l.projectId === projectId);
      setDb((prev) => ({
        ...prev,
        likes: exists
          ? prev.likes.filter((l) => !(l.userId === currentUser.id && l.projectId === projectId))
          : [
              { userId: currentUser.id, projectId, createdAt: new Date().toISOString() },
              ...prev.likes,
            ],
      }));
      return { ok: true, data: !exists };
    },
    [currentUser, db.likes],
  );

  const isProjectLiked = useCallback(
    (projectId: string): boolean => {
      if (!currentUser) return false;
      return db.likes.some((l) => l.userId === currentUser.id && l.projectId === projectId);
    },
    [currentUser, db.likes],
  );

  const getProjectLikesCount = useCallback(
    (project: ProjectItem): number => {
      const dynamicCount = db.likes.filter((l) => l.projectId === project.id).length;
      return project.baseLikes + dynamicCount;
    },
    [db.likes],
  );

  const submitProjectRequest = useCallback(
    (input: CreateRequestInput): ActionResult<ProjectRequest> => {
      if (!currentUser) {
        return { ok: false, error: 'Veuillez vous connecter pour envoyer votre demande.' };
      }
      if (currentUser.status === 'suspended') {
        return { ok: false, error: 'Votre compte est suspendu.' };
      }
      const now = new Date().toISOString();
      const request: ProjectRequest = {
        id: generateId('req'),
        code: generateRequestCode(),
        clientId: currentUser.id,
        clientName: currentUser.name,
        clientEmail: currentUser.email,
        clientPhone: currentUser.phone,
        type: input.type,
        projectSubtype: input.projectSubtype,
        projectName: input.projectName.trim(),
        description: input.description.trim(),
        objectives: input.objectives.trim(),
        featuresText: input.featuresText.trim(),
        inspirationLinks: input.inspirationLinks.trim(),
        attachments: input.attachments,
        timeline: input.timeline,
        budget: input.budget,
        status: 'new',
        createdAt: now,
        updatedAt: now,
      };

      const allowReqNotif = db.settings.notificationPrefs?.newRequest ?? true;
      setDb((prev) => ({
        ...prev,
        requests: [
          {
            ...request,
            decisionHistory: [
              createHistoryEntry('Création', 'Demande soumise par le client.', currentUser.name),
            ],
          },
          ...prev.requests,
        ],
        notifications: allowReqNotif
          ? [
              {
                id: generateId('notif'),
                recipientId: 'admin',
                type: 'new_request',
                title: 'Nouvelle demande de projet',
                message: `${currentUser.name} a soumis « ${request.projectName} » (${request.code}).`,
                targetSection: 'requests',
                targetId: request.id,
                read: false,
                createdAt: now,
              },
              ...prev.notifications,
            ]
          : prev.notifications,
        activities: [
          {
            id: generateId('act'),
            type: 'request',
            title: 'Nouvelle demande reçue',
            detail: `${currentUser.name} · ${request.projectName} (${request.type === 'application' ? 'Application' : 'Site web'})`,
            createdAt: now,
          },
          ...prev.activities,
        ],
        auditLogs: [
          createAuditEntry(
            'request_create',
            currentUser.name,
            currentUser.role,
            `Nouvelle demande « ${request.projectName} » (${request.code})`,
            request.projectName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));

      return { ok: true, data: request };
    },
    [currentUser, db.settings.notificationPrefs?.newRequest],
  );

  // Conversations & Messaging
  const ensureConversationForClient = useCallback(
    (client: UserAccount, subject = 'Échange projet'): string => {
      const existing = db.conversations.find((c) => c.clientId === client.id);
      if (existing) return existing.id;
      const now = new Date().toISOString();
      const id = generateId('conv');
      setDb((prev) => {
        if (prev.conversations.some((c) => c.clientId === client.id)) return prev;
        return {
          ...prev,
          conversations: [
            {
              id,
              clientId: client.id,
              clientName: client.name,
              clientHandle: client.handle,
              clientAvatarInitials: client.avatarInitials,
              clientAvatarColor: client.avatarColor,
              subject,
              lastMessageText: 'Nouvelle conversation ouverte',
              lastMessageAt: now,
              unreadByAdmin: 0,
              unreadByClient: 0,
            },
            ...prev.conversations,
          ],
        };
      });
      return id;
    },
    [db.conversations],
  );

  const sendMessage = useCallback(
    (conversationId: string, text: string, attachment?: AttachmentMeta): ActionResult => {
      if (!currentUser || currentUser.status === 'suspended') {
        return { ok: false, error: 'Connexion requise.' };
      }
      const trimmed = text.trim();
      if (!trimmed && !attachment) return { ok: false, error: 'Message vide.' };
      const conv = db.conversations.find((c) => c.id === conversationId);
      if (!conv) return { ok: false, error: 'Conversation introuvable.' };
      if (currentUser.role !== 'admin' && conv.clientId !== currentUser.id) {
        return { ok: false, error: 'Accès non autorisé.' };
      }
      const now = new Date().toISOString();
      const previewText = trimmed || (attachment ? `Fichier : ${attachment.name}` : '');
      const msg = {
        id: generateId('msg'),
        conversationId,
        senderId: currentUser.id,
        senderRole: currentUser.role,
        senderName: currentUser.name,
        text: trimmed,
        attachment,
        createdAt: now,
      };
      const isAdminSender = currentUser.role === 'admin';
      const allowMsgNotif = db.settings.notificationPrefs?.newMessage ?? true;
      setDb((prev) => ({
        ...prev,
        messages: [...prev.messages, msg],
        conversations: prev.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                lastMessageText: previewText,
                lastMessageAt: now,
                unreadByAdmin: isAdminSender ? c.unreadByAdmin : c.unreadByAdmin + 1,
                unreadByClient: isAdminSender ? c.unreadByClient + 1 : c.unreadByClient,
              }
            : c,
        ),
        notifications:
          isAdminSender || allowMsgNotif
            ? [
                {
                  id: generateId('notif'),
                  recipientId: isAdminSender ? conv.clientId : 'admin',
                  type: 'new_message',
                  title: isAdminSender ? 'Message de KING YVAN' : 'Nouveau message client',
                  message: `${currentUser.name} : « ${previewText.slice(0, 72)}${previewText.length > 72 ? '…' : ''} »`,
                  targetSection: 'discussions',
                  targetId: conversationId,
                  read: false,
                  createdAt: now,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
      }));
      return { ok: true };
    },
    [currentUser, db.conversations, db.settings.notificationPrefs?.newMessage],
  );

  const markConversationRead = useCallback(
    (conversationId: string) => {
      if (!currentUser) return;
      const isAdmin = currentUser.role === 'admin';
      setDb((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                unreadByAdmin: isAdmin ? 0 : c.unreadByAdmin,
                unreadByClient: isAdmin ? c.unreadByClient : 0,
              }
            : c,
        ),
      }));
    },
    [currentUser],
  );

  const toggleConversationImportant = useCallback((conversationId: string) => {
    setDb((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === conversationId ? { ...c, isImportant: !c.isImportant } : c,
      ),
    }));
  }, []);

  const toggleConversationArchived = useCallback((conversationId: string) => {
    setDb((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === conversationId ? { ...c, archived: !c.archived } : c,
      ),
    }));
  }, []);

  // Notifications
  const markNotificationRead = useCallback((id: string) => {
    setDb((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    }));
  }, []);

  const toggleNotificationRead = useCallback((id: string) => {
    setDb((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: !n.read } : n)),
    }));
  }, []);

  const toggleNotificationArchived = useCallback((id: string) => {
    setDb((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) =>
        n.id === id ? { ...n, archived: !n.archived, read: true } : n,
      ),
    }));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    if (!currentUser) return;
    const recipient = currentUser.role === 'admin' ? 'admin' : currentUser.id;
    setDb((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) =>
        n.recipientId === recipient && !n.archived ? { ...n, read: true } : n,
      ),
    }));
  }, [currentUser]);

  // Admin-only actions
  const assertAdmin = useCallback((): ActionResult => {
    if (!currentUser || currentUser.role !== 'admin') {
      return { ok: false, error: 'Action réservée aux administrateurs.' };
    }
    return { ok: true };
  }, [currentUser]);

  const upsertProject = useCallback(
    (project: Omit<ProjectItem, 'id' | 'createdAt' | 'baseLikes'> & { id?: string }): ActionResult<ProjectItem> => {
      const check = assertAdmin();
      if (!check.ok) return check as ActionResult<ProjectItem>;
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      // Enforce strict publication rule: never declare a project published if its build failed
      const safeProject: typeof project =
        project.buildStatus && project.buildStatus !== 'succeeded' && project.isPublished
          ? { ...project, isPublished: false, publishStatus: 'unpublished' }
          : project.buildId && project.buildStatus === 'succeeded'
            ? { ...project, publishStatus: project.isPublished ? 'published' : 'unpublished' }
            : project;

      const existingById = safeProject.id
        ? db.projects.find((p) => p.id === safeProject.id)
        : undefined;

      if (existingById) {
        let updated: ProjectItem | undefined;
        setDb((prev) => ({
          ...prev,
          projects: prev.projects.map((p) => {
            if (p.id !== existingById.id) return p;
            updated = {
              ...p,
              ...safeProject,
              id: p.id,
              updatedAt: now,
              history: [
                createHistoryEntry('Modification', `Mise à jour de « ${safeProject.title} »`, actorName),
                ...(p.history ?? []),
              ].slice(0, 30),
            };
            return updated;
          }),
          auditLogs: [
            createAuditEntry(
              'project_update',
              actorName,
              'admin',
              `Modification du projet « ${safeProject.title} »`,
              safeProject.title,
            ),
            ...(prev.auditLogs ?? []),
          ].slice(0, 250),
        }));
        if (updated?.buildId && updated.buildStatus === 'succeeded') {
          if (updated.isPublished) {
            void publishBuildOnServer(updated.buildId, updated).catch(() => {
              void syncSharedProjectMetadata(updated!.id, updated!).catch(() => {});
            });
          } else {
            void syncSharedProjectMetadata(updated.id, updated).catch(() => {});
          }
        }
        return { ok: true, data: updated };
      }
      const created: ProjectItem = {
        ...safeProject,
        id: safeProject.id || generateId('proj'),
        createdAt: now,
        updatedAt: now,
        archived: false,
        history: [
          createHistoryEntry('Création', `Création du projet « ${project.title} »`, actorName),
        ],
        baseLikes: 0,
      };
      const allowPubNotif = db.settings.notificationPrefs?.projectPublished ?? true;
      setDb((prev) => ({
        ...prev,
        projects: [created, ...prev.projects],
        notifications:
          created.isPublished && allowPubNotif
            ? [
                {
                  id: generateId('notif'),
                  recipientId: 'admin',
                  type: 'project_published',
                  title: 'Projet publié',
                  message: `« ${created.title} » est désormais visible dans l’espace client.`,
                  targetSection: 'projects',
                  targetId: created.id,
                  read: false,
                  createdAt: now,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        activities: created.isPublished
          ? [
              {
                id: generateId('act'),
                type: 'publication',
                title: 'Publication d’un projet',
                detail: `${created.title} (${created.type === 'application' ? 'Application' : 'Site web'})`,
                createdAt: now,
              },
              ...prev.activities,
            ]
          : prev.activities,
        auditLogs: [
          createAuditEntry(
            'project_create',
            actorName,
            'admin',
            `Création du projet « ${created.title} » (${created.isPublished ? 'publié' : 'brouillon'})`,
            created.title,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      if (created.buildId && created.buildStatus === 'succeeded') {
        if (created.isPublished) {
          void publishBuildOnServer(created.buildId, created).catch(() => {
            void syncSharedProjectMetadata(created.id, created).catch(() => {});
          });
        } else {
          void syncSharedProjectMetadata(created.id, created).catch(() => {});
        }
      }
      return { ok: true, data: created };
    },
    [assertAdmin, currentUser?.name, db.projects, db.settings.notificationPrefs?.projectPublished],
  );

  const updateProjectStatus = useCallback(
    (projectId: string, status: ProjectStatus): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const actorName = currentUser?.name ?? 'Administrateur';
      const target = db.projects.find((p) => p.id === projectId);
      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                status,
                updatedAt: now,
                history: [
                  createHistoryEntry('Statut', `Statut passé à « ${status} »`, actorName),
                  ...(p.history ?? []),
                ].slice(0, 30),
              }
            : p,
        ),
        auditLogs: target
          ? [
              createAuditEntry(
                'project_update',
                actorName,
                'admin',
                `Changement de statut pour « ${target.title} » : ${status}`,
                target.title,
              ),
              ...(prev.auditLogs ?? []),
            ].slice(0, 250)
          : prev.auditLogs,
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.projects],
  );

  const toggleProjectPublished = useCallback(
    (projectId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.projects.find((p) => p.id === projectId);
      if (!target) return { ok: false, error: 'Projet introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      const nextPublished = !target.isPublished;
      if (nextPublished && target.buildStatus && target.buildStatus !== 'succeeded') {
        return {
          ok: false,
          error:
            target.buildStatus === 'failed'
              ? 'Impossible de publier : la compilation de ce projet a échoué.'
              : 'Impossible de publier : la compilation de ce projet est toujours en cours.',
        };
      }
      const allowPubNotif = db.settings.notificationPrefs?.projectPublished ?? true;
      setDb((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                isPublished: nextPublished,
                publishStatus: p.buildId ? (nextPublished ? 'published' : 'unpublished') : p.publishStatus,
                updatedAt: now,
                history: [
                  createHistoryEntry(
                    nextPublished ? 'Publication' : 'Masquage',
                    nextPublished ? 'Projet publié côté client' : 'Projet repassé en brouillon',
                    actorName,
                  ),
                  ...(p.history ?? []),
                ].slice(0, 30),
              }
            : p,
        ),
        notifications:
          nextPublished && allowPubNotif
            ? [
                {
                  id: generateId('notif'),
                  recipientId: 'admin',
                  type: 'project_published',
                  title: 'Projet publié',
                  message: `« ${target.title} » est désormais visible dans l’espace client.`,
                  targetSection: 'projects',
                  targetId: target.id,
                  read: false,
                  createdAt: now,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        activities: nextPublished
          ? [
              {
                id: generateId('act'),
                type: 'publication',
                title: 'Publication d’un projet',
                detail: `${target.title} est désormais visible dans l’espace client.`,
                createdAt: now,
              },
              ...prev.activities,
            ]
          : prev.activities,
        auditLogs: [
          createAuditEntry(
            'project_publish',
            actorName,
            'admin',
            nextPublished
              ? `Publication de « ${target.title} »`
              : `Dépublication de « ${target.title} »`,
            target.title,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      if (target.buildId) {
        if (nextPublished) {
          void publishBuildOnServer(target.buildId, {
            ...target,
            isPublished: true,
            publishStatus: 'published',
          }).catch(() => {});
        } else {
          void unpublishBuildOnServer(target.buildId).catch(() => {});
        }
      }
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.projects, db.settings.notificationPrefs?.projectPublished],
  );

  const toggleProjectArchived = useCallback(
    (projectId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.projects.find((p) => p.id === projectId);
      if (!target) return { ok: false, error: 'Projet introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      const nextArchived = !target.archived;
      setDb((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                archived: nextArchived,
                isPublished: nextArchived ? false : p.isPublished,
                updatedAt: now,
                history: [
                  createHistoryEntry(
                    nextArchived ? 'Archivage' : 'Restauration',
                    nextArchived ? 'Projet archivé' : 'Projet restauré des archives',
                    actorName,
                  ),
                  ...(p.history ?? []),
                ].slice(0, 30),
              }
            : p,
        ),
        auditLogs: [
          createAuditEntry(
            'project_archive',
            actorName,
            'admin',
            nextArchived
              ? `Archivage du projet « ${target.title} »`
              : `Restauration du projet « ${target.title} »`,
            target.title,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.projects],
  );

  const deleteProject = useCallback(
    (projectId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.projects.find((p) => p.id === projectId);
      const actorName = currentUser?.name ?? 'Administrateur';
      setDb((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        likes: prev.likes.filter((l) => l.projectId !== projectId),
        auditLogs: target
          ? [
              createAuditEntry(
                'project_delete',
                actorName,
                'admin',
                `Suppression définitive du projet « ${target.title} »`,
                target.title,
              ),
              ...(prev.auditLogs ?? []),
            ].slice(0, 250)
          : prev.auditLogs,
      }));
      if (target?.buildId) {
        void deleteSharedProjectOnServer(projectId);
      }
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.projects],
  );

  const updateRequestStatus = useCallback(
    (requestId: string, status: RequestStatus, adminNote?: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const req = db.requests.find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'Demande introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      const notifType =
        status === 'accepted'
          ? 'request_accepted'
          : status === 'rejected'
            ? 'request_rejected'
            : 'request_reviewing';
      const notifTitle =
        status === 'accepted'
          ? 'Demande acceptée'
          : status === 'rejected'
            ? 'Demande refusée'
            : 'Demande en étude';
      const notifMessage =
        status === 'accepted'
          ? `Votre demande « ${req.projectName} » (${req.code}) a été acceptée.`
          : status === 'rejected'
            ? `Votre demande « ${req.projectName} » (${req.code}) n’a pas pu être retenue.`
            : `Votre demande « ${req.projectName} » (${req.code}) est en cours d’étude.`;
      const auditType: AuditActionType =
        status === 'accepted'
          ? 'request_accept'
          : status === 'rejected'
            ? 'request_reject'
            : 'request_update';

      setDb((prev) => ({
        ...prev,
        requests: prev.requests.map((r) =>
          r.id === requestId
            ? {
                ...r,
                status,
                updatedAt: now,
                adminNote: adminNote ?? r.adminNote,
                decisionHistory: [
                  createHistoryEntry(notifTitle, notifMessage, actorName),
                  ...(r.decisionHistory ?? []),
                ].slice(0, 30),
              }
            : r,
        ),
        notifications: [
          {
            id: generateId('notif'),
            recipientId: req.clientId,
            type: notifType,
            title: notifTitle,
            message: notifMessage,
            targetSection: 'profile',
            targetId: req.id,
            read: false,
            createdAt: now,
          },
          ...prev.notifications,
        ],
        auditLogs: [
          createAuditEntry(
            auditType,
            actorName,
            'admin',
            `${notifTitle} : « ${req.projectName} » (${req.code})`,
            req.projectName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.requests],
  );

  const updateRequestNote = useCallback(
    (requestId: string, adminNote: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const req = db.requests.find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'Demande introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        requests: prev.requests.map((r) =>
          r.id === requestId
            ? { ...r, adminNote, updatedAt: now }
            : r,
        ),
        auditLogs: [
          createAuditEntry(
            'request_update',
            actorName,
            'admin',
            `Mise à jour des notes privées pour « ${req.projectName} » (${req.code})`,
            req.projectName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.requests],
  );

  const toggleRequestArchived = useCallback(
    (requestId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const req = db.requests.find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'Demande introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      const nextArchived = !req.archived;
      setDb((prev) => ({
        ...prev,
        requests: prev.requests.map((r) =>
          r.id === requestId
            ? {
                ...r,
                archived: nextArchived,
                updatedAt: now,
                decisionHistory: [
                  createHistoryEntry(
                    nextArchived ? 'Archivage' : 'Restauration',
                    nextArchived ? 'Demande archivée par l’admin.' : 'Demande restaurée.',
                    actorName,
                  ),
                  ...(r.decisionHistory ?? []),
                ].slice(0, 30),
              }
            : r,
        ),
        auditLogs: [
          createAuditEntry(
            'request_archive',
            actorName,
            'admin',
            nextArchived
              ? `Archivage de la demande « ${req.projectName} » (${req.code})`
              : `Restauration de la demande « ${req.projectName} » (${req.code})`,
            req.projectName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.requests],
  );

  const validateClientProject = useCallback(
    (
      requestId: string,
      decision: 'approved' | 'changes_requested',
      note?: string,
    ): ActionResult => {
      if (!currentUser) {
        return { ok: false, error: 'Connectez-vous pour valider votre projet.' };
      }
      const req = db.requests.find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'Projet introuvable.' };
      if (req.clientId !== currentUser.id) {
        return { ok: false, error: 'Action réservée au client propriétaire.' };
      }
      const now = new Date().toISOString();
      const trimmedNote = note?.trim() || undefined;
      setDb((prev) => ({
        ...prev,
        requests: prev.requests.map((r) =>
          r.id === requestId
            ? {
                ...r,
                clientValidation: decision,
                clientValidationNote: trimmedNote,
                clientValidatedAt: now,
                updatedAt: now,
                decisionHistory: [
                  createHistoryEntry(
                    decision === 'approved' ? 'Validé par le client' : 'Ajustements demandés',
                    trimmedNote
                      ? `${currentUser.name} : « ${trimmedNote} »`
                      : decision === 'approved'
                        ? `${currentUser.name} a validé le projet livré.`
                        : `${currentUser.name} a demandé des modifications.`,
                    currentUser.name,
                  ),
                  ...(r.decisionHistory ?? []),
                ].slice(0, 30),
              }
            : r,
        ),
        notifications: [
          {
            id: generateId('notif'),
            recipientId: 'admin',
            type: decision === 'approved' ? 'request_accepted' : 'request_reviewing',
            title:
              decision === 'approved'
                ? 'Projet validé par le client'
                : 'Modifications demandées',
            message:
              decision === 'approved'
                ? `${currentUser.name} a validé le projet « ${req.projectName} » (${req.code}).`
                : `${currentUser.name} souhaite des ajustements sur « ${req.projectName} »${trimmedNote ? ` : « ${trimmedNote.slice(0, 72)}${trimmedNote.length > 72 ? '…' : ''} »` : '.'}`,
            targetSection: 'requests',
            targetId: req.id,
            read: false,
            createdAt: now,
          },
          ...prev.notifications,
        ],
        auditLogs: [
          createAuditEntry(
            decision === 'approved' ? 'request_accept' : 'request_update',
            currentUser.name,
            currentUser.role,
            decision === 'approved'
              ? `Validation client pour « ${req.projectName} » (${req.code})`
              : `Demande d’ajustements client pour « ${req.projectName} » (${req.code})`,
            req.projectName,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [currentUser, db.requests],
  );

  const convertRequestToProject = useCallback(
    (requestId: string): ActionResult<ProjectItem> => {
      const check = assertAdmin();
      if (!check.ok) return check as ActionResult<ProjectItem>;
      const req = db.requests.find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'Demande introuvable.' };
      if (req.status !== 'accepted') {
        return { ok: false, error: 'La demande doit d’abord être acceptée.' };
      }
      const existing = db.projects.find(
        (p) => (req.convertedProjectId && p.id === req.convertedProjectId) || p.linkedRequestId === req.id,
      );
      if (existing) {
        return { ok: true, data: existing };
      }
      const now = new Date().toISOString();
      const features = req.featuresText
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const newProject: ProjectItem = {
        id: generateId('proj'),
        title: req.projectName,
        subtitle:
          req.projectSubtype ??
          (req.type === 'application' ? 'Application sur mesure' : 'Site web sur mesure'),
        category:
          req.projectSubtype === 'Site e-commerce'
            ? 'E-commerce'
            : req.projectSubtype === 'Outil / IA'
              ? 'IA'
              : req.type === 'application'
                ? 'Productivité'
                : 'Vitrine & Portfolio',
        type: req.type,
        artworkKey: req.type === 'application' ? 'gestionPwa' : 'luminaWeb',
        description: req.description,
        objectives: req.objectives || 'Répondre aux besoins exprimés dans le brief client.',
        features: features.length > 0 ? features : ['Interface mobile-first', 'Architecture sécurisée'],
        techStack: req.type === 'application' ? ['React', 'TypeScript', 'Tailwind CSS'] : ['React', 'Vite', 'Tailwind CSS'],
        promptText: `Conçois ${req.projectName} (${req.type === 'application' ? 'application' : 'site web'}) : ${req.description}`,
        codeSnippet: `export const projectBrief = {\n  name: ${JSON.stringify(req.projectName)},\n  type: ${JSON.stringify(req.type)},\n  budget: ${JSON.stringify(req.budget)},\n};`,
        hasDemo: false,
        demoType: req.type === 'application' ? 'gestionPwa' : 'luminaWeb',
        demoAccessMode: 'request_owner',
        isPublished: false, // Rule 9.7: request does NOT automatically become published
        status: 'in_progress',
        linkedClientId: req.clientId,
        linkedClientName: req.clientName,
        linkedRequestId: req.id,
        createdAt: now,
        baseLikes: 0,
      };
      const actorName = currentUser?.name ?? 'Administrateur';
      setDb((prev) => ({
        ...prev,
        projects: [newProject, ...prev.projects],
        requests: prev.requests.map((r) =>
          r.id === req.id
            ? {
                ...r,
                convertedProjectId: newProject.id,
                updatedAt: now,
                decisionHistory: [
                  createHistoryEntry(
                    'Conversion en projet',
                    `Projet privé « ${newProject.title} » créé à partir de la demande.`,
                    actorName,
                  ),
                  ...(r.decisionHistory ?? []),
                ].slice(0, 30),
              }
            : r,
        ),
        auditLogs: [
          createAuditEntry(
            'project_create',
            actorName,
            'admin',
            `Conversion de la demande ${req.code} en projet « ${newProject.title} »`,
            newProject.title,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true, data: newProject };
    },
    [assertAdmin, currentUser?.name, db.requests, db.projects],
  );

  const toggleUserStatus = useCallback(
    (userId: string, reason?: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Utilisateur introuvable.' };
      if (target.role === 'admin') {
        return { ok: false, error: 'Impossible de suspendre un compte administrateur.' };
      }
      const actorName = currentUser?.name ?? 'Administrateur';
      const willSuspend = target.status === 'active';
      const trimmedReason = reason?.trim() || undefined;
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId
            ? {
                ...u,
                status: willSuspend ? 'suspended' : 'active',
                suspensionReason: willSuspend ? trimmedReason : undefined,
              }
            : u,
        ),
        auditLogs: [
          createAuditEntry(
            willSuspend ? 'user_suspend' : 'user_restore',
            actorName,
            'admin',
            willSuspend
              ? `Suspension de ${target.name}${trimmedReason ? ` (${trimmedReason})` : ''}`
              : `Réactivation du compte de ${target.name}`,
            target.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.users],
  );

  const deleteUser = useCallback(
    (userId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Utilisateur introuvable.' };
      if (target.role === 'admin') {
        return { ok: false, error: 'Impossible de supprimer un compte administrateur.' };
      }
      const actorName = currentUser?.name ?? 'Administrateur';
      const now = new Date().toISOString();
      // Soft-delete preserves historical audit logs, requests, and conversations for the admin view
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId ? { ...u, status: 'suspended', deletedAt: now } : u,
        ),
        auditLogs: [
          createAuditEntry(
            'user_delete',
            actorName,
            'admin',
            `Suppression du compte client ${target.name} (${target.email})`,
            target.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.users],
  );

  const restoreUser = useCallback(
    (userId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Utilisateur introuvable.' };
      const actorName = currentUser?.name ?? 'Administrateur';
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId
            ? { ...u, status: 'active', deletedAt: undefined, suspensionReason: undefined }
            : u,
        ),
        auditLogs: [
          createAuditEntry(
            'user_restore',
            actorName,
            'admin',
            `Restauration du compte client ${target.name}`,
            target.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.users],
  );

  const disconnectUserDevice = useCallback(
    (userId: string, deviceId: string): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const target = db.users.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'Utilisateur introuvable.' };
      const device = target.devices?.find((d) => d.id === deviceId);
      if (!device) return { ok: false, error: 'Appareil introuvable.' };
      const now = new Date().toISOString();
      const actorName = currentUser?.name ?? 'Administrateur';
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId
            ? {
                ...u,
                devices: markDeviceDisconnected(u.devices, deviceId, now),
              }
            : u,
        ),
        auditLogs: [
          createAuditEntry(
            'auth_logout',
            actorName,
            'admin',
            `Déconnexion à distance de ${device.label} pour ${target.name}`,
            target.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      if (sessionUserId === userId && deviceId === getOrCreateBrowserDeviceId()) {
        setSessionUserId(null);
      }
      return { ok: true };
    },
    [assertAdmin, currentUser?.name, db.users, sessionUserId],
  );

  const updateSettings = useCallback(
    (patch: Partial<PlatformSettings>): ActionResult => {
      const check = assertAdmin();
      if (!check.ok) return check;
      const actorName = currentUser?.name ?? 'Administrateur';
      const keys = Object.keys(patch).join(', ');
      setDb((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        auditLogs: [
          createAuditEntry(
            'settings_update',
            actorName,
            'admin',
            `Modification des paramètres (${keys || 'général'})`,
            'Paramètres',
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser?.name],
  );

  const changeAdminPassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<ActionResult> => {
      const check = assertAdmin();
      if (!check.ok) return check;
      if (!currentUser) return { ok: false, error: 'Session invalide.' };
      if (newPassword.trim().length < 8) {
        return { ok: false, error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' };
      }
      const res = await serverChangePassword(currentPassword, newPassword.trim());
      if (!res.ok) {
        return { ok: false, error: res.error || 'Modification impossible.' };
      }
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id ? { ...u, password: '' } : u,
        ),
        auditLogs: [
          createAuditEntry(
            'password_change',
            currentUser.name,
            'admin',
            'Modification du mot de passe administrateur (vérifiée côté serveur)',
            currentUser.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [assertAdmin, currentUser],
  );

  const changeOwnPassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<ActionResult> => {
      if (!currentUser || currentUser.status === 'suspended' || currentUser.deletedAt) {
        return { ok: false, error: 'Connexion requise.' };
      }
      if (newPassword.trim().length < 8) {
        return { ok: false, error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' };
      }
      const res = await serverChangePassword(currentPassword, newPassword.trim());
      if (!res.ok) {
        return { ok: false, error: res.error || 'Modification impossible.' };
      }
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id ? { ...u, password: '' } : u,
        ),
        auditLogs: [
          createAuditEntry(
            'password_change',
            currentUser.name,
            currentUser.role,
            `Modification du mot de passe vérifiée côté serveur (${currentUser.email})`,
            currentUser.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      return { ok: true };
    },
    [currentUser],
  );

  const disconnectOwnDevice = useCallback(
    (deviceId: string): ActionResult => {
      if (!currentUser || currentUser.status === 'suspended' || currentUser.deletedAt) {
        return { ok: false, error: 'Connexion requise.' };
      }
      const device = currentUser.devices?.find((d) => d.id === deviceId);
      if (!device) return { ok: false, error: 'Appareil introuvable.' };
      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === currentUser.id
            ? {
                ...u,
                devices: markDeviceDisconnected(u.devices, deviceId, now),
              }
            : u,
        ),
        auditLogs: [
          createAuditEntry(
            'auth_logout',
            currentUser.name,
            currentUser.role,
            `Déconnexion de l’appareil ${device.label}`,
            currentUser.name,
          ),
          ...(prev.auditLogs ?? []),
        ].slice(0, 250),
      }));
      if (deviceId === getOrCreateBrowserDeviceId()) {
        setSessionUserId(null);
      }
      return { ok: true };
    },
    [currentUser],
  );

  const resetDemoData = useCallback(() => {
    setDb(normalizeDatabase(SEED_DATABASE));
    setSessionUserId(null);
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore
    }
  }, []);

  return {
    db,
    currentUser,
    login,
    googleLogin,
    demoLogin,
    claimAdmin,
    register,
    logout,
    updateProfile,
    toggleLike,
    isProjectLiked,
    getProjectLikesCount,
    submitProjectRequest,
    ensureConversationForClient,
    sendMessage,
    markConversationRead,
    toggleConversationImportant,
    toggleConversationArchived,
    markNotificationRead,
    toggleNotificationRead,
    toggleNotificationArchived,
    markAllNotificationsRead,
    upsertProject,
    updateProjectStatus,
    toggleProjectPublished,
    toggleProjectArchived,
    deleteProject,
    updateRequestStatus,
    updateRequestNote,
    toggleRequestArchived,
    validateClientProject,
    convertRequestToProject,
    toggleUserStatus,
    deleteUser,
    restoreUser,
    disconnectUserDevice,
    updateSettings,
    changeAdminPassword,
    changeOwnPassword,
    disconnectOwnDevice,
    resetDemoData,
    syncSharedProjectsFromServer,
  };
}

function uFallbackColor(color: string): string {
  return color || '#166534';
}
