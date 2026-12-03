import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runHistoricalBacktest } from '../server/engines/backtestEngine.ts';
import {
  analyzeExcelWorkbook,
  buildSampleExcelWorkbookBuffer,
  parseFlexibleNumber,
  parsePivotPair,
} from '../server/engines/excelAnalyzerEngine.ts';
import { runExcelPointInTimeBacktest } from '../server/engines/excelBacktestEngine.ts';
import { trainPanelModelFromPath } from '../server/engines/externalDatasetTrainer.ts';
import { buildFundamentalAnalysis } from '../server/engines/fundamentalEngine.ts';
import {
  ML_FEATURE_NAMES,
  computeConfusionMatrix,
  computeRocAuc,
  runWalkForwardML,
} from '../server/engines/mlPredictionEngine.ts';
import { buildStockRecommendation } from '../server/engines/recommendationEngine.ts';
import { computeTechnicalAnalysis } from '../server/engines/statisticalEngine.ts';
import {
  UpstoxClient,
  isUpstoxTokenConfigured,
  mapUpstoxFundamentalsToBundle,
  normalizeUpstoxCandles,
} from '../server/providers/upstoxClient.ts';
import {
  addFutureTradingDates,
  buildForwardForecastProjection,
} from '../src/utils/forecastProjection.ts';
import type { ExcelPillarBreakdown } from '../src/types/excel.ts';
import type { OHLCVBar } from '../src/types/market.ts';
import {
  BETA_LONG_TERM_INTERVALS,
  BETA_SWING_INTERVALS,
  classifyByIntervals,
  compute52WeekPositionPct,
  computeCandleStrengthPct,
  computeCompositeBeta,
  computeDepreciationPctOfSales,
  computeEarningsYieldPct,
  computeEffectiveTaxRatePct,
  computeEvidenceQuality,
  computeImpliedRoePct,
  computeOrderBookBuyPressurePct,
  computePeerPercentile,
  computePivotPositionRatio,
  CURRENT_RATIO_FALLBACK_INTERVALS,
  DIV_YIELD_FALLBACK_INTERVALS,
  GROSS_MARGIN_FALLBACK_INTERVALS,
  IMPLIED_ROE_INTERVALS,
  type IntervalRule,
  ORDER_BOOK_DAMPENED_INTERVALS,
  PAT_MARGIN_FALLBACK_INTERVALS,
  PB_FALLBACK_INTERVALS,
  PE_FALLBACK_INTERVALS,
  QOQ_HOLDING_CHANGE_INTERVALS,
  RANGE_52W_LONG_TERM_INTERVALS,
  RANGE_52W_SWING_INTERVALS,
} from '../src/utils/excelMath.ts';
import {
  classifyExcelSignalWithGates,
  COMPOSITE_SIGNAL_INTERVALS,
  EXCEL_PRESET_WEIGHTS,
  rescoreExcelStocksWithWeights,
  sanitizeSpreadsheetCell,
} from '../src/utils/excelRescore.ts';
import { safeExternalUrl } from '../src/utils/formatters.ts';
import { BoundedTtlCache } from '../server/utils/cache.ts';
import { buildRankedExcelExportBuffer } from '../server/engines/excelExportEngine.ts';
import { createRateLimiter } from '../server/middleware/rateLimit.ts';

function generateSyntheticSeries(
  days: number,
  basePrice = 1000,
  drift = 0.0008,
  amplitude = 0.015,
  phase = 0
): OHLCVBar[] {
  const bars: OHLCVBar[] = [];
  let price = basePrice;
  const startMs = Date.UTC(2024, 0, 2);

  for (let i = 0; i < days; i += 1) {
    const wave = Math.sin((i + phase) * 0.22) * amplitude + Math.cos((i + phase) * 0.07) * 0.006;
    const ret = drift + wave;
    const open = price;
    const close = Math.max(10, price * (1 + ret));
    const high = Math.max(open, close) * 1.008;
    const low = Math.min(open, close) * 0.992;
    const volume = Math.round(1_000_000 * (1 + 0.35 * Math.abs(Math.sin(i * 0.3))));
    const d = new Date(startMs + i * 24 * 60 * 60 * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');

    bars.push({
      time: `${yyyy}-${mm}-${dd}`,
      timestamp: Math.floor(d.getTime() / 1000),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      adjClose: Number(close.toFixed(2)),
      volume,
    });
    price = close;
  }
  return bars;
}

describe('Stage 2 Technical & Statistical Analysis Engine', () => {
  it('computes bounded RSI, ordered Bollinger Bands, positive ATR, and exact self-correlation = 1.0', () => {
    const stockBars = generateSyntheticSeries(260, 1200, 0.001, 0.014, 0);
    const report = computeTechnicalAnalysis({
      instrument: {
        symbol: 'TEST.NS',
        shortSymbol: 'TEST',
        companyName: 'Test India Ltd',
        exchange: 'NSE',
        sector: 'Information Technology',
        industry: 'IT Services',
        currency: 'INR',
      },
      stockBars,
      benchmarkBars: stockBars,
      benchmarkSymbol: '^NSEI',
      source: 'unit-test',
    });

    assert.equal(report.symbol, 'TEST.NS');
    assert.ok(report.technicalIndicators.rsi14 !== null);
    assert.ok(report.technicalIndicators.rsi14 >= 0 && report.technicalIndicators.rsi14 <= 100);
    assert.ok(report.technicalIndicators.atr14 !== null && report.technicalIndicators.atr14 > 0);

    const bb = report.technicalIndicators.bollingerBands;
    assert.ok(bb.upper !== null && bb.middle !== null && bb.lower !== null);
    assert.ok(bb.upper > bb.middle && bb.middle > bb.lower);

    assert.ok(report.statisticalMetrics.maxDrawdownPct !== null && report.statisticalMetrics.maxDrawdownPct <= 0);
    assert.ok(report.statisticalMetrics.correlationVsNifty !== null);
    assert.ok(Math.abs(report.statisticalMetrics.correlationVsNifty - 1) < 0.01);
    assert.ok(report.statisticalMetrics.betaVsNifty !== null);
    assert.ok(Math.abs(report.statisticalMetrics.betaVsNifty - 1) < 0.02);
  });

  it('returns graceful insufficient-data orientation when given very short series', () => {
    const shortBars = generateSyntheticSeries(12, 500, 0.001, 0.01, 0);
    const report = computeTechnicalAnalysis({
      instrument: {
        symbol: 'SHORT.NS',
        shortSymbol: 'SHORT',
        companyName: 'Short Series Co',
        exchange: 'NSE',
        sector: 'Banking',
        industry: 'Private Banks',
        currency: 'INR',
      },
      stockBars: shortBars,
      benchmarkBars: shortBars,
      benchmarkSymbol: '^NSEI',
      source: 'unit-test',
    });

    assert.equal(report.statisticalScore.orientation, 'Insufficient Data');
  });
});

describe('Stage 4 Walk-Forward Machine Learning Engine', () => {
  it('enforces probability & Brier bounds, analog percentile ordering, and emits OOS calibration pairs', () => {
    const stockBars = generateSyntheticSeries(460, 1500, 0.0006, 0.018, 1);
    const benchBars = generateSyntheticSeries(460, 22000, 0.0004, 0.01, 2);
    const oosPairs: Array<{ prob: number; actual: 0 | 1 }> = [];

    const ml = runWalkForwardML(stockBars, benchBars, 5, 0.5, (p, y) => {
      oosPairs.push({ prob: p, actual: y });
    });

    assert.ok(ml !== null, 'Expected walk-forward ML prediction for 460 daily bars');
    assert.ok(ml.probPositive >= 0 && ml.probPositive <= 1);
    assert.ok(Math.abs(ml.probPositive + ml.probNegative - 1) < 0.01);
    assert.ok(ml.validation.brierScore >= 0 && ml.validation.brierScore <= 1);
    assert.ok(ml.validation.outOfSampleAccuracyPct >= 0 && ml.validation.outOfSampleAccuracyPct <= 100);
    assert.ok(
      ml.expectedReturnRangePct.p25 <= ml.expectedReturnRangePct.median &&
        ml.expectedReturnRangePct.median <= ml.expectedReturnRangePct.p75
    );
    assert.ok(oosPairs.length >= 30, 'Expected at least 30 chronological OOS predictions');
  });

  it('returns null honestly when historical bar count is below walk-forward minimum', () => {
    const shortBars = generateSyntheticSeries(80, 900, 0.0005, 0.01, 0);
    const ml = runWalkForwardML(shortBars, shortBars, 20, 1.5);
    assert.equal(ml, null);
  });
});

describe('Stage 5 Causal Strategy Backtesting Engine (Indian Trading Costs)', () => {
  it('deducts brokerage, STT, fees, and slippage so net return < gross return when trades execute', () => {
    const stockBars = generateSyntheticSeries(420, 1000, 0.0012, 0.022, 0);
    const benchBars = generateSyntheticSeries(420, 22000, 0.0004, 0.009, 3);

    const res = runHistoricalBacktest({
      symbol: 'TEST.NS',
      companyName: 'Test India Ltd',
      sector: 'Banking',
      strategyMode: 'swing_momentum',
      initialCapitalInr: 100_000,
      brokeragePct: 0.03,
      sttPct: 0.1,
      exchangeAndSebiPct: 0.005,
      slippagePct: 0.05,
      stockBars,
      benchmarkBars: benchBars,
    });

    assert.equal(res.initialCapitalInr, 100_000);
    assert.equal(res.equityCurve.length, res.tradingSessions);
    assert.ok(res.metrics.maxDrawdownPct <= 0);
    assert.ok(res.costs.roundTripTotalPct > 0);
    assert.ok(res.metrics.totalTrades > 0, 'Expected swing momentum trades on volatile trending series');
    assert.ok(res.metrics.totalCostDragPct > 0, 'Expected positive trading cost drag');
    assert.ok(res.metrics.totalNetReturnPct < res.metrics.totalGrossReturnPct);
    for (const tr of res.trades) {
      assert.ok(tr.holdingSessions >= 1);
      assert.ok(tr.costPct > 0);
      assert.ok(tr.netReturnPct < tr.grossReturnPct);
    }
  });

  it('rejects insufficient historical data with a clear validation error', () => {
    const tiny = generateSyntheticSeries(40, 1000, 0.001, 0.01, 0);
    assert.throws(
      () =>
        runHistoricalBacktest({
          symbol: 'TINY.NS',
          companyName: 'Tiny Co',
          sector: 'IT',
          strategyMode: 'long_term_trend',
          stockBars: tiny,
          benchmarkBars: tiny,
        }),
      /Insufficient historical daily OHLCV bars/
    );
  });
});

describe('Stage 6 URL Sanitization & Security Helpers', () => {
  it('permits http and https URLs and blocks javascript:/data:/malformed schemes', () => {
    assert.equal(
      safeExternalUrl('https://economictimes.indiatimes.com/markets/stocks/news'),
      'https://economictimes.indiatimes.com/markets/stocks/news'
    );
    assert.equal(safeExternalUrl('http://example.com/report'), 'http://example.com/report');
    assert.equal(safeExternalUrl('javascript:alert(1)'), '#');
    assert.equal(safeExternalUrl('  JAVASCRIPT:void(0) '), '#');
    assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), '#');
    assert.equal(safeExternalUrl(''), '#');
    assert.equal(safeExternalUrl(null), '#');
  });
});

