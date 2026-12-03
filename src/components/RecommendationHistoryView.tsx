import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Database,
  Download,
  ExternalLink,
  History,
  Minus,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { AdvisoryHorizon } from '../types/advisor';
import type {
  AuditOutcomeStatus,
  RecommendationAuditRecord,
  RecommendationHistoryResponse,
} from '../types/performance';
import { formatInr, formatSignedPercent, formatTimestampIST } from '../utils/formatters';
import { SignalBadge } from './AdvisorShared';

interface RecommendationHistoryViewProps {
  onOpenAdvisor: (symbol: string, horizon: AdvisoryHorizon) => void;
  onOpenExplorer: (symbol: string) => void;
}

const SIGNAL_OPTIONS = ['ALL', 'STRONG BUY', 'BUY', 'HOLD', 'SELL', 'STRONG SELL', 'NO SIGNAL'] as const;

function OutcomeIndicator({ status }: { status: AuditOutcomeStatus }) {
  if (status === 'favorable_move') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-400 text-xs font-medium whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Favorable Move
      </span>
    );
  }
  if (status === 'adverse_move') {
    return (
      <span className="inline-flex items-center gap-1 text-rose-400 text-xs font-medium whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        Adverse Move
      </span>
    );
  }
  if (status === 'no_signal') {
    return (
      <span className="inline-flex items-center gap-1 text-slate-400 text-xs whitespace-nowrap">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        Gated (No Signal)
      </span>
    );
  }
  if (status === 'flat_or_pending') {
    return (
      <span className="inline-flex items-center gap-1 text-sky-400 text-xs whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        Pending / Same-Day
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-slate-500 text-xs whitespace-nowrap">
      <Minus className="h-3.5 w-3.5 shrink-0" />
      Quote Unavailable
    </span>
  );
}

