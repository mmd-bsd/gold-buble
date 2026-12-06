import assert from 'node:assert/strict';
import test from 'node:test';
import { seedRules } from '../shared/defaults.ts';
import { evaluateVolatilityRules } from '../shared/engine/alerts.ts';
import {
  calculateBubble,
  calculateTheoretical18KToman,
  resolveReferencePrice,
} from '../shared/engine/calculator.ts';
import {
  digikalaRialPerMgToTomanPerGram,
  parsePositiveNumeric,
  parseSignedNumeric,
  parseTgjuTehranTimestamp,
  tgjuRialPerGramToToman,
  usdRialToToman,
} from '../shared/engine/normalization.ts';
import { buildBtcTrend, buildSeriesTrend, tehranDayStartMs } from '../shared/btcTrend.ts';
import { buildBackfillMeasurements } from '../shared/backfill.ts';
import { isDuplicateMeasurement } from '../shared/history.ts';
import { parseNobitexStats } from '../server/collectors/nobitex.ts';
import type { AlertRuleUpdate, AlertEvaluationResult } from '../shared/engine/alerts.ts';
import type { AlertRuleRecord, MeasurementRecord } from '../shared/types.ts';

function applyRuleUpdates(
  rules: AlertRuleRecord[],
  updates: AlertRuleUpdate[]
): AlertRuleRecord[] {
  const byId = new Map(updates.map((u) => [u.id, u]));
  return rules.map((rule) => {
    const update = byId.get(rule.id);
    return update
      ? { ...rule, lastTriggeredAt: update.lastTriggeredAt, lastState: update.lastState }
      : rule;
  });
}

function makeMeasurement(
  overrides: Partial<MeasurementRecord> & { timestamp: number }
): MeasurementRecord {
  return {
    id: overrides.timestamp,
    usdIrr: 2_800_000,
    usdToman: 280_000,
    usdtIrr: null,
    usdtToman: null,
    usdtNobitexToman: null,
    btcUsd: null,
    btcChangePercent: null,
    usdRateSource: 'dollar',
    globalOunceUsd: 3500,
    tgjuGold18Toman: 24_000_000,
    digikalaGold18Toman: 24_000_000,
    referencePriceToman: 24_000_000,
    referenceMode: 'averaged',
    theoreticalPriceToman: 23_800_000,
    bubbleToman: 200_000,
    bubblePercent: 0.84,
    discrepancyToman: 0,
    discrepancyExceeded: false,
    dataQuality: 'live',
    tgjuStatus: 'live',
    digikalaStatus: 'live',
    tgjuSourceTs: null,
    digikalaSourceTs: null,
    ...overrides,
  };
}

function alertTypes(result: AlertEvaluationResult): Set<string> {
  return new Set(result.alerts.map((a) => a.ruleType));
}

test('Currency & unit normalization (Rial/Toman, mg/gram, Persian numerals)', () => {
  assert.equal(parsePositiveNumeric('2,876,000'), 2876000);
  assert.equal(parsePositiveNumeric('۲٬۸۷۶٬۰۰۰'), 2876000);
  assert.equal(parsePositiveNumeric('0'), null);
  assert.equal(parsePositiveNumeric('-500'), null);
  assert.equal(parsePositiveNumeric('invalid'), null);

  assert.equal(usdRialToToman(2_876_000), 287_600);
  assert.equal(tgjuRialPerGramToToman(254_506_000), 25_450_600);
  assert.equal(digikalaRialPerMgToTomanPerGram(254_975), 25_497_500);

  const tehranMs = parseTgjuTehranTimestamp('2026-11-25 13:29:41');
  assert.equal(tehranMs, Date.parse('2026-11-25T13:29:41+03:30'));
});

test('Theoretical 18K gold formula matches manual calculation', () => {
  // Manual: ((3525.78 * 2,876,000 / 31.1034768) * (18 / 24)) / 10 = 24,450,988.257 -> 24,450,988
  const result = calculateTheoretical18KToman(3525.78, 2_876_000);
  assert.equal(result.roundedToman, 24_450_988);
  assert.ok(Math.abs(result.exactToman - 24_450_988.26) < 0.01);
});

