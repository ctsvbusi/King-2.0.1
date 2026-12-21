import type { ArtworkKey } from '../types';

interface ProjectArtworkProps {
  artworkKey: ArtworkKey;
  variant?: 'card' | 'hero';
  className?: string;
}

/**
 * Bespoke dark-emerald isometric glass visuals inspired directly by the
 * KING YVAN mobile mockups. Zero external image dependencies, crisp at any DPI.
 */
export function ProjectArtwork({
  artworkKey,
  variant = 'card',
  className = '',
}: ProjectArtworkProps) {
  const isHero = variant === 'hero';

  return (
    <div
      className={`relative overflow-hidden bg-[#070B08] select-none ${className}`}
      aria-hidden="true"
    >
      {/* Subtle emerald ambient radial glow */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(32,214,90,0.22) 0%, rgba(16,44,25,0.25) 38%, rgba(7,11,8,1) 76%)',
        }}
      />
      {/* Subtle angled isometric grid lines */}
      <svg
        className="absolute inset-0 w-full h-full opacity-25"
        viewBox="0 0 400 300"
        preserveAspectRatio="xMidYMid slice"
      >
        <path
          d="M-40 240 L200 100 L440 240 M-40 180 L200 40 L440 180 M40 310 L280 170 M120 310 L360 170 M200 310 L40 215"
          stroke="#20D65A"
          strokeWidth="0.6"
          fill="none"
          opacity="0.4"
        />
      </svg>

      {artworkKey === 'ecommerce3d' && <Ecommerce3DVisual isHero={isHero} />}
      {artworkKey === 'aiPrompt' && <AiPromptVisual isHero={isHero} />}
      {artworkKey === 'immo360' && <Immo360Visual isHero={isHero} />}
      {artworkKey === 'gestionPwa' && <GestionPwaVisual isHero={isHero} />}
      {artworkKey === 'kofiPay' && <KofiPayVisual isHero={isHero} />}
      {artworkKey === 'maisonEbene' && <MaisonEbeneVisual isHero={isHero} />}
      {artworkKey === 'luminaWeb' && <LuminaWebVisual isHero={isHero} />}
      {artworkKey === 'agriTrack' && <AgriTrackVisual isHero={isHero} />}
    </div>
  );
}

