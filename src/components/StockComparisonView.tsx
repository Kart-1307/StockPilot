import { AlertTriangle, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import type { StockComparisonResponse } from '../types/analysis';
import type { SearchResultItem } from '../types/market';
import { formatMarketCap, formatPrice, formatSignedPercent } from '../utils/formatters';

interface StockComparisonViewProps {
  onSelectStock: (symbol: string) => void;
}

const PEER_PRESETS: Array<{ label: string; symbols: string[] }> = [
  { label: 'IT Services Peers', symbols: ['TCS.NS', 'INFY.NS', 'HCLTECH.NS'] },
  { label: 'Private Sector Banks', symbols: ['HDFCBANK.NS', 'ICICIBANK.NS', 'KOTAKBANK.NS'] },
  { label: 'Energy & Infra Leaders', symbols: ['RELIANCE.NS', 'ONGC.NS', 'LT.NS'] },
  { label: 'Indian Pharma Peers', symbols: ['SUNPHARMA.NS', 'DRREDDY.NS', 'CIPLA.NS'] },
];

const LINE_COLORS = ['#38BDF8', '#10B981', '#F59E0B', '#A78BFA'];

function fmtVal(val: number | null | undefined, suffix = '', digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)}${suffix}`;
}

export function StockComparisonView({ onSelectStock }: StockComparisonViewProps) {
  const [symbols, setSymbols] = useState<string[]>(['TCS.NS', 'INFY.NS', 'HCLTECH.NS']);
  const [data, setData] = useState<StockComparisonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState<SearchResultItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const runComparison = useCallback(async (targetSymbols: string[]) => {
    if (targetSymbols.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.compareStocks(targetSymbols);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run peer comparison.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runComparison(symbols);
  }, [symbols, runComparison]);

  useEffect(() => {
    if (!dropdownOpen) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await api.searchStocks(addQuery, 'ALL');
        if (!cancelled) {
          setAddResults(res.results.filter((r) => !symbols.includes(r.symbol)).slice(0, 6));
        }
      } catch {
        if (!cancelled) setAddResults([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [addQuery, dropdownOpen, symbols]);

  const handleAddSymbol = (sym: string) => {
    if (symbols.length >= 4 || symbols.includes(sym)) return;
    setSymbols((prev) => [...prev, sym]);
    setAddQuery('');
    setDropdownOpen(false);
  };

  const handleRemoveSymbol = (sym: string) => {
    if (symbols.length <= 2) return;
    setSymbols((prev) => prev.filter((s) => s !== sym));
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            Multi-Stock Peer Comparison
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Compare 2 to 4 Indian NSE/BSE companies across valuation, financial health, profitability, volatility, and statistical strength.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runComparison(symbols)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Recompute Comparison
        </button>
      </div>

      {/* Selector & Presets Bar */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {symbols.map((sym, idx) => (
              <div
                key={sym}
                className="inline-flex items-center gap-2 px-3 py-1.5 bg-[#090E1A] border border-slate-800 rounded-md text-xs font-mono"
              >
                <span
                  className="h-2 w-2 rounded-sm shrink-0"
                  style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                />
                <span className="text-slate-100">{sym}</span>
                {symbols.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveSymbol(sym)}
                    aria-label={`Remove ${sym}`}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}

            {symbols.length < 4 && (
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={addQuery}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setAddQuery(e.target.value);
                    setDropdownOpen(true);
                  }}
                  placeholder="Add NSE/BSE stock..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 w-48"
                />
                {dropdownOpen && addResults.length > 0 && (
                  <div className="absolute left-0 mt-1 w-72 bg-[#0D1526] border border-slate-700 rounded-md shadow-xl z-40 divide-y divide-slate-800/70">
                    {addResults.map((item) => (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => handleAddSymbol(item.symbol)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-800/70 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-slate-100">{item.shortSymbol}</div>
                          <div className="text-[11px] text-slate-400 truncate">{item.companyName}</div>
                        </div>
                        <Plus className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Preset Peer Groups */}
          <div className="flex flex-wrap items-center gap-1.5">
            {PEER_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setSymbols(preset.symbols)}
                className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-slate-100 bg-[#090E1A] hover:bg-slate-800/80 border border-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <div className="bg-[#0D1526] border border-slate-800 rounded-lg p-6 text-center">
          <AlertTriangle className="h-6 w-6 text-amber-400 mx-auto mb-2" />
          <p className="text-sm text-slate-200">{error}</p>
        </div>
      )}

      {/* Normalized Relative Performance Chart */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-slate-100">
            Normalized 6-Month Relative Performance (Indexed to 100)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Rebases each stock to 100 at the start of the window to compare cumulative trajectory on a common scale.
          </p>
        </div>

        <div className="h-[260px] w-full">
          {loading && !data ? (
            <div className="h-full bg-slate-800/40 rounded animate-pulse" />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.normalizedSeries ?? []} margin={{ top: 8, right: 20, left: -10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  minTickGap={30}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                />
                <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '12px', fontFamily: 'IBM Plex Mono' }} />
                {(data?.stocks ?? []).map((stock, idx) => (
                  <Line
                    key={stock.symbol}
                    type="monotone"
                    dataKey={stock.shortSymbol}
                    stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Side-by-Side Comparison Matrix */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/90">
          <h2 className="text-sm font-semibold text-slate-100">
            Side-by-Side Fundamental, Valuation &amp; Statistical Matrix
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Missing or sector-inapplicable ratios are displayed as N/A rather than coerced to zero.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-3 px-5 w-56">Metric</th>
                {(data?.stocks ?? []).map((s, idx) => (
                  <th key={s.symbol} className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onSelectStock(s.symbol)}
                      className="text-right hover:text-sky-300 transition-colors"
                    >
                      <div className="font-mono font-semibold text-slate-100 flex items-center justify-end gap-1.5">
                        <span
                          className="h-2 w-2 rounded-sm"
                          style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                        />
                        {s.shortSymbol}
                      </div>
                      <div className="text-[11px] font-normal text-slate-400">{s.sector}</div>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {[
                { label: 'Last Price (INR)', render: (s: StockComparisonResponse['stocks'][number]) => `₹${formatPrice(s.price, 'INR')}` },
                { label: 'Market Capitalisation', render: (s: StockComparisonResponse['stocks'][number]) => formatMarketCap(s.marketCap, 'INR') },
                { label: 'Fundamental Research Score', render: (s: StockComparisonResponse['stocks'][number]) => s.fundamentalScore !== null ? `${s.fundamentalScore}/100` : 'N/A' },
                { label: 'Statistical Orientation Score', render: (s: StockComparisonResponse['stocks'][number]) => s.statisticalScore !== null ? `${s.statisticalScore}/100 (${s.statisticalOrientation})` : 'N/A' },
                { label: 'Revenue Growth (YoY)', render: (s: StockComparisonResponse['stocks'][number]) => formatSignedPercent(s.fundamentals.revenueGrowthPct) },
                { label: 'Net Profit Growth (YoY)', render: (s: StockComparisonResponse['stocks'][number]) => formatSignedPercent(s.fundamentals.netProfitGrowthPct) },
                { label: 'ROE (%)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.fundamentals.roePct, '%') },
                { label: 'ROCE (%)', render: (s: StockComparisonResponse['stocks'][number]) => s.fundamentals.isFinancialSector ? 'N/A (BFSI)' : fmtVal(s.fundamentals.rocePct, '%') },
                { label: 'Operating Margin (%)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.fundamentals.operatingMarginPct, '%') },
                { label: 'Net Profit Margin (%)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.fundamentals.netProfitMarginPct, '%') },
                { label: 'Debt-to-Equity', render: (s: StockComparisonResponse['stocks'][number]) => s.fundamentals.isFinancialSector ? 'N/A (BFSI)' : fmtVal(s.fundamentals.debtToEquity, 'x') },
                { label: 'Trailing P/E Ratio', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.fundamentals.peRatio, 'x') },
                { label: 'Price-to-Book (P/B)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.fundamentals.pbRatio, 'x') },
                { label: 'RSI (14)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.technicals.rsi14) },
                { label: 'EMA Trend Structure', render: (s: StockComparisonResponse['stocks'][number]) => s.technicals.emaTrend },
                { label: 'Annualised Volatility', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.technicals.annualisedVolatilityPct, '%') },
                { label: 'Beta vs NIFTY 50', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.technicals.betaVsNifty) },
                { label: 'Sharpe Ratio (1Y)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.technicals.sharpeRatio) },
                { label: 'Max Drawdown (1Y)', render: (s: StockComparisonResponse['stocks'][number]) => fmtVal(s.technicals.maxDrawdownPct, '%') },
                { label: '3M Relative Strength vs NIFTY', render: (s: StockComparisonResponse['stocks'][number]) => formatSignedPercent(s.technicals.rs3MVsNifty) },
                { label: '1-Year Trailing Return', render: (s: StockComparisonResponse['stocks'][number]) => formatSignedPercent(s.technicals.return1Y) },
              ].map((row) => (
                <tr key={row.label} className="hover:bg-slate-800/25">
                  <td className="py-2.5 px-5 font-sans text-slate-300">{row.label}</td>
                  {(data?.stocks ?? []).map((s) => (
                    <td key={`${row.label}-${s.symbol}`} className="py-2.5 px-4 text-right text-slate-100">
                      {row.render(s)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Automated Comparison Report: Strengths & Weaknesses */}
      {data && data.stocks.length > 0 && (
        <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Evidence-Based Comparison Report
            </h2>
            {data.comparisonSummary.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                {data.comparisonSummary.map((line) => (
                  <li key={line} className="leading-relaxed">{line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 pt-4 border-t border-slate-800/80">
            {data.stocks.map((s) => (
              <div key={s.symbol} className="space-y-3">
                <div className="flex items-baseline justify-between border-b border-slate-800/70 pb-2">
                  <button
                    type="button"
                    onClick={() => onSelectStock(s.symbol)}
                    className="text-sm font-semibold font-mono text-sky-400 hover:text-sky-300"
                  >
                    {s.shortSymbol}
                  </button>
                  <span className="text-xs text-slate-400">{s.fundamentalRating}</span>
                </div>

                <div>
                  <div className="text-[11.5px] font-medium text-emerald-400">Key Strengths</div>
                  {s.strengths.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">No standout strengths above benchmark.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-xs text-slate-300 list-disc pl-4">
                      {s.strengths.map((str) => (
                        <li key={str}>{str}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="text-[11.5px] font-medium text-amber-400">Watchouts / Weaknesses</div>
                  {s.weaknesses.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">No major quantitative or fundamental flags.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-xs text-slate-300 list-disc pl-4">
                      {s.weaknesses.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
