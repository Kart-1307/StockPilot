import type {
  AnnualFinancialPoint,
  ComparedStockEntry,
  DashboardSignalsResponse,
  DashboardStatisticalSignal,
  FundamentalAnalysisResponse,
  NormalizedSeriesPoint,
  StockComparisonResponse,
  TechnicalAnalysisResponse,
} from '../../src/types/analysis.ts';
import type {
  GlobalMarketsResponse,
  HistoricalReturns,
  IndianMarketsResponse,
  MarketDirection,
  MarketIndexQuote,
  OHLCVBar,
  SearchResultItem,
  StockDetailResponse,
  StockHistoryResponse,
  StockInstrument,
  StockSnapshot,
  Timeframe,
} from '../../src/types/market.ts';
import {
  buildFundamentalAnalysis,
  type RawYahooFundamentalBundle,
} from '../engines/fundamentalEngine.ts';
import { computeTechnicalAnalysis } from '../engines/statisticalEngine.ts';
import { BoundedTtlCache } from '../utils/cache.ts';
import type { MarketDataProvider } from './marketDataProvider.ts';
import {
  CURATED_INDIAN_STOCKS,
  DEFAULT_DASHBOARD_WATCH_SYMBOLS,
  GLOBAL_MARKET_INDICATORS,
  INDIAN_MARKET_INDICES,
  type MarketIndexDefinition,
} from './nseUniverse.ts';

interface YahooChartMeta {
  symbol?: string;
  currency?: string;
  exchangeName?: string;
  longName?: string;
  shortName?: string;
  regularMarketPrice?: number;
  previousClose?: number;
  chartPreviousClose?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  regularMarketTime?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  exchangeTimezoneName?: string;
  marketCap?: number;
}

interface YahooChartResult {
  meta?: YahooChartMeta;
  timestamp?: number[];
  indicators?: {
    quote?: Array<{
      open?: Array<number | null>;
      high?: Array<number | null>;
      low?: Array<number | null>;
      close?: Array<number | null>;
      volume?: Array<number | null>;
    }>;
    adjclose?: Array<{
      adjclose?: Array<number | null>;
    }>;
  };
}

interface YahooChartResponse {
  chart?: {
    result?: YahooChartResult[] | null;
    error?: { code?: string; description?: string } | null;
  };
}

interface YahooSearchResponse {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
    sector?: string;
    industry?: string;
  }>;
}

const SYMBOL_REGEX = /^[A-Za-z0-9^.=_\-&]{1,24}$/;
export const CORPORATE_ACTION_NOTE =
  'Historical daily/weekly closes reflect Yahoo Finance split adjustments; adjusted close values account for splits and dividends where available. Data is delayed/end-of-day and intended for personal research only.';

const TIMEFRAME_CONFIG: Record<Timeframe, { range: string; interval: string; intraday: boolean }> = {
  '1D': { range: '1d', interval: '5m', intraday: true },
  '1W': { range: '5d', interval: '15m', intraday: true },
  '1M': { range: '1mo', interval: '1d', intraday: false },
  '3M': { range: '3mo', interval: '1d', intraday: false },
  '6M': { range: '6mo', interval: '1d', intraday: false },
  '1Y': { range: '1y', interval: '1d', intraday: false },
  '5Y': { range: '5y', interval: '1wk', intraday: false },
};

export function sanitizeSymbol(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleaned)) {
    throw new Error('Invalid ticker symbol format.');
  }
  return cleaned;
}

export function roundNum(val: number | null | undefined, digits = 2): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

export function deriveDirection(change: number | null): MarketDirection {
  if (change === null) return 'unavailable';
  if (change > 0.0001) return 'advancing';
  if (change < -0.0001) return 'declining';
  return 'flat';
}

