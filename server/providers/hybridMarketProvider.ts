import type {
  FundamentalAnalysisResponse,
  TechnicalAnalysisResponse,
} from '../../src/types/analysis.ts';
import type {
  HistoricalReturns,
  IndianMarketsResponse,
  MarketIndexQuote,
  OHLCVBar,
  StockDetailResponse,
  StockHistoryResponse,
  StockSnapshot,
  Timeframe,
} from '../../src/types/market.ts';
import { buildFundamentalAnalysis } from '../engines/fundamentalEngine.ts';
import { computeTechnicalAnalysis } from '../engines/statisticalEngine.ts';
import type { MarketDataProvider } from './marketDataProvider.ts';
import {
  CURATED_INDIAN_STOCKS,
  DEFAULT_DASHBOARD_WATCH_SYMBOLS,
  INDIAN_MARKET_INDICES,
} from './nseUniverse.ts';
import { UpstoxClient, type UpstoxResolvedInstrument } from './upstoxClient.ts';
import {
  CORPORATE_ACTION_NOTE,
  YahooFinanceProvider,
  computeReturnPct,
  deriveDirection,
  roundNum,
  sanitizeSymbol,
} from './yahooFinanceProvider.ts';

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

const UPSTOX_CORPORATE_NOTE =
  'Indian equity prices & V3 OHLCV candles served via Upstox Analytics API (split/bonus adjusted daily candles; global benchmarks via Yahoo Finance fallback).';

/**
 * Primary hybrid MarketDataProvider using Upstox V2/V3 REST endpoints for NSE/BSE equities & Indian indices,
 * seamlessly falling back to YahooFinanceProvider for global macro indicators or unsupported tickers.
 */
export class HybridUpstoxProvider extends YahooFinanceProvider implements MarketDataProvider {
  override readonly name = 'Upstox V2/V3 Analytics (Yahoo Finance Fallback)';
  readonly upstox: UpstoxClient;

  constructor(upstoxToken: string, ttlSeconds = 180) {
    super(ttlSeconds, 'yahoo');
    this.upstox = new UpstoxClient(upstoxToken);
  }

