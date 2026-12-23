import { RefreshCw, X } from 'lucide-react';

interface PWAUpdateBannerProps {
  visible: boolean;
  isUpdating: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}

/**
 * Discreet update toast shown only when a new Service Worker version is waiting.
 * Never interrupts ongoing user work or forces automatic reloads.
 */
export function PWAUpdateBanner({
  visible,
  isUpdating,
  onUpdate,
  onDismiss,
}: PWAUpdateBannerProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-3 right-3 sm:left-auto sm:right-5 sm:w-[360px] z-[65] rounded-2xl bg-[#102917]/95 backdrop-blur-md border border-[#20D65A]/45 shadow-2xl p-3.5 animate-ky-in"
    >
      <div className="flex items-start gap-3">
        <span className="w-8 h-8 rounded-xl bg-[#20D65A]/20 flex items-center justify-center text-[#20D65A] shrink-0 mt-0.5">
          <RefreshCw className={`w-4 h-4 ${isUpdating ? 'animate-spin' : ''}`} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-white">Nouvelle version disponible</p>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Ignorer pour le moment"
              className="p-1 -mr-1 -mt-1 rounded-lg text-[#9BA59F] hover:text-white transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-[#C4D3C9] mt-0.5">
            Actualisez quand vous êtes prêt pour profiter des améliorations.
          </p>
          <div className="flex items-center gap-2 mt-2.5">
            <button
              type="button"
              disabled={isUpdating}
              onClick={onUpdate}
              className="px-3.5 py-1.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] text-xs font-bold transition-colors"
            >
              {isUpdating ? 'Mise à jour…' : 'Mettre à jour'}
            </button>
            <button
              type="button"
              disabled={isUpdating}
              onClick={onDismiss}
              className="px-3 py-1.5 rounded-xl border border-[#2C4735] text-xs font-medium text-[#C8D8CE] hover:bg-[#173621] transition-colors"
            >
              Plus tard
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
