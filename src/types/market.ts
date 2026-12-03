export type DataStatus = 'delayed' | 'historical' | 'unavailable';

export type ExchangeCode = 'NSE' | 'BSE' | 'INDEX' | 'GLOBAL';

export type Timeframe = '1D' | '1W' | '1M' | '3M' | '6M' | '1Y' | '5Y';

export type MarketDirection = 'advancing' | 'declining' | 'flat' | 'unavailable';

export interface MarketIndexQuote {
  id: string;
  symbol: string;
  displayName: string;
  category: 'indian_benchmark' | 'indian_sectoral' | 'global_equity' | 'macro_fx_commodity';
  region: string;
  currency: string;
  unit?: string;
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  direction: MarketDirection;
  timestamp: string | null;
  source: string;
  dataStatus: DataStatus;
  statusNote?: string;
}

export interface StockInstrument {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE';
  sector: string;
  industry: string;
  currency: string;
  isin?: string;
}

export interface StockSnapshot extends StockInstrument {
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  volume: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  timestamp: string | null;
  dataStatus: DataStatus;
  source: string;
}

export interface OHLCVBar {
  time: string; // YYYY-MM-DD for daily+, or unix seconds string for intraday
  timestamp: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number | null;
  volume: number;
}

export interface HistoricalReturns {
  return1D: number | null;
  return1W: number | null;
  return1M: number | null;
  return3M: number | null;
  return6M: number | null;
  return1Y: number | null;
}

export interface VolumeAnalysis {
  latestVolume: number | null;
  avgVolume20D: number | null;
  volumeRatio: number | null;
  volumeChangePercent: number | null;
}

export interface StockDetailResponse {
  instrument: StockInstrument;
  quote: {
    price: number | null;
    previousClose: number | null;
    open: number | null;
    dayHigh: number | null;
    dayLow: number | null;
    change: number | null;
    changePercent: number | null;
    week52High: number | null;
    week52Low: number | null;
    marketCap: number | null;
    exchangeTimezone: string | null;
    timestamp: string | null;
    source: string;
    dataStatus: DataStatus;
    statusNote?: string;
  };
  returns: HistoricalReturns;
  volumeAnalysis: VolumeAnalysis;
  corporateActionNote: string;
}

export interface StockHistoryResponse {
  symbol: string;
  companyName: string;
  exchange: string;
  currency: string;
  timeframe: Timeframe;
  interval: string;
  bars: OHLCVBar[];
  lastUpdated: string | null;
  source: string;
  dataStatus: DataStatus;
  isAdjusted: boolean;
  corporateActionNote: string;
  warning?: string;
}

export interface IndianMarketsResponse {
  benchmarks: MarketIndexQuote[];
  sectoral: MarketIndexQuote[];
  fetchedAt: string;
  provider: string;
  freshnessWarning: string;
}

export interface GlobalMarketsResponse {
  equities: MarketIndexQuote[];
  macroIndicators: MarketIndexQuote[];
  fetchedAt: string;
  provider: string;
  freshnessWarning: string;
}

export interface SystemHealthResponse {
  status: 'ok' | 'degraded';
  stage: string;
  activeProvider: string;
  backendMode: 'integrated-node' | 'fastapi-proxy';
  cacheTtlSeconds: number;
  cachedEntries: number;
  geminiConfigured: boolean;
  databaseConfigured: boolean;
  timestamp: string;
}

export interface SearchResultItem {
  symbol: string;
  shortSymbol: string;
  companyName: string;
  exchange: 'NSE' | 'BSE' | 'INDEX';
  sector: string;
  industry: string;
  source: 'curated' | 'yahoo_search';
}