test('Positive, negative, and zero gold bubble calculations retain exact sign', () => {
  const positive = calculateBubble(25_474_050, 24_451_483);
  assert.equal(positive.bubbleToman, 1_022_567);
  assert.equal(positive.sign, 'positive');
  assert.ok(positive.bubblePercent > 4.18 && positive.bubblePercent < 4.19);

  const negative = calculateBubble(24_000_000, 24_451_483);
  assert.equal(negative.bubbleToman, -451_483);
  assert.equal(negative.sign, 'negative');
  assert.ok(negative.bubblePercent < 0);

  const zero = calculateBubble(24_451_483, 24_451_483);
  assert.equal(zero.bubbleToman, 0);
  assert.equal(zero.bubblePercent, 0);
  assert.equal(zero.sign, 'zero');
  assert.equal(zero.isNearZero, true);
});

test('Source discrepancy rule: <= 100,000 averages, > 100,000 requires selection unless chosen or overridden', () => {
  const withinThreshold = resolveReferencePrice({
    tgjuToman: 25_450_600,
    digikalaToman: 25_550_600, // exact 100,000 boundary
    tgjuValid: true,
    digikalaValid: true,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'auto',
    manualOverrideEnabled: false,
    manualOverridePriceToman: null,
  });
  assert.equal(withinThreshold.referenceMode, 'averaged');
  assert.equal(withinThreshold.referencePriceToman, 25_500_600);
  assert.equal(withinThreshold.discrepancyExceeded, false);

  const exceededUnresolved = resolveReferencePrice({
    tgjuToman: 25_450_600,
    digikalaToman: 25_550_601, // 100,001 > 100,000
    tgjuValid: true,
    digikalaValid: true,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'auto',
    manualOverrideEnabled: false,
    manualOverridePriceToman: null,
  });
  assert.equal(exceededUnresolved.referenceMode, 'unresolved');
  assert.equal(exceededUnresolved.referencePriceToman, null);
  assert.equal(exceededUnresolved.discrepancyExceeded, true);
  assert.equal(exceededUnresolved.requiresUserSelection, true);

  const exceededSelectedDigikala = resolveReferencePrice({
    tgjuToman: 25_450_600,
    digikalaToman: 25_650_000,
    tgjuValid: true,
    digikalaValid: true,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'digikala',
    manualOverrideEnabled: false,
    manualOverridePriceToman: null,
  });
  assert.equal(exceededSelectedDigikala.referenceMode, 'digikala');
  assert.equal(exceededSelectedDigikala.referencePriceToman, 25_650_000);
  assert.equal(exceededSelectedDigikala.discrepancyExceeded, true);

  const manualOverride = resolveReferencePrice({
    tgjuToman: 25_450_600,
    digikalaToman: 25_650_000,
    tgjuValid: true,
    digikalaValid: true,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'auto',
    manualOverrideEnabled: true,
    manualOverridePriceToman: 25_500_000,
  });
  assert.equal(manualOverride.referenceMode, 'manual');
  assert.equal(manualOverride.referencePriceToman, 25_500_000);
});

test('Unavailable source handling falls back cleanly or stays null without silent zeros', () => {
  const singleSourceFallback = resolveReferencePrice({
    tgjuToman: 25_450_600,
    digikalaToman: null,
    tgjuValid: true,
    digikalaValid: false,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'auto',
    manualOverrideEnabled: false,
    manualOverridePriceToman: null,
  });
  assert.equal(singleSourceFallback.referenceMode, 'tgju_fallback');
  assert.equal(singleSourceFallback.referencePriceToman, 25_450_600);

  const bothDown = resolveReferencePrice({
    tgjuToman: null,
    digikalaToman: null,
    tgjuValid: false,
    digikalaValid: false,
    autoAveraging: true,
    discrepancyThresholdToman: 100_000,
    preferredSource: 'auto',
    manualOverrideEnabled: false,
    manualOverridePriceToman: null,
  });
  assert.equal(bothDown.referenceMode, 'unavailable');
  assert.equal(bothDown.referencePriceToman, null);
});

