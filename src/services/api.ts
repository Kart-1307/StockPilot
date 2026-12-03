import type {
  AdvisorAskResponse,
  AdvisorNarrativeResponse,
  AdvisoryHorizon,
  ScreenerResponse,
  StockRecommendationReport,
} from '../types/advisor';
import type {
  DashboardSignalsResponse,
  FundamentalAnalysisResponse,
  StockComparisonResponse,
  TechnicalAnalysisResponse,
} from '../types/analysis';
import type {
  GlobalBriefResponse,
  GlobalEventsResponse,
  NewsFeedResponse,
} from '../types/intelligence';
import type {
  GlobalMarketsResponse,
  IndianMarketsResponse,
  SearchResultItem,
  StockDetailResponse,
  StockHistoryResponse,
  StockSnapshot,
  SystemHealthResponse,
  Timeframe,
} from '../types/market';
import type {
  BacktestResultResponse,
  BacktestStrategyMode,
  ModelPerformanceResponse,
  RecommendationHistoryResponse,
} from '../types/performance';
import type {
  ExcelAnalyzedStock,
  ExcelAnalyzeRequest,
  ExcelAnalyzeResponse,
  ExcelBacktestResponse,
  ExcelExplainRequest,
  ExcelExplainResponse,
  ExcelStrategyPreset,
} from '../types/excel';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) {
    return url;
  }
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractReadableMessage(value: unknown, depth = 0): string | null {
  if (depth > 3 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => extractReadableMessage(item, depth + 1))
      .filter((msg): msg is string => Boolean(msg));
    return parts.length > 0 ? parts.join('; ') : null;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['detail', 'message', 'error', 'msg', 'reason']) {
      if (key in record) {
        const extracted = extractReadableMessage(record[key], depth + 1);
        if (extracted) return extracted;
      }
    }
    if (typeof record.code === 'string' && record.code.trim()) {
      return record.code.trim();
    }
  }
  return null;
}

function extractErrorMessage(rawText: string, status: number): string {
  const fallback = `Request failed (${status})`;
  const trimmed = rawText.trim();
  if (!trimmed) return fallback;

  try {
    const parsed: unknown = JSON.parse(trimmed);
    const extracted = extractReadableMessage(parsed);
    if (extracted) return extracted;
  } catch {
    if (trimmed.length <= 240 && !trimmed.startsWith('<')) {
      return trimmed;
    }
  }
  return fallback;
}

