import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  Globe,
  Minus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type {
  GlobalBriefResponse,
  GlobalEventsResponse,
  ImpactDirection,
  MacroRegimeSignal,
} from '../types/intelligence';
import type { GlobalMarketsResponse, MarketIndexQuote } from '../types/market';
import {
  formatCurrencyPrice,
  formatSignedChange,
  formatSignedPercent,
  formatTimestampIST,
  safeExternalUrl,
} from '../utils/formatters';

interface GlobalIntelligenceViewProps {
  globalMarkets: GlobalMarketsResponse | null;
  globalEvents: GlobalEventsResponse | null;
  loading: boolean;
  onSelectSymbol: (symbol: string) => void;
  onRefreshEvents?: () => void;
}

function ChangeBadge({ quote }: { quote: MarketIndexQuote }) {
  if (quote.dataStatus === 'unavailable' || quote.changePercent === null) {
    return <span className="text-xs text-amber-400">Unavailable</span>;
  }
  if (quote.direction === 'advancing') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-emerald-400">
        <ArrowUpRight className="h-3.5 w-3.5" />
        {formatSignedChange(quote.change)} ({formatSignedPercent(quote.changePercent)})
      </span>
    );
  }
  if (quote.direction === 'declining') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-rose-400">
        <ArrowDownRight className="h-3.5 w-3.5" />
        {formatSignedChange(quote.change)} ({formatSignedPercent(quote.changePercent)})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-slate-400">
      <Minus className="h-3.5 w-3.5" />
      0.00 (0.00%)
    </span>
  );
}

function ImpactIndicator({ impact, score }: { impact: ImpactDirection; score?: number }) {
  const scoreTxt = score !== undefined ? ` (${score > 0 ? '+' : ''}${score})` : '';
  if (impact === 'tailwind') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 font-mono tabular-nums">
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        Tailwind{scoreTxt}
      </span>
    );
  }
  if (impact === 'headwind') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-400 font-mono tabular-nums">
        <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
        Headwind{scoreTxt}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 font-mono tabular-nums">
      <Minus className="h-3.5 w-3.5 shrink-0" />
      Mixed / Watch{scoreTxt}
    </span>
  );
}

function RegimeStatusLabel({ regime }: { regime: MacroRegimeSignal['regime'] }) {
  if (regime === 'supportive') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
        <ArrowUpRight className="h-3.5 w-3.5" />
        Supportive
      </span>
    );
  }
  if (regime === 'elevated_risk') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-400">
        <AlertTriangle className="h-3.5 w-3.5" />
        Elevated Risk
      </span>
    );
  }
  if (regime === 'pressured') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-400">
        <ArrowDownRight className="h-3.5 w-3.5" />
        Pressured
      </span>
    );
  }
  if (regime === 'unavailable') {
    return <span className="text-xs text-slate-500">Unavailable</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-400">
      <Minus className="h-3.5 w-3.5" />
      Balanced
    </span>
  );
}

