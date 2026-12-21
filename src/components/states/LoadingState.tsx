import { Loader2 } from 'lucide-react';

export interface LoadingStateProps {
  label?: string;
  variant?: 'inline' | 'section' | 'cards';
  count?: number;
  className?: string;
}

export function LoadingState({
  label = 'Chargement…',
  variant = 'section',
  count = 4,
  className = '',
}: LoadingStateProps) {
  if (variant === 'inline') {
    return (
      <div
        className={`inline-flex items-center gap-2 text-xs text-[#9BA59F] ${className}`}
        role="status"
        aria-live="polite"
      >
        <Loader2 className="w-4 h-4 animate-spin text-[#20D65A]" aria-hidden="true" />
        <span>{label}</span>
      </div>
    );
  }

  if (variant === 'cards') {
    return (
      <div
        className={`grid grid-cols-2 lg:grid-cols-3 gap-4 ${className}`}
        role="status"
        aria-label={label}
      >
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-2xl bg-[#121614] border border-[#222925] overflow-hidden animate-pulse"
            aria-hidden="true"
          >
            <div className="aspect-[4/3] bg-[#18201B]" />
            <div className="p-3.5 space-y-2">
              <div className="h-3.5 w-3/4 rounded bg-[#1E2722]" />
              <div className="h-3 w-1/2 rounded bg-[#18201B]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl bg-[#101412] border border-[#222925] px-6 py-12 flex flex-col items-center justify-center gap-3 text-center ${className}`}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="w-6 h-6 animate-spin text-[#20D65A]" aria-hidden="true" />
      <p className="text-sm text-[#9BA59F]">{label}</p>
    </div>
  );
}
