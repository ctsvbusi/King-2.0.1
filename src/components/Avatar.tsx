import { Check, User } from 'lucide-react';

interface AvatarProps {
  initials: string;
  color: string;
  avatarUrl?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  verified?: boolean;
  fallbackIcon?: 'initials' | 'user';
}

export function Avatar({
  initials,
  color,
  avatarUrl,
  name,
  size = 'md',
  verified = false,
  fallbackIcon = 'initials',
}: AvatarProps) {
  const sizeCls = {
    sm: 'w-8 h-8 text-xs',
    md: 'w-11 h-11 text-sm',
    lg: 'w-14 h-14 text-base',
    xl: 'w-24 h-24 text-2xl',
  }[size];

  const iconSizeCls = {
    sm: 'w-4 h-4',
    md: 'w-5 h-5',
    lg: 'w-7 h-7',
    xl: 'w-11 h-11',
  }[size];

  return (
    <div className="relative inline-flex shrink-0">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className={`${sizeCls} rounded-full object-cover border border-[#2B352F]`}
        />
      ) : (
        <div
          className={`${sizeCls} rounded-full flex items-center justify-center font-display font-bold text-white border border-white/15 select-none`}
          style={{
            background: `radial-gradient(circle at 30% 25%, ${color} 0%, #0D1410 100%)`,
          }}
          aria-label={name}
        >
          {fallbackIcon === 'user' ? (
            <User className={`${iconSizeCls} text-white`} strokeWidth={1.75} />
          ) : (
            initials
          )}
        </div>
      )}
      {verified && size === 'xl' && (
        <span
          className="absolute bottom-0.5 right-0.5 w-6 h-6 rounded-full bg-[#38BDF8] text-[#080A09] flex items-center justify-center border-2 border-[#080A09]"
          title="Compte vérifié"
        >
          <Check className="w-3.5 h-3.5 stroke-[3]" />
        </span>
      )}
    </div>
  );
}
