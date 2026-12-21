import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  compact = false,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`rounded-2xl bg-[#101412] border border-[#222925] flex flex-col items-center justify-center text-center ${
        compact ? 'px-5 py-8 gap-3' : 'px-6 py-12 gap-4'
      } ${className}`}
      role="status"
      aria-live="polite"
    >
      <div
        className={`${
          compact ? 'w-11 h-11 rounded-xl' : 'w-14 h-14 rounded-2xl'
        } bg-[#142018] border border-[#20D65A]/25 flex items-center justify-center text-[#20D65A] shrink-0`}
        aria-hidden="true"
      >
        {icon ?? <Inbox className={compact ? 'w-5 h-5' : 'w-6 h-6'} />}
      </div>

      <div className="space-y-1.5 max-w-md">
        <h3 className="font-display font-semibold text-base text-white">{title}</h3>
        <p className="text-sm text-[#9BA59F] leading-relaxed">{description}</p>
      </div>

      {(actionLabel || secondaryActionLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="px-4 py-2.5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-sm font-semibold transition-colors cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="px-4 py-2.5 rounded-xl bg-[#161C19] border border-[#2B352F] hover:border-[#20D65A]/60 text-sm font-medium text-[#D5DDD8] transition-colors cursor-pointer"
            >
              {secondaryActionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
