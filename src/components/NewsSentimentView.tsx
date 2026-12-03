import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  ExternalLink,
  Filter,
  Layers,
  Minus,
  Newspaper,
  RefreshCw,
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
import type { NewsFeedResponse, SentimentLabel } from '../types/intelligence';
import { formatTimestampIST, safeExternalUrl } from '../utils/formatters';

interface NewsSentimentViewProps {
  initialData: NewsFeedResponse | null;
  onSelectStock: (symbol: string) => void;
}

const QUICK_STOCK_FILTERS = [
  { label: 'All India & Macro', symbol: '' },
  { label: 'RELIANCE', symbol: 'RELIANCE.NS' },
  { label: 'TCS', symbol: 'TCS.NS' },
  { label: 'HDFCBANK', symbol: 'HDFCBANK.NS' },
  { label: 'INFY', symbol: 'INFY.NS' },
  { label: 'ICICIBANK', symbol: 'ICICIBANK.NS' },
  { label: 'SBIN', symbol: 'SBIN.NS' },
  { label: 'M&M', symbol: 'M&M.NS' },
  { label: 'SUNPHARMA', symbol: 'SUNPHARMA.NS' },
];

function SentimentTag({
  sentiment,
  score,
}: {
  sentiment: SentimentLabel;
  score: number;
}) {
  const formatted = `${score > 0 ? '+' : ''}${score.toFixed(2)}`;
  if (sentiment === 'positive') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-emerald-400">
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        Positive ({formatted})
      </span>
    );
  }
  if (sentiment === 'negative') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-rose-400">
        <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
        Negative ({formatted})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-slate-400">
      <Minus className="h-3.5 w-3.5 shrink-0" />
      Neutral ({formatted})
    </span>
  );
}

