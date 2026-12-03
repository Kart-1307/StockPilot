import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SignalTone, TechnicalAnalysisResponse } from '../types/analysis';
import { formatPrice, formatSignedPercent, formatVolume } from '../utils/formatters';

interface TechnicalAnalysisPanelProps {
  data: TechnicalAnalysisResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

type IndicatorChartTab = 'rsi' | 'macd' | 'volatility' | 'relative-strength';

function toneTextClass(tone: SignalTone): string {
  if (tone === 'positive') return 'text-emerald-400';
  if (tone === 'negative') return 'text-rose-400';
  if (tone === 'unavailable') return 'text-amber-400';
  return 'text-sky-400';
}

function formatNum(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)}${suffix}`;
}

export function TechnicalAnalysisPanel({
  data,
  loading,
  error,
  onRetry,
}: TechnicalAnalysisPanelProps) {
  const [chartTab, setChartTab] = useState<IndicatorChartTab>('rsi');

  if (loading && !data) {
    return (
      <div className="p-6 space-y-4 animate-pulse">
        <div className="h-20 bg-slate-800/60 rounded" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-64 bg-slate-800/50 rounded" />
          <div className="h-64 bg-slate-800/50 rounded" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-amber-400 mx-auto mb-2" />
        <p className="text-sm font-medium text-slate-200">Unable to compute statistical analysis</p>
        <p className="mt-1 text-xs text-slate-400">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Calculation
        </button>
      </div>
    );
  }

  if (!data || data.dataStatus === 'unavailable') {
    return (
      <div className="p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-amber-400 mx-auto mb-2" />
        <p className="text-sm font-medium text-slate-200">Insufficient Historical Data</p>
        <p className="mt-1 text-xs text-slate-400 max-w-lg mx-auto">
          {data?.statisticalScore.cautionFactors[0] ||
            'At least 25 historical trading sessions are required to calculate verified statistical indicators.'}
        </p>
      </div>
    );
  }

  const ti = data.technicalIndicators;
  const sm = data.statisticalMetrics;
  const score = data.statisticalScore;
  const currency = data.currency || 'INR';
  const orientationColor =
    score.orientation === 'Favourable'
      ? 'text-emerald-400'
      : score.orientation === 'Unfavourable'
        ? 'text-rose-400'
        : 'text-sky-400';

  return (
    <div className="p-5 space-y-7">
      {/* Statistical Summary Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b border-slate-800/80">
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs text-slate-400">
            Statistical Profile · As of <span className="font-mono">{data.asOfDate ?? '—'}</span>
          </div>
          <div className="flex items-baseline gap-3">
            <span className="text-3xl font-mono font-semibold tabular-nums text-slate-50">
              {score.score !== null ? `${score.score}/100` : 'N/A'}
            </span>
            <span className={`text-sm font-semibold ${orientationColor}`}>
              {score.orientation}
            </span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Computed across {data.dataPointsUsed} sessions vs NIFTY 50 ({data.benchmarkSymbol}). Quantitative orientation only—not a standalone BUY/SELL signal.
          </p>
        </div>

        <div className="lg:col-span-4">
          <div className="text-xs font-semibold text-emerald-400 mb-2">Supporting Statistical Evidence</div>
          {score.supportingFactors.length === 0 ? (
            <p className="text-xs text-slate-500">No strong positive technical alignments detected.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {score.supportingFactors.map((f) => (
                <li key={f} className="leading-relaxed">{f}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="lg:col-span-4">
          <div className="text-xs font-semibold text-amber-400 mb-2">Caution &amp; Risk Factors</div>
          {score.cautionFactors.length === 0 ? (
            <p className="text-xs text-slate-500">No major technical caution triggers active.</p>
          ) : (
            <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
              {score.cautionFactors.map((f) => (
                <li key={f} className="leading-relaxed">{f}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Interactive Indicator Charts (Recharts) */}
      <div className="space-y-4 pb-6 border-b border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Historical Indicator &amp; Risk Series (Trailing 6M)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Inspect oscillator momentum, MACD divergence, rolling volatility, and NIFTY 50 relative strength.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80">
            {[
              { id: 'rsi', label: 'RSI (14)' },
              { id: 'macd', label: 'MACD' },
              { id: 'volatility', label: '20D Volatility' },
              { id: 'relative-strength', label: 'RS vs NIFTY 50' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChartTab(tab.id as IndicatorChartTab)}
                className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                  chartTab === tab.id
                    ? 'bg-sky-500/20 text-sky-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[240px] w-full bg-[#0A101E] border border-slate-800/80 rounded-md p-3">
          {chartTab === 'rsi' && (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.series} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} minTickGap={28} />
                <YAxis domain={[0, 100]} ticks={[0, 30, 50, 70, 100]} tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} />
                <ReferenceLine y={70} stroke="#EF4444" strokeDasharray="3 3" />
                <ReferenceLine y={50} stroke="#475569" strokeDasharray="2 2" />
                <ReferenceLine y={30} stroke="#10B981" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }}
                  formatter={(v: unknown) => [typeof v === 'number' ? v.toFixed(2) : '—', 'RSI (14)']}
                />
                <Line type="monotone" dataKey="rsi14" stroke="#38BDF8" strokeWidth={1.8} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          )}

          {chartTab === 'macd' && (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.series} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} minTickGap={28} />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} />
                <ReferenceLine y={0} stroke="#475569" />
                <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }} />
                <Bar dataKey="macdHistogram" name="Histogram" barSize={4}>
                  {data.series.map((pt) => (
                    <Cell
                      key={pt.date}
                      fill={(pt.macdHistogram ?? 0) >= 0 ? 'rgba(16,185,129,0.65)' : 'rgba(239,68,68,0.65)'}
                    />
                  ))}
                </Bar>
                <Line type="monotone" dataKey="macd" name="MACD (12,26)" stroke="#38BDF8" strokeWidth={1.6} dot={false} connectNulls />
                <Line type="monotone" dataKey="macdSignal" name="Signal (9)" stroke="#F59E0B" strokeWidth={1.4} dot={false} connectNulls />
              </ComposedChart>
            </ResponsiveContainer>
          )}

          {chartTab === 'volatility' && (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.series} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} minTickGap={28} />
                <YAxis tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} tickFormatter={(v: number) => `${v}%`} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }}
                  formatter={(v: unknown) => [typeof v === 'number' ? `${v.toFixed(2)}%` : '—', '20D Ann. Volatility']}
                />
                <Line type="monotone" dataKey="rollingVol20D" stroke="#F59E0B" strokeWidth={1.8} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          )}

          {chartTab === 'relative-strength' && (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.series} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="date" tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} minTickGap={28} />
                <YAxis domain={['auto', 'auto']} tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'IBM Plex Mono' }} />
                <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', fontSize: '12px' }}
                  formatter={(v: unknown) => [typeof v === 'number' ? v.toFixed(2) : '—', 'RS Index vs NIFTY 50 (Base 100)']}
                />
                <Line type="monotone" dataKey="rsRatio" stroke="#10B981" strokeWidth={1.8} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Two-Column Full Indicator & Statistical Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pb-6 border-b border-slate-800/80">
        {/* Technical Indicators Table */}
        <div>
          <h3 className="text-sm font-semibold text-slate-100 mb-3">Technical Indicators</h3>
          <dl className="divide-y divide-slate-800/70 text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">RSI (14, Wilder)</dt>
              <dd className="font-mono tabular-nums text-slate-100">{formatNum(ti.rsi14)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">MACD / Signal / Histogram</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatNum(ti.macd.macd)} / {formatNum(ti.macd.signal)} / {formatNum(ti.macd.histogram)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">EMA (20 / 50 / 200)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatPrice(ti.ema.ema20, currency)} · {formatPrice(ti.ema.ema50, currency)} · {formatPrice(ti.ema.ema200, currency)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">SMA (20 / 50 / 100 / 200)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatPrice(ti.sma.sma20, currency)} · {formatPrice(ti.sma.sma50, currency)} · {formatPrice(ti.sma.sma100, currency)} · {formatPrice(ti.sma.sma200, currency)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Bollinger Bands (20, 2σ)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                L {formatPrice(ti.bollingerBands.lower, currency)} · M {formatPrice(ti.bollingerBands.middle, currency)} · U {formatPrice(ti.bollingerBands.upper, currency)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Bollinger %B / Bandwidth</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatNum(ti.bollingerBands.percentB, 1, '%')} / {formatNum(ti.bollingerBands.bandwidthPct, 2, '%')}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">ATR (14) / % of Price</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatPrice(ti.atr14, currency)} ({formatNum(ti.atrPercent, 2, '%')})
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Volume / 20D Avg / Change</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatVolume(ti.volume.latestVolume)} · Avg {formatVolume(ti.volume.avgVolume20D)} ({formatSignedPercent(ti.volume.volumeChangePct)})
              </dd>
            </div>
          </dl>
        </div>

        {/* Quantitative Statistical Metrics Table */}
        <div>
          <h3 className="text-sm font-semibold text-slate-100 mb-3">
            Statistical &amp; Risk Metrics (Adjusted Close)
          </h3>
          <dl className="divide-y divide-slate-800/70 text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Returns (1D / 1W / 1M)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatSignedPercent(sm.dailyReturnPct)} / {formatSignedPercent(sm.weeklyReturnPct)} / {formatSignedPercent(sm.monthlyReturnPct)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Volatility (1Y Ann. / 20D Rolling)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatNum(sm.annualisedVolatilityPct, 2, '%')} / {formatNum(sm.rollingVolatility20DPct, 2, '%')}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Beta &amp; Correlation vs NIFTY 50</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                β {formatNum(sm.betaVsNifty)} · r {formatNum(sm.correlationVsNifty)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Sharpe Ratio (Rf {sm.riskFreeRateAssumptionPct}%)</dt>
              <dd className="font-mono tabular-nums text-slate-100">{formatNum(sm.sharpeRatio)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Max Drawdown (1Y Peak → Trough)</dt>
              <dd className="font-mono tabular-nums text-rose-400">
                {formatNum(sm.maxDrawdownPct, 2, '%')}
                {sm.maxDrawdownPeakDate && sm.maxDrawdownTroughDate
                  ? ` (${sm.maxDrawdownPeakDate} → ${sm.maxDrawdownTroughDate})`
                  : ''}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Z-Score (20D / 60D Mean Deviation)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatNum(sm.zScore20D)}σ / {formatNum(sm.zScore60D)}σ
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">60D Linear Regression Trend</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {sm.linearRegression60D.trendLabel} (R² {formatNum(sm.linearRegression60D.rSquared, 3)})
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Momentum ROC (10D / 20D / 60D)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatSignedPercent(sm.momentum.roc10D)} / {formatSignedPercent(sm.momentum.roc20D)} / {formatSignedPercent(sm.momentum.roc60D)}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-400">Relative Strength vs NIFTY (1M / 3M / 1Y)</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {formatSignedPercent(sm.relativeStrengthVsNifty.outperformance1M)} / {formatSignedPercent(sm.relativeStrengthVsNifty.outperformance3M)} / {formatSignedPercent(sm.relativeStrengthVsNifty.outperformance1Y)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Indicator Explanations Guide */}
      <div>
        <h3 className="text-sm font-semibold text-slate-100 mb-3">
          Evidence &amp; Indicator Interpretations
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 divide-y md:divide-y-0 divide-slate-800/60">
          {data.explanations.map((exp) => (
            <div key={exp.id} className="pt-3 md:pt-0 pb-3 border-b border-slate-800/60">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs font-semibold text-slate-200">{exp.label}</span>
                <span className="text-xs font-mono tabular-nums text-slate-100">{exp.valueText}</span>
              </div>
              <div className={`mt-0.5 text-[11.5px] font-medium ${toneTextClass(exp.tone)}`}>
                {exp.statusLabel}
              </div>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">{exp.explanation}</p>
            </div>
          ))}
        </div>

        <p className="mt-4 text-[11.5px] text-slate-500 leading-relaxed">
          <strong>Corporate-action methodology:</strong> {data.corporateActionNote}
        </p>
      </div>
    </div>
  );
}
