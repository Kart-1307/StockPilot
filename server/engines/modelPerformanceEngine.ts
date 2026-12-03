import type { AdvisoryHorizon, RecommendationSignal } from '../../src/types/advisor.ts';
import type {
  CalibrationBin,
  ModelPerformanceResponse,
  SymbolModelPerformanceRow,
} from '../../src/types/performance.ts';
import { CURATED_INDIAN_STOCKS, DEFAULT_DASHBOARD_WATCH_SYMBOLS } from '../providers/nseUniverse.ts';
import type { MarketDataProvider } from '../providers/marketDataProvider.ts';
import { getScreenerRecommendations } from './advisoryService.ts';
import { getQuickLedgerStats } from './ledgerStore.ts';
import {
  computeConfusionMatrix,
  computeRocAuc,
  loadExternalPanelModel,
  runWalkForwardML,
} from './mlPredictionEngine.ts';
import { BoundedTtlCache } from '../utils/cache.ts';

const PERF_TTL_MS = 5 * 60 * 1000;
const PERF_CACHE = new BoundedTtlCache<ModelPerformanceResponse>(PERF_TTL_MS, 20);

export function clearModelPerformanceCache(): void {
  PERF_CACHE.clear();
}

function round(n: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

export async function computeModelPerformanceTelemetry(
  provider: MarketDataProvider,
  horizon: AdvisoryHorizon = 'long_term',
  forceRefresh = false
): Promise<ModelPerformanceResponse> {
  const cacheKey = `perf:${horizon}`;
  return PERF_CACHE.getOrLoad(
    cacheKey,
    async () => {

  const horizonDays = horizon === 'swing' ? 5 : 20;
  const targetThresholdPct = horizon === 'swing' ? 0.5 : 1.5;

  // Fetch NIFTY 50 benchmark bars + screener signals (for latestSignal linkage)
  const [benchmarkBars, screener] = await Promise.all([
    provider.getDailyBars2Y('^NSEI').catch(() => []),
    getScreenerRecommendations(provider, horizon, forceRefresh).catch(() => null),
  ]);

  const signalBySymbol = new Map<string, RecommendationSignal>();
  if (screener) {
    for (const item of screener.items) {
      signalBySymbol.set(item.symbol, item.signal);
    }
  }

  // Calibration buckets: [0-20%), [20-40%), [40-60%), [60-80%), [80-100%]
  const bucketDefs = [
    { label: '0–20%', min: 0, max: 0.2, mid: 10 },
    { label: '20–40%', min: 0.2, max: 0.4, mid: 30 },
    { label: '40–60%', min: 0.4, max: 0.6, mid: 50 },
    { label: '60–80%', min: 0.6, max: 0.8, mid: 70 },
    { label: '80–100%', min: 0.8, max: 1.0001, mid: 90 },
  ];
  const bucketStats = bucketDefs.map(() => ({ count: 0, pos: 0 }));

  const featureImpactAcc = new Map<string, { sum: number; count: number }>();
  const symbolRows: SymbolModelPerformanceRow[] = [];

  let totalOosPredictions = 0;
  let totalWeightedCorrect = 0;
  let totalWeightedPositives = 0;
  let brierSum = 0;
  let brierSkillSum = 0;
  let passedGateCount = 0;
  const allOosProbs: number[] = [];
  const allOosActuals: Array<0 | 1> = [];

  const universe = DEFAULT_DASHBOARD_WATCH_SYMBOLS;
  const batchSize = 4;

  for (let i = 0; i < universe.length; i += batchSize) {
    const slice = universe.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      slice.map(async (sym) => {
        const bars = await provider.getDailyBars2Y(sym);
        return { sym, bars };
      })
    );

    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      const { sym, bars } = res.value;
      const stockMeta = CURATED_INDIAN_STOCKS.find((s) => s.symbol === sym);

      const localPairs: Array<{ prob: number; actual: 0 | 1 }> = [];
      const ml = runWalkForwardML(bars, benchmarkBars, horizonDays, targetThresholdPct, (p, y) => {
        localPairs.push({ prob: p, actual: y });
      });

      if (!ml || localPairs.length === 0) continue;

      // Aggregate OOS predictions into calibration buckets & global ROC-AUC/confusion tracking
      for (const pair of localPairs) {
        allOosProbs.push(pair.prob);
        allOosActuals.push(pair.actual);
        for (let b = 0; b < bucketDefs.length; b += 1) {
          if (pair.prob >= bucketDefs[b].min && pair.prob < bucketDefs[b].max) {
            bucketStats[b].count += 1;
            bucketStats[b].pos += pair.actual;
            break;
          }
        }
      }

      // Accumulate feature impact rankings
      for (const drv of ml.topFeatureDrivers) {
        const cur = featureImpactAcc.get(drv.feature) ?? { sum: 0, count: 0 };
        cur.sum += Math.abs(drv.weightImpact);
        cur.count += 1;
        featureImpactAcc.set(drv.feature, cur);
      }

      const oosSamples = localPairs.length;
      const posRate = ml.validation.baselineUpRatePct / 100;
      const climatologyBrier = Math.max(0.01, posRate * (1 - posRate));
      const brierSkillScore =
        ml.validation.brierSkillScore ?? round(1 - ml.validation.brierScore / climatologyBrier, 3);
      const majorityBaselinePct = Math.max(
        ml.validation.baselineUpRatePct,
        100 - ml.validation.baselineUpRatePct
      );
      const accuracyEdgePct = round(ml.validation.outOfSampleAccuracyPct - majorityBaselinePct, 1);

      totalOosPredictions += oosSamples;
      totalWeightedCorrect += (ml.validation.outOfSampleAccuracyPct / 100) * oosSamples;
      totalWeightedPositives += posRate * oosSamples;
      brierSum += ml.validation.brierScore;
      brierSkillSum += brierSkillScore;
      if (ml.passesQualityGate) passedGateCount += 1;

      symbolRows.push({
        symbol: sym,
        shortSymbol: sym.replace(/\.(NS|BO)$/i, ''),
        companyName: stockMeta?.companyName ?? sym,
        sector: stockMeta?.sector ?? 'Equities',
        horizonDays,
        oosSamples,
        oosAccuracyPct: ml.validation.outOfSampleAccuracyPct,
        baselinePositiveRatePct: ml.validation.baselineUpRatePct,
        accuracyEdgePct,
        brierScore: ml.validation.brierScore,
        brierSkillScore,
        rocAuc: ml.validation.rocAuc ?? null,
        confusionMatrix: ml.validation.confusionMatrix,
        modelSource: ml.modelSource ?? 'walk_forward_stock',
        passesQualityGate: ml.passesQualityGate,
        calibrationStatus: ml.validation.calibrationStatus,
        latestProbPositive: ml.probPositive,
        latestSignal: signalBySymbol.get(sym) ?? 'HOLD',
      });
    }
  }

  symbolRows.sort((a, b) => a.brierScore - b.brierScore);

  const calibrationCurve: CalibrationBin[] = bucketDefs.map((def, idx) => {
    const st = bucketStats[idx];
    return {
      bucketLabel: def.label,
      predictedMidPct: def.mid,
      actualPositiveRatePct: st.count > 0 ? round((st.pos / st.count) * 100, 1) : null,
      sampleCount: st.count,
    };
  });

  const featureImportanceAggregate = Array.from(featureImpactAcc.entries())
    .map(([feature, stat]) => ({
      feature,
      avgAbsImpact: round(stat.sum / Math.max(1, stat.count), 3),
    }))
    .sort((a, b) => b.avgAbsImpact - a.avgAbsImpact)
    .slice(0, 8);

  const evaluatedCount = symbolRows.length;
  const aggregateRocAuc = computeRocAuc(allOosProbs, allOosActuals);
  const aggregateConfusionMatrix =
    allOosProbs.length > 0 ? computeConfusionMatrix(allOosProbs, allOosActuals, 0.5) : undefined;
  const panelArtifact = loadExternalPanelModel();

  const response: ModelPerformanceResponse = {
    horizon,
    horizonDays,
    targetThresholdPct,
    evaluatedModelsCount: evaluatedCount,
    passedGateCount,
    gatePassRatePct: evaluatedCount > 0 ? round((passedGateCount / evaluatedCount) * 100, 1) : 0,
    aggregate: {
      weightedOosAccuracyPct:
        totalOosPredictions > 0 ? round((totalWeightedCorrect / totalOosPredictions) * 100, 1) : 0,
      weightedBaselineRatePct:
        totalOosPredictions > 0 ? round((totalWeightedPositives / totalOosPredictions) * 100, 1) : 0,
      meanBrierScore: evaluatedCount > 0 ? round(brierSum / evaluatedCount, 3) : 0,
      meanBrierSkillScore: evaluatedCount > 0 ? round(brierSkillSum / evaluatedCount, 3) : 0,
      aggregateRocAuc,
      aggregateConfusionMatrix,
      totalOosPredictions,
    },
    externalPanelModel: panelArtifact
      ? {
          loaded: true,
          trainedAt: panelArtifact.trainedAt,
          datasetName: panelArtifact.datasetName,
          samplesEvaluated: panelArtifact.totalRowsEvaluated,
          symbolsCount: panelArtifact.symbolsCount,
          oosRocAuc: panelArtifact.validation.rocAuc,
          brierSkillScore: panelArtifact.validation.brierSkillScore,
          passesQualityGate: panelArtifact.validation.passesQualityGate,
        }
      : { loaded: false },
    calibrationCurve,
    featureImportanceAggregate,
    symbolRows,
    ledgerSummary: getQuickLedgerStats(),
    methodologyNote:
      `Aggregated across ${evaluatedCount} NSE equity models using chronological 4-fold expanding-window walk-forward validation with a strict ${horizonDays}-session embargo gap (zero future leakage). Quality gate requires Brier Skill Score > 0 and ROC-AUC >= 0.53 (minimum 30 OOS samples); failing models are automatically muted from composite signal weighting.`,
    computedAt: new Date().toISOString(),
  };

  return response;
    },
    { forceRefresh }
  );
}
