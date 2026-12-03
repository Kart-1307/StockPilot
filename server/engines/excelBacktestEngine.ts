import type {
  ExcelBacktestHorizonMetrics,
  ExcelBacktestResponse,
  ExcelBacktestSplitReport,
  ExcelStrategyPreset,
} from '../../src/types/excel.ts';
import type { OHLCVBar } from '../../src/types/market.ts';
import {
  BETA_LONG_TERM_INTERVALS,
  BETA_SWING_INTERVALS,
  clampNumber,
  classifyByIntervals,
  compute52WeekPositionPct,
  computeCandleStrengthPct,
  computeCompositeBeta,
  computePivotPositionRatio,
  RANGE_52W_LONG_TERM_INTERVALS,
  RANGE_52W_SWING_INTERVALS,
  roundTo,
} from '../../src/utils/excelMath.ts';

const HORIZONS: readonly (5 | 10 | 20 | 60)[] = [5, 10, 20, 60];

export interface PointInTimeSeriesInput {
  symbol: string;
  bars: OHLCVBar[];
}

export interface RunExcelBacktestParams {
  preset: ExcelStrategyPreset;
  seriesList: PointInTimeSeriesInput[];
  benchmarkBars: OHLCVBar[];
  benchmarkSymbol?: string;
}

interface SignalObservation {
  signalDate: string;
  entryDate: string;
  symbol: string;
  compositeScore: number;
  forwardReturns: Partial<
    Record<
      5 | 10 | 20 | 60,
      {
        grossReturnPct: number;
        netReturnPct: number;
        benchmarkReturnPct: number;
      }
    >
  >;
}

function computeTrailingBeta(
  stockBars: OHLCVBar[],
  benchByDate: Map<string, number>,
  endIdx: number,
  window: number
): number | null {
  if (endIdx < window) return null;
  const sRets: number[] = [];
  const bRets: number[] = [];

  for (let i = endIdx - window + 1; i <= endIdx; i += 1) {
    const prevS = stockBars[i - 1]?.close;
    const currS = stockBars[i]?.close;
    const prevB = benchByDate.get(stockBars[i - 1]?.time ?? '');
    const currB = benchByDate.get(stockBars[i]?.time ?? '');
    if (
      prevS &&
      currS &&
      prevB &&
      currB &&
      prevS > 0 &&
      prevB > 0
    ) {
      sRets.push((currS - prevS) / prevS);
      bRets.push((currB - prevB) / prevB);
    }
  }
  if (sRets.length < Math.min(20, Math.floor(window * 0.6))) return null;

  const meanS = sRets.reduce((a, b) => a + b, 0) / sRets.length;
  const meanB = bRets.reduce((a, b) => a + b, 0) / bRets.length;
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < sRets.length; i += 1) {
    const ds = sRets[i] - meanS;
    const db = bRets[i] - meanB;
    cov += ds * db;
    varB += db * db;
  }
  if (varB <= 1e-10) return null;
  return roundTo(clampNumber(cov / varB, -1.5, 3.5), 2);
}

/**
 * Strictly causal point-in-time score on bar index `t` using ONLY bars <= t.
 * Mirrors the separated Long-Term vs Swing rules of the Excel Analyzer without future leakage.
 */
