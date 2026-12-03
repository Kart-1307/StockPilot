import type {
  DashboardSignalsResponse,
  FundamentalAnalysisResponse,
  StockComparisonResponse,
  TechnicalAnalysisResponse,
} from '../../src/types/analysis.ts';
import type {
  GlobalMarketsResponse,
  IndianMarketsResponse,
  SearchResultItem,
  StockDetailResponse,
  StockHistoryResponse,
  StockSnapshot,
  Timeframe,
} from '../../src/types/market.ts';
import type { OHLCVBar } from '../../src/types/market.ts';

/**
 * Provider abstraction for StockPilot AI market data & Stage 2 analytics.
 * Allows seamless swapping between Yahoo Finance (initial historical experimentation)
 * and licensed NSE/BSE exchange feeds in future stages without changing API or UI contracts.
 */
export interface MarketDataProvider {
  readonly name: string;
  getIndianMarkets(forceRefresh?: boolean): Promise<IndianMarketsResponse>;
  getGlobalMarkets(forceRefresh?: boolean): Promise<GlobalMarketsResponse>;
  listStocks(params: {
    exchange?: 'NSE' | 'BSE' | 'ALL';
    sector?: string;
    includeQuotes?: boolean;
  }): Promise<StockSnapshot[]>;
  searchStocks(query: string, exchange?: 'NSE' | 'BSE' | 'ALL'): Promise<SearchResultItem[]>;
  getStockDetail(symbol: string): Promise<StockDetailResponse>;
  getStockHistory(symbol: string, timeframe: Timeframe): Promise<StockHistoryResponse>;
  getTechnicalAnalysis(symbol: string): Promise<TechnicalAnalysisResponse>;
  getFundamentalAnalysis(symbol: string): Promise<FundamentalAnalysisResponse>;
  compareStocks(symbols: string[]): Promise<StockComparisonResponse>;
  getDashboardSignals(forceRefresh?: boolean): Promise<DashboardSignalsResponse>;
  getDailyBars2Y(symbol: string): Promise<OHLCVBar[]>;
  getCacheStats(): { entries: number; ttlSeconds: number };
  clearCache(): void;
}