function assertContiguousNonOverlapping(name: string, rules: readonly IntervalRule[]) {
  assert.ok(rules.length >= 2, `${name} must have at least 2 intervals`);
  assert.equal(rules[0].min, null, `${name} first interval must open at -Infinity`);
  assert.equal(rules[rules.length - 1].max, null, `${name} last interval must extend to +Infinity`);

  for (let i = 0; i < rules.length - 1; i += 1) {
    const curr = rules[i];
    const next = rules[i + 1];
    assert.equal(
      curr.max,
      next.min,
      `${name} gap or overlap between interval ${i} (max=${curr.max}) and ${i + 1} (min=${next.min})`
    );
    const currIncludesMax = curr.maxInclusive === true;
    const nextIncludesMin = next.minInclusive !== false;
    assert.notEqual(
      currIncludesMax,
      nextIncludesMin,
      `${name} ambiguous boundary at ${curr.max}: both inclusive or both exclusive`
    );
  }
}

function makePillar(
  key: ExcelPillarBreakdown['key'],
  score: number | null,
  available: boolean,
  effectiveWeightPct = 25
): ExcelPillarBreakdown {
  return {
    key,
    label: key,
    score,
    available,
    metricsEvaluated: available ? 2 : 0,
    baseWeightPct: effectiveWeightPct,
    effectiveWeightPct: available ? effectiveWeightPct : 0,
    summary: available ? `Score ${score}` : 'Unavailable',
  };
}

