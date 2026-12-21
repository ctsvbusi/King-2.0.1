interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  stacked?: boolean;
  showTagline?: boolean;
}

export function LogoMark({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 56"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* K vertical & left strokes */}
      <path
        d="M8 8V48M8 29L27 8M18 20L32 48"
        stroke="#FFFFFF"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Y emerald interlocking strokes */}
      <path
        d="M27 8L41 28L55 8M41 28V48"
        stroke="#20D65A"
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ size = 'md', stacked = false, showTagline = false }: LogoProps) {
  if (stacked) {
    return (
      <div className="flex flex-col items-center gap-3 select-none">
        <div className="relative flex items-center justify-center w-20 h-20 rounded-2xl bg-[#0E1511] border border-[#20D65A]/30 shadow-[0_0_40px_-8px_rgba(32,214,90,0.4)]">
          <LogoMark className="w-12 h-11" />
        </div>
        <div className="text-center">
          <div className="font-display font-extrabold tracking-[0.06em] text-2xl text-white">
            KING <span className="text-white">YVAN</span>
          </div>
          {showTagline && (
            <p className="text-[11px] font-medium tracking-[0.18em] text-[#20D65A] mt-1">
              DIGITAL EXPERIENCE PLATFORM
            </p>
          )}
        </div>
      </div>
    );
  }

  const iconCls = size === 'sm' ? 'w-7 h-6' : 'w-8 h-7';
  const textCls = size === 'sm' ? 'text-[11px] leading-[1.08]' : 'text-[12px] leading-[1.08]';

  return (
    <div className="inline-flex items-center gap-2 select-none shrink-0 whitespace-nowrap">
      <LogoMark className={iconCls} />
      <div className={`font-display font-extrabold tracking-[0.04em] ${textCls}`}>
        <div className="text-white">KING</div>
        <div className="text-[#20D65A]">YVAN</div>
      </div>
    </div>
  );
}
