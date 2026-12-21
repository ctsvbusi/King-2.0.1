import type { ProjectStatus, RequestStatus } from '../types';

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "À l'instant";
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Il y a ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Hier';
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export function formatFullDate(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateSeparator(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return "Aujourd'hui";
  if (date.toDateString() === yesterday.toDateString()) return 'Hier';
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
  });
}

export function formatCompactNumber(n: number): string {
  if (n >= 1000) {
    const val = (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1);
    return `${val}K`;
  }
  return String(n);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function getProjectStatusMeta(status: ProjectStatus): {
  label: string;
  textClass: string;
  bgClass: string;
  dotClass: string;
} {
  switch (status) {
    case 'in_progress':
      return {
        label: 'En cours',
        textClass: 'text-[#60E288]',
        bgClass: 'bg-[#11301B] border-[#1F5530]',
        dotClass: 'bg-[#20D65A]',
      };
    case 'completed':
      return {
        label: 'Terminé',
        textClass: 'text-[#C8D3CC]',
        bgClass: 'bg-[#1B221E] border-[#2E3832]',
        dotClass: 'bg-[#9BA59F]',
      };
    case 'cancelled':
      return {
        label: 'Annulé',
        textClass: 'text-[#F87171]',
        bgClass: 'bg-[#2A1515] border-[#4A2222]',
        dotClass: 'bg-[#EF4444]',
      };
  }
}

export function getRequestStatusMeta(status: RequestStatus): {
  label: string;
  textClass: string;
  bgClass: string;
} {
  switch (status) {
    case 'new':
      return {
        label: 'Nouvelle',
        textClass: 'text-[#20D65A]',
        bgClass: 'bg-[#0F2A18] border-[#1F5130]',
      };
    case 'reviewing':
      return {
        label: 'En étude',
        textClass: 'text-[#FBBF24]',
        bgClass: 'bg-[#2B2210] border-[#4B3A18]',
      };
    case 'accepted':
      return {
        label: 'Acceptée',
        textClass: 'text-[#4ADE80]',
        bgClass: 'bg-[#11301B] border-[#236038]',
      };
    case 'rejected':
      return {
        label: 'Refusée',
        textClass: 'text-[#F87171]',
        bgClass: 'bg-[#2A1515] border-[#4A2222]',
      };
  }
}

export function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function generateRequestCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `KY-${num}`;
}

export const TIMELINE_OPTIONS = [
  'Urgent',
  'Moins de 2 semaines',
  '2 à 4 semaines',
  '1 à 2 mois',
  '3 mois ou plus',
  'Flexible, sans date précise',
] as const;

export const BUDGET_OPTIONS = [
  'Moins de 50 000 FCFA',
  '50 000 à 100 000 FCFA',
  '100 000 à 250 000 FCFA',
  '250 000 à 500 000 FCFA',
  '500 000 à 1 000 000 FCFA',
  'Plus de 1 000 000 FCFA',
  'Budget à discuter',
] as const;

export const EXPLORE_CATEGORIES = [
  'Tout',
  'E-commerce',
  'IA',
  'Productivité',
  'Gestion PWA',
  'Fintech',
  'Vitrine & Portfolio',
] as const;