describe('Audited Excel Math Formulas & Non-Overlapping Boundaries (Items #2 & #3)', () => {
  it('computes every mathematical formula precisely and handles zero/negative/missing edge cases', () => {
    // Order-Book Buy Pressure
    assert.equal(computeOrderBookBuyPressurePct(750, 250), 75);
    assert.equal(computeOrderBookBuyPressurePct(0, 100), 0);
    assert.equal(computeOrderBookBuyPressurePct(0, 0), null);
    assert.equal(computeOrderBookBuyPressurePct(-10, 50), null);

    // 52-Week Range Position
    assert.equal(compute52WeekPositionPct(150, 100, 200), 50);
    assert.equal(compute52WeekPositionPct(100, 100, 200), 0);
    assert.equal(compute52WeekPositionPct(200, 100, 200), 100);
    assert.equal(compute52WeekPositionPct(150, 200, 200), null);
    assert.equal(compute52WeekPositionPct(150, 220, 200), null);

    // OHLC Candle Strength (0.60*CLV + 0.40*BodyNorm)
    assert.equal(computeCandleStrengthPct({ price: 110, open: 100, high: 110, low: 100 }), 100);
    assert.equal(computeCandleStrengthPct({ price: 100, open: 110, high: 110, low: 100 }), 0);
    assert.equal(computeCandleStrengthPct({ price: 105, open: 105, high: 110, low: 100 }), 50);
    assert.equal(computeCandleStrengthPct({ price: 108, open: null, high: 110, low: 100 }), 80);
    assert.equal(computeCandleStrengthPct({ price: 100, open: null, high: 100, low: 100 }), 50);
    assert.equal(computeCandleStrengthPct({ price: 0, open: 100, high: 110, low: 90 }), null);

    // Pivot Position Ratio
    assert.equal(computePivotPositionRatio(95, 100, 120), -0.25);
    assert.equal(computePivotPositionRatio(100, 100, 120), 0);
    assert.equal(computePivotPositionRatio(110, 100, 120), 0.5);
    assert.equal(computePivotPositionRatio(120, 100, 120), 1);
    assert.equal(computePivotPositionRatio(130, 100, 120), 1.5);
    assert.equal(computePivotPositionRatio(110, 120, 120), null);

    // Effective Tax Rate % = TAX / (QPAT + TAX) * 100
    assert.equal(computeEffectiveTaxRatePct(750, 250), 25);
    assert.equal(computeEffectiveTaxRatePct(0, 100), null);
    assert.equal(computeEffectiveTaxRatePct(-50, 20), null);
    assert.equal(computeEffectiveTaxRatePct(500, -10), null);

    // Depreciation Intensity % = DEPRECIATION / SALES * 100
    assert.equal(computeDepreciationPctOfSales(500, 10000), 5);
    assert.equal(computeDepreciationPctOfSales(500, 0), null);
    assert.equal(computeDepreciationPctOfSales(-5, 1000), null);

    // Scale-invariant Implied ROE & Earnings Yield (10:1 stock split invariance)
    assert.equal(computeImpliedRoePct(50, 250), 20);
    assert.equal(computeImpliedRoePct(5, 25), 20);
    assert.equal(computeImpliedRoePct(50, -10), null);
    assert.equal(computeEarningsYieldPct(50, 1000), 5);
    assert.equal(computeEarningsYieldPct(5, 100), 5);

    // Composite Beta (0.50*B12 + 0.30*B6 + 0.20*B3)
    assert.equal(computeCompositeBeta({ beta12: 1.0, beta6: 1.2, beta3: 1.5 }), 1.16);
    assert.equal(computeCompositeBeta({ beta12: 1.0, beta6: null, beta3: 1.0 }), 1.0);
    assert.equal(computeCompositeBeta({}), null);

    // Peer Percentile requires >= 5 peers
    assert.equal(computePeerPercentile(20, [10, 20, 30, 40], true, 5), null);
    assert.equal(computePeerPercentile(20, [10, 20, 30, 40, 50], true, 5), 30);
    assert.equal(computePeerPercentile(20, [10, 20, 30, 40, 50], false, 5), 70);

    // Evidence Quality reflects freshness, consistency, completeness & agreement
    const highEq = computeEvidenceQuality({
      independentMetricsCount: 10,
      activePillarCount: 4,
      totalAuditedParams: 12,
      freshnessStatus: 'verified_fresh',
      consistencyScore: 1.0,
      pillarSpread: 10,
    });
    const unverifiedEq = computeEvidenceQuality({
      independentMetricsCount: 10,
      activePillarCount: 4,
      totalAuditedParams: 12,
      freshnessStatus: 'unverified_timestamp',
      consistencyScore: 1.0,
      pillarSpread: 10,
    });
    const inconsistentEq = computeEvidenceQuality({
      independentMetricsCount: 10,
      activePillarCount: 4,
      totalAuditedParams: 12,
      freshnessStatus: 'verified_fresh',
      consistencyScore: 0.4,
      pillarSpread: 55,
    });
    assert.ok(highEq.score > unverifiedEq.score, 'Unverified timestamp must lower Evidence Quality');
    assert.ok(highEq.score > inconsistentEq.score, 'Inconsistency & wide spread must lower Evidence Quality');
    assert.ok(highEq.score >= 0 && highEq.score <= 100);
  });

  it('verifies every interval table has strictly non-overlapping, gap-free boundaries and tests exact cutpoints', () => {
    const tables: Array<[string, readonly IntervalRule[]]> = [
      ['PE_FALLBACK_INTERVALS', PE_FALLBACK_INTERVALS],
      ['PB_FALLBACK_INTERVALS', PB_FALLBACK_INTERVALS],
      ['IMPLIED_ROE_INTERVALS', IMPLIED_ROE_INTERVALS],
      ['DIV_YIELD_FALLBACK_INTERVALS', DIV_YIELD_FALLBACK_INTERVALS],
      ['GROSS_MARGIN_FALLBACK_INTERVALS', GROSS_MARGIN_FALLBACK_INTERVALS],
      ['PAT_MARGIN_FALLBACK_INTERVALS', PAT_MARGIN_FALLBACK_INTERVALS],
      ['CURRENT_RATIO_FALLBACK_INTERVALS', CURRENT_RATIO_FALLBACK_INTERVALS],
      ['BETA_LONG_TERM_INTERVALS', BETA_LONG_TERM_INTERVALS],
      ['BETA_SWING_INTERVALS', BETA_SWING_INTERVALS],
      ['ORDER_BOOK_DAMPENED_INTERVALS', ORDER_BOOK_DAMPENED_INTERVALS],
      ['RANGE_52W_LONG_TERM_INTERVALS', RANGE_52W_LONG_TERM_INTERVALS],
      ['RANGE_52W_SWING_INTERVALS', RANGE_52W_SWING_INTERVALS],
      ['QOQ_HOLDING_CHANGE_INTERVALS', QOQ_HOLDING_CHANGE_INTERVALS],
      ['COMPOSITE_SIGNAL_INTERVALS', COMPOSITE_SIGNAL_INTERVALS],
    ];
    for (const [name, rules] of tables) {
      assertContiguousNonOverlapping(name, rules);
    }

    // Exact boundary tests on P/E
    assert.equal(classifyByIntervals(0, PE_FALLBACK_INTERVALS).score, 20);
    assert.equal(classifyByIntervals(0.01, PE_FALLBACK_INTERVALS).score, 84);
    assert.equal(classifyByIntervals(14.99, PE_FALLBACK_INTERVALS).score, 84);
    assert.equal(classifyByIntervals(15, PE_FALLBACK_INTERVALS).score, 76);
    assert.equal(classifyByIntervals(21.99, PE_FALLBACK_INTERVALS).score, 76);
    assert.equal(classifyByIntervals(22, PE_FALLBACK_INTERVALS).score, 62);
    assert.equal(classifyByIntervals(64.99, PE_FALLBACK_INTERVALS).score, 34);
    assert.equal(classifyByIntervals(65, PE_FALLBACK_INTERVALS).score, 22);

    // Exact boundary tests on Current Ratio
    assert.equal(classifyByIntervals(0.79, CURRENT_RATIO_FALLBACK_INTERVALS).score, 22);
    assert.equal(classifyByIntervals(0.8, CURRENT_RATIO_FALLBACK_INTERVALS).score, 34);
    assert.equal(classifyByIntervals(1.0, CURRENT_RATIO_FALLBACK_INTERVALS).score, 54);
    assert.equal(classifyByIntervals(1.5, CURRENT_RATIO_FALLBACK_INTERVALS).score, 84);
    assert.equal(classifyByIntervals(3.0, CURRENT_RATIO_FALLBACK_INTERVALS).score, 70);
    assert.equal(classifyByIntervals(4.5, CURRENT_RATIO_FALLBACK_INTERVALS).score, 58);

    // Exact boundary tests on dampened Order Book ([38, 66] strict bounds)
    assert.equal(classifyByIntervals(33.9, ORDER_BOOK_DAMPENED_INTERVALS).score, 38);
    assert.equal(classifyByIntervals(34, ORDER_BOOK_DAMPENED_INTERVALS).score, 45);
    assert.equal(classifyByIntervals(67.9, ORDER_BOOK_DAMPENED_INTERVALS).score, 60);
    assert.equal(classifyByIntervals(68, ORDER_BOOK_DAMPENED_INTERVALS).score, 66);

    // Exact boundary tests on Composite Signal Tiers
    assert.equal(classifyByIntervals(32.9, COMPOSITE_SIGNAL_INTERVALS).label, 'STRONG SELL');
    assert.equal(classifyByIntervals(33, COMPOSITE_SIGNAL_INTERVALS).label, 'SELL');
    assert.equal(classifyByIntervals(45.9, COMPOSITE_SIGNAL_INTERVALS).label, 'SELL');
    assert.equal(classifyByIntervals(46, COMPOSITE_SIGNAL_INTERVALS).label, 'HOLD');
    assert.equal(classifyByIntervals(60.9, COMPOSITE_SIGNAL_INTERVALS).label, 'HOLD');
    assert.equal(classifyByIntervals(61, COMPOSITE_SIGNAL_INTERVALS).label, 'BUY');
    assert.equal(classifyByIntervals(73.9, COMPOSITE_SIGNAL_INTERVALS).label, 'BUY');
    assert.equal(classifyByIntervals(74, COMPOSITE_SIGNAL_INTERVALS).label, 'STRONG BUY');
  });
});

