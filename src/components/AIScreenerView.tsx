import {
  AlertCircle,
  Clock,
  Compass,
  Filter,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import type {
  AdvisoryHorizon,
  RecommendationSignal,
  ScreenerResponse,
} from '../types/advisor';
import { formatPrice, formatSignedPercent, formatTimestampIST } from '../utils/formatters';
import { SignalBadge } from './AdvisorShared';

interface AIScreenerViewProps {
  initialLongTerm: ScreenerResponse | null;
  onOpenAdvisor: (symbol: string, horizon: AdvisoryHorizon) => void;
  onOpenExplorer: (symbol: string) => void;
}

const SIGNAL_OPTIONS: Array<'ALL' | RecommendationSignal> = [
  'ALL',
  'STRONG BUY',
  'BUY',
  'HOLD',
  'SELL',
  'STRONG SELL',
  'NO SIGNAL',
];

export function AIScreenerView({
  initialLongTerm,
  onOpenAdvisor,
  onOpenExplorer,
}: AIScreenerViewProps) {
  const [horizon, setHorizon] = useState<AdvisoryHorizon>('long_term');
  const [rankingMode, setRankingMode] = useState<'weighted' | 'iterative_funnel'>('weighted');
  const [data, setData] = useState<ScreenerResponse | null>(initialLongTerm);
  const [loading, setLoading] = useState<boolean>(!initialLongTerm);
  const [error, setError] = useState<string | null>(null);

  const [signalFilter, setSignalFilter] = useState<'ALL' | RecommendationSignal>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [minConfidence, setMinConfidence] = useState<number>(0);
  const [query, setQuery] = useState<string>('');
  const usedInitialRef = useRef<boolean>(Boolean(initialLongTerm));

  const loadScreener = useCallback(
    async (
      targetHorizon: AdvisoryHorizon,
      forceRefresh = false,
      targetMode: 'weighted' | 'iterative_funnel' = rankingMode
    ) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getRecommendations({
          horizon: targetHorizon,
          mode: targetMode,
          refresh: forceRefresh,
        });
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to compute AI stock screener.');
      } finally {
        setLoading(false);
      }
    },
    [rankingMode]
  );

  useEffect(() => {
    if (horizon === 'long_term' && rankingMode === 'weighted' && initialLongTerm && usedInitialRef.current) {
      usedInitialRef.current = false;
      setData(initialLongTerm);
      setLoading(false);
      return;
    }
    void loadScreener(horizon, false, rankingMode);
  }, [horizon, rankingMode, initialLongTerm, loadScreener]);

  const sectors = useMemo(() => {
    const set = new Set<string>();
    for (const item of data?.items ?? []) set.add(item.sector);
    return Array.from(set).sort();
  }, [data]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      if (signalFilter !== 'ALL' && item.signal !== signalFilter) return false;
      if (sectorFilter !== 'all' && item.sector !== sectorFilter) return false;
      if (item.confidencePct < minConfidence) return false;
      if (q) {
        const hay = `${item.symbol} ${item.companyName} ${item.sector} ${item.signal}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, signalFilter, sectorFilter, minConfidence, query]);

  const bullishCount = (data?.counts['STRONG BUY'] ?? 0) + (data?.counts.BUY ?? 0);
  const bearishCount = (data?.counts['STRONG SELL'] ?? 0) + (data?.counts.SELL ?? 0);

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium">
            <Filter className="h-4 w-4" />
            <span>Stage 4 · Multi-Factor Quantitative &amp; Walk-Forward ML Screener</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
            AI Stock Screener
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-3xl">
            Screens tracked NSE equities across Statistical, Fundamental, Global Macro, News Sentiment, and Walk-Forward ML pillars with strict conflict and data-freshness gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Horizon Mode Toggle */}
          <div className="inline-flex bg-[#0D1526] border border-slate-800 rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setHorizon('long_term')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                horizon === 'long_term'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              Long-Term (1M–6M)
            </button>
            <button
              type="button"
              onClick={() => setHorizon('swing')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                horizon === 'swing'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              Swing (1D–10D)
            </button>
          </div>

          {/* Ranking Mode Toggle (Weighted vs Iterative Funnel) */}
          <div className="inline-flex bg-[#0D1526] border border-slate-800 rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setRankingMode('weighted')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors ${
                rankingMode === 'weighted'
                  ? 'bg-emerald-600/80 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Weighted Composite
            </button>
            <button
              type="button"
              onClick={() => setRankingMode('iterative_funnel')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors ${
                rankingMode === 'iterative_funnel'
                  ? 'bg-emerald-600/80 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Factor Funnel
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadScreener(horizon, true, rankingMode)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Re-Run Screener
          </button>
        </div>
      </div>

      {data?.rankingMode === 'iterative_funnel' && data.funnelStats && (
        <div className="bg-[#0D1526] border border-emerald-500/30 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-emerald-300 font-medium">
            Sequential Value → Quality → Momentum Funnel Active
          </span>
          <div className="font-mono text-slate-300 tabular-nums">
            Universe {data.funnelStats.universeCount} → Value Pass{' '}
            <span className="text-sky-300">{data.funnelStats.valuePassCount}</span> → Quality Floor{' '}
            <span className="text-emerald-300">{data.funnelStats.qualityPassCount}</span> → Ranked{' '}
            <span className="text-slate-100 font-semibold">{data.funnelStats.momentumRankedCount}</span>
          </div>
        </div>
      )}

      {/* 4-Column Signal Distribution KPI Strip */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Constructive (BUY / STRONG BUY)</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-emerald-400">
            {data ? bullishCount : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            {data ? `${data.counts['STRONG BUY']} Strong Buy · ${data.counts.BUY} Buy` : 'Evaluating...'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Neutral / Hold</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-sky-300">
            {data ? data.counts.HOLD : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Balanced risk-reward or watch</div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Cautionary (SELL / STRONG SELL)</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-rose-400">
            {data ? bearishCount : '—'}
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            {data ? `${data.counts['STRONG SELL']} Strong Sell · ${data.counts.SELL} Sell` : 'Evaluating...'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">NO SIGNAL (Conflict / Data Gate)</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-amber-400">
            {data ? data.counts['NO SIGNAL'] : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Suppressed when evidence conflicts</div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SIGNAL_OPTIONS.map((sig) => (
            <button
              key={sig}
              type="button"
              onClick={() => setSignalFilter(sig)}
              className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                signalFilter === sig
                  ? 'bg-sky-600/20 border-sky-500/60 text-sky-300 font-medium'
                  : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {sig}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-800/70 items-center">
          <div className="md:col-span-4 relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter screener stocks by symbol, company, or sector"
              placeholder="Search ticker, company name, or sector..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              aria-label="Filter screener by sector"
              className="w-full px-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="all">All Sectors ({sectors.length})</option>
              {sectors.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center gap-3 text-xs text-slate-300">
            <label htmlFor="min-confidence" className="whitespace-nowrap">
              Min Confidence:{' '}
              <span className="font-mono text-slate-100">{minConfidence}%</span>
            </label>
            <input
              id="min-confidence"
              type="range"
              min={0}
              max={85}
              step={5}
              value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
              className="flex-1 accent-sky-500"
            />
          </div>

          <div className="md:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setSignalFilter('ALL');
                setSectorFilter('all');
                setMinConfidence(0);
                setQuery('');
              }}
              disabled={
                signalFilter === 'ALL' &&
                sectorFilter === 'all' &&
                minConfidence === 0 &&
                query.trim() === ''
              }
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#090E1A] hover:bg-slate-800 disabled:opacity-40 text-slate-200 transition-colors whitespace-nowrap"
            >
              Reset Filters
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div className="bg-[#0D1526] border border-rose-500/40 rounded-lg p-4 flex items-center justify-between gap-4 text-xs text-rose-400">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void loadScreener(horizon, true)}
            className="px-3 py-1.5 bg-sky-600 text-white rounded-md"
          >
            Retry
          </button>
        </div>
      )}

      {/* Screener Results Matrix */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Multi-Factor Screener Output ({horizon === 'long_term' ? 'Long-Term Profile' : 'Swing Trading Profile'})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Showing {filteredItems.length} of {data?.evaluatedCount ?? 0} evaluated NSE large-cap equities
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-400">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            {formatTimestampIST(data?.generatedAt)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11.5px] font-medium text-slate-400">
                <th className="py-2.5 px-5">Stock / Sector</th>
                <th className="py-2.5 px-3 text-right">Last Price</th>
                <th className="py-2.5 px-4">Signal</th>
                <th className="py-2.5 px-3 text-right">Score / Conf</th>
                <th className="py-2.5 px-3 text-right">4 Pillars (S/F/M/N)</th>
                <th className="py-2.5 px-3 text-right">Walk-Forward ML</th>
                <th className="py-2.5 px-5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {loading && !data ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="py-4 px-5">
                      <div className="h-4 bg-slate-800/70 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No equities match the selected screener filters.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const pStat = item.pillars.find((p) => p.key === 'statistical')?.score;
                  const pFund = item.pillars.find((p) => p.key === 'fundamental')?.score;
                  const pMac = item.pillars.find((p) => p.key === 'macro')?.score;
                  const pSent = item.pillars.find((p) => p.key === 'sentiment')?.score;

                  return (
                    <tr key={item.symbol} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-mono font-semibold text-slate-100 text-[13px]">
                          {item.shortSymbol}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                          {item.sector}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-100">₹{formatPrice(item.price, 'INR')}</div>
                        <div
                          className={`text-[11px] ${
                            (item.changePercent ?? 0) > 0
                              ? 'text-emerald-400'
                              : (item.changePercent ?? 0) < 0
                                ? 'text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {formatSignedPercent(item.changePercent)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <SignalBadge signal={item.signal} />
                        {item.conflictDetected && (
                          <div className="text-[10.5px] text-amber-400 mt-0.5">Conflict flagged</div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-100 font-semibold">{item.compositeScore}/100</div>
                        <div className="text-[11px] text-slate-400">{item.confidencePct}% conf</div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[11.5px] text-slate-300 whitespace-nowrap">
                        {pStat ?? '—'} / {pFund ?? '—'} / {pMac ?? '—'} / {pSent ?? '—'}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {item.mlPrediction ? (
                          <div>
                            <div
                              className={
                                item.mlPrediction.probPositive >= 0.56
                                  ? 'text-emerald-400'
                                  : item.mlPrediction.probPositive <= 0.44
                                    ? 'text-rose-400'
                                    : 'text-slate-200'
                              }
                            >
                              P(Up) {Math.round(item.mlPrediction.probPositive * 100)}%
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              OOS {item.mlPrediction.validation.outOfSampleAccuracyPct.toFixed(0)}% · Brier{' '}
                              {item.mlPrediction.validation.brierScore.toFixed(2)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500">N/A</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenAdvisor(item.symbol, horizon)}
                            className="text-xs font-medium text-sky-400 hover:text-sky-300"
                          >
                            Full Thesis
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenExplorer(item.symbol)}
                            className="text-xs text-slate-400 hover:text-slate-200"
                          >
                            Chart
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-slate-800/80 bg-[#0A101E] text-[11.5px] text-slate-400">
          {data?.methodologyNote ??
            'All screener scores combine live statistical, fundamental, macro, news sentiment, and walk-forward ML validation. Personal research & educational use only.'}
        </div>
      </section>
    </div>
  );
}
