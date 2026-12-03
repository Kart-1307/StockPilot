import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FlaskConical,
  Play,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import type { AdvisoryHorizon } from '../types/advisor';
import type {
  BacktestResultResponse,
  BacktestStrategyMode,
  ModelPerformanceResponse,
} from '../types/performance';
import { formatInr, formatSignedPercent } from '../utils/formatters';
import { SignalBadge } from './AdvisorShared';
import { MetricInfoTip } from './UsabilityPrimitives';

interface ModelPerformanceViewProps {
  selectedSymbol: string;
  onOpenAdvisor: (symbol: string, horizon: AdvisoryHorizon) => void;
}

type PerfTab = 'calibration' | 'backtest';

const QUICK_BACKTEST_SYMBOLS = [
  'RELIANCE.NS',
  'TCS.NS',
  'HDFCBANK.NS',
  'ICICIBANK.NS',
  'INFY.NS',
  'SBIN.NS',
  'BHARTIARTL.NS',
  'M&M.NS',
  'LT.NS',
  'SUNPHARMA.NS',
];

export function ModelPerformanceView({
  selectedSymbol,
  onOpenAdvisor,
}: ModelPerformanceViewProps) {
  const [activeTab, setActiveTab] = useState<PerfTab>('calibration');

  // Tab 1: Walk-Forward ML Calibration state
  const [horizon, setHorizon] = useState<AdvisoryHorizon>('long_term');
  const [perfData, setPerfData] = useState<ModelPerformanceResponse | null>(null);
  const [perfLoading, setPerfLoading] = useState(true);
  const [perfError, setPerfError] = useState<string | null>(null);

  // Tab 2: Strategy Backtester state
  const [btSymbol, setBtSymbol] = useState<string>(selectedSymbol || 'ICICIBANK.NS');
  const [strategyMode, setStrategyMode] = useState<BacktestStrategyMode>('swing_momentum');
  const [capitalInr, setCapitalInr] = useState<number>(100000);
  const [brokeragePct, setBrokeragePct] = useState<number>(0.03);
  const [sttPct, setSttPct] = useState<number>(0.1);
  const [exchangeSebiPct, setExchangeSebiPct] = useState<number>(0.005);
  const [slippagePct, setSlippagePct] = useState<number>(0.05);
  const [btResult, setBtResult] = useState<BacktestResultResponse | null>(null);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  const fetchPerformance = useCallback(
    async (refresh = false) => {
      setPerfLoading(true);
      setPerfError(null);
      try {
        const res = await api.getModelPerformance(horizon, refresh);
        setPerfData(res);
      } catch (err) {
        setPerfError(
          err instanceof Error ? err.message : 'Unable to load walk-forward model telemetry.'
        );
      } finally {
        setPerfLoading(false);
      }
    },
    [horizon]
  );

  useEffect(() => {
    void fetchPerformance(false);
  }, [fetchPerformance]);

  const executeBacktest = useCallback(
    async (overrideSymbol?: string, overrideMode?: BacktestStrategyMode) => {
      const targetSym = (overrideSymbol ?? btSymbol).trim().toUpperCase();
      if (!targetSym) return;
      setBtLoading(true);
      setBtError(null);
      try {
        const res = await api.runBacktest({
          symbol: targetSym,
          strategyMode: overrideMode ?? strategyMode,
          initialCapitalInr: capitalInr,
          brokeragePct,
          sttPct,
          exchangeAndSebiPct: exchangeSebiPct,
          slippagePct,
        });
        setBtResult(res);
      } catch (err) {
        setBtError(err instanceof Error ? err.message : 'Unable to execute historical backtest.');
      } finally {
        setBtLoading(false);
      }
    },
    [btSymbol, strategyMode, capitalInr, brokeragePct, sttPct, exchangeSebiPct, slippagePct]
  );

  // Auto-run initial backtest when user switches to Backtest tab for the first time
  useEffect(() => {
    if (activeTab === 'backtest' && !btResult && !btLoading) {
      void executeBacktest();
    }
  }, [activeTab, btResult, btLoading, executeBacktest]);

  const handleExportTradesCsv = () => {
    if (!btResult || btResult.trades.length === 0) return;
    const headers = [
      'Trade_No',
      'Entry_Date',
      'Exit_Date',
      'Entry_Price',
      'Exit_Price',
      'Holding_Sessions',
      'Gross_Return_Pct',
      'Cost_Pct',
      'Net_Return_Pct',
      'Equity_After_Trade_INR',
      'Entry_Reason',
      'Exit_Reason',
    ];
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      headers.join(','),
      ...btResult.trades.map((t) =>
        [
          t.tradeNo,
          t.entryDate,
          t.exitDate,
          t.entryPrice,
          t.exitPrice,
          t.holdingSessions,
          t.grossReturnPct,
          t.costPct,
          t.netReturnPct,
          t.equityAfterTradeInr,
          t.signalReason,
          t.exitReason,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stockpilot_backtest_${btResult.shortSymbol}_${btResult.strategyMode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header + Mode Tabs */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50 flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-sky-400" />
            Model Performance, Calibration &amp; Strategy Backtesting
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-3xl">
            Out-of-sample walk-forward ML calibration telemetry across tracked NSE stocks and a
            strictly causal strategy backtesting workbench with Indian equity trading costs.
          </p>
        </div>

        <div className="inline-flex bg-[#0D1526] border border-slate-800 rounded-md p-1">
          <button
            type="button"
            onClick={() => setActiveTab('calibration')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              activeTab === 'calibration'
                ? 'bg-sky-600 text-white'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            ML Calibration &amp; Accuracy
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backtest')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
              activeTab === 'backtest'
                ? 'bg-sky-600 text-white'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Strategy Backtest Lab
          </button>
        </div>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: WALK-FORWARD ML CALIBRATION & MODEL TELEMETRY               */}
      {/* =================================================================== */}
      {activeTab === 'calibration' && (
        <div className="space-y-6">
          {/* Horizon Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0D1526] border border-slate-800/90 rounded-lg px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Evaluation Horizon:</span>
              <button
                type="button"
                onClick={() => setHorizon('long_term')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  horizon === 'long_term'
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                    : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Long-Term (20D / +1.5% hurdle)
              </button>
              <button
                type="button"
                onClick={() => setHorizon('swing')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  horizon === 'swing'
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                    : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Swing (5D / +0.5% hurdle)
              </button>
            </div>

            <button
              type="button"
              onClick={() => void fetchPerformance(true)}
              disabled={perfLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-md disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${perfLoading ? 'animate-spin' : ''}`} />
              Recompute Walk-Forward Folds
            </button>
          </div>

          {perfError && (
            <div className="bg-rose-950/35 border border-rose-500/35 rounded-lg px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{perfError}</span>
            </div>
          )}

          {/* Aggregate Calibration KPI Strip */}
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
              <div className="text-[11px] font-medium text-slate-400">Weighted OOS Accuracy</div>
              <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-50">
                {perfData ? `${perfData.aggregate.weightedOosAccuracyPct.toFixed(1)}%` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {perfData
                  ? `${perfData.aggregate.totalOosPredictions.toLocaleString()} OOS fold samples`
                  : 'Running walk-forward...'}
              </div>
            </div>

            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
              <div className="text-[11px] font-medium text-slate-400">Mean Brier Score</div>
              <div
                className={`mt-1.5 text-2xl font-mono font-semibold tabular-nums ${
                  !perfData
                    ? 'text-slate-400'
                    : perfData.aggregate.meanBrierScore <= 0.25
                      ? 'text-emerald-400'
                      : perfData.aggregate.meanBrierScore <= 0.275
                        ? 'text-amber-400'
                        : 'text-rose-400'
                }`}
              >
                {perfData ? perfData.aggregate.meanBrierScore.toFixed(3) : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Lower is better (0.250 = random 50/50)
              </div>
            </div>

            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
              <div className="text-[11px] font-medium text-slate-400">Quality Gate Pass Rate</div>
              <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-50">
                {perfData ? `${perfData.gatePassRatePct.toFixed(0)}%` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {perfData
                  ? `${perfData.passedGateCount} of ${perfData.evaluatedModelsCount} stocks pass BSS > 0 & AUC >= 0.53`
                  : '—'}
              </div>
            </div>

            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
              <div className="text-[11px] font-medium text-slate-400">Base Positive Rate</div>
              <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">
                {perfData ? `${perfData.aggregate.weightedBaselineRatePct.toFixed(1)}%` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Empirical {perfData?.horizonDays ?? 20}D hurdle hit frequency
              </div>
            </div>

            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-medium text-slate-400 inline-flex items-center">
                Brier Skill &amp; ROC-AUC
                <MetricInfoTip term="brierSkillScore" />
                <MetricInfoTip term="rocAuc" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2.5">
                <span
                  className={`text-2xl font-mono font-semibold tabular-nums ${
                    !perfData
                      ? 'text-slate-400'
                      : perfData.aggregate.meanBrierSkillScore > 0
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                  }`}
                >
                  {perfData
                    ? `${perfData.aggregate.meanBrierSkillScore > 0 ? '+' : ''}${perfData.aggregate.meanBrierSkillScore.toFixed(3)}`
                    : '—'}
                </span>
                {perfData?.aggregate.aggregateRocAuc !== null &&
                  perfData?.aggregate.aggregateRocAuc !== undefined && (
                    <span className="text-xs font-mono text-sky-300">
                      AUC {perfData.aggregate.aggregateRocAuc.toFixed(3)}
                    </span>
                  )}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                BSS &gt; 0 &amp; AUC &ge; 0.53 gate
              </div>
            </div>
          </section>

          {/* Aggregate Confusion Matrix & External Panel Model Telemetry Strip */}
          {perfData && (perfData.aggregate.aggregateConfusionMatrix || perfData.externalPanelModel) && (
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {perfData.aggregate.aggregateConfusionMatrix && (
                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-200">
                      Out-of-Sample Confusion Matrix (0.50 Decision Threshold)
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                      TP {perfData.aggregate.aggregateConfusionMatrix.tp} · FP{' '}
                      {perfData.aggregate.aggregateConfusionMatrix.fp} · TN{' '}
                      {perfData.aggregate.aggregateConfusionMatrix.tn} · FN{' '}
                      {perfData.aggregate.aggregateConfusionMatrix.fn}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400">Precision: </span>
                      <span className="text-sky-300">
                        {perfData.aggregate.aggregateConfusionMatrix.precisionPct !== null
                          ? `${perfData.aggregate.aggregateConfusionMatrix.precisionPct}%`
                          : 'N/A'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Recall: </span>
                      <span className="text-emerald-300">
                        {perfData.aggregate.aggregateConfusionMatrix.recallPct !== null
                          ? `${perfData.aggregate.aggregateConfusionMatrix.recallPct}%`
                          : 'N/A'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    External Multi-Stock Panel Model (data/models/panel_model.json)
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {perfData.externalPanelModel?.loaded
                      ? `${perfData.externalPanelModel.datasetName} (${perfData.externalPanelModel.symbolsCount} stocks · ${perfData.externalPanelModel.samplesEvaluated} rows)`
                      : 'Not loaded — run `npm run ml:train -- --input <csv_path>` to train cross-sectional prior'}
                  </div>
                </div>
                {perfData.externalPanelModel?.loaded && (
                  <span
                    className={`px-2 py-1 rounded text-[11px] font-mono ${
                      perfData.externalPanelModel.passesQualityGate
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {perfData.externalPanelModel.passesQualityGate
                      ? `Blended (AUC ${perfData.externalPanelModel.oosRocAuc ?? '—'})`
                      : 'Trained (Held Back)'}
                  </span>
                )}
              </div>
            </section>
          )}

          {/* Charts Row: Reliability Curve + Aggregate Feature Importance */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Reliability / Calibration Diagram */}
            <section className="xl:col-span-7 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Probability Reliability / Calibration Curve (Out-of-Sample)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Compares predicted probability buckets against realized positive-return rates
                    across all chronological walk-forward test folds
                  </p>
                </div>
              </div>

              <div className="h-[260px] w-full">
                {perfData ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={perfData.calibrationCurve}
                      margin={{ top: 10, right: 20, left: 0, bottom: 5 }}
                    >
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="bucketLabel"
                        tick={{ fill: '#94A3B8', fontSize: 11 }}
                        axisLine={{ stroke: '#334155' }}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fill: '#94A3B8', fontSize: 11 }}
                        axisLine={{ stroke: '#334155' }}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#090E1A',
                          borderColor: '#334155',
                          borderRadius: '6px',
                          fontSize: '12px',
                        }}
                        formatter={(value, name) => [
                          value !== null && value !== undefined ? `${value}%` : 'No samples',
                          name === 'actualPositiveRatePct'
                            ? 'Observed Positive Rate'
                            : 'Perfect Calibration',
                        ]}
                      />
                      <Bar
                        dataKey="actualPositiveRatePct"
                        name="actualPositiveRatePct"
                        fill="#38BDF8"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={44}
                      />
                      <Line
                        type="linear"
                        dataKey="predictedMidPct"
                        name="predictedMidPct"
                        stroke="#94A3B8"
                        strokeDasharray="4 4"
                        strokeWidth={2}
                        dot={{ r: 3, fill: '#94A3B8' }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full bg-slate-900/40 rounded animate-pulse" />
                )}
              </div>

              {perfData && (
                <div className="mt-3 grid grid-cols-5 gap-2 text-center text-[11px] font-mono text-slate-400 border-t border-slate-800/80 pt-3">
                  {perfData.calibrationCurve.map((b) => (
                    <div key={b.bucketLabel}>
                      <div className="text-slate-300">{b.bucketLabel}</div>
                      <div className="text-slate-500">n={b.sampleCount}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Aggregate Feature Driver Importance */}
            <section className="xl:col-span-5 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-100">
                  Top Quantitative Feature Drivers (Mean |Impact|)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Standardized logistic contribution magnitude across evaluated NSE stocks
                </p>
              </div>

              <div className="h-[295px] w-full">
                {perfData ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={perfData.featureImportanceAggregate}
                      layout="vertical"
                      margin={{ top: 5, right: 16, left: 10, bottom: 5 }}
                    >
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" horizontal={false} />
                      <XAxis
                        type="number"
                        tick={{ fill: '#94A3B8', fontSize: 11 }}
                        axisLine={{ stroke: '#334155' }}
                      />
                      <YAxis
                        type="category"
                        dataKey="feature"
                        width={118}
                        tick={{ fill: '#CBD5E1', fontSize: 11 }}
                        axisLine={{ stroke: '#334155' }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#090E1A',
                          borderColor: '#334155',
                          borderRadius: '6px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="avgAbsImpact" fill="#34D399" radius={[0, 4, 4, 0]} maxBarSize={22} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full bg-slate-900/40 rounded animate-pulse" />
                )}
              </div>
            </section>
          </div>

          {/* Per-Stock Walk-Forward Validation Matrix */}
          <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Per-Stock Walk-Forward Validation Matrix (Sorted by Brier Calibration)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Models failing the Brier Skill Score (&gt; 0) and ROC-AUC (&ge; 0.53) quality gate
                  are automatically down-weighted to zero inside composite recommendations
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                    <th className="py-2.5 px-5">Stock</th>
                    <th className="py-2.5 px-3 text-right">OOS Samples</th>
                    <th className="py-2.5 px-3 text-right">OOS Accuracy</th>
                    <th className="py-2.5 px-3 text-right">Brier Score</th>
                    <th className="py-2.5 px-3 text-right">Skill / AUC</th>
                    <th className="py-2.5 px-3 text-right">Live P(Up)</th>
                    <th className="py-2.5 px-3">Quality Gate</th>
                    <th className="py-2.5 px-5">Current Signal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {perfLoading && !perfData ? (
                    Array.from({ length: 6 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={8} className="py-3.5 px-5">
                          <div className="h-4 bg-slate-800/60 rounded animate-pulse" />
                        </td>
                      </tr>
                    ))
                  ) : (
                    perfData?.symbolRows.map((row) => (
                      <tr
                        key={row.symbol}
                        onClick={() => onOpenAdvisor(row.symbol, horizon)}
                        className="hover:bg-slate-800/35 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-5 whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-100">
                            {row.shortSymbol}
                          </div>
                          <div className="text-[11px] text-slate-400">{row.sector}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                          {row.oosSamples}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-100">
                          {row.oosAccuracyPct.toFixed(1)}%
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                            row.brierScore <= 0.24
                              ? 'text-emerald-400'
                              : row.brierScore <= 0.275
                                ? 'text-amber-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {row.brierScore.toFixed(3)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono tabular-nums ${
                            row.brierSkillScore > 0 ? 'text-emerald-400' : 'text-slate-400'
                          }`}
                        >
                          <div>
                            {row.brierSkillScore > 0 ? '+' : ''}
                            {row.brierSkillScore.toFixed(3)}
                          </div>
                          {row.rocAuc !== null && row.rocAuc !== undefined && (
                            <div className="text-[10px] text-slate-400">
                              AUC {row.rocAuc.toFixed(2)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-sky-300">
                          {Math.round(row.latestProbPositive * 100)}%
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {row.passesQualityGate ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Passed ({row.calibrationStatus})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-400">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              Gated Out (Noisy)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-5 whitespace-nowrap">
                          <SignalBadge signal={row.latestSignal} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800/80 text-[11.5px] text-slate-400 leading-relaxed">
              {perfData?.methodologyNote}
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: STRATEGY BACKTESTING WORKBENCH (WITH INDIAN TRADING COSTS)   */}
      {/* =================================================================== */}
      {activeTab === 'backtest' && (
        <div className="space-y-6">
          {/* Strategy & Cost Configuration Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeBacktest();
            }}
            className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Causal Strategy Backtest &amp; Indian Market Cost Simulator
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Executes end-of-day signals strictly on next-session open with NSE delivery
                  brokerage, STT, exchange/SEBI charges, and execution slippage deducted
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_BACKTEST_SYMBOLS.slice(0, 6).map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setBtSymbol(sym);
                      void executeBacktest(sym, strategyMode);
                    }}
                    className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                      btSymbol === sym
                        ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                        : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sym.replace('.NS', '')}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 items-end">
              <div>
                <label htmlFor="bt-symbol" className="block text-[11px] text-slate-400 mb-1">
                  NSE / BSE Symbol
                </label>
                <input
                  id="bt-symbol"
                  type="text"
                  value={btSymbol}
                  onChange={(e) => setBtSymbol(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="col-span-2 md:col-span-2">
                <label htmlFor="bt-strategy" className="block text-[11px] text-slate-400 mb-1">
                  Strategy Ruleset
                </label>
                <select
                  id="bt-strategy"
                  value={strategyMode}
                  onChange={(e) => setStrategyMode(e.target.value as BacktestStrategyMode)}
                  className="w-full px-3 py-1.5 text-xs bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <option value="swing_momentum">Swing Momentum + 2x/3.2x ATR Stops</option>
                  <option value="long_term_trend">Long-Term Trend (EMA 50/200 + RS vs NIFTY)</option>
                  <option value="mean_reversion_rsi">Mean-Reversion RSI Pullback in Uptrend</option>
                </select>
              </div>

              <div>
                <label htmlFor="bt-capital" className="block text-[11px] text-slate-400 mb-1">
                  Capital (INR)
                </label>
                <input
                  id="bt-capital"
                  type="number"
                  min={10000}
                  step={10000}
                  value={capitalInr}
                  onChange={(e) => setCapitalInr(Number(e.target.value) || 100000)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label htmlFor="bt-brokerage" className="block text-[11px] text-slate-400 mb-1">
                  Brokerage + STT (%)
                </label>
                <div className="flex gap-1">
                  <input
                    id="bt-brokerage"
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={brokeragePct}
                    onChange={(e) => setBrokeragePct(Number(e.target.value) || 0)}
                    title="Brokerage % per leg"
                    className="w-1/2 px-2 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={sttPct}
                    onChange={(e) => setSttPct(Number(e.target.value) || 0)}
                    title="NSE Delivery STT % per leg"
                    aria-label="NSE STT percent per leg"
                    className="w-1/2 px-2 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="bt-slippage" className="block text-[11px] text-slate-400 mb-1">
                  Fees + Slippage (%)
                </label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.005"
                    min={0}
                    max={0.5}
                    value={exchangeSebiPct}
                    onChange={(e) => setExchangeSebiPct(Number(e.target.value) || 0)}
                    title="Exchange + SEBI + Stamp Duty % per leg"
                    aria-label="Exchange and SEBI fee percent"
                    className="w-1/2 px-2 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100"
                  />
                  <input
                    id="bt-slippage"
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={slippagePct}
                    onChange={(e) => setSlippagePct(Number(e.target.value) || 0)}
                    title="Execution slippage % per leg"
                    className="w-1/2 px-2 py-1.5 text-xs font-mono bg-[#090E1A] border border-slate-700/80 rounded-md text-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={btLoading}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors h-[30px]"
              >
                <Play className="h-3.5 w-3.5" />
                {btLoading ? 'Running...' : 'Run Backtest'}
              </button>
            </div>
          </form>

          {btError && (
            <div className="bg-rose-950/35 border border-rose-500/35 rounded-lg px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{btError}</span>
            </div>
          )}

          {btResult && (
            <>
              {/* Backtest KPI Strip */}
              <section className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Net Strategy Return</div>
                  <div
                    className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
                      btResult.metrics.totalNetReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatSignedPercent(btResult.metrics.totalNetReturnPct)}
                  </div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    Gross {formatSignedPercent(btResult.metrics.totalGrossReturnPct)}
                  </div>
                </div>

                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Trading Cost Drag</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-amber-400">
                    -{btResult.metrics.totalCostDragPct.toFixed(2)}%
                  </div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    {btResult.costs.roundTripTotalPct}% round-trip
                  </div>
                </div>

                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Alpha vs NIFTY 50</div>
                  <div
                    className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
                      (btResult.metrics.alphaVsNiftyPct ?? 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {btResult.metrics.alphaVsNiftyPct !== null
                      ? formatSignedPercent(btResult.metrics.alphaVsNiftyPct)
                      : 'N/A'}
                  </div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    NIFTY{' '}
                    {btResult.metrics.benchmarkReturnPct !== null
                      ? formatSignedPercent(btResult.metrics.benchmarkReturnPct)
                      : 'N/A'}
                  </div>
                </div>

                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Sharpe / Sortino</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {btResult.metrics.sharpeRatio !== null
                      ? btResult.metrics.sharpeRatio.toFixed(2)
                      : '—'}
                    <span className="text-slate-500 text-sm">
                      {' '}
                      / {btResult.metrics.sortinoRatio !== null ? btResult.metrics.sortinoRatio.toFixed(2) : '—'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">6.5% India Rf</div>
                </div>

                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Max Drawdown</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-rose-400">
                    {btResult.metrics.maxDrawdownPct.toFixed(2)}%
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Exposure {btResult.metrics.exposurePct.toFixed(0)}% of sessions
                  </div>
                </div>

                <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-4">
                  <div className="text-[11px] text-slate-400">Win Rate / Trades</div>
                  <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-100">
                    {btResult.metrics.winRatePct !== null
                      ? `${btResult.metrics.winRatePct.toFixed(1)}%`
                      : '—'}
                  </div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    {btResult.metrics.totalTrades} trades · PF{' '}
                    {btResult.metrics.profitFactor !== null
                      ? btResult.metrics.profitFactor.toFixed(2)
                      : '—'}
                  </div>
                </div>
              </section>

              {/* Equity Curve + Drawdown Charts */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <section className="xl:col-span-8 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                        <TrendingUp className="h-4 w-4 text-sky-400" />
                        {btResult.shortSymbol} Equity Curve vs Buy-and-Hold &amp; NIFTY 50
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {btResult.startDate} to {btResult.endDate} ({btResult.tradingSessions}{' '}
                        sessions) · Final Equity {formatInr(btResult.finalEquityInr)}
                      </p>
                    </div>
                  </div>

                  <div className="h-[280px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={btResult.equityCurve}
                        margin={{ top: 8, right: 16, left: 6, bottom: 5 }}
                      >
                        <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                          minTickGap={36}
                        />
                        <YAxis
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                          domain={['auto', 'auto']}
                          tickFormatter={(v) => `₹${(Number(v) / 1000).toFixed(0)}k`}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#090E1A',
                            borderColor: '#334155',
                            borderRadius: '6px',
                            fontSize: '12px',
                          }}
                          formatter={(val, name) => [
                            formatInr(Number(val)),
                            name === 'strategyEquity'
                              ? 'Strategy (Net of Costs)'
                              : name === 'buyHoldEquity'
                                ? `${btResult.shortSymbol} Buy & Hold`
                                : 'NIFTY 50 Benchmark',
                          ]}
                        />
                        <Line
                          type="monotone"
                          dataKey="strategyEquity"
                          stroke="#38BDF8"
                          strokeWidth={2.2}
                          dot={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="buyHoldEquity"
                          stroke="#34D399"
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                          dot={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="benchmarkEquity"
                          stroke="#94A3B8"
                          strokeWidth={1.5}
                          dot={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="xl:col-span-4 bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Underwater Drawdown (%)
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Peak-to-trough equity pullback across simulated sessions
                    </p>
                  </div>

                  <div className="h-[190px] w-full my-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={btResult.equityCurve}
                        margin={{ top: 8, right: 8, left: -10, bottom: 0 }}
                      >
                        <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                          minTickGap={45}
                        />
                        <YAxis
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                          tickFormatter={(v) => `${v}%`}
                        />
                        <ReferenceLine y={0} stroke="#475569" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#090E1A',
                            borderColor: '#334155',
                            borderRadius: '6px',
                            fontSize: '12px',
                          }}
                          formatter={(val) => [`${Number(val).toFixed(2)}%`, 'Drawdown']}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdownPct"
                          stroke="#FB7185"
                          fill="#FB7185"
                          fillOpacity={0.2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>

                  <ul className="space-y-1.5 text-[11.5px] text-slate-400 border-t border-slate-800/80 pt-3">
                    {btResult.strategyRules.map((rule) => (
                      <li key={rule} className="leading-relaxed">
                        • {rule}
                      </li>
                    ))}
                  </ul>
                </section>
              </div>

              {/* Trade-by-Trade Audit Table */}
              <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">
                      Simulated Trade Audit Log ({btResult.trades.length} closed trades)
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Avg Win{' '}
                      {btResult.metrics.avgWinPct !== null
                        ? formatSignedPercent(btResult.metrics.avgWinPct)
                        : '—'}{' '}
                      · Avg Loss{' '}
                      {btResult.metrics.avgLossPct !== null
                        ? formatSignedPercent(btResult.metrics.avgLossPct)
                        : '—'}{' '}
                      · Avg Hold {btResult.metrics.avgHoldingSessions} sessions
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportTradesCsv}
                    disabled={btResult.trades.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#090E1A] border border-slate-700 hover:border-slate-500 disabled:opacity-50 text-slate-200 rounded-md"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Trades CSV
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                        <th className="py-2.5 px-4">#</th>
                        <th className="py-2.5 px-3">Entry / Exit</th>
                        <th className="py-2.5 px-3 text-right">Entry ₹</th>
                        <th className="py-2.5 px-3 text-right">Exit ₹</th>
                        <th className="py-2.5 px-3 text-right">Hold</th>
                        <th className="py-2.5 px-3 text-right">Gross %</th>
                        <th className="py-2.5 px-3 text-right">Cost %</th>
                        <th className="py-2.5 px-3 text-right">Net %</th>
                        <th className="py-2.5 px-4">Entry &amp; Exit Rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 text-xs">
                      {btResult.trades.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-8 px-5 text-center text-slate-400">
                            Zero closed trades triggered for {btResult.shortSymbol} under this
                            strategy ruleset during the evaluated window. Try switching strategy
                            modes or symbols.
                          </td>
                        </tr>
                      ) : (
                        btResult.trades.map((tr) => (
                          <tr key={tr.tradeNo} className="hover:bg-slate-800/35">
                            <td className="py-2.5 px-4 font-mono text-slate-400">{tr.tradeNo}</td>
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-200">
                              {tr.entryDate} → {tr.exitDate}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                              {formatInr(tr.entryPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                              {formatInr(tr.exitPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                              {tr.holdingSessions}d
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                              {formatSignedPercent(tr.grossReturnPct)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-400">
                              -{tr.costPct.toFixed(2)}%
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                tr.netReturnPct > 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {formatSignedPercent(tr.netReturnPct)}
                            </td>
                            <td className="py-2.5 px-4 text-slate-300">
                              <div>{tr.signalReason}</div>
                              <div className="text-[11px] text-slate-500">Exit: {tr.exitReason}</div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="px-5 py-3 border-t border-slate-800/80 text-[11.5px] text-amber-300/90 leading-relaxed">
                  <strong>Research Disclaimer:</strong> {btResult.disclaimer}
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
