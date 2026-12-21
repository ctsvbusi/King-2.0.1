import { Compass, Home } from 'lucide-react';

export interface NotFoundStateProps {
  path?: string;
  onGoHome: () => void;
  className?: string;
}

export function NotFoundState({ path, onGoHome, className = '' }: NotFoundStateProps) {
  return (
    <div
      className={`min-h-[100dvh] w-full bg-[#080A09] text-white flex items-center justify-center p-6 ${className}`}
      role="main"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#121614] border border-[#222925] p-8 text-center space-y-5">
        <div
          className="w-16 h-16 mx-auto rounded-2xl bg-[#142018] border border-[#20D65A]/30 flex items-center justify-center text-[#20D65A]"
          aria-hidden="true"
        >
          <Compass className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#20D65A]">Erreur 404</p>
          <h1 className="font-display font-bold text-2xl text-white">Page introuvable</h1>
          <p className="text-sm text-[#9BA59F] leading-relaxed">
            La page demandée n’existe pas ou a été déplacée.
            {path ? <span className="block mt-1 font-mono text-xs text-[#7E8983] break-all">{path}</span> : null}
          </p>
        </div>

        <button
          type="button"
          onClick={onGoHome}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors cursor-pointer"
        >
          <Home className="w-4 h-4" />
          Retour à l’accueil
        </button>
      </div>
    </div>
  );
}
