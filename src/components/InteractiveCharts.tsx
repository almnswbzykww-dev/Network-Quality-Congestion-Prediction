import React, { useMemo, useState } from 'react';
import type { ForecastPoint } from '../types/network';
import { safeDateTimeEnGb } from '../utils/date';

// ------------------------------------------------------------
// 1. Mini Sparkline for Top 4 KPI Cards
// ------------------------------------------------------------
export const SparklineSVG: React.FC<{
  values: number[];
  strokeColor: string;
  fillId: string;
}> = ({ values, strokeColor, fillId }) => {
  const pts = values.length >= 2 ? values : [10, 14, 12, 18, 16, 22];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(1e-3, max - min);
  const w = 130;
  const h = 42;

  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w;
    const y = h - 4 - ((v - min) / span) * (h - 10);
    return { x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-28 h-10 overflow-visible" preserveAspectRatio="none">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.55" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${fillId})`} />
      <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

// ------------------------------------------------------------
// 2. Smooth Spline Path Helper
// ------------------------------------------------------------
function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// ------------------------------------------------------------
// 3. 24-Hour Multi-Line Performance Chart (Dashboard Centerpiece)
// ------------------------------------------------------------
export interface PerformancePoint {
  timestamp: string;
  label: string;
  download: number;
  upload: number;
  ping: number;
}

export const MultiLinePerformanceChart: React.FC<{
  data: PerformancePoint[];
  height?: number;
  headerTitle?: React.ReactNode;
  headerRange?: React.ReactNode;
}> = ({ data, height = 210, headerTitle, headerRange }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [visibleSeries, setVisibleSeries] = useState({
    download: true,
    upload: true,
    ping: true,
  });

  const w = 680;
  const h = height;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;

  const maxY = useMemo(() => {
    let m = 100;
    for (const d of data) {
      if (visibleSeries.download) m = Math.max(m, d.download);
      if (visibleSeries.upload) m = Math.max(m, d.upload);
      if (visibleSeries.ping) m = Math.max(m, d.ping);
    }
    return Math.ceil(m / 25) * 25;
  }, [data, visibleSeries]);

  const mapPt = (idx: number, val: number) => ({
    x: padL + (data.length > 1 ? (idx / (data.length - 1)) * chartW : chartW / 2),
    y: padT + chartH - (Math.min(maxY, Math.max(0, val)) / maxY) * chartH,
  });

  const dlPts = data.map((d, i) => mapPt(i, d.download));
  const ulPts = data.map((d, i) => mapPt(i, d.upload));
  const pingPts = data.map((d, i) => mapPt(i, d.ping));

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(t * maxY));

  const xLabelIndices = useMemo(() => {
    if (data.length <= 7) return data.map((_, i) => i);
    const step = Math.floor((data.length - 1) / 6);
    const idxs: number[] = [];
    for (let i = 0; i < data.length; i += step) idxs.push(i);
    if (idxs[idxs.length - 1] !== data.length - 1) idxs.push(data.length - 1);
    return idxs;
  }, [data]);

  const hovered = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : null;

  return (
    <div className="w-full flex flex-col">
      <div
        className={`flex flex-wrap items-center gap-3 mb-1.5 px-1 ${
          headerTitle || headerRange ? 'justify-between' : 'justify-end'
        }`}
        dir="ltr"
      >
        {headerRange && <div className="shrink-0">{headerRange}</div>}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setVisibleSeries((s) => ({ ...s, ping: !s.ping }))}
            className={`flex items-center gap-1.5 text-xs transition-opacity cursor-pointer ${
              visibleSeries.ping ? 'opacity-100 text-slate-200' : 'opacity-40 text-slate-400'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
            <span className="num-en">Ping</span>
          </button>
          <button
            type="button"
            onClick={() => setVisibleSeries((s) => ({ ...s, upload: !s.upload }))}
            className={`flex items-center gap-1.5 text-xs transition-opacity cursor-pointer ${
              visibleSeries.upload ? 'opacity-100 text-slate-200' : 'opacity-40 text-slate-400'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-purple-400 shadow-[0_0_8px_#c084fc]" />
            <span className="num-en">Upload</span>
          </button>
          <button
            type="button"
            onClick={() => setVisibleSeries((s) => ({ ...s, download: !s.download }))}
            className={`flex items-center gap-1.5 text-xs transition-opacity cursor-pointer ${
              visibleSeries.download ? 'opacity-100 text-slate-200' : 'opacity-40 text-slate-400'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
            <span className="num-en">Download</span>
          </button>
        </div>

        {headerTitle && <div className="shrink-0">{headerTitle}</div>}
      </div>

      <div className="relative w-full">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto select-none">
          <defs>
            <linearGradient id="dlAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.0" />
            </linearGradient>
            <filter id="glowLine">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Gridlines */}
          {yTicks.map((val) => {
            const y = padT + chartH - (val / maxY) * chartH;
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={y}
                  x2={w - padR}
                  y2={y}
                  stroke="rgba(148,163,184,0.14)"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] num-en"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* X Axis Labels */}
          {xLabelIndices.map((idx) => {
            const x = padL + (data.length > 1 ? (idx / (data.length - 1)) * chartW : chartW / 2);
            return (
              <text
                key={`${idx}-${data[idx]?.label}`}
                x={x}
                y={h - 6}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] num-en"
              >
                {data[idx]?.label}
              </text>
            );
          })}

          {/* Download Area & Line */}
          {visibleSeries.download && dlPts.length > 1 && (
            <>
              <path
                d={`${buildSmoothPath(dlPts)} L ${dlPts[dlPts.length - 1].x} ${padT + chartH} L ${dlPts[0].x} ${padT + chartH} Z`}
                fill="url(#dlAreaGrad)"
              />
              <path
                d={buildSmoothPath(dlPts)}
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2.8"
                filter="url(#glowLine)"
              />
              {dlPts.map((pt, i) => (
                <circle key={i} cx={pt.x} cy={pt.y} r="3.4" fill="#67e8f9" stroke="#083344" strokeWidth="1.2" />
              ))}
            </>
          )}

          {/* Ping Line */}
          {visibleSeries.ping && pingPts.length > 1 && (
            <>
              <path
                d={buildSmoothPath(pingPts)}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.5"
                filter="url(#glowLine)"
              />
              {pingPts.map((pt, i) => (
                <circle key={i} cx={pt.x} cy={pt.y} r="3.1" fill="#fbbf24" stroke="#451a03" strokeWidth="1.2" />
              ))}
            </>
          )}

          {/* Upload Line */}
          {visibleSeries.upload && ulPts.length > 1 && (
            <>
              <path
                d={buildSmoothPath(ulPts)}
                fill="none"
                stroke="#a855f7"
                strokeWidth="2.5"
                filter="url(#glowLine)"
              />
              {ulPts.map((pt, i) => (
                <circle key={i} cx={pt.x} cy={pt.y} r="3.1" fill="#c084fc" stroke="#2e1065" strokeWidth="1.2" />
              ))}
            </>
          )}

          {/* Hover vertical guideline + invisible hit columns */}
          {hoverIdx !== null && dlPts[hoverIdx] && (
            <line
              x1={dlPts[hoverIdx].x}
              y1={padT}
              x2={dlPts[hoverIdx].x}
              y2={padT + chartH}
              stroke="rgba(56, 189, 248, 0.45)"
              strokeDasharray="3 3"
            />
          )}

          {data.map((_, i) => {
            const xCenter = padL + (data.length > 1 ? (i / (data.length - 1)) * chartW : chartW / 2);
            const colW = data.length > 1 ? chartW / (data.length - 1) : chartW;
            return (
              <rect
                key={i}
                x={Math.max(padL, xCenter - colW / 2)}
                y={padT}
                width={colW}
                height={chartH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            );
          })}
        </svg>

        {hovered && hoverIdx !== null && (
          <div
            className="pointer-events-none absolute top-2 left-10 z-20 rounded-xl bg-slate-950/95 border border-cyan-400/40 px-3 py-2 text-xs shadow-xl backdrop-blur-md"
            dir="rtl"
          >
            <div className="font-semibold text-cyan-300 num-en mb-1">
              {safeDateTimeEnGb(hovered.timestamp, {
                month: 'short',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
            <div className="flex flex-col gap-0.5 num-en">
              <span className="text-cyan-300">Download: {hovered.download} Mbps</span>
              <span className="text-purple-300">Upload: {hovered.upload} Mbps</span>
              <span className="text-amber-300">Ping: {hovered.ping} ms</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------
// 4. Congestion Donut Gauge (Rich Multi-Color Spectrum Ring)
// ------------------------------------------------------------
export const CongestionDonutGauge: React.FC<{
  probability: number;
  riskLevel: string;
  compact?: boolean;
}> = ({ probability, riskLevel, compact = false }) => {
  const pct = Math.min(100, Math.max(0, probability));
  const r = 46;
  const c = 2 * Math.PI * r;
  const activeLen = Math.max(c * 0.14, (pct / 100) * c);

  const badgeStyle =
    riskLevel === 'حرج'
      ? 'bg-gradient-to-r from-rose-700/80 to-red-600/75 border-rose-400/60 text-white shadow-[0_0_16px_rgba(244,63,94,0.3)]'
      : riskLevel === 'مرتفع'
        ? 'bg-gradient-to-r from-orange-600/80 to-amber-600/75 border-orange-400/60 text-white shadow-[0_0_16px_rgba(249,115,22,0.28)]'
        : riskLevel === 'متوسط'
          ? 'bg-gradient-to-r from-amber-600/75 to-yellow-600/70 border-amber-400/55 text-white shadow-[0_0_14px_rgba(245,158,11,0.25)]'
          : 'bg-gradient-to-r from-emerald-700/85 to-green-600/80 border-emerald-400/60 text-white shadow-[0_0_16px_rgba(16,185,129,0.32)]';

  const statusText =
    riskLevel === 'حرج'
      ? 'خطر اختناق حرج'
      : riskLevel === 'مرتفع'
        ? 'احتمال اختناق مرتفع'
        : riskLevel === 'متوسط'
          ? 'احتمال اختناق متوسط'
          : 'احتمال منخفض';

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-1">
      <div className={`relative ${compact ? 'w-36 h-36' : 'w-36 h-36'} flex items-center justify-center`}>
        <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90 relative z-10">
          <defs>
            <linearGradient id="congRingSpectrum" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#16a34a" />
              <stop offset="28%" stopColor="#22d3ee" />
              <stop offset="56%" stopColor="#2563eb" />
              <stop offset="78%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#84cc16" />
            </linearGradient>
            <linearGradient id="congRingActive" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#22c55e" />
              <stop offset="35%" stopColor="#22d3ee" />
              <stop offset="70%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
          </defs>
          {/* Full spectrum ring */}
          <circle
            cx="64"
            cy="64"
            r={r}
            fill="none"
            stroke="url(#congRingSpectrum)"
            strokeWidth="16"
            strokeOpacity="0.45"
          />
          {/* Vivid active arc */}
          <circle
            cx="64"
            cy="64"
            r={r}
            fill="none"
            stroke="url(#congRingActive)"
            strokeWidth="16"
            strokeLinecap="round"
            strokeDasharray={`${activeLen} ${c}`}
          />
        </svg>
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center">
          <span className="text-3xl font-extrabold text-white num-en drop-shadow-[0_2px_12px_rgba(34,211,238,0.45)]">
            {Math.round(pct)}%
          </span>
        </div>
      </div>

      <div className={`px-5 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-2 ${badgeStyle}`}>
        <span>{statusText}</span>
        <span className="w-4 h-4 rounded-full bg-emerald-400 text-slate-950 font-extrabold flex items-center justify-center text-[10px]">
          {riskLevel === 'منخفض' ? '✓' : '!'}
        </span>
      </div>
    </div>
  );
};

// ------------------------------------------------------------
// 5. Red Peak Time Forecast Chart (Dashboard Right Middle Card)
// ------------------------------------------------------------
export const RedPeakForecastChart: React.FC<{
  forecast: ForecastPoint[];
}> = ({ forecast }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const ptsData = forecast.slice(0, 8);
  const w = 290;
  const h = 175;
  const padL = 34;
  const padR = 12;
  const padT = 32;
  const padB = 24;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;

  const coords = ptsData.map((d, i) => ({
    x: padL + (ptsData.length > 1 ? (i / (ptsData.length - 1)) * chartW : chartW / 2),
    y: padT + chartH - (Math.min(100, Math.max(0, d.predictedCongestion)) / 100) * chartH,
    item: d,
  }));

  let peakIdx = 0;
  for (let i = 1; i < coords.length; i++) {
    if (coords[i].item.predictedCongestion > coords[peakIdx].item.predictedCongestion) {
      peakIdx = i;
    }
  }
  const peak = coords[peakIdx];

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto select-none">
        <defs>
          <linearGradient id="redForecastArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ef4444" stopOpacity="0.62" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0.06" />
          </linearGradient>
        </defs>

        {[0, 25, 50, 75, 100].map((v) => {
          const y = padT + chartH - (v / 100) * chartH;
          return (
            <g key={v}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(148,163,184,0.14)" />
              <text x={padL - 5} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] num-en">
                {v}%
              </text>
            </g>
          );
        })}

        {coords.length > 1 && (
          <>
            <path
              d={`${buildSmoothPath(coords)} L ${coords[coords.length - 1].x} ${padT + chartH} L ${coords[0].x} ${padT + chartH} Z`}
              fill="url(#redForecastArea)"
            />
            <path d={buildSmoothPath(coords)} fill="none" stroke="#f87171" strokeWidth="2.5" />
          </>
        )}

        {coords.map((pt, i) => (
          <g key={i}>
            <circle
              cx={pt.x}
              cy={pt.y}
              r={i === peakIdx ? 4.5 : 3.2}
              fill={i === peakIdx ? '#ef4444' : '#fca5a5'}
              stroke="#450a0a"
              strokeWidth="1.2"
              className="cursor-pointer"
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            />
            {i % 2 === 0 && (
              <text x={pt.x} y={h - 6} textAnchor="middle" className="fill-slate-400 text-[9px] num-en">
                {pt.item.label}
              </text>
            )}
          </g>
        ))}

        {/* Peak Callout Pill */}
        {peak && (
          <g transform={`translate(${Math.min(w - 52, Math.max(54, peak.x))}, ${Math.max(14, peak.y - 16)})`}>
            <rect x="-40" y="-11" width="80" height="19" rx="6" fill="#dc2626" />
            <text x="0" y="2" textAnchor="middle" className="fill-white text-[9.5px] font-bold">
              ذروة محتملة
            </text>
          </g>
        )}
      </svg>

      {hoverIdx !== null && coords[hoverIdx] && (
        <div className="pointer-events-none absolute bottom-7 left-2 rounded-lg bg-slate-950/95 border border-red-400/40 px-2.5 py-1.5 text-[11px] shadow-lg num-en">
          <div className="text-red-300 font-semibold">{coords[hoverIdx].item.label}</div>
          <div className="text-white">احتمال الاختناق: {coords[hoverIdx].item.predictedCongestion}%</div>
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------
// 6. Versatile Interactive Chart (Zoom, Tooltip, Legend, Click)
// ------------------------------------------------------------
export interface SeriesConfig {
  key: string;
  label: string;
  color: string;
  unit?: string;
}

export interface GenericChartPoint {
  id?: number;
  label: string;
  subLabel?: string;
  isAnomaly?: boolean;
  anomalyScore?: number;
  bandLow?: number;
  bandHigh?: number;
  [key: string]: unknown;
}

export const InteractiveSeriesChart: React.FC<{
  title: string;
  subtitle?: string;
  data: GenericChartPoint[];
  series: SeriesConfig[];
  mode?: 'line' | 'bar' | 'area';
  height?: number;
  showBand?: boolean;
  onPointClick?: (point: GenericChartPoint) => void;
}> = ({
  title,
  subtitle,
  data,
  series,
  mode = 'line',
  height = 240,
  showBand = false,
  onPointClick,
}) => {
  const [zoomPct, setZoomPct] = useState(100);
  const [offsetPct, setOffsetPct] = useState(0);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleData = useMemo(() => {
    if (data.length <= 4 || zoomPct >= 99) return data;
    const count = Math.max(4, Math.round((data.length * zoomPct) / 100));
    const maxStart = Math.max(0, data.length - count);
    const start = Math.round((offsetPct / 100) * maxStart);
    return data.slice(start, start + count);
  }, [data, zoomPct, offsetPct]);

  const activeSeries = series.filter((s) => !hidden[s.key]);

  const { minVal, maxVal } = useMemo(() => {
    let mn = Infinity;
    let mx = -Infinity;
    for (const d of visibleData) {
      for (const s of activeSeries) {
        const v = Number(d[s.key]);
        if (Number.isFinite(v)) {
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      if (showBand && typeof d.bandHigh === 'number') {
        mx = Math.max(mx, d.bandHigh);
      }
      if (showBand && typeof d.bandLow === 'number') {
        mn = Math.min(mn, d.bandLow);
      }
    }
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) return { minVal: 0, maxVal: 100 };
    if (mode === 'bar') mn = Math.min(0, mn);
    const pad = Math.max(1, (mx - mn) * 0.12);
    return {
      minVal: Math.max(0, Math.floor(mn - (mode === 'bar' ? 0 : pad * 0.4))),
      maxVal: Math.ceil(mx + pad),
    };
  }, [visibleData, activeSeries, showBand, mode]);

  const w = 720;
  const h = height;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const span = Math.max(1e-3, maxVal - minVal);

  const yPos = (v: number) => padT + chartH - ((v - minVal) / span) * chartH;
  const xPos = (i: number) =>
    padL + (visibleData.length > 1 ? (i / (visibleData.length - 1)) * chartW : chartW / 2);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Number((minVal + t * span).toFixed(1)));
  const hovered = hoverIdx !== null && visibleData[hoverIdx] ? visibleData[hoverIdx] : null;

  return (
    <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-white dark:text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Interactive Legend */}
          <div className="flex flex-wrap items-center gap-2">
            {series.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setHidden((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
                className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg border transition cursor-pointer ${
                  hidden[s.key]
                    ? 'opacity-40 border-slate-700 text-slate-400'
                    : 'border-sky-500/25 bg-slate-900/50 text-slate-200'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                <span>{s.label}</span>
              </button>
            ))}
          </div>

          {/* Interactive Zoom Controls */}
          {data.length > 6 && (
            <div className="flex items-center gap-1.5 text-xs bg-slate-900/60 border border-sky-500/20 rounded-lg px-2 py-1">
              <span className="text-slate-400">Zoom:</span>
              <input
                type="range"
                min={25}
                max={100}
                value={zoomPct}
                onChange={(e) => setZoomPct(Number(e.target.value))}
                className="w-16 accent-cyan-400 cursor-pointer"
                aria-label="Zoom chart"
              />
              {zoomPct < 100 && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={offsetPct}
                  onChange={(e) => setOffsetPct(Number(e.target.value))}
                  className="w-14 accent-sky-400 cursor-pointer"
                  aria-label="Pan chart"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {visibleData.length === 0 ? (
        <div className="h-44 flex items-center justify-center text-sm text-slate-400">
          لا توجد بيانات كافية لعرض الرسم البياني.
        </div>
      ) : (
        <div className="relative w-full">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto select-none">
            {/* Gridlines */}
            {yTicks.map((val) => {
              const y = yPos(val);
              return (
                <g key={val}>
                  <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(148,163,184,0.18)" />
                  <text x={padL - 7} y={y + 4} textAnchor="end" className="fill-slate-300 text-[11px] font-semibold num-en">
                    {val}
                  </text>
                </g>
              );
            })}

            {/* Confidence Interval Band */}
            {showBand && visibleData.length > 1 && (
              <path
                d={(() => {
                  const top = visibleData.map((d, i) => ({
                    x: xPos(i),
                    y: yPos(typeof d.bandHigh === 'number' ? d.bandHigh : Number(d[series[0].key] ?? 0)),
                  }));
                  const bot = [...visibleData].reverse().map((d, revI) => {
                    const i = visibleData.length - 1 - revI;
                    return {
                      x: xPos(i),
                      y: yPos(typeof d.bandLow === 'number' ? d.bandLow : Number(d[series[0].key] ?? 0)),
                    };
                  });
                  return (
                    top.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
                    ' ' +
                    bot.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
                    ' Z'
                  );
                })()}
                fill="rgba(56, 189, 248, 0.16)"
              />
            )}

            {/* Series rendering */}
            {mode === 'bar'
              ? visibleData.map((d, i) => {
                  const groupW = chartW / Math.max(1, visibleData.length);
                  const barW = Math.max(4, Math.min(26, (groupW * 0.72) / Math.max(1, activeSeries.length)));
                  const groupLeft = padL + i * groupW + (groupW - barW * activeSeries.length) / 2;
                  return activeSeries.map((s, sIdx) => {
                    const v = Number(d[s.key] ?? 0);
                    const y = yPos(v);
                    const barH = Math.max(2, padT + chartH - y);
                    return (
                      <rect
                        key={`${i}-${s.key}`}
                        x={groupLeft + sIdx * barW}
                        y={y}
                        width={Math.max(3, barW - 2)}
                        height={barH}
                        rx="3"
                        fill={s.color}
                        fillOpacity={hoverIdx === i ? 1 : 0.82}
                        className="cursor-pointer transition-opacity"
                        onMouseEnter={() => setHoverIdx(i)}
                        onMouseLeave={() => setHoverIdx(null)}
                        onClick={() => onPointClick?.(d)}
                      />
                    );
                  });
                })
              : activeSeries.map((s) => {
                  const pts = visibleData.map((d, i) => ({
                    x: xPos(i),
                    y: yPos(Number(d[s.key] ?? 0)),
                    raw: d,
                  }));
                  const pathD = buildSmoothPath(pts);
                  return (
                    <g key={s.key}>
                      {mode === 'area' && pts.length > 1 && (
                        <path
                          d={`${pathD} L ${pts[pts.length - 1].x} ${padT + chartH} L ${pts[0].x} ${padT + chartH} Z`}
                          fill={s.color}
                          fillOpacity="0.16"
                        />
                      )}
                      <path d={pathD} fill="none" stroke={s.color} strokeWidth="2.4" />
                      {pts.map((pt, i) => {
                        const isAnom = Boolean(pt.raw.isAnomaly);
                        return (
                          <circle
                            key={i}
                            cx={pt.x}
                            cy={pt.y}
                            r={isAnom ? 6 : visibleData.length <= 45 ? 3.2 : 2.2}
                            fill={isAnom ? '#ef4444' : s.color}
                            stroke={isAnom ? '#ffffff' : '#020617'}
                            strokeWidth={isAnom ? 2 : 1}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoverIdx(i)}
                            onMouseLeave={() => setHoverIdx(null)}
                            onClick={() => onPointClick?.(pt.raw)}
                          />
                        );
                      })}
                    </g>
                  );
                })}

            {/* X Labels */}
            {visibleData.map((d, i) => {
              const step = Math.max(1, Math.ceil(visibleData.length / 10));
              if (i % step !== 0 && i !== visibleData.length - 1) return null;
              const x =
                mode === 'bar'
                  ? padL + (i + 0.5) * (chartW / visibleData.length)
                  : xPos(i);
              return (
                <text key={i} x={x} y={h - 6} textAnchor="middle" className="fill-slate-300 text-[11px] font-semibold num-en">
                  {d.label}
                </text>
              );
            })}

            {/* Hover overlay columns for line/area */}
            {mode !== 'bar' &&
              visibleData.map((d, i) => {
                const colW = chartW / Math.max(1, visibleData.length - 1);
                return (
                  <rect
                    key={`hit-${i}`}
                    x={Math.max(padL, xPos(i) - colW / 2)}
                    y={padT}
                    width={colW}
                    height={chartH}
                    fill="transparent"
                    className={onPointClick ? 'cursor-pointer' : ''}
                    onMouseEnter={() => setHoverIdx(i)}
                    onMouseLeave={() => setHoverIdx(null)}
                    onClick={() => onPointClick?.(d)}
                  />
                );
              })}
          </svg>

          {hovered && (
            <div className="pointer-events-none absolute top-2 left-3 z-20 rounded-xl bg-slate-950/95 border border-sky-400/40 px-3 py-2 text-xs shadow-xl">
              <div className="font-semibold text-cyan-300 num-en mb-1">
                {hovered.subLabel || hovered.label}
              </div>
              {activeSeries.map((s) => (
                <div key={s.key} className="flex items-center gap-2 num-en" style={{ color: s.color }}>
                  <span>{s.label}:</span>
                  <span className="font-bold">
                    {String(hovered[s.key] ?? 0)} {s.unit ?? ''}
                  </span>
                </div>
              ))}
              {hovered.isAnomaly && (
                <div className="mt-1 text-red-400 font-semibold">
                  نقطة شاذة (Score: {String(hovered.anomalyScore ?? '')})
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
