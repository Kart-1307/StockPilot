import {
  CandlestickChart,
  Compass,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { StockRecommendationReport } from '../types/advisor';
import type { TechnicalAnalysisResponse } from '../types/analysis';
import type { SearchResultItem, StockHistoryResponse, Timeframe } from '../types/market';
import { formatPrice, formatSignedPercent } from '../utils/formatters';
import {
  EvidenceAndRisksPanel,
  GeminiNarrativeAndQAPanel,
  PillarBarsPanel,
  SignalBadge,
  WalkForwardMLPanel,
} from './AdvisorShared';
import { CandlestickChart as PriceForecastChart } from './CandlestickChart';
import { ErrorStateCard } from './UsabilityPrimitives';

interface LongTermAdvisorViewProps {
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onOpenExplorer: (symbol: string) => void;
}

const QUICK_PICKS = [
  'TCS.NS',
  'HDFCBANK.NS',
  'RELIANCE.NS',
  'ICICIBANK.NS',
  'INFY.NS',
  'SBIN.NS',
  'SUNPHARMA.NS',
  'M&M.NS',
  'LT.NS',
];

export function LongTermAdvisorView({
  selectedSymbol,
  onSelectSymbol,
  onOpenExplorer,
}: LongTermAdvisorViewProps) {
  const [report, setReport] = useState<StockRecommendationReport | null>(null);
  const [chartHistory, setChartHistory] = useState<StockHistoryResponse | null>(null);
  const [chartTech, setChartTech] = useState<TechnicalAnalysisResponse | null>(null);
  const [chartTimeframe, setChartTimeframe] = useState<Timeframe>('6M');
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const loadReport = useCallback(async (sym: string, forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const [res, techRes] = await Promise.all([
        api.getSymbolRecommendation(sym, 'long_term', forceRefresh),
        api.getTechnicalAnalysis(sym).catch(() => null),
      ]);
      setReport(res);
      setChartTech(techRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate long-term advisory report.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadChartHistory = useCallback(async (sym: string, tf: Timeframe) => {
    setChartLoading(true);
    setChartError(null);
    try {
      const h = await api.getStockHistory(sym, tf);
      setChartHistory(h);
    } catch (err) {
      setChartHistory(null);
      setChartError(err instanceof Error ? err.message : 'Unable to load chart candles.');
    } finally {
      setChartLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(selectedSymbol, false);
  }, [selectedSymbol, loadReport]);

  useEffect(() => {
    void loadChartHistory(selectedSymbol, chartTimeframe);
  }, [selectedSymbol, chartTimeframe, loadChartHistory]);

  useEffect(() => {
    if (!searchOpen) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await api.searchStocks(searchQuery, 'ALL');
        if (!cancelled) setSearchResults(res.results.slice(0, 7));
      } catch {
        if (!cancelled) setSearchResults([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQuery, searchOpen]);

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium">
            <Compass className="h-4 w-4" />
            <span>Stage 4 · Long-Term Investing Horizon (1M / 3M / 6M)</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
            Long-Term Investment Advisor
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-3xl">
            Fundamental-led multi-factor research weighting corporate financials (45%), statistical trend (20%), global macro exposure (20%), news sentiment (15%), and 20D walk-forward ML calibration.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenExplorer(selectedSymbol)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0D1526] hover:bg-slate-800 text-slate-200 border border-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <CandlestickChart className="h-3.5 w-3.5 text-sky-400" />
            Open Full Explorer
          </button>
          <button
            type="button"
            onClick={() => void loadReport(selectedSymbol, true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Thesis
          </button>
        </div>
      </div>

      {/* Stock Picker Bar */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search NSE or BSE company for long-term analysis"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSearchOpen(false);
              }}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search any NSE/BSE company for Long-Term analysis..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
            />
            {searchOpen && searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-[#0D1526] border border-slate-700 rounded-md shadow-xl z-40 divide-y divide-slate-800/70 overflow-hidden">
                {searchResults.map((r) => (
                  <button
                    key={r.symbol}
                    type="button"
                    onMouseDown={() => {
                      onSelectSymbol(r.symbol);
                      setSearchQuery('');
                      setSearchOpen(false);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-slate-800/70 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-mono text-slate-100">{r.shortSymbol}</span>
                    <span className="text-slate-300 truncate flex-1">{r.companyName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{r.exchange}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_PICKS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectSymbol(sym)}
                className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                  selectedSymbol === sym
                    ? 'bg-sky-600/20 border-sky-500/60 text-sky-300 font-medium'
                    : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {sym.replace('.NS', '')}
              </button>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <ErrorStateCard
          title="Unable to generate long-term advisory report"
          detail={error}
          hint="Check that the backend API server is reachable and retry."
          onRetry={() => void loadReport(selectedSymbol, true)}
          retryLabel="Retry Analysis"
        />
      )}

      {loading && !report ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-36 bg-[#0D1526] border border-slate-800 rounded-lg" />
          <div className="h-64 bg-[#0D1526] border border-slate-800 rounded-lg" />
        </div>
      ) : report ? (
        <>
          {/* Verdict Hero Strip */}
          <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="font-mono text-sky-400">{report.symbol}</span>
                  <span aria-hidden="true">·</span>
                  <span>{report.sector}</span>
                  <span aria-hidden="true">·</span>
                  <span>{report.horizonLabel}</span>
                </div>
                <h2 className="mt-1 text-xl font-semibold text-slate-50">
                  {report.companyName}
                </h2>
                <div className="mt-2 flex flex-wrap items-baseline gap-3 font-mono tabular-nums">
                  <span className="text-2xl font-semibold text-slate-100">
                    ₹{formatPrice(report.price, 'INR')}
                  </span>
                  <span
                    className={`text-xs ${
                      (report.changePercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatSignedPercent(report.changePercent)}
                  </span>
                  <span className="text-xs text-slate-500">As of {report.asOfDate ?? 'Latest EOD'}</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-6 border-t lg:border-t-0 lg:border-l border-slate-800/80 pt-4 lg:pt-0 lg:pl-6">
                <div>
                  <div className="text-[11px] text-slate-400">Long-Term Rating</div>
                  <div className="mt-1.5">
                    <SignalBadge signal={report.signal} large />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Composite Score</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {report.compositeScore}
                    <span className="text-xs text-slate-500 font-normal"> / 100</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Calibrated Confidence</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {report.confidencePct}%
                  </div>
                </div>
              </div>
            </div>

            {/* Key Fundamental & Macro Context Strip */}
            <div className="mt-5 pt-4 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <div className="text-slate-500">Fundamental Rating</div>
                <div className="mt-0.5 font-medium text-slate-200">
                  {report.keyMetricsSnapshot.fundamentalRating ?? 'N/A'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Trailing P/E</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                  {report.keyMetricsSnapshot.peRatio !== null
                    ? `${report.keyMetricsSnapshot.peRatio.toFixed(2)}x`
                    : 'N/A'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">ROE</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                  {report.keyMetricsSnapshot.roePct !== null
                    ? `${report.keyMetricsSnapshot.roePct.toFixed(1)}%`
                    : 'N/A'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Revenue Growth</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                  {report.keyMetricsSnapshot.revenueGrowthPct !== null
                    ? formatSignedPercent(report.keyMetricsSnapshot.revenueGrowthPct)
                    : 'N/A'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">3M vs NIFTY 50</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-200">
                  {formatSignedPercent(report.keyMetricsSnapshot.rs3MVsNifty)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Sector Macro Stance</div>
                <div className="mt-0.5 font-mono text-slate-200 capitalize">
                  {report.keyMetricsSnapshot.sectorMacroImpact}
                </div>
              </div>
            </div>
          </section>

          {/* Price Trajectory + Forward Prediction Cone (+20D) */}
          <PriceForecastChart
            history={chartHistory}
            indicatorSeries={chartTech?.series}
            technical={chartTech}
            recommendation={report}
            timeframe={chartTimeframe}
            onTimeframeChange={setChartTimeframe}
            defaultForecastMode="20d"
            loading={chartLoading}
            error={chartError}
            onRetry={() => void loadChartHistory(selectedSymbol, chartTimeframe)}
          />

          {/* 4-Pillar Breakdown */}
          <PillarBarsPanel pillars={report.pillars} />

          {/* Walk-Forward ML Diagnostics */}
          <WalkForwardMLPanel ml={report.mlPrediction} />

          {/* Evidence, Risks & Invalidation */}
          <EvidenceAndRisksPanel report={report} />

          {/* Gemini Natural Language Synthesis + Evidence-Grounded Q&A */}
          <GeminiNarrativeAndQAPanel
            symbol={report.symbol}
            horizon="long_term"
            companyName={report.companyName}
          />
        </>
      ) : null}
    </div>
  );
}