async function requestJson<T>(url: string, init?: RequestInit, maxRetries = 2): Promise<T> {
  let lastError: Error | null = null;
  const targetUrl = resolveApiUrl(url);

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(targetUrl, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init?.headers ?? {}),
        },
      });

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const rawText = await response.text();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        rawText.trimStart().toLowerCase().startsWith('<!doctype') ||
        rawText.trimStart().toLowerCase().startsWith('<html');

      // Retry transient proxy/gateway HTML pages or 502/503/504 responses during server restarts
      const isTransientStatus =
        response.status === 502 || response.status === 503 || response.status === 504;

      if (looksLikeHtml || (isTransientStatus && attempt < maxRetries)) {
        lastError = new Error(
          'Market API gateway is restarting or temporarily unreachable. Please retry in a moment.'
        );
        if (attempt < maxRetries) {
          await sleep(600 * (attempt + 1));
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        throw new Error(extractErrorMessage(rawText, response.status));
      }

      try {
        return JSON.parse(rawText) as T;
      } catch {
        throw new Error('Received an unexpected non-JSON response from the market API.');
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network error reaching market API.');
      if (attempt < maxRetries && init?.method !== 'POST') {
        await sleep(600 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error('Unable to reach StockPilot AI market data API.');
}

export const api = {
  getHealth(): Promise<SystemHealthResponse> {
    return requestJson<SystemHealthResponse>('/api/v1/health');
  },

  clearCache(): Promise<{ cleared: boolean; timestamp: string }> {
    return requestJson<{ cleared: boolean; timestamp: string }>(
      '/api/v1/cache/clear',
      { method: 'POST' },
      0
    );
  },

  getIndianMarkets(refresh = false): Promise<IndianMarketsResponse> {
    return requestJson<IndianMarketsResponse>(
      `/api/v1/markets/indian${refresh ? '?refresh=true' : ''}`
    );
  },

  getGlobalIndicators(refresh = false): Promise<GlobalMarketsResponse> {
    return requestJson<GlobalMarketsResponse>(
      `/api/v1/global/indicators${refresh ? '?refresh=true' : ''}`
    );
  },

  listStocks(params?: {
    exchange?: 'NSE' | 'BSE' | 'ALL';
    sector?: string;
    quotes?: boolean;
  }): Promise<{
    count: number;
    exchange: string;
    items: StockSnapshot[];
    fetchedAt: string;
    source: string;
  }> {
    const query = new URLSearchParams();
    if (params?.exchange) query.set('exchange', params.exchange);
    if (params?.sector) query.set('sector', params.sector);
    if (params?.quotes === false) query.set('quotes', 'false');
    const qs = query.toString();
    return requestJson(`/api/v1/stocks${qs ? `?${qs}` : ''}`);
  },

  searchStocks(
    q: string,
    exchange: 'NSE' | 'BSE' | 'ALL' = 'ALL'
  ): Promise<{ query: string; exchange: string; count: number; results: SearchResultItem[] }> {
    const query = new URLSearchParams({ q, exchange });
    return requestJson(`/api/v1/stocks/search?${query.toString()}`);
  },

  getStockDetail(symbol: string): Promise<StockDetailResponse> {
    return requestJson<StockDetailResponse>(`/api/v1/stocks/${encodeURIComponent(symbol)}`);
  },

  getStockHistory(symbol: string, timeframe: Timeframe): Promise<StockHistoryResponse> {
    const query = new URLSearchParams({ timeframe });
    return requestJson<StockHistoryResponse>(
      `/api/v1/stocks/${encodeURIComponent(symbol)}/history?${query.toString()}`
    );
  },

  getTechnicalAnalysis(symbol: string): Promise<TechnicalAnalysisResponse> {
    return requestJson<TechnicalAnalysisResponse>(
      `/api/v1/analysis/${encodeURIComponent(symbol)}/technical`
    );
  },

  getFundamentalAnalysis(symbol: string): Promise<FundamentalAnalysisResponse> {
    return requestJson<FundamentalAnalysisResponse>(
      `/api/v1/analysis/${encodeURIComponent(symbol)}/fundamental`
    );
  },

  compareStocks(symbols: string[]): Promise<StockComparisonResponse> {
    const query = new URLSearchParams({ symbols: symbols.join(',') });
    return requestJson<StockComparisonResponse>(`/api/v1/analysis/compare?${query.toString()}`);
  },

  getDashboardSignals(refresh = false): Promise<DashboardSignalsResponse> {
    return requestJson<DashboardSignalsResponse>(
      `/api/v1/analysis/signals/dashboard${refresh ? '?refresh=true' : ''}`
    );
  },

  // Stage 3 — Global Event Intelligence & Financial News Sentiment
  getNewsSentiment(params?: {
    symbol?: string;
    sector?: string;
    sentiment?: 'all' | 'positive' | 'neutral' | 'negative';
    refresh?: boolean;
  }): Promise<NewsFeedResponse> {
    const query = new URLSearchParams();
    if (params?.symbol) query.set('symbol', params.symbol);
    if (params?.sector && params.sector !== 'all') query.set('sector', params.sector);
    if (params?.sentiment && params.sentiment !== 'all') query.set('sentiment', params.sentiment);
    if (params?.refresh) query.set('refresh', 'true');
    const qs = query.toString();
    return requestJson<NewsFeedResponse>(`/api/v1/news${qs ? `?${qs}` : ''}`);
  },

  getGlobalEvents(refresh = false): Promise<GlobalEventsResponse> {
    return requestJson<GlobalEventsResponse>(
      `/api/v1/global/events${refresh ? '?refresh=true' : ''}`
    );
  },

  generateGlobalBrief(refresh = false): Promise<GlobalBriefResponse> {
    return requestJson<GlobalBriefResponse>(
      '/api/v1/global/brief',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh }),
      },
      0
    );
  },

  // Stage 4 — Walk-Forward ML & Explainable AI Advisory Engine
  getRecommendations(params?: {
    horizon?: AdvisoryHorizon;
    mode?: 'weighted' | 'iterative_funnel';
    signal?: string;
    sector?: string;
    minConfidence?: number;
    refresh?: boolean;
  }): Promise<ScreenerResponse> {
    const query = new URLSearchParams();
    if (params?.horizon) query.set('horizon', params.horizon);
    if (params?.mode) query.set('mode', params.mode);
    if (params?.signal && params.signal !== 'ALL') query.set('signal', params.signal);
    if (params?.sector && params.sector !== 'all') query.set('sector', params.sector);
    if (params?.minConfidence && params.minConfidence > 0) {
      query.set('minConfidence', String(params.minConfidence));
    }
    if (params?.refresh) query.set('refresh', 'true');
    const qs = query.toString();
    return requestJson<ScreenerResponse>(`/api/v1/recommendations${qs ? `?${qs}` : ''}`);
  },

  getSymbolRecommendation(
    symbol: string,
    horizon: AdvisoryHorizon = 'long_term',
    refresh = false
  ): Promise<StockRecommendationReport> {
    const query = new URLSearchParams({ horizon });
    if (refresh) query.set('refresh', 'true');
    return requestJson<StockRecommendationReport>(
      `/api/v1/recommendations/${encodeURIComponent(symbol)}?${query.toString()}`
    );
  },

  generateAdvisorNarrative(
    symbol: string,
    horizon: AdvisoryHorizon
  ): Promise<AdvisorNarrativeResponse> {
    return requestJson<AdvisorNarrativeResponse>(
      '/api/v1/advisor/analyse',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, horizon }),
      },
      0
    );
  },

  askStockAdvisor(
    symbol: string,
    horizon: AdvisoryHorizon,
    question: string
  ): Promise<AdvisorAskResponse> {
    return requestJson<AdvisorAskResponse>(
      '/api/v1/advisor/ask',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, horizon, question }),
      },
      0
    );
  },

  // Stage 5 — Recommendation Audit Ledger, Model Performance Calibration & Backtesting
  getRecommendationHistory(params?: {
    symbol?: string;
    horizon?: AdvisoryHorizon | 'all';
    signal?: string;
    limit?: number;
  }): Promise<RecommendationHistoryResponse> {
    const query = new URLSearchParams();
    if (params?.symbol) query.set('symbol', params.symbol);
    if (params?.horizon && params.horizon !== 'all') query.set('horizon', params.horizon);
    if (params?.signal && params.signal !== 'ALL') query.set('signal', params.signal);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return requestJson<RecommendationHistoryResponse>(
      `/api/v1/recommendations/history${qs ? `?${qs}` : ''}`
    );
  },

  captureRecommendationSnapshot(
    symbol: string,
    horizon: AdvisoryHorizon
  ): Promise<{
    logged: boolean;
    id: number | null;
    symbol: string;
    horizon: AdvisoryHorizon;
    signal: string;
    compositeScore: number;
    priceAtSignal: number | null;
    recordedAt: string;
  }> {
    return requestJson(
      '/api/v1/recommendations/history/snapshot',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, horizon }),
      },
      0
    );
  },

  getModelPerformance(
    horizon: AdvisoryHorizon = 'long_term',
    refresh = false
  ): Promise<ModelPerformanceResponse> {
    const query = new URLSearchParams({ horizon });
    if (refresh) query.set('refresh', 'true');
    return requestJson<ModelPerformanceResponse>(
      `/api/v1/models/performance?${query.toString()}`
    );
  },

  runBacktest(params: {
    symbol: string;
    strategyMode: BacktestStrategyMode;
    initialCapitalInr?: number;
    brokeragePct?: number;
    sttPct?: number;
    exchangeAndSebiPct?: number;
    slippagePct?: number;
  }): Promise<BacktestResultResponse> {
    return requestJson<BacktestResultResponse>(
      '/api/v1/backtest/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      0
    );
  },

  // 39-Parameter Excel Stock Analyzer
  analyzeExcelWorkbook(payload: ExcelAnalyzeRequest): Promise<ExcelAnalyzeResponse> {
    return requestJson<ExcelAnalyzeResponse>(
      '/api/v1/excel/analyze',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      0
    );
  },

  explainExcelRecommendations(payload: ExcelExplainRequest): Promise<ExcelExplainResponse> {
    return requestJson<ExcelExplainResponse>(
      '/api/v1/excel/explain',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      0
    );
  },

  async downloadExcelTemplate(): Promise<Blob> {
    const res = await fetch(resolveApiUrl('/api/v1/excel/template'));
    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      throw new Error(extractErrorMessage(rawText, res.status));
    }
    return res.blob();
  },

  async exportRankedExcelWorkbook(params: {
    stocks: ExcelAnalyzedStock[];
    preset: ExcelStrategyPreset;
  }): Promise<Blob> {
    const res = await fetch(resolveApiUrl('/api/v1/excel/export'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      throw new Error(extractErrorMessage(rawText, res.status));
    }
    return res.blob();
  },

  runExcelHistoricalBacktest(params: {
    preset: ExcelStrategyPreset;
    symbols?: string[];
  }): Promise<ExcelBacktestResponse> {
    return requestJson<ExcelBacktestResponse>(
      '/api/v1/excel/backtest',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      0
    );
  },
};

