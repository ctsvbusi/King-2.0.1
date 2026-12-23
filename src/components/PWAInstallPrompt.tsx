import {
  CheckCircle2,
  Download,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import type { PWAInstallState } from '../hooks/usePWAInstall';

interface PWAInstallBannerProps {
  pwa: PWAInstallState;
  onNotify?: (message: string) => void;
}

/**
 * Discreet install banner for Android/Desktop (native prompt) and iOS Safari (guided instructions).
 * Never overlaps the mobile bottom navigation bar and respects user dismissal cooldown.
 */
export function PWAInstallBanner({ pwa, onNotify }: PWAInstallBannerProps) {
  if (!pwa.showInstallBanner) return null;

  const handleInstallClick = async () => {
    const result = await pwa.promptInstall();
    if (result === 'accepted') {
      onNotify?.('KING YVAN a été installée sur votre appareil.');
    }
  };

  return (
    <aside
      aria-label="Installer l’application KING YVAN"
      className="fixed bottom-20 lg:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:w-[368px] z-40 rounded-2xl bg-[#121614]/95 backdrop-blur-md border border-[#222925] shadow-[0_18px_50px_rgba(0,0,0,0.65)] p-3.5 animate-ky-in"
    >
      <div className="flex items-start gap-3">
        <img
          src="/pwa-192x192.png"
          alt="Icône KING YVAN"
          width={44}
          height={44}
          className="w-11 h-11 rounded-xl object-cover shrink-0 bg-black shadow-[0_0_20px_-6px_rgba(32,214,90,0.45)]"
        />

        <div className="min-w-0 flex-1 pr-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-bold text-sm text-white truncate">
              Installer KING YVAN
            </h2>
            <button
              type="button"
              onClick={pwa.dismissBanner}
              aria-label="Fermer la proposition d’installation"
              className="p-1 -mr-1 -mt-1 rounded-lg text-[#78827C] hover:text-white hover:bg-[#1C231F] transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-[#9BA59F] leading-relaxed mt-0.5">
            {pwa.canNativeInstall
              ? 'Accès rapide depuis votre écran d’accueil, en plein écran.'
              : 'Ajoutez l’application sur votre écran d’accueil iPhone ou iPad.'}
          </p>

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-bold transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {pwa.canNativeInstall ? 'Installer l’application' : 'Comment installer'}
            </button>
            <button
              type="button"
              onClick={pwa.dismissBanner}
              className="px-3 py-2 rounded-xl border border-[#262F2A] text-xs font-medium text-[#A8B2AC] hover:text-white hover:bg-[#1A201D] transition-colors"
            >
              Plus tard
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

interface IOSInstallGuideModalProps {
  open: boolean;
  isIOSSafari: boolean;
  onClose: () => void;
}

/**
 * Step-by-step French installation guide for iPhone and iPad Safari.
 */
export function IOSInstallGuideModal({ open, isIOSSafari, onClose }: IOSInstallGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 animate-ky-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#121614] border border-[#222925] shadow-2xl p-5 sm:p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="Icône KING YVAN"
              width={44}
              height={44}
              className="w-11 h-11 rounded-xl object-cover shrink-0 bg-black shadow-[0_0_20px_-6px_rgba(32,214,90,0.45)]"
            />
            <div>
              <h2 id="ios-install-title" className="font-display font-bold text-base text-white">
                Installer sur iPhone / iPad
              </h2>
              <p className="text-xs text-[#9BA59F]">Ajout rapide à l’écran d’accueil</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le guide d’installation"
            className="p-1.5 rounded-lg text-[#78827C] hover:text-white hover:bg-[#1D2420] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!isIOSSafari && (
          <div className="rounded-xl bg-[#231F12] border border-[#FCD34D]/30 px-3.5 py-2.5 text-xs text-[#FCD34D] leading-relaxed">
            Pour installer l’application sur votre écran d’accueil, ouvrez cette page dans{' '}
            <strong>Safari</strong>.
          </div>
        )}

        <ol className="space-y-3">
          <li className="flex items-start gap-3 rounded-xl bg-[#0B0E0C] border border-[#1E2521] p-3">
            <span className="w-7 h-7 rounded-lg bg-[#20D65A]/15 border border-[#20D65A]/35 flex items-center justify-center text-[#20D65A] shrink-0">
              <Share className="w-4 h-4" />
            </span>
            <div className="text-xs sm:text-sm text-[#D6DFD9] leading-snug">
              <span className="font-semibold text-white">1. Appuyez sur « Partager »</span>
              <p className="text-xs text-[#8E9892] mt-0.5">
                L’icône carré avec une flèche vers le haut dans la barre de Safari.
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 rounded-xl bg-[#0B0E0C] border border-[#1E2521] p-3">
            <span className="w-7 h-7 rounded-lg bg-[#20D65A]/15 border border-[#20D65A]/35 flex items-center justify-center text-[#20D65A] shrink-0">
              <PlusSquare className="w-4 h-4" />
            </span>
            <div className="text-xs sm:text-sm text-[#D6DFD9] leading-snug">
              <span className="font-semibold text-white">
                2. Sélectionnez « Sur l’écran d’accueil »
              </span>
              <p className="text-xs text-[#8E9892] mt-0.5">
                Faites défiler la feuille de partage vers le bas si nécessaire.
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 rounded-xl bg-[#0B0E0C] border border-[#1E2521] p-3">
            <span className="w-7 h-7 rounded-lg bg-[#20D65A]/15 border border-[#20D65A]/35 flex items-center justify-center text-[#20D65A] shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </span>
            <div className="text-xs sm:text-sm text-[#D6DFD9] leading-snug">
              <span className="font-semibold text-white">3. Appuyez sur « Ajouter »</span>
              <p className="text-xs text-[#8E9892] mt-0.5">
                L’icône KING YVAN apparaîtra immédiatement sur votre écran d’accueil.
              </p>
            </div>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-bold transition-colors"
        >
          J’ai compris
        </button>
      </div>
    </div>
  );
}

interface PWAInstallProfileItemProps {
  pwa: PWAInstallState;
  onNotify?: (message: string) => void;
}

/**
 * Compact install entry meant for the client Profile settings view.
 * Styled to match the existing `#121614` / `#222925` / `#20D65A` settings sections.
 */
export function PWAInstallProfileItem({ pwa, onNotify }: PWAInstallProfileItemProps) {
  if (pwa.isInstalled) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-sm">
        <span className="inline-flex items-center gap-2.5 text-[#C8D3CC]">
          <CheckCircle2 className="w-4 h-4 text-[#20D65A] shrink-0" />
          <span>Application installée</span>
        </span>
        <span className="text-xs text-[#20D65A] font-medium">Mode autonome</span>
      </div>
    );
  }

  const handleAction = async () => {
    const result = await pwa.promptInstall();
    if (result === 'accepted') {
      onNotify?.('KING YVAN a été installée sur votre appareil.');
    } else if (result === 'unavailable') {
      onNotify?.(
        'Utilisez le menu de votre navigateur pour installer ou ajouter KING YVAN à l’écran d’accueil.',
      );
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleAction()}
      className="w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-left text-sm text-white hover:bg-[#171E1A] transition-colors"
    >
      <span className="inline-flex items-center gap-2.5 min-w-0">
        {pwa.isIOS ? (
          <Smartphone className="w-4 h-4 text-[#20D65A] shrink-0" />
        ) : (
          <Download className="w-4 h-4 text-[#20D65A] shrink-0" />
        )}
        <span className="font-medium truncate">
          {pwa.isIOS ? 'Installer sur iPhone / iPad' : 'Installer l’application'}
        </span>
      </span>
      <span className="text-xs font-semibold text-[#20D65A] shrink-0">
        {pwa.canNativeInstall ? 'Installer' : pwa.isIOS ? 'Guide' : 'Options'}
      </span>
    </button>
  );
}
