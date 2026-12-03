import {
  CandlestickChart,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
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

interface SwingTradingAdvisorViewProps {
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onOpenExplorer: (symbol: string) => void;
}

const SWING_QUICK_PICKS = [
  'ICICIBANK.NS',
  'RELIANCE.NS',
  'TCS.NS',
  'SBIN.NS',
  'HCLTECH.NS',
  'BHARTIARTL.NS',
  'INFY.NS',
  'LT.NS',
  'M&M.NS',
];

export function SwingTradingAdvisorView({
  selectedSymbol,
  onSelectSymbol,
  onOpenExplorer,
}: SwingTradingAdvisorViewProps) {
  const [report, setReport] = useState<StockRecommendationReport | null>(null);
  const [chartHistory, setChartHistory] = useState<StockHistoryResponse | null>(null);
  const [chartTech, setChartTech] = useState<TechnicalAnalysisResponse | null>(null);
  const [chartTimeframe, setChartTimeframe] = useState<Timeframe>('3M');
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActiveIdx, setSearchActiveIdx] = useState(-1);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const loadSwingReport = useCallback(async (sym: string, forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const [res, techRes] = await Promise.all([
        api.getSymbolRecommendation(sym, 'swing', forceRefresh),
        api.getTechnicalAnalysis(sym).catch(() => null),
      ]);
      setReport(res);
      setChartTech(techRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to compute swing trading research setup.'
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
    void loadSwingReport(selectedSymbol, false);
  }, [selectedSymbol, loadSwingReport]);

  useEffect(() => {
    void loadChartHistory(selectedSymbol, chartTimeframe);
  }, [selectedSymbol, chartTimeframe, loadChartHistory]);

  useEffect(() => {
    if (!searchOpen) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await api.searchStocks(searchQuery, 'ALL');
        if (!cancelled) {
          setSearchResults(res.results.slice(0, 7));
          setSearchActiveIdx(-1);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQuery, searchOpen]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const selectSearchResult = (sym: string) => {
    onSelectSymbol(sym);
    setSearchQuery('');
    setSearchOpen(false);
    setSearchActiveIdx(-1);
  };

  const setup = report?.swingSetup ?? null;

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium">
            <TrendingUp aria-hidden="true" className="h-4 w-4" />
            <span>Stage 4 · Short-Horizon Swing Trading Research (1D / 5D / 10D)</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
            Swing Trading Advisor
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-3xl">
            Momentum &amp; volatility-driven swing research combining technical structure (50%), news tone (20%), fundamental floor (15%), macro regime (15%), ATR(14) risk levels, and 5D walk-forward ML calibration.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenExplorer(selectedSymbol)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0D1526] hover:bg-slate-800 text-slate-200 border border-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <CandlestickChart aria-hidden="true" className="h-3.5 w-3.5 text-sky-400" />
            Inspect Candlesticks
          </button>
          <button
            type="button"
            aria-busy={loading}
            onClick={() => void loadSwingReport(selectedSymbol, true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            Refresh Setup
          </button>
        </div>
      </div>

      {/* Stock Picker */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div ref={searchBoxRef} className="relative flex-1 max-w-md">
            <Search
              aria-hidden="true"
              className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              role="combobox"
              aria-label="Search NSE or BSE equity for swing analysis"
              aria-expanded={searchOpen && searchResults.length > 0}
              aria-controls="swing-search-listbox"
              aria-activedescendant={
                searchActiveIdx >= 0 && searchResults[searchActiveIdx]
                  ? `swing-opt-${searchResults[searchActiveIdx].symbol}`
                  : undefined
              }
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setSearchActiveIdx((idx) =>
                    searchResults.length > 0 ? (idx + 1) % searchResults.length : -1
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSearchActiveIdx((idx) =>
                    searchResults.length > 0
                      ? (idx - 1 + searchResults.length) % searchResults.length
                      : -1
                  );
                } else if (
                  e.key === 'Enter' &&
                  searchActiveIdx >= 0 &&
                  searchResults[searchActiveIdx]
                ) {
                  e.preventDefault();
                  selectSearchResult(searchResults[searchActiveIdx].symbol);
                } else if (e.key === 'Escape') {
                  setSearchOpen(false);
                }
              }}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search any NSE/BSE equity for 1D–10D swing analysis..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
            />
            {searchOpen && searchResults.length > 0 && (
              <div
                id="swing-search-listbox"
                role="listbox"
                className="absolute left-0 right-0 mt-1 bg-[#0D1526] border border-slate-700 rounded-md shadow-xl z-40 divide-y divide-slate-800/70 overflow-hidden"
              >
                {searchResults.map((r, idx) => (
                  <button
                    key={r.symbol}
                    id={`swing-opt-${r.symbol}`}
                    role="option"
                    aria-selected={idx === searchActiveIdx}
                    type="button"
                    onClick={() => selectSearchResult(r.symbol)}
                    className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-xs ${
                      idx === searchActiveIdx ? 'bg-slate-800/90' : 'hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="font-mono text-slate-100">{r.shortSymbol}</span>
                    <span className="text-slate-300 truncate flex-1">{r.companyName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{r.exchange}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div role="group" aria-label="Quick swing picks" className="flex flex-wrap items-center gap-1.5">
            {SWING_QUICK_PICKS.map((sym) => (
              <button
                key={sym}
                type="button"
                aria-pressed={selectedSymbol === sym}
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
          title="Unable to compute swing trading setup"
          detail={error}
          hint="Check that the backend API server is running and market data feeds are reachable."
          onRetry={() => void loadSwingReport(selectedSymbol, true)}
          retryLabel="Retry Setup"
        />
      )}

      {loading && !report ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-40 bg-[#0D1526] border border-slate-800 rounded-lg" />
          <div className="h-60 bg-[#0D1526] border border-slate-800 rounded-lg" />
        </div>
      ) : report ? (
        <>
          {/* Swing Verdict & Data-Derived Risk Parameters */}
          <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
            <div className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 border-b border-slate-800/80">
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
                  <span className="text-xs text-slate-400">
                    RSI(14): {report.keyMetricsSnapshot.rsi14?.toFixed(1) ?? 'N/A'} · ATR(14):{' '}
                    {setup?.atr14 !== null && setup?.atr14 !== undefined
                      ? `₹${setup.atr14.toFixed(2)} (${setup.atrPercent?.toFixed(2) ?? '—'}%)`
                      : 'N/A'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-6 border-t lg:border-t-0 lg:border-l border-slate-800/80 pt-4 lg:pt-0 lg:pl-6">
                <div>
                  <div className="text-[11px] text-slate-400">Swing Signal</div>
                  <div className="mt-1.5">
                    <SignalBadge signal={report.signal} large />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Swing Score</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {report.compositeScore}
                    <span className="text-xs text-slate-400 font-normal"> / 100</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Confidence</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {report.confidencePct}%
                  </div>
                </div>
              </div>
            </div>

            {/* Data-Derived ATR / Support / Resistance Swing Scenario Table */}
            <div className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="text-xs font-semibold text-slate-200">
                  Data-Derived Swing Scenario Estimates (ATR-Anchored Research Levels)
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Valid Through: {setup?.validUntilDate ?? 'N/A'} (+5 trading sessions)
                </span>
              </div>

              {setup && setup.available ? (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 text-xs">
                  <div>
                    <div className="text-slate-400">Reference Entry Zone</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-slate-100">
                      ₹{setup.entryZoneLow?.toFixed(2) ?? '—'} – ₹
                      {setup.entryZoneHigh?.toFixed(2) ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400 capitalize">
                      {setup.direction} bias estimate
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Stop-Loss Estimate</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-rose-400">
                      ₹{setup.stopLoss?.toFixed(2) ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">1.5× ATR / swing anchor</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Target 1 Estimate</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-emerald-400">
                      ₹{setup.target1?.toFixed(2) ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">1.6R / resistance cap</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Target 2 Estimate</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-emerald-300">
                      ₹{setup.target2?.toFixed(2) ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">2.5R scenario</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Risk : Reward</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-sky-400">
                      1 : {setup.riskRewardRatio !== null && setup.riskRewardRatio !== undefined ? setup.riskRewardRatio.toFixed(2) : '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">Target 1 basis</div>
                  </div>
                  <div>
                    <div className="text-slate-400">20D Support / Resist</div>
                    <div className="mt-1 font-mono tabular-nums text-slate-200">
                      ₹{setup.supportEstimate?.toFixed(0) ?? '—'} / ₹
                      {setup.resistanceEstimate?.toFixed(0) ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-400">Historical 20D range</div>
                  </div>
                </div>
              ) : (
                <div className="py-3 text-xs text-amber-400">
                  No directional entry/target scenario generated because the current swing signal is{' '}
                  <span className="font-mono font-semibold">{report.signal}</span>. Observe 20D support (₹
                  {setup?.supportEstimate?.toFixed(2) ?? 'N/A'}) and resistance (₹
                  {setup?.resistanceEstimate?.toFixed(2) ?? 'N/A'}) until a clear setup forms.
                </div>
              )}

              <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-start gap-2 text-xs text-slate-400">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{setup?.estimateDisclaimer}</span>
              </div>
            </div>
          </section>

          {/* Price Chart + 5D Forward Prediction & Target1 / Stop Levels */}
          <PriceForecastChart
            history={chartHistory}
            indicatorSeries={chartTech?.series}
            technical={chartTech}
            recommendation={report}
            timeframe={chartTimeframe}
            onTimeframeChange={setChartTimeframe}
            defaultForecastMode="5d"
            loading={chartLoading}
            error={chartError}
            onRetry={() => void loadChartHistory(selectedSymbol, chartTimeframe)}
          />

          {/* 4-Pillar Breakdown */}
          <PillarBarsPanel pillars={report.pillars} />

          {/* 5D Walk-Forward ML Diagnostics */}
          <WalkForwardMLPanel ml={report.mlPrediction} />

          {/* Evidence, Risks & Invalidation */}
          <EvidenceAndRisksPanel report={report} />

          {/* Gemini Swing Narrative + Q&A */}
          <GeminiNarrativeAndQAPanel
            symbol={report.symbol}
            horizon="swing"
            companyName={report.companyName}
          />
        </>
      ) : null}
    </div>
  );
}