function scorePointInTimeBar(params: {
  preset: ExcelStrategyPreset;
  bars: OHLCVBar[];
  benchByDate: Map<string, number>;
  t: number;
}): number | null {
  const { preset, bars, benchByDate, t } = params;
  if (t < 252) return null;

  const bar = bars[t];
  const prev = bars[t - 1];
  if (!bar || !prev || bar.close <= 0 || prev.close <= 0) return null;

  // Strictly causal 52-week High/Low over [t - 251 .. t]
  let high52 = -Infinity;
  let low52 = Infinity;
  for (let i = t - 251; i <= t; i += 1) {
    if (bars[i].high > high52) high52 = bars[i].high;
    if (bars[i].low < low52) low52 = bars[i].low;
  }

  // Strictly causal classic floor pivot S1-R1 derived from prior session (t-1)
  const pivotP = (prev.high + prev.low + prev.close) / 3;
  const pivotS1 = 2 * pivotP - prev.high;
  const pivotR1 = 2 * pivotP - prev.low;

  const wtavgProxy = (bar.high + bar.low + bar.close) / 3;
  const vwapSpreadPct = wtavgProxy > 0 ? ((bar.close - wtavgProxy) / wtavgProxy) * 100 : 0;
  const dayChgPct = ((bar.close - prev.close) / prev.close) * 100;
  const candleStrength = computeCandleStrengthPct({
    price: bar.close,
    open: bar.open,
    high: bar.high,
    low: bar.low,
  });
  const range52 = compute52WeekPositionPct(bar.close, low52, high52);
  const pivotRatio = computePivotPositionRatio(bar.close, pivotS1, pivotR1);

  const beta3 = computeTrailingBeta(bars, benchByDate, t, 63);
  const beta6 = computeTrailingBeta(bars, benchByDate, t, 126);
  const beta12 = computeTrailingBeta(bars, benchByDate, t, 252);
  const compBeta = computeCompositeBeta({ beta3, beta6, beta12 });

  // 20-day vs 60-day causal trend & liquidity check
  const ma20 =
    bars.slice(t - 19, t + 1).reduce((acc, b) => acc + b.close, 0) / 20;
  const ma60 =
    bars.slice(t - 59, t + 1).reduce((acc, b) => acc + b.close, 0) / 60;
  const trendRatioPct = ma60 > 0 ? ((ma20 - ma60) / ma60) * 100 : 0;

  const avgVol20 =
    bars.slice(t - 19, t + 1).reduce((acc, b) => acc + (b.volume || 0), 0) / 20;
  const volRatio = avgVol20 > 0 ? (bar.volume || 0) / avgVol20 : 1;

  const range52Score =
    range52 !== null
      ? classifyByIntervals(
          range52,
          preset === 'swing' ? RANGE_52W_SWING_INTERVALS : RANGE_52W_LONG_TERM_INTERVALS
        ).score
      : 50;

  const betaScore =
    compBeta !== null
      ? classifyByIntervals(
          compBeta,
          preset === 'swing' ? BETA_SWING_INTERVALS : BETA_LONG_TERM_INTERVALS
        ).score
      : 55;

  const candleScore =
    candleStrength !== null
      ? classifyByIntervals(candleStrength, [
          { min: null, max: 25, score: 30, label: 'weak' },
          { min: 25, max: 45, score: 44, label: 'soft' },
          { min: 45, max: 65, score: 58, label: 'neutral' },
          { min: 65, max: 82, score: 74, label: 'strong' },
          { min: 82, max: null, score: 80, label: 'very strong' },
        ]).score
      : 55;

  const pivotScore =
    pivotRatio !== null
      ? classifyByIntervals(pivotRatio, [
          { min: null, max: 0, score: 30, label: 'below S1' },
          { min: 0, max: 0.38, score: 76, label: 'near S1' },
          { min: 0.38, max: 0.78, score: 62, label: 'mid' },
          { min: 0.78, max: 1.0, score: 48, label: 'near R1' },
          { min: 1.0, max: null, score: 78, label: 'above R1' },
        ]).score
      : 55;

  const vwapScore = classifyByIntervals(vwapSpreadPct, [
    { min: null, max: -1.5, score: 30, label: 'below' },
    { min: -1.5, max: -0.3, score: 42, label: 'soft' },
    { min: -0.3, max: 0.3, score: 56, label: 'flat' },
    { min: 0.3, max: 2.5, score: 78, label: 'above' },
    { min: 2.5, max: null, score: 66, label: 'extended' },
  ]).score;

  const trendScore = classifyByIntervals(trendRatioPct, [
    { min: null, max: -5, score: 28, label: 'downtrend' },
    { min: -5, max: 0, score: 44, label: 'soft' },
    { min: 0, max: 3, score: 68, label: 'healthy' },
    { min: 3, max: 9, score: 82, label: 'strong' },
    { min: 9, max: null, score: 68, label: 'stretched' },
  ]).score;

  const liqScore = bar.volume <= 0
    ? 20
    : classifyByIntervals(volRatio, [
        { min: null, max: 0.5, score: 46, label: 'quiet' },
        { min: 0.5, max: 1.0, score: 58, label: 'normal' },
        { min: 1.0, max: 1.8, score: 72, label: 'active' },
        { min: 1.8, max: null, score: 76, label: 'high' },
      ]).score;

  if (preset === 'long_term') {
    // Long-Term prioritizes stability (beta), durable 52W/trend structure, and penalizes chasing spikes
    const chasePenalty = dayChgPct >= 4.5 ? -8 : 0;
    const score =
      0.32 * range52Score +
      0.28 * betaScore +
      0.28 * trendScore +
      0.12 * liqScore +
      chasePenalty;
    return roundTo(clampNumber(score, 5, 98), 1);
  }

  // Swing prioritizes candle strength, pivot breakout/support, VWAP alignment, 52W momentum, and liquidity
  const score =
    0.24 * candleScore +
    0.22 * pivotScore +
    0.18 * vwapScore +
    0.18 * range52Score +
    0.10 * betaScore +
    0.08 * liqScore;
  return roundTo(clampNumber(score, 5, 98), 1);
}