export function NewsSentimentView({ initialData, onSelectStock }: NewsSentimentViewProps) {
  const [data, setData] = useState<NewsFeedResponse | null>(initialData);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string | null>(null);

  const [symbolFilter, setSymbolFilter] = useState<string>('');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | SentimentLabel>('all');
  const [keyword, setKeyword] = useState<string>('');

  useEffect(() => {
    if (initialData && !symbolFilter && !data) {
      setData(initialData);
      setLoading(false);
    }
  }, [initialData, symbolFilter, data]);

  const loadNews = useCallback(
    async (opts?: { symbol?: string; refresh?: boolean }) => {
      const targetSymbol = opts?.symbol !== undefined ? opts.symbol : symbolFilter;
      setLoading(true);
      setError(null);
      try {
        const res = await api.getNewsSentiment({
          symbol: targetSymbol || undefined,
          refresh: opts?.refresh,
        });
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load financial news sentiment.');
      } finally {
        setLoading(false);
      }
    },
    [symbolFilter]
  );

  useEffect(() => {
    if (!initialData || symbolFilter) {
      void loadNews({ symbol: symbolFilter, refresh: false });
    }
  }, [symbolFilter, initialData, loadNews]);

  const availableSectors = useMemo(() => {
    const set = new Set<string>();
    for (const art of data?.articles ?? []) {
      for (const sec of art.affectedSectors) set.add(sec);
    }
    return Array.from(set).sort();
  }, [data]);

  const filteredArticles = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return (data?.articles ?? []).filter((art) => {
      if (sentimentFilter !== 'all' && art.sentiment !== sentimentFilter) return false;
      if (
        sectorFilter !== 'all' &&
        !art.affectedSectors.some((s) => s.toLowerCase() === sectorFilter.toLowerCase())
      ) {
        return false;
      }
      if (q) {
        const hay = `${art.title} ${art.summary} ${art.source} ${art.category} ${art.affectedSectors.join(' ')} ${art.relatedSymbols.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, sentimentFilter, sectorFilter, keyword]);

  const chartData = useMemo(() => {
    return (data?.sectorSentiment ?? []).slice(0, 8).map((s) => ({
      sector: s.sector
        .replace('Information Technology', 'IT Services')
        .replace('Infrastructure & Capital Goods', 'Infra & CapGoods')
        .replace('Broad Market (NIFTY 50)', 'Broad Market')
        .replace('Banking & Finance', 'Banking/BFSI'),
      avgScore: s.avgScore,
      articleCount: s.articleCount,
    }));
  }, [data]);

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between border-b border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium">
            <Newspaper className="h-4 w-4" />
            <span>Stage 3 · Live Deduplicated Financial News &amp; NLP Sentiment</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
            News &amp; Financial Sentiment Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-400 max-w-3xl">
            Aggregates live Indian market and global macro RSS feeds, collapses syndicated duplicates, tags NSE equities and sectors, and classifies investor sentiment.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right text-xs font-mono tabular-nums text-slate-400 hidden sm:block">
            <div className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              <span>Synced: {formatTimestampIST(data?.fetchedAt)}</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {data ? `${data.deduplicatedCount} unique of ${data.totalFetched} raw items` : 'Syncing feeds...'}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadNews({ refresh: true })}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Feed
          </button>
        </div>
      </div>

      {/* Classifier Provenance Notice */}
      {data && (
        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-300">
            <span className="text-slate-400">Active Sentiment Engine: </span>
            <span className="font-mono text-sky-400">{data.classifierEngine}</span>
          </div>
          <div className="text-slate-400">
            Sources: {data.sourcesUsed.length > 0 ? data.sourcesUsed.join(' · ') : 'Public Financial RSS'}
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="bg-[#0D1526] border border-rose-500/40 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-medium text-slate-100">News Feed Sync Error</div>
              <p className="text-xs text-slate-400 mt-0.5">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadNews({ refresh: true })}
            className="px-3.5 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md"
          >
            Retry News Sync
          </button>
        </div>
      )}

      {/* 4-Column Summary KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Net Sentiment Score</div>
          <div
            className={`mt-2 text-2xl font-mono font-semibold tabular-nums ${
              (data?.summary.netSentimentScore ?? 0) >= 0.12
                ? 'text-emerald-400'
                : (data?.summary.netSentimentScore ?? 0) <= -0.12
                  ? 'text-rose-400'
                  : 'text-slate-100'
            }`}
          >
            {data
              ? `${data.summary.netSentimentScore > 0 ? '+' : ''}${data.summary.netSentimentScore.toFixed(2)}`
              : '—'}
          </div>
          <div className="mt-1.5 text-xs text-slate-400">
            Overall Bias:{' '}
            <span className="capitalize text-slate-200 font-medium">
              {data?.summary.overallBias ?? 'Evaluating'}
            </span>
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Positive Stories</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-emerald-400">
            {data ? data.summary.positiveCount : '—'}
          </div>
          <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-400">
            {data && data.deduplicatedCount > 0
              ? `${Math.round((data.summary.positiveCount / data.deduplicatedCount) * 100)}% of deduplicated feed`
              : 'Waiting for feed'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Neutral / Informational</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-slate-200">
            {data ? data.summary.neutralCount : '—'}
          </div>
          <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-400">
            {data && data.deduplicatedCount > 0
              ? `${Math.round((data.summary.neutralCount / data.deduplicatedCount) * 100)}% of deduplicated feed`
              : 'Waiting for feed'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-xs text-slate-400">Negative / Risk Stories</div>
          <div className="mt-2 text-2xl font-mono font-semibold tabular-nums text-rose-400">
            {data ? data.summary.negativeCount : '—'}
          </div>
          <div className="mt-1.5 text-xs font-mono tabular-nums text-slate-400">
            {data && data.deduplicatedCount > 0
              ? `${Math.round((data.summary.negativeCount / data.deduplicatedCount) * 100)}% of deduplicated feed`
              : 'Waiting for feed'}
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 space-y-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 mr-1 inline-flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5" />
            Focus:
          </span>
          {QUICK_STOCK_FILTERS.map((item) => {
            const active = symbolFilter === item.symbol;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setSymbolFilter(item.symbol);
                  setSectorFilter('all');
                }}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                  active
                    ? 'bg-sky-600/20 border-sky-500/60 text-sky-300 font-medium'
                    : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-800/70">
          <div className="md:col-span-5 relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Filter headlines, RBI, crude, earnings, ticker..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-4">
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              aria-label="Filter by sector"
              className="w-full px-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="all">All Sectors ({availableSectors.length})</option>
              {availableSectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-md p-0.5">
            {(['all', 'positive', 'neutral', 'negative'] as const).map((sent) => (
              <button
                key={sent}
                type="button"
                onClick={() => setSentimentFilter(sent)}
                className={`flex-1 py-1 text-[11.5px] rounded capitalize transition-colors ${
                  sentimentFilter === sent
                    ? 'bg-slate-800 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sent}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Content Split: Deduplicated News Stream + Sector Sentiment Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Deduplicated Articles Stream */}
        <section className="xl:col-span-8 bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800/90">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Deduplicated Financial News Stream
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Showing {filteredArticles.length} of {data?.articles.length ?? 0} unique stories
              </p>
            </div>
            {symbolFilter && (
              <button
                type="button"
                onClick={() => onSelectStock(symbolFilter)}
                className="text-xs font-medium text-sky-400 hover:text-sky-300"
              >
                Inspect {symbolFilter} Chart
              </button>
            )}
          </div>

          {loading && !data ? (
            <div className="p-5 space-y-4 animate-pulse">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2 pb-4 border-b border-slate-800/60">
                  <div className="h-4 bg-slate-800/70 rounded w-3/4" />
                  <div className="h-3 bg-slate-800/50 rounded w-full" />
                  <div className="h-3 bg-slate-800/40 rounded w-1/2" />
                </div>
              ))}
            </div>
          ) : filteredArticles.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              No financial news articles match your active filters. Try clearing the search or sentiment filter.
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {filteredArticles.map((art) => (
                <li key={art.id} className="p-5 hover:bg-slate-800/20 transition-colors">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <SentimentTag sentiment={art.sentiment} score={art.sentimentScore} />
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        Conf {Math.round(art.confidence * 100)}%
                      </span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-sky-400/90">{art.category}</span>
                      {art.duplicateCount > 1 && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-400 font-mono text-[11px]">
                            <Layers className="h-3 w-3" />
                            {art.duplicateCount} merged
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-[11.5px] font-mono tabular-nums text-slate-400">
                      {art.source} · {art.publishedAt ? formatTimestampIST(art.publishedAt) : 'Recent'}
                    </div>
                  </div>

                  <div className="mt-2 flex items-start justify-between gap-3">
                    <a
                      href={safeExternalUrl(art.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[14.5px] font-medium text-slate-100 hover:text-sky-400 transition-colors leading-snug"
                    >
                      {art.title}
                    </a>
                    <a
                      href={safeExternalUrl(art.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open source article: ${art.title}`}
                      className="text-slate-500 hover:text-sky-400 shrink-0 mt-0.5"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  {art.summary && art.summary !== art.title && (
                    <p className="mt-1.5 text-xs text-slate-400 leading-relaxed line-clamp-2">
                      {art.summary}
                    </p>
                  )}

                  <p className="mt-2 text-xs text-slate-300/90">
                    <span className="text-slate-500">NLP Evidence: </span>
                    {art.sentimentRationale}
                  </p>

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px]">
                    <span className="text-slate-500">
                      Sectors: <span className="text-slate-300">{art.affectedSectors.join(', ')}</span>
                    </span>
                    {art.relatedSymbols.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-slate-500">Tickers:</span>
                        {art.relatedSymbols.map((sym) => (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => onSelectStock(sym)}
                            className="font-mono text-sky-400 hover:text-sky-300 underline decoration-sky-500/40 underline-offset-2"
                          >
                            {sym.replace('.NS', '')}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Right Sidebar: Sector Sentiment Chart & Breakdown Table */}
        <aside className="xl:col-span-4 space-y-6">
          <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-100">
              Sector Sentiment Balance
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Average calibrated sentiment score (-1.0 to +1.0) across tagged Indian sectors
            </p>

            <div className="mt-4 h-[250px]">
              {chartData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  No sector breakdown available yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart
                    data={chartData}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" horizontal={false} />
                    <XAxis
                      type="number"
                      domain={[-1, 1]}
                      tick={{ fill: '#94A3B8', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                      axisLine={{ stroke: '#1E293B' }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="sector"
                      width={112}
                      tick={{ fill: '#CBD5E1', fontSize: 11 }}
                      axisLine={{ stroke: '#1E293B' }}
                      tickLine={false}
                    />
                    <ReferenceLine x={0} stroke="#475569" />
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
                        const n = typeof val === 'number' ? val : Number(val);
                        return [`${n > 0 ? '+' : ''}${n.toFixed(2)}`, 'Avg Sentiment'];
                      }}
                    />
                    <Bar dataKey="avgScore" radius={[0, 3, 3, 0]} barSize={15}>
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.sector}
                          fill={
                            entry.avgScore >= 0.12
                              ? '#10B981'
                              : entry.avgScore <= -0.12
                                ? '#EF4444'
                                : '#64748B'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/90">
              <h2 className="text-sm font-semibold text-slate-100">Sector Article Counts</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                    <th className="py-2.5 px-4">Sector</th>
                    <th className="py-2.5 px-2 text-right">Pos / Neu / Neg</th>
                    <th className="py-2.5 px-4 text-right">Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {(data?.sectorSentiment ?? []).map((row) => (
                    <tr
                      key={row.sector}
                      onClick={() => setSectorFilter(row.sector)}
                      className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4 text-slate-200 truncate max-w-[150px]">
                        {row.sector}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[11px]">
                        <span className="text-emerald-400">{row.positiveCount}</span>
                        <span className="text-slate-600"> / </span>
                        <span className="text-slate-400">{row.neutralCount}</span>
                        <span className="text-slate-600"> / </span>
                        <span className="text-rose-400">{row.negativeCount}</span>
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                          row.avgScore >= 0.12
                            ? 'text-emerald-400'
                            : row.avgScore <= -0.12
                              ? 'text-rose-400'
                              : 'text-slate-300'
                        }`}
                      >
                        {row.avgScore > 0 ? '+' : ''}
                        {row.avgScore.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data?.classifierNotice && (
              <div className="px-4 py-3 border-t border-slate-800/80 bg-[#0A101E] text-[11px] text-slate-400 leading-relaxed">
                {data.classifierNotice}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
