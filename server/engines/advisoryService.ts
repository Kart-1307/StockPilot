import type {
  AdvisorAskResponse,
  AdvisorNarrativeResponse,
  AdvisoryHorizon,
  RecommendationSignal,
  ScreenerResponse,
  StockRecommendationReport,
} from '../../src/types/advisor.ts';
import type { GlobalEventsResponse, NewsFeedResponse } from '../../src/types/intelligence.ts';
import type { MarketDataProvider } from '../providers/marketDataProvider.ts';
import { CURATED_INDIAN_STOCKS, DEFAULT_DASHBOARD_WATCH_SYMBOLS } from '../providers/nseUniverse.ts';
import {
  answerStockResearchQuestion,
  generateAdvisorNarrative,
} from '../services/aiService.ts';
import { buildGlobalEventIntelligence } from './globalEventEngine.ts';
import { recordRecommendationBatch, recordRecommendationToLedger } from './ledgerStore.ts';
import { getFinancialNewsSentiment } from './newsSentimentEngine.ts';
import { buildStockRecommendation } from './recommendationEngine.ts';
import { BoundedTtlCache } from '../utils/cache.ts';

const ADVISORY_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ADVISORY_CACHE = new BoundedTtlCache<unknown>(ADVISORY_TTL_MS, 300);

export function clearAdvisoryCache(): void {
  ADVISORY_CACHE.clear();
}

async function getSharedMacroContext(
  provider: MarketDataProvider,
  forceRefresh = false
): Promise<{ globalEvents: GlobalEventsResponse | null; newsFeed: NewsFeedResponse | null }> {
  const cacheKey = 'advisory:macroContext';
  return ADVISORY_CACHE.getOrLoad(
    cacheKey,
    async () => {
      try {
        const [globalMarkets, indianMarkets, newsFeed] = await Promise.all([
          provider.getGlobalMarkets(forceRefresh),
          provider.getIndianMarkets(forceRefresh).catch(() => null),
          getFinancialNewsSentiment({ forceRefresh }).catch(() => null),
        ]);
        const globalEvents = newsFeed
          ? buildGlobalEventIntelligence(globalMarkets, indianMarkets, newsFeed)
          : null;
        return { globalEvents, newsFeed };
      } catch {
        return { globalEvents: null, newsFeed: null };
      }
    },
    {
      forceRefresh,
      ttlMs: ADVISORY_TTL_MS,
      shouldCache: (v) => Boolean(v.newsFeed || v.globalEvents),
    }
  );
}

export async function getSymbolRecommendation(
  provider: MarketDataProvider,
  symbol: string,
  horizon: AdvisoryHorizon = 'long_term',
  forceRefresh = false
): Promise<StockRecommendationReport> {
  const clean = symbol.trim().toUpperCase();
  const cacheKey = `rec:${clean}:${horizon}`;
  return ADVISORY_CACHE.getOrLoad(
    cacheKey,
    async () => {
      const [technical, fundamental, stockBars, benchmarkBars, macroCtx] = await Promise.all([
        provider.getTechnicalAnalysis(clean),
        provider.getFundamentalAnalysis(clean),
        provider.getDailyBars2Y(clean),
        provider.getDailyBars2Y('^NSEI'),
        getSharedMacroContext(provider, forceRefresh),
      ]);

      const known = CURATED_INDIAN_STOCKS.find((s) => s.symbol === clean);
      const report = buildStockRecommendation({
        horizon,
        technical,
        fundamental,
        stockBars,
        benchmarkBars,
        globalEvents: macroCtx.globalEvents,
        newsFeed: macroCtx.newsFeed,
        changePercent: technical.statisticalMetrics.dailyReturnPct,
        industry: known?.industry ?? fundamental.sectorProfile,
      });

      recordRecommendationToLedger(report, 'advisor', false);
      return report;
    },
    { forceRefresh }
  );
}

