import {
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Clock,
  Minus,
  RefreshCw,
} from 'lucide-react';
import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AdvisoryHorizon, ScreenerResponse } from '../types/advisor';
import type { DashboardSignalsResponse } from '../types/analysis';
import type { GlobalEventsResponse, NewsFeedResponse } from '../types/intelligence';
import type {
  GlobalMarketsResponse,
  IndianMarketsResponse,
  MarketIndexQuote,
  StockSnapshot,
} from '../types/market';
import {
  formatCurrencyPrice,
  formatPrice,
  formatSignedChange,
  formatSignedPercent,
  formatTimestampIST,
  formatVolume,
  safeExternalUrl,
} from '../utils/formatters';
import { SignalBadge } from './AdvisorShared';
import type { NavSectionId } from './Sidebar';
import type { ExplorerTab } from './StockExplorerView';

interface DashboardViewProps {
  indianMarkets: IndianMarketsResponse | null;
  globalMarkets: GlobalMarketsResponse | null;
  trackedStocks: StockSnapshot[];
  dashboardSignals: DashboardSignalsResponse | null;
  globalEvents: GlobalEventsResponse | null;
  newsFeed: NewsFeedResponse | null;
  screenerLongTerm: ScreenerResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSelectStock: (symbol: string, tab?: ExplorerTab) => void;
  onOpenAdvisor: (symbol: string, horizon: AdvisoryHorizon) => void;
  onNavigate: (section: NavSectionId) => void;
}

function DirectionIndicator({ quote }: { quote: MarketIndexQuote }) {
  if (quote.dataStatus === 'unavailable' || quote.changePercent === null) {
    return <span className="text-xs text-amber-400">Unavailable</span>;
  }
  if (quote.direction === 'advancing') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-emerald-400">
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        {formatSignedPercent(quote.changePercent)}
      </span>
    );
  }
  if (quote.direction === 'declining') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-rose-400">
        <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
        {formatSignedPercent(quote.changePercent)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-slate-400">
      <Minus className="h-3.5 w-3.5 shrink-0" />
      0.00%
    </span>
  );
}

function directionLabel(direction: MarketIndexQuote['direction']): string {
  if (direction === 'advancing') return 'Advancing';
  if (direction === 'declining') return 'Declining';
  if (direction === 'flat') return 'Flat';
  return 'Unavailable';
}

