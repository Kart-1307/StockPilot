import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import type { AdvisoryHorizon } from './src/types/advisor.ts';
import type { SystemHealthResponse, Timeframe } from './src/types/market.ts';
import type { BacktestStrategyMode } from './src/types/performance.ts';
import type { ExcelExplainRequest } from './src/types/excel.ts';
import {
  clearAdvisoryCache,
  getScreenerRecommendations,
  getSymbolRecommendation,
  runAdvisorAsk,
  runAdvisorNarrative,
} from './server/engines/advisoryService.ts';
import { runHistoricalBacktest } from './server/engines/backtestEngine.ts';
import {
  analyzeExcelWorkbook,
  buildSampleExcelWorkbookBuffer,
} from './server/engines/excelAnalyzerEngine.ts';
import { runExcelPointInTimeBacktest } from './server/engines/excelBacktestEngine.ts';
import { buildRankedExcelExportBuffer } from './server/engines/excelExportEngine.ts';
import {
  buildGeminiGlobalBrief,
  buildGlobalEventIntelligence,
} from './server/engines/globalEventEngine.ts';
import { generateExcelStockBriefing } from './server/services/aiService.ts';
import {
  getRecommendationHistory,
  recordRecommendationToLedger,
} from './server/engines/ledgerStore.ts';
import {
  clearModelPerformanceCache,
  computeModelPerformanceTelemetry,
} from './server/engines/modelPerformanceEngine.ts';
import {
  clearNewsCache,
  getFinancialNewsSentiment,
} from './server/engines/newsSentimentEngine.ts';
import { createRateLimiter } from './server/middleware/rateLimit.ts';
import {
  apiErrorHandler,
  apiNoStoreMiddleware,
  securityHeadersMiddleware,
} from './server/middleware/security.ts';
import { CURATED_INDIAN_STOCKS } from './server/providers/nseUniverse.ts';
import { HybridUpstoxProvider } from './server/providers/hybridMarketProvider.ts';
import type { MarketDataProvider } from './server/providers/marketDataProvider.ts';
import { isUpstoxTokenConfigured } from './server/providers/upstoxClient.ts';
import { YahooFinanceProvider } from './server/providers/yahooFinanceProvider.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const CACHE_TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS || 180);
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX_REQUESTS || 120);
const AI_RATE_LIMIT_MAX_REQUESTS = Number(process.env.AI_RATE_LIMIT_MAX_REQUESTS || 25);
const PROVIDER_MODE = process.env.MARKET_DATA_PROVIDER === 'demo' ? 'demo' : 'yahoo';
const UPSTOX_TOKEN = (process.env.NSE_LICENSED_FEED_KEY || '').trim();
const FASTAPI_BACKEND_URL = (process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');

const VALID_TIMEFRAMES = new Set<Timeframe>(['1D', '1W', '1M', '3M', '6M', '1Y', '5Y']);
const SYMBOL_PARAM_REGEX = /^[A-Za-z0-9^.=_\-&]{1,24}$/;

const marketProvider: MarketDataProvider =
  PROVIDER_MODE !== 'demo' && isUpstoxTokenConfigured(UPSTOX_TOKEN)
    ? new HybridUpstoxProvider(UPSTOX_TOKEN, CACHE_TTL_SECONDS)
    : new YahooFinanceProvider(CACHE_TTL_SECONDS, PROVIDER_MODE);

function isValidBackendProxyUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  const standardJsonParser = express.json({ limit: '256kb' });
  const excelUploadJsonParser = express.json({ limit: '15mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/v1/excel/analyze' || req.path === '/api/v1/excel/export') {
      excelUploadJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });
  app.use('/api', apiNoStoreMiddleware);

  // Basic request logging for API observability
  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      console.log(`[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`);
    });
    next();
  });

  // Apply rate limiting to all API routes (exempting lightweight health checks)
  app.use(
    '/api',
    createRateLimiter(RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_REQUESTS, {
      keyPrefix: 'api',
      skip: (req) => req.path === '/v1/health' || req.path === '/health',
    })
  );

  // Tighter rate limit on expensive AI/Gemini and heavy historical backtest routes
  const heavyRouteLimiter = createRateLimiter(RATE_LIMIT_WINDOW_MS, AI_RATE_LIMIT_MAX_REQUESTS, {
    keyPrefix: 'ai-compute',
  });
  app.use(
    [
      '/api/v1/advisor/analyse',
      '/api/v1/advisor/ask',
      '/api/v1/global/brief',
      '/api/v1/excel/explain',
      '/api/v1/excel/backtest',
      '/api/v1/backtest/run',
    ],
    heavyRouteLimiter
  );

  // Optional proxy to local Python FastAPI backend when BACKEND_URL is explicitly set
  const useFastApiProxy = isValidBackendProxyUrl(FASTAPI_BACKEND_URL);
  if (useFastApiProxy) {
    app.use('/api/v1', async (req, res, next) => {
      if (req.path === '/health') {
        next();
        return;
      }
      try {
        const target = `${FASTAPI_BACKEND_URL}/api/v1${req.url}`;
        const upstream = await fetch(target, {
          method: req.method,
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: req.method !== 'GET' && req.method !== 'HEAD' ? JSON.stringify(req.body) : undefined,
        });
        // Fallback cleanly to Node gateway when FastAPI doesn't implement an endpoint
        if (upstream.status === 404 || upstream.status === 501) {
          next();
          return;
        }
        const text = await upstream.text();
        res.status(upstream.status).type('application/json').send(text);
      } catch {
        // Fallback gracefully to integrated TypeScript gateway if FastAPI is not started
        next();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Stage 1 REST API Routes (/api/v1/*)
  // ---------------------------------------------------------------------------

  app.get('/api/v1/health', (_req: Request, res: Response) => {
    const stats = marketProvider.getCacheStats();
    const payload: SystemHealthResponse = {
      status: 'ok',
      stage: 'Stage 6 — Hardened & Production-Ready (Stages 1–6 Complete)',
      activeProvider: marketProvider.name,
      backendMode: useFastApiProxy ? 'fastapi-proxy' : 'integrated-node',
      cacheTtlSeconds: stats.ttlSeconds,
      cachedEntries: stats.entries,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      databaseConfigured: true,
      timestamp: new Date().toISOString(),
    };
    res.json(payload);
  });

  app.post('/api/v1/cache/clear', (_req: Request, res: Response) => {
    marketProvider.clearCache();
    clearNewsCache();
    clearAdvisoryCache();
    clearModelPerformanceCache();
    res.json({ cleared: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/v1/markets/indian', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === 'true';
      const data = await marketProvider.getIndianMarkets(forceRefresh);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve Indian market overview.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/global/indicators', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === 'true';
      const data = await marketProvider.getGlobalMarkets(forceRefresh);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve global market indicators.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/stocks', async (req: Request, res: Response) => {
    try {
      const rawExchange = String(req.query.exchange || 'ALL').toUpperCase();
      const exchange = rawExchange === 'NSE' || rawExchange === 'BSE' ? rawExchange : 'ALL';
      const sector = typeof req.query.sector === 'string' ? req.query.sector : undefined;
      const includeQuotes = req.query.quotes !== 'false';
      const items = await marketProvider.listStocks({ exchange, sector, includeQuotes });
      res.json({
        count: items.length,
        exchange,
        items,
        fetchedAt: new Date().toISOString(),
        source: marketProvider.name,
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to list Indian stocks.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/stocks/search', async (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 64) : '';
      const rawExchange = String(req.query.exchange || 'ALL').toUpperCase();
      const exchange = rawExchange === 'NSE' || rawExchange === 'BSE' ? rawExchange : 'ALL';
      const results = await marketProvider.searchStocks(q, exchange);
      res.json({
        query: q,
        exchange,
        count: results.length,
        results,
      });
    } catch (err) {
      res.status(500).json({
        error: 'Search request failed.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/stocks/:symbol', async (req: Request, res: Response) => {
    const rawSymbol = String(req.params.symbol || '').trim();
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }
    try {
      const detail = await marketProvider.getStockDetail(rawSymbol);
      res.json(detail);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve stock profile.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/stocks/:symbol/history', async (req: Request, res: Response) => {
    const rawSymbol = String(req.params.symbol || '').trim();
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }
    const rawTf = String(req.query.timeframe || '6M').toUpperCase() as Timeframe;
    const timeframe: Timeframe = VALID_TIMEFRAMES.has(rawTf) ? rawTf : '6M';

    try {
      const history = await marketProvider.getStockHistory(rawSymbol, timeframe);
      res.json(history);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve historical OHLCV data.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Stage 2 Analysis REST API Routes (/api/v1/analysis/*)
  // ---------------------------------------------------------------------------

  app.get('/api/v1/analysis/signals/dashboard', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === 'true';
      const signals = await marketProvider.getDashboardSignals(forceRefresh);
      res.json(signals);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to compute dashboard statistical signals.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/analysis/compare', async (req: Request, res: Response) => {
    const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const symbols = rawSymbols
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    if (symbols.length < 2 || symbols.length > 4) {
      res.status(400).json({ error: 'Provide between 2 and 4 comma-separated stock symbols.' });
      return;
    }
    if (!symbols.every((s) => SYMBOL_PARAM_REGEX.test(s))) {
      res.status(400).json({ error: 'One or more stock symbols have an invalid format.' });
      return;
    }

    try {
      const comparison = await marketProvider.compareStocks(symbols);
      res.json(comparison);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to run multi-stock comparison.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/analysis/:symbol/technical', async (req: Request, res: Response) => {
    const rawSymbol = String(req.params.symbol || '').trim();
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }
    try {
      const analysis = await marketProvider.getTechnicalAnalysis(rawSymbol);
      res.json(analysis);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to compute technical and statistical analysis.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/analysis/:symbol/fundamental', async (req: Request, res: Response) => {
    const rawSymbol = String(req.params.symbol || '').trim();
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }
    try {
      const analysis = await marketProvider.getFundamentalAnalysis(rawSymbol);
      res.json(analysis);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to compute fundamental analysis.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Stage 3 Global Event Intelligence & Financial News Sentiment Routes
  // ---------------------------------------------------------------------------

  app.get('/api/v1/news', async (req: Request, res: Response) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol && !SYMBOL_PARAM_REGEX.test(rawSymbol)) {
        res.status(400).json({ error: 'Invalid stock symbol format.' });
        return;
      }
      const forceRefresh = req.query.refresh === 'true';
      const sectorFilter = typeof req.query.sector === 'string' ? req.query.sector.trim().toLowerCase() : '';
      const sentimentFilter =
        typeof req.query.sentiment === 'string' ? req.query.sentiment.trim().toLowerCase() : '';

      const feed = await getFinancialNewsSentiment({
        symbol: rawSymbol || undefined,
        forceRefresh,
      });

      let filteredArticles = feed.articles;
      if (sectorFilter && sectorFilter !== 'all') {
        filteredArticles = filteredArticles.filter((a) =>
          a.affectedSectors.some((s) => s.toLowerCase() === sectorFilter)
        );
      }
      if (sentimentFilter === 'positive' || sentimentFilter === 'neutral' || sentimentFilter === 'negative') {
        filteredArticles = filteredArticles.filter((a) => a.sentiment === sentimentFilter);
      }

      res.json({
        ...feed,
        articles: filteredArticles,
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve financial news sentiment.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/global/events', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === 'true';
      const [globalMarkets, indianMarkets, newsFeed] = await Promise.all([
        marketProvider.getGlobalMarkets(forceRefresh),
        marketProvider.getIndianMarkets(forceRefresh).catch(() => null),
        getFinancialNewsSentiment({ forceRefresh }),
      ]);
      const intelligence = buildGlobalEventIntelligence(globalMarkets, indianMarkets, newsFeed);
      res.json(intelligence);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to build global macroeconomic event intelligence.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/global/brief', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.body?.refresh === true;
      const [globalMarkets, indianMarkets, newsFeed] = await Promise.all([
        marketProvider.getGlobalMarkets(forceRefresh),
        marketProvider.getIndianMarkets(forceRefresh).catch(() => null),
        getFinancialNewsSentiment({ forceRefresh }),
      ]);
      const intelligence = buildGlobalEventIntelligence(globalMarkets, indianMarkets, newsFeed);
      const brief = await buildGeminiGlobalBrief(intelligence);
      res.json(brief);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate AI macro brief.';
      const status = message.includes('not configured') ? 503 : 502;
      res.status(status).json({
        error: 'Failed to synthesize global macroeconomic brief.',
        detail: message,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Stage 4 Walk-Forward ML & Explainable AI Advisory Routes
  // ---------------------------------------------------------------------------

  app.get('/api/v1/recommendations', async (req: Request, res: Response) => {
    try {
      const horizon: AdvisoryHorizon = req.query.horizon === 'swing' ? 'swing' : 'long_term';
      const mode = req.query.mode === 'iterative_funnel' ? 'iterative_funnel' : 'weighted';
      const forceRefresh = req.query.refresh === 'true';
      const signalFilter = typeof req.query.signal === 'string' ? req.query.signal.trim().toUpperCase() : '';
      const sectorFilter = typeof req.query.sector === 'string' ? req.query.sector.trim().toLowerCase() : '';
      const minConf = Number(req.query.minConfidence ?? 0);

      const screener = await getScreenerRecommendations(marketProvider, horizon, forceRefresh, mode);
      let items = screener.items;
      if (signalFilter && signalFilter !== 'ALL') {
        items = items.filter((i) => i.signal === signalFilter);
      }
      if (sectorFilter && sectorFilter !== 'all') {
        items = items.filter((i) => i.sector.toLowerCase() === sectorFilter);
      }
      if (Number.isFinite(minConf) && minConf > 0) {
        items = items.filter((i) => i.confidencePct >= minConf);
      }

      res.json({
        ...screener,
        items,
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to compute multi-factor AI recommendations.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  // Stage 5: Persistent SQLite Recommendation Audit Ledger (registered BEFORE :symbol wildcard)
  app.get('/api/v1/recommendations/history', async (req: Request, res: Response) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol && !SYMBOL_PARAM_REGEX.test(rawSymbol)) {
        res.status(400).json({ error: 'Invalid stock symbol format.' });
        return;
      }
      const rawHorizon = String(req.query.horizon || 'all').toLowerCase();
      const horizon =
        rawHorizon === 'swing' || rawHorizon === 'long_term' ? rawHorizon : 'all';
      const signal = typeof req.query.signal === 'string' ? req.query.signal.trim().toUpperCase() : 'ALL';
      const limit = Number(req.query.limit ?? 100);

      const history = await getRecommendationHistory(marketProvider, {
        symbol: rawSymbol || undefined,
        horizon,
        signal,
        limit: Number.isFinite(limit) ? limit : 100,
      });
      res.json(history);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to retrieve recommendation audit ledger.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/recommendations/history/snapshot', async (req: Request, res: Response) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : '';
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Provide a valid NSE/BSE stock symbol.' });
      return;
    }
    const horizon: AdvisoryHorizon = req.body?.horizon === 'swing' ? 'swing' : 'long_term';

    try {
      const report = await getSymbolRecommendation(marketProvider, rawSymbol, horizon, true);
      const id = recordRecommendationToLedger(report, 'manual_snapshot', true);
      res.status(201).json({
        logged: true,
        id,
        symbol: report.symbol,
        horizon: report.horizon,
        signal: report.signal,
        compositeScore: report.compositeScore,
        priceAtSignal: report.price,
        recordedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: 'Failed to capture manual recommendation audit snapshot.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.get('/api/v1/recommendations/:symbol', async (req: Request, res: Response) => {
    const rawSymbol = String(req.params.symbol || '').trim();
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid stock symbol format.' });
      return;
    }
    const horizon: AdvisoryHorizon = req.query.horizon === 'swing' ? 'swing' : 'long_term';
    const forceRefresh = req.query.refresh === 'true';

    try {
      const report = await getSymbolRecommendation(marketProvider, rawSymbol, horizon, forceRefresh);
      res.json(report);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to generate symbol recommendation report.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/advisor/analyse', async (req: Request, res: Response) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : '';
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Provide a valid NSE/BSE stock symbol.' });
      return;
    }
    const horizon: AdvisoryHorizon = req.body?.horizon === 'swing' ? 'swing' : 'long_term';

    try {
      const narrative = await runAdvisorNarrative(marketProvider, rawSymbol, horizon);
      res.json(narrative);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate AI advisor report.';
      const status = message.includes('not configured') ? 503 : 502;
      res.status(status).json({
        error: 'Failed to synthesize explainable AI advisor report.',
        detail: message,
      });
    }
  });

  app.post('/api/v1/advisor/ask', async (req: Request, res: Response) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : '';
    const rawQuestion = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Provide a valid NSE/BSE stock symbol.' });
      return;
    }
    if (rawQuestion.length < 4 || rawQuestion.length > 400) {
      res.status(400).json({ error: 'Question must be between 4 and 400 characters.' });
      return;
    }
    const horizon: AdvisoryHorizon = req.body?.horizon === 'swing' ? 'swing' : 'long_term';

    try {
      const reply = await runAdvisorAsk(marketProvider, rawSymbol, horizon, rawQuestion);
      res.json(reply);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to answer stock research question.';
      const status = message.includes('not configured') ? 503 : 502;
      res.status(status).json({
        error: 'Failed to answer research question.',
        detail: message,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Stage 5 Strategy Backtesting & Model Performance Calibration Routes
  // ---------------------------------------------------------------------------

  app.get('/api/v1/models/performance', async (req: Request, res: Response) => {
    try {
      const horizon: AdvisoryHorizon = req.query.horizon === 'swing' ? 'swing' : 'long_term';
      const forceRefresh = req.query.refresh === 'true';
      const perf = await computeModelPerformanceTelemetry(marketProvider, horizon, forceRefresh);
      res.json(perf);
    } catch (err) {
      res.status(502).json({
        error: 'Failed to compute walk-forward model performance telemetry.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/backtest/run', async (req: Request, res: Response) => {
    const rawSymbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    if (!SYMBOL_PARAM_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Provide a valid NSE/BSE stock symbol.' });
      return;
    }

    const rawMode = String(req.body?.strategyMode || 'long_term_trend');
    const validModes = new Set<BacktestStrategyMode>([
      'long_term_trend',
      'swing_momentum',
      'mean_reversion_rsi',
    ]);
    const strategyMode: BacktestStrategyMode = validModes.has(rawMode as BacktestStrategyMode)
      ? (rawMode as BacktestStrategyMode)
      : 'long_term_trend';

    const numOrUndef = (val: unknown): number | undefined => {
      const n = Number(val);
      return Number.isFinite(n) ? n : undefined;
    };

    try {
      const [stockBars, benchmarkBars] = await Promise.all([
        marketProvider.getDailyBars2Y(rawSymbol),
        marketProvider.getDailyBars2Y('^NSEI').catch(() => []),
      ]);
      const curated = CURATED_INDIAN_STOCKS.find((s) => s.symbol === rawSymbol);
      const result = runHistoricalBacktest({
        symbol: rawSymbol,
        companyName: curated?.companyName ?? rawSymbol,
        sector: curated?.sector ?? 'Indian Equities',
        strategyMode,
        initialCapitalInr: numOrUndef(req.body?.initialCapitalInr),
        brokeragePct: numOrUndef(req.body?.brokeragePct),
        sttPct: numOrUndef(req.body?.sttPct),
        exchangeAndSebiPct: numOrUndef(req.body?.exchangeAndSebiPct),
        slippagePct: numOrUndef(req.body?.slippagePct),
        stockBars,
        benchmarkBars,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: 'Strategy backtest could not be executed.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 39-Parameter Excel Stock Analyzer Routes (/api/v1/excel/*)
  // ---------------------------------------------------------------------------

  app.get('/api/v1/excel/template', async (_req: Request, res: Response) => {
    try {
      const buffer = await buildSampleExcelWorkbookBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="StockPilot_39_Parameters_Template.xlsx"'
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: 'Failed to generate sample Excel template.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/excel/analyze', async (req: Request, res: Response) => {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
    if (!fileName || !fileBase64) {
      res.status(400).json({ error: 'Provide both fileName and base64-encoded spreadsheet data.' });
      return;
    }
    try {
      const result = await analyzeExcelWorkbook({
        fileName,
        fileBase64,
        sheetName: typeof req.body?.sheetName === 'string' ? req.body.sheetName : undefined,
        preset: req.body?.preset === 'swing' ? 'swing' : 'long_term',
        customWeights:
          req.body?.customWeights && typeof req.body.customWeights === 'object'
            ? req.body.customWeights
            : undefined,
        columnOverrides:
          req.body?.columnOverrides && typeof req.body.columnOverrides === 'object'
            ? req.body.columnOverrides
            : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: 'Excel spreadsheet analysis failed.',
        detail: err instanceof Error ? err.message : 'Unable to parse uploaded spreadsheet.',
      });
    }
  });

  app.post('/api/v1/excel/explain', async (req: Request, res: Response) => {
    const body = req.body as Partial<ExcelExplainRequest> | undefined;
    const mode = body?.mode === 'top_picks' ? 'top_picks' : 'single_stock';
    const preset = body?.preset === 'swing' ? 'swing' : 'long_term';
    const fileName = typeof body?.fileName === 'string' ? body.fileName.slice(0, 140) : 'uploaded.xlsx';
    const weights = (body?.weights && typeof body.weights === 'object' ? body.weights : {}) as Record<
      string,
      number
    >;

    let compactPayload: unknown;
    if (mode === 'single_stock') {
      if (!body?.stock || !body.stock.symbol) {
        res.status(400).json({ error: 'Provide a valid analyzed stock object for AI briefing.' });
        return;
      }
      const st = body.stock;
      compactPayload = {
        symbol: st.symbol,
        companyName: st.companyName,
        sector: st.sector,
        sizeCategory: st.sizeCategory,
        rank: st.rank,
        signal: st.signal,
        uncappedSignal: st.uncappedSignal,
        tierGateNote: st.tierGateNote,
        severeRiskFlags: st.severeRiskFlags,
        compositeScore: st.compositeScore,
        evidenceQuality: st.evidenceQuality,
        freshness: st.freshness,
        consistency: st.consistency,
        independentMetricsCount: st.independentMetricsCount,
        coveragePct: st.coveragePct,
        referencePrice: st.referencePrice,
        referencePriceSource: st.referencePriceSource,
        derived: st.derived,
        pillars: st.pillars,
        supportingEvidence: st.supportingEvidence,
        riskFactors: st.riskFactors,
        parameterAudits: (st.parameterAudits ?? []).slice(0, 44).map((p) => ({
          param: p.paramKey,
          raw: p.rawDisplay,
          derived: p.derivedDisplay,
          score: p.score,
          contributesToScore: p.contributesToScore,
          benchmarkContext: p.benchmarkContext,
          verdict: p.verdict,
          note: p.rationale,
        })),
      };
    } else {
      const top = Array.isArray(body?.topStocks) ? body.topStocks.slice(0, 8) : [];
      if (top.length === 0) {
        res.status(400).json({ error: 'Provide at least one ranked stock for Top Buy Picks briefing.' });
        return;
      }
      compactPayload = top.map((st) => ({
        rank: st.rank,
        symbol: st.symbol,
        companyName: st.companyName,
        sector: st.sector,
        sizeCategory: st.sizeCategory,
        signal: st.signal,
        tierGateNote: st.tierGateNote,
        compositeScore: st.compositeScore,
        evidenceQualityScore: st.evidenceQuality?.score ?? st.confidencePct,
        freshnessStatus: st.freshness?.label,
        consistencyStatus: st.consistency?.status,
        independentMetricsCount: st.independentMetricsCount,
        coveragePct: st.coveragePct,
        referencePrice: st.referencePrice,
        derived: st.derived,
        pillars: st.pillars.map((p) => ({
          pillar: p.label,
          score: p.score,
          effectiveWeightPct: p.effectiveWeightPct,
          descriptiveOnly: p.descriptiveOnly,
        })),
        supportingEvidence: st.supportingEvidence.slice(0, 4),
        riskFactors: st.riskFactors.slice(0, 3),
      }));
    }

    try {
      const briefing = await generateExcelStockBriefing({
        mode,
        fileName,
        preset,
        weights,
        payload: compactPayload,
      });
      res.json({
        mode,
        generatedAt: new Date().toISOString(),
        disclaimer:
          'Personal research and educational summary grounded strictly in your uploaded Excel parameters. Not SEBI-registered investment advice or broker trade execution.',
        ...briefing,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate AI Excel briefing.';
      const status = message.includes('not configured') ? 503 : 502;
      res.status(status).json({
        error: 'Failed to synthesize Excel AI briefing.',
        detail: message,
      });
    }
  });

  app.post('/api/v1/excel/export', async (req: Request, res: Response) => {
    const stocks = Array.isArray(req.body?.stocks) ? req.body.stocks.slice(0, 2000) : [];
    const preset = req.body?.preset === 'swing' ? 'Swing / Intraday' : 'Long-Term';
    if (stocks.length === 0) {
      res.status(400).json({ error: 'No analyzed stocks supplied for export.' });
      return;
    }
    try {
      const outBuf = await buildRankedExcelExportBuffer(stocks, preset);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="StockPilot_Ranked_Recommendations.xlsx"'
      );
      res.send(outBuf);
    } catch (err) {
      res.status(500).json({
        error: 'Failed to export ranked Excel workbook.',
        detail: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  app.post('/api/v1/excel/backtest', async (req: Request, res: Response) => {
    const preset = req.body?.preset === 'swing' ? 'swing' : 'long_term';
    const rawSymbols: string[] = Array.isArray(req.body?.symbols)
      ? req.body.symbols
          .map((s: unknown) => String(s || '').trim().toUpperCase())
          .filter((s: string) => s.length > 0 && s.length <= 24)
          .slice(0, 14)
      : [];

    const normalizedTargets = rawSymbols.length > 0
      ? rawSymbols.map((s) => (s.includes('.') ? s : `${s}.NS`))
      : CURATED_INDIAN_STOCKS.filter((s) => s.exchange === 'NSE')
          .slice(0, 12)
          .map((s) => s.symbol);

    const uniqueTargets = Array.from(new Set(normalizedTargets)).filter((s) =>
      SYMBOL_PARAM_REGEX.test(s)
    );

    try {
      const [benchmarkBars, ...seriesResults] = await Promise.all([
        marketProvider.getDailyBars2Y('^NSEI').catch(() => []),
        ...uniqueTargets.map(async (sym) => {
          try {
            const bars = await marketProvider.getDailyBars2Y(sym);
            return { symbol: sym, bars };
          } catch {
            return { symbol: sym, bars: [] };
          }
        }),
      ]);

      let validSeries = seriesResults.filter((r) => r.bars.length >= 325);
      // If user's uploaded symbols didn't match Yahoo tickers, fallback cleanly to curated NSE benchmark universe
      if (validSeries.length < 3 && rawSymbols.length > 0) {
        const fallbackTargets = CURATED_INDIAN_STOCKS.filter((s) => s.exchange === 'NSE')
          .slice(0, 10)
          .map((s) => s.symbol);
        const fallbackSeries = await Promise.all(
          fallbackTargets.map(async (sym) => ({
            symbol: sym,
            bars: await marketProvider.getDailyBars2Y(sym).catch(() => []),
          }))
        );
        validSeries = fallbackSeries.filter((r) => r.bars.length >= 325);
      }

      const result = runExcelPointInTimeBacktest({
        preset,
        seriesList: validSeries,
        benchmarkBars,
        benchmarkSymbol: '^NSEI',
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: 'Point-in-time Excel backtest failed.',
        detail: err instanceof Error ? err.message : 'Unable to execute historical validation.',
      });
    }
  });

  // Strict JSON 404 catch-all for any unmatched /api/* path (prevents HTML SPA fallback on API routes)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API endpoint not found.',
    });
  });

  // Sanitized JSON error handler for malformed JSON bodies or unexpected API errors
  app.use('/api', apiErrorHandler);

  // ---------------------------------------------------------------------------
  // Frontend Asset Serving (Vite Dev Middleware or Production dist/)
  // ---------------------------------------------------------------------------
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`StockPilot AI Stage 6 ready (provider: ${marketProvider.name})`);
    console.log(`  ➜  Local:   http://localhost:${PORT}`);
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      for (const net of entries ?? []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`  ➜  Network: http://${net.address}:${PORT}`);
        }
      }
    }
  });

  const shutdown = (signal: string) => {
    console.log(`[Server] Received ${signal}; shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start StockPilot AI server:', err);
  process.exit(1);
});
