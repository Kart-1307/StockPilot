import type { OHLCVBar } from '../../src/types/market.ts';
import type {
  BacktestEquityPoint,
  BacktestResultResponse,
  BacktestStrategyMode,
  BacktestTradeRecord,
  TradingCostAssumptions,
} from '../../src/types/performance.ts';

const INDIA_RISK_FREE_RATE = 0.065; // 6.5% 10Y G-Sec / RBI proxy

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiSeries(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(bars: OHLCVBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const trs: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i += 1) {
    const prevClose = bars[i - 1].close;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose)
    );
    trs.push(tr);
  }
  let atr = trs.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function computeMacdHistogram(values: number[]): Array<number | null> {
  const ema12 = computeEmaSeries(values, 12);
  const ema26 = computeEmaSeries(values, 26);
  const macdLine: number[] = [];
  const macdIdx: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    if (ema12[i] !== null && ema26[i] !== null) {
      macdLine.push((ema12[i] as number) - (ema26[i] as number));
      macdIdx.push(i);
    }
  }
  const signalLine = computeEmaSeries(macdLine, 9);
  const out: Array<number | null> = new Array(values.length).fill(null);
  for (let j = 0; j < macdLine.length; j += 1) {
    if (signalLine[j] !== null) {
      out[macdIdx[j]] = macdLine[j] - (signalLine[j] as number);
    }
  }
  return out;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export interface BacktestRunOptions {
  symbol: string;
  companyName: string;
  sector: string;
  strategyMode: BacktestStrategyMode;
  initialCapitalInr?: number;
  brokeragePct?: number;
  sttPct?: number;
  exchangeAndSebiPct?: number;
  slippagePct?: number;
  stockBars: OHLCVBar[];
  benchmarkBars: OHLCVBar[];
}

const STRATEGY_METADATA: Record<
  BacktestStrategyMode,
  { label: string; rules: string[] }
> = {
  long_term_trend: {
    label: 'Long-Term Institutional Trend & Relative Strength',
    rules: [
      'Entry (next-session open): Adjusted Close > EMA 50 > EMA 200, RSI(14) between 45 and 72, and positive 20D relative strength vs NIFTY 50.',
      'Exit (next-session open): Close breaks below EMA 50 or 12% trailing drawdown from post-entry high.',
      'Strictly causal bar-t signal -> bar-(t+1) open execution with round-trip NSE delivery costs deducted.',
    ],
  },
  swing_momentum: {
    label: 'Swing Momentum + ATR(14) Risk-Managed Setup',
    rules: [
      'Entry (next-session open): Close > EMA 20, MACD histogram > 0, RSI(14) between 50 and 68, and volume >= 1.05× 20D average.',
      'Exit: 2.0× ATR(14) stop-loss, 3.2× ATR(14) profit target, MACD flip negative, or 10-session holding cap.',
      'Strictly causal bar-t signal -> bar-(t+1) open execution with round-trip brokerage, STT, fees, and slippage deducted.',
    ],
  },
  mean_reversion_rsi: {
    label: 'Mean-Reversion Oversold Pullback in Uptrend',
    rules: [
      'Entry (next-session open): Primary trend intact (Close > EMA 200), RSI(14) < 38, and 20D price Z-score < -1.0.',
      'Exit: RSI(14) recovers above 58, 1.8× ATR(14) stop-loss, or 15-session holding cap.',
      'Strictly causal bar-t signal -> bar-(t+1) open execution with round-trip Indian equity trading costs deducted.',
    ],
  },
};

