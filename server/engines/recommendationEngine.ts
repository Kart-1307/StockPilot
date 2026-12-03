import type {
  AdvisoryHorizon,
  PillarBreakdown,
  RecommendationSignal,
  StockRecommendationReport,
  SwingSetupEstimates,
} from '../../src/types/advisor.ts';
import type {
  FundamentalAnalysisResponse,
  TechnicalAnalysisResponse,
} from '../../src/types/analysis.ts';
import type { GlobalEventsResponse, NewsFeedResponse } from '../../src/types/intelligence.ts';
import type { OHLCVBar } from '../../src/types/market.ts';
import { runWalkForwardML } from './mlPredictionEngine.ts';

function round(val: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function mapStockSectorToMacroRow(
  stockSector: string,
  symbol: string,
  globalEvents: GlobalEventsResponse | null
) {
  if (!globalEvents) return null;
  const s = stockSector.toLowerCase();
  const sym = symbol.toUpperCase();

  let targetName = '';
  if (sym.includes('INDIGO') || sym.includes('ASIANPAINT')) {
    targetName = 'Aviation & Paints (Oil-Sensitive)';
  } else if (s.includes('tech') || s.includes('it')) {
    targetName = 'Information Technology';
  } else if (s.includes('bank') || s.includes('financ')) {
    targetName = 'Banking & Finance';
  } else if (s.includes('energy') || s.includes('oil') || s.includes('utilit')) {
    targetName = 'Energy (Upstream & Integrated)';
  } else if (s.includes('pharma') || s.includes('health')) {
    targetName = 'Pharmaceuticals';
  } else if (s.includes('auto')) {
    targetName = 'Automobile';
  } else if (s.includes('consumer') || s.includes('fmcg') || s.includes('staple')) {
    targetName = 'Consumer & FMCG';
  } else if (s.includes('infra') || s.includes('industr') || s.includes('defence')) {
    targetName = 'Infrastructure & Defence';
  }

  if (targetName) {
    const exact = globalEvents.sectorImpacts.find((row) => row.sector === targetName);
    if (exact) return exact;
  }
  return null;
}

function computeBenchmarkEma200Bearish(benchmarkBars: OHLCVBar[]): boolean {
  if (benchmarkBars.length < 60) return false;
  const closes = benchmarkBars.map((b) => (b.adjClose && b.adjClose > 0 ? b.adjClose : b.close));
  const period = Math.min(200, closes.length >= 200 ? 200 : 50);
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i += 1) {
    ema = closes[i] * k + ema * (1 - k);
  }
  const latest = closes[closes.length - 1];
  return Number.isFinite(latest) && Number.isFinite(ema) && latest < ema;
}

function isElevatedMarketVolatility(
  annualisedVolPct: number | null,
  globalEvents: GlobalEventsResponse | null
): boolean {
  if (annualisedVolPct !== null && annualisedVolPct > 32) return true;
  if (!globalEvents) return false;
  return globalEvents.regimeSignals.some(
    (r) =>
      (r.symbol.includes('VIX') || r.indicator.toLowerCase().includes('vix')) &&
      r.regime === 'elevated_risk'
  );
}