describe('39-Parameter Audited Excel Stock Analyzer Engine (Items #1, #4–#12)', () => {
  it('parses Indian formatted numbers, compound S1-R1 pivots, and neutralizes formula injection', () => {
    assert.equal(parseFlexibleNumber('₹1,24,500.50'), 124500.5);
    assert.equal(parseFlexibleNumber('(45.25)'), -45.25);
    assert.equal(parseFlexibleNumber('18.4%'), 18.4);
    assert.equal(parseFlexibleNumber('N/A'), null);

    const p1 = parsePivotPair('1,305.50 - 1,348.00');
    assert.deepEqual(p1, { support: 1305.5, resistance: 1348 });
    const p2 = parsePivotPair('474/494');
    assert.deepEqual(p2, { support: 474, resistance: 494 });

    assert.equal(sanitizeSpreadsheetCell('=HYPERLINK("http://evil")'), "'=HYPERLINK(\"http://evil\")");
    assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
    assert.equal(sanitizeSpreadsheetCell('ICICIBANK'), 'ICICIBANK');
  });

  it('eliminates double-counting, separates MKTCAP/NIFTY, verifies full 39-param & partial 9-col sheets', async () => {
    const buf = await buildSampleExcelWorkbookBuffer();
    const b64 = buf.toString('base64');

    const fullRes = await analyzeExcelWorkbook({
      fileName: 'Marketwatch.xlsx',
      fileBase64: b64,
      sheetName: 'Marketwatch_39_Params',
      preset: 'long_term',
    });

    assert.equal(fullRes.matchedParameters.length, 39, 'All 39 screenshot parameters must auto-map');
    assert.equal(fullRes.stocks.length, 8);
    assert.equal(fullRes.weights.orderBookLiquidity, 0, 'Long-Term Order-Book weight must default to 0%');
    assert.ok(fullRes.summary.strongBuyCount + fullRes.summary.buyCount >= 3);
    assert.equal(fullRes.stocks[fullRes.stocks.length - 1].symbol, 'IDEA');

    // Verify ZERO double-counting on every paired metric group for ICICIBANK
    const icici = fullRes.stocks.find((s) => s.symbol === 'ICICIBANK')!;
    assert.ok(icici);
    assert.equal(icici.sizeCategory, 'Large Cap');
    assert.equal(icici.niftyConstituent, true);

    const scoredCountByGroup = (group: string) =>
      icici.parameterAudits.filter((a) => a.metricGroup === group && a.contributesToScore).length;

    assert.equal(scoredCountByGroup('ORDER_BOOK_IMBALANCE'), 1, 'TBQ+TSQ must contribute through ONE metric');
    assert.equal(scoredCountByGroup('RANGE_52W_POSITION'), 1, '52WKHIGH+52WKLOW must contribute through ONE metric');
    assert.equal(scoredCountByGroup('OHLC_CANDLE_STRENGTH'), 1, 'OPEN+HIGH+LOW must contribute through ONE metric');
    assert.equal(scoredCountByGroup('SYSTEMATIC_BETA_COMPOSITE'), 1, 'BETA3+BETA6+BETA12 must contribute through ONE metric');
    assert.equal(scoredCountByGroup('PIVOT_STRUCTURE'), 1, 'S1-R1 must contribute through ONE pivot metric');
    assert.equal(scoredCountByGroup('LIQUIDITY_TURNOVER'), 1, 'TTV+TTQ must contribute through ONE liquidity metric');

    // MKTCAP and NIFTYWEIGHTAGE must be descriptive metadata only (not scored)
    const mktCapAudit = icici.parameterAudits.find((a) => a.paramKey === 'MKTCAP');
    const niftyAudit = icici.parameterAudits.find((a) => a.paramKey === 'NIFTYWEIGHTAGE');
    assert.equal(mktCapAudit?.contributesToScore, false);
    assert.equal(niftyAudit?.contributesToScore, false);

    // BFSI sector must skip industrial Current Ratio & Gross Margin
    const currRatioAudit = icici.parameterAudits.find((a) => a.paramKey === 'CURRRATIO');
    const grossProfitAudit = icici.parameterAudits.find((a) => a.paramKey === 'GROSSPROFIT');
    assert.equal(currRatioAudit?.contributesToScore, false, 'BFSI must not score industrial Current Ratio');
    assert.equal(grossProfitAudit?.contributesToScore, false, 'BFSI must not score industrial Gross Margin');

    // Static FII/DII% must be descriptive only while FII_CHG/DII_CHG score QoQ trends
    const fiiStatic = icici.parameterAudits.find((a) => a.paramKey === 'FII%AGE');
    const fiiChg = icici.parameterAudits.find((a) => a.paramKey === 'FII_CHG');
    assert.equal(fiiStatic?.contributesToScore, false);
    assert.equal(fiiChg?.contributesToScore, true);

    // Order-Book score must stay strictly dampened in [38, 66]
    const tbqAudit = icici.parameterAudits.find((a) => a.paramKey === 'TBQ');
    assert.ok(tbqAudit && tbqAudit.score !== null && tbqAudit.score >= 38 && tbqAudit.score <= 66);

    // Partial 9-column tab: 9 mapped params deduplicate to 5 independent metrics, weights sum to ~100%
    const partialRes = await analyzeExcelWorkbook({
      fileName: 'Marketwatch.xlsx',
      fileBase64: b64,
      sheetName: 'Compact_9_Col_Example',
      preset: 'swing',
    });
    assert.equal(partialRes.matchedParameters.length, 9);
    assert.equal(
      partialRes.freshnessSummary.status,
      'unverified_timestamp',
      'Sheet without AS_OF_DATE must be labeled unverified_timestamp'
    );
    const partialFirst = partialRes.stocks[0];
    assert.equal(partialFirst.independentMetricsCount, 5, '9 cols should deduplicate cleanly to 5 independent metrics');
    const activeWeightSum = partialFirst.pillars.reduce(
      (sum, p) => sum + (p.available ? p.effectiveWeightPct : 0),
      0
    );
    assert.ok(Math.abs(activeWeightSum - 100) < 0.6, `Expected re-normalized weight sum ~100, got ${activeWeightSum}`);

    const swingRescored = rescoreExcelStocksWithWeights(
      fullRes.stocks,
      EXCEL_PRESET_WEIGHTS.swing,
      'swing'
    );
    assert.equal(swingRescored.stocks.length, 8);
    assert.equal(swingRescored.stocks[0].rank, 1);
  });

  it('activates industry-peer scoring when >= 5 sector peers exist and labels fallback when < 5 peers exist', async () => {
    const csv = [
      'SYMBOL,SECTOR,LTP,PE,BV,EPS,SALES,QPAT,GROSSPROFIT,CURRRATIO',
      'IT1,IT Services,1000,18,250,55,10000,2200,5200,2.4',
      'IT2,IT Services,1200,24,260,50,12000,2400,5800,2.2',
      'IT3,IT Services,1400,28,280,50,14000,2520,6300,2.1',
      'IT4,IT Services,1600,32,300,50,16000,2560,6700,2.0',
      'IT5,IT Services,1800,36,320,50,18000,2520,7200,1.9',
      'IT6,IT Services,2000,44,340,45,20000,2400,7600,1.8',
      'SOLO1,Chemicals,500,20,150,25,5000,600,1800,1.7',
    ].join('\n');

    const res = await analyzeExcelWorkbook({
      fileName: 'sector_peers.csv',
      fileBase64: Buffer.from(csv, 'utf8').toString('base64'),
      preset: 'long_term',
    });

    const it1 = res.stocks.find((s) => s.symbol === 'IT1')!;
    const solo1 = res.stocks.find((s) => s.symbol === 'SOLO1')!;
    const it1Pe = it1.parameterAudits.find((a) => a.paramKey === 'PE');
    const soloPe = solo1.parameterAudits.find((a) => a.paramKey === 'PE');

    assert.match(it1Pe?.benchmarkContext ?? '', /Industry-Peer/i);
    assert.match(soloPe?.benchmarkContext ?? '', /Fallback/i);
  });

  it('treats raw absolute EPS without context as non-scored, keeps static ownership descriptive, and catches consistency errors', async () => {
    const csv = [
      'SYMBOL,LTP,OPEN,HIGH,LOW,52WKHIGH,52WKLOW,EPS,FII%AGE,DII%AGE,INDIAN%AGE,FOREIGN%AGE,OTHER%AGE',
      // Only raw EPS without BV or EPS_GROWTH + static shareholding + broken HIGH < LOW & 52WKHIGH < 52WKLOW
      'BADROW,500,505,490,515,400,600,250,45,35,60,45,20',
      // Valid split-adjusted comparison pair (10:1 split)
      'PRE_SPLIT,1000,990,1010,985,1100,800,50,20,15,50,20,30',
      'POST_SPLIT,100,99,101,98.5,110,80,5,20,15,50,20,30',
    ].join('\n');

    const res = await analyzeExcelWorkbook({
      fileName: 'audit_checks.csv',
      fileBase64: Buffer.from(csv, 'utf8').toString('base64'),
      preset: 'long_term',
    });

    const bad = res.stocks.find((s) => s.symbol === 'BADROW')!;
    assert.equal(bad.freshness.status, 'unverified_timestamp');
    assert.ok(bad.consistency.errorCount >= 2, 'Expected errors for HIGH < LOW and 52WKHIGH < 52WKLOW');
    assert.ok(bad.consistency.consistencyScore < 0.7);
    assert.equal(bad.signal, 'NO SIGNAL', 'Critical consistency errors must force NO SIGNAL');

    const shareholdingPillar = bad.pillars.find((p) => p.key === 'shareholding');
    assert.equal(shareholdingPillar?.available, false);
    assert.equal(shareholdingPillar?.descriptiveOnly, true);

    // Split invariance: PRE_SPLIT and POST_SPLIT must have identical Earnings Yield (5%) and Composite Score
    const pre = res.stocks.find((s) => s.symbol === 'PRE_SPLIT')!;
    const post = res.stocks.find((s) => s.symbol === 'POST_SPLIT')!;
    assert.equal(pre.derived.earningsYieldPct, post.derived.earningsYieldPct);
    assert.equal(pre.compositeScore, post.compositeScore);
  });

  it('enforces minimum evidence tier gates, conflicting-signal NO SIGNAL, and separated LT vs Swing risk filters', () => {
    const strongPillars: ExcelPillarBreakdown[] = [
      makePillar('fundamentalValue', 82, true, 45),
      makePillar('financialQuality', 78, true, 35),
      makePillar('shareholding', 70, true, 5),
      makePillar('priceAndPivots', 74, true, 15),
      makePillar('orderBookLiquidity', null, false, 0),
    ];

    // 1. Eligible STRONG BUY passes cleanly
    const cleanStrongBuy = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 79,
      independentMetricsCount: 8,
      activePillarCount: 4,
      evidenceQualityScore: 84,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: [],
      pillars: strongPillars,
    });
    assert.equal(cleanStrongBuy.signal, 'STRONG BUY');

    // 2. High score with low Evidence Quality (< 65) cannot emit STRONG BUY -> downgraded to BUY
    const lowEqStrongBuy = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 82,
      independentMetricsCount: 8,
      activePillarCount: 4,
      evidenceQualityScore: 58,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: [],
      pillars: strongPillars,
    });
    assert.equal(lowEqStrongBuy.signal, 'BUY');
    assert.equal(lowEqStrongBuy.uncappedSignal, 'STRONG BUY');

    // 3. Long-Term missing both Fundamental & Financial Quality cannot emit BUY -> NO SIGNAL
    const noFundLongTerm = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 80,
      independentMetricsCount: 5,
      activePillarCount: 2,
      evidenceQualityScore: 70,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: [],
      pillars: [
        makePillar('fundamentalValue', null, false, 0),
        makePillar('financialQuality', null, false, 0),
        makePillar('shareholding', null, false, 0),
        makePillar('priceAndPivots', 80, true, 100),
        makePillar('orderBookLiquidity', null, false, 0),
      ],
    });
    assert.equal(noFundLongTerm.signal, 'NO SIGNAL');

    // 4. Loss-making risk flag blocks Long-Term BUY (capped at HOLD)
    const lossMakingLt = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 76,
      independentMetricsCount: 7,
      activePillarCount: 4,
      evidenceQualityScore: 80,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: ['Loss-making trailing earnings (EPS <= 0)'],
      pillars: strongPillars,
    });
    assert.equal(lossMakingLt.signal, 'HOLD');

    // 5. Surveillance T2T flag blocks Swing BUY (capped at HOLD), while loss-making alone does not trigger Swing surveillance block
    const t2tSwing = classifyExcelSignalWithGates({
      preset: 'swing',
      compositeScore: 78,
      independentMetricsCount: 7,
      activePillarCount: 4,
      evidenceQualityScore: 80,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: ['Surveillance / Trade-to-Trade restriction (T2T)'],
      pillars: strongPillars,
    });
    assert.equal(t2tSwing.signal, 'HOLD');

    // 6. Conflicting cross-pillar signals in ambiguous band [44, 58) emit NO SIGNAL
    const conflicting = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 52,
      independentMetricsCount: 7,
      activePillarCount: 4,
      evidenceQualityScore: 70,
      hasPillarConflict: true,
      consistencyErrorCount: 0,
      severeRiskFlags: [],
      pillars: strongPillars,
    });
    assert.equal(conflicting.signal, 'NO SIGNAL');

    // 7. Sparse metrics (< 3) always emit NO SIGNAL
    const sparse = classifyExcelSignalWithGates({
      preset: 'long_term',
      compositeScore: 85,
      independentMetricsCount: 2,
      activePillarCount: 1,
      evidenceQualityScore: 45,
      hasPillarConflict: false,
      consistencyErrorCount: 0,
      severeRiskFlags: [],
      pillars: strongPillars,
    });
    assert.equal(sparse.signal, 'NO SIGNAL');
  });

  it('assigns NO SIGNAL when a stock has fewer than 3 independent scorable metrics in CSV', async () => {
    const sparseCsv = 'SYMBOL,PE,EPS,FACEVALUE\nSPARSECO,18.5,,10\nSOLIDCO,14.2,42.0,10';
    const res = await analyzeExcelWorkbook({
      fileName: 'sparse.csv',
      fileBase64: Buffer.from(sparseCsv, 'utf8').toString('base64'),
    });
    const sparse = res.stocks.find((s) => s.symbol === 'SPARSECO');
    assert.ok(sparse);
    assert.equal(sparse.signal, 'NO SIGNAL');
  });
});

