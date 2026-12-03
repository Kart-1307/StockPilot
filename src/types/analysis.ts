export type SignalTone = 'positive' | 'negative' | 'neutral' | 'unavailable';

export interface IndicatorExplanation {
  id: string;
  label: string;
  valueText: string;
  tone: SignalTone;
  statusLabel: string;
  explanation: string;
}

export interface IndicatorSeriesPoint {
  date: string;
  timestamp: number;
  close: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  sma50: number | null;
  sma200: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  rollingVol20D: number | null;
  rsRatio: number | null;
}

export interface TechnicalAnalysisResponse {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string;
  currency: string;
  benchmarkSymbol: string;
  asOfDate: string | null;
  dataPointsUsed: number;
  priceUsedForStats: string;
  corporateActionNote: string;
  dataStatus: 'delayed' | 'historical' | 'unavailable';
  latestPrice: number | null;

  technicalIndicators: {
    rsi14: number | null;
    macd: {
      macd: number | null;
      signal: number | null;
      histogram: number | null;
      regime: string;
    };
    ema: {
      ema20: number | null;
      ema50: number | null;
      ema200: number | null;
    };
    sma: {
      sma20: number | null;
      sma50: number | null;
      sma100: number | null;
      sma200: number | null;
    };
    bollingerBands: {
      upper: number | null;
      middle: number | null;
      lower: number | null;
      percentB: number | null;
      bandwidthPct: number | null;
    };
    atr14: number | null;
    atrPercent: number | null;
    volume: {
      latestVolume: number | null;
      avgVolume20D: number | null;
      volumeRatio: number | null;
      volumeChangePct: number | null;
    };
  };

  statisticalMetrics: {
    dailyReturnPct: number | null;
    weeklyReturnPct: number | null;
    monthlyReturnPct: number | null;
    annualisedVolatilityPct: number | null;
    rollingVolatility20DPct: number | null;
    betaVsNifty: number | null;
    correlationVsNifty: number | null;
    sharpeRatio: number | null;
    sortinoRatio?: number | null;
    riskFreeRateAssumptionPct: number;
    maxDrawdownPct: number | null;
    maxDrawdownPeakDate: string | null;
    maxDrawdownTroughDate: string | null;
    zScore20D: number | null;
    zScore60D: number | null;
    linearRegression60D: {
      slopePerDay: number | null;
      annualisedDriftPct: number | null;
      rSquared: number | null;
      trendLabel: string;
    };
    momentum: {
      roc10D: number | null;
      roc20D: number | null;
      roc60D: number | null;
      roc6_1M?: number | null;
      roc12_1M?: number | null;
    };
    relativeStrengthVsNifty: {
      outperformance1M: number | null;
      outperformance3M: number | null;
      outperformance6M: number | null;
      outperformance1Y: number | null;
      currentRatio: number | null;
    };
  };

  statisticalScore: {
    score: number | null;
    orientation: 'Favourable' | 'Neutral / Mixed' | 'Unfavourable' | 'Insufficient Data';
    supportingFactors: string[];
    cautionFactors: string[];
  };

  explanations: IndicatorExplanation[];
  series: IndicatorSeriesPoint[];
  source: string;
  computedAt: string;
}

export type FundamentalMetricStatus =
  | 'favorable'
  | 'neutral'
  | 'caution'
  | 'not_applicable'
  | 'unavailable';

export interface FundamentalMetricItem {
  key: string;
  label: string;
  category: 'growth' | 'profitability' | 'stability' | 'valuation' | 'cashflow';
  value: number | null;
  formattedValue: string;
  sectorBenchmark: string;
  status: FundamentalMetricStatus;
  source: string;
  reportingPeriod: string;
  explanation: string;
}

export interface AnnualFinancialPoint {
  fiscalYear: string;
  asOfDate: string;
  revenue: number | null;
  netIncome: number | null;
  operatingCashFlow: number | null;
  freeCashFlow: number | null;
  ebit: number | null;
}

export interface FundamentalPillarScore {
  name: string;
  score: number | null;
  weightPct: number;
  metricsAvailable: number;
  metricsTotal: number;
  summary: string;
}

export interface FundamentalAnalysisResponse {
  symbol: string;
  companyName: string;
  exchange: string;
  sector: string;
  industry: string;
  sectorProfile: string;
  isFinancialSector: boolean;
  currency: string;
  marketCap: number | null;
  mostRecentQuarter: string | null;
  lastFiscalYearEnd: string | null;
  dataStatus: 'available' | 'partial' | 'unavailable';
  missingDataNotice: string;

  researchScore: {
    overallScore: number | null;
    ratingLabel: 'Strong Fundamentals' | 'Solid Fundamentals' | 'Moderate / Mixed' | 'Weak / Elevated Risk' | 'Insufficient Data';
    dataCoveragePct: number;
    pillars: FundamentalPillarScore[];
    strengths: string[];
    watchouts: string[];
  };

  metrics: FundamentalMetricItem[];
  annualHistory: AnnualFinancialPoint[];
  cashFlowSummary: {
    positiveFcfYears: number;
    positiveOcfYears: number;
    totalYearsEvaluated: number;
    avgOcfToNetIncomeRatio: number | null;
  };
  piotroskiFScore?: number | null;
  gpaPct?: number | null;
  pegRatio?: number | null;

  source: string;
  computedAt: string;
}

export interface DashboardStatisticalSignal {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  sector: string;
  price: number | null;
  changePercent: number | null;
  statisticalScore: number;
  orientation: 'Favourable' | 'Neutral / Mixed' | 'Unfavourable';
  rsi14: number | null;
  emaAlignment: string;
  rs3MVsNifty: number | null;
  zScore20D: number | null;
  annualisedVolPct: number | null;
  topEvidence: string;
  asOfDate: string | null;
}

export interface DashboardSignalsResponse {
  positiveSignals: DashboardStatisticalSignal[];
  negativeSignals: DashboardStatisticalSignal[];
  evaluatedCount: number;
  benchmarkSymbol: string;
  computedAt: string;
  methodologyNote: string;
}

export interface ComparedStockEntry {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  exchange: string;
  sector: string;
  industry: string;
  price: number | null;
  changePercent: number | null;
  marketCap: number | null;
  fundamentalScore: number | null;
  fundamentalRating: string;
  statisticalScore: number | null;
  statisticalOrientation: string;
  fundamentals: {
    revenueGrowthPct: number | null;
    netProfitGrowthPct: number | null;
    eps: number | null;
    roePct: number | null;
    rocePct: number | null;
    debtToEquity: number | null;
    peRatio: number | null;
    pbRatio: number | null;
    operatingMarginPct: number | null;
    netProfitMarginPct: number | null;
    freeCashFlow: number | null;
    isFinancialSector: boolean;
  };
  technicals: {
    rsi14: number | null;
    macdHistogram: number | null;
    emaTrend: string;
    annualisedVolatilityPct: number | null;
    betaVsNifty: number | null;
    sharpeRatio: number | null;
    maxDrawdownPct: number | null;
    return1Y: number | null;
    rs3MVsNifty: number | null;
  };
  strengths: string[];
  weaknesses: string[];
}

export interface NormalizedSeriesPoint {
  date: string;
  [symbol: string]: string | number | null;
}

export interface StockComparisonResponse {
  symbols: string[];
  stocks: ComparedStockEntry[];
  normalizedSeries: NormalizedSeriesPoint[];
  comparisonSummary: string[];
  computedAt: string;
  source: string;
}