export function formatDateYYYYMMDD(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeReturnPct(latest: number | null, past: number | null): number | null {
  if (latest === null || past === null || past <= 0) return null;
  return roundNum(((latest - past) / past) * 100, 2);
}

export class YahooFinanceProvider implements MarketDataProvider {
  readonly name: string = 'Yahoo Finance (Delayed & Historical EOD)';
  protected readonly cache: BoundedTtlCache<unknown>;
  protected readonly isDemoMode: boolean;

  constructor(ttlSeconds = 180, mode: 'yahoo' | 'demo' = 'yahoo') {
    const ttlMs = Math.max(30, ttlSeconds) * 1000;
    this.cache = new BoundedTtlCache<unknown>(ttlMs, 600);
    this.isDemoMode = mode === 'demo';
  }

  getCacheStats(): { entries: number; ttlSeconds: number } {
    const st = this.cache.stats();
    return { entries: st.entries, ttlSeconds: st.ttlSeconds };
  }

  clearCache(): void {
    this.cache.clear();
  }

  private async fetchYahooChart(symbol: string, range: string, interval: string): Promise<YahooChartResult | null> {
    if (this.isDemoMode) {
      return null;
    }

    const safeSymbol = sanitizeSymbol(symbol);
    const cacheKey = `chart:${safeSymbol}:${range}:${interval}`;
    return this.cache.getOrLoad<YahooChartResult | null>(
      cacheKey,
      async () => {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(safeSymbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&includePrePost=false`;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 9000);

        try {
          const response = await fetch(url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)',
              Accept: 'application/json',
            },
          });
          if (!response.ok) {
            return null;
          }
          const payload = (await response.json()) as YahooChartResponse;
          return payload.chart?.result?.[0] ?? null;
        } catch {
          return null;
        } finally {
          clearTimeout(timeoutId);
        }
      },
      { shouldCache: (res) => res !== null }
    );
  }

  private parseBars(result: YahooChartResult | null, intraday: boolean): OHLCVBar[] {
    if (!result?.timestamp || !result.indicators?.quote?.[0]) return [];
    const timestamps = result.timestamp;
    const quote = result.indicators.quote[0];
    const adjCloses = result.indicators.adjclose?.[0]?.adjclose ?? [];

    const dedup = new Map<string, OHLCVBar>();
    for (let i = 0; i < timestamps.length; i += 1) {
      const ts = timestamps[i];
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i] ?? 0;

      if (
        typeof ts !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c)
      ) {
        continue;
      }

      const timeKey = intraday ? String(ts) : formatDateYYYYMMDD(ts);
      const rawAdj = adjCloses[i];

      dedup.set(timeKey, {
        time: timeKey,
        timestamp: ts,
        open: roundNum(o, 2)!,
        high: roundNum(h, 2)!,
        low: roundNum(l, 2)!,
        close: roundNum(c, 2)!,
        adjClose: typeof rawAdj === 'number' && Number.isFinite(rawAdj) ? roundNum(rawAdj, 2) : null,
        volume: typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0,
      });
    }

    return Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  protected async fetchIndexQuote(def: MarketIndexDefinition): Promise<MarketIndexQuote> {
    if (def.requiresLicensedFeed) {
      return {
        id: def.id,
        symbol: def.symbol,
        displayName: def.displayName,
        category: def.category,
        region: def.region,
        currency: def.currency,
        unit: def.unit,
        price: null,
        previousClose: null,
        change: null,
        changePercent: null,
        dayHigh: null,
        dayLow: null,
        direction: 'unavailable',
        timestamp: null,
        source: 'Unavailable (Licensed Feed Required)',
        dataStatus: 'unavailable',
        statusNote: def.unavailableReason,
      };
    }

    const chart = await this.fetchYahooChart(def.symbol, '5d', '1d');
    const meta = chart?.meta;
    const bars = this.parseBars(chart, false);

    if (!meta && bars.length === 0) {
      return {
        id: def.id,
        symbol: def.symbol,
        displayName: def.displayName,
        category: def.category,
        region: def.region,
        currency: def.currency,
        unit: def.unit,
        price: null,
        previousClose: null,
        change: null,
        changePercent: null,
        dayHigh: null,
        dayLow: null,
        direction: 'unavailable',
        timestamp: null,
        source: this.isDemoMode ? 'Offline Demo Mode (No Fabricated Prices)' : this.name,
        dataStatus: 'unavailable',
        statusNote: this.isDemoMode
          ? 'Demo mode active: live quotes disabled to avoid fabricating prices.'
          : 'Latest market feed temporarily unavailable from upstream source.',
      };
    }

    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;

    const price = roundNum(meta?.regularMarketPrice ?? latestBar?.close ?? null, 2);
    const previousClose = roundNum(
      prevBar?.close ?? meta?.previousClose ?? meta?.chartPreviousClose ?? null,
      2
    );
    const change = price !== null && previousClose !== null ? roundNum(price - previousClose, 2) : null;
    const changePercent =
      change !== null && previousClose !== null && previousClose !== 0
        ? roundNum((change / previousClose) * 100, 2)
        : null;

    const tsSec = meta?.regularMarketTime ?? latestBar?.timestamp ?? null;
    const timestamp = tsSec ? new Date(tsSec * 1000).toISOString() : null;

    return {
      id: def.id,
      symbol: def.symbol,
      displayName: def.displayName,
      category: def.category,
      region: def.region,
      currency: meta?.currency || def.currency,
      unit: def.unit,
      price,
      previousClose,
      change,
      changePercent,
      dayHigh: roundNum(meta?.regularMarketDayHigh ?? latestBar?.high ?? null, 2),
      dayLow: roundNum(meta?.regularMarketDayLow ?? latestBar?.low ?? null, 2),
      direction: deriveDirection(change),
      timestamp,
      source: this.name,
      dataStatus: 'delayed',
    };
  }

  async getIndianMarkets(forceRefresh = false): Promise<IndianMarketsResponse> {
    const cacheKey = 'markets:indian';
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const quotes = await Promise.all(INDIAN_MARKET_INDICES.map((def) => this.fetchIndexQuote(def)));
        return {
          benchmarks: quotes.filter((q) => q.category === 'indian_benchmark'),
          sectoral: quotes.filter((q) => q.category === 'indian_sectoral'),
          fetchedAt: new Date().toISOString(),
          provider: this.isDemoMode ? 'Demo Mode (No Fabricated Live Data)' : this.name,
          freshnessWarning:
            'Exchange quotes via Yahoo Finance are delayed or end-of-day. Always verify latest timestamps before research decisions.',
        };
      },
      { forceRefresh }
    );
  }

  async getGlobalMarkets(forceRefresh = false): Promise<GlobalMarketsResponse> {
    const cacheKey = 'markets:global';
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const quotes = await Promise.all(GLOBAL_MARKET_INDICATORS.map((def) => this.fetchIndexQuote(def)));
        return {
          equities: quotes.filter((q) => q.category === 'global_equity'),
          macroIndicators: quotes.filter((q) => q.category === 'macro_fx_commodity'),
          fetchedAt: new Date().toISOString(),
          provider: this.isDemoMode ? 'Demo Mode (No Fabricated Live Data)' : this.name,
          freshnessWarning:
            'Global indices, FX rates, and commodity futures reflect latest delayed/settlement data from Yahoo Finance. GIFT Nifty requires a licensed NSE IX feed.',
        };
      },
      { forceRefresh }
    );
  }

  async listStocks(params: {
    exchange?: 'NSE' | 'BSE' | 'ALL';
    sector?: string;
    includeQuotes?: boolean;
  }): Promise<StockSnapshot[]> {
    const exchange = params.exchange ?? 'ALL';
    const sectorFilter = params.sector?.trim().toLowerCase();

    let filtered = CURATED_INDIAN_STOCKS.filter((s) => {
      if (exchange !== 'ALL' && s.exchange !== exchange) return false;
      if (sectorFilter && sectorFilter !== 'all' && s.sector.toLowerCase() !== sectorFilter) return false;
      return true;
    });

    if (!params.includeQuotes) {
      return filtered.map((inst) => ({
        ...inst,
        price: null,
        previousClose: null,
        change: null,
        changePercent: null,
        volume: null,
        dayHigh: null,
        dayLow: null,
        timestamp: null,
        dataStatus: 'historical',
        source: this.name,
      }));
    }

    // Prioritize dashboard watch symbols if unfiltered so latency remains crisp
    const targetList =
      exchange === 'ALL' && !sectorFilter
        ? CURATED_INDIAN_STOCKS.filter((s) => DEFAULT_DASHBOARD_WATCH_SYMBOLS.includes(s.symbol))
        : filtered.slice(0, 16);

    const snapshots = await Promise.all(
      targetList.map(async (inst): Promise<StockSnapshot> => {
        let chart: YahooChartResult | null = null;
        try {
          chart = await this.fetchYahooChart(inst.symbol, '5d', '1d');
        } catch {
          chart = null;
        }
        const meta = chart?.meta;
        const bars = this.parseBars(chart, false);
        const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
        const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;

        if (!meta && !latestBar) {
          return {
            ...inst,
            price: null,
            previousClose: null,
            change: null,
            changePercent: null,
            volume: null,
            dayHigh: null,
            dayLow: null,
            timestamp: null,
            dataStatus: 'unavailable',
            source: this.name,
          };
        }

        const price = roundNum(meta?.regularMarketPrice ?? latestBar?.close ?? null, 2);
        const previousClose = roundNum(
          prevBar?.close ?? meta?.previousClose ?? meta?.chartPreviousClose ?? null,
          2
        );
        const change = price !== null && previousClose !== null ? roundNum(price - previousClose, 2) : null;
        const changePercent =
          change !== null && previousClose !== null && previousClose !== 0
            ? roundNum((change / previousClose) * 100, 2)
            : null;
        const tsSec = meta?.regularMarketTime ?? latestBar?.timestamp ?? null;

        return {
          ...inst,
          price,
          previousClose,
          change,
          changePercent,
          volume: meta?.regularMarketVolume ?? latestBar?.volume ?? null,
          dayHigh: roundNum(meta?.regularMarketDayHigh ?? latestBar?.high ?? null, 2),
          dayLow: roundNum(meta?.regularMarketDayLow ?? latestBar?.low ?? null, 2),
          timestamp: tsSec ? new Date(tsSec * 1000).toISOString() : null,
          dataStatus: 'delayed',
          source: this.name,
        };
      })
    );

    return snapshots;
  }

  async searchStocks(query: string, exchange: 'NSE' | 'BSE' | 'ALL' = 'ALL'): Promise<SearchResultItem[]> {
    const q = query.trim();
    const lower = q.toLowerCase();

    const curatedMatches: SearchResultItem[] = CURATED_INDIAN_STOCKS.filter((s) => {
      if (exchange !== 'ALL' && s.exchange !== exchange) return false;
      if (!lower) return true;
      return (
        s.symbol.toLowerCase().includes(lower) ||
        s.shortSymbol.toLowerCase().includes(lower) ||
        s.companyName.toLowerCase().includes(lower) ||
        s.sector.toLowerCase().includes(lower)
      );
    }).map((s) => ({
      symbol: s.symbol,
      shortSymbol: s.shortSymbol,
      companyName: s.companyName,
      exchange: s.exchange,
      sector: s.sector,
      industry: s.industry,
      source: 'curated',
    }));

    if (!q || q.length < 2 || this.isDemoMode) {
      return curatedMatches.slice(0, 20);
    }

    // Supplement with live Yahoo Finance search filtered strictly to NSE (.NS) and BSE (.BO)
    const cacheKey = `search:${lower}:${exchange}`;
    const remoteMatches = await this.cache.getOrLoad<SearchResultItem[]>(
      cacheKey,
      async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        try {
          const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0`;
          const resp = await fetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)' },
          });
          if (!resp.ok) return [];
          const data = (await resp.json()) as YahooSearchResponse;
          return (data.quotes ?? [])
            .filter((item) => {
              const sym = item.symbol ?? '';
              const isNS = sym.endsWith('.NS');
              const isBO = sym.endsWith('.BO');
              if (!isNS && !isBO) return false;
              if (exchange === 'NSE' && !isNS) return false;
              if (exchange === 'BSE' && !isBO) return false;
              return true;
            })
            .map((item) => {
              const sym = item.symbol!;
              const isNS = sym.endsWith('.NS');
              return {
                symbol: sym,
                shortSymbol: sym.replace(/\.(NS|BO)$/i, ''),
                companyName: item.longname || item.shortname || sym,
                exchange: isNS ? 'NSE' : 'BSE',
                sector: item.sector || 'Indian Equities',
                industry: item.industry || (isNS ? 'NSE Listed Security' : 'BSE Listed Security'),
                source: 'yahoo_search' as const,
              };
            });
        } catch {
          return [];
        } finally {
          clearTimeout(timeoutId);
        }
      },
      { ttlMs: 300_000, shouldCache: (items) => items.length > 0 }
    );

    const seen = new Set<string>();
    const combined: SearchResultItem[] = [];
    for (const item of [...curatedMatches, ...remoteMatches]) {
      if (!seen.has(item.symbol)) {
        seen.add(item.symbol);
        combined.push(item);
      }
    }

    return combined.slice(0, 20);
  }

  protected resolveInstrument(symbol: string, meta?: YahooChartMeta): StockInstrument {
    const safe = sanitizeSymbol(symbol);
    const known = CURATED_INDIAN_STOCKS.find((s) => s.symbol === safe);
    if (known) return known;

    const indexDef = [...INDIAN_MARKET_INDICES, ...GLOBAL_MARKET_INDICATORS].find((i) => i.symbol === safe);
    if (indexDef) {
      return {
        symbol: indexDef.symbol,
        shortSymbol: indexDef.displayName,
        companyName: indexDef.displayName,
        exchange: indexDef.symbol.includes('BSE') ? 'BSE' : 'NSE',
        sector: 'Market Index',
        industry: indexDef.region,
        currency: indexDef.currency,
      };
    }

    const isBSE = safe.endsWith('.BO');
    return {
      symbol: safe,
      shortSymbol: safe.replace(/\.(NS|BO)$/i, ''),
      companyName: meta?.longName || meta?.shortName || safe,
      exchange: isBSE ? 'BSE' : 'NSE',
      sector: 'Unclassified (Stage 2 Fundamental Enrichment)',
      industry: isBSE ? 'BSE Listed Equity' : 'NSE Listed Equity',
      currency: meta?.currency || 'INR',
    };
  }

  async getStockDetail(symbol: string): Promise<StockDetailResponse> {
    const safe = sanitizeSymbol(symbol);
    const chart1Y = await this.fetchYahooChart(safe, '1y', '1d');
    const meta = chart1Y?.meta;
    const bars = this.parseBars(chart1Y, false);
    const instrument = this.resolveInstrument(safe, meta);

    if (!meta && bars.length === 0) {
      return {
        instrument,
        quote: {
          price: null,
          previousClose: null,
          open: null,
          dayHigh: null,
          dayLow: null,
          change: null,
          changePercent: null,
          week52High: null,
          week52Low: null,
          marketCap: null,
          exchangeTimezone: null,
          timestamp: null,
          source: this.isDemoMode ? 'Offline Demo Mode' : this.name,
          dataStatus: 'unavailable',
          statusNote: 'Unable to retrieve historical price data for this symbol from upstream source.',
        },
        returns: {
          return1D: null,
          return1W: null,
          return1M: null,
          return3M: null,
          return6M: null,
          return1Y: null,
        },
        volumeAnalysis: {
          latestVolume: null,
          avgVolume20D: null,
          volumeRatio: null,
          volumeChangePercent: null,
        },
        corporateActionNote: CORPORATE_ACTION_NOTE,
      };
    }

    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;

    const latestPrice = roundNum(meta?.regularMarketPrice ?? latestBar?.close ?? null, 2);
    const previousClose = roundNum(
      prevBar?.close ?? meta?.previousClose ?? meta?.chartPreviousClose ?? null,
      2
    );
    const change =
      latestPrice !== null && previousClose !== null ? roundNum(latestPrice - previousClose, 2) : null;
    const changePercent =
      change !== null && previousClose !== null && previousClose !== 0
        ? roundNum((change / previousClose) * 100, 2)
        : null;

    // Historical period returns computed strictly from real trading sessions
    const n = bars.length;
    const priceAtOffset = (tradingDaysAgo: number): number | null => {
      if (n <= tradingDaysAgo) return n > 0 ? bars[0].close : null;
      return bars[n - 1 - tradingDaysAgo]?.close ?? null;
    };

    const returns: HistoricalReturns = {
      return1D: changePercent,
      return1W: n >= 6 ? computeReturnPct(latestPrice, priceAtOffset(5)) : null,
      return1M: n >= 22 ? computeReturnPct(latestPrice, priceAtOffset(21)) : null,
      return3M: n >= 64 ? computeReturnPct(latestPrice, priceAtOffset(63)) : null,
      return6M: n >= 127 ? computeReturnPct(latestPrice, priceAtOffset(126)) : null,
      return1Y: n >= 200 ? computeReturnPct(latestPrice, bars[0].close) : null,
    };

    // Volume analysis from latest 20 trading sessions
    const volBars = bars.filter((b) => b.volume > 0);
    const recent20 = volBars.slice(-20);
    const latestVolume = meta?.regularMarketVolume ?? latestBar?.volume ?? null;
    const avgVolume20D =
      recent20.length > 0
        ? Math.round(recent20.reduce((sum, b) => sum + b.volume, 0) / recent20.length)
        : null;
    const volumeRatio =
      latestVolume !== null && avgVolume20D !== null && avgVolume20D > 0
        ? roundNum(latestVolume / avgVolume20D, 2)
        : null;
    const volumeChangePercent =
      latestVolume !== null && avgVolume20D !== null && avgVolume20D > 0
        ? roundNum(((latestVolume - avgVolume20D) / avgVolume20D) * 100, 1)
        : null;

    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const week52High = roundNum(meta?.fiftyTwoWeekHigh ?? (highs.length ? Math.max(...highs) : null), 2);
    const week52Low = roundNum(meta?.fiftyTwoWeekLow ?? (lows.length ? Math.min(...lows) : null), 2);

    const tsSec = meta?.regularMarketTime ?? latestBar?.timestamp ?? null;

    return {
      instrument,
      quote: {
        price: latestPrice,
        previousClose,
        open: roundNum(latestBar?.open ?? null, 2),
        dayHigh: roundNum(meta?.regularMarketDayHigh ?? latestBar?.high ?? null, 2),
        dayLow: roundNum(meta?.regularMarketDayLow ?? latestBar?.low ?? null, 2),
        change,
        changePercent,
        week52High,
        week52Low,
        marketCap: typeof meta?.marketCap === 'number' ? meta.marketCap : null,
        exchangeTimezone: meta?.exchangeTimezoneName ?? 'Asia/Kolkata',
        timestamp: tsSec ? new Date(tsSec * 1000).toISOString() : null,
        source: this.name,
        dataStatus: 'delayed',
      },
      returns,
      volumeAnalysis: {
        latestVolume,
        avgVolume20D,
        volumeRatio,
        volumeChangePercent,
      },
      corporateActionNote: CORPORATE_ACTION_NOTE,
    };
  }

  async getStockHistory(symbol: string, timeframe: Timeframe): Promise<StockHistoryResponse> {
    const safe = sanitizeSymbol(symbol);
    const cfg = TIMEFRAME_CONFIG[timeframe] ?? TIMEFRAME_CONFIG['6M'];
    const chart = await this.fetchYahooChart(safe, cfg.range, cfg.interval);
    const meta = chart?.meta;
    const bars = this.parseBars(chart, cfg.intraday);
    const instrument = this.resolveInstrument(safe, meta);

    const lastBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const tsSec = meta?.regularMarketTime ?? lastBar?.timestamp ?? null;

    return {
      symbol: safe,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      currency: meta?.currency || instrument.currency,
      timeframe,
      interval: cfg.interval,
      bars,
      lastUpdated: tsSec ? new Date(tsSec * 1000).toISOString() : null,
      source: this.isDemoMode ? 'Offline Demo Mode' : this.name,
      dataStatus: bars.length > 0 ? (cfg.intraday ? 'delayed' : 'historical') : 'unavailable',
      isAdjusted: !cfg.intraday,
      corporateActionNote: CORPORATE_ACTION_NOTE,
      warning:
        bars.length === 0
          ? 'No historical OHLCV bars were returned for this timeframe. Exchanges may be closed or the symbol may require an exchange suffix (.NS or .BO).'
          : undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Statistical / Technical Analysis, Fundamental Filings & Comparison
  // ---------------------------------------------------------------------------

  private yahooAuthSession: { cookie: string; crumb: string; expiresAt: number } | null = null;
  private yahooCrumbInflight: Promise<{ cookie: string; crumb: string } | null> | null = null;

  private async getYahooCrumbSession(): Promise<{ cookie: string; crumb: string } | null> {
    if (this.isDemoMode) return null;
    if (this.yahooAuthSession && Date.now() < this.yahooAuthSession.expiresAt) {
      return { cookie: this.yahooAuthSession.cookie, crumb: this.yahooAuthSession.crumb };
    }
    if (this.yahooCrumbInflight) {
      return this.yahooCrumbInflight;
    }

    const task = (async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      try {
        const r1 = await fetch('https://fc.yahoo.com', {
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)' },
        });
        const rawCookies =
          typeof r1.headers.getSetCookie === 'function'
            ? r1.headers.getSetCookie()
            : [r1.headers.get('set-cookie')].filter((x): x is string => Boolean(x));
        const cookie = rawCookies.map((c) => c.split(';')[0]).join('; ');
        if (!cookie) return null;

        const r2 = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)',
            Cookie: cookie,
          },
        });
        if (!r2.ok) return null;
        const crumb = (await r2.text()).trim();
        if (!crumb || crumb.includes('<')) return null;

        this.yahooAuthSession = {
          cookie,
          crumb,
          expiresAt: Date.now() + 20 * 60_000,
        };
        return { cookie, crumb };
      } catch {
        return null;
      } finally {
        clearTimeout(timeoutId);
      }
    })();

    this.yahooCrumbInflight = task;
    try {
      return await task;
    } finally {
      if (this.yahooCrumbInflight === task) {
        this.yahooCrumbInflight = null;
      }
    }
  }

  private async fetchFundamentalsTimeseries(symbol: string): Promise<{
    annualHistory: AnnualFinancialPoint[];
    latestEBIT: number | null;
    latestTotalAssets: number | null;
    latestCurrentLiabilities: number | null;
    latestAnnualAsOf: string | null;
  }> {
    if (this.isDemoMode) {
      return {
        annualHistory: [],
        latestEBIT: null,
        latestTotalAssets: null,
        latestCurrentLiabilities: null,
        latestAnnualAsOf: null,
      };
    }

    const safe = sanitizeSymbol(symbol);
    const cacheKey = `fund-ts:${safe}`;
    return this.cache.getOrLoad(
      cacheKey,
      async () => {

    const types = [
      'annualTotalRevenue',
      'annualNetIncome',
      'annualEBIT',
      'annualTotalAssets',
      'annualCurrentLiabilities',
      'annualOperatingCashFlow',
      'annualFreeCashFlow',
    ].join(',');

    const period1 = Math.floor(Date.now() / 1000) - 5 * 365 * 86400;
    const period2 = Math.floor(Date.now() / 1000) + 86400;
    const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(safe)}?type=${types}&period1=${period1}&period2=${period2}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)' },
      });
      if (!resp.ok) {
        return {
          annualHistory: [],
          latestEBIT: null,
          latestTotalAssets: null,
          latestCurrentLiabilities: null,
          latestAnnualAsOf: null,
        };
      }
      const json = (await resp.json()) as {
        timeseries?: {
          result?: Array<Record<string, unknown>>;
        };
      };

      const byDate = new Map<
        string,
        {
          revenue: number | null;
          netIncome: number | null;
          operatingCashFlow: number | null;
          freeCashFlow: number | null;
          ebit: number | null;
          totalAssets: number | null;
          currentLiabilities: number | null;
        }
      >();

      const getOrCreate = (asOfDate: string) => {
        const existing = byDate.get(asOfDate);
        if (existing) return existing;
        const fresh = {
          revenue: null,
          netIncome: null,
          operatingCashFlow: null,
          freeCashFlow: null,
          ebit: null,
          totalAssets: null,
          currentLiabilities: null,
        };
        byDate.set(asOfDate, fresh);
        return fresh;
      };

      for (const item of json.timeseries?.result ?? []) {
        const meta = item.meta as { type?: string[] } | undefined;
        const metricKey = meta?.type?.[0];
        if (!metricKey) continue;
        const rows = item[metricKey] as
          | Array<{ asOfDate?: string; reportedValue?: { raw?: number } }>
          | undefined;
        if (!Array.isArray(rows)) continue;

        for (const r of rows) {
          if (!r?.asOfDate) continue;
          const val = typeof r.reportedValue?.raw === 'number' && Number.isFinite(r.reportedValue.raw)
            ? r.reportedValue.raw
            : null;
          if (val === null) continue;
          const bucket = getOrCreate(r.asOfDate);
          if (metricKey === 'annualTotalRevenue') bucket.revenue = val;
          else if (metricKey === 'annualNetIncome') bucket.netIncome = val;
          else if (metricKey === 'annualOperatingCashFlow') bucket.operatingCashFlow = val;
          else if (metricKey === 'annualFreeCashFlow') bucket.freeCashFlow = val;
          else if (metricKey === 'annualEBIT') bucket.ebit = val;
          else if (metricKey === 'annualTotalAssets') bucket.totalAssets = val;
          else if (metricKey === 'annualCurrentLiabilities') bucket.currentLiabilities = val;
        }
      }

      const sortedDates = Array.from(byDate.keys()).sort();
      const annualHistory: AnnualFinancialPoint[] = sortedDates.map((asOfDate) => {
        const b = byDate.get(asOfDate)!;
        const yr = asOfDate.slice(0, 4);
        return {
          fiscalYear: `FY${yr.slice(2)}`,
          asOfDate,
          revenue: b.revenue,
          netIncome: b.netIncome,
          operatingCashFlow: b.operatingCashFlow,
          freeCashFlow: b.freeCashFlow,
          ebit: b.ebit,
        };
      });

      let latestEBIT: number | null = null;
      let latestTotalAssets: number | null = null;
      let latestCurrentLiabilities: number | null = null;
      let latestAnnualAsOf: string | null = null;
      for (let i = sortedDates.length - 1; i >= 0; i -= 1) {
        const dt = sortedDates[i];
        const b = byDate.get(dt)!;
        if (latestAnnualAsOf === null) latestAnnualAsOf = dt;
        if (latestEBIT === null && b.ebit !== null) latestEBIT = b.ebit;
        if (latestTotalAssets === null && b.totalAssets !== null) latestTotalAssets = b.totalAssets;
        if (latestCurrentLiabilities === null && b.currentLiabilities !== null) {
          latestCurrentLiabilities = b.currentLiabilities;
        }
      }

      return {
        annualHistory,
        latestEBIT,
        latestTotalAssets,
        latestCurrentLiabilities,
        latestAnnualAsOf,
      };
    } catch {
      return {
        annualHistory: [],
        latestEBIT: null,
        latestTotalAssets: null,
        latestCurrentLiabilities: null,
        latestAnnualAsOf: null,
      };
    } finally {
      clearTimeout(timeoutId);
    }
      },
      {
        ttlMs: 900_000,
        shouldCache: (res) => res.annualHistory.length > 0 || res.latestAnnualAsOf !== null,
      }
    );
  }

  async getTechnicalAnalysis(symbol: string): Promise<TechnicalAnalysisResponse> {
    const safe = sanitizeSymbol(symbol);
    const cacheKey = `analysis:tech:${safe}`;
    return this.cache.getOrLoad(cacheKey, async () => {
      // Fetch 2Y daily bars so EMA 200 / SMA 200 & 1Y rolling metrics have full warm-up history
      const [stockChart, niftyChart] = await Promise.all([
        this.fetchYahooChart(safe, '2y', '1d'),
        this.fetchYahooChart('^NSEI', '2y', '1d'),
      ]);

      const stockBars = this.parseBars(stockChart, false);
      const benchmarkBars = this.parseBars(niftyChart, false);
      const instrument = this.resolveInstrument(safe, stockChart?.meta);

      return computeTechnicalAnalysis({
        instrument,
        stockBars,
        benchmarkBars,
        benchmarkSymbol: '^NSEI',
        source: this.isDemoMode ? 'Offline Demo Mode' : this.name,
      });
    });
  }

  async getFundamentalAnalysis(symbol: string): Promise<FundamentalAnalysisResponse> {
    const safe = sanitizeSymbol(symbol);
    const cacheKey = `analysis:fund:${safe}`;
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const instrument = this.resolveInstrument(safe);

    const [session, tsData] = await Promise.all([
      this.getYahooCrumbSession(),
      this.fetchFundamentalsTimeseries(safe),
    ]);

    let summaryResult: Record<string, Record<string, unknown>> | null = null;
    if (session && !this.isDemoMode) {
      const modules = 'financialData,defaultKeyStatistics,summaryDetail,assetProfile';
      const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(safe)}?modules=${modules}&crumb=${encodeURIComponent(session.crumb)}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)',
            Cookie: session.cookie,
          },
        });
        if (resp.ok) {
          const payload = (await resp.json()) as {
            quoteSummary?: { result?: Array<Record<string, Record<string, unknown>>> };
          };
          summaryResult = payload.quoteSummary?.result?.[0] ?? null;
        } else if (resp.status === 401) {
          this.yahooAuthSession = null;
        }
      } catch {
        summaryResult = null;
      } finally {
        clearTimeout(timeoutId);
      }
    }

    const extractRaw = (section: string, field: string): number | null => {
      const node = summaryResult?.[section]?.[field] as { raw?: number } | number | undefined;
      if (typeof node === 'number' && Number.isFinite(node)) return node;
      if (node && typeof node === 'object' && typeof node.raw === 'number' && Number.isFinite(node.raw)) {
        return node.raw;
      }
      return null;
    };

    const extractFmt = (section: string, field: string): string | null => {
      const node = summaryResult?.[section]?.[field] as { fmt?: string } | string | undefined;
      if (typeof node === 'string') return node;
      if (node && typeof node === 'object' && typeof node.fmt === 'string') return node.fmt;
      return null;
    };

    const toPct = (val: number | null): number | null => (val !== null ? roundNum(val * 100, 2) : null);

    // Yahoo Finance returns debtToEquity as percentage (e.g. 44.32 means 0.44x)
    const dtePct = extractRaw('financialData', 'debtToEquity');
    const debtToEquityRatio = dtePct !== null ? roundNum(dtePct / 100, 2) : null;

    const bundle: RawYahooFundamentalBundle = {
      sector: (summaryResult?.assetProfile?.sector as string | undefined) || undefined,
      industry: (summaryResult?.assetProfile?.industry as string | undefined) || undefined,
      marketCap: extractRaw('summaryDetail', 'marketCap'),
      peRatio: roundNum(extractRaw('summaryDetail', 'trailingPE'), 2),
      pbRatio: roundNum(extractRaw('defaultKeyStatistics', 'priceToBook'), 2),
      eps: roundNum(extractRaw('defaultKeyStatistics', 'trailingEps'), 2),
      roePct: toPct(extractRaw('financialData', 'returnOnEquity')),
      debtToEquityRatio,
      operatingMarginPct: toPct(extractRaw('financialData', 'operatingMargins')),
      netProfitMarginPct: toPct(extractRaw('financialData', 'profitMargins')),
      revenueGrowthPct: toPct(extractRaw('financialData', 'revenueGrowth')),
      earningsGrowthPct: toPct(extractRaw('financialData', 'earningsGrowth')),
      freeCashFlow: extractRaw('financialData', 'freeCashflow'),
      operatingCashFlow: extractRaw('financialData', 'operatingCashflow'),
      mostRecentQuarter: extractFmt('defaultKeyStatistics', 'mostRecentQuarter'),
      lastFiscalYearEnd: extractFmt('defaultKeyStatistics', 'lastFiscalYearEnd'),
      annualHistory: tsData.annualHistory,
      latestEBIT: tsData.latestEBIT,
      latestTotalAssets: tsData.latestTotalAssets,
      latestCurrentLiabilities: tsData.latestCurrentLiabilities,
      latestAnnualAsOf: tsData.latestAnnualAsOf,
      source: this.isDemoMode
        ? 'Offline Demo Mode (No Fabricated Filings)'
        : 'Yahoo Finance / Corporate Financial Filings',
    };

        return buildFundamentalAnalysis(instrument, bundle);
      },
      { ttlMs: 600_000 }
    );
  }

  async compareStocks(symbols: string[]): Promise<StockComparisonResponse> {
    const cleanSymbols = Array.from(new Set(symbols.map((s) => sanitizeSymbol(s)))).slice(0, 4);

    const perStock = await Promise.all(
      cleanSymbols.map(async (sym) => {
        const [tech, fund, detail] = await Promise.all([
          this.getTechnicalAnalysis(sym),
          this.getFundamentalAnalysis(sym),
          this.getStockDetail(sym),
        ]);
        return { sym, tech, fund, detail };
      })
    );

    const findMetricVal = (fund: FundamentalAnalysisResponse, key: string): number | null =>
      fund.metrics.find((m) => m.key === key)?.value ?? null;

    const stocks: ComparedStockEntry[] = perStock.map(({ tech, fund, detail }) => {
      const ema50 = tech.technicalIndicators.ema.ema50;
      const ema200 = tech.technicalIndicators.ema.ema200;
      const px = tech.latestPrice;
      let emaTrend = 'Mixed';
      if (px !== null && ema50 !== null && ema200 !== null) {
        if (px > ema50 && ema50 > ema200) emaTrend = 'Bullish (>EMA50/200)';
        else if (px < ema50 && ema50 < ema200) emaTrend = 'Bearish (<EMA50/200)';
      }

      const strengths: string[] = [
        ...fund.researchScore.strengths.slice(0, 2),
        ...tech.statisticalScore.supportingFactors.slice(0, 2),
      ];
      const weaknesses: string[] = [
        ...fund.researchScore.watchouts.slice(0, 2),
        ...tech.statisticalScore.cautionFactors.slice(0, 2),
      ];

      return {
        symbol: detail.instrument.symbol,
        shortSymbol: detail.instrument.shortSymbol,
        companyName: detail.instrument.companyName,
        exchange: detail.instrument.exchange,
        sector: fund.sector || detail.instrument.sector,
        industry: fund.industry || detail.instrument.industry,
        price: detail.quote.price,
        changePercent: detail.quote.changePercent,
        marketCap: fund.marketCap ?? detail.quote.marketCap,
        fundamentalScore: fund.researchScore.overallScore,
        fundamentalRating: fund.researchScore.ratingLabel,
        statisticalScore: tech.statisticalScore.score,
        statisticalOrientation: tech.statisticalScore.orientation,
        fundamentals: {
          revenueGrowthPct: findMetricVal(fund, 'revenueGrowth'),
          netProfitGrowthPct: findMetricVal(fund, 'netProfitGrowth'),
          eps: findMetricVal(fund, 'eps'),
          roePct: findMetricVal(fund, 'roe'),
          rocePct: findMetricVal(fund, 'roce'),
          debtToEquity: findMetricVal(fund, 'debtToEquity'),
          peRatio: findMetricVal(fund, 'peRatio'),
          pbRatio: findMetricVal(fund, 'pbRatio'),
          operatingMarginPct: findMetricVal(fund, 'operatingMargin'),
          netProfitMarginPct: findMetricVal(fund, 'netProfitMargin'),
          freeCashFlow: findMetricVal(fund, 'freeCashFlow'),
          isFinancialSector: fund.isFinancialSector,
        },
        technicals: {
          rsi14: tech.technicalIndicators.rsi14,
          macdHistogram: tech.technicalIndicators.macd.histogram,
          emaTrend,
          annualisedVolatilityPct: tech.statisticalMetrics.annualisedVolatilityPct,
          betaVsNifty: tech.statisticalMetrics.betaVsNifty,
          sharpeRatio: tech.statisticalMetrics.sharpeRatio,
          maxDrawdownPct: tech.statisticalMetrics.maxDrawdownPct,
          return1Y: detail.returns.return1Y,
          rs3MVsNifty: tech.statisticalMetrics.relativeStrengthVsNifty.outperformance3M,
        },
        strengths,
        weaknesses,
      };
    });

    // Build normalized 6M (~130 trading days) price index (base = 100) across compared stocks
    const dateSet = new Set<string>();
    const priceMaps = new Map<string, Map<string, number>>();
    const basePrices = new Map<string, number>();

    for (const item of perStock) {
      const mp = new Map<string, number>();
      for (const pt of item.tech.series) {
        dateSet.add(pt.date);
        mp.set(pt.date, pt.close);
      }
      priceMaps.set(item.sym, mp);
    }

    const sortedDates = Array.from(dateSet).sort();
    for (const item of perStock) {
      const mp = priceMaps.get(item.sym)!;
      for (const dt of sortedDates) {
        const val = mp.get(dt);
        if (val && val > 0) {
          basePrices.set(item.sym, val);
          break;
        }
      }
    }

    const normalizedSeries: NormalizedSeriesPoint[] = sortedDates.map((date) => {
      const row: NormalizedSeriesPoint = { date };
      for (const item of perStock) {
        const px = priceMaps.get(item.sym)?.get(date);
        const base = basePrices.get(item.sym);
        row[item.detail.instrument.shortSymbol] =
          px !== undefined && base && base > 0 ? roundNum((px / base) * 100, 2) : null;
      }
      return row;
    });

    // Evidence-based comparative summary
    const comparisonSummary: string[] = [];
    const byFundScore = [...stocks].filter((s) => s.fundamentalScore !== null).sort((a, b) => b.fundamentalScore! - a.fundamentalScore!);
    if (byFundScore.length >= 2) {
      comparisonSummary.push(
        `Highest Fundamental Research Score: ${byFundScore[0].shortSymbol} (${byFundScore[0].fundamentalScore}/100, ${byFundScore[0].fundamentalRating}) vs ${byFundScore[byFundScore.length - 1].shortSymbol} (${byFundScore[byFundScore.length - 1].fundamentalScore}/100).`
      );
    }
    const byStatScore = [...stocks].filter((s) => s.statisticalScore !== null).sort((a, b) => b.statisticalScore! - a.statisticalScore!);
    if (byStatScore.length >= 2) {
      comparisonSummary.push(
        `Strongest Statistical Profile: ${byStatScore[0].shortSymbol} (${byStatScore[0].statisticalScore}/100, ${byStatScore[0].statisticalOrientation}, 3M vs NIFTY: ${byStatScore[0].technicals.rs3MVsNifty !== null ? `${byStatScore[0].technicals.rs3MVsNifty > 0 ? '+' : ''}${byStatScore[0].technicals.rs3MVsNifty}%` : 'N/A'}).`
      );
    }
    const byVol = [...stocks].filter((s) => s.technicals.annualisedVolatilityPct !== null).sort((a, b) => a.technicals.annualisedVolatilityPct! - b.technicals.annualisedVolatilityPct!);
    if (byVol.length >= 2) {
      comparisonSummary.push(
        `Lowest Historical Volatility: ${byVol[0].shortSymbol} (${byVol[0].technicals.annualisedVolatilityPct?.toFixed(1)}% ann.) compared with highest volatility in ${byVol[byVol.length - 1].shortSymbol} (${byVol[byVol.length - 1].technicals.annualisedVolatilityPct?.toFixed(1)}% ann.).`
      );
    }
    const byPE = [...stocks].filter((s) => s.fundamentals.peRatio !== null && s.fundamentals.peRatio > 0).sort((a, b) => a.fundamentals.peRatio! - b.fundamentals.peRatio!);
    if (byPE.length >= 2) {
      comparisonSummary.push(
        `Lowest Trailing P/E Multiple: ${byPE[0].shortSymbol} at ${byPE[0].fundamentals.peRatio?.toFixed(2)}x vs ${byPE[byPE.length - 1].shortSymbol} at ${byPE[byPE.length - 1].fundamentals.peRatio?.toFixed(2)}x (note sector context before comparing across industries).`
      );
    }

    return {
      symbols: cleanSymbols,
      stocks,
      normalizedSeries,
      comparisonSummary,
      computedAt: new Date().toISOString(),
      source: this.name,
    };
  }

  async getDashboardSignals(forceRefresh = false): Promise<DashboardSignalsResponse> {
    const cacheKey = 'analysis:dashboard-signals';
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const analyses = await Promise.all(
          DEFAULT_DASHBOARD_WATCH_SYMBOLS.map(async (sym): Promise<DashboardStatisticalSignal | null> => {
            try {
              const tech = await this.getTechnicalAnalysis(sym);
              if (tech.statisticalScore.score === null) return null;
              const ema50 = tech.technicalIndicators.ema.ema50;
              const ema200 = tech.technicalIndicators.ema.ema200;
              const px = tech.latestPrice;
              let emaAlignment = 'Mixed';
              if (px !== null && ema50 !== null && ema200 !== null) {
                if (px > ema50 && ema50 > ema200) emaAlignment = 'Above EMA 50/200';
                else if (px < ema50 && ema50 < ema200) emaAlignment = 'Below EMA 50/200';
                else if (px > ema200) emaAlignment = 'Above EMA 200';
                else emaAlignment = 'Below EMA 200';
              }

              const topEvidence =
                tech.statisticalScore.orientation === 'Unfavourable'
                  ? tech.statisticalScore.cautionFactors[0] || 'Bearish moving-average / momentum alignment'
                  : tech.statisticalScore.supportingFactors[0] || 'Constructive statistical profile';

              const known = CURATED_INDIAN_STOCKS.find((s) => s.symbol === sym);
              return {
                symbol: tech.symbol,
                shortSymbol: known?.shortSymbol ?? tech.symbol.replace(/\.(NS|BO)$/i, ''),
                companyName: tech.companyName,
                sector: tech.sector,
                price: tech.latestPrice,
                changePercent: tech.statisticalMetrics.dailyReturnPct,
                statisticalScore: tech.statisticalScore.score,
                orientation:
                  tech.statisticalScore.orientation === 'Insufficient Data'
                    ? 'Neutral / Mixed'
                    : tech.statisticalScore.orientation,
                rsi14: tech.technicalIndicators.rsi14,
                emaAlignment,
                rs3MVsNifty: tech.statisticalMetrics.relativeStrengthVsNifty.outperformance3M,
                zScore20D: tech.statisticalMetrics.zScore20D,
                annualisedVolPct: tech.statisticalMetrics.annualisedVolatilityPct,
                topEvidence,
                asOfDate: tech.asOfDate,
              };
            } catch {
              return null;
            }
          })
        );

        const valid = analyses.filter((a): a is DashboardStatisticalSignal => a !== null);
        const sortedDesc = [...valid].sort((a, b) => b.statisticalScore - a.statisticalScore);
        const positiveSignals = sortedDesc.filter((s) => s.statisticalScore >= 55).slice(0, 5);
        const negativeSignals = [...valid]
          .sort((a, b) => a.statisticalScore - b.statisticalScore)
          .filter((s) => s.statisticalScore <= 48)
          .slice(0, 5);

        return {
          positiveSignals,
          negativeSignals,
          evaluatedCount: valid.length,
          benchmarkSymbol: '^NSEI',
          computedAt: new Date().toISOString(),
          methodologyNote:
            'Statistical signals rank tracked NSE constituents using EMA 50/200 structure, RSI(14), MACD histogram, 3M relative strength vs NIFTY 50, Sharpe ratio, and volatility. These are quantitative observations, not buy/sell recommendations.',
        };
      },
      { forceRefresh, ttlMs: 300_000 }
    );
  }

  async getDailyBars2Y(symbol: string): Promise<OHLCVBar[]> {
    const safe = sanitizeSymbol(symbol);
    const chart = await this.fetchYahooChart(safe, '2y', '1d');
    return this.parseBars(chart, false);
  }
}