describe('Chronological Point-in-Time Excel Backtesting Engine (Items #13 & #14)', () => {
  it('enforces strict Train/Validation/OOS chronological splits, 5/10/20/60D horizons, and transaction-cost drag', () => {
    const benchBars = generateSyntheticSeries(520, 22000, 0.0004, 0.009, 0);
    const seriesList = [
      { symbol: 'ALPHA.NS', bars: generateSyntheticSeries(520, 1000, 0.001, 0.016, 1) },
      { symbol: 'BETA.NS', bars: generateSyntheticSeries(520, 800, 0.0008, 0.018, 3) },
      { symbol: 'GAMMA.NS', bars: generateSyntheticSeries(520, 1500, 0.0005, 0.014, 5) },
      { symbol: 'DELTA.NS', bars: generateSyntheticSeries(520, 600, 0.0011, 0.02, 7) },
      { symbol: 'EPSILON.NS', bars: generateSyntheticSeries(520, 2000, 0.0007, 0.015, 9) },
    ];

    for (const preset of ['long_term', 'swing'] as const) {
      const bt = runExcelPointInTimeBacktest({
        preset,
        seriesList,
        benchmarkBars: benchBars,
        benchmarkSymbol: '^NSEI',
      });

      assert.equal(bt.preset, preset);
      assert.equal(bt.universeSize, 5);
      assert.ok(bt.roundTripCostPct > 0);
      assert.ok(bt.antiLeakageControls.length >= 3);
      assert.match(bt.survivorshipDisclosure, /survivorship/i);

      // Strict chronological separation (zero look-ahead / leakage between splits)
      assert.ok(
        bt.splits.train.endDate < bt.splits.validation.startDate,
        `Train end (${bt.splits.train.endDate}) must precede Validation start (${bt.splits.validation.startDate})`
      );
      assert.ok(
        bt.splits.validation.endDate < bt.splits.outOfSample.startDate,
        `Validation end (${bt.splits.validation.endDate}) must precede OOS start (${bt.splits.outOfSample.startDate})`
      );

      // All 4 horizons (5, 10, 20, 60) must be present & populated across all 3 splits
      for (const split of [bt.splits.train, bt.splits.validation, bt.splits.outOfSample]) {
        assert.deepEqual(
          split.horizons.map((h) => h.horizonDays),
          [5, 10, 20, 60]
        );
        for (const h of split.horizons) {
          assert.ok(h.signalCount > 0, `${preset}/${split.splitName} ${h.horizonDays}D must have observations`);
          if (h.buySignalCount > 0) {
            assert.ok(
              h.avgNetReturnPct !== null &&
                h.avgGrossReturnPct !== null &&
                h.avgNetReturnPct < h.avgGrossReturnPct,
              'Transaction-cost-adjusted net return must be strictly less than gross return'
            );
            assert.ok(h.maxDrawdownPct !== null && h.maxDrawdownPct <= 0);
          }
        }
      }
    }
  });
});

