import type { BtcTrend, MeasurementRecord } from './types.ts';

// Iran has used a fixed +03:30 offset with no DST since 2022, matching
// `parseTgjuTehranTimestamp`.
const TEHRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TREND_POINTS = 40;
const RECENT_DAYS = 7;

export function tehranDayStartMs(now: number): number {
  return Math.floor((now + TEHRAN_OFFSET_MS) / DAY_MS) * DAY_MS - TEHRAN_OFFSET_MS;
}

function isValidBtc(value: number | null | undefined): value is number {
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

/**
 * Builds the dashboard BTC sparkline. Prefers today's live samples (Tehran
 * day) once at least three exist; otherwise falls back to the last seven daily
 * closes from the TGJU backfill. Returns empty values instead of throwing when
 * no usable data exists.
 */
export function buildBtcTrend(input: {
  live: MeasurementRecord[];
  backfill: MeasurementRecord[];
  latest: MeasurementRecord | null;
  now: number;
}): BtcTrend {
  const { live, backfill, latest, now } = input;
  const dayStart = tehranDayStartMs(now);

  const todayValues = live
    .filter(
      (point) =>
        point.timestamp >= dayStart &&
        point.timestamp <= now + 60_000 &&
        isValidBtc(point.btcUsd)
    )
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((point) => point.btcUsd as number);

  let values: number[];
  let mode: 'today' | 'recent';
  if (todayValues.length >= 3) {
    mode = 'today';
    values = downsampleValues(todayValues);
  } else {
    mode = 'recent';
    values = backfill
      .filter((point) => isValidBtc(point.btcUsd))
      .slice(-RECENT_DAYS)
      .map((point) => point.btcUsd as number);
  }

  const latestChange = latest?.btcChangePercent;
  let changePercent =
    typeof latestChange === 'number' && Number.isFinite(latestChange) ? latestChange : null;

  if (changePercent === null && values.length >= 2 && values[0] > 0) {
    const first = values[0];
    const last = values[values.length - 1];
    changePercent = Number((((last - first) / first) * 100).toFixed(2));
  }

  return { values, mode, changePercent };
}
