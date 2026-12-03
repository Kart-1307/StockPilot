import type { AdvisoryHorizon, RecommendationSignal } from './advisor';

export type AuditOutcomeStatus =
  | 'favorable_move'
  | 'adverse_move'
  | 'flat_or_pending'
  | 'no_signal'
  | 'unavailable';

export interface RecommendationAuditRecord {
  id: number;
  symbol: string;
  shortSymbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE';
  sector: string;
  horizon: AdvisoryHorizon;
  signal: RecommendationSignal;
  compositeScore: number;
  confidencePct: number;
  priceAtSignal: number | null;
  asOfDate: string | null;
  createdAt: string;
  statisticalScore: number | null;
  fundamentalScore: number | null;
  macroScore: number | null;
  sentimentScore: number | null;
  mlProbPositive: number | null;
  mlOosAccuracyPct: number | null;
  mlBrierScore: number | null;
  mlPassedGate: boolean;
  conflictDetected: boolean;
  topEvidence: string;
  topRisk: string;
  sourceRun: 'screener' | 'advisor' | 'manual_snapshot';
  // Live mark-to-market evaluation (never fabricated)
  currentPrice: number | null;
  currentPriceAsOf: string | null;
  returnSinceSignalPct: number | null;
  holdingDaysElapsed: number;
  outcomeStatus: AuditOutcomeStatus;
}

export interface RecommendationHistorySummary {
  totalLogged: number;
  actionableCount: number;
  buySignals: number;
  sellSignals: number;
  holdSignals: number;
  noSignalCount: number;
  evaluatedWithLiveReturn: number;
  directionalHitRatePct: number | null;
  avgReturnOnBuyPct: number | null;
  avgReturnOnSellPct: number | null;
  mlGateComparison?: {
    passedGateCount: number;
    failedGateCount: number;
    passedGateHitRatePct: number | null;
    failedGateHitRatePct: number | null;
  };
}

export interface RecommendationHistoryResponse {
  records: RecommendationAuditRecord[];
  totalCount: number;
  storageEngine: string;
  summary: RecommendationHistorySummary;
  methodologyNote: string;
  fetchedAt: string;
}

export type BacktestStrategyMode =
  | 'long_term_trend'
  | 'swing_momentum'
  | 'mean_reversion_rsi';

export interface TradingCostAssumptions {
  brokeragePct: number;
  sttPct: number;
  exchangeAndSebiPct: number;
  slippagePct: number;
  roundTripTotalPct: number;
}

export interface BacktestTradeRecord {
  tradeNo: number;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  holdingSessions: number;
  signalReason: string;
  exitReason: string;
  grossReturnPct: number;
  costPct: number;
  netReturnPct: number;
  equityAfterTradeInr: number;
}

export interface BacktestEquityPoint {
  date: string;
  strategyEquity: number;
  benchmarkEquity: number | null;
  buyHoldEquity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  totalNetReturnPct: number;
  totalGrossReturnPct: number;
  totalCostDragPct: number;
  cagrPct: number | null;
  benchmarkReturnPct: number | null;
  buyHoldReturnPct: number | null;
  alphaVsNiftyPct: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdownPct: number;
  profitFactor: number | null;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  winRatePct: number | null;
  avgWinPct: number | null;
  avgLossPct: number | null;
  avgHoldingSessions: number;
  exposurePct: number;
}

export interface BacktestResultResponse {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  sector: string;
  benchmarkSymbol: string;
  strategyMode: BacktestStrategyMode;
  strategyLabel: string;
  strategyRules: string[];
  startDate: string;
  endDate: string;
  tradingSessions: number;
  initialCapitalInr: number;
  finalEquityInr: number;
  costs: TradingCostAssumptions;
  metrics: BacktestMetrics;
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTradeRecord[];
  disclaimer: string;
  computedAt: string;
}

export interface CalibrationBin {
  bucketLabel: string;
  predictedMidPct: number;
  actualPositiveRatePct: number | null;
  sampleCount: number;
}

export interface SymbolModelPerformanceRow {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  sector: string;
  horizonDays: number;
  oosSamples: number;
  oosAccuracyPct: number;
  baselinePositiveRatePct: number;
  accuracyEdgePct: number;
  brierScore: number;
  brierSkillScore: number;
  rocAuc?: number | null;
  confusionMatrix?: {
    tp: number;
    fp: number;
    tn: number;
    fn: number;
    precisionPct: number | null;
    recallPct: number | null;
  };
  modelSource?: 'walk_forward_stock' | 'external_panel_blend' | 'external_panel_only';
  passesQualityGate: boolean;
  calibrationStatus: string;
  latestProbPositive: number;
  latestSignal: RecommendationSignal;
}

export interface ModelPerformanceResponse {
  horizon: AdvisoryHorizon;
  horizonDays: number;
  targetThresholdPct: number;
  evaluatedModelsCount: number;
  passedGateCount: number;
  gatePassRatePct: number;
  aggregate: {
    weightedOosAccuracyPct: number;
    weightedBaselineRatePct: number;
    meanBrierScore: number;
    meanBrierSkillScore: number;
    aggregateRocAuc?: number | null;
    aggregateConfusionMatrix?: {
      tp: number;
      fp: number;
      tn: number;
      fn: number;
      precisionPct: number | null;
      recallPct: number | null;
    };
    totalOosPredictions: number;
  };
  externalPanelModel?: {
    loaded: boolean;
    trainedAt?: string;
    datasetName?: string;
    samplesEvaluated?: number;
    symbolsCount?: number;
    oosRocAuc?: number | null;
    brierSkillScore?: number | null;
    passesQualityGate?: boolean;
  };
  calibrationCurve: CalibrationBin[];
  featureImportanceAggregate: Array<{
    feature: string;
    avgAbsImpact: number;
  }>;
  symbolRows: SymbolModelPerformanceRow[];
  ledgerSummary: {
    totalLogged: number;
    evaluatedWithLiveReturn: number;
    directionalHitRatePct: number | null;
  };
  methodologyNote: string;
  computedAt: string;
}
