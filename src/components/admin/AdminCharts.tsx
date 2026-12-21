import { useMemo, useState } from 'react';

export interface TimeSeriesPoint {
  label: string;
  value: number;
  hint?: string;
}

interface TimeSeriesChartProps {
  title: string;
  subtitle?: string;
  data: TimeSeriesPoint[];
  accentColor?: string;
  unitLabel?: string;
  emptyText?: string;
}

export function TimeSeriesChart({
  title,
  subtitle,
  data,
  accentColor = '#20D65A',
  unitLabel = 'élément(s)',
  emptyText = 'Aucune donnée sur cette période.',
}: TimeSeriesChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 620;
  const height = 210;
  const padLeft = 34;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { maxVal, yTicks, points, linePath, areaPath, total } = useMemo(() => {
    const sum = data.reduce((acc, d) => acc + d.value, 0);
    const rawMax = Math.max(0, ...data.map((d) => d.value));
    const niceMax = rawMax <= 1 ? 2 : Math.ceil(rawMax * 1.2);
    const ticks = [0, Math.round(niceMax / 2), niceMax];
    const stepX = data.length > 1 ? plotW / (data.length - 1) : 0;

    const pts = data.map((d, i) => {
      const x = data.length > 1 ? padLeft + i * stepX : padLeft + plotW / 2;
      const y = padTop + plotH - (d.value / niceMax) * plotH;
      return { ...d, x, y };
    });

    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const area =
      pts.length > 1
        ? `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : '';

    return { maxVal: niceMax, yTicks: ticks, points: pts, linePath: line, areaPath: area, total: sum };
  }, [data, plotH, plotW]);

  const gradientId = useMemo(
    () => `ky-chart-grad-${title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`,
    [title],
  );

  const activePoint = hoverIdx !== null ? points[hoverIdx] : null;

  return (
    <section className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display font-semibold text-sm sm:text-base text-white truncate">
            {title}
          </h3>
          {subtitle && <p className="text-[11px] text-[#8E9892] mt-0.5 truncate">{subtitle}</p>}
        </div>
        <span className="text-xs font-mono font-semibold text-white tabular-nums shrink-0 px-2.5 py-1 rounded-lg bg-[#0D110F] border border-[#1E2622]">
          {total} {unitLabel}
        </span>
      </div>

      {data.length === 0 ? (
        <div className="h-[190px] flex items-center justify-center text-xs text-[#78827C]">
          {emptyText}
        </div>
      ) : (
        <div className="relative w-full">
          {activePoint && (
            <div
              className="pointer-events-none absolute -top-1 right-0 z-10 px-2.5 py-1.5 rounded-lg bg-[#0B0E0C]/95 border border-[#2C3831] shadow-xl text-[11px] tabular-nums"
            >
              <span className="text-[#9BA59F]">{activePoint.hint ?? activePoint.label} : </span>
              <span className="font-bold text-white">{activePoint.value}</span>
            </div>
          )}

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto overflow-visible select-none"
            role="img"
            aria-label={title}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines */}
            {yTicks.map((tick) => {
              const y = padTop + plotH - (tick / maxVal) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="#222925"
                    strokeDasharray="3 4"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-[#6E7872] text-[10px] font-mono tabular-nums"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* Area */}
            {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

            {/* Line */}
            {linePath && (
              <path
                d={linePath}
                fill="none"
                stroke={accentColor}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Hover vertical guide */}
            {activePoint && (
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={padTop + plotH}
                stroke={accentColor}
                strokeOpacity="0.35"
                strokeDasharray="3 3"
              />
            )}

            {/* Data dots & hit zones */}
            {points.map((pt, idx) => {
              const isHover = hoverIdx === idx;
              const showXLabel =
                points.length <= 7 || idx === 0 || idx === points.length - 1 || idx % 2 === 0;
              return (
                <g key={`${pt.label}-${idx}`}>
                  {showXLabel && (
                    <text
                      x={pt.x}
                      y={height - 10}
                      textAnchor="middle"
                      className="fill-[#78827C] text-[10px] font-mono"
                    >
                      {pt.label}
                    </text>
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isHover ? 5.2 : pt.value > 0 ? 3.5 : 2.3}
                    fill={isHover ? '#FFFFFF' : '#080A09'}
                    stroke={accentColor}
                    strokeWidth={isHover ? 2.5 : 2}
                  />
                  <rect
                    x={pt.x - (points.length > 1 ? plotW / (points.length * 2) : 20)}
                    y={padTop}
                    width={points.length > 1 ? plotW / points.length : 40}
                    height={plotH + 16}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(idx)}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}

export interface CategoryBarItem {
  label: string;
  count: number;
  color?: string;
}

interface CategoryBarChartProps {
  title: string;
  subtitle?: string;
  items: CategoryBarItem[];
  emptyText?: string;
}

export function CategoryBarChart({
  title,
  subtitle,
  items,
  emptyText = 'Aucune donnée disponible.',
}: CategoryBarChartProps) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const maxCount = Math.max(1, ...items.map((item) => item.count));

  return (
    <section className="rounded-2xl bg-[#141816] border border-[#222925] p-4 sm:p-5 flex flex-col gap-4 min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display font-semibold text-sm sm:text-base text-white truncate">
            {title}
          </h3>
          {subtitle && <p className="text-[11px] text-[#8E9892] mt-0.5 truncate">{subtitle}</p>}
        </div>
        <span className="text-xs font-mono font-semibold text-white tabular-nums shrink-0 px-2.5 py-1 rounded-lg bg-[#0D110F] border border-[#1E2622]">
          {total} total
        </span>
      </div>

      {items.length === 0 || total === 0 ? (
        <div className="flex-1 min-h-[140px] flex items-center justify-center text-xs text-[#78827C]">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const pct = Math.round((item.count / total) * 100);
            const widthPct = Math.max(4, Math.round((item.count / maxCount) * 100));
            return (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#DCE3DF] font-medium truncate">{item.label}</span>
                  <span className="font-mono text-[#9BA59F] tabular-nums shrink-0">
                    <strong className="text-white">{item.count}</strong> · {pct}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#0D110F] border border-[#1E2521] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${item.count > 0 ? widthPct : 0}%`,
                      backgroundColor: item.color ?? '#20D65A',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