test('Volatility engine triggers alerts on threshold/zero-cross and prevents duplicate spam via cooldown', () => {
  const baseTime = 1_764_000_000_000;
  let rules = seedRules();

  const first = makeMeasurement({ timestamp: baseTime });
  const firstEval = evaluateVolatilityRules({ current: first, history: [first], rules, now: baseTime });
  assert.equal(firstEval.alerts.length, 0);
  rules = applyRuleUpdates(rules, firstEval.ruleUpdates);

  // Drop bubble sharply to negative (-400,000 Toman) 5 minutes later
  const second = makeMeasurement({
    timestamp: baseTime + 5 * 60 * 1000,
    tgjuGold18Toman: 23_400_000,
    digikalaGold18Toman: 23_400_000,
    referencePriceToman: 23_400_000,
    bubbleToman: -400_000,
    bubblePercent: -1.68,
  });

  const secondEval = evaluateVolatilityRules({
    current: second,
    history: [first, second],
    rules,
    now: second.timestamp,
  });
  const secondTypes = alertTypes(secondEval);
  assert.ok(secondTypes.has('bubble_abs_change'));
  assert.ok(secondTypes.has('threshold_low'));
  assert.ok(secondTypes.has('zero_cross'));
  rules = applyRuleUpdates(rules, secondEval.ruleUpdates);

  // 1 minute later, same negative regime -> cooldown must block duplicates
  const third = makeMeasurement({
    timestamp: baseTime + 6 * 60 * 1000,
    tgjuGold18Toman: 23_350_000,
    digikalaGold18Toman: 23_350_000,
    referencePriceToman: 23_350_000,
    bubbleToman: -450_000,
    bubblePercent: -1.89,
  });

  const thirdEval = evaluateVolatilityRules({
    current: third,
    history: [first, second, third],
    rules,
    now: third.timestamp,
  });
  assert.equal(thirdEval.alerts.length, 0);
});

test('Window rules skip anchors that are far older than the rule window', () => {
  const now = 1_764_100_000_000;
  const old = makeMeasurement({
    timestamp: now - 3 * 24 * 60 * 60 * 1000,
    bubbleToman: 0,
  });
  const current = makeMeasurement({ timestamp: now, bubbleToman: 2_000_000 });

  const result = evaluateVolatilityRules({
    current,
    history: [old, current],
    rules: seedRules(),
    now,
  });

  assert.equal(result.alerts.some((a) => a.ruleType === 'bubble_abs_change'), false);
});

test('Signed numeric parser handles negatives, percent signs and Persian digits', () => {
  assert.equal(parseSignedNumeric('-5.12'), -5.12);
  assert.equal(parseSignedNumeric('+0.84%'), 0.84);
  assert.equal(parseSignedNumeric('−2.5'), -2.5);
  assert.equal(parseSignedNumeric('۱٬۲۵۰.۵'), 1250.5);
  assert.equal(parseSignedNumeric(0), 0);
  assert.equal(parseSignedNumeric('0'), 0);
  assert.equal(parseSignedNumeric('abc'), null);
  assert.equal(parseSignedNumeric('5%x'), null);
  assert.equal(parseSignedNumeric(null), null);
});

test('Nobitex stats parser converts Rial to Toman and keeps the signed day change', () => {
  const parsed = parseNobitexStats({
    status: 'ok',
    stats: { 'usdt-rls': { latest: '3,012,350', dayChange: '-0.42' } },
  });
  assert.deepEqual(parsed, {
    usdtRls: 3_012_350,
    usdtToman: 301_235,
    usdtChangePercent: -0.42,
  });

  assert.equal(parseNobitexStats({ status: 'failed', stats: {} }), null);
  assert.equal(parseNobitexStats({ status: 'ok', stats: { 'usdt-rls': { latest: 'n/a' } } }), null);
  assert.equal(parseNobitexStats(null), null);
});

