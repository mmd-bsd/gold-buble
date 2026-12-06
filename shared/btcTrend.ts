import type { MeasurementRecord, SeriesTrend } from './types.ts';

// Iran has used a fixed +03:30 offset with no DST since 2022, matching
// `parseTgjuTehranTimestamp`.
const TEHRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TREND_POINTS = 40;

export function tehranDayStartMs(now: number): number {
  return Math.floor((now + TEHRAN_OFFSET_MS) / DAY_MS) * DAY_MS - TEHRAN_OFFSET_MS;
}

function isValidValue(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function downsampleValues(values: number[], maxPoints = MAX_TREND_POINTS): number[] {
  if (values.length <= maxPoints) return [...values];
  const step = (values.length - 1) / (maxPoints - 1);
  const sampled: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    sampled.push(values[Math.round(i * step)]);
  }
  return sampled;
}

export interface SeriesTrendInput {
  live: MeasurementRecord[];
  backfill: MeasurementRecord[];
  field: (record: MeasurementRecord) => number | null;
  changePercent?: number | null;
  now: number;
}

/**
 * Builds today's tile sparkline from one measurement field. Uses today's live
 * samples (Tehran day) and prepends the most recent pre-today value as the
 * baseline, so the day change is available even on the first load. Returns
 * empty values instead of throwing when no usable data exists.
 */
export function buildSeriesTrend(input: SeriesTrendInput): SeriesTrend {
  const { live, backfill, field, changePercent: providedChange, now } = input;
  const dayStart = tehranDayStartMs(now);
  const isValid = (value: number | null | undefined): value is number => isValidValue(value);

  const todayValues = live
    .filter(
      (point) =>
        point.timestamp >= dayStart && point.timestamp <= now + 60_000 && isValid(field(point))
    )
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((point) => field(point) as number);

  // Most recent value before today (yesterday's close), from either the daily
  // backfill or persisted live samples.
  let baseline: number | null = null;
  let baselineTs = -Infinity;
  for (const point of [...backfill, ...live]) {
    if (point.timestamp >= dayStart) continue;
    const value = field(point);
    if (isValid(value) && point.timestamp > baselineTs) {
      baseline = value;
      baselineTs = point.timestamp;
    }
  }

  const values = downsampleValues(baseline !== null ? [baseline, ...todayValues] : todayValues);

  let changePercent =
    typeof providedChange === 'number' && Number.isFinite(providedChange) ? providedChange : null;

  if (changePercent === null && values.length >= 2 && values[0] > 0) {
    const first = values[0];
    const last = values[values.length - 1];
    changePercent = Number((((last - first) / first) * 100).toFixed(2));
  }

  return { values, changePercent };
}

/** BTC-specific wrapper: uses TGJU's day change when it is available. */
export function buildBtcTrend(input: {
  live: MeasurementRecord[];
  backfill: MeasurementRecord[];
  latest: MeasurementRecord | null;
  now: number;
}): SeriesTrend {
  return buildSeriesTrend({
    live: input.live,
    backfill: input.backfill,
    field: (record) => record.btcUsd,
    changePercent: input.latest?.btcChangePercent ?? null,
    now: input.now,
  });
}