export function DashboardView({
  indianMarkets,
  globalMarkets,
  trackedStocks,
  dashboardSignals,
  globalEvents,
  newsFeed,
  screenerLongTerm,
  loading,
  error,
  onRefresh,
  onSelectStock,
  onOpenAdvisor,
  onNavigate,
}: DashboardViewProps) {
  const { advancingStocks, decliningStocks, sectorSummary, summaryMetrics } = useMemo(() => {
    const valid = trackedStocks.filter((s) => s.changePercent !== null && s.price !== null);
    const sortedDesc = [...valid].sort((a, b) => (b.changePercent ?? 0) - (a.changePercent ?? 0));
    const advancing = sortedDesc.filter((s) => (s.changePercent ?? 0) > 0).slice(0, 5);
    const declining = [...valid]
      .sort((a, b) => (a.changePercent ?? 0) - (b.changePercent ?? 0))
      .filter((s) => (s.changePercent ?? 0) < 0)
      .slice(0, 5);

    const sectorMap = new Map<string, { sum: number; count: number }>();
    for (const s of valid) {
      const cur = sectorMap.get(s.sector) ?? { sum: 0, count: 0 };
      cur.sum += s.changePercent ?? 0;
      cur.count += 1;
      sectorMap.set(s.sector, cur);
    }

    const sectors = Array.from(sectorMap.entries())
      .map(([sector, { sum, count }]) => ({
        sector: sector.replace('Information Technology', 'IT Services').replace('Banking & Finance', 'Banking'),
        avgChange: Math.round((sum / count) * 100) / 100,
        count,
      }))
      .sort((a, b) => b.avgChange - a.avgChange);

    const upCount = valid.filter((s) => (s.changePercent ?? 0) > 0).length;
    const downCount = valid.filter((s) => (s.changePercent ?? 0) < 0).length;
    const nifty = indianMarkets?.benchmarks.find((b) => b.id === 'nifty-50');
    const indiaVix = indianMarkets?.benchmarks.find((b) => b.id === 'india-vix');

    return {
      advancingStocks: advancing,
      decliningStocks: declining,
      sectorSummary: sectors,
      summaryMetrics: {
        validCount: valid.length,
        upCount,
        downCount,
        nifty,
        indiaVix,
      },
    };
  }, [trackedStocks, indianMarkets]);

  if (error && !indianMarkets && !globalMarkets) {
    return (
      <div className="bg-[#0D1526] border border-slate-800 rounded-lg p-8 text-center">
        <AlertCircle className="h-7 w-7 text-amber-400 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-slate-100">Market Data Temporarily Unavailable</h2>
        <p className="mt-1.5 text-sm text-slate-400 max-w-lg mx-auto">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Market Sync
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Page Title & Data Freshness Strip */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            Indian &amp; Global Market Overview
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Delayed and historical end-of-day benchmarks across NSE, BSE, and global macro indicators.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            Synced: {formatTimestampIST(indianMarkets?.fetchedAt)}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-amber-400/90">Delayed / EOD Feed</span>
        </div>
      </div>

      {/* Indian Benchmarks Strip (4-Column Equal Row) */}
      <section aria-labelledby="indian-benchmarks-heading">
        <div className="flex items-center justify-between mb-3">
          <h2 id="indian-benchmarks-heading" className="text-sm font-semibold text-slate-200">
            Indian Market Benchmarks
          </h2>
          <span className="text-xs text-slate-500">Click any index to inspect historical candles</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {loading && !indianMarkets
            ? Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-[116px] bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 animate-pulse" />
              ))
            : (indianMarkets?.benchmarks ?? []).map((idx) => (
                <button
                  key={idx.id}
                  type="button"
                  onClick={() => onSelectStock(idx.symbol)}
                  className="text-left bg-[#0D1526] hover:bg-[#111C33] border border-slate-800/90 hover:border-slate-700 rounded-lg p-4 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-300 truncate">{idx.displayName}</span>
                    <DirectionIndicator quote={idx} />
                  </div>
                  <div className="mt-2.5 text-2xl font-mono font-semibold tabular-nums text-slate-50">
                    {formatPrice(idx.price, idx.currency)}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11.5px] font-mono tabular-nums text-slate-400">
                    <span>
                      {idx.change !== null ? `${formatSignedChange(idx.change)} pts` : 'Feed unavailable'}
                    </span>
                    <span className="text-slate-500 truncate max-w-[120px]">
                      {idx.timestamp ? formatTimestampIST(idx.timestamp).replace(' IST', '') : 'No timestamp'}
                    </span>
                  </div>
                </button>
              ))}
        </div>
      </section>

      {/* Two-Column Core Overview: Sectoral Indices + Session Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Sectoral Indian Indices Table */}
        <section className="xl:col-span-7 bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/90">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">NSE Sectoral Indices</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                IT, Banking/Financial Services, Auto, and Pharma benchmark tracking
              </p>
            </div>
            <span className="text-xs text-slate-500 font-mono">NSE India</span>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11.5px] font-medium text-slate-400">
                  <th className="py-2.5 px-5">Index</th>
                  <th className="py-2.5 px-4 text-right">Last Value</th>
                  <th className="py-2.5 px-4 text-right">Change</th>
                  <th className="py-2.5 px-4 text-right">Direction</th>
                  <th className="py-2.5 px-5 text-right">Data Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-[13px]">
                {loading && !indianMarkets
                  ? Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={5} className="py-3.5 px-5">
                          <div className="h-4 bg-slate-800/70 rounded animate-pulse" />
                        </td>
                      </tr>
                    ))
                  : (indianMarkets?.sectoral ?? []).map((idx) => (
                      <tr
                        key={idx.id}
                        onClick={() => onSelectStock(idx.symbol)}
                        className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-5">
                          <div className="font-medium text-slate-100">{idx.displayName}</div>
                          <div className="text-[11px] font-mono text-slate-500">{idx.symbol}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-100">
                          {formatPrice(idx.price, idx.currency)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <DirectionIndicator quote={idx} />
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-300">
                          {directionLabel(idx.direction)}
                        </td>
                        <td className="py-3 px-5 text-right text-xs font-mono tabular-nums text-slate-400">
                          {idx.timestamp ? formatTimestampIST(idx.timestamp) : 'Unavailable'}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Today's Market Summary Panel */}
        <section className="xl:col-span-5 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Session Market Summary</h2>
            <p className="mt-1 text-xs text-slate-400">
              Observed directional breadth from latest fetched NSE session closes.
            </p>

            <dl className="mt-4 divide-y divide-slate-800/70 text-sm">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400">NIFTY 50 Direction</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {summaryMetrics.nifty
                    ? `${directionLabel(summaryMetrics.nifty.direction)} (${formatSignedPercent(summaryMetrics.nifty.changePercent)})`
                    : 'Loading...'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400">India VIX Level</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {summaryMetrics.indiaVix?.price !== null && summaryMetrics.indiaVix?.price !== undefined
                    ? `${summaryMetrics.indiaVix.price.toFixed(2)} (${formatSignedPercent(summaryMetrics.indiaVix.changePercent)})`
                    : 'Unavailable'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400">Tracked Large-Cap Breadth</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {summaryMetrics.validCount > 0
                    ? `${summaryMetrics.upCount} Advancing / ${summaryMetrics.downCount} Declining`
                    : 'Loading...'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400">Data Provider</dt>
                <dd className="text-xs text-slate-300 text-right">
                  {indianMarkets?.provider ?? 'Yahoo Finance'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-4 pt-3.5 border-t border-slate-800/80 text-xs text-amber-300/90 leading-relaxed">
            <strong>Freshness notice:</strong> {indianMarkets?.freshnessWarning ?? 'Free market feeds are delayed/EOD and never fabricated when unavailable.'}
          </div>
        </section>
      </div>

      {/* Global Market Overview Section */}
      <section aria-labelledby="global-overview-heading" className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 id="global-overview-heading" className="text-sm font-semibold text-slate-100">
              Global Market &amp; Macro Indicators
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              US equity benchmarks, GIFT Nifty status, FX, commodities, Treasury yields, and volatility
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('global-intelligence')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0"
          >
            Open Global Intelligence
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-[11.5px] font-medium text-slate-400">
                <th className="py-2.5 px-5">Instrument</th>
                <th className="py-2.5 px-4">Region / Class</th>
                <th className="py-2.5 px-4 text-right">Latest Value</th>
                <th className="py-2.5 px-4 text-right">Session Change</th>
                <th className="py-2.5 px-4 text-right">Status</th>
                <th className="py-2.5 px-5 text-right">Last Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[13px]">
              {loading && !globalMarkets
                ? Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={6} className="py-3.5 px-5">
                        <div className="h-4 bg-slate-800/70 rounded animate-pulse" />
                      </td>
                    </tr>
                  ))
                : [...(globalMarkets?.equities ?? []), ...(globalMarkets?.macroIndicators ?? [])].map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => {
                        if (item.dataStatus !== 'unavailable') onSelectStock(item.symbol);
                      }}
                      className={
                        item.dataStatus !== 'unavailable'
                          ? 'hover:bg-slate-800/40 cursor-pointer transition-colors'
                          : 'bg-slate-900/35'
                      }
                    >
                      <td className="py-3 px-5">
                        <div className="font-medium text-slate-100">{item.displayName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{item.symbol}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400">{item.region}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-100">
                        {formatCurrencyPrice(item.price, item.currency, item.unit)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <DirectionIndicator quote={item} />
                      </td>
                      <td className="py-3 px-4 text-right text-xs">
                        {item.dataStatus === 'unavailable' ? (
                          <span className="text-amber-400" title={item.statusNote}>
                            Licensed Feed Needed
                          </span>
                        ) : (
                          <span className="text-slate-400">{directionLabel(item.direction)} · Delayed</span>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right text-xs font-mono tabular-nums text-slate-400">
                        {item.timestamp ? formatTimestampIST(item.timestamp) : 'N/A'}
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Tracked NSE Movers + Sector Session Performance Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Session Leaders & Laggards (Real OHLCV Session Returns) */}
        <section className="xl:col-span-7 bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/90">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Tracked NSE Large-Cap Movers
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Ranked strictly by latest observed session percentage change (not AI signals)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('explorer')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0"
            >
              Explore All NSE/BSE
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800/80">
            {/* Advancing */}
            <div className="p-4">
              <div className="text-xs font-medium text-emerald-400 mb-2.5">
                Top Session Advancers
              </div>
              {advancingStocks.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No positive movers available in latest tracked session.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800/60">
                  {advancingStocks.map((stock) => (
                    <li key={stock.symbol}>
                      <button
                        type="button"
                        onClick={() => onSelectStock(stock.symbol)}
                        className="w-full py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-800/35 px-2 -mx-2 rounded transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-slate-100 font-mono">
                            {stock.shortSymbol}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {stock.sector} · Vol {formatVolume(stock.volume)}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-[13px] text-slate-100">
                            ₹{formatPrice(stock.price, 'INR')}
                          </div>
                          <div className="text-xs text-emerald-400">
                            {formatSignedPercent(stock.changePercent)}
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Declining */}
            <div className="p-4">
              <div className="text-xs font-medium text-rose-400 mb-2.5">
                Top Session Decliners
              </div>
              {decliningStocks.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No declining stocks in latest tracked session.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800/60">
                  {decliningStocks.map((stock) => (
                    <li key={stock.symbol}>
                      <button
                        type="button"
                        onClick={() => onSelectStock(stock.symbol)}
                        className="w-full py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-800/35 px-2 -mx-2 rounded transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-slate-100 font-mono">
                            {stock.shortSymbol}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {stock.sector} · Vol {formatVolume(stock.volume)}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-[13px] text-slate-100">
                            ₹{formatPrice(stock.price, 'INR')}
                          </div>
                          <div className="text-xs text-rose-400">
                            {formatSignedPercent(stock.changePercent)}
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Sector Session Average Chart (Recharts) */}
        <section className="xl:col-span-5 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-100">
              Tracked Sector Session Average (%)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Equal-weighted average daily change across tracked NSE constituents
            </p>
          </div>

          <div className="flex-1 min-h-[240px]">
            {sectorSummary.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Waiting for constituent quotes...
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart
                  data={sectorSummary}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                    tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${v}%`}
                    axisLine={{ stroke: '#1E293B' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="sector"
                    width={108}
                    tick={{ fill: '#CBD5E1', fontSize: 11 }}
                    axisLine={{ stroke: '#1E293B' }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(51, 65, 85, 0.25)' }}
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderColor: '#334155',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                    formatter={(val: unknown) => {
                      const num = typeof val === 'number' ? val : Number(val);
                      return [`${num > 0 ? '+' : ''}${num.toFixed(2)}%`, 'Avg Session Change'];
                    }}
                  />
                  <Bar dataKey="avgChange" radius={[0, 3, 3, 0]} barSize={16}>
                    {sectorSummary.map((entry) => (
                      <Cell
                        key={entry.sector}
                        fill={entry.avgChange >= 0 ? '#10B981' : '#EF4444'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      {/* Stage 2 Live Statistical Signals: Top Positive & Top Negative */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Statistical Signal Scanner (Stage 2 Quantitative Engine)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Ranked across {dashboardSignals?.evaluatedCount ?? 12} tracked NSE large-caps by EMA 50/200 structure, RSI(14), MACD, Sharpe, and 3M Relative Strength vs NIFTY 50
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('comparison')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0"
          >
            Compare Stocks Side-by-Side
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
          {/* Top Positive Statistical Signals */}
          <div className="p-5">
            <div className="text-xs font-semibold text-emerald-400 mb-3">
              Top Positive Statistical Signals
            </div>
            {!dashboardSignals ? (
              <div className="space-y-3 animate-pulse">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-12 bg-slate-800/50 rounded" />
                ))}
              </div>
            ) : dashboardSignals.positiveSignals.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No tracked equities currently exceed the favourable statistical threshold.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800/60">
                {dashboardSignals.positiveSignals.map((sig) => (
                  <li key={sig.symbol}>
                    <button
                      type="button"
                      onClick={() => onSelectStock(sig.symbol, 'technical')}
                      className="w-full py-3 text-left hover:bg-slate-800/35 px-2 -mx-2 rounded transition-colors"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="text-sm font-mono font-semibold text-slate-100">
                            {sig.shortSymbol}
                          </span>
                          <span className="text-xs text-slate-400 truncate">{sig.sector}</span>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-emerald-400 shrink-0">
                          Score {sig.statisticalScore}/100
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] font-mono tabular-nums text-slate-400">
                        <span>RSI {sig.rsi14?.toFixed(1) ?? 'N/A'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{sig.emaAlignment}</span>
                        <span aria-hidden="true">·</span>
                        <span>3M vs NIFTY {formatSignedPercent(sig.rs3MVsNifty)}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400 truncate">{sig.topEvidence}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Top Negative Statistical Signals */}
          <div className="p-5">
            <div className="text-xs font-semibold text-rose-400 mb-3">
              Top Negative Statistical Signals
            </div>
            {!dashboardSignals ? (
              <div className="space-y-3 animate-pulse">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-12 bg-slate-800/50 rounded" />
                ))}
              </div>
            ) : dashboardSignals.negativeSignals.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No tracked equities currently fall into the unfavourable statistical zone.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800/60">
                {dashboardSignals.negativeSignals.map((sig) => (
                  <li key={sig.symbol}>
                    <button
                      type="button"
                      onClick={() => onSelectStock(sig.symbol, 'technical')}
                      className="w-full py-3 text-left hover:bg-slate-800/35 px-2 -mx-2 rounded transition-colors"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="text-sm font-mono font-semibold text-slate-100">
                            {sig.shortSymbol}
                          </span>
                          <span className="text-xs text-slate-400 truncate">{sig.sector}</span>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-rose-400 shrink-0">
                          Score {sig.statisticalScore}/100
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] font-mono tabular-nums text-slate-400">
                        <span>RSI {sig.rsi14?.toFixed(1) ?? 'N/A'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{sig.emaAlignment}</span>
                        <span aria-hidden="true">·</span>
                        <span>3M vs NIFTY {formatSignedPercent(sig.rs3MVsNifty)}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400 truncate">{sig.topEvidence}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="px-5 py-2.5 border-t border-slate-800/80 bg-[#0A101E] text-[11.5px] text-slate-400">
          {dashboardSignals?.methodologyNote ??
            'Quantitative observations derived from adjusted historical OHLCV bars; click any stock to inspect full statistical and fundamental evidence.'}
        </div>
      </section>

      {/* Stage 3 Live Intelligence: Important Global Events & Sector Impact Analysis */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Global Event Intelligence &amp; Sector Impact (Stage 3)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {globalEvents
                ? `${globalEvents.overallMacroTone} macro regime · ${newsFeed?.deduplicatedCount ?? globalEvents.events.length} deduplicated financial news stories analysed`
                : 'Synthesizing live global macro shifts and deduplicated Indian market news sentiment...'}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium">
            <button
              type="button"
              onClick={() => onNavigate('global-intelligence')}
              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              Macro Events
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('news-sentiment')}
              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              News &amp; Sentiment
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
          {/* Important Global & Domestic Events */}
          <div className="lg:col-span-7 p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="text-xs font-semibold text-slate-200">
                Important Macro &amp; Market Events
              </div>
              {newsFeed && (
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  Net News Tone:{' '}
                  <span
                    className={
                      newsFeed.summary.netSentimentScore >= 0.12
                        ? 'text-emerald-400'
                        : newsFeed.summary.netSentimentScore <= -0.12
                          ? 'text-rose-400'
                          : 'text-slate-300'
                    }
                  >
                    {newsFeed.summary.netSentimentScore > 0 ? '+' : ''}
                    {newsFeed.summary.netSentimentScore.toFixed(2)}
                  </span>
                </span>
              )}
            </div>

            {!globalEvents ? (
              <div className="space-y-3 animate-pulse">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-11 bg-slate-800/50 rounded" />
                ))}
              </div>
            ) : (
              <ul className="divide-y divide-slate-800/60">
                {globalEvents.events.slice(0, 4).map((ev) => (
                  <li key={ev.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2">
                        <span
                          className={
                            ev.indiaImpact === 'tailwind'
                              ? 'text-emerald-400 font-medium'
                              : ev.indiaImpact === 'headwind'
                                ? 'text-rose-400 font-medium'
                                : 'text-amber-400 font-medium'
                          }
                        >
                          {ev.indiaImpact === 'tailwind'
                            ? 'Tailwind'
                            : ev.indiaImpact === 'headwind'
                              ? 'Headwind'
                              : 'Mixed'}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-sky-400/90">{ev.category}</span>
                      </div>
                      <span className="font-mono text-slate-500">{ev.source}</span>
                    </div>
                    <a
                      href={safeExternalUrl(ev.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 block text-xs sm:text-[13px] font-medium text-slate-200 hover:text-sky-400 transition-colors line-clamp-1"
                    >
                      {ev.headline}
                    </a>
                    <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                      {ev.affectedSectors.join(', ')} — {ev.transmissionSummary}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Sector Impact Snapshot */}
          <div className="lg:col-span-5 p-5">
            <div className="text-xs font-semibold text-slate-200 mb-3">
              India Sector Impact Matrix
            </div>
            {!globalEvents ? (
              <div className="space-y-2.5 animate-pulse">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-8 bg-slate-800/50 rounded" />
                ))}
              </div>
            ) : (
              <ul className="divide-y divide-slate-800/60 text-xs">
                {globalEvents.sectorImpacts.slice(0, 6).map((row) => (
                  <li
                    key={row.sector}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-200 truncate">{row.sector}</div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {row.macroDrivers[0]}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 font-mono tabular-nums text-xs font-medium ${
                        row.impact === 'tailwind'
                          ? 'text-emerald-400'
                          : row.impact === 'headwind'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {row.impact === 'tailwind'
                        ? 'Tailwind'
                        : row.impact === 'headwind'
                          ? 'Headwind'
                          : 'Mixed'}{' '}
                      ({row.netScore > 0 ? '+' : ''}
                      {row.netScore})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Stage 4 Live Explainable AI Recommendations Snapshot */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Recent AI Research Recommendations (Stage 4 Multi-Factor + Walk-Forward ML)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Evidence-backed Long-Term ratings combining Fundamentals, Technicals, Global Macro, News Sentiment, and Walk-Forward ML
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium">
            <button
              type="button"
              onClick={() => onNavigate('screener')}
              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              Open AI Screener
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('swing-trading')}
              className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              Swing Setups
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11.5px] font-medium text-slate-400">
                <th className="py-2.5 px-5">Stock</th>
                <th className="py-2.5 px-4">Signal</th>
                <th className="py-2.5 px-3 text-right">Score / Conf</th>
                <th className="py-2.5 px-3 text-right">20D ML P(Up)</th>
                <th className="py-2.5 px-5">Top Supporting / Caution Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {!screenerLongTerm ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={5} className="py-3.5 px-5">
                      <div className="h-4 bg-slate-800/60 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : (
                screenerLongTerm.items.slice(0, 6).map((rec) => (
                  <tr
                    key={rec.symbol}
                    onClick={() => onOpenAdvisor(rec.symbol, 'long_term')}
                    className="hover:bg-slate-800/35 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-100">
                        {rec.shortSymbol}
                      </div>
                      <div className="text-[11px] text-slate-400">{rec.sector}</div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <SignalBadge signal={rec.signal} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-slate-100 font-medium">{rec.compositeScore}/100</span>
                      <span className="text-slate-500"> · {rec.confidencePct}%</span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-300">
                      {rec.mlPrediction
                        ? `${Math.round(rec.mlPrediction.probPositive * 100)}% (OOS ${rec.mlPrediction.validation.outOfSampleAccuracyPct.toFixed(0)}%)`
                        : 'N/A'}
                    </td>
                    <td className="py-3 px-5 text-slate-300 max-w-md truncate">
                      {rec.supportingEvidence[0] || rec.riskFactors[0]}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Stage 5 Governance, Audit Ledger & Strategy Backtest Quick Launch */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Research Validation, Audit Ledger &amp; Backtesting (Stage 5 Live)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 max-w-3xl">
              Every recommendation above is persisted to the SQLite audit ledger for live mark-to-market tracking. Inspect out-of-sample ML probability calibration or simulate causal NSE strategies with brokerage, STT, and slippage deductions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#090E1A] border border-slate-700 hover:border-sky-500/60 text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Audit Ledger
              <ArrowRight className="h-3.5 w-3.5 text-sky-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('model-performance')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap"
            >
              Model Calibration &amp; Backtest Lab
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