export function runHistoricalBacktest(opts: BacktestRunOptions): BacktestResultResponse {
  const { stockBars, benchmarkBars, strategyMode } = opts;
  if (stockBars.length < 90) {
    throw new Error(
      `Insufficient historical daily OHLCV bars for ${opts.symbol} (${stockBars.length} bars; minimum 90 sessions required).`
    );
  }

  const initialCapital = Math.max(10_000, Math.min(100_000_000, opts.initialCapitalInr ?? 100_000));
  const brokeragePct = Math.max(0, Math.min(1, opts.brokeragePct ?? 0.03));
  const sttPct = Math.max(0, Math.min(1, opts.sttPct ?? 0.1));
  const exchangeAndSebiPct = Math.max(0, Math.min(0.5, opts.exchangeAndSebiPct ?? 0.005));
  const slippagePct = Math.max(0, Math.min(1, opts.slippagePct ?? 0.05));

  const oneWayCostRate = (brokeragePct + sttPct + exchangeAndSebiPct + slippagePct) / 100;
  const roundTripTotalPct = round2((brokeragePct + sttPct + exchangeAndSebiPct + slippagePct) * 2);

  const costs: TradingCostAssumptions = {
    brokeragePct,
    sttPct,
    exchangeAndSebiPct,
    slippagePct,
    roundTripTotalPct,
  };

  // Scale OHLC to adjusted close ratio so corporate actions (splits/bonuses) never cause fake gaps
  const adjBars = stockBars.map((b) => {
    const ratio =
      typeof b.adjClose === 'number' && Number.isFinite(b.adjClose) && b.adjClose > 0 && b.close > 0
        ? b.adjClose / b.close
        : 1;
    return {
      ...b,
      open: b.open * ratio,
      high: b.high * ratio,
      low: b.low * ratio,
      close: b.close * ratio,
    };
  });

  const closes = adjBars.map((b) => b.close);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const ema200 = computeEmaSeries(closes, 200);
  const rsi14 = computeRsiSeries(closes, 14);
  const atr14 = computeAtrSeries(adjBars, 14);
  const macdHist = computeMacdHistogram(closes);

  const benchMap = new Map<string, number>();
  for (const b of benchmarkBars) {
    const c =
      typeof b.adjClose === 'number' && Number.isFinite(b.adjClose) && b.adjClose > 0
        ? b.adjClose
        : b.close;
    benchMap.set(b.time, c);
  }

  // Start simulation once primary indicators are warm (index 60 or 200 if plenty of bars)
  const startIdx = adjBars.length > 260 ? 200 : 60;
  const startPrice = adjBars[startIdx].close;
  const startBenchPrice = benchMap.get(adjBars[startIdx].time) ?? null;

  let cash = initialCapital;
  let grossCapitalTrack = initialCapital;
  let shares = 0;
  let grossShares = 0;
  let inPosition = false;

  let entryIdx = -1;
  let entryPrice = 0;
  let entryDate = '';
  let signalReason = '';
  let peakSinceEntry = 0;
  let stopPrice = 0;
  let targetPrice = Infinity;

  let pendingEntryReason: string | null = null;
  let pendingExitReason: string | null = null;

  const trades: BacktestTradeRecord[] = [];
  const equityCurve: BacktestEquityPoint[] = [];
  const dailyPortfolioReturns: number[] = [];

  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let investedSessions = 0;
  let prevEquity = initialCapital;

  for (let i = startIdx; i < adjBars.length; i += 1) {
    const bar = adjBars[i];
    const execOpen = bar.open > 0 ? bar.open : bar.close;

    // 1. Execute any causal order triggered on prior session's close at today's open
    if (pendingExitReason && inPosition) {
      const grossProceeds = shares * execOpen;
      const netProceeds = grossProceeds * (1 - oneWayCostRate);
      const grossReturnPct = ((execOpen - entryPrice) / entryPrice) * 100;
      const netReturnPct =
        (((execOpen * (1 - oneWayCostRate)) / (entryPrice * (1 + oneWayCostRate))) - 1) * 100;
      const costPct = grossReturnPct - netReturnPct;

      cash = netProceeds;
      grossCapitalTrack = grossShares * execOpen;
      shares = 0;
      grossShares = 0;
      inPosition = false;

      trades.push({
        tradeNo: trades.length + 1,
        entryDate,
        exitDate: bar.time,
        entryPrice: round2(entryPrice),
        exitPrice: round2(execOpen),
        holdingSessions: i - entryIdx,
        signalReason,
        exitReason: pendingExitReason,
        grossReturnPct: round2(grossReturnPct),
        costPct: round2(costPct),
        netReturnPct: round2(netReturnPct),
        equityAfterTradeInr: round2(cash),
      });

      pendingExitReason = null;
    } else if (pendingEntryReason && !inPosition) {
      const effectiveBuyPrice = execOpen * (1 + oneWayCostRate);
      shares = cash / effectiveBuyPrice;
      grossShares = grossCapitalTrack / execOpen;
      cash = 0;
      grossCapitalTrack = 0;
      inPosition = true;
      entryIdx = i;
      entryPrice = execOpen;
      entryDate = bar.time;
      signalReason = pendingEntryReason;
      peakSinceEntry = execOpen;

      const curAtr = atr14[i - 1] ?? execOpen * 0.02;
      if (strategyMode === 'swing_momentum') {
        stopPrice = execOpen - 2.0 * curAtr;
        targetPrice = execOpen + 3.2 * curAtr;
      } else if (strategyMode === 'mean_reversion_rsi') {
        stopPrice = execOpen - 1.8 * curAtr;
        targetPrice = Infinity;
      } else {
        stopPrice = execOpen * 0.88;
        targetPrice = Infinity;
      }

      pendingEntryReason = null;
    }

    if (inPosition) {
      investedSessions += 1;
      if (bar.high > peakSinceEntry) peakSinceEntry = bar.high;
    }

    // 2. Mark-to-market equity at bar close
    const strategyEquity = inPosition ? shares * bar.close : cash;
    if (strategyEquity > peakEquity) peakEquity = strategyEquity;
    const drawdownPct = peakEquity > 0 ? ((strategyEquity - peakEquity) / peakEquity) * 100 : 0;
    if (drawdownPct < maxDrawdownPct) maxDrawdownPct = drawdownPct;

    if (i > startIdx && prevEquity > 0) {
      dailyPortfolioReturns.push((strategyEquity - prevEquity) / prevEquity);
    }
    prevEquity = strategyEquity;

    const buyHoldEquity = (bar.close / startPrice) * initialCapital;
    const bPx = benchMap.get(bar.time);
    const benchmarkEquity =
      startBenchPrice && bPx ? round2((bPx / startBenchPrice) * initialCapital) : null;

    equityCurve.push({
      date: bar.time,
      strategyEquity: round2(strategyEquity),
      benchmarkEquity,
      buyHoldEquity: round2(buyHoldEquity),
      drawdownPct: round2(drawdownPct),
    });

    // 3. Evaluate causal end-of-day signals for execution on NEXT bar open (skip on final bar)
    if (i === adjBars.length - 1) continue;

    const px = bar.close;
    const e20 = ema20[i];
    const e50 = ema50[i];
    const e200 = ema200[i] ?? e50;
    const r14 = rsi14[i];
    const mh = macdHist[i];

    // 20D average volume & Z-score (strictly trailing up to i)
    let volSum = 0;
    let pxSum = 0;
    for (let j = i - 19; j <= i; j += 1) {
      volSum += adjBars[j].volume;
      pxSum += adjBars[j].close;
    }
    const avgVol20 = volSum / 20;
    const mean20 = pxSum / 20;
    let var20 = 0;
    for (let j = i - 19; j <= i; j += 1) {
      var20 += (adjBars[j].close - mean20) ** 2;
    }
    const z20 = Math.sqrt(var20 / 20) > 0 ? (px - mean20) / Math.sqrt(var20 / 20) : 0;

    // 20D relative strength vs NIFTY
    const stockRet20 = closes[i - 20] > 0 ? (px - closes[i - 20]) / closes[i - 20] : 0;
    const bNow = benchMap.get(bar.time);
    const bPrev = benchMap.get(adjBars[i - 20].time);
    const benchRet20 = bNow && bPrev && bPrev > 0 ? (bNow - bPrev) / bPrev : 0;
    const rs20 = stockRet20 - benchRet20;

    if (!inPosition) {
      if (strategyMode === 'long_term_trend') {
        if (
          e50 !== null &&
          e200 !== null &&
          r14 !== null &&
          px > e50 &&
          e50 > e200 &&
          r14 >= 45 &&
          r14 <= 72 &&
          rs20 > 0
        ) {
          pendingEntryReason = `Close > EMA50 > EMA200, RSI ${r14.toFixed(1)}, RS20 +${(rs20 * 100).toFixed(1)}%`;
        }
      } else if (strategyMode === 'swing_momentum') {
        if (
          e20 !== null &&
          mh !== null &&
          r14 !== null &&
          px > e20 &&
          mh > 0 &&
          r14 >= 50 &&
          r14 <= 68 &&
          (avgVol20 === 0 || bar.volume >= avgVol20 * 1.05)
        ) {
          pendingEntryReason = `Close > EMA20, MACD+ (${mh.toFixed(2)}), RSI ${r14.toFixed(1)}, Vol ${(bar.volume / Math.max(1, avgVol20)).toFixed(2)}x`;
        }
      } else {
        // mean_reversion_rsi
        if (e200 !== null && r14 !== null && px > e200 && r14 < 38 && z20 < -1.0) {
          pendingEntryReason = `Uptrend Pullback (Close > EMA200), RSI ${r14.toFixed(1)}, Z-Score ${z20.toFixed(2)}`;
        }
      }
    } else {
      const sessionsHeld = i - entryIdx;
      if (strategyMode === 'long_term_trend') {
        const trailingStop = peakSinceEntry * 0.88;
        if (px <= trailingStop) {
          pendingExitReason = '12% trailing drawdown stop triggered';
        } else if (e50 !== null && px < e50) {
          pendingExitReason = 'Close broke below EMA 50 trend support';
        }
      } else if (strategyMode === 'swing_momentum') {
        if (px <= stopPrice) {
          pendingExitReason = '2.0x ATR(14) stop-loss hit';
        } else if (px >= targetPrice) {
          pendingExitReason = '3.2x ATR(14) profit target achieved';
        } else if (mh !== null && mh < 0 && sessionsHeld >= 2) {
          pendingExitReason = 'MACD momentum flipped negative';
        } else if (sessionsHeld >= 10) {
          pendingExitReason = '10-session swing holding cap reached';
        }
      } else {
        if (px <= stopPrice) {
          pendingExitReason = '1.8x ATR(14) downside stop hit';
        } else if (r14 !== null && r14 >= 58) {
          pendingExitReason = `Mean-reversion target hit (RSI ${r14.toFixed(1)})`;
        } else if (sessionsHeld >= 15) {
          pendingExitReason = '15-session holding cap reached';
        }
      }
    }
  }

  // Close open position at final close for clean valuation summary (marked as Open MTM)
  const finalBar = adjBars[adjBars.length - 1];
  const finalEquity = inPosition ? shares * finalBar.close : cash;
  const finalGrossEquity = inPosition ? grossShares * finalBar.close : grossCapitalTrack;

  const totalNetReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const totalGrossReturnPct = ((finalGrossEquity - initialCapital) / initialCapital) * 100;
  const totalCostDragPct = Math.max(0, totalGrossReturnPct - totalNetReturnPct);

  const sessions = adjBars.length - startIdx;
  const years = sessions / 252;
  const cagrPct =
    years >= 0.25 && finalEquity > 0
      ? (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100
      : null;

  const buyHoldReturnPct = ((finalBar.close - startPrice) / startPrice) * 100;
  const endBenchPrice = benchMap.get(finalBar.time) ?? null;
  const benchmarkReturnPct =
    startBenchPrice && endBenchPrice
      ? ((endBenchPrice - startBenchPrice) / startBenchPrice) * 100
      : null;
  const alphaVsNiftyPct =
    benchmarkReturnPct !== null ? totalNetReturnPct - benchmarkReturnPct : null;

  // Annualized Sharpe & Sortino
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (dailyPortfolioReturns.length >= 20) {
    const meanDaily =
      dailyPortfolioReturns.reduce((a, b) => a + b, 0) / dailyPortfolioReturns.length;
    const dailyRf = INDIA_RISK_FREE_RATE / 252;
    const variance =
      dailyPortfolioReturns.reduce((a, r) => a + (r - meanDaily) ** 2, 0) /
      dailyPortfolioReturns.length;
    const stdDaily = Math.sqrt(variance);
    if (stdDaily > 1e-8) {
      sharpeRatio = ((meanDaily - dailyRf) / stdDaily) * Math.sqrt(252);
    }
    const downside = dailyPortfolioReturns.filter((r) => r < dailyRf);
    if (downside.length > 0) {
      const downVar =
        downside.reduce((a, r) => a + (r - dailyRf) ** 2, 0) / dailyPortfolioReturns.length;
      const downStd = Math.sqrt(downVar);
      if (downStd > 1e-8) {
        sortinoRatio = ((meanDaily - dailyRf) / downStd) * Math.sqrt(252);
      }
    }
  }

  const wins = trades.filter((t) => t.netReturnPct > 0);
  const losses = trades.filter((t) => t.netReturnPct <= 0);
  const grossWinSum = wins.reduce((a, t) => a + t.netReturnPct, 0);
  const grossLossSum = Math.abs(losses.reduce((a, t) => a + t.netReturnPct, 0));
  const profitFactor =
    grossLossSum > 0 ? grossWinSum / grossLossSum : grossWinSum > 0 ? 9.99 : null;

  const avgHoldingSessions =
    trades.length > 0
      ? trades.reduce((a, t) => a + t.holdingSessions, 0) / trades.length
      : 0;

  const meta = STRATEGY_METADATA[strategyMode];

  return {
    symbol: opts.symbol,
    shortSymbol: opts.symbol.replace(/\.(NS|BO)$/i, ''),
    companyName: opts.companyName,
    sector: opts.sector,
    benchmarkSymbol: '^NSEI',
    strategyMode,
    strategyLabel: meta.label,
    strategyRules: meta.rules,
    startDate: adjBars[startIdx].time,
    endDate: finalBar.time,
    tradingSessions: sessions,
    initialCapitalInr: initialCapital,
    finalEquityInr: round2(finalEquity),
    costs,
    metrics: {
      totalNetReturnPct: round2(totalNetReturnPct),
      totalGrossReturnPct: round2(totalGrossReturnPct),
      totalCostDragPct: round2(totalCostDragPct),
      cagrPct: cagrPct !== null ? round2(cagrPct) : null,
      benchmarkReturnPct: benchmarkReturnPct !== null ? round2(benchmarkReturnPct) : null,
      buyHoldReturnPct: round2(buyHoldReturnPct),
      alphaVsNiftyPct: alphaVsNiftyPct !== null ? round2(alphaVsNiftyPct) : null,
      sharpeRatio: sharpeRatio !== null ? round2(sharpeRatio) : null,
      sortinoRatio: sortinoRatio !== null ? round2(sortinoRatio) : null,
      maxDrawdownPct: round2(maxDrawdownPct),
      profitFactor: profitFactor !== null ? round2(profitFactor) : null,
      totalTrades: trades.length,
      winCount: wins.length,
      lossCount: losses.length,
      winRatePct: trades.length > 0 ? round2((wins.length / trades.length) * 100) : null,
      avgWinPct: wins.length > 0 ? round2(grossWinSum / wins.length) : null,
      avgLossPct: losses.length > 0 ? round2(-grossLossSum / losses.length) : null,
      avgHoldingSessions: round2(avgHoldingSessions),
      exposurePct: round2((investedSessions / Math.max(1, sessions)) * 100),
    },
    equityCurve,
    trades,
    disclaimer:
      'Hypothetical historical backtest on corporate-action-adjusted EOD OHLCV bars with modeled Indian equity brokerage, STT, exchange/SEBI fees, and slippage. Past backtest performance does not guarantee future returns and is strictly for personal research.',
    computedAt: new Date().toISOString(),
  };
}