describe('BoundedTtlCache, Excel Export & Rate Limiter Hardening', () => {
  it('coalesces concurrent in-flight getOrLoad calls and bounds cache size via LRU eviction', async () => {
    const cache = new BoundedTtlCache<number>(60_000, 10);
    let loaderCalls = 0;

    const results = await Promise.all([
      cache.getOrLoad('key-a', async () => {
        loaderCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return 42;
      }),
      cache.getOrLoad('key-a', async () => {
        loaderCalls += 1;
        return 99;
      }),
      cache.getOrLoad('key-a', async () => {
        loaderCalls += 1;
        return 100;
      }),
    ]);

    assert.deepEqual(results, [42, 42, 42]);
    assert.equal(loaderCalls, 1, 'Concurrent getOrLoad calls must coalesce into one loader execution');

    const refreshed = await cache.getOrLoad(
      'key-a',
      async () => {
        loaderCalls += 1;
        return 77;
      },
      { forceRefresh: true }
    );
    assert.equal(refreshed, 77);
    assert.equal(loaderCalls, 2);

    // Bounded capacity (min enforced capacity is 10)
    for (let i = 0; i < 15; i += 1) {
      cache.set(`item-${i}`, i);
    }
    assert.equal(cache.stats().entries, 10);
    assert.equal(cache.get('item-0'), null, 'Oldest keys should be evicted once maxEntries is exceeded');
    assert.equal(cache.get('item-14'), 14);
  });

  it('builds a valid ranked Excel export buffer safely', async () => {
    const buf = await buildRankedExcelExportBuffer(
      [
        {
          rank: 1,
          symbol: '=CMD("calc")',
          companyName: 'Test Corp',
          signal: 'BUY',
          compositeScore: 68.5,
          confidencePct: 74,
          coveragePct: 82,
          topPositiveDriver: 'Strong ROE',
          topRiskFactor: 'None',
        },
      ],
      'Long-Term'
    );
    assert.ok(buf.length > 2000);
    assert.equal(buf.subarray(0, 2).toString('utf8'), 'PK');
  });

  it('enforces per-limiter rate caps and respects skip predicate', () => {
    const limiter = createRateLimiter(60_000, 2, {
      keyPrefix: 'unit-test',
      skip: (req) => req.path === '/v1/health',
    });

    const makeRes = () => {
      const headers = new Map<string, string>();
      let statusCode = 200;
      let body: unknown = null;
      return {
        headers,
        getStatus: () => statusCode,
        getBody: () => body,
        setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
        status: (code: number) => {
          statusCode = code;
          return {
            json: (payload: unknown) => {
              body = payload;
            },
          };
        },
      };
    };

    let nextCalls = 0;
    const reqHealth = { ip: '127.0.0.1', path: '/v1/health', socket: {} } as never;
    const reqApi = { ip: '127.0.0.1', path: '/v1/advisor/ask', socket: {} } as never;

    // Health route should be skipped and never consume quota
    limiter(reqHealth, makeRes() as never, () => {
      nextCalls += 1;
    });
    limiter(reqApi, makeRes() as never, () => {
      nextCalls += 1;
    });
    limiter(reqApi, makeRes() as never, () => {
      nextCalls += 1;
    });
    assert.equal(nextCalls, 3);

    const blockedRes = makeRes();
    limiter(reqApi, blockedRes as never, () => {
      nextCalls += 1;
    });
    assert.equal(nextCalls, 3);
    assert.equal(blockedRes.getStatus(), 429);
  });
});

