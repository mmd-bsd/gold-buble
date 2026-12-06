import type { CollectorReading, NobitexRawData } from '../../shared/types.ts';
import { parsePositiveNumeric, parseSignedNumeric, rialToToman } from '../../shared/engine/normalization.ts';

const NOBITEX_STATS_URL = 'https://apiv2.nobitex.ir/market/stats?srcCurrency=usdt&dstCurrency=rls';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

interface NobitexMarketStats {
  latest?: unknown;
  dayChange?: unknown;
}

interface NobitexStatsPayload {
  status?: unknown;
  stats?: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Parses the Nobitex market-stats response. `latest` is quoted in Rial, so the
 * Toman value is derived with the shared normalization helper. Returns null
 * for any shape/number that cannot be trusted instead of coercing to zero.
 */
export function parseNobitexStats(payload: unknown): NobitexRawData | null {
  if (!isObject(payload)) return null;
  const statsPayload = payload as NobitexStatsPayload;
  if (statsPayload.status !== 'ok') return null;
  const stats = statsPayload.stats;
  if (!isObject(stats)) return null;

  const entry = stats['usdt-rls'];
  if (!isObject(entry)) return null;

  const market = entry as NobitexMarketStats;
  const usdtRls = parsePositiveNumeric(market.latest);
  if (usdtRls === null) return null;

  return {
    usdtRls,
    usdtToman: rialToToman(usdtRls),
    usdtChangePercent: parseSignedNumeric(market.dayChange),
  };
}

let lastValidReading: CollectorReading<NobitexRawData> | null = null;

/**
 * Fetches the Nobitex USDT/IRR quote. This collector is only called when the
 * Nobitex tether basis is requested, so a failure never affects the default
 * dollar/TGJU-tether path. All errors are caught and degrade to a cached or
 * unavailable reading.
 */
export async function collectNobitex(): Promise<CollectorReading<NobitexRawData>> {
  const startedAt = Date.now();
  try {
    const response = await fetch(NOBITEX_STATS_URL, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from Nobitex feed`);
    }

    const payload = (await response.json()) as unknown;
    const data = parseNobitexStats(payload);
    if (!data) {
      throw new Error('Invalid Nobitex market stats payload');
    }

    const now = Date.now();
    const reading: CollectorReading<NobitexRawData> = {
      source: 'nobitex',
      status: 'live',
      data,
      fetchedAt: now,
      sourceTimestamp: new Date(now).toISOString(),
      sourceTimestampMs: now,
      ageSeconds: 0,
      latencyMs: now - startedAt,
      error: null,
    };

    lastValidReading = reading;
    return reading;
  } catch (err) {
    const now = Date.now();
    const message = err instanceof Error ? err.message : 'Unknown Nobitex error';

    if (lastValidReading && lastValidReading.data) {
      const ageSeconds = Math.max(0, Math.floor((now - lastValidReading.fetchedAt) / 1000));
      return {
        ...lastValidReading,
        status: 'cached',
        ageSeconds,
        latencyMs: now - startedAt,
        error: `خطا در دریافت نوبیتکس (${message})؛ استفاده از آخرین داده معتبر`,
      };
    }

    return {
      source: 'nobitex',
      status: 'unavailable',
      data: null,
      fetchedAt: now,
      sourceTimestamp: null,
      sourceTimestampMs: null,
      ageSeconds: null,
      latencyMs: now - startedAt,
      error: message,
    };
  }
}
