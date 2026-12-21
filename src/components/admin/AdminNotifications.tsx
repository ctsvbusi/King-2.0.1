import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  Clock,
  Inbox,
  Mail,
  MailOpen,
  MessageCircle,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type { NotificationItem, NotificationType } from '../../types';
import { formatFullDate, formatMessageTime, formatRelativeDate } from '../../utils/formatters';

interface AdminNotificationsProps {
  notifications: NotificationItem[];
  onMarkRead: (id: string) => void;
  onToggleRead: (id: string) => void;
  onToggleArchived: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (item: NotificationItem) => void;
}

type NotifFilter = 'all' | 'unread' | 'read' | 'history';

function getNotifMeta(type: NotificationType): {
  icon: typeof Bell;
  boxClass: string;
} {
  switch (type) {
    case 'new_user':
      return {
        icon: UserPlus,
        boxClass: 'bg-[#102917] border-[#1E4C2D] text-[#20D65A]',
      };
    case 'new_request':
      return {
        icon: Inbox,
        boxClass: 'bg-[#102917] border-[#1E4C2D] text-[#20D65A]',
      };
    case 'new_message':
      return {
        icon: MessageCircle,
        boxClass: 'bg-[#0F2417] border-[#1F5530] text-[#4ADE80]',
      };
    case 'request_accepted':
      return {
        icon: CheckCircle2,
        boxClass: 'bg-[#102917] border-[#1E4C2D] text-[#4ADE80]',
      };
    case 'request_reviewing':
      return {
        icon: Clock,
        boxClass: 'bg-[#2B2210] border-[#4B3A18] text-[#FBBF24]',
      };
    case 'request_rejected':
      return {
        icon: XCircle,
        boxClass: 'bg-[#2A1515] border-[#4A2222] text-[#F87171]',
      };
    case 'project_published':
      return {
        icon: Briefcase,
        boxClass: 'bg-[#102917] border-[#1E4C2D] text-[#20D65A]',
      };
  }
}

export function AdminNotifications({
  notifications,
  onMarkRead,
  onToggleRead,
  onToggleArchived,
  onMarkAllRead,
  onNavigate,
}: AdminNotificationsProps) {
  const [filter, setFilter] = useState<NotifFilter>('all');

  const activeNotifs = notifications.filter((n) => !n.archived);
  const archivedNotifs = notifications.filter((n) => n.archived);
  const unreadCount = activeNotifs.filter((n) => !n.read).length;
  const readCount = activeNotifs.filter((n) => n.read).length;

  const visible =
    filter === 'unread'
      ? activeNotifs.filter((n) => !n.read)
      : filter === 'read'
        ? activeNotifs.filter((n) => n.read)
        : filter === 'history'
          ? archivedNotifs
          : activeNotifs;

  const filterTabs: { id: NotifFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Toutes', count: activeNotifs.length },
    { id: 'unread', label: 'Non lues', count: unreadCount },
    { id: 'read', label: 'Lues', count: readCount },
    { id: 'history', label: 'Historique', count: archivedNotifs.length },
  ];

  return (
    <div className="space-y-5 animate-ky-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-xl text-white flex items-center gap-2">
            Notifications
            {unreadCount > 0 && (
              <span className="text-xs font-mono text-[#20D65A] tabular-nums">
                ({unreadCount})
              </span>
            )}
          </h2>
          <p className="text-xs text-[#9BA59F] mt-0.5">
            Événements réels liés aux inscriptions, demandes, publications et messages.
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#141816] border border-[#26302B] text-xs font-medium text-white hover:border-[#20D65A] transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            <CheckCheck className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
            Tout marquer comme lu
          </button>
        )}
      </div>

      {/* Category tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {filterTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 transition-colors tabular-nums ${
              filter === tab.id
                ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
            }`}
          >
            {tab.label} ({tab.count})
          </button>
        ))}
      </div>

      <div className="rounded-2xl bg-[#101412] border border-[#222925] overflow-hidden divide-y divide-[#1A211D]">
        {visible.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Bell className="w-7 h-7 text-[#6E7872] mx-auto" />
            <p className="text-sm text-[#9BA59F]">Aucune notification dans cette catégorie.</p>
          </div>
        ) : (
          visible.map((item) => {
            const meta = getNotifMeta(item.type);
            const Icon = meta.icon;
            return (
              <div
                key={item.id}
                className={`px-4 sm:px-5 py-4 flex items-start gap-3.5 transition-colors ${
                  item.read ? 'opacity-80 hover:bg-[#141916]' : 'bg-[#0F1B13]/70 hover:bg-[#132218]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!item.read) onMarkRead(item.id);
                    onNavigate(item);
                  }}
                  className="flex-1 min-w-0 flex items-start gap-3.5 text-left"
                >
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${meta.boxClass}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                        {!item.read && (
                          <span
                            className="w-2 h-2 rounded-full bg-[#20D65A] shrink-0"
                            aria-label="Non lue"
                          />
                        )}
                      </div>
                      <span className="text-[11px] text-[#6E7872] shrink-0 whitespace-nowrap tabular-nums">
                        {formatRelativeDate(item.createdAt)} · {formatFullDate(item.createdAt)} à{' '}
                        {formatMessageTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#9BA59F] leading-relaxed break-words">
                      {item.message}
                    </p>
                  </div>
                </button>

                {/* Row actions: read/unread + archive/restore */}
                <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                  {!item.archived && (
                    <button
                      type="button"
                      onClick={() => onToggleRead(item.id)}
                      className="p-2 rounded-lg bg-[#161C18] border border-[#26302B] text-[#9BA59F] hover:text-white hover:border-[#20D65A]/60 transition-colors"
                      title={item.read ? 'Marquer comme non lue' : 'Marquer comme lue'}
                      aria-label={item.read ? 'Marquer comme non lue' : 'Marquer comme lue'}
                    >
                      {item.read ? (
                        <Mail className="w-3.5 h-3.5" />
                      ) : (
                        <MailOpen className="w-3.5 h-3.5 text-[#20D65A]" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleArchived(item.id)}
                    className="p-2 rounded-lg bg-[#161C18] border border-[#26302B] text-[#9BA59F] hover:text-white hover:border-[#20D65A]/60 transition-colors"
                    title={item.archived ? 'Restaurer' : 'Archiver'}
                    aria-label={item.archived ? 'Restaurer' : 'Archiver'}
                  >
                    {item.archived ? (
                      <ArchiveRestore className="w-3.5 h-3.5 text-[#20D65A]" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
