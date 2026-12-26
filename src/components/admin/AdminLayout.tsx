import { useState, type ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Folder,
  Inbox,
  LogOut,
  Menu,
  MessageCircle,
  Settings,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import type { AdminTab, UserAccount } from '../../types';
import { LogoMark } from '../Logo';

interface AdminLayoutProps {
  activeTab: AdminTab;
  currentUser: UserAccount;
  unreadNotifications: number;
  unreadMessages: number;
  newRequestsCount: number;
  onSelectTab: (tab: AdminTab) => void;
  onBackToClient: () => void;
  onLogout: () => void;
  children: ReactNode;
}

interface NavItem {
  id: AdminTab;
  label: string;
  icon: typeof Folder;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'projects', label: 'Projets', icon: Folder },
  { id: 'requests', label: 'Demandes', icon: Inbox },
  { id: 'users', label: 'Utilisateurs', icon: Users },
  { id: 'discussions', label: 'Discussions', icon: MessageCircle },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'reports', label: 'Rapports', icon: BarChart3 },
  { id: 'activity', label: 'Journal d’activité', icon: Activity },
  { id: 'security', label: 'Sécurité', icon: ShieldCheck },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

export function AdminLayout({
  activeTab,
  unreadNotifications,
  unreadMessages,
  newRequestsCount,
  onSelectTab,
  onBackToClient,
  onLogout,
  children,
}: AdminLayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Administration';

  const navigateTo = (tab: AdminTab) => {
    onSelectTab(tab);
    setDrawerOpen(false);
  };

  const renderSidebar = (isMobileDrawer: boolean) => (
    <div
      className={`flex flex-col h-full bg-[#0B0E0C] border-r border-white/[0.08] ${
        isMobileDrawer ? 'rounded-r-3xl shadow-[20px_0_60px_rgba(0,0,0,0.85)]' : ''
      }`}
    >
      {/* Top Header with Close Button + Large Brand Lockup */}
      <div className="relative px-5 pt-5 pb-4 shrink-0">
        {isMobileDrawer && (
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="absolute top-4 right-4 w-9 h-9 rounded-xl bg-[#151A17] border border-white/[0.08] flex items-center justify-center text-[#B8C2BC] hover:text-white hover:border-white/[0.18] transition-colors"
            aria-label="Fermer le menu"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className={`flex items-center gap-3.5 ${isMobileDrawer ? 'pt-7 pb-1' : 'pt-1 pb-2'}`}>
          <div className="shrink-0 drop-shadow-[0_0_18px_rgba(32,214,90,0.32)]">
            <LogoMark className="w-11 h-10" />
          </div>
          <div className="min-w-0">
            <div className="font-display font-extrabold text-[22px] leading-none tracking-[0.04em] text-white whitespace-nowrap">
              KING YVAN
            </div>
            <p className="text-[9.5px] font-medium tracking-[0.14em] text-[#9BA59F] mt-1.5 whitespace-nowrap">
              DIGITAL EXPERIENCE PLATFORM
            </p>
          </div>
        </div>
      </div>

      {/* Flat Navigation Menu */}
      <nav
        className="flex-1 overflow-y-auto no-scrollbar px-3.5 py-2 space-y-1"
        aria-label="Navigation administrateur"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`group relative w-full flex items-center rounded-xl transition-colors ${
                isActive
                  ? 'bg-[#102418] text-white'
                  : 'text-[#DCE3DF] hover:bg-[#131815]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="w-1 h-7 rounded-r-full bg-[#22E564] shrink-0"
                />
              )}

              <span
                className={`flex-1 flex items-center gap-3 py-2.5 text-left min-w-0 ${
                  isActive ? 'pl-2.5 pr-2' : 'pl-3.5 pr-2'
                }`}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-[#22E564]'
                      : 'text-[#B8C2BC] group-hover:text-white'
                  }`}
                />
                <span className="text-[13.5px] font-semibold truncate">{item.label}</span>
              </span>

              {item.id === 'requests' && newRequestsCount > 0 && (
                <span className="mr-3 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#10301C] border border-[#20D65A]/45 text-[#3BE675] text-[11px] font-semibold flex items-center justify-center tabular-nums">
                  {newRequestsCount}
                </span>
              )}

              {item.id === 'discussions' && unreadMessages > 0 && (
                <span className="mr-3 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#20D65A] text-[#080A09] text-[11px] font-bold flex items-center justify-center tabular-nums">
                  {unreadMessages}
                </span>
              )}

              {item.id === 'notifications' && unreadNotifications > 0 && (
                <span className="mr-3 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#1B2A20] border border-[#20D65A]/40 text-[#7EF0A2] text-[11px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadNotifications}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Profile / Client Space Switch + Logout Buttons */}
      <div className="p-3.5 shrink-0 border-t border-white/[0.06] space-y-2">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            onBackToClient();
          }}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#102418] border border-[#20D65A]/35 hover:bg-[#14301F] hover:border-[#20D65A]/70 text-[13px] font-semibold text-[#7EF0A2] hover:text-white transition-colors"
        >
          <User className="w-4 h-4 shrink-0 text-[#22E564]" />
          <span>Profil · Espace client</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#181212] border border-[#4D2A28] hover:bg-[#241615] hover:border-[#7A3A36] text-[13px] font-medium text-[#E57368] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Se déconnecter</span>
        </button>
      </div>
    </div>
  );

  const isFullBleed = activeTab === 'discussions';

  return (
    <div
      className={`bg-[#080A09] flex overflow-x-hidden ${
        isFullBleed ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'
      }`}
    >
      {/* Desktop permanent vertical sidebar */}
      <aside className="hidden lg:block w-[272px] xl:w-[280px] shrink-0 sticky top-0 h-[100dvh]">
        {renderSidebar(false)}
      </aside>

      {/* Mobile slide-over vertical navigation drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-black/75 backdrop-blur-sm animate-ky-in">
          <div className="w-[300px] max-w-[85vw] h-full">{renderSidebar(true)}</div>
          <div className="flex-1" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-3.5 sm:px-5 lg:px-8 border-b border-[#1A211D] bg-[#080A09]/95 backdrop-blur-md flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] flex items-center justify-center text-white shrink-0"
              aria-label="Ouvrir le menu administrateur"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] text-[#20D65A] font-medium">Administration</p>
              <h1 className="font-display font-bold text-base sm:text-lg text-white truncate">
                {activeLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBackToClient}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl bg-[#141816] border border-[#26302B] text-xs font-medium text-white hover:border-[#20D65A] transition-colors whitespace-nowrap"
            >
              <User className="w-3.5 h-3.5 text-[#22E564] shrink-0" />
              <span className="sm:hidden">Profil</span>
              <span className="hidden sm:inline">Voir l’espace client</span>
            </button>
          </div>
        </header>

        <main
          className={
            isFullBleed
              ? 'flex-1 min-h-0 min-w-0 w-full overflow-hidden'
              : 'flex-1 p-3.5 sm:p-5 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0'
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
}