export async function getScreenerRecommendations(
  provider: MarketDataProvider,
  horizon: AdvisoryHorizon = 'long_term',
  forceRefresh = false,
  mode: 'weighted' | 'iterative_funnel' = 'weighted'
): Promise<ScreenerResponse> {
  const cacheKey = `screener:${horizon}:${mode}`;
  return ADVISORY_CACHE.getOrLoad(
    cacheKey,
    async () => {
      // Warm shared macro context & benchmark bars first so every stock reuses cache cleanly
      await Promise.all([
        getSharedMacroContext(provider, forceRefresh),
        provider.getDailyBars2Y('^NSEI').catch(() => []),
      ]);

      const universe = DEFAULT_DASHBOARD_WATCH_SYMBOLS;
      const results: StockRecommendationReport[] = [];

      // Process in batches of 4 to avoid overwhelming upstream Yahoo APIs
      const batchSize = 4;
      for (let i = 0; i < universe.length; i += batchSize) {
        const slice = universe.slice(i, i + batchSize);
        const batchSettled = await Promise.allSettled(
          slice.map((sym) => getSymbolRecommendation(provider, sym, horizon, forceRefresh))
        );
        for (const r of batchSettled) {
          if (r.status === 'fulfilled') {
            results.push(r.value);
          }
        }
      }

      // Sort by actionable conviction: STRONG BUY -> BUY -> HOLD -> SELL -> STRONG SELL -> NO SIGNAL, then compositeScore desc
      const rankOrder: Record<RecommendationSignal, number> = {
        'STRONG BUY': 5,
        BUY: 4,
        HOLD: 3,
        SELL: 2,
        'STRONG SELL': 1,
        'NO SIGNAL': 0,
      };

      let finalItems = results;
      let funnelStats: ScreenerResponse['funnelStats'];

      if (mode === 'iterative_funnel') {
        // Sequential Factor Funnel (Wolff & Echterling, 2023): Value -> Quality -> Momentum
        const valuePass = results.filter((item) => {
          const valPillar = item.pillars.find((p) => p.key === 'fundamental')?.score;
          const pe = item.keyMetricsSnapshot.peRatio;
          return (valPillar !== null && valPillar !== undefined && valPillar >= 46) || (pe !== null && pe > 0 && pe <= 38);
        });
        const qualityPass = valuePass.filter((item) => {
          const fundPillar = item.pillars.find((p) => p.key === 'fundamental')?.score ?? 0;
          const roe = item.keyMetricsSnapshot.roePct;
          return fundPillar >= 50 && (roe === null || roe >= 10);
        });
        const momentumRanked = [...qualityPass].sort((a, b) => {
          const statA = a.pillars.find((p) => p.key === 'statistical')?.score ?? 0;
          const statB = b.pillars.find((p) => p.key === 'statistical')?.score ?? 0;
          if (statB !== statA) return statB - statA;
          return b.compositeScore - a.compositeScore;
        });
        funnelStats = {
          universeCount: results.length,
          valuePassCount: valuePass.length,
          qualityPassCount: qualityPass.length,
          momentumRankedCount: momentumRanked.length,
        };
        finalItems = momentumRanked;
      } else {
        results.sort((a, b) => {
          if (rankOrder[b.signal] !== rankOrder[a.signal]) {
            return rankOrder[b.signal] - rankOrder[a.signal];
          }
          return b.compositeScore - a.compositeScore;
        });
      }

      const counts: Record<RecommendationSignal, number> = {
        'STRONG BUY': 0,
        BUY: 0,
        HOLD: 0,
        SELL: 0,
        'STRONG SELL': 0,
        'NO SIGNAL': 0,
      };
      for (const item of finalItems) {
        counts[item.signal] += 1;
      }

      const response: ScreenerResponse = {
        horizon,
        rankingMode: mode,
        funnelStats,
        evaluatedCount: finalItems.length,
        counts,
        items: finalItems,
        methodologyNote:
          mode === 'iterative_funnel'
            ? 'Iterative Factor Funnel (Wolff & Echterling 2023): Stage 1 Value Filter -> Stage 2 Fundamental Quality Floor -> Stage 3 Statistical Momentum & Walk-Forward ML Ranking.'
            : horizon === 'long_term'
              ? 'Long-Term profile weights Fundamentals (45%), Statistical & Trend (20%), Decoupled Global Macro (20%), and 48h-Decayed News Sentiment (15%), blended with 20D walk-forward ML probability when calibrated. Severe conflicts or missing filings force NO SIGNAL.'
              : 'Swing Trading profile weights Statistical & Technical Momentum (50%), 48h-Decayed News Sentiment (20%), Fundamentals Quality Floor (15%), and Decoupled Macro Regime (15%), blended with 5D walk-forward ML probability when calibrated. All setups are research estimates only.',
        generatedAt: new Date().toISOString(),
      };

      recordRecommendationBatch(finalItems, 'screener');
      return response;
    },
    { forceRefresh }
  );
}

