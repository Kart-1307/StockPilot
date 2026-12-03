export type RecommendationSignal =
  | 'STRONG BUY'
  | 'BUY'
  | 'HOLD'
  | 'SELL'
  | 'STRONG SELL'
  | 'NO SIGNAL';

export type AdvisoryHorizon = 'long_term' | 'swing';

export interface WalkForwardFoldMetric {
  fold: number;
  trainSamples: number;
  testSamples: number;
  accuracyPct: number;
  brierScore: number;
  positiveRatePct: number;
}

export interface WalkForwardMLPrediction {
  horizonDays: number;
  targetThresholdPct: number;
  modelArchitecture: string;
  samplesEvaluated: number;
  probPositive: number; // 0 to 1
  probNegative: number; // 0 to 1
  logisticProbPositive: number;
  ensembleProbPositive: number;
  expectedReturnRangePct: {
    p25: number;
    median: number;
    p75: number;
  };
  validation: {
    folds: number;
    outOfSampleAccuracyPct: number;
    baselineUpRatePct: number;
    brierScore: number;
    brierSkillScore?: number;
    rocAuc?: number | null;
    confusionMatrix?: {
      tp: number;
      fp: number;
      tn: number;
      fn: number;
      precisionPct: number | null;
      recallPct: number | null;
    };
    calibrationStatus: 'Calibrated' | 'Moderate' | 'Low Signal / Noisy';
    foldDetails: WalkForwardFoldMetric[];
  };
  modelSource?: 'walk_forward_stock' | 'external_panel_blend' | 'external_panel_only';
  plattCalibrated?: boolean;
  collinearitySummary?: {
    maxAbsCorr: number;
    flaggedPairs: string[];
  };
  topFeatureDrivers: Array<{
    feature: string;
    valueFormatted: string;
    direction: 'bullish' | 'bearish' | 'neutral';
    weightImpact: number;
  }>;
  passesQualityGate: boolean;
  qualityGateNote: string;
}

export interface PillarBreakdown {
  key: 'statistical' | 'fundamental' | 'macro' | 'sentiment';
  label: string;
  weightPct: number;
  score: number | null; // 0 to 100
  status: 'favorable' | 'neutral' | 'unfavorable' | 'unavailable';
  summary: string;
}

export interface SwingSetupEstimates {
  available: boolean;
  direction: 'long' | 'short' | 'none';
  entryZoneLow: number | null;
  entryZoneHigh: number | null;
  stopLoss: number | null;
  target1: number | null;
  target2: number | null;
  riskRewardRatio: number | null;
  atr14: number | null;
  atrPercent: number | null;
  supportEstimate: number | null;
  resistanceEstimate: number | null;
  validUntilDate: string;
  invalidationRules: string[];
  estimateDisclaimer: string;
}

export interface StockRecommendationReport {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE';
  sector: string;
  industry: string;
  horizon: AdvisoryHorizon;
  horizonLabel: string;
  price: number | null;
  changePercent: number | null;
  asOfDate: string | null;
  signal: RecommendationSignal;
  compositeScore: number; // 0 to 100
  confidencePct: number; // 0 to 100
  conflictDetected: boolean;
  conflictReason: string | null;
  pillars: PillarBreakdown[];
  mlPrediction: WalkForwardMLPrediction | null;
  supportingEvidence: string[];
  riskFactors: string[];
  invalidationConditions: string[];
  swingSetup: SwingSetupEstimates | null;
  keyMetricsSnapshot: {
    rsi14: number | null;
    emaTrend: string;
    rs3MVsNifty: number | null;
    annualisedVolPct: number | null;
    peRatio: number | null;
    roePct: number | null;
    revenueGrowthPct: number | null;
    fundamentalRating: string | null;
    sectorMacroImpact: string;
    newsSentimentAvg: number | null;
  };
  dataFreshnessStatus: 'verified_eod' | 'partial_data' | 'insufficient_data';
  generatedAt: string;
}

export interface ScreenerResponse {
  horizon: AdvisoryHorizon;
  rankingMode?: 'weighted' | 'iterative_funnel';
  funnelStats?: {
    universeCount: number;
    valuePassCount: number;
    qualityPassCount: number;
    momentumRankedCount: number;
  };
  evaluatedCount: number;
  counts: Record<RecommendationSignal, number>;
  items: StockRecommendationReport[];
  methodologyNote: string;
  generatedAt: string;
}

export interface AdvisorNarrativeResponse {
  symbol: string;
  horizon: AdvisoryHorizon;
  model: string;
  generatedAt: string;
  executiveVerdict: string;
  bullCase: string[];
  bearCase: string[];
  macroAndSentimentSynthesis: string;
  horizonActionPlan: string;
  keyRisksAndInvalidation: string[];
  evidenceBasis: string;
}

export interface AdvisorAskResponse {
  symbol: string;
  horizon: AdvisoryHorizon;
  question: string;
  model: string;
  answer: string;
  evidenceCitations: string[];
  answeredAt: string;
}
