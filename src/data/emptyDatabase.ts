import type { AppDatabase } from '../types';

/**
 * Clean production initial state with zero fake users, projects, likes,
 * requests, messages, notifications, or invented statistics.
 * Real published projects sync automatically from the server; real users,
 * requests, likes, and messages are created solely by real actions.
 */
export const EMPTY_DATABASE: AppDatabase = {
  users: [],
  projects: [],
  requests: [],
  likes: [],
  conversations: [],
  messages: [],
  notifications: [],
  activities: [],
  auditLogs: [],
  settings: {
    platformName: 'KING YVAN',
    tagline: 'Plateforme d’expériences numériques & projets sur mesure',
    contactEmail: '',
    responseSlaText: 'Vous serez contacté sous 24 heures ouvrées.',
    allowPublicRegistration: true,
    maintenanceNotice: '',
    maintenanceEnabled: false,
    maintenanceMessage: '',
    maintenanceEta: '',
    maintenanceModules: {},
    accentColor: '#20D65A',
    notificationPrefs: {
      newRequest: true,
      newUser: true,
      newMessage: true,
      projectPublished: true,
    },
  },
};