function Ecommerce3DVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-4">
      <div
        className={`relative ${isHero ? 'w-[220px] sm:w-[250px] h-[390px] sm:h-[430px]' : 'w-[106px] h-[168px]'} -rotate-[14deg] rounded-[22px] sm:rounded-[30px] bg-[#0B110D] border-2 border-[#2A3830] shadow-[0_24px_50px_rgba(0,0,0,0.85),0_0_40px_-8px_rgba(32,214,90,0.35)] overflow-hidden flex flex-col`}
      >
        <div className="h-4 sm:h-6 flex items-center justify-between px-3 text-[6px] sm:text-[9px] text-white/70">
          <span>09:41</span>
          <span className="w-8 sm:w-14 h-2 sm:h-3 rounded-full bg-black border border-white/10" />
          <span className="text-[#20D65A]">5G</span>
        </div>
        <div className="px-2.5 sm:px-4 pt-1 flex items-center gap-1">
          <span className="text-[7px] sm:text-[10px] font-bold text-white">KY</span>
          <span className="text-[6px] sm:text-[9px] text-[#20D65A] font-semibold">STORE 3D</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center relative px-2">
          {/* Glowing isometric platform */}
          <svg viewBox="0 0 180 150" className="w-full h-auto drop-shadow-[0_0_16px_rgba(32,214,90,0.65)]">
            <ellipse cx="90" cy="112" rx="54" ry="18" fill="rgba(32,214,90,0.12)" stroke="#20D65A" strokeWidth="1.5" />
            <ellipse cx="90" cy="112" rx="34" ry="11" fill="rgba(32,214,90,0.22)" stroke="#20D65A" strokeWidth="1" />
            {/* 3D Isometric Cube */}
            <polygon points="90,26 130,48 90,70 50,48" fill="rgba(32,214,90,0.45)" stroke="#86EFAC" strokeWidth="1.5" />
            <polygon points="50,48 90,70 90,112 50,90" fill="rgba(22,101,52,0.7)" stroke="#20D65A" strokeWidth="1.5" />
            <polygon points="130,48 90,70 90,112 130,90" fill="rgba(12,56,30,0.85)" stroke="#20D65A" strokeWidth="1.5" />
            {/* Shopping bag silhouette */}
            <path d="M81 51 L99 51 L97 44 Q90 38 83 44 Z" fill="none" stroke="#FFFFFF" strokeWidth="1.8" opacity="0.9" />
          </svg>
          {isHero && (
            <div className="w-full mt-2 space-y-2">
              <div className="flex justify-center gap-1.5">
                <span className="w-4 h-1 rounded-full bg-[#20D65A]" />
                <span className="w-1.5 h-1 rounded-full bg-white/25" />
                <span className="w-1.5 h-1 rounded-full bg-white/25" />
              </div>
              <div className="rounded-xl bg-[#131C16] border border-[#233228] p-2.5 flex items-center justify-between">
                <div className="space-y-1">
                  <div className="w-16 h-2 rounded bg-white/60" />
                  <div className="w-11 h-1.5 rounded bg-white/25" />
                </div>
                <div className="px-2.5 py-1 rounded-lg bg-[#20D65A] text-[8px] font-bold text-[#080A09]">
                  Acheter
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating glass side card */}
      <div
        className={`absolute ${isHero ? 'right-6 sm:right-12 top-[22%] w-36 sm:w-44 p-3 rounded-2xl' : 'right-2 top-[24%] w-16 p-1.5 rounded-lg'} bg-[#101813]/90 backdrop-blur-md border border-[#20D65A]/40 shadow-[0_16px_30px_rgba(0,0,0,0.65)] rotate-[6deg]`}
      >
        <div className="flex items-center gap-1.5">
          <div className={`${isHero ? 'w-6 h-6' : 'w-3 h-3'} rounded-md bg-[#20D65A]/20 border border-[#20D65A]/50`} />
          <div className="flex-1 space-y-1">
            <div className="h-1.5 w-full rounded bg-white/50" />
            <div className="h-1 w-2/3 rounded bg-white/25" />
          </div>
        </div>
        <div className={`${isHero ? 'mt-3 h-5' : 'mt-1.5 h-2.5'} rounded-md bg-[#20D65A]/90`} />
      </div>
    </div>
  );
}

function AiPromptVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`w-full ${isHero ? 'max-w-[360px] rounded-2xl p-4' : 'max-w-[92%] rounded-xl p-2'} bg-[#0E1410] border border-[#24322A] shadow-[0_20px_40px_rgba(0,0,0,0.75)]`}
      >
        <div className="flex items-center justify-between pb-2 border-b border-[#1D2821]">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#20D65A]" />
            <span className={`${isHero ? 'text-xs' : 'text-[8px]'} font-semibold text-white`}>
              AI Prompt Studio
            </span>
          </div>
          <span className={`${isHero ? 'text-[10px] px-2 py-0.5' : 'text-[6px] px-1.5 py-0.5'} rounded bg-[#20D65A] text-[#080A09] font-bold`}>
            Générer
          </span>
        </div>
        <div className={`${isHero ? 'mt-3 space-y-2.5' : 'mt-2 space-y-1.5'}`}>
          <div className="rounded-lg bg-[#141D17] border border-[#212D25] p-2 space-y-1">
            <div className="h-1.5 w-3/4 rounded bg-white/45" />
            <div className="h-1.5 w-1/2 rounded bg-white/25" />
          </div>
          <div className="rounded-lg bg-[#0F2417] border border-[#20D65A]/40 p-2 space-y-1">
            <div className="h-1.5 w-5/6 rounded bg-[#4ADE80]/80" />
            <div className="h-1.5 w-2/3 rounded bg-[#4ADE80]/45" />
            <div className="h-1.5 w-3/5 rounded bg-[#4ADE80]/30" />
          </div>
          {isHero && (
            <div className="grid grid-cols-3 gap-2 pt-1">
              {['Produit', 'UX', 'Code'].map((t) => (
                <div
                  key={t}
                  className="text-center py-1.5 rounded-lg bg-[#161F19] border border-[#243028] text-[10px] text-[#9BA59F]"
                >
                  {t}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Immo360Visual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`relative ${isHero ? 'w-[240px] h-[340px] rounded-[28px] p-4' : 'w-[104px] h-[142px] rounded-2xl p-2'} bg-[#0B110D] border-2 border-[#27362D] -rotate-[10deg] shadow-[0_24px_45px_rgba(0,0,0,0.85)] flex flex-col justify-between`}
      >
        <div className="flex items-center justify-between">
          <span className={`${isHero ? 'text-[10px]' : 'text-[6px]'} font-bold text-white`}>
            IMMO<span className="text-[#20D65A]">360</span>
          </span>
          <span className={`${isHero ? 'text-[9px]' : 'text-[5px]'} text-[#20D65A]`}>3D</span>
        </div>
        <svg viewBox="0 0 160 120" className="w-full h-auto drop-shadow-[0_0_12px_rgba(32,214,90,0.5)]">
          {/* Isometric architectural floorplan */}
          <polygon points="80,14 146,48 80,82 14,48" fill="rgba(32,214,90,0.12)" stroke="#20D65A" strokeWidth="1.6" />
          <polygon points="44,32 80,50 44,68 20,54" fill="rgba(32,214,90,0.22)" stroke="#4ADE80" strokeWidth="1" />
          <path d="M80 14 L80 42 M146 48 L146 72 M14 48 L14 72 M80 82 L80 106 M14 72 L80 106 L146 72" stroke="#20D65A" strokeWidth="1.2" opacity="0.65" />
          <circle cx="80" cy="48" r="5" fill="#20D65A" />
        </svg>
        <div className="border-t border-[#1D2A22] pt-2 grid grid-cols-2 gap-1">
          <div className="h-5 sm:h-9 rounded bg-[#141E18] border border-[#243228]" />
          <div className="h-5 sm:h-9 rounded bg-[#141E18] border border-[#20D65A]/40" />
        </div>
      </div>
    </div>
  );
}

function GestionPwaVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`w-full ${isHero ? 'max-w-[380px] rounded-2xl p-4' : 'max-w-[92%] rounded-xl p-2'} bg-[#0E1410] border border-[#24322A] shadow-[0_20px_40px_rgba(0,0,0,0.75)]`}
      >
        <div className="flex items-center justify-between mb-2">
          <span className={`${isHero ? 'text-xs' : 'text-[7px]'} font-semibold text-white`}>
            Tableau de pilotage
          </span>
          <span className={`${isHero ? 'text-[10px]' : 'text-[6px]'} text-[#20D65A]`}>+24%</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 mb-2.5">
          {[
            { bg: 'bg-[#20D65A]', dark: true, v: '4.2M' },
            { bg: 'bg-[#17231C]', dark: false, v: '128' },
            { bg: 'bg-[#17231C]', dark: false, v: '98%' },
          ].map((k, i) => (
            <div
              key={i}
              className={`${k.bg} rounded-md ${isHero ? 'p-2.5' : 'p-1.5'} border ${k.dark ? 'border-[#20D65A]' : 'border-[#26342B]'}`}
            >
              <div
                className={`${isHero ? 'text-sm' : 'text-[7px]'} font-mono font-bold ${k.dark ? 'text-[#080A09]' : 'text-white'}`}
              >
                {k.v}
              </div>
              <div className={`${isHero ? 'h-1.5 mt-1' : 'h-0.5 mt-0.5'} w-2/3 rounded ${k.dark ? 'bg-black/25' : 'bg-white/25'}`} />
            </div>
          ))}
        </div>
        {/* Crisp mini bar chart */}
        <div className={`${isHero ? 'h-24' : 'h-11'} flex items-end gap-1.5 px-1 pt-2 bg-[#121915] rounded-lg border border-[#1E2822]`}>
          {[35, 55, 42, 72, 60, 88, 76, 94].map((h, i) => (
            <div
              key={i}
              className="flex-1 rounded-t-sm"
              style={{
                height: `${h}%`,
                background: i === 7 || i === 5 ? '#20D65A' : 'rgba(32,214,90,0.32)',
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function KofiPayVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`relative ${isHero ? 'w-[300px] h-[185px] rounded-3xl p-6' : 'w-[86%] h-[68%] rounded-xl p-2.5'} bg-gradient-to-br from-[#16271C] via-[#0D1510] to-[#080A09] border border-[#20D65A]/45 shadow-[0_20px_50px_rgba(0,0,0,0.8)] flex flex-col justify-between -rotate-[4deg]`}
      >
        <div className="flex items-center justify-between">
          <span className={`${isHero ? 'text-base' : 'text-[8px]'} font-display font-bold text-white`}>
            Kofi<span className="text-[#20D65A]">Pay</span>
          </span>
          <span className={`${isHero ? 'w-9 h-6' : 'w-4 h-3'} rounded bg-[#20D65A]/25 border border-[#20D65A]/60`} />
        </div>
        <div>
          <div className={`${isHero ? 'text-lg' : 'text-[8px]'} font-mono font-bold text-white tabular-nums`}>
            850 000 FCFA
          </div>
          <div className={`${isHero ? 'text-[11px] mt-1' : 'text-[6px] mt-0.5'} text-[#9BA59F]`}>
            Paiements instantanés · 1,5%
          </div>
        </div>
      </div>
    </div>
  );
}

function MaisonEbeneVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`w-full ${isHero ? 'max-w-[340px] rounded-2xl p-4' : 'max-w-[90%] rounded-xl p-2'} bg-[#101412] border border-[#28312C] shadow-[0_20px_40px_rgba(0,0,0,0.8)]`}
      >
        <div className="text-center pb-2 border-b border-[#1E2622]">
          <div className={`${isHero ? 'text-sm tracking-[0.22em]' : 'text-[7px] tracking-[0.14em]'} font-display font-semibold text-white uppercase`}>
            Maison Ébène
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1.5 mt-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`${isHero ? 'h-32' : 'h-14'} rounded-lg bg-gradient-to-b ${
                i === 1
                  ? 'from-[#1B3A26] to-[#0D1610] border border-[#20D65A]/45'
                  : 'from-[#1C221F] to-[#0C100E] border border-[#262E2A]'
              } flex items-end p-1.5`}
            >
              <div className="w-full h-1.5 rounded bg-white/35" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function LuminaWebVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <div
        className={`w-full ${isHero ? 'max-w-[360px] rounded-2xl p-4' : 'max-w-[90%] rounded-xl p-2'} bg-[#0E1310] border border-[#253029]`}
      >
        <div className="grid grid-cols-5 gap-1.5">
          <div className={`col-span-3 ${isHero ? 'h-32' : 'h-14'} rounded-lg bg-gradient-to-tr from-[#0B120E] via-[#173522] to-[#20D65A]/30 border border-[#20D65A]/35 p-2 flex flex-col justify-end`}>
            <div className="h-2 w-2/3 rounded bg-white/70" />
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <div className="flex-1 rounded-lg bg-[#18201B] border border-[#28332C]" />
            <div className="flex-1 rounded-lg bg-[#141B17] border border-[#253028]" />
          </div>
        </div>
      </div>
    </div>
  );
}

function AgriTrackVisual({ isHero }: { isHero: boolean }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center p-3 sm:p-6">
      <svg viewBox="0 0 220 140" className={`${isHero ? 'w-72' : 'w-full'} h-auto`}>
        <rect x="20" y="18" width="180" height="104" rx="14" fill="#101813" stroke="#24342A" strokeWidth="1.5" />
        <path d="M40 94 Q80 42 120 76 T180 44" stroke="#20D65A" strokeWidth="2.5" fill="none" />
        <circle cx="80" cy="60" r="5" fill="#20D65A" />
        <circle cx="120" cy="76" r="5" fill="#4ADE80" />
        <circle cx="180" cy="44" r="5" fill="#20D65A" />
      </svg>
    </div>
  );
}
