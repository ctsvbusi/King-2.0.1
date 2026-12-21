import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  errorId?: string;
  showTechnicalId?: boolean;
  onRetry?: () => void;
  onBack?: () => void;
  backLabel?: string;
  compact?: boolean;
  className?: string;
}

export function ErrorState({
  title = 'Une erreur est survenue',
  description = 'Cette section est momentanément indisponible. Les autres parties de l’application restent opérationnelles.',
  errorId,
  showTechnicalId = false,
  onRetry,
  onBack,
  backLabel = 'Retour',
  compact = false,
  className = '',
}: ErrorStateProps) {
  return (
    <div
      className={`rounded-2xl bg-[#141111] border border-[#3B2323] flex flex-col items-center justify-center text-center ${
        compact ? 'px-5 py-8 gap-3' : 'px-6 py-12 gap-4'
      } ${className}`}
      role="alert"
    >
      <div
        className={`${
          compact ? 'w-11 h-11 rounded-xl' : 'w-14 h-14 rounded-2xl'
        } bg-[#2A1414] border border-[#5B2727] flex items-center justify-center text-[#FCA5A5] shrink-0`}
        aria-hidden="true"
      >
        <AlertTriangle className={compact ? 'w-5 h-5' : 'w-6 h-6'} />
      </div>

      <div className="space-y-1.5 max-w-md">
        <h3 className="font-display font-semibold text-base text-white">{title}</h3>
        <p className="text-sm text-[#C8B8B8] leading-relaxed">{description}</p>
        {showTechnicalId && errorId && (
          <p className="pt-1 text-xs font-mono text-[#FCA5A5]/85">
            Référence technique : {errorId}
          </p>
        )}
      </div>

      {(onRetry || onBack) && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Réessayer
            </button>
          )}
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A1616] border border-[#3B2A2A] hover:border-[#FCA5A5]/50 text-sm font-medium text-[#EAE2E2] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {backLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
