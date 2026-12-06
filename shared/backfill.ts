import { calculateBubble, calculateTheoretical18KToman } from './engine/calculator.ts';
import { tgjuRialPerGramToToman, usdRialToToman } from './engine/normalization.ts';
import type { MeasurementRecord, UsdRateSource } from './types.ts';

export interface DailySeriesPoint {
  dateGregorian: string;
  timestampMs: number;
  closeValue: number;
}

/**
 * Joins TGJU daily USD, gold18 and global ounce series into backfill
 * measurements. Only dates where all required inputs exist are used.
 * When `rateSource` is a tether basis, the TGJU tether series feeds the
 * theoretical price and the dollar series is used for any day missing tether
 * data. For `nobitex_tether`, history intentionally uses this TGJU series:
 * live values come from Nobitex, but no daily Nobitex history is fetched.
 */
export function buildBackfillMeasurements(
  usdHist: DailySeriesPoint[],
  goldHist: DailySeriesPoint[],
  onsHist: DailySeriesPoint[],
  tetherHist: DailySeriesPoint[] = [],
  rateSource: UsdRateSource = 'dollar',
  btcHist: DailySeriesPoint[] = []
): MeasurementRecord[] {
  if (usdHist.length === 0 || goldHist.length === 0 || onsHist.length === 0) {
    return [];
  }

  const usdMap = new Map(usdHist.map((d) => [d.dateGregorian, d]));
  const onsMap = new Map(onsHist.map((d) => [d.dateGregorian, d]));
  const tetherMap = new Map(tetherHist.map((d) => [d.dateGregorian, d]));
  const btcMap = new Map(btcHist.map((d) => [d.dateGregorian, d]));
  const records: MeasurementRecord[] = [];

  for (const goldDay of goldHist) {
    const usdDay = usdMap.get(goldDay.dateGregorian);
    const onsDay = onsMap.get(goldDay.dateGregorian);
    if (!usdDay || !onsDay) continue;

    const tetherDay = tetherMap.get(goldDay.dateGregorian) ?? null;
    const btcDay = btcMap.get(goldDay.dateGregorian) ?? null;
    const useTether = rateSource !== 'dollar' && tetherDay !== null;
    const rateIrr = useTether ? (tetherDay as DailySeriesPoint).closeValue : usdDay.closeValue;

    const theo = calculateTheoretical18KToman(onsDay.closeValue, rateIrr);
    const tgjuGoldToman = tgjuRialPerGramToToman(goldDay.closeValue);
    const bubble = calculateBubble(tgjuGoldToman, theo.roundedToman);

    records.push({
      id: goldDay.timestampMs,
      timestamp: goldDay.timestampMs,
      usdIrr: usdDay.closeValue,
      usdToman: usdRialToToman(usdDay.closeValue),
      usdtIrr: tetherDay?.closeValue ?? null,
      usdtToman: tetherDay ? usdRialToToman(tetherDay.closeValue) : null,
      usdtNobitexToman: null,
      btcUsd: btcDay?.closeValue ?? null,
      btcChangePercent: null,
      // Label the requested basis (not the per-day fallback) so the client can
      // tell when a refetch is needed after switching the rate source.
      usdRateSource: rateSource,
      globalOunceUsd: onsDay.closeValue,
      tgjuGold18Toman: tgjuGoldToman,
      digikalaGold18Toman: null,
      referencePriceToman: tgjuGoldToman,
      referenceMode: 'tgju_fallback',
      theoreticalPriceToman: theo.roundedToman,
      bubbleToman: bubble.bubbleToman,
      bubblePercent: bubble.bubblePercent,
      discrepancyToman: null,
      discrepancyExceeded: false,
      dataQuality: 'cached',
      tgjuStatus: 'cached',
      digikalaStatus: 'unavailable',
      tgjuSourceTs: goldDay.dateGregorian,
      digikalaSourceTs: null,
    });
  }

  return records.sort((a, b) => a.timestamp - b.timestamp);
}
