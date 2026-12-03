export type ExcelViewGroup =
  | 'Identifier'
  | 'Default View'
  | 'Financials View'
  | 'Historical View'
  | 'Share Holding Pattern View'
  | 'Fundamental View';

export type ExcelPillarKey =
  | 'fundamentalValue'
  | 'financialQuality'
  | 'shareholding'
  | 'priceAndPivots'
  | 'orderBookLiquidity';

export type ExcelStrategyPreset = 'long_term' | 'swing';

export type ExcelRecommendationSignal =
  | 'STRONG BUY'
  | 'BUY'
  | 'HOLD'
  | 'SELL'
  | 'STRONG SELL'
  | 'NO SIGNAL';

export type ExcelIdentifierKey =
  | 'SYMBOL'
  | 'COMPANY'
  | 'EXCHANGE'
  | 'SECTOR'
  | 'AS_OF_DATE'
  | 'LTP';

export type ExcelOptionalHistoryKey =
  | 'EPS_GROWTH'
  | 'FII_CHG'
  | 'DII_CHG'
  | 'PROMOTER_CHG';

export type ExcelParameterKey =
  // Default View (8)
  | 'TTQ'
  | 'OPEN'
  | 'TTV'
  | 'PRECLS'
  | 'HIGH'
  | 'LOW'
  | 'WTAVG'
  | 'T+1'
  // Financials View (10)
  | 'GROSSPROFIT'
  | 'SALES'
  | 'NIFTYWEIGHTAGE'
  | 'DEPRECIATION'
  | 'CURRRATIO'
  | 'QPAT'
  | 'BETA12'
  | 'BETA6'
  | 'TAXCHARGES'
  | 'BETA3'
  // Historical View (3)
  | '52WKLOW'
  | '52WKHIGH'
  | 'INTRADAYRANK'
  // Share Holding Pattern View (5)
  | 'INDIAN%AGE'
  | 'OTHER%AGE'
  | 'FII%AGE'
  | 'FOREIGN%AGE'
  | 'DII%AGE'
  // Fundamental View (13)
  | 'FACEVALUE'
  | 'BV'
  | 'PROPOSEDDIV.'
  | 'S1-R1'
  | 'MKTCAP'
  | 'LTQ'
  | 'S3-R3'
  | 'TBQ'
  | 'S2-R2'
  | 'DIV.YIELD'
  | 'EPS'
  | 'TSQ'
  | 'PE';

export type ExcelMappableFieldKey =
  | ExcelIdentifierKey
  | ExcelOptionalHistoryKey
  | ExcelParameterKey
  | 'S1'
  | 'R1'
  | 'S2'
  | 'R2'
  | 'S3'
  | 'R3'
  | 'IGNORE';

export interface ExcelParameterDefinition {
  key: ExcelParameterKey;
  label: string;
  viewGroup: Exclude<ExcelViewGroup, 'Identifier'>;
  pillar: ExcelPillarKey;
  description: string;
}

export type ExcelPillarWeights = Record<ExcelPillarKey, number>;

export type ExcelSizeCategory = 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Micro Cap' | 'Unclassified';

export interface ExcelColumnMappingEntry {
  columnIndex: number;
  originalHeader: string;
  mappedField: ExcelMappableFieldKey;
  viewGroup: ExcelViewGroup | 'Optional History' | 'Ignored';
  autoMatched: boolean;
  nonEmptyCount: number;
}

export interface ExcelDataFreshnessAudit {
  status: 'verified_fresh' | 'verified_recent' | 'verified_stale' | 'unverified_timestamp';
  asOfDate: string | null;
  ageDays: number | null;
  label: string;
}

export interface ExcelDataConsistencyAudit {
  status: 'clean' | 'warnings' | 'errors';
  consistencyScore: number; // [0, 1]
  errorCount: number;
  warningCount: number;
  issues: Array<{
    severity: 'error' | 'warning';
    field: string;
    message: string;
  }>;
}

export interface ExcelEvidenceQualityBreakdown {
  score: number; // 0-100
  completenessPct: number;
  independencePct: number;
  freshnessPct: number;
  consistencyPct: number;
  agreementPct: number;
  disclaimer: string;
}

export interface ExcelDerivedMetrics {
  priceToBook: number | null;
  impliedRoePct: number | null;
  earningsYieldPct: number | null;
  grossMarginPct: number | null;
  qpatMarginPct: number | null;
  depreciationPctOfSales: number | null;
  effectiveTaxRatePct: number | null;
  compositeBeta: number | null;
  institutionalHoldingPct: number | null;
  orderBookBuyRatioPct: number | null;
  candleStrengthPct: number | null;
  range52WeekPct: number | null;
  dayChangePct: number | null;
  priceVsWtavgPct: number | null;
  pivotPositionRatio: number | null;
  pivotS1: number | null;
  pivotR1: number | null;
  pivotS2: number | null;
  pivotR2: number | null;
  pivotS3: number | null;
  pivotR3: number | null;
  pivotPositionLabel: string | null;
}

export interface ExcelPillarBreakdown {
  key: ExcelPillarKey;
  label: string;
  score: number | null;
  available: boolean;
  descriptiveOnly?: boolean;
  metricsEvaluated: number;
  baseWeightPct: number;
  effectiveWeightPct: number;
  summary: string;
}