function computeNewsPillarScore(
  symbol: string,
  sector: string,
  newsFeed: NewsFeedResponse | null,
  volElevated = false
): { score: number | null; avgSentiment: number | null; articleCount: number; summary: string } {
  if (!newsFeed) {
    return {
      score: null,
      avgSentiment: null,
      articleCount: 0,
      summary: 'Live financial news feed unavailable for this run.',
    };
  }

  const upperSym = symbol.toUpperCase();
  const symbolArticles = newsFeed.articles.filter((a) =>
    a.relatedSymbols.some((rs) => rs.toUpperCase() === upperSym)
  );

  const dampWeight = volElevated ? 0.7 : 1.0;
  const dampNote = volElevated ? ' [vol-damped]' : '';

  if (symbolArticles.length >= 2) {
    const nowMs = Date.now();
    let wSum = 0;
    let wTot = 0;
    let postCloseHits = 0;
    for (const a of symbolArticles) {
      let ageHours = 24;
      if (a.publishedAt) {
        const ts = Date.parse(a.publishedAt);
        if (Number.isFinite(ts)) {
          ageHours = Math.max(0, (nowMs - ts) / 3_600_000);
          const d = new Date(ts);
          if (d.getUTCHours() >= 10) postCloseHits += 1;
        }
      }
      const w =
        Math.exp(-ageHours / 48) *
        (1 + Math.log1p(Math.max(0, a.duplicateCount - 1))) *
        Math.max(0.25, a.confidence);
      wSum += a.sentimentScore * w;
      wTot += w;
    }
    const avg = wTot > 0 ? wSum / wTot : 0;
    const rawScore = (avg + 1) * 50;
    const score = Math.round(Math.max(0, Math.min(100, 50 + (rawScore - 50) * dampWeight)));
    const postCloseTag = postCloseHits > 0 ? ` · ${postCloseHits} post-close IST` : '';
    return {
      score,
      avgSentiment: round(avg, 2),
      articleCount: symbolArticles.length,
      summary: `${symbolArticles.length} stock-specific stories (48h decay avg ${avg >= 0 ? '+' : ''}${avg.toFixed(2)}${postCloseTag}${dampNote}).`,
    };
  }

  // Match sector sentiment if stock-specific stories are sparse
  const secLower = sector.toLowerCase();
  const matchingSector = newsFeed.sectorSentiment.find(
    (s) =>
      s.sector.toLowerCase() === secLower ||
      (secLower.includes('tech') && s.sector.toLowerCase().includes('tech')) ||
      (secLower.includes('bank') && s.sector.toLowerCase().includes('bank')) ||
      (secLower.includes('energy') && s.sector.toLowerCase().includes('energy')) ||
      (secLower.includes('pharma') && s.sector.toLowerCase().includes('pharma')) ||
      (secLower.includes('auto') && s.sector.toLowerCase().includes('auto')) ||
      (secLower.includes('consumer') && s.sector.toLowerCase().includes('consumer')) ||
      (secLower.includes('infra') && s.sector.toLowerCase().includes('infra'))
  );

  if (matchingSector) {
    const rawScore = (matchingSector.avgScore + 1) * 50;
    const score = Math.round(Math.max(0, Math.min(100, 50 + (rawScore - 50) * dampWeight)));
    return {
      score,
      avgSentiment: matchingSector.avgScore,
      articleCount: matchingSector.articleCount,
      summary: `${matchingSector.sector} news tone ${matchingSector.avgScore >= 0 ? '+' : ''}${matchingSector.avgScore.toFixed(2)} across ${matchingSector.articleCount} articles${dampNote}.`,
    };
  }

  // Broad market fallback
  const broad = newsFeed.summary.netSentimentScore;
  const rawScore = (broad + 1) * 50;
  const score = Math.round(Math.max(0, Math.min(100, 50 + (rawScore - 50) * dampWeight)));
  return {
    score,
    avgSentiment: broad,
    articleCount: newsFeed.deduplicatedCount,
    summary: `Broad Indian market news tone ${broad >= 0 ? '+' : ''}${broad.toFixed(2)} (${newsFeed.deduplicatedCount} articles; limited stock-specific headlines${dampNote}).`,
  };
}

function addTradingDaysISO(days: number): string {
  const d = new Date();
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) added += 1;
  }
  return d.toISOString().slice(0, 10);
}

