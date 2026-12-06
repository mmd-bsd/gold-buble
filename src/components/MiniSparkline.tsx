import React from 'react';

export type SparklineTone = 'up' | 'down' | 'flat' | 'empty';

interface MiniSparklineProps {
  values: number[];
  tone: SparklineTone;
  className?: string;
}

const TONE_CLASS: Record<SparklineTone, string> = {
  up: 'text-emerald-300',
  down: 'text-red-300',
  flat: 'text-slate-400',
  empty: 'text-slate-600',
};

/** Green when the series ends higher than it starts, red when lower. */
export function toneForSeries(values: number[]): SparklineTone {
  const clean = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (clean.length === 0) return 'empty';
  if (clean.length === 1) return 'flat';
  const first = clean[0];
  const last = clean[clean.length - 1];
  if (last > first) return 'up';
  if (last < first) return 'down';
  return 'flat';
}

const WIDTH = 100;
const HEIGHT = 22;
const PAD_Y = 3;

/**
 * Dependency-free inline sparkline. Coordinates are ordinary LTR SVG; the
 * surrounding RTL layout does not mirror the time axis, matching the main
 * charts. Flat or single-point series render a centred line so the tile never
 * jumps, and an empty series keeps the same reserved height.
 */
export const MiniSparkline: React.FC<MiniSparklineProps> = ({ values, tone, className }) => {
  const clean = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  const isFlat = clean.length < 2 || Math.max(...clean) === Math.min(...clean);

  let line: string;
  let area = '';
  if (clean.length === 0 || isFlat) {
    line = `M 0 ${HEIGHT / 2} L ${WIDTH} ${HEIGHT / 2}`;
  } else {
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const span = max - min;
    const points = clean.map((value, index) => {
      const x = (index / (clean.length - 1)) * WIDTH;
      const y = HEIGHT - PAD_Y - ((value - min) / span) * (HEIGHT - PAD_Y * 2);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    });
    line = `M ${points.join(' L ')}`;
    area = `${line} L ${WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`;
  }

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className={`${TONE_CLASS[tone]} ${className ?? ''}`}
      aria-hidden="true"
      focusable="false"
    >
      {area && <path d={area} fill="currentColor" opacity={0.12} stroke="none" />}
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        opacity={clean.length === 0 ? 0.45 : 1}
      />
    </svg>
  );
};