export function GlobalIntelligenceView({
  globalMarkets,
  globalEvents: initialEvents,
  loading,
  onSelectSymbol,
  onRefreshEvents,
}: GlobalIntelligenceViewProps) {
  const [eventsData, setEventsData] = useState<GlobalEventsResponse | null>(initialEvents);
  const [eventsLoading, setEventsLoading] = useState<boolean>(!initialEvents);
  const [eventsError, setEventsError] = useState<string | null>(null);

  const [brief, setBrief] = useState<GlobalBriefResponse | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  useEffect(() => {
    if (initialEvents) {
      setEventsData(initialEvents);
      setEventsLoading(false);
    }
  }, [initialEvents]);

  const fetchEvents = useCallback(async (forceRefresh = false) => {
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await api.getGlobalEvents(forceRefresh);
      setEventsData(res);
    } catch (err) {
      setEventsError(
        err instanceof Error ? err.message : 'Unable to load global macroeconomic event intelligence.'
      );
    } finally {
      setEventsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialEvents) {
      void fetchEvents(false);
    }
  }, [initialEvents, fetchEvents]);

  const handleGenerateBrief = async () => {
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await api.generateGlobalBrief(false);
      setBrief(res);
    } catch (err) {
      setBriefError(
        err instanceof Error
          ? err.message
          : 'Unable to synthesize AI macro brief. Verify GEMINI_API_KEY in server Secrets.'
      );
    } finally {
      setBriefLoading(false);
    }
  };

  const allItems = [
    ...(globalMarkets?.equities ?? []),
    ...(globalMarkets?.macroIndicators ?? []),
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium">
            <Globe className="h-4 w-4" />
            <span>Stage 3 · Live Global Event Intelligence &amp; India Sector Mapping</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
            Global Market Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-3xl">
            Combines live delayed international macro benchmarks (US rates, crude oil, USD/INR, VIX, US equities) with deduplicated global macro headlines to evaluate transmission into NSE sectors.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {eventsData && (
            <div className="text-right text-xs hidden sm:block">
              <div className="text-slate-400">Overall Macro Tone</div>
              <div
                className={`font-semibold ${
                  eventsData.overallMacroTone === 'Constructive'
                    ? 'text-emerald-400'
                    : eventsData.overallMacroTone === 'Risk-Off / Pressured'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              >
                {eventsData.overallMacroTone}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              void fetchEvents(true);
              onRefreshEvents?.();
            }}
            disabled={eventsLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${eventsLoading ? 'animate-spin' : ''}`} />
            Sync Macro Engine
          </button>
        </div>
      </div>

      {/* Macro Executive Banner + On-Demand Gemini Brief */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <h2 className="text-sm font-semibold text-slate-100">
              India Cross-Asset Macro Assessment
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {eventsData?.macroSummary ??
                'Evaluating live global benchmark moves and macroeconomic headlines for Indian equity transmission...'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleGenerateBrief()}
            disabled={briefLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className={`h-3.5 w-3.5 ${briefLoading ? 'animate-spin' : ''}`} />
            {briefLoading ? 'Synthesizing Brief...' : 'Generate AI Macro Brief'}
          </button>
        </div>

        {briefError && (
          <div className="pt-3 border-t border-slate-800/80 flex items-start gap-2.5 text-xs text-rose-400">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{briefError}</span>
          </div>
        )}

        {brief && (
          <div className="pt-4 border-t border-slate-800/80 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-sky-400">
                Evidence-Grounded AI Macro Brief ({brief.model})
              </span>
              <span className="font-mono text-slate-500">
                Generated {formatTimestampIST(brief.generatedAt)}
              </span>
            </div>

            <p className="text-sm text-slate-200 leading-relaxed">{brief.executiveSummary}</p>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
              <div className="lg:col-span-5 space-y-2">
                <div className="text-xs font-semibold text-slate-300">Key Macro Takeaways</div>
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4 leading-relaxed">
                  {brief.keyTakeaways.map((point, idx) => (
                    <li key={idx}>{point}</li>
                  ))}
                </ul>
              </div>

              <div className="lg:col-span-4 space-y-2">
                <div className="text-xs font-semibold text-slate-300">Sectors in Focus</div>
                <ul className="space-y-2 text-xs">
                  {brief.sectorsToWatch.map((sec, idx) => (
                    <li key={idx} className="leading-relaxed">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-100">{sec.sector}</span>
                        <ImpactIndicator impact={sec.stance} />
                      </div>
                      <p className="text-slate-400 mt-0.5">{sec.reason}</p>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="lg:col-span-3 space-y-2">
                <div className="text-xs font-semibold text-amber-400">Risk Watchlist</div>
                <ul className="space-y-1.5 text-xs text-slate-400 list-disc pl-4 leading-relaxed">
                  {brief.riskWatchlist.map((risk, idx) => (
                    <li key={idx}>{risk}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 font-mono">
              {brief.evidenceBasis}
            </div>
          </div>
        )}
      </section>

      {/* Macro Regime Signals Grid */}
      <section aria-labelledby="macro-regimes-heading">
        <div className="flex items-center justify-between mb-3">
          <h2 id="macro-regimes-heading" className="text-sm font-semibold text-slate-200">
            Live Macro Transmission Regimes
          </h2>
          <span className="text-xs text-slate-500">Click any indicator to open historical chart</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {eventsLoading && !eventsData
            ? Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-[144px] bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 animate-pulse" />
              ))
            : (eventsData?.regimeSignals ?? []).map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => onSelectSymbol(sig.symbol)}
                  className="text-left bg-[#0D1526] hover:bg-[#111C33] border border-slate-800/90 hover:border-slate-700 rounded-lg p-4 flex flex-col justify-between transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-300 truncate">
                        {sig.indicator}
                      </span>
                      <RegimeStatusLabel regime={sig.regime} />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                      <span className="text-lg font-semibold text-slate-50">
                        {sig.latestValue}
                      </span>
                      <span
                        className={`text-xs ${
                          sig.changePercent === null
                            ? 'text-slate-500'
                            : sig.changePercent > 0
                              ? 'text-emerald-400'
                              : sig.changePercent < 0
                                ? 'text-rose-400'
                                : 'text-slate-400'
                        }`}
                      >
                        {formatSignedPercent(sig.changePercent)}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2.5 text-[11.5px] text-slate-400 leading-relaxed line-clamp-3">
                    {sig.indiaImplication}
                  </p>
                </button>
              ))}
        </div>
      </section>

      {/* India Sector Impact Matrix */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              India Sector Impact Matrix (Live Macro + News Sentiment)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Quantifies how current oil, FX, US rates, volatility, and sector news tone affect major NSE industry groups
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            Score range: -100 to +100
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11.5px] font-medium text-slate-400">
                <th className="py-2.5 px-5">NSE Sector</th>
                <th className="py-2.5 px-4">Impact Stance</th>
                <th className="py-2.5 px-4">Primary Macro &amp; News Drivers</th>
                <th className="py-2.5 px-4 text-right">News Tone</th>
                <th className="py-2.5 px-5 text-right">Key NSE Proxies</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {eventsLoading && !eventsData
                ? Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={5} className="py-3.5 px-5">
                        <div className="h-4 bg-slate-800/70 rounded animate-pulse" />
                      </td>
                    </tr>
                  ))
                : (eventsData?.sectorImpacts ?? []).map((row) => (
                    <tr key={row.sector} className="hover:bg-slate-800/25 transition-colors">
                      <td className="py-3.5 px-5 align-top">
                        <div className="font-medium text-slate-100 text-[13px]">{row.sector}</div>
                        <p className="text-[11.5px] text-slate-400 mt-0.5 max-w-xs leading-relaxed">
                          {row.rationale}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <ImpactIndicator impact={row.impact} score={row.netScore} />
                      </td>
                      <td className="py-3.5 px-4 align-top text-slate-300">
                        <ul className="space-y-0.5">
                          {row.macroDrivers.map((d, idx) => (
                            <li key={idx} className="text-[11.5px] text-slate-300">
                              {d}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums whitespace-nowrap">
                        {row.newsSentimentAvg !== null ? (
                          <div>
                            <div
                              className={
                                row.newsSentimentAvg >= 0.12
                                  ? 'text-emerald-400'
                                  : row.newsSentimentAvg <= -0.12
                                    ? 'text-rose-400'
                                    : 'text-slate-300'
                              }
                            >
                              {row.newsSentimentAvg > 0 ? '+' : ''}
                              {row.newsSentimentAvg.toFixed(2)}
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              {row.articleCount} articles
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500">No articles</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 align-top text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {row.proxySymbols.map((sym) => (
                            <button
                              key={sym}
                              type="button"
                              onClick={() => onSelectSymbol(sym)}
                              className="font-mono text-[11.5px] text-sky-400 hover:text-sky-300 underline decoration-sky-500/40 underline-offset-2"
                            >
                              {sym.replace('.NS', '')}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Global & Domestic Macro Events Feed */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Important Global &amp; Domestic Macroeconomic Events
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Deduplicated macro developments mapped to severity, directional India impact, and affected sectors
            </p>
          </div>
          {eventsData && (
            <span className="text-xs font-mono text-slate-400">
              Engine: {eventsData.classifierEngine}
            </span>
          )}
        </div>

        {eventsError ? (
          <div className="p-6 text-xs text-rose-400">{eventsError}</div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {(eventsData?.events ?? []).map((ev) => (
              <div key={ev.id} className="p-5 hover:bg-slate-800/20 transition-colors">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span
                      className={`font-mono uppercase text-[11px] font-semibold ${
                        ev.severity === 'high'
                          ? 'text-rose-400'
                          : ev.severity === 'medium'
                            ? 'text-amber-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {ev.severity} Severity
                    </span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <ImpactIndicator impact={ev.indiaImpact} />
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="text-sky-400">{ev.category}</span>
                  </div>
                  <div className="text-[11.5px] font-mono tabular-nums text-slate-400">
                    {ev.source} · {ev.publishedAt ? formatTimestampIST(ev.publishedAt) : 'Recent'}
                  </div>
                </div>

                <div className="mt-2 flex items-start justify-between gap-3">
                  <a
                    href={safeExternalUrl(ev.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-slate-100 hover:text-sky-400 transition-colors"
                  >
                    {ev.headline}
                  </a>
                  <a
                    href={safeExternalUrl(ev.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Read event source: ${ev.headline}`}
                    className="text-slate-500 hover:text-sky-400 shrink-0 mt-0.5"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  {ev.transmissionSummary}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
                  <span className="text-slate-500">
                    Affected Sectors:{' '}
                    <span className="text-slate-300">{ev.affectedSectors.join(', ')}</span>
                  </span>
                  {ev.relatedSymbols.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-500">Tickers:</span>
                      {ev.relatedSymbols.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => onSelectSymbol(sym)}
                          className="font-mono text-sky-400 hover:text-sky-300 underline decoration-sky-500/40 underline-offset-2"
                        >
                          {sym.replace('.NS', '')}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Live Macro Benchmarks Table */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-800/90">
          <h2 className="text-sm font-semibold text-slate-100">
            Global Benchmarks &amp; Macro Indicators
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            Synced: {formatTimestampIST(globalMarkets?.fetchedAt)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11.5px] font-medium text-slate-400">
                <th className="py-2.5 px-5">Indicator</th>
                <th className="py-2.5 px-4">Asset Class / Region</th>
                <th className="py-2.5 px-4 text-right">Latest Value</th>
                <th className="py-2.5 px-4 text-right">Session Delta</th>
                <th className="py-2.5 px-4 text-right">Day Range</th>
                <th className="py-2.5 px-5 text-right">Data Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-[13px]">
              {loading && allItems.length === 0
                ? Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={6} className="py-3.5 px-5">
                        <div className="h-4 bg-slate-800/70 rounded animate-pulse" />
                      </td>
                    </tr>
                  ))
                : allItems.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => {
                        if (item.dataStatus !== 'unavailable') onSelectSymbol(item.symbol);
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
                        <ChangeBadge quote={item} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-400">
                        {item.dayLow !== null && item.dayHigh !== null
                          ? `${item.dayLow.toFixed(2)} – ${item.dayHigh.toFixed(2)}`
                          : 'N/A'}
                      </td>
                      <td className="py-3 px-5 text-right text-xs font-mono tabular-nums text-slate-400">
                        {item.timestamp ? formatTimestampIST(item.timestamp) : item.statusNote || 'Unavailable'}
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
