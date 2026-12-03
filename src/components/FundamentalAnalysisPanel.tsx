import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  FundamentalAnalysisResponse,
  FundamentalMetricStatus,
} from '../types/analysis';
import { formatMarketCap } from '../utils/formatters';
import { MetricInfoTip } from './UsabilityPrimitives';

interface FundamentalAnalysisPanelProps {
  data: FundamentalAnalysisResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

function statusMeta(status: FundamentalMetricStatus): { label: string; className: string } {
  switch (status) {
    case 'favorable':
      return { label: 'Favourable vs Sector', className: 'text-emerald-400' };
    case 'caution':
      return { label: 'Caution / Below Norm', className: 'text-rose-400' };
    case 'neutral':
      return { label: 'Inline / Fair', className: 'text-sky-400' };
    case 'not_applicable':
      return { label: 'N/A for Sector', className: 'text-slate-400' };
    default:
      return { label: 'Data Unavailable', className: 'text-amber-400' };
  }
}

export function FundamentalAnalysisPanel({
  data,
  loading,
  error,
  onRetry,
}: FundamentalAnalysisPanelProps) {
  const annualChartData = useMemo(() => {
    if (!data?.annualHistory) return [];
    return data.annualHistory.map((row) => ({
      fiscalYear: row.fiscalYear,
      RevenueCr: row.revenue !== null ? Math.round(row.revenue / 10_000_000) : null,
      NetIncomeCr: row.netIncome !== null ? Math.round(row.netIncome / 10_000_000) : null,
      OperatingCashFlowCr:
        row.operatingCashFlow !== null ? Math.round(row.operatingCashFlow / 10_000_000) : null,
      FreeCashFlowCr:
        row.freeCashFlow !== null ? Math.round(row.freeCashFlow / 10_000_000) : null,
    }));
  }, [data]);

  if (loading && !data) {
    return (
      <div className="p-6 space-y-4 animate-pulse">
        <div className="h-24 bg-slate-800/60 rounded" />
        <div className="h-72 bg-slate-800/50 rounded" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-amber-400 mx-auto mb-2" />
        <p className="text-sm font-medium text-slate-200">Unable to load fundamental filings</p>
        <p className="mt-1 text-xs text-slate-400">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Filings Load
        </button>
      </div>
    );
  }

  if (!data) return null;

  const rs = data.researchScore;
  const ratingClass =
    rs.ratingLabel === 'Strong Fundamentals' || rs.ratingLabel === 'Solid Fundamentals'
      ? 'text-emerald-400'
      : rs.ratingLabel === 'Weak / Elevated Risk'
        ? 'text-rose-400'
        : rs.ratingLabel === 'Insufficient Data'
          ? 'text-amber-400'
          : 'text-sky-400';

  return (
    <div className="p-5 space-y-7">
      {/* Sector-Aware Fundamental Research Score Header */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b border-slate-800/80">
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs text-slate-400">
            Fundamental Research Score · {data.sectorProfile}
          </div>
          <div className="flex items-baseline gap-3">
            <span className="text-3xl font-mono font-semibold tabular-nums text-slate-50">
              {rs.overallScore !== null ? `${rs.overallScore}/100` : 'N/A'}
            </span>
            <span className={`text-sm font-semibold ${ratingClass}`}>{rs.ratingLabel}</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400 space-y-0.5">
            <div>
              Data Coverage: <span className="text-slate-200">{rs.dataCoveragePct}%</span> · Market Cap:{' '}
              <span className="text-slate-200">{formatMarketCap(data.marketCap, data.currency)}</span>
            </div>
            <div>
              MRQ: <span className="text-slate-300">{data.mostRecentQuarter ?? 'Unavailable'}</span> · FY End:{' '}
              <span className="text-slate-300">{data.lastFiscalYearEnd ?? 'Unavailable'}</span>
            </div>
            {(data.piotroskiFScore !== null && data.piotroskiFScore !== undefined) ||
            (data.pegRatio !== null && data.pegRatio !== undefined) ||
            data.isFinancialSector ? (
              <div className="pt-1.5 flex flex-wrap gap-1.5">
                {data.piotroskiFScore !== null && data.piotroskiFScore !== undefined && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700/70 text-[11px] text-slate-200">
                    F-Score:{' '}
                    <span
                      className={`ml-1 ${
                        data.piotroskiFScore >= 7
                          ? 'text-emerald-400 font-semibold'
                          : data.piotroskiFScore <= 3
                            ? 'text-rose-400 font-semibold'
                            : 'text-sky-300 font-semibold'
                      }`}
                    >
                      {data.piotroskiFScore}/9
                    </span>
                    <MetricInfoTip term="piotroskiFScore" />
                  </span>
                )}
                {data.pegRatio !== null && data.pegRatio !== undefined && (
                  <span className="px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700/70 text-[11px] text-slate-200">
                    PEG: <span className="text-sky-300 font-semibold">{data.pegRatio.toFixed(2)}x</span>
                  </span>
                )}
                {data.gpaPct !== null && data.gpaPct !== undefined && (
                  <span className="px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700/70 text-[11px] text-slate-200">
                    EBIT/Assets: <span className="text-slate-100">{data.gpaPct.toFixed(1)}%</span>
                  </span>
                )}
                {data.isFinancialSector && (
                  <span className="px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-300">
                    BFSI ROE/P/B Adjusted
                  </span>
                )}
              </div>
            ) : null}
          </div>
        </div>

        {/* 4 Pillar Score Bars */}
        <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {rs.pillars.map((pillar) => (
            <div key={pillar.name}>
              <div className="flex items-baseline justify-between text-xs mb-1">
                <span className="font-medium text-slate-200">
                  {pillar.name} <span className="text-slate-500">({pillar.weightPct}%)</span>
                </span>
                <span className="font-mono tabular-nums text-slate-100">
                  {pillar.score !== null ? `${pillar.score}/100` : 'N/A'}
                </span>
              </div>
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    pillar.score === null
                      ? 'bg-slate-700'
                      : pillar.score >= 70
                        ? 'bg-emerald-500'
                        : pillar.score >= 48
                          ? 'bg-sky-500'
                          : 'bg-rose-500'
                  }`}
                  style={{ width: `${pillar.score ?? 0}%` }}
                />
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {pillar.metricsAvailable}/{pillar.metricsTotal} metrics available · {pillar.summary}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Strengths & Watchouts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-6 border-b border-slate-800/80">
        <div>
          <h3 className="text-xs font-semibold text-emerald-400 mb-2">
            Fundamental Strengths (Evidence)
          </h3>
          {rs.strengths.length === 0 ? (
            <p className="text-xs text-slate-500">No metrics exceeded sector favourable thresholds.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {rs.strengths.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-xs font-semibold text-amber-400 mb-2">
            Fundamental Watchouts &amp; Risks
          </h3>
          {rs.watchouts.length === 0 ? (
            <p className="text-xs text-slate-500">No major fundamental red flags flagged against sector norms.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {rs.watchouts.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Complete Fundamental Metrics Audit Table */}
      <div className="pb-6 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Company Fundamental Ratios &amp; Reporting Attribution
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">{data.missingDataNotice}</p>
          </div>
          {data.isFinancialSector && (
            <span className="text-xs text-sky-400">
              BFSI Sector Adjustment Active (Industrial D/E, ROCE &amp; FCF excluded)
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-4">Metric</th>
                <th className="py-2.5 px-3 text-right">Reported Value</th>
                <th className="py-2.5 px-3">Sector Benchmark</th>
                <th className="py-2.5 px-3">Assessment</th>
                <th className="py-2.5 px-3">Reporting Period</th>
                <th className="py-2.5 pl-3">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {data.metrics.map((m) => {
                const st = statusMeta(m.status);
                return (
                  <tr key={m.key} className="hover:bg-slate-800/25 align-top">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-100">{m.label}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 max-w-xs leading-snug">
                        {m.explanation}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                      {m.formattedValue}
                    </td>
                    <td className="py-3 px-3 text-slate-400 whitespace-nowrap">{m.sectorBenchmark}</td>
                    <td className={`py-3 px-3 font-medium whitespace-nowrap ${st.className}`}>
                      {st.label}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {m.reportingPeriod}
                    </td>
                    <td className="py-3 pl-3 text-slate-500">{m.source}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Multi-Year Annual Financials & Cash-Flow Chart */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Multi-Year Revenue, Net Income &amp; Cash Flows (₹ Crores)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Audited annual filings retrieved from Yahoo Finance fundamentals timeseries.
            </p>
          </div>
          {!data.isFinancialSector && data.cashFlowSummary.totalYearsEvaluated > 0 && (
            <div className="text-xs font-mono tabular-nums text-slate-300">
              Positive FCF: {data.cashFlowSummary.positiveFcfYears}/{data.cashFlowSummary.totalYearsEvaluated} yrs
              {data.cashFlowSummary.avgOcfToNetIncomeRatio !== null
                ? ` · Avg OCF/PAT: ${data.cashFlowSummary.avgOcfToNetIncomeRatio.toFixed(2)}x`
                : ''}
            </div>
          )}
        </div>

        {annualChartData.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-slate-500 border border-slate-800/80 rounded-md">
            Multi-year annual statement history is not available for this instrument from the current free feed.
          </div>
        ) : (
          <div className="h-[260px] w-full bg-[#0A101E] border border-slate-800/80 rounded-md p-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={annualChartData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                <XAxis
                  dataKey="fiscalYear"
                  tick={{ fill: '#CBD5E1', fontSize: 11, fontFamily: 'IBM Plex Mono' }}
                />
                <YAxis
                  tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  tickFormatter={(v: number) => `₹${(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }}
                  formatter={(v: unknown) => {
                    if (typeof v !== 'number') return ['Not Available', ''];
                    return [`₹${v.toLocaleString('en-IN')} Cr`, ''];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="RevenueCr" name="Revenue (₹ Cr)" fill="#38BDF8" radius={[2, 2, 0, 0]} />
                <Bar dataKey="NetIncomeCr" name="Net Profit (₹ Cr)" fill="#10B981" radius={[2, 2, 0, 0]} />
                {!data.isFinancialSector && (
                  <Bar dataKey="FreeCashFlowCr" name="Free Cash Flow (₹ Cr)" fill="#F59E0B" radius={[2, 2, 0, 0]} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