test('BTC trend uses today samples plus the previous close baseline', () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  const dayStart = tehranDayStartMs(now);

  const live = [0, 1, 2].map((index) =>
    makeMeasurement({
      timestamp: dayStart + (index + 1) * 1000,
      btcUsd: 100 + index * 5,
      btcChangePercent: 2.5,
    })
  );

  const today = buildBtcTrend({ live, backfill: [], latest: live[2], now });
  assert.deepEqual(today.values, [100, 105, 110]);
  assert.equal(today.changePercent, 2.5);

  const backfill = [7, 6, 5, 4, 3, 2, 1].map((daysAgo) =>
    makeMeasurement({
      timestamp: dayStart - daysAgo * 86_400_000,
      btcUsd: 100 - daysAgo,
    })
  );

  const withBaseline = buildBtcTrend({ live: live.slice(0, 1), backfill, latest: live[0], now });
  assert.deepEqual(withBaseline.values, [99, 100]);

  assert.deepEqual(buildBtcTrend({ live: [], backfill: [], latest: null, now }), {
    values: [],
    changePercent: null,
  });
});

test('Series trend prepends the previous close and derives the day change', () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  const dayStart = tehranDayStartMs(now);
  const live = [0, 1].map((index) =>
    makeMeasurement({
      timestamp: dayStart + (index + 1) * 1000,
      digikalaGold18Toman: 24_000_000 + index * 1000,
    })
  );

  const withoutBaseline = buildSeriesTrend({
    live,
    backfill: [makeMeasurement({ timestamp: dayStart - 86_400_000, digikalaGold18Toman: null })],
    field: (record) => record.digikalaGold18Toman,
    now,
  });
  assert.deepEqual(withoutBaseline.values, [24_000_000, 24_001_000]);

  const withBaseline = buildSeriesTrend({
    live,
    backfill: [
      makeMeasurement({ timestamp: dayStart - 86_400_000, digikalaGold18Toman: 24_010_000 }),
    ],
    field: (record) => record.digikalaGold18Toman,
    now,
  });
  assert.deepEqual(withBaseline.values, [24_010_000, 24_000_000, 24_001_000]);
  assert.equal(withBaseline.changePercent, -0.04);

  assert.deepEqual(
    buildSeriesTrend({ live: [], backfill: [], field: (record) => record.btcUsd, now }),
    { values: [], changePercent: null }
  );
});

test('BTC movement alone is not deduplicated', () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  const base = makeMeasurement({ timestamp: now, btcUsd: 40_000 });
  const moved = makeMeasurement({ timestamp: now + 30_000, btcUsd: 40_100 });
  const same = makeMeasurement({ timestamp: now + 30_000, btcUsd: 40_000 });

  assert.equal(isDuplicateMeasurement(base, moved), false);
  assert.equal(isDuplicateMeasurement(base, same), true);
});

test('Backfill joins BTC closes and labels the Nobitex basis', () => {
  const date = '2026/12/05';
  const timestampMs = Date.parse('2026-12-05T14:00:00+03:30');
  const day = (closeValue: number) => ({ dateGregorian: date, timestampMs, closeValue });

  const records = buildBackfillMeasurements(
    [day(1_300_000)],
    [day(2_600_000_000)],
    [day(3800)],
    [day(1_300_000)],
    'nobitex_tether',
    [day(43_000)]
  );

  assert.equal(records.length, 1);
  assert.equal(records[0].btcUsd, 43_000);
  assert.equal(records[0].btcChangePercent, null);
  assert.equal(records[0].usdtNobitexToman, null);
  assert.equal(records[0].usdtToman, 130_000);
  assert.equal(records[0].usdRateSource, 'nobitex_tether');

  const withoutBtc = buildBackfillMeasurements(
    [day(1_300_000)],
    [day(2_600_000_000)],
    [day(3800)]
  );
  assert.equal(withoutBtc[0].btcUsd, null);
});