export function RecommendationHistoryView({
  onOpenAdvisor,
  onOpenExplorer,
}: RecommendationHistoryViewProps) {
  const [data, setData] = useState<RecommendationHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [horizonFilter, setHorizonFilter] = useState<AdvisoryHorizon | 'all'>('all');
  const [signalFilter, setSignalFilter] = useState<string>('ALL');
  const [symbolQuery, setSymbolQuery] = useState('');

  // Manual Snapshot form
  const [snapSymbol, setSnapSymbol] = useState('RELIANCE.NS');
  const [snapHorizon, setSnapHorizon] = useState<AdvisoryHorizon>('long_term');
  const [snapBusy, setSnapBusy] = useState(false);
  const [snapNotice, setSnapNotice] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getRecommendationHistory({
        horizon: horizonFilter,
        signal: signalFilter,
        symbol: symbolQuery.trim() || undefined,
        limit: 150,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load recommendation audit ledger.');
    } finally {
      setLoading(false);
    }
  }, [horizonFilter, signalFilter, symbolQuery]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleCaptureSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = snapSymbol.trim().toUpperCase();
    if (!cleaned) return;
    setSnapBusy(true);
    setSnapNotice(null);
    setError(null);
    try {
      const res = await api.captureRecommendationSnapshot(cleaned, snapHorizon);
      setSnapNotice(
        `Logged immutable audit snapshot #${res.id ?? '—'} for ${res.symbol} (${res.horizon === 'swing' ? 'Swing' : 'Long-Term'}): ${res.signal} (${res.compositeScore}/100) at ${res.priceAtSignal !== null ? formatInr(res.priceAtSignal) : 'N/A'}.`
      );
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to capture audit snapshot.');
    } finally {
      setSnapBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (!data || data.records.length === 0) return;
    const headers = [
      'Audit_ID',
      'Recorded_At_UTC',
      'As_Of_Date',
      'Symbol',
      'Company',
      'Sector',
      'Horizon',
      'Signal',
      'Composite_Score',
      'Confidence_Pct',
      'Price_At_Signal',
      'Current_Price',
      'MTM_Return_Pct',
      'Outcome_Status',
      'ML_Prob_Up',
      'ML_OOS_Accuracy_Pct',
      'ML_Brier',
      'Source_Run',
    ];
    const escape = (v: string | number | null | undefined) => {
      const s = v === null || v === undefined ? '' : String(v);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [
      headers.join(','),
      ...data.records.map((r: RecommendationAuditRecord) =>
        [
          r.id,
          r.createdAt,
          r.asOfDate,
          r.symbol,
          r.companyName,
          r.sector,
          r.horizon,
          r.signal,
          r.compositeScore,
          r.confidencePct,
          r.priceAtSignal,
          r.currentPrice,
          r.returnSinceSignalPct,
          r.outcomeStatus,
          r.mlProbPositive,
          r.mlOosAccuracyPct,
          r.mlBrierScore,
          r.sourceRun,
        ]
          .map(escape)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `stockpilot_recommendation_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50 flex items-center gap-2.5">
            <History className="h-5 w-5 text-sky-400" />
            Recommendation History &amp; Audit Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-3xl">
            Immutable SQLite audit trail of every AI Screener, Long-Term Advisor, and Swing Trading
            signal with live mark-to-market price tracking against actual NSE/BSE session closes.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!data || data.records.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0D1526] border border-slate-700/90 hover:border-slate-500 disabled:opacity-50 text-slate-200 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Ledger
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-400">Logged Audit Records</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-50">
            {data ? data.summary.totalLogged : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {data ? `${data.summary.actionableCount} BUY/SELL · ${data.summary.holdSignals} HOLD` : 'Loading SQLite ledger...'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-400">Directional Hit Rate</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-50">
            {data?.summary.directionalHitRatePct !== null && data?.summary.directionalHitRatePct !== undefined
              ? `${data.summary.directionalHitRatePct.toFixed(1)}%`
              : 'Pending'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {data
              ? `${data.summary.evaluatedWithLiveReturn} moved >0.15% post-signal`
              : 'Awaiting session closes'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-400">Avg Return (BUY Calls)</div>
          <div
            className={`mt-1.5 text-2xl font-mono font-semibold tabular-nums ${
              data?.summary.avgReturnOnBuyPct === null || data?.summary.avgReturnOnBuyPct === undefined
                ? 'text-slate-400'
                : data.summary.avgReturnOnBuyPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
            }`}
          >
            {data?.summary.avgReturnOnBuyPct !== null && data?.summary.avgReturnOnBuyPct !== undefined
              ? formatSignedPercent(data.summary.avgReturnOnBuyPct)
              : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {data ? `${data.summary.buySignals} BUY / STRONG BUY records` : '—'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-400">Avg Return (SELL Calls)</div>
          <div
            className={`mt-1.5 text-2xl font-mono font-semibold tabular-nums ${
              data?.summary.avgReturnOnSellPct === null || data?.summary.avgReturnOnSellPct === undefined
                ? 'text-slate-400'
                : data.summary.avgReturnOnSellPct <= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
            }`}
          >
            {data?.summary.avgReturnOnSellPct !== null && data?.summary.avgReturnOnSellPct !== undefined
              ? formatSignedPercent(data.summary.avgReturnOnSellPct)
              : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {data ? `${data.summary.sellSignals} SELL / STRONG SELL records` : '—'}
          </div>
        </div>

        <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-sky-400" />
            Persistence Engine
          </div>
          <div className="mt-1.5 text-xs font-mono text-slate-200 leading-snug">
            SQLite WAL Ledger
          </div>
          <div className="mt-1 text-[11px] text-slate-500 truncate" title={data?.storageEngine}>
            {data?.storageEngine ?? 'data/stockpilot_ledger.sqlite'}
          </div>
        </div>
      </section>

      {/* Manual Snapshot Bar + Filters */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Filter Controls */}
        <section className="xl:col-span-7 bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <label htmlFor="ledger-symbol-filter" className="block text-[11px] text-slate-400 mb-1">
              Filter by Ticker
            </label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id="ledger-symbol-filter"
                type="text"
                value={symbolQuery}
                onChange={(e) => setSymbolQuery(e.target.value)}
                placeholder="e.g. TCS, HDFCBANK..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ledger-horizon-filter" className="block text-[11px] text-slate-400 mb-1">
              Horizon
            </label>
            <select
              id="ledger-horizon-filter"
              value={horizonFilter}
              onChange={(e) => setHorizonFilter(e.target.value as AdvisoryHorizon | 'all')}
              className="px-3 py-1.5 text-xs bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="all">All Horizons</option>
              <option value="long_term">Long-Term (1M–6M)</option>
              <option value="swing">Swing (1D–10D)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ledger-signal-filter" className="block text-[11px] text-slate-400 mb-1">
              Signal Rating
            </label>
            <select
              id="ledger-signal-filter"
              value={signalFilter}
              onChange={(e) => setSignalFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            >
              {SIGNAL_OPTIONS.map((sig) => (
                <option key={sig} value={sig}>
                  {sig === 'ALL' ? 'All Signals' : sig}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Manual Point-in-Time Snapshot Capture */}
        <form
          onSubmit={handleCaptureSnapshot}
          className="xl:col-span-5 bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 flex flex-wrap items-end gap-2.5"
        >
          <div className="flex-1 min-w-[130px]">
            <label htmlFor="snap-symbol" className="block text-[11px] text-slate-400 mb-1">
              Log Live Audit Snapshot (NSE/BSE)
            </label>
            <input
              id="snap-symbol"
              type="text"
              value={snapSymbol}
              onChange={(e) => setSnapSymbol(e.target.value)}
              placeholder="RELIANCE.NS"
              className="w-full px-3 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label htmlFor="snap-horizon" className="block text-[11px] text-slate-400 mb-1">
              Profile
            </label>
            <select
              id="snap-horizon"
              value={snapHorizon}
              onChange={(e) => setSnapHorizon(e.target.value as AdvisoryHorizon)}
              className="px-2.5 py-1.5 text-xs bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="long_term">Long-Term</option>
              <option value="swing">Swing</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={snapBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-600/80 disabled:opacity-50 text-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            <PlusCircle className="h-3.5 w-3.5 text-sky-400" />
            {snapBusy ? 'Logging...' : 'Capture Snapshot'}
          </button>
        </form>
      </div>

      {snapNotice && (
        <div className="bg-emerald-950/35 border border-emerald-500/35 rounded-lg px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{snapNotice}</span>
        </div>
      )}

      {error && (
        <div className="bg-rose-950/35 border border-rose-500/35 rounded-lg px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Audit Ledger Table */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-800/90">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Immutable Signal Audit Log ({data?.records.length ?? 0} shown)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Click any stock row to inspect its current Advisor breakdown or jump to Stock Explorer
            </p>
          </div>
          <div className="text-[11px] font-mono text-slate-500">
            {data ? `Last synced ${formatTimestampIST(data.fetchedAt)}` : ''}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 px-4">ID / Recorded (IST)</th>
                <th className="py-2.5 px-4">Stock</th>
                <th className="py-2.5 px-3">Horizon</th>
                <th className="py-2.5 px-3">Signal</th>
                <th className="py-2.5 px-3 text-right">Score / Conf</th>
                <th className="py-2.5 px-3 text-right">Signal Price</th>
                <th className="py-2.5 px-3 text-right">Latest Price</th>
                <th className="py-2.5 px-3 text-right">MTM Return</th>
                <th className="py-2.5 px-3">Outcome</th>
                <th className="py-2.5 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {loading && !data ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={10} className="py-3.5 px-4">
                      <div className="h-4 bg-slate-800/60 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : !data || data.records.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 px-6 text-center text-slate-400">
                    No matching audit records yet. Open the AI Stock Screener, inspect a stock in
                    Long-Term or Swing Advisor, or use <strong>Capture Snapshot</strong> above to
                    log your first verified signal.
                  </td>
                </tr>
              ) : (
                data.records.map((rec) => {
                  const retPos = (rec.returnSinceSignalPct ?? 0) > 0;
                  const retNeg = (rec.returnSinceSignalPct ?? 0) < 0;
                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-800/35 transition-colors align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-slate-200">#{rec.id}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {formatTimestampIST(rec.createdAt)}
                        </div>
                        <div className="text-[10.5px] text-slate-500">
                          As-of {rec.asOfDate ?? 'N/A'} · {rec.sourceRun.replace('_', ' ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-100">
                          {rec.shortSymbol}
                        </div>
                        <div className="text-[11px] text-slate-400 max-w-[160px] truncate">
                          {rec.companyName}
                        </div>
                        <div className="text-[10.5px] text-slate-500">{rec.sector}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-300">
                        {rec.horizon === 'swing' ? 'Swing (5D)' : 'Long-Term (20D)'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <SignalBadge signal={rec.signal} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-100 font-medium">{rec.compositeScore}/100</div>
                        <div className="text-[11px] text-slate-500">{rec.confidencePct}% conf</div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-200">
                        {rec.priceAtSignal !== null ? formatInr(rec.priceAtSignal) : 'N/A'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-200">
                        {rec.currentPrice !== null ? formatInr(rec.currentPrice) : 'N/A'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {rec.returnSinceSignalPct !== null ? (
                          <span
                            className={`inline-flex items-center gap-0.5 font-medium ${
                              retPos
                                ? 'text-emerald-400'
                                : retNeg
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {retPos && <ArrowUpRight className="h-3.5 w-3.5" />}
                            {retNeg && <ArrowDownRight className="h-3.5 w-3.5" />}
                            {formatSignedPercent(rec.returnSinceSignalPct)}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <OutcomeIndicator status={rec.outcomeStatus} />
                        {rec.mlProbPositive !== null && (
                          <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                            ML {Math.round(rec.mlProbPositive * 100)}% ·{' '}
                            {rec.mlPassedGate ? 'Gate Pass' : 'Unweighted'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenAdvisor(rec.symbol, rec.horizon)}
                            className="text-xs text-sky-400 hover:text-sky-300 font-medium"
                          >
                            Advisor
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenExplorer(rec.symbol)}
                            aria-label={`Open ${rec.shortSymbol} in Explorer`}
                            className="text-slate-400 hover:text-slate-200"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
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

        {/* Honest Audit Governance Footnote */}
        <div className="px-5 py-3.5 border-t border-slate-800/80 text-[11.5px] text-slate-400 leading-relaxed">
          <strong className="text-slate-300">Audit Integrity Policy:</strong>{' '}
          {data?.methodologyNote ??
            'All recommendations are logged at evaluation time with verified EOD prices. Historical outcomes are never back-filled or fabricated.'}
        </div>
      </section>
    </div>
  );
}