export interface ExcelParameterAuditItem {
  paramKey: ExcelParameterKey | ExcelOptionalHistoryKey;
  label: string;
  viewGroup: Exclude<ExcelViewGroup, 'Identifier'> | 'Optional History';
  pillar: ExcelPillarKey;
  rawDisplay: string;
  derivedDisplay: string | null;
  score: number | null;
  contributesToScore: boolean;
  metricGroup: string;
  benchmarkContext: string;
  verdict: 'positive' | 'neutral' | 'negative' | 'info';
  rationale: string;
}

export interface ExcelAnalyzedStock {
  id: string;
  rank: number;
  rowNumber: number;
  symbol: string;
  companyName: string;
  exchange: string | null;
  sector: string | null;
  sizeCategory: ExcelSizeCategory;
  niftyConstituent: boolean;
  referencePrice: number | null;
  referencePriceSource: string | null;
  rawValues: Partial<Record<ExcelParameterKey | ExcelOptionalHistoryKey, number | string | null>>;
  derived: ExcelDerivedMetrics;
  mappedFieldsCount: number;
  independentMetricsCount: number;
  scorableMetricsCount: number;
  coveragePct: number;
  freshness: ExcelDataFreshnessAudit;
  consistency: ExcelDataConsistencyAudit;
  evidenceQuality: ExcelEvidenceQualityBreakdown;
  pillars: ExcelPillarBreakdown[];
  parameterAudits: ExcelParameterAuditItem[];
  compositeScore: number | null;
  /** Alias preserved for backwards compatibility; equals evidenceQuality.score (NOT price probability) */
  confidencePct: number;
  signal: ExcelRecommendationSignal;
  uncappedSignal: ExcelRecommendationSignal;
  tierGateNote: string | null;
  severeRiskFlags: string[];
  hasPillarConflict: boolean;
  conflictNote: string | null;
  supportingEvidence: string[];
  riskFactors: string[];
  topPositiveDriver: string;
  topRiskFactor: string;
}

export interface ExcelAnalyzeSummary {
  totalStocks: number;
  strongBuyCount: number;
  buyCount: number;
  holdCount: number;
  sellCount: number;
  strongSellCount: number;
  noSignalCount: number;
  averageCoveragePct: number;
  averageEvidenceQuality: number;
  unverifiedTimestampCount: number;
  consistencyIssuesCount: number;
  mappedParameterCount: number;
  totalSupportedParameters: number;
  activePillarCount: number;
}

export interface ExcelAnalyzeResponse {
  fileName: string;
  sheetNames: string[];
  activeSheet: string;
  preset: ExcelStrategyPreset;
  weights: ExcelPillarWeights;
  analyzedAt: string;
  columnMappings: ExcelColumnMappingEntry[];
  matchedParameters: ExcelParameterKey[];
  unmappedHeaders: string[];
  warnings: string[];
  freshnessSummary: ExcelDataFreshnessAudit;
  summary: ExcelAnalyzeSummary;
  stocks: ExcelAnalyzedStock[];
  methodologyNote: string;
}

export interface ExcelAnalyzeRequest {
  fileName: string;
  fileBase64: string;
  sheetName?: string;
  preset?: ExcelStrategyPreset;
  customWeights?: Partial<ExcelPillarWeights>;
  columnOverrides?: Record<string, ExcelMappableFieldKey>;
}

export interface ExcelExplainRequest {
  mode: 'single_stock' | 'top_picks';
  preset: ExcelStrategyPreset;
  weights: ExcelPillarWeights;
  fileName: string;
  stock?: ExcelAnalyzedStock;
  topStocks?: ExcelAnalyzedStock[];
}

export interface ExcelExplainResponse {
  mode: 'single_stock' | 'top_picks';
  modelUsed: string;
  generatedAt: string;
  headline: string;
  executiveSummary: string;
  keyBuyDrivers: string[];
  keyRisksAndCaveats: string[];
  actionableChecklist: string[];
  dataGapsNoted: string[];
  disclaimer: string;
}

// =============================================================================
// POINT-IN-TIME CHRONOLOGICAL BACKTESTING TYPES (Train / Val / Out-of-Sample)
// =============================================================================

export interface ExcelBacktestHorizonMetrics {
  horizonDays: 5 | 10 | 20 | 60;
  signalCount: number;
  buySignalCount: number;
  winRatePct: number | null;
  avgGrossReturnPct: number | null;
  avgNetReturnPct: number | null;
  benchmarkAvgReturnPct: number | null;
  avgExcessReturnPct: number | null;
  maxDrawdownPct: number | null;
  totalCostDragPct: number | null;
}

export interface ExcelBacktestSplitReport {
  splitName: 'train' | 'validation' | 'out_of_sample';
  label: string;
  startDate: string;
  endDate: string;
  rebalanceDatesCount: number;
  totalObservations: number;
  calibratedBuyCutoff: number;
  horizons: ExcelBacktestHorizonMetrics[];
}

export interface ExcelBacktestResponse {
  preset: ExcelStrategyPreset;
  benchmarkSymbol: string;
  universeSize: number;
  evaluatedSymbols: string[];
  dateRange: { start: string; end: string };
  roundTripCostPct: number;
  splits: {
    train: ExcelBacktestSplitReport;
    validation: ExcelBacktestSplitReport;
    outOfSample: ExcelBacktestSplitReport;
  };
  antiLeakageControls: string[];
  survivorshipDisclosure: string;
  generatedAt: string;
}
