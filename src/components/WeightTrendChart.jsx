import React, { useState, useMemo, useId } from 'react';
import { TrendingUp, TrendingDown, Minus, Scale } from 'lucide-react';
import { formatDateDDMMYYYY, parseInputDate } from '../utils/dateFormat';

function toSortKey(entry) {
  const iso = parseInputDate(entry?.logged_at) || '';
  const raw = String(entry?.logged_at || '').trim();
  const timeMatch = raw.match(/[ T](\d{2}:\d{2}(?::\d{2})?)/);
  const timePart = timeMatch ? timeMatch[1].padEnd(8, ':00') : '00:00:00';
  return {
    dateTime: `${iso} ${timePart}`,
    id: Number(entry?.id || 0),
  };
}

function sortChronologically(entries) {
  return [...entries].sort((a, b) => {
    const ka = toSortKey(a);
    const kb = toSortKey(b);
    if (ka.dateTime !== kb.dateTime) {
      return ka.dateTime.localeCompare(kb.dateTime);
    }
    return ka.id - kb.id;
  });
}

function buildSmoothPath(points) {
  if (points.length < 2) return '';
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = ((prev.x + curr.x) / 2).toFixed(2);
    d += ` C ${midX} ${prev.y.toFixed(2)}, ${midX} ${curr.y.toFixed(2)}, ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
  }
  return d;
}

export function WeightTrendChart({ entries = [] }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const gradientId = useId().replace(/:/g, '');

  const validSorted = useMemo(() => {
    const list = Array.isArray(entries) ? entries : [];
    const valid = list.filter((item) => {
      const w = Number(item?.weight_kg);
      return Number.isFinite(w) && w > 0;
    });
    return sortChronologically(valid);
  }, [entries]);

  if (validSorted.length === 0) {
    return null;
  }

  if (validSorted.length === 1) {
    const only = validSorted[0];
    return (
      <div className="bg-[#161717] border border-[#2a2c2c] rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#CCFF00]/10 border border-[#CCFF00]/30 text-[#CCFF00] flex items-center justify-center flex-shrink-0">
            <Scale className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-white">
              Weight Trend
            </p>
            <p className="text-xs text-slate-400">
              Log one more weight entry to view the trend curve
            </p>
          </div>
        </div>
        <div className="text-xs font-mono text-slate-300 bg-[#202222] border border-[#2a2c2c] px-3 py-1.5 rounded-lg w-fit">
          {Number(only.weight_kg).toFixed(1)} kg ({formatDateDDMMYYYY(only.logged_at)})
        </div>
      </div>
    );
  }

  const firstWeight = Number(validSorted[0].weight_kg);
  const latestWeight = Number(validSorted[validSorted.length - 1].weight_kg);
  const netChange = Number((latestWeight - firstWeight).toFixed(1));

  const W = 600;
  const H = 130;
  const padX = 16;
  const padTop = 18;
  const padBottom = 18;
  const plotW = W - padX * 2;
  const plotH = H - padTop - padBottom;

  const weights = validSorted.map((e) => Number(e.weight_kg));
  const minW = Math.min(...weights);
  const maxW = Math.max(...weights);
  const span = maxW - minW;

  const points = validSorted.map((entry, idx) => {
    const w = Number(entry.weight_kg);
    const x = padX + (idx / (validSorted.length - 1)) * plotW;
    const y = span === 0
      ? padTop + plotH / 2
      : padTop + plotH - ((w - minW) / span) * plotH;
    return {
      ...entry,
      weightNum: w,
      x,
      y,
      leftPct: (x / W) * 100,
      topPct: (y / H) * 100,
    };
  });

  const linePath = buildSmoothPath(points);
  const firstPt = points[0];
  const lastPt = points[points.length - 1];
  const areaPath = `${linePath} L ${lastPt.x.toFixed(2)} ${H} L ${firstPt.x.toFixed(2)} ${H} Z`;

  const isUp = netChange > 0;
  const isDown = netChange < 0;
  const formattedDiff = isUp
    ? `+${netChange.toFixed(1)} kg`
    : isDown
    ? `${netChange.toFixed(1)} kg`
    : '0.0 kg';

  const badgeClass = isDown
    ? 'bg-[#B8FF00]/10 border-[#B8FF00]/30 text-[#B8FF00]'
    : isUp
    ? 'bg-red-500/10 border-red-500/30 text-red-400'
    : 'bg-[#202222] border-[#2a2c2c] text-slate-300';

  const activePoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div className="bg-[#161717] border border-[#2a2c2c] rounded-2xl p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Weight Trend
          </span>
          <span className="text-[11px] text-slate-500 font-mono">
            ({validSorted.length} entries)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400 hidden sm:inline">
            {formatDateDDMMYYYY(firstPt.logged_at)} - {formatDateDDMMYYYY(lastPt.logged_at)}
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-xs font-bold font-mono ${badgeClass}`}
          >
            {isUp && <TrendingUp className="w-3.5 h-3.5" />}
            {isDown && <TrendingDown className="w-3.5 h-3.5" />}
            {!isUp && !isDown && <Minus className="w-3.5 h-3.5" />}
            {formattedDiff}
          </span>
        </div>
      </div>

      <div className="relative w-full h-[130px] select-none">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="w-full h-full overflow-visible"
          aria-label="Weight trend line chart"
        >
          <defs>
            <linearGradient id={`wt-fill-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#B8FF00" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#B8FF00" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[0.2, 0.5, 0.8].map((ratio) => {
            const gy = (padTop + plotH * ratio).toFixed(2);
            return (
              <line
                key={ratio}
                x1={padX}
                y1={gy}
                x2={W - padX}
                y2={gy}
                stroke="#2a2c2c"
                strokeWidth="1"
                strokeDasharray="3 4"
              />
            );
          })}

          <path d={areaPath} fill={`url(#wt-fill-${gradientId})`} />
          <path
            d={linePath}
            fill="none"
            stroke="#B8FF00"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>

        {points.map((pt, idx) => {
          const isActive = hoveredIdx === idx;
          return (
            <button
              key={pt.id ?? `${pt.logged_at}-${idx}`}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              aria-label={`${pt.weightNum} kg on ${formatDateDDMMYYYY(pt.logged_at)}`}
              style={{ left: `${pt.leftPct}%`, top: `${pt.topPct}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center cursor-pointer focus:outline-none group"
            >
              <span
                className={`block rounded-full transition-all duration-150 ${
                  isActive
                    ? 'w-3.5 h-3.5 bg-[#B8FF00] ring-4 ring-[#B8FF00]/25'
                    : 'w-2.5 h-2.5 bg-[#161717] border-2 border-[#B8FF00] group-hover:scale-125'
                }`}
              />
            </button>
          );
        })}

        {activePoint && (
          <div
            style={{
              left: `${activePoint.leftPct}%`,
              top: `${activePoint.topPct}%`,
            }}
            className={`pointer-events-none absolute z-20 px-2.5 py-1.5 rounded-lg bg-[#202222] border border-[#323535] shadow-xl whitespace-nowrap text-xs ${
              activePoint.leftPct < 15
                ? 'translate-x-0'
                : activePoint.leftPct > 85
                ? '-translate-x-full'
                : '-translate-x-1/2'
            } ${
              activePoint.topPct < 42 ? 'mt-3' : '-translate-y-full -mt-3'
            }`}
          >
            <div className="font-bold text-[#B8FF00] font-mono">
              {activePoint.weightNum} kg
            </div>
            <div className="text-[10px] text-slate-300 font-mono">
              {formatDateDDMMYYYY(activePoint.logged_at)}
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-between items-center text-[10px] font-mono text-slate-500 px-1">
        <span>Min: {minW.toFixed(1)} kg</span>
        <span>Max: {maxW.toFixed(1)} kg</span>
      </div>
    </div>
  );
}

export default WeightTrendChart;
