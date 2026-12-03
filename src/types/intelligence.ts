export type SentimentLabel = 'positive' | 'neutral' | 'negative';

export type MacroEventCategory =
  | 'Central Banks (RBI / Fed)'
  | 'Crude Oil & Energy'
  | 'Currency & FX (USD/INR)'
  | 'Inflation & Macro Growth'
  | 'Geopolitics & Trade'
  | 'FII / DII & Market Flows'
  | 'Corporate & Earnings';

export type ImpactDirection = 'tailwind' | 'headwind' | 'mixed';
export type ImpactSeverity = 'high' | 'medium' | 'low';

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: string | null;
  category: MacroEventCategory;
  sentiment: SentimentLabel;
  sentimentScore: number; // -1.0 to +1.0
  confidence: number; // 0.0 to 1.0
  affectedSectors: string[];
  relatedSymbols: string[];
  duplicateCount: number;
  sentimentRationale: string;
}

export interface SectorSentimentBreakdown {
  sector: string;
  articleCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  avgScore: number; // -1.0 to +1.0
  bias: SentimentLabel;
}

export interface NewsFeedResponse {
  articles: NewsArticle[];
  totalFetched: number;
  deduplicatedCount: number;
  summary: {
    positiveCount: number;
    neutralCount: number;
    negativeCount: number;
    netSentimentScore: number; // -1.0 to +1.0
    overallBias: SentimentLabel;
    sentimentStats?: {
      mean: number;
      stdDev: number;
      skewness: number;
      dispersion: number;
      postCloseCount: number;
    };
  };
  sectorSentiment: SectorSentimentBreakdown[];
  classifierEngine: string;
  classifierNotice: string;
  querySymbol: string | null;
  sourcesUsed: string[];
  fetchedAt: string;
}

export interface MacroRegimeSignal {
  id: string;
  indicator: string;
  symbol: string;
  latestValue: string;
  changePercent: number | null;
  regime: 'supportive' | 'pressured' | 'elevated_risk' | 'neutral' | 'unavailable';
  indiaImplication: string;
}

export interface MacroEventItem {
  id: string;
  headline: string;
  source: string;
  url: string;
  publishedAt: string | null;
  category: MacroEventCategory;
  severity: ImpactSeverity;
  indiaImpact: ImpactDirection;
  sentimentScore: number;
  affectedSectors: string[];
  relatedSymbols: string[];
  transmissionSummary: string;
}

export interface SectorImpactRow {
  sector: string;
  impact: ImpactDirection;
  netScore: number; // -100 to +100
  pureMacroScore?: number; // -100 to +100 (macro-only without news blend)
  macroDrivers: string[];
  newsSentimentAvg: number | null;
  articleCount: number;
  proxySymbols: string[];
  rationale: string;
}

export interface GlobalEventsResponse {
  regimeSignals: MacroRegimeSignal[];
  events: MacroEventItem[];
  sectorImpacts: SectorImpactRow[];
  overallMacroTone: 'Constructive' | 'Cautious / Mixed' | 'Risk-Off / Pressured';
  macroSummary: string;
  classifierEngine: string;
  fetchedAt: string;
  dataNotice: string;
}

export interface GlobalBriefResponse {
  model: string;
  generatedAt: string;
  executiveSummary: string;
  keyTakeaways: string[];
  sectorsToWatch: Array<{
    sector: string;
    stance: ImpactDirection;
    reason: string;
  }>;
  riskWatchlist: string[];
  evidenceBasis: string;
}