function buildSwingSetupEstimates(
  signal: RecommendationSignal,
  price: number | null,
  technical: TechnicalAnalysisResponse,
  stockBars: OHLCVBar[]
): SwingSetupEstimates {
  const atr = technical.technicalIndicators.atr14;
  const atrPct = technical.technicalIndicators.atrPercent;
  const validUntilDate = addTradingDaysISO(5);

  const recent20 = stockBars.slice(-20);
  const supportEst =
    recent20.length > 0 ? round(Math.min(...recent20.map((b) => b.low)), 2) : null;
  const resistanceEst =
    recent20.length > 0 ? round(Math.max(...recent20.map((b) => b.high)), 2) : null;

  const disclaimer =
    'All entry zones, stop-loss levels, and target scenarios are strictly historical ATR/swing-range statistical estimates for educational research — never automated trade execution or guaranteed prices.';

  if (
    price === null ||
    atr === null ||
    atr <= 0 ||
    signal === 'HOLD' ||
    signal === 'NO SIGNAL'
  ) {
    return {
      available: false,
      direction: 'none',
      entryZoneLow: null,
      entryZoneHigh: null,
      stopLoss: null,
      target1: null,
      target2: null,
      riskRewardRatio: null,
      atr14: atr,
      atrPercent: atrPct,
      supportEstimate: supportEst,
      resistanceEstimate: resistanceEst,
      validUntilDate,
      invalidationRules: [
        'No directional swing setup issued while signal is HOLD or NO SIGNAL.',
        'Await clear trend alignment above/below EMA 20 & EMA 50 with confirming volume.',
      ],
      estimateDisclaimer: disclaimer,
    };
  }

  const isLong = signal === 'BUY' || signal === 'STRONG BUY';
  const entryLow = round(price - 0.35 * atr, 2);
  const entryHigh = round(price + 0.25 * atr, 2);

  if (isLong) {
    const rawStop = price - 1.5 * atr;
    const stopLoss = round(
      supportEst !== null && supportEst < price && price - supportEst <= 2.4 * atr
        ? Math.min(rawStop, supportEst * 0.995)
        : rawStop,
      2
    );
    const risk = Math.max(price - stopLoss, 0.5 * atr);
    const rawTarget1 = round(price + 1.6 * risk, 2);
    // Resistance-aware T1 capping when 20D resistance overhead sits cleanly above price
    const target1 =
      resistanceEst !== null &&
      resistanceEst > price + 0.6 * atr &&
      rawTarget1 > resistanceEst * 1.03
        ? round(resistanceEst, 2)
        : rawTarget1;
    const target2 = round(Math.max(target1 + 0.6 * atr, price + 2.5 * risk), 2);
    const rr = round((target1 - price) / risk, 2);
    const stopPct = Math.max(0.5, (risk / price) * 100);
    const allocPct = Math.min(25, round((1.0 / stopPct) * 100, 1));

    return {
      available: true,
      direction: 'long',
      entryZoneLow: entryLow,
      entryZoneHigh: entryHigh,
      stopLoss,
      target1,
      target2,
      riskRewardRatio: rr,
      atr14: atr,
      atrPercent: atrPct,
      supportEstimate: supportEst,
      resistanceEstimate: resistanceEst,
      validUntilDate,
      invalidationRules: [
        `Daily closing price below estimated stop-loss level of ₹${stopLoss.toFixed(2)}.`,
        'Breakdown below 20D EMA accompanied by >1.4x average volume distribution.',
        `1%-Risk Sizing Guide: ₹${risk.toFixed(2)} stop distance (${stopPct.toFixed(1)}%) implies ~${allocPct}% max portfolio weight per 1% capital risk.`,
      ],
      estimateDisclaimer: disclaimer,
    };
  }

  // Bearish / Avoid / Short-horizon cautionary setup
  const rawStop = price + 1.5 * atr;
  const stopLoss = round(
    resistanceEst !== null && resistanceEst > price && resistanceEst - price <= 2.4 * atr
      ? Math.max(rawStop, resistanceEst * 1.005)
      : rawStop,
    2
  );
  const risk = Math.max(stopLoss - price, 0.5 * atr);
  const rawTarget1 = round(Math.max(1, price - 1.6 * risk), 2);
  const target1 =
    supportEst !== null &&
    supportEst < price - 0.6 * atr &&
    rawTarget1 < supportEst * 0.97
      ? round(supportEst, 2)
      : rawTarget1;
  const target2 = round(Math.max(1, Math.min(target1 - 0.6 * atr, price - 2.5 * risk)), 2);
  const rr = round((price - target1) / risk, 2);
  const stopPct = Math.max(0.5, (risk / price) * 100);
  const allocPct = Math.min(25, round((1.0 / stopPct) * 100, 1));

  return {
    available: true,
    direction: 'short',
    entryZoneLow: round(price - 0.25 * atr, 2),
    entryZoneHigh: round(price + 0.35 * atr, 2),
    stopLoss,
    target1,
    target2,
    riskRewardRatio: rr,
    atr14: atr,
    atrPercent: atrPct,
    supportEstimate: supportEst,
    resistanceEstimate: resistanceEst,
    validUntilDate,
    invalidationRules: [
      `Daily closing price reclaiming above estimated resistance/stop of ₹${stopLoss.toFixed(2)}.`,
      'Bullish MACD crossover with price closing back above 50D EMA.',
      `1%-Risk Sizing Guide: ₹${risk.toFixed(2)} stop distance (${stopPct.toFixed(1)}%) implies ~${allocPct}% max portfolio weight per 1% capital risk.`,
    ],
    estimateDisclaimer: disclaimer,
  };
}

