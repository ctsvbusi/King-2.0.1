import { Home, LogIn, ShieldAlert } from 'lucide-react';

export interface ForbiddenStateProps {
  title?: string;
  description?: string;
  onGoHome: () => void;
  onLogin?: () => void;
  className?: string;
}

export function ForbiddenState({
  title = 'Accès refusé',
  description = 'Vous ne disposez pas des autorisations nécessaires pour accéder à cette section.',
  onGoHome,
  onLogin,
  className = '',
}: ForbiddenStateProps) {
  return (
    <div
      className={`min-h-[100dvh] w-full bg-[#080A09] text-white flex items-center justify-center p-6 ${className}`}
      role="alert"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#141111] border border-[#3B2323] p-8 text-center space-y-5">
        <div
          className="w-16 h-16 mx-auto rounded-2xl bg-[#2A1414] border border-[#5B2727] flex items-center justify-center text-[#FCA5A5]"
          aria-hidden="true"
        >
          <ShieldAlert className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FCA5A5]">Erreur 403</p>
          <h1 className="font-display font-bold text-2xl text-white">{title}</h1>
          <p className="text-sm text-[#C8B8B8] leading-relaxed">{description}</p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {onLogin && (
            <button
              type="button"
              onClick={onLogin}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Se connecter
            </button>
          )}
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A1616] border border-[#3B2A2A] hover:border-[#20D65A]/60 text-sm font-medium text-[#EAE2E2] transition-colors cursor-pointer"
          >
            <Home className="w-4 h-4" />
            Retour à l’accueil
          </button>
        </div>
      </div>
    </div>
  );
}
