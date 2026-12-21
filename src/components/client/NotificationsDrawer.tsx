import { Bell, CheckCheck, X } from 'lucide-react';
import type { NotificationItem } from '../../types';
import { formatRelativeDate } from '../../utils/formatters';

interface NotificationsDrawerProps {
  open: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (item: NotificationItem) => void;
}

export function NotificationsDrawer({
  open,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
}: NotificationsDrawerProps) {
  if (!open) return null;

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm animate-ky-in"
      role="dialog"
      aria-modal="true"
      aria-label="Notifications"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md h-full bg-[#0E1210] border-l border-[#222925] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#1E2521] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-[#20D65A]" />
            <h2 className="font-display font-bold text-base text-white">Notifications</h2>
            {unreadCount > 0 && (
              <span className="text-xs font-mono text-[#20D65A] tabular-nums">
                ({unreadCount})
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-xs text-[#9BA59F] hover:text-[#20D65A] px-2 py-1 rounded-lg"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tout lire
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-[#9BA59F] hover:text-white hover:bg-[#19201C]"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1A211D]">
          {notifications.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#9BA59F]">
              Aucune notification pour le moment.
            </div>
          ) : (
            notifications.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  onMarkRead(item.id);
                  onNavigate(item);
                  onClose();
                }}
                className={`w-full text-left px-5 py-4 hover:bg-[#141A16] transition-colors flex items-start gap-3 ${
                  item.read ? 'opacity-70' : 'bg-[#0F1B13]/60'
                }`}
              >
                <span
                  className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                    item.read ? 'bg-[#343F39]' : 'bg-[#20D65A]'
                  }`}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                    <span className="text-[10px] text-[#6E7872] shrink-0">
                      {formatRelativeDate(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[#9BA59F] leading-relaxed">{item.message}</p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
