export type UserRole = 'client' | 'admin';
export type UserStatus = 'active' | 'suspended';

export type ProjectType = 'application' | 'website';
export type ProjectStatus = 'in_progress' | 'completed' | 'cancelled';

export type ProjectCategory =
  | 'E-commerce'
  | 'IA'
  | 'Productivité'
  | 'Gestion PWA'
  | 'Fintech'
  | 'Vitrine & Portfolio';

export type ArtworkKey =
  | 'ecommerce3d'
  | 'aiPrompt'
  | 'immo360'
  | 'gestionPwa'
  | 'kofiPay'
  | 'maisonEbene'
  | 'luminaWeb'
  | 'agriTrack';

export type DemoType =
  | 'ecommerce3d'
  | 'aiPrompt'
  | 'immo360'
  | 'gestionPwa'
  | 'kofiPay'
  | 'maisonEbene'
  | 'luminaWeb';

export type DemoAccessMode = 'everyone' | 'authenticated' | 'request_owner' | 'selected_users';

export type RequestStatus = 'new' | 'reviewing' | 'accepted' | 'rejected';

export interface HistoryEntry {
  id: string;
  action: string;
  detail: string;
  actorName: string;
  createdAt: string;
}

export interface DeviceSession {
  id: string;
  label: string;
  deviceName?: string;
  deviceType: 'desktop' | 'mobile' | 'tablet';
  os: string;
  browser: string;
  ip?: string;
  screen?: string;
  language?: string;
  timezone?: string;
  location?: string;
  userAgent: string;
  isConnected: boolean;
  firstSeenAt: string;
  lastActiveAt: string;
  disconnectedAt?: string;
}

export interface UserAccount {
  id: string;
  name: string;
  handle: string;
  email: string;
  password: string;
  phone?: string;
  bio: string;
  location: string;
  website?: string;
  avatarInitials: string;
  avatarColor: string;
  avatarUrl?: string;
  role: UserRole;
  status: UserStatus;
  verified: boolean;
  createdAt: string;
  lastActiveAt: string;
  deletedAt?: string;
  suspensionReason?: string;
  devices?: DeviceSession[];
}

export type BuildErrorCode =
  | 'invalid_archive'
  | 'archive_too_large'
  | 'missing_package_json'
  | 'dependency_install_error'
  | 'typescript_error'
  | 'vite_error'
  | 'build_error'
  | 'storage_error'
  | 'publish_error'
  | 'network_error'
  | 'server_error';

export type BuildStatus =
  | 'queued'
  | 'extracting'
  | 'installing'
  | 'building'
  | 'verifying'
  | 'succeeded'
  | 'failed';

export type PublishStatus = 'unpublished' | 'published';

export interface ProjectItem {
  id: string;
  title: string;
  subtitle: string;
  category: ProjectCategory;
  type: ProjectType;
  artworkKey: ArtworkKey;
  description: string;
  objectives: string;
  features: string[];
  techStack: string[];
  promptText: string;
  codeSnippet: string;
  hasDemo: boolean;
  demoType: DemoType;
  demoUrl?: string;
  demoAccessMode?: DemoAccessMode;
  allowedDemoUserIds?: string[];
  allowDownload?: boolean;
  videoLabel?: string;
  isPublished: boolean;
  status: ProjectStatus;
  linkedClientId?: string;
  linkedClientName?: string;
  linkedRequestId?: string;
  createdAt: string;
  updatedAt?: string;
  archived?: boolean;
  history?: HistoryEntry[];
  importedFile?: AttachmentMeta;
  buildId?: string;
  buildVersion?: number;
  buildStatus?: BuildStatus;
  publishStatus?: PublishStatus;
  previewUrl?: string;
  lastBuiltAt?: string;
  buildFramework?: string;
  buildPackageManager?: string;
  buildErrorCode?: BuildErrorCode;
  buildErrorMessage?: string;
  hasSourceArchive?: boolean;
  sourceFileCount?: number;
  baseLikes: number;
}

export type PreviewKind = 'html' | 'svg' | 'image' | 'pdf' | 'text' | 'unsupported';