function evaluateSplitMetrics(params: {
  splitName: 'train' | 'validation' | 'out_of_sample';
  label: string;
  observations: SignalObservation[];
  buyCutoff: number;
  roundTripCostPct: number;
}): ExcelBacktestSplitReport {
  const { splitName, label, observations, buyCutoff, roundTripCostPct } = params;
  const uniqueDates = Array.from(new Set(observations.map((o) => o.signalDate))).sort();

  const horizons: ExcelBacktestHorizonMetrics[] = HORIZONS.map((h) => {
    const withH = observations.filter((o) => o.forwardReturns[h] !== undefined);
    const buys = withH.filter((o) => o.compositeScore >= buyCutoff);

    if (buys.length === 0) {
      return {
        horizonDays: h,
        signalCount: withH.length,
        buySignalCount: 0,
        winRatePct: null,
        avgGrossReturnPct: null,
        avgNetReturnPct: null,
        benchmarkAvgReturnPct: null,
        avgExcessReturnPct: null,
        maxDrawdownPct: null,
        totalCostDragPct: null,
      };
    }

    let wins = 0;
    let grossSum = 0;
    let netSum = 0;
    let benchSum = 0;
    for (const obs of buys) {
      const fr = obs.forwardReturns[h]!;
      if (fr.netReturnPct > 0) wins += 1;
      grossSum += fr.grossReturnPct;
      netSum += fr.netReturnPct;
      benchSum += fr.benchmarkReturnPct;
    }

    // Equal-weight per rebalance date equity curve to compute chronological max drawdown
    const byDate = new Map<string, number[]>();
    for (const obs of buys) {
      const list = byDate.get(obs.signalDate) ?? [];
      list.push(obs.forwardReturns[h]!.netReturnPct);
      byDate.set(obs.signalDate, list);
    }
    const sortedBuyDates = Array.from(byDate.keys()).sort();
    // Step by non-overlapping horizon blocks to avoid inflated overlapping drawdown compounding
    const stride = Math.max(1, Math.round(h / 5));
    let equity = 1.0;
    let peak = 1.0;
    let maxDd = 0;
    for (let i = 0; i < sortedBuyDates.length; i += stride) {
      const rets = byDate.get(sortedBuyDates[i])!;
      const avgR = rets.reduce((a, b) => a + b, 0) / rets.length;
      equity *= 1 + avgR / 100;
      if (equity > peak) peak = equity;
      const dd = ((equity - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }

    const avgGross = grossSum / buys.length;
    const avgNet = netSum / buys.length;
    const avgBench = benchSum / buys.length;

    return {
      horizonDays: h,
      signalCount: withH.length,
      buySignalCount: buys.length,
      winRatePct: roundTo((wins / buys.length) * 100, 1),
      avgGrossReturnPct: roundTo(avgGross, 2),
      avgNetReturnPct: roundTo(avgNet, 2),
      benchmarkAvgReturnPct: roundTo(avgBench, 2),
      avgExcessReturnPct: roundTo(avgNet - avgBench, 2),
      maxDrawdownPct: roundTo(maxDd, 2),
      totalCostDragPct: roundTo(roundTripCostPct, 3),
    };
  });

  return {
    splitName,
    label,
    startDate: uniqueDates[0] ?? 'N/A',
    endDate: uniqueDates[uniqueDates.length - 1] ?? 'N/A',
    rebalanceDatesCount: uniqueDates.length,
    totalObservations: observations.length,
    calibratedBuyCutoff: buyCutoff,
    horizons,
  };
}

/**
 * Runs a strictly causal Point-in-Time Historical Backtest with chronological
 * Training (50%) -> Validation (25%) -> Out-of-Sample Test (25%) separation.
 */
export function runExcelPointInTimeBacktest(
  params: RunExcelBacktestParams
): ExcelBacktestResponse {
  const { preset, seriesList, benchmarkBars, benchmarkSymbol = '^NSEI' } = params;

  // Realistic Indian round-trip transaction costs
  // Long-Term delivery: Brokerage 0.03%*2 + STT 0.10%*2 (or 0.1% each side) + Exch/SEBI 0.005%*2 + Slippage 0.05%*2 = 0.37%
  // Swing: Brokerage 0.03%*2 + STT 0.05% + Exch/SEBI 0.005%*2 + Slippage 0.05%*2 = 0.22%
  const roundTripCostPct = preset === 'long_term' ? 0.37 : 0.22;

  const benchByDate = new Map<string, number>();
  const benchOpenByDate = new Map<string, number>();
  for (const b of benchmarkBars) {
    benchByDate.set(b.time, b.close);
    benchOpenByDate.set(b.time, b.open > 0 ? b.open : b.close);
  }

  const allObservations: SignalObservation[] = [];
  const evaluatedSymbols: string[] = [];

  for (const item of seriesList) {
    const bars = item.bars;
    if (bars.length < 325) continue;
    evaluatedSymbols.push(item.symbol);

    // Sample every 5 trading days after 252-day trailing warmup, leaving full 60 trading days for unbiased 5/10/20/60D OOS evaluation
    for (let t = 252; t < bars.length - 60; t += 5) {
      const score = scorePointInTimeBar({ preset, bars, benchByDate, t });
      if (score === null) continue;

      // Strict next-session OPEN execution (t + 1) to eliminate same-day close look-ahead bias
      const entryBar = bars[t + 1];
      if (!entryBar || entryBar.open <= 0) continue;

      const benchEntry = benchOpenByDate.get(entryBar.time) ?? benchByDate.get(entryBar.time);
      const forwardReturns: SignalObservation['forwardReturns'] = {};

      for (const h of HORIZONS) {
        const exitIdx = t + h;
        if (exitIdx >= bars.length) continue;
        const exitBar = bars[exitIdx];
        if (!exitBar || exitBar.close <= 0) continue;

        const grossRet = ((exitBar.close - entryBar.open) / entryBar.open) * 100;
        const netRet = grossRet - roundTripCostPct;

        const benchExit = benchByDate.get(exitBar.time);
        const benchRet =
          benchEntry && benchExit && benchEntry > 0
            ? ((benchExit - benchEntry) / benchEntry) * 100
            : 0;

        forwardReturns[h] = {
          grossReturnPct: grossRet,
          netReturnPct: netRet,
          benchmarkReturnPct: benchRet,
        };
      }

      if (Object.keys(forwardReturns).length > 0) {
        allObservations.push({
          signalDate: bars[t].time,
          entryDate: entryBar.time,
          symbol: item.symbol,
          compositeScore: score,
          forwardReturns,
        });
      }
    }
  }

  if (allObservations.length < 20) {
    throw new Error(
      'Insufficient point-in-time historical bars to run chronological Train / Validation / Out-of-Sample backtesting.'
    );
  }

  const uniqueDates = Array.from(new Set(allObservations.map((o) => o.signalDate))).sort();
  const trainEndIdx = Math.max(1, Math.floor(uniqueDates.length * 0.5));
  const valEndIdx = Math.max(trainEndIdx + 1, Math.floor(uniqueDates.length * 0.75));

  const trainDates = new Set(uniqueDates.slice(0, trainEndIdx));
  const valDates = new Set(uniqueDates.slice(trainEndIdx, valEndIdx));
  const oosDates = new Set(uniqueDates.slice(valEndIdx));

  const trainObs = allObservations.filter((o) => trainDates.has(o.signalDate));
  const valObs = allObservations.filter((o) => valDates.has(o.signalDate));
  const oosObs = allObservations.filter((o) => oosDates.has(o.signalDate));

  // Calibrate Buy threshold STRICTLY on Training split ONLY (zero Validation or OOS leakage!)
  const candidateCutoffs = [58, 61, 64, 67, 70];
  let bestCutoff = 61;
  let bestTrainObj = -Infinity;
  const targetHorizon: 20 | 10 = preset === 'swing' ? 10 : 20;

  for (const cutoff of candidateCutoffs) {
    const trainReport = evaluateSplitMetrics({
      splitName: 'train',
      label: 'Training Calibration',
      observations: trainObs,
      buyCutoff: cutoff,
      roundTripCostPct,
    });
    const hMetric = trainReport.horizons.find((h) => h.horizonDays === targetHorizon);
    if (
      hMetric &&
      hMetric.buySignalCount >= 8 &&
      hMetric.avgExcessReturnPct !== null &&
      hMetric.winRatePct !== null
    ) {
      // Objective favors positive net excess return with win-rate discipline
      const obj = hMetric.avgExcessReturnPct + (hMetric.winRatePct - 50) * 0.05;
      if (obj > bestTrainObj) {
        bestTrainObj = obj;
        bestCutoff = cutoff;
      }
    }
  }

  const trainSplit = evaluateSplitMetrics({
    splitName: 'train',
    label: 'Training Split (50% — Threshold Calibration Only)',
    observations: trainObs,
    buyCutoff: bestCutoff,
    roundTripCostPct,
  });
  const validationSplit = evaluateSplitMetrics({
    splitName: 'validation',
    label: 'Validation Split (25% — Frozen Threshold Check)',
    observations: valObs,
    buyCutoff: bestCutoff,
    roundTripCostPct,
  });
  const outOfSampleSplit = evaluateSplitMetrics({
    splitName: 'out_of_sample',
    label: 'Out-of-Sample Test Split (Final 25% — Untouched Final Report)',
    observations: oosObs,
    buyCutoff: bestCutoff,
    roundTripCostPct,
  });

  return {
    preset,
    benchmarkSymbol,
    universeSize: evaluatedSymbols.length,
    evaluatedSymbols,
    dateRange: {
      start: uniqueDates[0],
      end: uniqueDates[uniqueDates.length - 1],
    },
    roundTripCostPct,
    splits: {
      train: trainSplit,
      validation: validationSplit,
      outOfSample: outOfSampleSplit,
    },
    antiLeakageControls: [
      'Strictly causal feature window: every 52W range, pivot (t-1), beta, and trend feature uses ONLY bars <= signal date t.',
      'Next-session execution: trades enter at OPEN(t+1), preventing same-bar close look-ahead bias.',
      'Chronological 50% Train / 25% Validation / 25% Out-of-Sample split: threshold calibration touches Training dates only; final metrics are reported on untouched Out-of-Sample dates.',
      `Transaction costs (${roundTripCostPct.toFixed(2)}% round-trip: brokerage, STT, exchange/SEBI fees, and slippage) are deducted from every horizon return.`,
    ],
    survivorshipDisclosure:
      'Point-in-time historical validation uses active NSE constituent series currently listed on Yahoo Finance. Delisted or merged historical constituents are not present in free delayed feeds, so results may exhibit mild survivorship bias; upload multi-date point-in-time historical snapshots when institutional survivorship-free archives are available.',
    generatedAt: new Date().toISOString(),
  };
}
