import type {
  IndicatorExplanation,
  IndicatorSeriesPoint,
  TechnicalAnalysisResponse,
} from '../../src/types/analysis.ts';
import type { OHLCVBar, StockInstrument } from '../../src/types/market.ts';

const RISK_FREE_RATE_INDIA_PCT = 6.5; // Approximate India 10Y G-Sec / T-Bill benchmark
const TRADING_DAYS_PER_YEAR = 252;

function round(val: number | null | undefined, digits = 2): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function sampleStd(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((acc, v) => acc + (v - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

function computeSMASeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

function computeEMASeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let ema = mean(values.slice(0, period));
  out[period - 1] = ema;
  for (let i = period; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/** Wilder's RSI (14) */
function computeRSISeries(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

/** MACD (12, 26, 9) */
function computeMACDSeries(values: number[]): {
  macd: Array<number | null>;
  signal: Array<number | null>;
  histogram: Array<number | null>;
} {
  const ema12 = computeEMASeries(values, 12);
  const ema26 = computeEMASeries(values, 26);
  const macd: Array<number | null> = values.map((_, i) =>
    ema12[i] !== null && ema26[i] !== null ? ema12[i]! - ema26[i]! : null
  );

  const signal: Array<number | null> = new Array(values.length).fill(null);
  const validIndices: number[] = [];
  const validValues: number[] = [];
  for (let i = 0; i < macd.length; i += 1) {
    if (macd[i] !== null) {
      validIndices.push(i);
      validValues.push(macd[i]!);
    }
  }
  const signalCompact = computeEMASeries(validValues, 9);
  for (let j = 0; j < validIndices.length; j += 1) {
    signal[validIndices[j]] = signalCompact[j];
  }

  const histogram: Array<number | null> = values.map((_, i) =>
    macd[i] !== null && signal[i] !== null ? macd[i]! - signal[i]! : null
  );

  return { macd, signal, histogram };
}

/** Bollinger Bands (20, 2 std) */
function computeBollingerSeries(values: number[], period = 20, mult = 2): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const upper: Array<number | null> = new Array(values.length).fill(null);
  const middle: Array<number | null> = new Array(values.length).fill(null);
  const lower: Array<number | null> = new Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i += 1) {
    const window = values.slice(i - period + 1, i + 1);
    const m = mean(window);
    const sd = Math.sqrt(window.reduce((acc, v) => acc + (v - m) ** 2, 0) / period);
    middle[i] = m;
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }

  return { upper, middle, lower };
}

/** Wilder's ATR (14) */
function computeATR14(bars: OHLCVBar[], period = 14): number | null {
  if (bars.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i += 1) {
    const prevClose = bars[i - 1].close;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose)
    );
    trs.push(tr);
  }
  let atr = mean(trs.slice(0, period));
  for (let i = period; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

/** OLS linear regression on closing prices over lookback window */
function computeLinearRegression(values: number[]): {
  slopePerDay: number;
  annualisedDriftPct: number;
  rSquared: number;
  trendLabel: string;
} | null {
  const n = values.length;
  if (n < 10) return null;
  const xMean = (n - 1) / 2;
  const yMean = mean(values);
  if (yMean <= 0) return null;

  let ssXX = 0;
  let ssXY = 0;
  let ssYY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - xMean;
    const dy = values[i] - yMean;
    ssXX += dx * dx;
    ssXY += dx * dy;
    ssYY += dy * dy;
  }
  if (ssXX === 0) return null;
  const slope = ssXY / ssXX;
  const rSquared = ssYY === 0 ? 0 : (ssXY * ssXY) / (ssXX * ssYY);
  const annualisedDriftPct = (slope / yMean) * TRADING_DAYS_PER_YEAR * 100;

  let trendLabel = 'Sideways / Weak Fit';
  if (rSquared >= 0.35 && annualisedDriftPct > 12) trendLabel = 'Structured Uptrend';
  else if (rSquared >= 0.15 && annualisedDriftPct > 5) trendLabel = 'Mild Upward Drift';
  else if (rSquared >= 0.35 && annualisedDriftPct < -12) trendLabel = 'Structured Downtrend';
  else if (rSquared >= 0.15 && annualisedDriftPct < -5) trendLabel = 'Mild Downward Drift';

  return {
    slopePerDay: slope,
    annualisedDriftPct,
    rSquared,
    trendLabel,
  };
}

export function computeTechnicalAnalysis(params: {
  instrument: StockInstrument;
  stockBars: OHLCVBar[];
  benchmarkBars: OHLCVBar[];
  benchmarkSymbol?: string;
  source: string;
}): TechnicalAnalysisResponse {
  const { instrument, stockBars, benchmarkBars, source } = params;
  const benchmarkSymbol = params.benchmarkSymbol ?? '^NSEI';

  const corporateActionNote =
    'Return-based statistical metrics (returns, volatility, Sharpe ratio, Beta, correlation, max drawdown, and relative strength) use split- and dividend-adjusted closes (Adj Close) where available. Chart price indicators (EMA, SMA, Bollinger Bands, ATR) reflect split-adjusted OHLC session prices.';

  if (stockBars.length < 25) {
    return {
      symbol: instrument.symbol,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      sector: instrument.sector,
      currency: instrument.currency,
      benchmarkSymbol,
      asOfDate: stockBars[stockBars.length - 1]?.time ?? null,
      dataPointsUsed: stockBars.length,
      priceUsedForStats: 'Adj Close (fallback to Close when unavailable)',
      corporateActionNote,
      dataStatus: 'unavailable',
      latestPrice: stockBars[stockBars.length - 1]?.close ?? null,
      technicalIndicators: {
        rsi14: null,
        macd: { macd: null, signal: null, histogram: null, regime: 'Insufficient history' },
        ema: { ema20: null, ema50: null, ema200: null },
        sma: { sma20: null, sma50: null, sma100: null, sma200: null },
        bollingerBands: { upper: null, middle: null, lower: null, percentB: null, bandwidthPct: null },
        atr14: null,
        atrPercent: null,
        volume: { latestVolume: null, avgVolume20D: null, volumeRatio: null, volumeChangePct: null },
      },
      statisticalMetrics: {
        dailyReturnPct: null,
        weeklyReturnPct: null,
        monthlyReturnPct: null,
        annualisedVolatilityPct: null,
        rollingVolatility20DPct: null,
        betaVsNifty: null,
        correlationVsNifty: null,
        sharpeRatio: null,
        riskFreeRateAssumptionPct: RISK_FREE_RATE_INDIA_PCT,
        maxDrawdownPct: null,
        maxDrawdownPeakDate: null,
        maxDrawdownTroughDate: null,
        zScore20D: null,
        zScore60D: null,
        linearRegression60D: {
          slopePerDay: null,
          annualisedDriftPct: null,
          rSquared: null,
          trendLabel: 'Insufficient history',
        },
        momentum: { roc10D: null, roc20D: null, roc60D: null },
        relativeStrengthVsNifty: {
          outperformance1M: null,
          outperformance3M: null,
          outperformance6M: null,
          outperformance1Y: null,
          currentRatio: null,
        },
      },
      statisticalScore: {
        score: null,
        orientation: 'Insufficient Data',
        supportingFactors: [],
        cautionFactors: ['At least 25 trading sessions are required for statistical indicator calculations.'],
      },
      explanations: [],
      series: [],
      source,
      computedAt: new Date().toISOString(),
    };
  }

  const closes = stockBars.map((b) => b.close);
  const adjCloses = stockBars.map((b) => (b.adjClose !== null && b.adjClose > 0 ? b.adjClose : b.close));
  const lastIdx = stockBars.length - 1;
  const latestClose = closes[lastIdx];
  const latestAdj = adjCloses[lastIdx];

  // Technical indicators
  const ema20Arr = computeEMASeries(closes, 20);
  const ema50Arr = computeEMASeries(closes, 50);
  const ema200Arr = computeEMASeries(closes, 200);
  const sma20Arr = computeSMASeries(closes, 20);
  const sma50Arr = computeSMASeries(closes, 50);
  const sma100Arr = computeSMASeries(closes, 100);
  const sma200Arr = computeSMASeries(closes, 200);
  const rsiArr = computeRSISeries(closes, 14);
  const macdObj = computeMACDSeries(closes);
  const bbObj = computeBollingerSeries(closes, 20, 2);
  const atr14Raw = computeATR14(stockBars, 14);

  const rsi14 = round(rsiArr[lastIdx], 2);
  const macdVal = round(macdObj.macd[lastIdx], 2);
  const macdSignalVal = round(macdObj.signal[lastIdx], 2);
  const macdHistVal = round(macdObj.histogram[lastIdx], 2);

  let macdRegime = 'Neutral';
  if (macdVal !== null && macdSignalVal !== null) {
    if (macdVal > macdSignalVal && (macdHistVal ?? 0) > 0) {
      macdRegime = macdVal > 0 ? 'Bullish Above Zero' : 'Bullish Crossover Below Zero';
    } else if (macdVal < macdSignalVal && (macdHistVal ?? 0) < 0) {
      macdRegime = macdVal < 0 ? 'Bearish Below Zero' : 'Bearish Crossover Above Zero';
    }
  }

  const bbUpper = round(bbObj.upper[lastIdx], 2);
  const bbMiddle = round(bbObj.middle[lastIdx], 2);
  const bbLower = round(bbObj.lower[lastIdx], 2);
  const percentB =
    bbUpper !== null && bbLower !== null && bbUpper !== bbLower
      ? round(((latestClose - bbLower) / (bbUpper - bbLower)) * 100, 1)
      : null;
  const bandwidthPct =
    bbUpper !== null && bbLower !== null && bbMiddle !== null && bbMiddle > 0
      ? round(((bbUpper - bbLower) / bbMiddle) * 100, 2)
      : null;

  const atr14 = round(atr14Raw, 2);
  const atrPercent = atr14Raw !== null && latestClose > 0 ? round((atr14Raw / latestClose) * 100, 2) : null;

  // Volume
  const validVols = stockBars.filter((b) => b.volume > 0);
  const latestVolume = stockBars[lastIdx].volume > 0 ? stockBars[lastIdx].volume : null;
  const last20Vols = validVols.slice(-20);
  const avgVolume20D =
    last20Vols.length > 0
      ? Math.round(last20Vols.reduce((s, b) => s + b.volume, 0) / last20Vols.length)
      : null;
  const volumeRatio =
    latestVolume !== null && avgVolume20D !== null && avgVolume20D > 0
      ? round(latestVolume / avgVolume20D, 2)
      : null;
  const volumeChangePct =
    latestVolume !== null && avgVolume20D !== null && avgVolume20D > 0
      ? round(((latestVolume - avgVolume20D) / avgVolume20D) * 100, 1)
      : null;

  // Daily returns series from Adjusted Close
  const dailyReturns: number[] = [];
  const dailyReturnByDate = new Map<string, number>();
  for (let i = 1; i < adjCloses.length; i += 1) {
    const prev = adjCloses[i - 1];
    if (prev > 0) {
      const r = (adjCloses[i] - prev) / prev;
      dailyReturns.push(r);
      dailyReturnByDate.set(stockBars[i].time, r);
    }
  }

  // Rolling 20D annualised volatility series
  const rollingVolSeries: Array<number | null> = new Array(stockBars.length).fill(null);
  for (let i = 20; i < stockBars.length; i += 1) {
    const win: number[] = [];
    for (let j = i - 19; j <= i; j += 1) {
      const prev = adjCloses[j - 1];
      if (prev > 0) win.push((adjCloses[j] - prev) / prev);
    }
    if (win.length >= 15) {
      rollingVolSeries[i] = round(sampleStd(win) * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100, 2);
    }
  }

  // Use trailing 1Y (~252 trading days) for annualised vol, Sharpe, Beta, Drawdown
  const trailingReturns = dailyReturns.slice(-TRADING_DAYS_PER_YEAR);
  const annVolDecimal = trailingReturns.length >= 20 ? sampleStd(trailingReturns) * Math.sqrt(TRADING_DAYS_PER_YEAR) : null;
  const annualisedVolatilityPct = annVolDecimal !== null ? round(annVolDecimal * 100, 2) : null;
  const rollingVolatility20DPct = rollingVolSeries[lastIdx];

  // Sharpe & Sortino Ratios (Annualised using geometric CAGR over India 6.5% benchmark)
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (annVolDecimal !== null && annVolDecimal > 0 && trailingReturns.length >= 40) {
    let cumFactor = 1;
    let downsideSqSum = 0;
    const dailyRf = RISK_FREE_RATE_INDIA_PCT / 100 / TRADING_DAYS_PER_YEAR;
    for (const r of trailingReturns) {
      cumFactor *= Math.max(0.01, 1 + r);
      const excessNeg = Math.min(0, r - dailyRf);
      downsideSqSum += excessNeg * excessNeg;
    }
    const cagr = cumFactor > 0 ? Math.pow(cumFactor, TRADING_DAYS_PER_YEAR / trailingReturns.length) - 1 : 0;
    const rf = RISK_FREE_RATE_INDIA_PCT / 100;
    sharpeRatio = round((cagr - rf) / annVolDecimal, 2);
    const downsideDev = Math.sqrt(downsideSqSum / trailingReturns.length) * Math.sqrt(TRADING_DAYS_PER_YEAR);
    if (downsideDev > 1e-6) {
      sortinoRatio = round((cagr - rf) / downsideDev, 2);
    }
  }

  // Maximum Drawdown over trailing 1Y (or available window)
  const ddWindowBars = stockBars.slice(-TRADING_DAYS_PER_YEAR);
  const ddWindowAdj = adjCloses.slice(-TRADING_DAYS_PER_YEAR);
  let peakVal = ddWindowAdj[0];
  let peakDate = ddWindowBars[0].time;
  let maxDD = 0;
  let ddPeakDate: string | null = null;
  let ddTroughDate: string | null = null;
  for (let i = 1; i < ddWindowAdj.length; i += 1) {
    if (ddWindowAdj[i] > peakVal) {
      peakVal = ddWindowAdj[i];
      peakDate = ddWindowBars[i].time;
    } else if (peakVal > 0) {
      const dd = (ddWindowAdj[i] - peakVal) / peakVal;
      if (dd < maxDD) {
        maxDD = dd;
        ddPeakDate = peakDate;
        ddTroughDate = ddWindowBars[i].time;
      }
    }
  }
  const maxDrawdownPct = round(maxDD * 100, 2);

  // Returns (1D, 1W, 1M) & Momentum ROC (10D, 20D, 60D)
  const pctFromOffset = (days: number): number | null => {
    if (adjCloses.length <= days) return null;
    const base = adjCloses[lastIdx - days];
    return base > 0 ? round(((latestAdj - base) / base) * 100, 2) : null;
  };
  const dailyReturnPct = pctFromOffset(1);
  const weeklyReturnPct = pctFromOffset(5);
  const monthlyReturnPct = pctFromOffset(21);
  const roc10D = pctFromOffset(10);
  const roc20D = pctFromOffset(20);
  const roc60D = pctFromOffset(60);

  // Skip-1M intermediate horizon momentum (Academic factor: t-21 vs t-126 / t-252)
  const computeSkipMomentum = (lookbackDays: number): number | null => {
    if (adjCloses.length <= lookbackDays + 21) return null;
    const recentBase = adjCloses[lastIdx - 21];
    const farBase = adjCloses[lastIdx - lookbackDays];
    return farBase > 0 ? round(((recentBase - farBase) / farBase) * 100, 2) : null;
  };
  const roc6_1M = computeSkipMomentum(126);
  const roc12_1M = computeSkipMomentum(252);

  // Z-Score (20D and 60D)
  const computeZScore = (period: number): number | null => {
    if (closes.length < period) return null;
    const win = closes.slice(-period);
    const m = mean(win);
    const sd = sampleStd(win);
    if (sd <= 0) return null;
    return round((latestClose - m) / sd, 2);
  };
  const zScore20D = computeZScore(20);
  const zScore60D = computeZScore(60);

  // Linear Regression Trend (60D)
  const regWindow = closes.slice(-60);
  const reg = computeLinearRegression(regWindow);

  // Benchmark alignment (NIFTY 50) for Beta, Correlation & Relative Strength
  const benchByDate = new Map<string, number>();
  const benchReturnByDate = new Map<string, number>();
  const benchAdj = benchmarkBars.map((b) => (b.adjClose !== null && b.adjClose > 0 ? b.adjClose : b.close));
  for (let i = 0; i < benchmarkBars.length; i += 1) {
    benchByDate.set(benchmarkBars[i].time, benchAdj[i]);
    if (i > 0 && benchAdj[i - 1] > 0) {
      benchReturnByDate.set(benchmarkBars[i].time, (benchAdj[i] - benchAdj[i - 1]) / benchAdj[i - 1]);
    }
  }

  const alignedStockRets: number[] = [];
  const alignedBenchRets: number[] = [];
  const recentStockDates = stockBars.slice(-TRADING_DAYS_PER_YEAR).map((b) => b.time);
  for (const dt of recentStockDates) {
    const sr = dailyReturnByDate.get(dt);
    const br = benchReturnByDate.get(dt);
    if (sr !== undefined && br !== undefined) {
      alignedStockRets.push(sr);
      alignedBenchRets.push(br);
    }
  }

  let betaVsNifty: number | null = null;
  let correlationVsNifty: number | null = null;
  if (alignedStockRets.length >= 30) {
    const mS = mean(alignedStockRets);
    const mB = mean(alignedBenchRets);
    let cov = 0;
    let varS = 0;
    let varB = 0;
    for (let i = 0; i < alignedStockRets.length; i += 1) {
      const ds = alignedStockRets[i] - mS;
      const db = alignedBenchRets[i] - mB;
      cov += ds * db;
      varS += ds * ds;
      varB += db * db;
    }
    if (varB > 0) {
      betaVsNifty = round(cov / varB, 2);
    }
    if (varS > 0 && varB > 0) {
      correlationVsNifty = round(cov / Math.sqrt(varS * varB), 2);
    }
  }

  // Relative Strength ratio series (normalized to 100 at start of chart window) & spread returns
  const rsOutperformance = (tradingDays: number): number | null => {
    if (stockBars.length <= tradingDays) return null;
    const endDate = stockBars[lastIdx].time;
    const startDate = stockBars[lastIdx - tradingDays].time;
    const sEnd = latestAdj;
    const sStart = adjCloses[lastIdx - tradingDays];
    const bEnd = benchByDate.get(endDate);
    const bStart = benchByDate.get(startDate);
    if (!bEnd || !bStart || sStart <= 0 || bStart <= 0) return null;
    const sRet = ((sEnd - sStart) / sStart) * 100;
    const bRet = ((bEnd - bStart) / bStart) * 100;
    return round(sRet - bRet, 2);
  };

  const outperformance1M = rsOutperformance(21);
  const outperformance3M = rsOutperformance(63);
  const outperformance6M = rsOutperformance(126);
  const outperformance1Y = rsOutperformance(Math.min(248, stockBars.length - 1));

  // Build chart series (last 130 trading days ~6M)
  const sliceStart = Math.max(0, stockBars.length - 130);
  let rsBaseRatio: number | null = null;
  for (let i = sliceStart; i < stockBars.length; i += 1) {
    const bVal = benchByDate.get(stockBars[i].time);
    if (bVal && bVal > 0) {
      rsBaseRatio = adjCloses[i] / bVal;
      break;
    }
  }

  const series: IndicatorSeriesPoint[] = [];
  for (let i = sliceStart; i < stockBars.length; i += 1) {
    const bVal = benchByDate.get(stockBars[i].time);
    const rsRatio =
      bVal && bVal > 0 && rsBaseRatio && rsBaseRatio > 0
        ? round((adjCloses[i] / bVal / rsBaseRatio) * 100, 2)
        : null;

    series.push({
      date: stockBars[i].time,
      timestamp: stockBars[i].timestamp,
      close: closes[i],
      ema20: round(ema20Arr[i], 2),
      ema50: round(ema50Arr[i], 2),
      ema200: round(ema200Arr[i], 2),
      sma50: round(sma50Arr[i], 2),
      sma200: round(sma200Arr[i], 2),
      bbUpper: round(bbObj.upper[i], 2),
      bbMiddle: round(bbObj.middle[i], 2),
      bbLower: round(bbObj.lower[i], 2),
      rsi14: round(rsiArr[i], 2),
      macd: round(macdObj.macd[i], 2),
      macdSignal: round(macdObj.signal[i], 2),
      macdHistogram: round(macdObj.histogram[i], 2),
      rollingVol20D: rollingVolSeries[i],
      rsRatio,
    });
  }

  const currentRsRatio = series.length > 0 ? series[series.length - 1].rsRatio : null;

  // Explainable Statistical Orientation (transparent point-by-point evidence, NOT a trade recommendation)
  let rawScore = 50;
  const supportingFactors: string[] = [];
  const cautionFactors: string[] = [];

  const ema20 = round(ema20Arr[lastIdx], 2);
  const ema50 = round(ema50Arr[lastIdx], 2);
  const ema200 = round(ema200Arr[lastIdx], 2);

  if (ema50 !== null && ema200 !== null) {
    if (latestClose > ema50 && ema50 > ema200) {
      rawScore += 15;
      supportingFactors.push(`Price (${latestClose}) trades above rising EMA 50 (${ema50}) and EMA 200 (${ema200}).`);
    } else if (latestClose < ema50 && ema50 < ema200) {
      rawScore -= 15;
      cautionFactors.push(`Price (${latestClose}) trades below EMA 50 (${ema50}) and EMA 200 (${ema200}).`);
    } else if (latestClose > ema200) {
      rawScore += 5;
      supportingFactors.push(`Price holds above long-term EMA 200 (${ema200}), though medium-term trend is mixed.`);
    } else {
      rawScore -= 5;
      cautionFactors.push(`Price sits below long-term EMA 200 (${ema200}).`);
    }
  }

  const inBullTrend =
    latestClose !== null &&
    (ema200 !== null ? latestClose > ema200 : ema50 !== null ? latestClose > ema50 : false);

  if (rsi14 !== null) {
    if (inBullTrend) {
      if (rsi14 >= 50 && rsi14 <= 72) {
        rawScore += 10;
        supportingFactors.push(`RSI (14) at ${rsi14} confirms constructive bull-regime momentum.`);
      } else if (rsi14 > 75) {
        rawScore -= 4;
        cautionFactors.push(`RSI (14) at ${rsi14} indicates extended overbought stretch (>75).`);
      } else if (rsi14 >= 40 && rsi14 < 50) {
        rawScore += 2;
        supportingFactors.push(`RSI (14) at ${rsi14} reflects a controlled pullback within a primary uptrend.`);
      } else if (rsi14 < 30) {
        rawScore -= 3;
        cautionFactors.push(`RSI (14) at ${rsi14} indicates sharp oversold flush within an uptrend.`);
      } else if (rsi14 < 40) {
        rawScore -= 6;
        cautionFactors.push(`RSI (14) at ${rsi14} shows waning buying pressure.`);
      }
    } else if (rsi14 >= 50 && rsi14 <= 68) {
      rawScore += 8;
      supportingFactors.push(`RSI (14) at ${rsi14} indicates constructive momentum without overbought extension.`);
    } else if (rsi14 > 70) {
      rawScore -= 5;
      cautionFactors.push(`RSI (14) at ${rsi14} signals short-term overbought stretch (>70).`);
    } else if (rsi14 < 30) {
      rawScore -= 7;
      cautionFactors.push(`RSI (14) at ${rsi14} reflects oversold downside pressure (<30).`);
    } else if (rsi14 < 45) {
      rawScore -= 8;
      cautionFactors.push(`RSI (14) at ${rsi14} shows weak buying momentum.`);
    }
  }

  if (volumeRatio !== null && dailyReturnPct !== null) {
    if (volumeRatio >= 1.35 && dailyReturnPct > 0.5) {
      rawScore += 5;
      supportingFactors.push(`Volume surge (${volumeRatio.toFixed(2)}x 20D avg) confirms accumulation on upward price action.`);
    } else if (volumeRatio >= 1.35 && dailyReturnPct < -0.5) {
      rawScore -= 5;
      cautionFactors.push(`Elevated volume (${volumeRatio.toFixed(2)}x 20D avg) on decline signals distribution pressure.`);
    }
  }

  if (macdHistVal !== null && macdVal !== null && macdSignalVal !== null) {
    if (macdVal > macdSignalVal && macdHistVal > 0) {
      rawScore += 8;
      supportingFactors.push(`MACD (${macdVal}) is above signal line (${macdSignalVal}) with positive histogram.`);
    } else if (macdVal < macdSignalVal && macdHistVal < 0) {
      rawScore -= 8;
      cautionFactors.push(`MACD (${macdVal}) trails signal line (${macdSignalVal}) with negative momentum.`);
    }
  }

  if (outperformance3M !== null) {
    if (outperformance3M > 3) {
      rawScore += 10;
      supportingFactors.push(`Outperformed NIFTY 50 by +${outperformance3M.toFixed(2)}% over the trailing 3 months.`);
    } else if (outperformance3M < -3) {
      rawScore -= 10;
      cautionFactors.push(`Underperformed NIFTY 50 by ${outperformance3M.toFixed(2)}% over the trailing 3 months.`);
    }
  }

  if (sharpeRatio !== null) {
    if (sharpeRatio >= 0.8) {
      rawScore += 7;
      supportingFactors.push(`Strong 1Y risk-adjusted return (Sharpe ${sharpeRatio.toFixed(2)} above 6.5% risk-free proxy).`);
    } else if (sharpeRatio < 0) {
      rawScore -= 7;
      cautionFactors.push(`Negative 1Y excess risk-adjusted return (Sharpe ${sharpeRatio.toFixed(2)}).`);
    }
  }

  if (annualisedVolatilityPct !== null && annualisedVolatilityPct > 35) {
    rawScore -= 5;
    cautionFactors.push(`Elevated annualised volatility (${annualisedVolatilityPct.toFixed(1)}%) increases drawdown risk.`);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(rawScore)));
  const orientation: TechnicalAnalysisResponse['statisticalScore']['orientation'] =
    finalScore >= 62 ? 'Favourable' : finalScore <= 40 ? 'Unfavourable' : 'Neutral / Mixed';

  // Plain-language explanations for every major indicator
  const explanations: IndicatorExplanation[] = [
    {
      id: 'rsi14',
      label: 'RSI (14)',
      valueText: rsi14 !== null ? rsi14.toFixed(2) : 'N/A',
      tone:
        rsi14 === null
          ? 'unavailable'
          : rsi14 >= 50 && rsi14 <= 70
            ? 'positive'
            : rsi14 < 40 || rsi14 > 75
              ? 'negative'
              : 'neutral',
      statusLabel:
        rsi14 === null
          ? 'Unavailable'
          : rsi14 > 70
            ? 'Overbought'
            : rsi14 < 30
              ? 'Oversold'
              : rsi14 >= 50
                ? 'Bullish Momentum'
                : 'Weak Momentum',
      explanation:
        'Wilder 14-day Relative Strength Index measures speed and magnitude of recent price changes (0–100). Readings 50–70 suggest healthy trend strength; >70 flags stretch and <30 signals oversold selling pressure.',
    },
    {
      id: 'macd',
      label: 'MACD (12, 26, 9)',
      valueText: macdVal !== null && macdSignalVal !== null ? `${macdVal} / Sig ${macdSignalVal}` : 'N/A',
      tone:
        macdHistVal === null ? 'unavailable' : macdHistVal > 0 ? 'positive' : macdHistVal < 0 ? 'negative' : 'neutral',
      statusLabel: macdRegime,
      explanation:
        'Compares the 12-day and 26-day EMAs against a 9-day signal line. A positive histogram confirms accelerating upward trend momentum; negative values indicate fading momentum or downtrend continuation.',
    },
    {
      id: 'ema-structure',
      label: 'EMA Trend (20 / 50 / 200)',
      valueText: ema50 !== null && ema200 !== null ? `50D ${ema50} · 200D ${ema200}` : 'N/A',
      tone:
        ema50 === null || ema200 === null
          ? 'unavailable'
          : latestClose > ema50 && ema50 > ema200
            ? 'positive'
            : latestClose < ema50 && ema50 < ema200
              ? 'negative'
              : 'neutral',
      statusLabel:
        ema50 === null || ema200 === null
          ? 'Partial History'
          : latestClose > ema50 && ema50 > ema200
            ? 'Bullish Alignment'
            : latestClose < ema50 && ema50 < ema200
              ? 'Bearish Alignment'
              : 'Mixed / Transitional',
      explanation:
        'Exponential moving averages weight recent closes more heavily. Sustained price action above both EMA 50 and EMA 200 reflects institutional accumulation.',
    },
    {
      id: 'bollinger',
      label: 'Bollinger Bands (20, 2σ)',
      valueText: percentB !== null ? `%B ${percentB}% · Width ${bandwidthPct}%` : 'N/A',
      tone:
        percentB === null
          ? 'unavailable'
          : percentB > 90 || percentB < 10
            ? 'neutral'
            : percentB >= 50
              ? 'positive'
              : 'negative',
      statusLabel:
        percentB === null
          ? 'Unavailable'
          : percentB > 85
            ? 'Near Upper Band'
            : percentB < 15
              ? 'Near Lower Band'
              : 'Mid-Channel',
      explanation:
        'Measures price location relative to a 20-day moving average plus/minus two standard deviations. Narrow bandwidth signals volatility compression; extreme %B readings reflect short-term statistical stretch.',
    },
    {
      id: 'volatility-atr',
      label: 'Volatility & ATR (14)',
      valueText:
        annualisedVolatilityPct !== null
          ? `${annualisedVolatilityPct}% Ann · ATR ${atrPercent ?? '—'}%`
          : 'N/A',
      tone:
        annualisedVolatilityPct === null
          ? 'unavailable'
          : annualisedVolatilityPct < 24
            ? 'positive'
            : annualisedVolatilityPct > 36
              ? 'negative'
              : 'neutral',
      statusLabel:
        annualisedVolatilityPct === null
          ? 'Unavailable'
          : annualisedVolatilityPct < 24
            ? 'Controlled Volatility'
            : annualisedVolatilityPct > 36
              ? 'High Volatility'
              : 'Moderate Volatility',
      explanation:
        'Annualised standard deviation of daily adjusted returns captures total price dispersion, while ATR (14) measures average daily high-low trading range for risk sizing.',
    },
    {
      id: 'beta-corr',
      label: 'Beta & Correlation vs NIFTY 50',
      valueText:
        betaVsNifty !== null && correlationVsNifty !== null
          ? `β ${betaVsNifty.toFixed(2)} · r ${correlationVsNifty.toFixed(2)}`
          : 'N/A',
      tone: 'neutral',
      statusLabel:
        betaVsNifty === null
          ? 'Unavailable'
          : betaVsNifty > 1.15
            ? 'High Market Sensitivity'
            : betaVsNifty < 0.85
              ? 'Defensive Sensitivity'
              : 'Market-Aligned',
      explanation:
        'Beta estimates expected percentage move for a 1% move in NIFTY 50; Pearson correlation (r) indicates how tightly daily returns co-move with the Indian benchmark.',
    },
    {
      id: 'sharpe-dd',
      label: 'Sharpe Ratio & Max Drawdown',
      valueText:
        sharpeRatio !== null && maxDrawdownPct !== null
          ? `Sharpe ${sharpeRatio.toFixed(2)} · MDD ${maxDrawdownPct.toFixed(1)}%`
          : 'N/A',
      tone:
        sharpeRatio === null ? 'unavailable' : sharpeRatio >= 0.75 ? 'positive' : sharpeRatio < 0 ? 'negative' : 'neutral',
      statusLabel:
        sharpeRatio === null
          ? 'Unavailable'
          : sharpeRatio >= 1
            ? 'Strong Risk-Adjusted'
            : sharpeRatio >= 0
              ? 'Modest Excess Return'
              : 'Below Risk-Free Rate',
      explanation: `Sharpe compares annualised return above India's ${RISK_FREE_RATE_INDIA_PCT}% risk-free proxy against volatility. Maximum Drawdown records the steepest peak-to-trough decline over the trailing year.`,
    },
    {
      id: 'rs-nifty',
      label: 'Relative Strength vs NIFTY 50',
      valueText: outperformance3M !== null ? `3M ${outperformance3M > 0 ? '+' : ''}${outperformance3M.toFixed(2)}%` : 'N/A',
      tone:
        outperformance3M === null
          ? 'unavailable'
          : outperformance3M > 2
            ? 'positive'
            : outperformance3M < -2
              ? 'negative'
              : 'neutral',
      statusLabel:
        outperformance3M === null
          ? 'Unavailable'
          : outperformance3M > 2
            ? 'Outperforming Benchmark'
            : outperformance3M < -2
              ? 'Lagging Benchmark'
              : 'Inline with Benchmark',
      explanation:
        'Compares adjusted trailing stock returns against NIFTY 50 over the exact same calendar window to isolate stock-specific alpha from broad market drift.',
    },
  ];

  return {
    symbol: instrument.symbol,
    companyName: instrument.companyName,
    exchange: instrument.exchange,
    sector: instrument.sector,
    currency: instrument.currency,
    benchmarkSymbol,
    asOfDate: stockBars[lastIdx].time,
    dataPointsUsed: stockBars.length,
    priceUsedForStats: 'Adj Close (corporate-action adjusted) for returns/risk; split-adjusted OHLC for price bands',
    corporateActionNote,
    dataStatus: 'historical',
    latestPrice: latestClose,

    technicalIndicators: {
      rsi14,
      macd: {
        macd: macdVal,
        signal: macdSignalVal,
        histogram: macdHistVal,
        regime: macdRegime,
      },
      ema: {
        ema20,
        ema50,
        ema200,
      },
      sma: {
        sma20: round(sma20Arr[lastIdx], 2),
        sma50: round(sma50Arr[lastIdx], 2),
        sma100: round(sma100Arr[lastIdx], 2),
        sma200: round(sma200Arr[lastIdx], 2),
      },
      bollingerBands: {
        upper: bbUpper,
        middle: bbMiddle,
        lower: bbLower,
        percentB,
        bandwidthPct,
      },
      atr14,
      atrPercent,
      volume: {
        latestVolume,
        avgVolume20D,
        volumeRatio,
        volumeChangePct,
      },
    },

    statisticalMetrics: {
      dailyReturnPct,
      weeklyReturnPct,
      monthlyReturnPct,
      annualisedVolatilityPct,
      rollingVolatility20DPct,
      betaVsNifty,
      correlationVsNifty,
      sharpeRatio,
      sortinoRatio,
      riskFreeRateAssumptionPct: RISK_FREE_RATE_INDIA_PCT,
      maxDrawdownPct,
      maxDrawdownPeakDate: ddPeakDate,
      maxDrawdownTroughDate: ddTroughDate,
      zScore20D,
      zScore60D,
      linearRegression60D: {
        slopePerDay: reg ? round(reg.slopePerDay, 3) : null,
        annualisedDriftPct: reg ? round(reg.annualisedDriftPct, 2) : null,
        rSquared: reg ? round(reg.rSquared, 3) : null,
        trendLabel: reg ? reg.trendLabel : 'Insufficient history',
      },
      momentum: {
        roc10D,
        roc20D,
        roc60D,
        roc6_1M,
        roc12_1M,
      },
      relativeStrengthVsNifty: {
        outperformance1M,
        outperformance3M,
        outperformance6M,
        outperformance1Y,
        currentRatio: currentRsRatio,
      },
    },

    statisticalScore: {
      score: finalScore,
      orientation,
      supportingFactors,
      cautionFactors,
    },

    explanations,
    series,
    source,
    computedAt: new Date().toISOString(),
  };
}