  override async getIndianMarkets(forceRefresh = false): Promise<IndianMarketsResponse> {
    if (!this.upstox.isAvailable) {
      return super.getIndianMarkets(forceRefresh);
    }

    const cacheKey = 'hybrid:markets:indian';
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const resolved = await Promise.all(
          INDIAN_MARKET_INDICES.map(async (def) => ({
            def,
            up: await this.upstox.resolveInstrumentKey(def.symbol),
          }))
        );
        const validKeys = resolved
          .map((r) => r.up?.instrumentKey)
          .filter((k): k is string => Boolean(k));
        const quoteMap = await this.upstox.getMarketQuotes(validKeys);

        const quotes: MarketIndexQuote[] = await Promise.all(
          resolved.map(async ({ def, up }) => {
            const q = up ? quoteMap.get(up.instrumentKey) : undefined;
            if (!q || q.lastPrice === null) {
              return this.fetchIndexQuote(def);
            }
            const price = roundNum(q.lastPrice, 2);
            const prev = roundNum(q.previousClose, 2);
            const change =
              price !== null && prev !== null ? roundNum(price - prev, 2) : null;
            const changePercent =
              change !== null && prev !== null && prev !== 0
                ? roundNum((change / prev) * 100, 2)
                : null;
            return {
              id: def.id,
              symbol: def.symbol,
              displayName: def.displayName,
              category: def.category,
              region: def.region,
              currency: def.currency,
              unit: def.unit,
              price,
              previousClose: prev,
              change,
              changePercent,
              dayHigh: roundNum(q.dayHigh, 2),
              dayLow: roundNum(q.dayLow, 2),
              direction: deriveDirection(change),
              timestamp: q.timestamp,
              source: 'Upstox V3 Market Quote',
              dataStatus: 'delayed',
            };
          })
        );

        return {
          benchmarks: quotes.filter((q) => q.category === 'indian_benchmark'),
          sectoral: quotes.filter((q) => q.category === 'indian_sectoral'),
          fetchedAt: new Date().toISOString(),
          provider: this.name,
          freshnessWarning:
            'Indian indices & quotes powered by Upstox V3 Analytics API (real-time during NSE/BSE session); fallback to Yahoo Finance if an index key is unavailable.',
        };
      },
      { forceRefresh }
    );
  }

  override async listStocks(params: {
    exchange?: 'NSE' | 'BSE' | 'ALL';
    sector?: string;
    includeQuotes?: boolean;
  }): Promise<StockSnapshot[]> {
    if (!params.includeQuotes || !this.upstox.isAvailable) {
      return super.listStocks(params);
    }

    const exchange = params.exchange ?? 'ALL';
    const sectorFilter = params.sector?.trim().toLowerCase();
    const filtered = CURATED_INDIAN_STOCKS.filter((s) => {
      if (exchange !== 'ALL' && s.exchange !== exchange) return false;
      if (sectorFilter && sectorFilter !== 'all' && s.sector.toLowerCase() !== sectorFilter) return false;
      return true;
    });
    const targetList =
      exchange === 'ALL' && !sectorFilter
        ? CURATED_INDIAN_STOCKS.filter((s) => DEFAULT_DASHBOARD_WATCH_SYMBOLS.includes(s.symbol))
        : filtered.slice(0, 16);

    const resolvedList = await Promise.all(
      targetList.map(async (inst) => ({
        inst,
        up: await this.upstox.resolveInstrumentKey(inst.symbol),
      }))
    );
    const keys = resolvedList
      .map((r) => r.up?.instrumentKey)
      .filter((k): k is string => Boolean(k));
    const quotesMap = await this.upstox.getMarketQuotes(keys);

    if (quotesMap.size === 0) {
      return super.listStocks(params);
    }

    return resolvedList.map(({ inst, up }) => {
      const q = up ? quotesMap.get(up.instrumentKey) : undefined;
      if (!q || q.lastPrice === null) {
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
      const price = roundNum(q.lastPrice, 2);
      const previousClose = roundNum(q.previousClose, 2);
      const change =
        price !== null && previousClose !== null ? roundNum(price - previousClose, 2) : null;
      const changePercent =
        change !== null && previousClose !== null && previousClose !== 0
          ? roundNum((change / previousClose) * 100, 2)
          : null;
      return {
        ...inst,
        price,
        previousClose,
        change,
        changePercent,
        volume: q.volume,
        dayHigh: roundNum(q.dayHigh, 2),
        dayLow: roundNum(q.dayLow, 2),
        timestamp: q.timestamp,
        dataStatus: 'delayed',
        source: 'Upstox V3 Market Quote',
      };
    });
  }

  override async getDailyBars2Y(symbol: string): Promise<OHLCVBar[]> {
    const safe = sanitizeSymbol(symbol);
    if (!this.upstox.isAvailable) {
      return super.getDailyBars2Y(safe);
    }
    const resolved = await this.upstox.resolveInstrumentKey(safe);
    if (resolved) {
      const today = isoDateDaysAgo(0);
      const twoYearsAgo = isoDateDaysAgo(760);
      const bars = await this.upstox.getHistoricalCandles(
        resolved.instrumentKey,
        'days',
        1,
        today,
        twoYearsAgo
      );
      if (bars.length >= 60) {
        return bars;
      }
    }
    return super.getDailyBars2Y(safe);
  }

  override async getStockHistory(symbol: string, timeframe: Timeframe): Promise<StockHistoryResponse> {
    const safe = sanitizeSymbol(symbol);
    if (!this.upstox.isAvailable) {
      return super.getStockHistory(safe, timeframe);
    }
    const resolved = await this.upstox.resolveInstrumentKey(safe);
    if (!resolved) {
      return super.getStockHistory(safe, timeframe);
    }

    const today = isoDateDaysAgo(0);
    let bars: OHLCVBar[] = [];
    let intervalLabel = '1d';
    let isIntraday = false;

    if (timeframe === '1D') {
      intervalLabel = '5m';
      isIntraday = true;
      bars = await this.upstox.getIntradayCandles(resolved.instrumentKey, 'minutes', 5);
      if (bars.length === 0) {
        bars = await this.upstox.getHistoricalCandles(
          resolved.instrumentKey,
          'minutes',
          5,
          today,
          isoDateDaysAgo(4)
        );
      }
    } else if (timeframe === '1W') {
      intervalLabel = '15m';
      isIntraday = true;
      bars = await this.upstox.getHistoricalCandles(
        resolved.instrumentKey,
        'minutes',
        15,
        today,
        isoDateDaysAgo(10)
      );
    } else if (timeframe === '5Y') {
      intervalLabel = '1wk';
      bars = await this.upstox.getHistoricalCandles(
        resolved.instrumentKey,
        'weeks',
        1,
        today,
        isoDateDaysAgo(365 * 5 + 30)
      );
    } else {
      const daysMap: Record<string, number> = {
        '1M': 35,
        '3M': 95,
        '6M': 185,
        '1Y': 375,
      };
      const lookback = daysMap[timeframe] ?? 185;
      bars = await this.upstox.getHistoricalCandles(
        resolved.instrumentKey,
        'days',
        1,
        today,
        isoDateDaysAgo(lookback)
      );
    }

    if (bars.length === 0) {
      return super.getStockHistory(safe, timeframe);
    }

    const instrument = this.resolveInstrument(safe);
    const lastBar = bars[bars.length - 1];
    return {
      symbol: safe,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      currency: instrument.currency,
      timeframe,
      interval: intervalLabel,
      bars,
      lastUpdated: lastBar ? new Date(lastBar.timestamp * 1000).toISOString() : null,
      source: 'Upstox V3 Historical Candle API',
      dataStatus: isIntraday ? 'delayed' : 'historical',
      isAdjusted: !isIntraday,
      corporateActionNote: UPSTOX_CORPORATE_NOTE,
    };
  }

  override async getStockDetail(symbol: string): Promise<StockDetailResponse> {
    const safe = sanitizeSymbol(symbol);
    if (!this.upstox.isAvailable) {
      return super.getStockDetail(safe);
    }
    const resolved: UpstoxResolvedInstrument | null = await this.upstox.resolveInstrumentKey(safe);
    if (!resolved) {
      return super.getStockDetail(safe);
    }

    const today = isoDateDaysAgo(0);
    const oneYearAgo = isoDateDaysAgo(375);
    const [quoteMap, bars] = await Promise.all([
      this.upstox.getMarketQuotes([resolved.instrumentKey]),
      this.upstox.getHistoricalCandles(resolved.instrumentKey, 'days', 1, today, oneYearAgo),
    ]);

    const q = quoteMap.get(resolved.instrumentKey);
    if ((!q || q.lastPrice === null) && bars.length === 0) {
      return super.getStockDetail(safe);
    }

    const instrument = this.resolveInstrument(safe);
    const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
    const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;
    const latestPrice = roundNum(q?.lastPrice ?? latestBar?.close ?? null, 2);
    const previousClose = roundNum(q?.previousClose ?? prevBar?.close ?? null, 2);
    const change =
      latestPrice !== null && previousClose !== null
        ? roundNum(latestPrice - previousClose, 2)
        : null;
    const changePercent =
      change !== null && previousClose !== null && previousClose !== 0
        ? roundNum((change / previousClose) * 100, 2)
        : null;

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

    const volBars = bars.filter((b) => b.volume > 0);
    const recent20 = volBars.slice(-20);
    const latestVolume = q?.volume ?? latestBar?.volume ?? null;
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

    return {
      instrument,
      quote: {
        price: latestPrice,
        previousClose,
        open: roundNum(q?.open ?? latestBar?.open ?? null, 2),
        dayHigh: roundNum(q?.dayHigh ?? latestBar?.high ?? null, 2),
        dayLow: roundNum(q?.dayLow ?? latestBar?.low ?? null, 2),
        change,
        changePercent,
        week52High: highs.length > 0 ? roundNum(Math.max(...highs), 2) : null,
        week52Low: lows.length > 0 ? roundNum(Math.min(...lows), 2) : null,
        marketCap: null,
        exchangeTimezone: 'Asia/Kolkata',
        timestamp: q?.timestamp ?? (latestBar ? new Date(latestBar.timestamp * 1000).toISOString() : null),
        source: q ? 'Upstox V3 Market Quote' : 'Upstox V3 Historical Candles',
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

  override async getTechnicalAnalysis(symbol: string): Promise<TechnicalAnalysisResponse> {
    const safe = sanitizeSymbol(symbol);
    if (!this.upstox.isAvailable) {
      return super.getTechnicalAnalysis(safe);
    }

    const cacheKey = `hybrid:analysis:tech:${safe}`;
    return this.cache.getOrLoad(cacheKey, async () => {
      const [stockBars, benchmarkBars] = await Promise.all([
        this.getDailyBars2Y(safe),
        this.getDailyBars2Y('^NSEI'),
      ]);
      if (stockBars.length < 25) {
        return super.getTechnicalAnalysis(safe);
      }
      const instrument = this.resolveInstrument(safe);
      return computeTechnicalAnalysis({
        instrument,
        stockBars,
        benchmarkBars,
        benchmarkSymbol: '^NSEI',
        source: 'Upstox V3 Historical Candles (2Y Daily)',
      });
    });
  }

  override async getFundamentalAnalysis(symbol: string): Promise<FundamentalAnalysisResponse> {
    const safe = sanitizeSymbol(symbol);
    if (!this.upstox.isAvailable) {
      return super.getFundamentalAnalysis(safe);
    }

    const cacheKey = `hybrid:analysis:fund:${safe}`;
    return this.cache.getOrLoad(
      cacheKey,
      async () => {
        const resolved = await this.upstox.resolveInstrumentKey(safe);
        if (!resolved?.isin) {
          return super.getFundamentalAnalysis(safe);
        }
        const upstoxBundle = await this.upstox.getFundamentalBundle(resolved.isin);
        if (!upstoxBundle) {
          return super.getFundamentalAnalysis(safe);
        }
        const instrument = this.resolveInstrument(safe);
        const upstoxReport = buildFundamentalAnalysis(instrument, upstoxBundle);
        if (upstoxReport.researchScore.dataCoveragePct >= 50) {
          return upstoxReport;
        }
        // Fallback to Yahoo filings if Upstox fundamental endpoints returned thin coverage
        return super.getFundamentalAnalysis(safe);
      },
      { ttlMs: 600_000 }
    );
  }
}