export async function runAdvisorNarrative(
  provider: MarketDataProvider,
  symbol: string,
  horizon: AdvisoryHorizon = 'long_term'
): Promise<AdvisorNarrativeResponse> {
  const report = await getSymbolRecommendation(provider, symbol, horizon, false);

  const mlSummary = report.mlPrediction
    ? `${report.mlPrediction.modelArchitecture}: ${Math.round(report.mlPrediction.probPositive * 100)}% prob of >+${report.mlPrediction.targetThresholdPct}% in ${report.mlPrediction.horizonDays}D (OOS Accuracy ${report.mlPrediction.validation.outOfSampleAccuracyPct}%, Brier ${report.mlPrediction.validation.brierScore}, status: ${report.mlPrediction.validation.calibrationStatus}).`
    : 'Insufficient historical bars for walk-forward ML validation.';

  const generated = await generateAdvisorNarrative({
    symbol: report.symbol,
    companyName: report.companyName,
    sector: report.sector,
    horizon: report.horizon,
    signal: report.signal,
    compositeScore: report.compositeScore,
    confidencePct: report.confidencePct,
    price: report.price,
    asOfDate: report.asOfDate,
    pillars: report.pillars.map((p) => ({
      label: p.label,
      weightPct: p.weightPct,
      score: p.score,
      summary: p.summary,
    })),
    mlSummary,
    supportingEvidence: report.supportingEvidence,
    riskFactors: report.riskFactors,
    swingSetup: report.swingSetup,
  });

  return {
    symbol: report.symbol,
    horizon: report.horizon,
    model: generated.modelUsed,
    generatedAt: new Date().toISOString(),
    executiveVerdict: generated.executiveVerdict,
    bullCase: generated.bullCase,
    bearCase: generated.bearCase,
    macroAndSentimentSynthesis: generated.macroAndSentimentSynthesis,
    horizonActionPlan: generated.horizonActionPlan,
    keyRisksAndInvalidation: generated.keyRisksAndInvalidation,
    evidenceBasis: `Strictly grounded in verified Stage 2–4 quantitative, fundamental, macro, news sentiment, and walk-forward ML metrics for ${report.symbol} as of ${report.asOfDate ?? 'latest EOD'}.`,
  };
}

export async function runAdvisorAsk(
  provider: MarketDataProvider,
  symbol: string,
  horizon: AdvisoryHorizon,
  question: string
): Promise<AdvisorAskResponse> {
  const report = await getSymbolRecommendation(provider, symbol, horizon, false);
  const result = await answerStockResearchQuestion({
    symbol: report.symbol,
    companyName: report.companyName,
    horizon,
    question,
    reportSnapshot: {
      symbol: report.symbol,
      companyName: report.companyName,
      sector: report.sector,
      price: report.price,
      asOfDate: report.asOfDate,
      signal: report.signal,
      compositeScore: report.compositeScore,
      confidencePct: report.confidencePct,
      conflictDetected: report.conflictDetected,
      conflictReason: report.conflictReason,
      pillars: report.pillars,
      keyMetricsSnapshot: report.keyMetricsSnapshot,
      mlPrediction: report.mlPrediction
        ? {
            horizonDays: report.mlPrediction.horizonDays,
            probPositive: report.mlPrediction.probPositive,
            expectedReturnRangePct: report.mlPrediction.expectedReturnRangePct,
            validation: {
              outOfSampleAccuracyPct: report.mlPrediction.validation.outOfSampleAccuracyPct,
              brierScore: report.mlPrediction.validation.brierScore,
              calibrationStatus: report.mlPrediction.validation.calibrationStatus,
            },
            topFeatureDrivers: report.mlPrediction.topFeatureDrivers,
          }
        : null,
      swingSetup: report.swingSetup,
      supportingEvidence: report.supportingEvidence,
      riskFactors: report.riskFactors,
      invalidationConditions: report.invalidationConditions,
    },
  });

  return {
    symbol: report.symbol,
    horizon,
    question,
    model: result.modelUsed,
    answer: result.answer,
    evidenceCitations: result.evidenceCitations,
    answeredAt: new Date().toISOString(),
  };
}
