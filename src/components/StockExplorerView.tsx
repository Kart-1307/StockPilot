import {
  ArrowDownRight,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Download,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import type { StockRecommendationReport } from '../types/advisor';
import type {
  FundamentalAnalysisResponse,
  TechnicalAnalysisResponse,
} from '../types/analysis';
import type {
  SearchResultItem,
  StockDetailResponse,
  StockHistoryResponse,
  Timeframe,
} from '../types/market';
import {
  formatCurrencyPrice,
  formatMarketCap,
  formatPrice,
  formatSignedChange,
  formatSignedPercent,
  formatTimestampIST,
  formatVolume,
} from '../utils/formatters';
import { CandlestickChart } from './CandlestickChart';
import { FundamentalAnalysisPanel } from './FundamentalAnalysisPanel';
import { TechnicalAnalysisPanel } from './TechnicalAnalysisPanel';
import { useToast } from './ToastContext';

export type ExplorerTab = 'overview' | 'technical' | 'fundamental';

interface StockExplorerViewProps {
  selectedSymbol: string;
  initialTab?: ExplorerTab;
  onSelectSymbol: (symbol: string) => void;
  defaultExchange: 'ALL' | 'NSE' | 'BSE';
  defaultTimeframe: Timeframe;
  watchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
}

export function StockExplorerView({
  selectedSymbol,
  initialTab = 'overview',
  onSelectSymbol,
  defaultExchange,
  defaultTimeframe,
  watchlist,
  onToggleWatchlist,
}: StockExplorerViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [exchangeFilter, setExchangeFilter] = useState<'ALL' | 'NSE' | 'BSE'>(defaultExchange);
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe);
  const [activeTab, setActiveTab] = useState<ExplorerTab>(initialTab);

  const [detail, setDetail] = useState<StockDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [history, setHistory] = useState<StockHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [technical, setTechnical] = useState<TechnicalAnalysisResponse | null>(null);
  const [technicalLoading, setTechnicalLoading] = useState(true);
  const [technicalError, setTechnicalError] = useState<string | null>(null);

  const [fundamental, setFundamental] = useState<FundamentalAnalysisResponse | null>(null);
  const [fundamentalLoading, setFundamentalLoading] = useState(true);
  const [fundamentalError, setFundamentalError] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<StockRecommendationReport | null>(null);
  const { pushToast } = useToast();

  // Keyboard shortcuts 1-7 switch chart timeframes (when not typing in inputs)
  useEffect(() => {
    const tfKeys: Timeframe[] = ['1D', '1W', '1M', '3M', '6M', '1Y', '5Y'];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < tfKeys.length) {
        setTimeframe(tfKeys[idx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    setExchangeFilter(defaultExchange);
  }, [defaultExchange]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, selectedSymbol]);

  useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await api.searchStocks(searchQuery, exchangeFilter);
        if (!cancelled) setSearchResults(res.results);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, exchangeFilter]);

  const fetchDetail = useCallback(async () => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await api.getStockDetail(selectedSymbol);
      setDetail(data);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to fetch stock details.');
    } finally {
      setDetailLoading(false);
    }
  }, [selectedSymbol]);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await api.getStockHistory(selectedSymbol, timeframe);
      setHistory(data);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to fetch historical candles.');
    } finally {
      setHistoryLoading(false);
    }
  }, [selectedSymbol, timeframe]);

  const fetchTechnical = useCallback(async () => {
    setTechnicalLoading(true);
    setTechnicalError(null);
    try {
      const data = await api.getTechnicalAnalysis(selectedSymbol);
      setTechnical(data);
    } catch (err) {
      setTechnicalError(err instanceof Error ? err.message : 'Unable to compute technical analysis.');
    } finally {
      setTechnicalLoading(false);
    }
  }, [selectedSymbol]);

  const fetchFundamental = useCallback(async () => {
    setFundamentalLoading(true);
    setFundamentalError(null);
    try {
      const data = await api.getFundamentalAnalysis(selectedSymbol);
      setFundamental(data);
    } catch (err) {
      setFundamentalError(err instanceof Error ? err.message : 'Unable to load fundamental analysis.');
    } finally {
      setFundamentalLoading(false);
    }
  }, [selectedSymbol]);

  useEffect(() => {
    void fetchDetail();
    void fetchTechnical();
    void fetchFundamental();
    let cancelled = false;
    api
      .getSymbolRecommendation(selectedSymbol, 'swing', false)
      .then((rec) => {
        if (!cancelled) setRecommendation(rec);
      })
      .catch(() => {
        if (!cancelled) setRecommendation(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchDetail, fetchTechnical, fetchFundamental, selectedSymbol]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  const returnsChartData = useMemo(() => {
    if (!detail) return [];
    const entries: Array<{ period: string; value: number | null }> = [
      { period: '1D', value: detail.returns.return1D },
      { period: '1W', value: detail.returns.return1W },
      { period: '1M', value: detail.returns.return1M },
      { period: '3M', value: detail.returns.return3M },
      { period: '6M', value: detail.returns.return6M },
      { period: '1Y', value: detail.returns.return1Y },
    ];
    return entries.filter((e): e is { period: string; value: number } => e.value !== null);
  }, [detail]);

  const isWatchlisted = watchlist.includes(selectedSymbol);

  const exportHistoryCsv = () => {
    if (!history || history.bars.length === 0) return;
    const header = 'Time,Open,High,Low,Close,AdjClose,Volume\n';
    const rows = history.bars
      .map(
        (b) =>
          `${b.time},${b.open},${b.high},${b.low},${b.close},${b.adjClose ?? ''},${b.volume}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${history.symbol}_${history.timeframe}_ohlcv.csv`;
    link.click();
    URL.revokeObjectURL(url);
    pushToast({
      message: `Exported ${history.bars.length} OHLCV bars for ${history.symbol}`,
      tone: 'success',
    });
  };

  const quote = detail?.quote;
  const inst = detail?.instrument;
  const currency = inst?.currency || 'INR';
  const effectiveMarketCap = fundamental?.marketCap ?? quote?.marketCap ?? null;

  const rangePct = useMemo(() => {
    if (
      quote?.price === null ||
      quote?.price === undefined ||
      quote?.week52Low === null ||
      quote?.week52Low === undefined ||
      quote?.week52High === null ||
      quote?.week52High === undefined ||
      quote.week52High <= quote.week52Low
    ) {
      return null;
    }
    return Math.min(
      100,
      Math.max(0, ((quote.price - quote.week52Low) / (quote.week52High - quote.week52Low)) * 100)
    );
  }, [quote]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Directory Column */}
      <aside className="xl:col-span-3 bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-800/90 space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search NSE / BSE symbol or name..."
              aria-label="Search NSE and BSE companies"
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80">
            {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setExchangeFilter(ex)}
                className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  exchangeFilter === ex
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ex === 'ALL' ? 'All Exchanges' : ex}
              </button>
            ))}
          </div>
        </div>

        {watchlist.length > 0 && !searchQuery && (
          <div className="px-4 py-3 border-b border-slate-800/80 bg-[#0A101E]">
            <div className="text-[11px] font-medium text-slate-400 mb-2">Personal Watchlist</div>
            <div className="flex flex-wrap gap-1.5">
              {watchlist.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onSelectSymbol(sym)}
                  className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                    selectedSymbol === sym
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                      : 'bg-[#0D1526] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {sym.replace(/\.(NS|BO)$/i, '')}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-800/60">
          {searchLoading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-9 bg-slate-800/50 rounded animate-pulse" />
              ))}
            </div>
          ) : searchResults.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No NSE/BSE instruments matched &ldquo;{searchQuery}&rdquo;. Try typing <span className="font-mono text-slate-200">INFY</span> or <span className="font-mono text-slate-200">HDFCBANK</span>.
            </div>
          ) : (
            searchResults.map((item) => {
              const active = item.symbol === selectedSymbol;
              return (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(item.symbol)}
                  className={`w-full text-left px-4 py-3 transition-colors focus:outline-none focus-visible:bg-slate-800/60 ${
                    active ? 'bg-slate-800/80' : 'hover:bg-slate-800/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-mono font-medium text-slate-100 truncate">
                      {item.shortSymbol}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {item.exchange}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400 truncate">{item.companyName}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500 truncate">{item.sector}</div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Workspace Column */}
      <div className="xl:col-span-9 space-y-6 min-w-0">
        {/* Company Header Panel */}
        <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
          {detailLoading && !detail ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-6 w-64 bg-slate-800 rounded" />
              <div className="h-4 w-96 bg-slate-800/70 rounded" />
            </div>
          ) : detailError && !detail ? (
            <div className="text-sm text-amber-400">{detailError}</div>
          ) : (
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
                  <span className="font-mono text-sky-400 font-medium">{inst?.symbol ?? selectedSymbol}</span>
                  <span aria-hidden="true">·</span>
                  <span>{inst?.exchange ?? 'NSE'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{fundamental?.sector || inst?.sector || 'Equity'}</span>
                  {(fundamental?.industry || inst?.industry) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{fundamental?.industry || inst?.industry}</span>
                    </>
                  )}
                  {inst?.isin && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-500">ISIN {inst.isin}</span>
                    </>
                  )}
                </div>

                <h1 className="mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight text-slate-50">
                  {inst?.companyName ?? selectedSymbol}
                </h1>

                <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
                  <span>
                    Market Cap: <span className="text-slate-200">{formatMarketCap(effectiveMarketCap, currency)}</span>
                  </span>
                  <span>
                    Last Quote: <span className="text-slate-200">{formatTimestampIST(quote?.timestamp)}</span>
                  </span>
                  {technical?.statisticalScore.score !== null && technical?.statisticalScore.score !== undefined && (
                    <span>
                      Stat Score: <span className="text-slate-100">{technical.statisticalScore.score}/100</span>
                    </span>
                  )}
                  {fundamental?.researchScore.overallScore !== null && fundamental?.researchScore.overallScore !== undefined && (
                    <span>
                      Fund Score: <span className="text-slate-100">{fundamental.researchScore.overallScore}/100</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center lg:flex-col lg:items-end justify-between gap-2 shrink-0">
                <div className="text-left lg:text-right">
                  <div className="text-2xl sm:text-3xl font-mono font-semibold tabular-nums text-slate-50">
                    {formatCurrencyPrice(quote?.price, currency)}
                  </div>
                  <div className="mt-0.5 flex items-center lg:justify-end gap-1.5 text-xs font-mono tabular-nums">
                    {quote?.change !== null && quote?.change !== undefined ? (
                      <span
                        className={`inline-flex items-center gap-0.5 ${
                          quote.change >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {quote.change >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {formatSignedChange(quote.change)} ({formatSignedPercent(quote.changePercent)})
                      </span>
                    ) : (
                      <span className="text-amber-400">Change unavailable</span>
                    )}
                    <span className="text-slate-500">vs prev close</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleWatchlist(selectedSymbol)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    isWatchlisted
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                      : 'bg-[#090E1A] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {isWatchlisted ? (
                    <>
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      In Watchlist
                    </>
                  ) : (
                    <>
                      <Bookmark className="h-3.5 w-3.5" />
                      Watch Stock
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Session Key Stats Row */}
          <dl className="mt-5 pt-4 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <dt className="text-slate-400">Previous Close</dt>
              <dd className="mt-1 font-mono tabular-nums text-sm text-slate-100">
                {formatCurrencyPrice(quote?.previousClose, currency)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Day Range (L – H)</dt>
              <dd className="mt-1 font-mono tabular-nums text-sm text-slate-100">
                {formatPrice(quote?.dayLow, currency)} – {formatPrice(quote?.dayHigh, currency)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">52-Week Range</dt>
              <dd className="mt-1 font-mono tabular-nums text-sm text-slate-100">
                {formatPrice(quote?.week52Low, currency)} – {formatPrice(quote?.week52High, currency)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Latest Volume</dt>
              <dd className="mt-1 font-mono tabular-nums text-sm text-slate-100">
                {formatVolume(detail?.volumeAnalysis.latestVolume)}
              </dd>
            </div>
          </dl>
        </section>

        {/* Interactive Candlestick Chart with Stage 2 Overlays & Forward Forecast Cone */}
        <CandlestickChart
          history={history}
          indicatorSeries={technical?.series}
          technical={technical}
          recommendation={recommendation}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          defaultForecastMode="5d"
          loading={historyLoading}
          error={historyError}
          onRetry={fetchHistory}
        />

        {/* Explorer Analysis Tabs */}
        <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800/90">
            <div
              role="tablist"
              aria-label="Stock analysis sections"
              className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'overview'}
                onClick={() => setActiveTab('overview')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'overview'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Returns &amp; Volume
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'technical'}
                onClick={() => setActiveTab('technical')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'technical'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Statistical &amp; Technical
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'fundamental'}
                onClick={() => setActiveTab('fundamental')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'fundamental'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Fundamental Analysis
              </button>
            </div>

            {activeTab === 'overview' && history && history.bars.length > 0 && (
              <button
                type="button"
                onClick={exportHistoryCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#090E1A] border border-slate-800 hover:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Export OHLCV CSV
              </button>
            )}
          </div>

          {activeTab === 'overview' && (
            <div className="p-5 space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Historical Trailing Returns (%)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 mb-4">
                    Calculated directly from real trading-session closing prices over the past year.
                  </p>

                  {returnsChartData.length === 0 ? (
                    <div className="h-[190px] flex items-center justify-center text-xs text-slate-500 border border-slate-800/80 rounded-md">
                      Insufficient historical closes to compute period returns.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={190}>
                      <BarChart data={returnsChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                        <XAxis
                          dataKey="period"
                          tick={{ fill: '#CBD5E1', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                          axisLine={{ stroke: '#1E293B' }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                          tickFormatter={(v: number) => `${v}%`}
                          axisLine={false}
                          tickLine={false}
                        />
                        <ReferenceLine y={0} stroke="#475569" />
                        <Tooltip
                          cursor={{ fill: 'rgba(51, 65, 85, 0.25)' }}
                          contentStyle={{
                            backgroundColor: '#0F172A',
                            borderColor: '#334155',
                            borderRadius: '6px',
                            fontSize: '12px',
                          }}
                          formatter={(val: unknown) => {
                            const num = typeof val === 'number' ? val : Number(val);
                            return [`${num > 0 ? '+' : ''}${num.toFixed(2)}%`, 'Trailing Return'];
                          }}
                        />
                        <Bar dataKey="value" radius={[3, 3, 0, 0]} barSize={28}>
                          {returnsChartData.map((entry) => (
                            <Cell key={entry.period} fill={entry.value >= 0 ? '#10B981' : '#EF4444'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>

                <div className="lg:col-span-5 space-y-5">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-200">Volume Participation</h3>
                    <dl className="mt-2.5 divide-y divide-slate-800/70 text-xs">
                      <div className="py-2 flex items-center justify-between">
                        <dt className="text-slate-400">Latest Session Volume</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatVolume(detail?.volumeAnalysis.latestVolume)}
                        </dd>
                      </div>
                      <div className="py-2 flex items-center justify-between">
                        <dt className="text-slate-400">20-Day Average Volume</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatVolume(detail?.volumeAnalysis.avgVolume20D)}
                        </dd>
                      </div>
                      <div className="py-2 flex items-center justify-between">
                        <dt className="text-slate-400">Relative Volume Ratio</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {detail?.volumeAnalysis.volumeRatio !== null &&
                          detail?.volumeAnalysis.volumeRatio !== undefined
                            ? `${detail.volumeAnalysis.volumeRatio.toFixed(2)}x (${formatSignedPercent(detail.volumeAnalysis.volumeChangePercent)})`
                            : 'N/A'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-200">52-Week Price Position</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {rangePct !== null ? `${rangePct.toFixed(0)}% of range` : 'N/A'}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-sky-500 rounded-full"
                        style={{ width: `${rangePct ?? 0}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                      <span>Low {formatPrice(quote?.week52Low, currency)}</span>
                      <span>High {formatPrice(quote?.week52High, currency)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800/80">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Recent Historical OHLCV Sessions ({timeframe})
                  </h3>
                  <span className="text-xs text-slate-500">Showing latest 12 bars</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 font-sans">
                        <th className="py-2 pr-4">Date / Time</th>
                        <th className="py-2 px-3 text-right">Open</th>
                        <th className="py-2 px-3 text-right">High</th>
                        <th className="py-2 px-3 text-right">Low</th>
                        <th className="py-2 px-3 text-right">Close</th>
                        <th className="py-2 px-3 text-right">Adj Close</th>
                        <th className="py-2 pl-3 text-right">Volume</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {(history?.bars ?? [])
                        .slice(-12)
                        .reverse()
                        .map((bar) => (
                          <tr key={bar.time} className="hover:bg-slate-800/30">
                            <td className="py-2 pr-4 text-slate-300">
                              {timeframe === '1D' || timeframe === '1W'
                                ? formatTimestampIST(new Date(bar.timestamp * 1000).toISOString())
                                : bar.time}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-200">
                              {formatPrice(bar.open, currency)}
                            </td>
                            <td className="py-2 px-3 text-right text-emerald-400">
                              {formatPrice(bar.high, currency)}
                            </td>
                            <td className="py-2 px-3 text-right text-rose-400">
                              {formatPrice(bar.low, currency)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-100 font-medium">
                              {formatPrice(bar.close, currency)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-400">
                              {bar.adjClose !== null ? formatPrice(bar.adjClose, currency) : '—'}
                            </td>
                            <td className="py-2 pl-3 text-right text-slate-300">
                              {formatVolume(bar.volume)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <p className="mt-3 text-[11.5px] text-slate-500">{detail?.corporateActionNote}</p>
              </div>
            </div>
          )}

          {activeTab === 'technical' && (
            <TechnicalAnalysisPanel
              data={technical}
              loading={technicalLoading}
              error={technicalError}
              onRetry={() => void fetchTechnical()}
            />
          )}

          {activeTab === 'fundamental' && (
            <FundamentalAnalysisPanel
              data={fundamental}
              loading={fundamentalLoading}
              error={fundamentalError}
              onRetry={() => void fetchFundamental()}
            />
          )}
        </section>
      </div>
    </div>
  );
}
