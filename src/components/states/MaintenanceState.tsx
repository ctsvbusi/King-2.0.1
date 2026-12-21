import { ArrowLeft, Clock, RefreshCw, Wrench } from 'lucide-react';

export interface MaintenanceStateProps {
  title?: string;
  message?: string;
  moduleLabel?: string;
  etaText?: string;
  onRetry?: () => void;
  onBack?: () => void;
  backLabel?: string;
  fullScreen?: boolean;
  className?: string;
}

export function MaintenanceState({
  title,
  message = 'Une intervention de maintenance est en cours afin d’améliorer la fiabilité du service.',
  moduleLabel,
  etaText,
  onRetry,
  onBack,
  backLabel = 'Retour à l’accueil',
  fullScreen = false,
  className = '',
}: MaintenanceStateProps) {
  const heading =
    title ?? (moduleLabel ? `Module « ${moduleLabel} » en maintenance` : 'Maintenance en cours');

  return (
    <div
      className={`${
        fullScreen
          ? 'min-h-[100dvh] w-full bg-[#080A09] text-white flex items-center justify-center p-6'
          : 'w-full px-4 py-12 flex items-center justify-center'
      } ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#121614] border border-[#4B3A18] p-6 sm:p-8 text-center space-y-5">
        <div
          className="w-14 h-14 mx-auto rounded-2xl bg-[#2B2210] border border-[#5E481B] flex items-center justify-center text-[#FCD34D]"
          aria-hidden="true"
        >
          <Wrench className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h2 className="font-display font-bold text-xl text-white">{heading}</h2>
          <p className="text-sm text-[#D6CFBE] leading-relaxed">{message}</p>
        </div>

        {etaText && (
          <div className="inline-flex items-center gap-2 rounded-xl bg-[#1D180C] border border-[#4B3A18] px-3.5 py-2 text-xs font-medium text-[#FDE68A]">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Disponibilité estimée : {etaText}</span>
          </div>
        )}

        {(onRetry || onBack) && (
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Vérifier à nouveau
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C19] border border-[#2B352F] hover:border-[#FCD34D]/50 text-sm font-medium text-[#E5EAE7] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                {backLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
