import { RefreshCw, WifiOff } from 'lucide-react';

export interface OfflineStateProps {
  onRetry?: () => void;
  checking?: boolean;
  variant?: 'banner' | 'page';
  className?: string;
}

export function OfflineState({
  onRetry,
  checking = false,
  variant = 'banner',
  className = '',
}: OfflineStateProps) {
  if (variant === 'banner') {
    return (
      <div
        className={`relative z-40 px-4 py-2.5 bg-[#1B1712] border-b border-[#4D3B20] flex flex-wrap items-center justify-center gap-3 text-xs text-[#FDE68A] ${className}`}
        role="status"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <WifiOff className="w-4 h-4 shrink-0 text-[#FBBF24]" />
          Vous êtes hors connexion. Vos brouillons locaux sont conservés et seront synchronisés au retour du réseau.
        </span>
        {onRetry && (
          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#2B2418] border border-[#5C4624] hover:border-[#FBBF24] text-[#FDE68A] font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Vérification…' : 'Réessayer'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`min-h-[60vh] w-full px-4 py-12 flex items-center justify-center ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#121614] border border-[#4D3B20] p-6 sm:p-8 text-center space-y-5">
        <div
          className="w-14 h-14 mx-auto rounded-2xl bg-[#241E14] border border-[#5C4624] flex items-center justify-center text-[#FBBF24]"
          aria-hidden="true"
        >
          <WifiOff className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h2 className="font-display font-bold text-xl text-white">Connexion Internet interrompue</h2>
          <p className="text-sm text-[#C8C3B8] leading-relaxed">
            Impossible de joindre le serveur pour le moment. Les données déjà enregistrées localement
            restent conservées et seront resynchronisées automatiquement dès le retour de la connexion.
          </p>
        </div>
        {onRetry && (
          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Vérification…' : 'Réessayer'}
          </button>
        )}
      </div>
    </div>
  );
}
