import fs from 'node:fs';
import path from 'node:path';
import type { WalkForwardFoldMetric, WalkForwardMLPrediction } from '../../src/types/advisor.ts';
import type { OHLCVBar } from '../../src/types/market.ts';

export interface FeatureRow {
  date: string;
  features: number[];
  rawValues: Record<string, number>;
  forwardReturnPct: number | null; // raw forward return %
  excessForwardReturnPct: number | null; // benchmark-excess forward return %
}

export const ML_FEATURE_NAMES = [
  '5D Momentum',
  '20D Return',
  'RSI (14)',
  'Price vs EMA 20',
  'Price vs EMA 50',
  'Price vs EMA 200',
  '20D Volatility',
  '20D Z-Score',
  'MACD Spread',
  '20D RS vs NIFTY',
  '20D Volume Ratio',
  'OBV 20D Trend',
  'ATR %',
  '52W High Proximity',
  'Bollinger %B',
  '6_1M Skip Momentum',
  'Above EMA 50 Flag',
  'MACD Positive Flag',
] as const;

export const BINARY_FEATURE_INDICES = new Set<number>([16, 17]);

export interface Standardizer {
  means: number[];
  stds: number[];
}

export interface LogisticModel {
  weights: number[];
  bias: number;
}

export interface DecisionStump {
  featureIdx: number;
  threshold: number;
  leftVal: number;
  rightVal: number;
  meanVal: number;
  lr: number;
}

export interface BoostedStumpsModel {
  baseLogOdds: number;
  stumps: DecisionStump[];
}

export interface PlattScaler {
  a: number;
  b: number;
}

export interface ExternalPanelModelArtifact {
  version: number;
  trainedAt: string;
  datasetName: string;
  horizonDays: number;
  targetMode: 'cross_sectional_median_excess';
  featureNames: string[];
  symbolsCount: number;
  totalRowsEvaluated: number;
  scaler: Standardizer;
  logisticModel: LogisticModel;
  boostModel: BoostedStumpsModel;
  plattScaler: PlattScaler | null;
  validation: {
    folds: number;
    oosPredictions: number;
    oosAccuracyPct: number;
    baselineUpRatePct: number;
    brierScore: number;
    brierSkillScore: number;
    rocAuc: number | null;
    passesQualityGate: boolean;
  };
}