describe('Phase 1-3 Paper-Backed ML, Statistical, Fundamental & Advisory Upgrades', () => {
  it('computes exact ROC-AUC, confusion matrix, and 18 causal ML features with BSS quality gating', () => {
    assert.equal(ML_FEATURE_NAMES.length, 18);
    assert.equal(computeRocAuc([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]), 1);
    assert.equal(computeRocAuc([0.1, 0.2, 0.8, 0.9], [1, 1, 0, 0]), 0);

    const cm = computeConfusionMatrix([0.9, 0.6, 0.4, 0.2], [1, 0, 1, 0], 0.5);
    assert.deepEqual(cm, {
      tp: 1,
      fp: 1,
      tn: 1,
      fn: 1,
      precisionPct: 50,
      recallPct: 50,
    });

    const stockBars = generateSyntheticSeries(460, 1500, 0.0005, 0.017, 7);
    const benchBars = generateSyntheticSeries(460, 22000, 0.0004, 0.01, 2);
    const ml = runWalkForwardML(stockBars, benchBars, 10, 0.5);
    assert.ok(ml !== null);
    assert.ok(typeof ml.validation.brierSkillScore === 'number');
    assert.ok(ml.validation.confusionMatrix !== undefined);
    assert.ok(ml.collinearitySummary !== undefined && ml.collinearitySummary.maxAbsCorr <= 1);
  });

  it('trains external multi-stock panel model from CSV and saves validated JSON artifact', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-ml-panel-'));
    try {
      const csvPath = path.join(tmpDir, 'panel_sample.csv');
      const outPath = path.join(tmpDir, 'panel_model.json');
      const lines = ['Date,Symbol,Open,High,Low,Close,Adj Close,Volume'];
      const symbols = ['SYMA', 'SYMB', 'SYMC', 'SYMD'];

      symbols.forEach((sym, idx) => {
        const bars = generateSyntheticSeries(220, 500 + idx * 150, 0.0004 * (idx - 1), 0.018, idx + 3);
        for (const b of bars) {
          lines.push(`${b.time},${sym},${b.open},${b.high},${b.low},${b.close},${b.adjClose ?? b.close},${b.volume}`);
        }
      });
      fs.writeFileSync(csvPath, lines.join('\n'), 'utf-8');

      const { artifact, outputPath } = trainPanelModelFromPath({
        inputPath: csvPath,
        horizonDays: 10,
        outputPath: outPath,
        datasetName: 'SyntheticTestPanel',
      });

      assert.equal(fs.existsSync(outputPath), true);
      assert.equal(artifact.symbolsCount, 4);
      assert.ok(artifact.validation.oosPredictions >= 30);
      assert.ok(artifact.validation.rocAuc !== null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes Sortino ratio and skip-1M intermediate momentum factors cleanly', () => {
    const stockBars = generateSyntheticSeries(320, 1200, 0.0007, 0.015, 5);
    const benchBars = generateSyntheticSeries(320, 21000, 0.0004, 0.01, 2);
    const tech = computeTechnicalAnalysis({
      instrument: {
        symbol: 'TESTIT.NS',
        shortSymbol: 'TESTIT',
        companyName: 'Test IT Ltd',
        exchange: 'NSE',
        sector: 'Information Technology',
        industry: 'IT Services',
        currency: 'INR',
      },
      stockBars,
      benchmarkBars: benchBars,
      source: 'Synthetic Unit Test',
    });

    assert.ok(tech.statisticalMetrics.sortinoRatio !== null);
    assert.ok(tech.statisticalMetrics.momentum.roc6_1M !== null);
    assert.ok(tech.statisticalMetrics.momentum.roc12_1M !== null);
  });

  it('scores BFSI stability via ROE/P/B efficiency without net-margin double counting and computes Piotroski F-Score', () => {
    const fund = buildFundamentalAnalysis(
      {
        symbol: 'TESTBANK.NS',
        shortSymbol: 'TESTBANK',
        companyName: 'Test Bank Ltd',
        exchange: 'NSE',
        sector: 'Financial Services',
        industry: 'Private Sector Bank',
        currency: 'INR',
      },
      {
        sector: 'Financial Services',
        industry: 'Private Sector Bank',
        marketCap: 250_000_000_000,
        mostRecentQuarter: '2026-09-30',
        lastFiscalYearEnd: '2026-03-31',
        revenueGrowthPct: 16,
        earningsGrowthPct: 18,
        eps: 45,
        roePct: 16.5,
        operatingMarginPct: 32,
        netProfitMarginPct: null,
        peRatio: 16.2,
        pbRatio: 2.1,
        debtToEquityRatio: null,
        operatingCashFlow: null,
        freeCashFlow: null,
        latestEBIT: null,
        latestTotalAssets: null,
        latestCurrentLiabilities: null,
        latestAnnualAsOf: '2026-03-31',
        annualHistory: [],
        source: 'Synthetic BFSI Test',
      }
    );

    assert.equal(fund.isFinancialSector, true);
    assert.ok(fund.piotroskiFScore !== null && fund.piotroskiFScore !== undefined && fund.piotroskiFScore >= 6);
    assert.ok(fund.pegRatio !== null && fund.pegRatio !== undefined && fund.pegRatio > 0);
    const stability = fund.researchScore.pillars.find((p) => p.name.includes('Balance Sheet'));
    assert.ok(stability && stability.score !== null && stability.score > 65);
  });

  it('decouples Macro pillar via pureMacroScore and honors ^NSEI < EMA200 regime tightening', () => {
    const stockBars = generateSyntheticSeries(260, 1000, 0.0005, 0.015, 3);
    // Bearish benchmark falling linearly below its EMA 200
    const benchBars = generateSyntheticSeries(260, 24000, -0.0022, 0.005, 1);

    const inst = {
      symbol: 'MACROTEST.NS',
      shortSymbol: 'MACROTEST',
      companyName: 'Macro Test Corp',
      exchange: 'NSE' as const,
      sector: 'Information Technology',
      industry: 'IT Services',
      currency: 'INR',
    };

    const tech = computeTechnicalAnalysis({
      instrument: inst,
      stockBars,
      benchmarkBars: benchBars,
      source: 'Synthetic',
    });
    const fund = buildFundamentalAnalysis(inst, {
      sector: 'Information Technology',
      industry: 'IT Services',
      marketCap: 150_000_000_000,
      mostRecentQuarter: '2026-09-30',
      lastFiscalYearEnd: '2026-03-31',
      revenueGrowthPct: 15,
      earningsGrowthPct: 14,
      eps: 30,
      roePct: 24,
      operatingMarginPct: 22,
      netProfitMarginPct: 16,
      peRatio: 24,
      pbRatio: 5.5,
      debtToEquityRatio: 0.1,
      operatingCashFlow: 18_000_000_000,
      freeCashFlow: 15_000_000_000,
      latestEBIT: 20_000_000_000,
      latestTotalAssets: 80_000_000_000,
      latestCurrentLiabilities: 20_000_000_000,
      latestAnnualAsOf: '2026-03-31',
      annualHistory: [],
      source: 'Synthetic',
    });

    const report = buildStockRecommendation({
      horizon: 'long_term',
      technical: tech,
      fundamental: fund,
      stockBars,
      benchmarkBars: benchBars,
      globalEvents: {
        regimeSignals: [],
        events: [],
        sectorImpacts: [
          {
            sector: 'Information Technology',
            impact: 'tailwind',
            netScore: 80,
            pureMacroScore: -20, // News boosted netScore to +80, but pure macro is -20 (40/100)
            macroDrivers: ['Macro headwind test'],
            newsSentimentAvg: 0.8,
            articleCount: 4,
            proxySymbols: ['TCS.NS'],
            rationale: 'Test',
          },
        ],
        overallMacroTone: 'Cautious / Mixed',
        macroSummary: 'Test',
        classifierEngine: 'Lexicon',
        fetchedAt: new Date().toISOString(),
        dataNotice: 'Synthetic',
      },
      newsFeed: null,
      changePercent: 0.5,
      industry: 'IT Services',
    });

    const macroPillar = report.pillars.find((p) => p.key === 'macro');
    assert.equal(macroPillar?.score, 40, 'Macro pillar must read decoupled pureMacroScore (-20 -> 40/100)');
    // Verify benchmark bearish regime tightens BUY cutoff above 60
    if (report.compositeScore >= 60 && report.compositeScore < 64) {
      assert.equal(report.signal, 'HOLD');
    }
  });
});

describe('Upstox V2/V3 Client, Candle Normalization & Fundamentals Adapter', () => {
  it('validates real vs placeholder tokens and resolves curated NSE/BSE ISIN & index keys', async () => {
    assert.equal(isUpstoxTokenConfigured(''), false);
    assert.equal(isUpstoxTokenConfigured('YOUR_UPSTOX_TOKEN'), false);
    assert.equal(isUpstoxTokenConfigured('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.validtoken'), true);

    const client = new UpstoxClient('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.validtoken');
    const nifty = await client.resolveInstrumentKey('^NSEI');
    assert.equal(nifty?.instrumentKey, 'NSE_INDEX|Nifty 50');
    assert.equal(nifty?.isIndex, true);

    const reliance = await client.resolveInstrumentKey('RELIANCE.NS');
    assert.equal(reliance?.instrumentKey, 'NSE_EQ|INE002A01018');
    assert.equal(reliance?.isin, 'INE002A01018');
    assert.equal(reliance?.isIndex, false);
  });

  it('normalizes reverse-chronological Upstox V3 candles into strictly ascending OHLCV bars', () => {
    const rawCandles = [
      ['2026-11-26T00:00:00+05:30', 1420, 1445, 1412, 1438.5, 5100000, 0],
      ['2026-11-24T00:00:00+05:30', 1390, 1410, 1385, 1404.25, 4200000, 0],
      ['2026-11-25T00:00:00+05:30', 1405, 1428, 1401, 1421.0, 4650000, 0],
    ];
    const bars = normalizeUpstoxCandles(rawCandles, false);
    assert.equal(bars.length, 3);
    assert.ok(bars[0].timestamp < bars[1].timestamp && bars[1].timestamp < bars[2].timestamp);
    assert.equal(bars[0].close, 1404.25);
    assert.equal(bars[2].close, 1438.5);
    assert.equal(bars[2].adjClose, 1438.5);
  });

  it('maps Upstox Fundamentals V2 statements & ratios into buildFundamentalAnalysis cleanly', () => {
    const bundle = mapUpstoxFundamentalsToBundle({
      keyRatios: {
        pe: { company: 21.4 },
        pb: { company: 3.1 },
        roe: { company: 18.5 },
        debt_to_equity: { company: 0.25 },
        operating_margin: { company: 22.0 },
        net_margin: { company: 14.5 },
      },
      incomeStatement: [
        { year: '2026', revenue: 120000, net_profit: 17400, ebit: 25000 },
        { year: '2025', revenue: 100000, net_profit: 14000, ebit: 20500 },
      ],
      balanceSheet: [{ total_assets: 150000, current_liabilities: 30000 }],
      cashFlow: [
        { operating_cash_flow: 21000, capital_expenditure: -6000 },
        { operating_cash_flow: 18000, capital_expenditure: -5000 },
      ],
      profile: {
        sector: 'Information Technology',
        industry: 'IT Services',
        market_cap: 5_000_000_000_000,
      },
    });

    assert.ok(bundle !== null);
    assert.equal(bundle.peRatio, 21.4);
    assert.equal(bundle.revenueGrowthPct, 20);
    assert.equal(bundle.freeCashFlow, 15000);

    const analysis = buildFundamentalAnalysis(
      {
        symbol: 'INFY.NS',
        shortSymbol: 'INFY',
        companyName: 'Infosys Limited',
        exchange: 'NSE',
        sector: 'Information Technology',
        industry: 'IT Services',
        currency: 'INR',
      },
      bundle
    );
    assert.ok(analysis.researchScore.overallScore !== null && analysis.researchScore.overallScore >= 65);
    assert.ok(
      analysis.piotroskiFScore !== null &&
        analysis.piotroskiFScore !== undefined &&
        analysis.piotroskiFScore >= 6
    );
  });

  it('parses live Upstox array key-ratios & category income/balance-sheet/cash-flow schemas in crores', () => {
    const liveFormatBundle = mapUpstoxFundamentalsToBundle({
      keyRatios: [
        { name: 'P/E', company_value: '19.6', sector_value: '17.3' },
        { name: 'P/B', company_value: '1.98', sector_value: '1.39' },
        { name: 'ROE', company_value: '8.69%', sector_value: '16.96%' },
        { name: 'ROCE', company_value: '10.38%', sector_value: '18.62%' },
      ],
      incomeStatement: {
        units_in: 'crore',
        income_statement: [
          {
            category: 'revenue',
            history: [
              { value: 1086181, period: 'Mar 2026', change: '+10.53%' },
              { value: 982671, period: 'Mar 2025', change: '+7.15%' },
            ],
          },
          {
            category: 'operating_profit',
            history: [{ value: 123162, period: 'Mar 2026', change: '+16.17%' }],
          },
          {
            category: 'net_profit',
            history: [
              { value: 95610, period: 'Mar 2026', change: '+18.35%' },
              { value: 80787, period: 'Mar 2025', change: '+2.74%' },
            ],
          },
        ],
      },
      balanceSheet: {
        units_in: 'crore',
        history: [{ total_asset: 2178140, total_liability: 1092274, period: 'Mar 2026' }],
        full_statement: [
          { particular: 'Current Liabilities', history: [{ value: 500000, period: 'Mar 2026' }] },
          { particular: 'Non-Current Liabilities', history: [{ value: 592274, period: 'Mar 2026' }] },
        ],
      },
      cashFlow: {
        units_in: 'crore',
        cash_flow: [
          { category: 'operating', history: [{ value: 192113, period: 'Mar 2026' }] },
        ],
      },
      profile: { sector: 'Energy' },
    });

    assert.ok(liveFormatBundle !== null);
    assert.equal(liveFormatBundle.peRatio, 19.6);
    assert.equal(liveFormatBundle.pbRatio, 1.98);
    assert.equal(liveFormatBundle.roePct, 8.69);
    assert.equal(liveFormatBundle.revenueGrowthPct, 10.53);
    assert.equal(liveFormatBundle.earningsGrowthPct, 18.35);
    assert.ok(liveFormatBundle.operatingMarginPct && liveFormatBundle.operatingMarginPct > 11);
    assert.equal(liveFormatBundle.operatingCashFlow, 192113 * 10_000_000);
    assert.ok(liveFormatBundle.debtToEquityRatio !== null && liveFormatBundle.debtToEquityRatio > 0.5);
  });
});

describe('Forward Chart Forecast Projection Helper', () => {
  it('generates weekday-only future trading dates and ordered P25-Median-P75 uncertainty cone', () => {
    // 2026-11-27 is a Friday -> skips Sat (28) & Sun (29) -> starts Monday 2026-11-30
    const dates = addFutureTradingDates('2026-11-27', 5);
    assert.deepEqual(dates, [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);

    const stockBars = generateSyntheticSeries(280, 1000, 0.0005, 0.014, 2);
    const benchBars = generateSyntheticSeries(280, 22000, 0.0004, 0.01, 1);
    const ml = runWalkForwardML(stockBars, benchBars, 5, 0.5);
    const latestBar = stockBars[stockBars.length - 1];

    const proj = buildForwardForecastProjection({
      latestBar,
      horizonDays: 5,
      mlPrediction: ml,
      technical: null,
      swingSetup: null,
    });

    assert.ok(proj !== null);
    assert.equal(proj.points.length, 6); // anchor t=0 + 5 future sessions
    assert.equal(proj.points[0].median, Number(latestBar.close.toFixed(2)));
    for (const pt of proj.points) {
      assert.ok(pt.lowerP25 <= pt.median && pt.median <= pt.upperP75);
    }
  });
});