export interface AttachmentMeta {
  id: string;
  name: string;
  size: number;
  type: string;
  previewKind?: PreviewKind;
}

export interface ProjectRequest {
  id: string;
  code: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  clientPhone?: string;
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
  referenceProjectId?: string;
  referenceProjectTitle?: string;
  referenceProjectType?: ProjectType;
  referenceProjectCategory?: string;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
  convertedProjectId?: string;
  adminNote?: string;
  archived?: boolean;
  decisionHistory?: HistoryEntry[];
  clientValidation?: ClientValidationStatus;
  clientValidationNote?: string;
  clientValidatedAt?: string;
}

export type ClientValidationStatus = 'pending' | 'approved' | 'changes_requested';

export interface LikeRecord {
  userId: string;
  projectId: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderRole: UserRole;
  senderName: string;
  text: string;
  attachment?: AttachmentMeta;
  createdAt: string;
}

export interface Conversation {
  id: string;
  clientId: string;
  clientName: string;
  clientHandle: string;
  clientAvatarInitials: string;
  clientAvatarColor: string;
  subject: string;
  lastMessageText: string;
  lastMessageAt: string;
  unreadByAdmin: number;
  unreadByClient: number;
  isImportant?: boolean;
  archived?: boolean;
}

export type NotificationType =
  | 'new_user'
  | 'new_request'
  | 'request_accepted'
  | 'request_rejected'
  | 'request_reviewing'
  | 'new_message'
  | 'project_published';

export interface NotificationItem {
  id: string;
  recipientId: string; // 'admin' or specific user.id
  type: NotificationType;
  title: string;
  message: string;
  targetSection: 'dashboard' | 'projects' | 'requests' | 'users' | 'discussions' | 'profile';
  targetId?: string;
  read: boolean;
  archived?: boolean;
  createdAt: string;
}

export interface ActivityEvent {
  id: string;
  type: 'registration' | 'request' | 'publication';
  title: string;
  detail: string;
  createdAt: string;
}

export type AuditActionType =
  | 'auth_login'
  | 'auth_logout'
  | 'project_create'
  | 'project_update'
  | 'project_publish'
  | 'project_archive'
  | 'project_delete'
  | 'request_create'
  | 'request_update'
  | 'request_accept'
  | 'request_reject'
  | 'request_archive'
  | 'user_suspend'
  | 'user_restore'
  | 'user_update'
  | 'user_delete'
  | 'settings_update'
  | 'password_change';

export interface AuditLogEntry {
  id: string;
  actionType: AuditActionType;
  actorName: string;
  actorRole: UserRole;
  targetName?: string;
  description: string;
  result: 'success' | 'error';
  createdAt: string;
}

export interface NotificationPreferences {
  newRequest: boolean;
  newUser: boolean;
  newMessage: boolean;
  projectPublished: boolean;
}

export interface PlatformSettings {
  platformName: string;
  tagline: string;
  contactEmail: string;
  responseSlaText: string;
  allowPublicRegistration: boolean;
  maintenanceNotice: string;
  maintenanceEnabled?: boolean;
  maintenanceMessage?: string;
  maintenanceEta?: string;
  maintenanceModules?: Partial<Record<ClientTab, boolean>>;
  accentColor?: string;
  notificationPrefs?: NotificationPreferences;
}

export interface AppDatabase {
  users: UserAccount[];
  projects: ProjectItem[];
  requests: ProjectRequest[];
  likes: LikeRecord[];
  conversations: Conversation[];
  messages: ChatMessage[];
  notifications: NotificationItem[];
  activities: ActivityEvent[];
  auditLogs?: AuditLogEntry[];
  settings: PlatformSettings;
}

export type ClientTab = 'accueil' | 'explorer' | 'projet' | 'discussions' | 'profil';
export type AdminTab =
  | 'dashboard'
  | 'projects'
  | 'requests'
  | 'users'
  | 'discussions'
  | 'notifications'
  | 'reports'
  | 'activity'
  | 'security'
  | 'settings';