export function roundMl(val: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

export function sigmoid(z: number): number {
  if (z > 30) return 0.999999;
  if (z < -30) return 0.000001;
  return 1 / (1 + Math.exp(-z));
}

function logit(p: number): number {
  const clipped = Math.max(1e-5, Math.min(1 - 1e-5, p));
  return Math.log(clipped / (1 - clipped));
}

function computeEmaArray(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiArray(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrArray(bars: OHLCVBar[], closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;

  const tr: number[] = new Array(bars.length).fill(0);
  for (let i = 1; i < bars.length; i += 1) {
    const hi = Number.isFinite(bars[i].high) && bars[i].high > 0 ? bars[i].high : closes[i];
    const lo = Number.isFinite(bars[i].low) && bars[i].low > 0 ? bars[i].low : closes[i];
    const prevC = closes[i - 1];
    tr[i] = Math.max(hi - lo, Math.abs(hi - prevC), Math.abs(lo - prevC));
  }

  let sum = 0;
  for (let i = 1; i <= period; i += 1) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;

  for (let i = period + 1; i < bars.length; i += 1) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

/**
 * Extracts strictly causal (zero look-ahead) features from OHLCV history.
 * Reused by both per-stock walk-forward validation and external multi-stock panel training.
 */
export function buildCausalFeatureDataset(
  stockBars: OHLCVBar[],
  benchmarkBars: OHLCVBar[],
  horizonDays: number
): FeatureRow[] {
  const closes = stockBars.map((b) =>
    typeof b.adjClose === 'number' && Number.isFinite(b.adjClose) && b.adjClose > 0
      ? b.adjClose
      : b.close
  );
  const volumes = stockBars.map((b) =>
    typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : 0
  );

  const benchMap = new Map<string, number>();
  for (const b of benchmarkBars) {
    const c =
      typeof b.adjClose === 'number' && Number.isFinite(b.adjClose) && b.adjClose > 0
        ? b.adjClose
        : b.close;
    benchMap.set(b.time, c);
  }

  const ema12 = computeEmaArray(closes, 12);
  const ema26 = computeEmaArray(closes, 26);
  const ema20 = computeEmaArray(closes, 20);
  const ema50 = computeEmaArray(closes, 50);
  const ema200 = computeEmaArray(closes, 200);
  const rsi14 = computeRsiArray(closes, 14);
  const atr14 = computeAtrArray(stockBars, closes, 14);

  const dailyRets: number[] = [0];
  const obvSeries: number[] = [0];
  for (let i = 1; i < closes.length; i += 1) {
    dailyRets.push(closes[i - 1] > 0 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0);
    const dir = closes[i] > closes[i - 1] ? 1 : closes[i] < closes[i - 1] ? -1 : 0;
    obvSeries.push(obvSeries[i - 1] + dir * volumes[i]);
  }

  const rows: FeatureRow[] = [];
  const startIdx = Math.min(200, Math.max(60, Math.floor(closes.length * 0.25)));

  for (let i = startIdx; i < closes.length; i += 1) {
    const px = closes[i];
    const e20 = ema20[i];
    const e50 = ema50[i];
    const e200 = ema200[i] ?? e50;
    const e12 = ema12[i];
    const e26 = ema26[i];
    const r14 = rsi14[i];
    const a14 = atr14[i];
    if (!e20 || !e50 || !e200 || !e12 || !e26 || r14 === null || a14 === null || px <= 0) continue;

    const ret5 = closes[i - 5] > 0 ? (px - closes[i - 5]) / closes[i - 5] : 0;
    const ret20 = closes[i - 20] > 0 ? (px - closes[i - 20]) / closes[i - 20] : 0;

    // 20D trailing price stats, volatility, Z-score, Bollinger %B, and Volume Ratio
    let mean20 = 0;
    let retMean = 0;
    let volSum20 = 0;
    for (let j = i - 19; j <= i; j += 1) {
      mean20 += closes[j];
      retMean += dailyRets[j];
      volSum20 += volumes[j];
    }
    mean20 /= 20;
    retMean /= 20;
    const avgVol20 = volSum20 / 20;

    let varPx = 0;
    let varRet = 0;
    for (let j = i - 19; j <= i; j += 1) {
      varPx += (closes[j] - mean20) ** 2;
      varRet += (dailyRets[j] - retMean) ** 2;
    }
    const stdPx = Math.sqrt(varPx / 20) || 1e-6;
    const vol20 = Math.sqrt(varRet / 20) * Math.sqrt(252);
    const z20 = (px - mean20) / stdPx;

    const bbUpper = mean20 + 2 * stdPx;
    const bbLower = mean20 - 2 * stdPx;
    const bbPercentB = bbUpper > bbLower ? (px - bbLower) / (bbUpper - bbLower) : 0.5;

    const distEma20 = (px - e20) / e20;
    const distEma50 = (px - e50) / e50;
    const distEma200 = (px - e200) / e200;
    const macdPct = (e12 - e26) / px;

    // Volume Ratio & OBV 20D Trend
    const volRatioRaw = avgVol20 > 0 ? volumes[i] / avgVol20 : 1;
    const volRatio = Math.max(0.2, Math.min(4.0, volRatioRaw));
    const obvTrend20 =
      volSum20 > 0 ? Math.max(-1, Math.min(1, (obvSeries[i] - obvSeries[i - 20]) / volSum20)) : 0;

    // ATR %
    const atrPct = a14 / px;

    // 52-Week High Proximity (up to 252 trading bars ending at i)
    const highLookbackStart = Math.max(0, i - 251);
    let high252 = px;
    for (let j = highLookbackStart; j <= i; j += 1) {
      const barHigh = Number.isFinite(stockBars[j].high) && stockBars[j].high > 0 ? stockBars[j].high : closes[j];
      if (barHigh > high252) high252 = barHigh;
    }
    const high52WProx = high252 > 0 ? (px - high252) / high252 : 0;

    // 6_1M Skip-Month Momentum (t-21 vs t-126, or t-21 vs earliest available when between 60..126)
    const lagEndIdx = Math.max(0, i - 21);
    const lagStartIdx = Math.max(0, i - 126);
    const mom6_1m =
      closes[lagStartIdx] > 0 && lagEndIdx > lagStartIdx
        ? (closes[lagEndIdx] - closes[lagStartIdx]) / closes[lagStartIdx]
        : 0;

    // 20D relative strength vs benchmark
    const bNow = benchMap.get(stockBars[i].time);
    const bPrev = benchMap.get(stockBars[i - 20].time);
    const benchRet20 = bNow && bPrev && bPrev > 0 ? (bNow - bPrev) / bPrev : 0;
    const rs20 = ret20 - benchRet20;

    // Trend-deterministic binary flags (Patel et al., 2015)
    const aboveEma50Flag = px > e50 ? 1 : 0;
    const macdPositiveFlag = e12 > e26 ? 1 : 0;

    // Forward target labels (strictly unavailable for tail bars)
    let fwdRetPct: number | null = null;
    let excessFwdRetPct: number | null = null;
    if (i + horizonDays < closes.length && closes[i + horizonDays] > 0) {
      fwdRetPct = ((closes[i + horizonDays] - px) / px) * 100;
      const bFwd = benchMap.get(stockBars[i + horizonDays].time);
      const benchFwdRetPct =
        bNow && bFwd && bNow > 0 ? ((bFwd - bNow) / bNow) * 100 : null;
      excessFwdRetPct = benchFwdRetPct !== null ? fwdRetPct - benchFwdRetPct : fwdRetPct;
    }

    rows.push({
      date: stockBars[i].time,
      features: [
        ret5,
        ret20,
        (r14 - 50) / 50,
        distEma20,
        distEma50,
        distEma200,
        vol20,
        z20,
        macdPct,
        rs20,
        volRatio - 1,
        obvTrend20,
        atrPct,
        high52WProx,
        bbPercentB - 0.5,
        mom6_1m,
        aboveEma50Flag,
        macdPositiveFlag,
      ],
      rawValues: {
        '5D Momentum': ret5 * 100,
        '20D Return': ret20 * 100,
        'RSI (14)': r14,
        'Price vs EMA 20': distEma20 * 100,
        'Price vs EMA 50': distEma50 * 100,
        'Price vs EMA 200': distEma200 * 100,
        '20D Volatility': vol20 * 100,
        '20D Z-Score': z20,
        'MACD Spread': macdPct * 100,
        '20D RS vs NIFTY': rs20 * 100,
        '20D Volume Ratio': volRatio,
        'OBV 20D Trend': obvTrend20 * 100,
        'ATR %': atrPct * 100,
        '52W High Proximity': high52WProx * 100,
        'Bollinger %B': bbPercentB,
        '6_1M Skip Momentum': mom6_1m * 100,
        'Above EMA 50 Flag': aboveEma50Flag,
        'MACD Positive Flag': macdPositiveFlag,
      },
      forwardReturnPct: fwdRetPct,
      excessForwardReturnPct: excessFwdRetPct,
    });
  }

  return rows;
}

export function fitStandardizer(X: number[][]): Standardizer {
  const dims = X[0].length;
  const means = new Array(dims).fill(0);
  const stds = new Array(dims).fill(0);
  for (const row of X) {
    for (let d = 0; d < dims; d += 1) {
      if (BINARY_FEATURE_INDICES.has(d)) continue;
      means[d] += row[d];
    }
  }
  for (let d = 0; d < dims; d += 1) {
    if (BINARY_FEATURE_INDICES.has(d)) {
      means[d] = 0;
      stds[d] = 1;
    } else {
      means[d] /= X.length;
    }
  }

  for (const row of X) {
    for (let d = 0; d < dims; d += 1) {
      if (BINARY_FEATURE_INDICES.has(d)) continue;
      stds[d] += (row[d] - means[d]) ** 2;
    }
  }
  for (let d = 0; d < dims; d += 1) {
    if (BINARY_FEATURE_INDICES.has(d)) continue;
    const s = Math.sqrt(stds[d] / X.length);
    stds[d] = s > 1e-8 ? s : 1;
  }
  return { means, stds };
}

export function transformMatrix(X: number[][], scaler: Standardizer): number[][] {
  return X.map((row) =>
    row.map((v, d) => {
      if (BINARY_FEATURE_INDICES.has(d)) return v >= 0.5 ? 1 : 0;
      const z = (v - scaler.means[d]) / scaler.stds[d];
      return Math.max(-4, Math.min(4, z));
    })
  );
}

/**
 * Checks pairwise Pearson correlation on training features to surface multicollinearity clusters.
 */
export function computeCollinearitySummary(
  XScaled: number[][],
  threshold = 0.85
): { maxAbsCorr: number; flaggedPairs: string[] } {
  const n = XScaled.length;
  if (n < 15) return { maxAbsCorr: 0, flaggedPairs: [] };
  const dims = Math.min(ML_FEATURE_NAMES.length, XScaled[0].length);
  const flaggedPairs: string[] = [];
  let maxAbsCorr = 0;

  for (let i = 0; i < dims; i += 1) {
    if (BINARY_FEATURE_INDICES.has(i)) continue;
    for (let j = i + 1; j < dims; j += 1) {
      if (BINARY_FEATURE_INDICES.has(j)) continue;
      let sxy = 0;
      let sx2 = 0;
      let sy2 = 0;
      for (let r = 0; r < n; r += 1) {
        const vx = XScaled[r][i];
        const vy = XScaled[r][j];
        sxy += vx * vy;
        sx2 += vx * vx;
        sy2 += vy * vy;
      }
      const denom = Math.sqrt(sx2 * sy2);
      if (denom <= 1e-9) continue;
      const corr = Math.abs(sxy / denom);
      if (corr > maxAbsCorr) maxAbsCorr = corr;
      if (corr >= threshold && flaggedPairs.length < 4) {
        flaggedPairs.push(`${ML_FEATURE_NAMES[i]} vs ${ML_FEATURE_NAMES[j]} (r=${corr.toFixed(2)})`);
      }
    }
  }

  return { maxAbsCorr: roundMl(maxAbsCorr, 3), flaggedPairs };
}

/**
 * Inverse-overlap weighting adjusts gradient steps for overlapping horizonDays forward labels.
 */
export function computeOverlapSampleWeights(length: number, horizonDays: number): number[] {
  const effectiveOverlap = Math.max(1, Math.min(10, Math.sqrt(horizonDays)));
  const baseWeight = 1 / effectiveOverlap;
  // Slightly upweight more recent regime structure cleanly without discarding older history
  return Array.from({ length }, (_, idx) => {
    const recencyFactor = 0.85 + 0.3 * (idx / Math.max(1, length - 1));
    return baseWeight * recencyFactor;
  });
}

/**
 * L2-regularized Logistic Regression trained via weighted batch gradient descent.
 * Strictly fitted on training-window data only (zero look-ahead leakage).
 */
export function fitLogisticRegression(
  X: number[][],
  y: number[],
  l2Lambda = 2.0,
  lr = 0.12,
  epochs = 180,
  sampleWeights?: number[]
): LogisticModel {
  const n = X.length;
  const dims = X[0].length;
  const weights = new Array(dims).fill(0);
  let bias = 0;

  let weightSum = 0;
  for (let i = 0; i < n; i += 1) weightSum += sampleWeights ? sampleWeights[i] : 1;
  const normSum = Math.max(1e-6, weightSum);

  for (let ep = 0; ep < epochs; ep += 1) {
    const gradW = new Array(dims).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i += 1) {
      const w = sampleWeights ? sampleWeights[i] : 1;
      let z = bias;
      for (let d = 0; d < dims; d += 1) z += weights[d] * X[i][d];
      const err = (sigmoid(z) - y[i]) * w;
      gradB += err;
      for (let d = 0; d < dims; d += 1) gradW[d] += err * X[i][d];
    }

    bias -= (lr * gradB) / normSum;
    for (let d = 0; d < dims; d += 1) {
      weights[d] -= lr * (gradW[d] / normSum + (l2Lambda * weights[d]) / n);
    }
  }

  return { weights, bias };
}

export function predictLogistic(x: number[], model: LogisticModel): number {
  let z = model.bias;
  for (let d = 0; d < x.length; d += 1) z += model.weights[d] * x[d];
  return sigmoid(z);
}

function computeTrainingQuantiles(X: number[][], d: number): number[] {
  if (BINARY_FEATURE_INDICES.has(d)) return [0.5];
  const col = X.map((row) => row[d]).sort((a, b) => a - b);
  const probs = [0.15, 0.3, 0.5, 0.7, 0.85];
  const thrs: number[] = [];
  for (const p of probs) {
    const val = col[Math.min(col.length - 1, Math.max(0, Math.floor(p * (col.length - 1))))];
    if (thrs.length === 0 || Math.abs(val - thrs[thrs.length - 1]) > 1e-6) {
      thrs.push(val);
    }
  }
  return thrs;
}

/**
 * Shallow Gradient Boosted Decision Stumps with data-driven training-fold quantile splits
 * and inverse-overlap sample weighting.
 */
export function fitBoostedStumps(
  X: number[][],
  y: number[],
  nEstimators = 20,
  learningRate = 0.14,
  sampleWeights?: number[]
): BoostedStumpsModel {
  const n = X.length;
  const dims = X[0].length;
  let posW = 0;
  let totW = 0;
  for (let i = 0; i < n; i += 1) {
    const w = sampleWeights ? sampleWeights[i] : 1;
    posW += y[i] * w;
    totW += w;
  }
  const posRate = Math.max(0.05, Math.min(0.95, posW / Math.max(1e-6, totW)));
  const baseLogOdds = Math.log(posRate / (1 - posRate));
  const preds = new Array(n).fill(baseLogOdds);
  const stumps: DecisionStump[] = [];

  const featureThresholds = Array.from({ length: dims }, (_, d) => computeTrainingQuantiles(X, d));
  const minLeafCount = Math.max(5, Math.min(12, Math.floor(n * 0.05)));

  for (let m = 0; m < nEstimators; m += 1) {
    const residuals = new Array(n);
    for (let i = 0; i < n; i += 1) {
      residuals[i] = y[i] - sigmoid(preds[i]);
    }

    let bestLoss = Number.POSITIVE_INFINITY;
    let bestStump: DecisionStump = {
      featureIdx: 0,
      threshold: 0,
      leftVal: 0,
      rightVal: 0,
      meanVal: 0,
      lr: learningRate,
    };

    for (let d = 0; d < dims; d += 1) {
      for (const thr of featureThresholds[d]) {
        let leftSum = 0;
        let leftW = 0;
        let leftCount = 0;
        let rightSum = 0;
        let rightW = 0;
        let rightCount = 0;

        for (let i = 0; i < n; i += 1) {
          const w = sampleWeights ? sampleWeights[i] : 1;
          if (X[i][d] <= thr) {
            leftSum += residuals[i] * w;
            leftW += w;
            leftCount += 1;
          } else {
            rightSum += residuals[i] * w;
            rightW += w;
            rightCount += 1;
          }
        }
        if (leftCount < minLeafCount || rightCount < minLeafCount) continue;

        // L2-damped leaf outputs
        const leftVal = leftSum / (leftW + 6);
        const rightVal = rightSum / (rightW + 6);
        const meanVal = (leftVal * leftW + rightVal * rightW) / Math.max(1e-6, leftW + rightW);

        let sse = 0;
        for (let i = 0; i < n; i += 1) {
          const w = sampleWeights ? sampleWeights[i] : 1;
          const predR = X[i][d] <= thr ? leftVal : rightVal;
          const diff = residuals[i] - predR;
          sse += w * diff * diff;
        }
        if (sse < bestLoss) {
          bestLoss = sse;
          bestStump = {
            featureIdx: d,
            threshold: thr,
            leftVal,
            rightVal,
            meanVal,
            lr: learningRate,
          };
        }
      }
    }

    stumps.push(bestStump);
    for (let i = 0; i < n; i += 1) {
      const step = X[i][bestStump.featureIdx] <= bestStump.threshold ? bestStump.leftVal : bestStump.rightVal;
      preds[i] += bestStump.lr * step;
    }
  }

  return { baseLogOdds, stumps };
}

export function predictBoostedStumps(x: number[], model: BoostedStumpsModel): number {
  let score = model.baseLogOdds;
  for (const s of model.stumps) {
    score += s.lr * (x[s.featureIdx] <= s.threshold ? s.leftVal : s.rightVal);
  }
  return sigmoid(score);
}

/**
 * Fits 1D L2-regularized Platt scaling on out-of-fold probabilities.
 * Shrinks gently toward identity mapping (a=1, b=0) so small calibration sets do not overfit.
 */
export function fitPlattScaler(rawProbs: number[], actuals: number[]): PlattScaler {
  if (rawProbs.length < 20) return { a: 1, b: 0 };
  let a = 1;
  let b = 0;
  const lr = 0.08;
  const n = rawProbs.length;
  const xs = rawProbs.map((p) => logit(p));

  for (let ep = 0; ep < 140; ep += 1) {
    let gradA = 0;
    let gradB = 0;
    for (let i = 0; i < n; i += 1) {
      const err = sigmoid(a * xs[i] + b) - actuals[i];
      gradA += err * xs[i];
      gradB += err;
    }
    a -= lr * (gradA / n + 0.08 * (a - 1));
    b -= lr * (gradB / n + 0.08 * b);
  }

  a = Math.max(0.4, Math.min(1.8, a));
  b = Math.max(-1.0, Math.min(1.0, b));
  return { a: roundMl(a, 4), b: roundMl(b, 4) };
}

export function applyPlattScaler(rawProb: number, scaler: PlattScaler | null): number {
  if (!scaler) return rawProb;
  return sigmoid(scaler.a * logit(rawProb) + scaler.b);
}

/**
 * Exact rank-based ROC-AUC (equivalent to normalized Mann-Whitney U statistic with tie handling).
 */
export function computeRocAuc(probs: number[], actuals: Array<0 | 1>): number | null {
  if (probs.length !== actuals.length || probs.length < 4) return null;
  let posCount = 0;
  let negCount = 0;
  for (const y of actuals) {
    if (y === 1) posCount += 1;
    else negCount += 1;
  }
  if (posCount === 0 || negCount === 0) return null;

  const indexed = probs.map((p, idx) => ({ p, y: actuals[idx] })).sort((a, b) => a.p - b.p);
  let rankSumPos = 0;
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && Math.abs(indexed[j + 1].p - indexed[i].p) <= 1e-12) {
      j += 1;
    }
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k += 1) {
      if (indexed[k].y === 1) rankSumPos += avgRank;
    }
    i = j + 1;
  }

  const uStat = rankSumPos - (posCount * (posCount + 1)) / 2;
  return roundMl(Math.max(0, Math.min(1, uStat / (posCount * negCount))), 3);
}