export function buildStockRecommendation(params: {
  horizon: AdvisoryHorizon;
  technical: TechnicalAnalysisResponse;
  fundamental: FundamentalAnalysisResponse;
  stockBars: OHLCVBar[];
  benchmarkBars: OHLCVBar[];
  globalEvents: GlobalEventsResponse | null;
  newsFeed: NewsFeedResponse | null;
  changePercent: number | null;
  industry: string;
}): StockRecommendationReport {
  const {
    horizon,
    technical,
    fundamental,
    stockBars,
    benchmarkBars,
    globalEvents,
    newsFeed,
    changePercent,
    industry,
  } = params;

  const isLongTerm = horizon === 'long_term';
  const weights = isLongTerm
    ? { statistical: 20, fundamental: 45, macro: 20, sentiment: 15 }
    : { statistical: 50, fundamental: 15, macro: 15, sentiment: 20 };

  // 1. Statistical & Technical Pillar
  const statScore = technical.statisticalScore.score;
  const rsi14 = technical.technicalIndicators.rsi14;
  const ema = technical.technicalIndicators.ema;
  const px = technical.latestPrice;
  const emaTrend =
    px !== null && ema.ema50 !== null && ema.ema200 !== null
      ? px > ema.ema50 && ema.ema50 > ema.ema200
        ? 'Bullish Alignment (Above EMA 50/200)'
        : px < ema.ema50 && ema.ema50 < ema.ema200
          ? 'Bearish Alignment (Below EMA 50/200)'
          : px > ema.ema200
            ? 'Above EMA 200 (Mixed Medium-Term)'
            : 'Below EMA 200 (Mixed)'
      : 'Insufficient EMA History';

  // 2. Fundamental Pillar
  const fundScore = fundamental.researchScore.overallScore;
  const fundCoverage = fundamental.researchScore.dataCoveragePct;

  // 3. Global Macro & Sector Impact Pillar (uses decoupled pureMacroScore so News Sentiment is never double-counted)
  const sectorMacro = mapStockSectorToMacroRow(technical.sector, technical.symbol, globalEvents);
  const rawMacroMetric = sectorMacro ? (sectorMacro.pureMacroScore ?? sectorMacro.netScore) : null;
  const macroScore =
    rawMacroMetric !== null
      ? Math.round(Math.max(0, Math.min(100, (rawMacroMetric + 100) / 2)))
      : globalEvents
        ? globalEvents.overallMacroTone === 'Constructive'
          ? 62
          : globalEvents.overallMacroTone === 'Risk-Off / Pressured'
            ? 38
            : 50
        : null;

  // 4. Financial News Sentiment Pillar (48h time decay + volatility-regime damping)
  const volElevated = isElevatedMarketVolatility(
    technical.statisticalMetrics.annualisedVolatilityPct,
    globalEvents
  );
  const newsPillar = computeNewsPillarScore(
    technical.symbol,
    technical.sector,
    newsFeed,
    volElevated
  );

  // 5. Walk-Forward Machine Learning Probability Model
  const mlPrediction = runWalkForwardML(
    stockBars,
    benchmarkBars,
    isLongTerm ? 20 : 5,
    isLongTerm ? 1.5 : 0.5
  );

  const pillars: PillarBreakdown[] = [
    {
      key: 'statistical',
      label: 'Statistical & Technical',
      weightPct: weights.statistical,
      score: statScore,
      status:
        statScore === null
          ? 'unavailable'
          : statScore >= 60
            ? 'favorable'
            : statScore <= 42
              ? 'unfavorable'
              : 'neutral',
      summary:
        statScore !== null
          ? `${technical.statisticalScore.orientation} (${statScore}/100) · ${emaTrend} · RSI ${rsi14?.toFixed(1) ?? 'N/A'}.`
          : `Insufficient historical price bars to compute statistical score · ${emaTrend}.`,
    },
    {
      key: 'fundamental',
      label: 'Fundamentals & Valuation',
      weightPct: weights.fundamental,
      score: fundScore,
      status:
        fundScore === null
          ? 'unavailable'
          : fundScore >= 65
            ? 'favorable'
            : fundScore <= 44
              ? 'unfavorable'
              : 'neutral',
      summary:
        fundScore !== null
          ? `${fundamental.researchScore.ratingLabel} (${fundScore}/100, ${fundCoverage}% filing coverage · ${fundamental.sectorProfile}).`
          : 'Corporate financial filings unavailable for scoring.',
    },
    {
      key: 'macro',
      label: 'Global Macro & Sector Impact',
      weightPct: weights.macro,
      score: macroScore,
      status:
        macroScore === null
          ? 'unavailable'
          : macroScore >= 58
            ? 'favorable'
            : macroScore <= 42
              ? 'unfavorable'
              : 'neutral',
      summary: sectorMacro
        ? `${sectorMacro.sector}: ${sectorMacro.impact.toUpperCase()} (${sectorMacro.netScore > 0 ? '+' : ''}${sectorMacro.netScore}) — ${sectorMacro.macroDrivers[0]}.`
        : globalEvents
          ? `Broad India macro regime: ${globalEvents.overallMacroTone}.`
          : 'Global macro engine data pending.',
    },
    {
      key: 'sentiment',
      label: 'Financial News Sentiment',
      weightPct: weights.sentiment,
      score: newsPillar.score,
      status:
        newsPillar.score === null
          ? 'unavailable'
          : newsPillar.score >= 58
            ? 'favorable'
            : newsPillar.score <= 42
              ? 'unfavorable'
              : 'neutral',
      summary: newsPillar.summary,
    },
  ];

  // Weighted composite across available pillars (re-normalized honestly when a pillar is unavailable)
  let weightSum = 0;
  let scoreAcc = 0;
  for (const p of pillars) {
    if (p.score !== null) {
      weightSum += p.weightPct;
      scoreAcc += p.score * p.weightPct;
    }
  }
  const baseComposite = weightSum > 0 ? scoreAcc / weightSum : 50;

  // Blend Walk-Forward ML probability only when it passes out-of-sample calibration gate
  const mlScore = mlPrediction ? mlPrediction.probPositive * 100 : null;
  const mlBlendWeight = mlPrediction?.passesQualityGate ? (isLongTerm ? 0.14 : 0.2) : 0;
  const compositeScore = Math.round(
    mlScore !== null && mlBlendWeight > 0
      ? baseComposite * (1 - mlBlendWeight) + mlScore * mlBlendWeight
      : baseComposite
  );

  // Detect sharp cross-pillar conflict & data sufficiency issues
  const pillarScores = pillars.filter((p) => p.score !== null).map((p) => p.score as number);
  const spread =
    pillarScores.length >= 2 ? Math.max(...pillarScores) - Math.min(...pillarScores) : 0;
  const fundVsStatConflict =
    fundScore !== null &&
    statScore !== null &&
    ((fundScore >= 72 && statScore <= 35) || (fundScore <= 38 && statScore >= 72));
  const conflictDetected = spread >= 48 || fundVsStatConflict;
  const conflictReason = fundVsStatConflict
    ? `Sharp divergence between Fundamentals (${fundScore}/100) and Technical/Statistical momentum (${statScore}/100).`
    : spread >= 48
      ? `Wide cross-pillar dispersion (${spread}-point spread across technical, fundamental, macro, and news pillars).`
      : null;

  const dataFreshnessStatus: StockRecommendationReport['dataFreshnessStatus'] =
    technical.dataPointsUsed < 60
      ? 'insufficient_data'
      : fundScore === null || fundCoverage < 50
        ? 'partial_data'
        : 'verified_eod';

  // Calibrated Confidence Score (penalized by missing data, conflict, or noisy ML Brier score)
  let confidence = 68;
  confidence += Math.min(18, Math.abs(compositeScore - 50) * 0.65);
  if (fundCoverage < 70) confidence -= 10;
  if (fundScore === null) confidence -= 18;
  if (conflictDetected) confidence -= 16;
  if (mlPrediction && !mlPrediction.passesQualityGate) confidence -= 8;
  if (technical.dataPointsUsed < 120) confidence -= 15;
  const confidencePct = Math.round(Math.max(25, Math.min(92, confidence)));

  // Market-Regime Gating (^NSEI < EMA200 or elevated VIX/volatility tightens bullish thresholds)
  const benchmarkBearish = computeBenchmarkEma200Bearish(benchmarkBars);
  const regimeTightened = benchmarkBearish || volElevated;
  const buyThreshold = regimeTightened ? 64 : 60;
  const strongBuyConfMin = regimeTightened ? 74 : 66;

  // Evidence-based Signal Determination (strict NO SIGNAL gate when data insufficient or severely conflicted)
  let signal: RecommendationSignal = 'HOLD';
  if (
    dataFreshnessStatus === 'insufficient_data' ||
    (isLongTerm && fundScore === null) ||
    (conflictDetected && compositeScore >= 44 && compositeScore <= 58 && confidencePct < 52)
  ) {
    signal = 'NO SIGNAL';
  } else if (
    !(benchmarkBearish && volElevated) &&
    compositeScore >= 74 &&
    confidencePct >= strongBuyConfMin &&
    !conflictDetected
  ) {
    signal = 'STRONG BUY';
  } else if (compositeScore >= buyThreshold && confidencePct >= 52) {
    signal = 'BUY';
  } else if (compositeScore <= 28 && confidencePct >= 66 && !conflictDetected) {
    signal = 'STRONG SELL';
  } else if (compositeScore <= 41 && confidencePct >= 52) {
    signal = 'SELL';
  } else {
    signal = 'HOLD';
  }

  // Build transparent supporting evidence & risk factors strictly from verified data
  const supportingEvidence: string[] = [];
  const riskFactors: string[] = [];

  for (const f of technical.statisticalScore.supportingFactors.slice(0, 2)) {
    supportingEvidence.push(`[Technical] ${f}`);
  }
  for (const f of fundamental.researchScore.strengths.slice(0, 2)) {
    supportingEvidence.push(`[Fundamental] ${f}`);
  }
  if (sectorMacro && sectorMacro.impact === 'tailwind') {
    supportingEvidence.push(`[Macro] ${sectorMacro.rationale}`);
  }
  if (newsPillar.avgSentiment !== null && newsPillar.avgSentiment >= 0.15) {
    supportingEvidence.push(`[News] ${newsPillar.summary}`);
  }
  if (mlPrediction && mlPrediction.passesQualityGate && mlPrediction.probPositive >= 0.56) {
    supportingEvidence.push(
      `[Walk-Forward ML] ${Math.round(mlPrediction.probPositive * 100)}% probability of >+${mlPrediction.targetThresholdPct}% ${mlPrediction.horizonDays}D return (OOS Acc ${mlPrediction.validation.outOfSampleAccuracyPct}%, Brier ${mlPrediction.validation.brierScore}).`
    );
  }

  for (const c of technical.statisticalScore.cautionFactors.slice(0, 2)) {
    riskFactors.push(`[Technical] ${c}`);
  }
  for (const w of fundamental.researchScore.watchouts.slice(0, 2)) {
    riskFactors.push(`[Fundamental] ${w}`);
  }
  if (sectorMacro && sectorMacro.impact === 'headwind') {
    riskFactors.push(`[Macro] ${sectorMacro.rationale}`);
  }
  if (newsPillar.avgSentiment !== null && newsPillar.avgSentiment <= -0.15) {
    riskFactors.push(`[News] ${newsPillar.summary}`);
  }
  if (conflictReason) {
    riskFactors.push(`[Cross-Pillar Conflict] ${conflictReason}`);
  }
  if (mlPrediction && mlPrediction.probNegative >= 0.56) {
    riskFactors.push(
      `[Walk-Forward ML] ${Math.round(mlPrediction.probNegative * 100)}% model probability of lagging the +${mlPrediction.targetThresholdPct}% ${mlPrediction.horizonDays}D hurdle.`
    );
  }

  if (supportingEvidence.length === 0) {
    supportingEvidence.push('No decisive positive quantitative or fundamental catalysts detected at current prices.');
  }
  if (riskFactors.length === 0) {
    riskFactors.push('Monitor quarterly earnings disclosures, RBI/Fed policy shifts, and broad NIFTY 50 volatility.');
  }

  const swingSetup = !isLongTerm
    ? buildSwingSetupEstimates(signal, px, technical, stockBars)
    : null;

  const invalidationConditions = isLongTerm
    ? [
        'Material deterioration in quarterly revenue growth, operating margins, or ROE/ROCE below sector benchmark.',
        technical.technicalIndicators.ema.ema200 !== null
          ? `Sustained weekly breakdown below long-term EMA 200 (₹${technical.technicalIndicators.ema.ema200.toFixed(2)}) with heavy volume.`
          : 'Sustained structural breakdown below major long-term moving averages.',
        'Adverse regulatory, governance, or macro policy shock affecting sector earnings visibility.',
      ]
    : (swingSetup?.invalidationRules ?? []);

  const findFundMetric = (key: string) =>
    fundamental.metrics.find((m) => m.key === key)?.value ?? null;

  return {
    symbol: technical.symbol,
    shortSymbol: technical.symbol.replace(/\.(NS|BO)$/i, ''),
    companyName: technical.companyName,
    exchange: technical.exchange === 'BSE' ? 'BSE' : 'NSE',
    sector: technical.sector,
    industry,
    horizon,
    horizonLabel: isLongTerm ? 'Long-Term (1M / 3M / 6M)' : 'Swing Trading (1D / 5D / 10D)',
    price: px,
    changePercent,
    asOfDate: technical.asOfDate,
    signal,
    compositeScore,
    confidencePct,
    conflictDetected,
    conflictReason,
    pillars,
    mlPrediction,
    supportingEvidence,
    riskFactors,
    invalidationConditions,
    swingSetup,
    keyMetricsSnapshot: {
      rsi14,
      emaTrend,
      rs3MVsNifty: technical.statisticalMetrics.relativeStrengthVsNifty.outperformance3M,
      annualisedVolPct: technical.statisticalMetrics.annualisedVolatilityPct,
      peRatio: findFundMetric('peRatio'),
      roePct: findFundMetric('roe'),
      revenueGrowthPct: findFundMetric('revenueGrowth'),
      fundamentalRating: fundamental.researchScore.ratingLabel,
      sectorMacroImpact: sectorMacro ? `${sectorMacro.impact} (${sectorMacro.netScore > 0 ? '+' : ''}${sectorMacro.netScore})` : 'Neutral',
      newsSentimentAvg: newsPillar.avgSentiment,
    },
    dataFreshnessStatus,
    generatedAt: new Date().toISOString(),
  };
}
