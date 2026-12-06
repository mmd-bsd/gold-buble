import type { IncomingMessage, ServerResponse } from 'node:http';
import { collectDigikala } from '../server/collectors/digikala.ts';
import { collectNobitex } from '../server/collectors/nobitex.ts';
import { collectTgju, fetchTgjuDailyHistory } from '../server/collectors/tgju.ts';
import { buildBackfillMeasurements } from '../shared/backfill.ts';
import type { MarketApiResponse, MeasurementRecord, UsdRateSource } from '../shared/types.ts';

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}

/**
 * Stateless market endpoint: fetches the two upstream sources, normalizes
 * them, and returns raw collector readings. All pricing math, persistence
 * and alerting happen in the browser.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'فقط درخواست GET پشتیبانی می‌شود.' });
    return;
  }

  try {
    const url = new URL(req.url ?? '/api/market', 'http://localhost');
    const staleParam = Number(url.searchParams.get('stale'));
    const staleThresholdSec =
      Number.isFinite(staleParam) && staleParam >= 30 && staleParam <= 86400
        ? Math.round(staleParam)
        : 300;
    const includeHistory = url.searchParams.get('history') === '1';
    const rateParam = url.searchParams.get('rate');
    const rateSource: UsdRateSource =
      rateParam === 'tether' || rateParam === 'nobitex_tether' ? rateParam : 'dollar';
    const daysParam = Number(url.searchParams.get('days'));
    const historyDays =
      Number.isFinite(daysParam) && daysParam >= 30 && daysParam <= 730 ? Math.round(daysParam) : 730;

    // Nobitex is fetched only when its basis is requested, so the default
    // dollar/TGJU-tether path never waits on an optional upstream.
    const [tgju, digikala, nobitex] = await Promise.all([
      collectTgju(staleThresholdSec),
      collectDigikala(),
      rateSource === 'nobitex_tether' ? collectNobitex() : Promise.resolve(null),
    ]);

    let history: MeasurementRecord[] | undefined;
    if (includeHistory) {
      try {
        const [usdHist, goldHist, onsHist, tetherHist, btcHist] = await Promise.all([
          fetchTgjuDailyHistory('price_dollar_rl', historyDays),
          fetchTgjuDailyHistory('geram18', historyDays),
          fetchTgjuDailyHistory('ons', historyDays),
          rateSource !== 'dollar'
            ? fetchTgjuDailyHistory('crypto-tether-irr', historyDays)
            : Promise.resolve([]),
          fetchTgjuDailyHistory('crypto-bitcoin', historyDays),
        ]);
        history = buildBackfillMeasurements(
          usdHist,
          goldHist,
          onsHist,
          tetherHist,
          rateSource,
          btcHist
        );
      } catch {
        // Backfill is best-effort; live data is still returned.
        history = [];
      }
    }

    const body: MarketApiResponse = {
      tgju,
      digikala,
      nobitex,
      history,
      serverTime: Date.now(),
    };
    sendJson(res, 200, body);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'خطای ناشناخته';
    sendJson(res, 500, { error: `خطا در دریافت داده بازار: ${message}` });
  }
}