export function computeConfusionMatrix(probs: number[], actuals: Array<0 | 1>, threshold = 0.5) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < probs.length; i += 1) {
    const pred = probs[i] >= threshold ? 1 : 0;
    const act = actuals[i];
    if (pred === 1 && act === 1) tp += 1;
    else if (pred === 1 && act === 0) fp += 1;
    else if (pred === 0 && act === 0) tn += 1;
    else fn += 1;
  }
  const precisionPct = tp + fp > 0 ? roundMl((tp / (tp + fp)) * 100, 1) : null;
  const recallPct = tp + fn > 0 ? roundMl((tp / (tp + fn)) * 100, 1) : null;
  return { tp, fp, tn, fn, precisionPct, recallPct };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

function formatFeatureValue(name: string, val: number): string {
  if (name === 'Above EMA 50 Flag') return val >= 0.5 ? 'Above EMA50' : 'Below EMA50';
  if (name === 'MACD Positive Flag') return val >= 0.5 ? 'Positive' : 'Negative';
  if (name === 'RSI (14)' || name === '20D Z-Score' || name === 'Bollinger %B') return val.toFixed(2);
  if (name === '20D Volume Ratio') return `${val.toFixed(2)}x`;
  return `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
}

let cachedPanelModel: {
  mtimeMs: number;
  loadedAt: number;
  artifact: ExternalPanelModelArtifact | null;
} | null = null;

/**
 * Loads pre-trained multi-stock panel model artifact from data/models/panel_model.json if available.
 */
export function loadExternalPanelModel(): ExternalPanelModelArtifact | null {
  const modelPath = path.join(process.cwd(), 'data', 'models', 'panel_model.json');
  const now = Date.now();
  if (cachedPanelModel && now - cachedPanelModel.loadedAt < 30_000) {
    return cachedPanelModel.artifact;
  }

  try {
    if (!fs.existsSync(modelPath)) {
      cachedPanelModel = { mtimeMs: 0, loadedAt: now, artifact: null };
      return null;
    }
    const stat = fs.statSync(modelPath);
    if (cachedPanelModel && cachedPanelModel.mtimeMs === stat.mtimeMs) {
      cachedPanelModel.loadedAt = now;
      return cachedPanelModel.artifact;
    }
    const parsed = JSON.parse(fs.readFileSync(modelPath, 'utf-8')) as ExternalPanelModelArtifact;
    if (
      !parsed ||
      !Array.isArray(parsed.featureNames) ||
      parsed.featureNames.length !== ML_FEATURE_NAMES.length ||
      !parsed.scaler ||
      !parsed.logisticModel ||
      !parsed.boostModel
    ) {
      cachedPanelModel = { mtimeMs: stat.mtimeMs, loadedAt: now, artifact: null };
      return null;
    }
    cachedPanelModel = { mtimeMs: stat.mtimeMs, loadedAt: now, artifact: parsed };
    return parsed;
  } catch {
    cachedPanelModel = { mtimeMs: 0, loadedAt: now, artifact: null };
    return null;
  }
}

export function resetExternalPanelModelCache(): void {
  cachedPanelModel = null;
}

export function predictWithExternalPanelModel(
  rawFeatureVector: number[],
  artifact: ExternalPanelModelArtifact
): number {
  const scaled = transformMatrix([rawFeatureVector], artifact.scaler)[0];
  const pLog = predictLogistic(scaled, artifact.logisticModel);
  const pBoost = predictBoostedStumps(scaled, artifact.boostModel);
  const raw = 0.55 * pLog + 0.45 * pBoost;
  return applyPlattScaler(raw, artifact.plattScaler);
}

/**
 * Runs strict chronological expanding-window walk-forward ML validation & live probability forecast
 * on adjusted OHLCV history (zero look-ahead leakage).
 */
export function runWalkForwardML(
  stockBars: OHLCVBar[],
  benchmarkBars: OHLCVBar[],
  horizonDays: number,
  targetThresholdPct: number,
  onOosPrediction?: (prob: number, actual: 0 | 1) => void
): WalkForwardMLPrediction | null {
  const rows = buildCausalFeatureDataset(stockBars, benchmarkBars, horizonDays);
  const labeled = rows.filter((r) => r.excessForwardReturnPct !== null);
  const latestRow = rows[rows.length - 1];

  if (labeled.length < 90 || !latestRow) return null;

  const XAll = labeled.map((r) => r.features);
  const yAll = labeled.map((r) => ((r.excessForwardReturnPct ?? 0) > targetThresholdPct ? 1 : 0));

  // Expanding-window chronological 4-fold walk-forward validation (embargo = horizonDays to prevent overlap leakage)
  const folds = 4;
  const minTrain = Math.max(45, Math.floor(labeled.length * 0.48));
  const usableTestSpan = labeled.length - minTrain;
  const foldSize = Math.floor(usableTestSpan / folds);
  if (foldSize < 10) return null;

  const foldDetails: WalkForwardFoldMetric[] = [];
  const priorOosProbs: number[] = [];
  const priorOosActuals: number[] = [];
  const finalOosProbs: number[] = [];
  const finalOosActuals: Array<0 | 1> = [];

  for (let f = 0; f < folds; f += 1) {
    const testStart = minTrain + f * foldSize;
    const testEnd = f === folds - 1 ? labeled.length : Math.min(labeled.length, testStart + foldSize);
    const trainEnd = Math.max(30, testStart - horizonDays); // embargo gap removes forward-return overlap leakage

    const XTrainRaw = XAll.slice(0, trainEnd);
    const yTrain = yAll.slice(0, trainEnd);
    const XTestRaw = XAll.slice(testStart, testEnd);
    const yTest = yAll.slice(testStart, testEnd);
    if (XTrainRaw.length < 25 || XTestRaw.length < 6) continue;

    const scaler = fitStandardizer(XTrainRaw);
    const XTrain = transformMatrix(XTrainRaw, scaler);
    const XTest = transformMatrix(XTestRaw, scaler);
    const sampleWeights = computeOverlapSampleWeights(XTrain.length, horizonDays);

    const logModel = fitLogisticRegression(XTrain, yTrain, 2.0, 0.12, 180, sampleWeights);
    const boostModel = fitBoostedStumps(XTrain, yTrain, 20, 0.14, sampleWeights);

    // Out-of-fold Platt calibrator fitted strictly on earlier folds (no leakage)
    const foldPlatt = priorOosProbs.length >= 25 ? fitPlattScaler(priorOosProbs, priorOosActuals) : null;

    let foldCorrect = 0;
    let foldBrier = 0;
    let foldPos = 0;
    const currentRawProbs: number[] = [];

    for (let i = 0; i < XTest.length; i += 1) {
      const pLog = predictLogistic(XTest[i], logModel);
      const pBoost = predictBoostedStumps(XTest[i], boostModel);
      const pRaw = 0.55 * pLog + 0.45 * pBoost;
      const pCal = applyPlattScaler(pRaw, foldPlatt);
      const actual: 0 | 1 = yTest[i] === 1 ? 1 : 0;

      currentRawProbs.push(pRaw);
      finalOosProbs.push(pCal);
      finalOosActuals.push(actual);
      if (onOosPrediction) {
        onOosPrediction(pCal, actual);
      }

      const predClass = pCal >= 0.5 ? 1 : 0;
      if (predClass === actual) foldCorrect += 1;
      foldBrier += (pCal - actual) ** 2;
      foldPos += actual;
    }

    for (let i = 0; i < currentRawProbs.length; i += 1) {
      priorOosProbs.push(currentRawProbs[i]);
      priorOosActuals.push(yTest[i]);
    }

    foldDetails.push({
      fold: f + 1,
      trainSamples: XTrain.length,
      testSamples: XTest.length,
      accuracyPct: roundMl((foldCorrect / XTest.length) * 100, 1),
      brierScore: roundMl(foldBrier / XTest.length, 3),
      positiveRatePct: roundMl((foldPos / XTest.length) * 100, 1),
    });
  }

  const totalOos = finalOosProbs.length;
  if (totalOos === 0) return null;

  let totalCorrect = 0;
  let totalBrier = 0;
  let totalPositives = 0;
  for (let i = 0; i < totalOos; i += 1) {
    const predClass = finalOosProbs[i] >= 0.5 ? 1 : 0;
    if (predClass === finalOosActuals[i]) totalCorrect += 1;
    totalBrier += (finalOosProbs[i] - finalOosActuals[i]) ** 2;
    totalPositives += finalOosActuals[i];
  }

  const oosAccuracyPct = roundMl((totalCorrect / totalOos) * 100, 1);
  const brierScore = roundMl(totalBrier / totalOos, 3);
  const pBar = totalPositives / totalOos;
  const baselineUpRatePct = roundMl(pBar * 100, 1);
  const climatologyBrier = pBar * (1 - pBar);
  const brierSkillScore =
    climatologyBrier > 1e-4 ? roundMl(1 - brierScore / climatologyBrier, 3) : 0;
  const rocAuc = computeRocAuc(finalOosProbs, finalOosActuals);
  const confusionMatrix = computeConfusionMatrix(finalOosProbs, finalOosActuals, 0.5);

  // Fit final calibrated model on all labeled chronological history for live scoring
  const fullScaler = fitStandardizer(XAll);
  const XAllScaled = transformMatrix(XAll, fullScaler);
  const latestScaled = transformMatrix([latestRow.features], fullScaler)[0];
  const fullWeights = computeOverlapSampleWeights(XAllScaled.length, horizonDays);
  const collinearitySummary = computeCollinearitySummary(XAllScaled);

  const finalLog = fitLogisticRegression(XAllScaled, yAll, 2.0, 0.12, 180, fullWeights);
  const finalBoost = fitBoostedStumps(XAllScaled, yAll, 20, 0.14, fullWeights);
  const finalPlatt = priorOosProbs.length >= 25 ? fitPlattScaler(priorOosProbs, priorOosActuals) : null;

  const logisticProbPositive = roundMl(predictLogistic(latestScaled, finalLog), 3);
  const ensembleProbPositive = roundMl(predictBoostedStumps(latestScaled, finalBoost), 3);
  const stockCalProb = applyPlattScaler(
    0.55 * logisticProbPositive + 0.45 * ensembleProbPositive,
    finalPlatt
  );

  // Check optional pre-trained external panel model artifact
  const externalModel = loadExternalPanelModel();
  let modelSource: WalkForwardMLPrediction['modelSource'] = 'walk_forward_stock';
  let probPositiveRaw = stockCalProb;
  if (externalModel && externalModel.validation.passesQualityGate) {
    const panelProb = predictWithExternalPanelModel(latestRow.features, externalModel);
    probPositiveRaw = 0.6 * stockCalProb + 0.4 * panelProb;
    modelSource = 'external_panel_blend';
  }

  const probPositive = roundMl(probPositiveRaw, 3);
  const probNegative = roundMl(1 - probPositive, 3);

  // Empirical analog return distribution (30 nearest standardized neighbors in labeled history)
  const distances = XAllScaled.map((vec, idx) => {
    let distSq = 0;
    for (let d = 0; d < vec.length; d += 1) distSq += (vec[d] - latestScaled[d]) ** 2;
    return { distSq, fwdRet: labeled[idx].forwardReturnPct ?? 0 };
  }).sort((a, b) => a.distSq - b.distSq);

  const analogRets = distances
    .slice(0, Math.min(30, distances.length))
    .map((d) => d.fwdRet)
    .sort((a, b) => a - b);

  // Exact additive log-odds feature attribution (55% logistic weights + 45% boosted stump deviations)
  const boostFeatureContrib = new Array(ML_FEATURE_NAMES.length).fill(0);
  for (const stump of finalBoost.stumps) {
    const val = latestScaled[stump.featureIdx] <= stump.threshold ? stump.leftVal : stump.rightVal;
    boostFeatureContrib[stump.featureIdx] += stump.lr * (val - stump.meanVal);
  }

  const contributions = ML_FEATURE_NAMES.map((name, idx) => {
    const logImpact = finalLog.weights[idx] * latestScaled[idx];
    const boostImpact = boostFeatureContrib[idx];
    const impact = 0.55 * logImpact + 0.45 * boostImpact;
    return {
      feature: name,
      valueFormatted: formatFeatureValue(name, latestRow.rawValues[name] ?? 0),
      direction:
        impact > 0.06 ? ('bullish' as const) : impact < -0.06 ? ('bearish' as const) : ('neutral' as const),
      weightImpact: roundMl(impact, 3),
    };
  })
    .sort((a, b) => Math.abs(b.weightImpact) - Math.abs(a.weightImpact))
    .slice(0, 6);

  const passesQualityGate =
    brierSkillScore > 0 && (rocAuc === null || rocAuc >= 0.53) && totalOos >= 30;

  const calibrationStatus: WalkForwardMLPrediction['validation']['calibrationStatus'] =
    passesQualityGate && brierSkillScore >= 0.025 && (rocAuc ?? 0) >= 0.56
      ? 'Calibrated'
      : passesQualityGate
        ? 'Moderate'
        : 'Low Signal / Noisy';

  const aucText = rocAuc !== null ? `, ROC-AUC ${rocAuc.toFixed(2)}` : '';
  const qualityGateNote = passesQualityGate
    ? `Passed expanding-window walk-forward validation (${foldDetails.length} folds, ${horizonDays}D embargo; BSS ${brierSkillScore >= 0 ? '+' : ''}${brierSkillScore}${aucText}, Brier ${brierScore}).`
    : `Failed ML skill gate (BSS ${brierSkillScore}${aucText}, Brier ${brierScore} vs baseline); ML probability is muted and excluded from score adjustments.`;

  return {
    horizonDays,
    targetThresholdPct,
    modelArchitecture:
      modelSource === 'external_panel_blend'
        ? 'Walk-Forward + External Panel Blend (Platt-Calibrated L2 Logistic + Quantile Stumps)'
        : 'Walk-Forward Ensemble (Platt-Calibrated L2 Logistic + Quantile Boosted Stumps)',
    samplesEvaluated: labeled.length,
    probPositive,
    probNegative,
    logisticProbPositive,
    ensembleProbPositive,
    expectedReturnRangePct: {
      p25: roundMl(percentile(analogRets, 0.25), 2),
      median: roundMl(percentile(analogRets, 0.5), 2),
      p75: roundMl(percentile(analogRets, 0.75), 2),
    },
    validation: {
      folds: foldDetails.length,
      outOfSampleAccuracyPct: oosAccuracyPct,
      baselineUpRatePct,
      brierScore,
      brierSkillScore,
      rocAuc,
      confusionMatrix,
      calibrationStatus,
      foldDetails,
    },
    topFeatureDrivers: contributions,
    passesQualityGate,
    qualityGateNote,
    modelSource,
    plattCalibrated: finalPlatt !== null,
    collinearitySummary,
  };
}
