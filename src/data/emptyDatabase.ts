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
    platformName: 'DJASSA',
    tagline: 'Marketplace sociale & expériences numériques',
    contactEmail: '',
    responseSlaText: 'Vous serez contacté sous 24 heures ouvrées.',
    allowPublicRegistration: false,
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
