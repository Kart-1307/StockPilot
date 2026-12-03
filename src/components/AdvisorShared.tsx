import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  HelpCircle,
  MessageSquare,
  Minus,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../services/api';
import type {
  AdvisorAskResponse,
  AdvisorNarrativeResponse,
  AdvisoryHorizon,
  PillarBreakdown,
  RecommendationSignal,
  StockRecommendationReport,
  WalkForwardMLPrediction,
} from '../types/advisor';
import { formatTimestampIST } from '../utils/formatters';

export function SignalBadge({
  signal,
  large = false,
}: {
  signal: RecommendationSignal;
  large?: boolean;
}) {
  const sizeClass = large ? 'text-sm font-semibold' : 'text-xs font-semibold';
  const iconClass = large ? 'h-4 w-4 shrink-0' : 'h-3.5 w-3.5 shrink-0';

  if (signal === 'STRONG BUY') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-emerald-400 ${sizeClass}`}>
        <ArrowUpRight className={iconClass} />
        STRONG BUY
      </span>
    );
  }
  if (signal === 'BUY') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-emerald-300 ${sizeClass}`}>
        <ArrowUpRight className={iconClass} />
        BUY
      </span>
    );
  }
  if (signal === 'STRONG SELL') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-rose-400 ${sizeClass}`}>
        <ArrowDownRight className={iconClass} />
        STRONG SELL
      </span>
    );
  }
  if (signal === 'SELL') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-rose-300 ${sizeClass}`}>
        <ArrowDownRight className={iconClass} />
        SELL
      </span>
    );
  }
  if (signal === 'NO SIGNAL') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-mono text-amber-400 ${sizeClass}`}>
        <HelpCircle className={iconClass} />
        NO SIGNAL
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-sky-300 ${sizeClass}`}>
      <Minus className={iconClass} />
      HOLD
    </span>
  );
}

export function PillarBarsPanel({ pillars }: { pillars: PillarBreakdown[] }) {
  return (
    <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-slate-100">
          Multi-Factor Pillar Breakdown
        </h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Transparent weighting across statistical, fundamental, global macro, and financial news sentiment evidence
        </p>
      </div>

      <div className="space-y-4">
        {pillars.map((p) => {
          const pct = p.score ?? 0;
          const barColor =
            p.status === 'favorable'
              ? 'bg-emerald-500'
              : p.status === 'unfavorable'
                ? 'bg-rose-500'
                : p.status === 'unavailable'
                  ? 'bg-slate-700'
                  : 'bg-sky-500';

          return (
            <div key={p.key} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <div className="font-medium text-slate-200">
                  {p.label}{' '}
                  <span className="font-mono text-slate-500">({p.weightPct}% weight)</span>
                </div>
                <div className="font-mono tabular-nums text-slate-200">
                  {p.score !== null ? `${p.score} / 100` : 'Unavailable'}
                </div>
              </div>
              <div className="h-2 bg-slate-800/90 rounded-sm overflow-hidden">
                <div
                  className={`h-full ${barColor} transition-all`}
                  style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                />
              </div>
              <p className="text-[11.5px] text-slate-400 leading-relaxed">{p.summary}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function WalkForwardMLPanel({ ml }: { ml: WalkForwardMLPrediction | null }) {
  if (!ml) {
    return (
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Brain className="h-4 w-4 text-sky-400" />
          <span>Walk-Forward ML Probability Diagnostics</span>
        </div>
        <p className="mt-2 text-xs text-amber-400">
          Insufficient adjusted historical trading bars (minimum 160 sessions required) to run chronological expanding-window walk-forward validation. No ML probability fabricated.
        </p>
      </section>
    );
  }

  return (
    <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Brain className="h-4 w-4 text-sky-400" />
            <span>Walk-Forward ML Probability Engine ({ml.horizonDays}D Horizon)</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">{ml.modelArchitecture}</p>
        </div>
        <span
          className={`text-xs font-mono font-medium ${
            ml.validation.calibrationStatus === 'Calibrated'
              ? 'text-emerald-400'
              : ml.validation.calibrationStatus === 'Moderate'
                ? 'text-sky-400'
                : 'text-amber-400'
          }`}
        >
          {ml.validation.calibrationStatus}
        </span>
      </div>

      {/* Top Probability & Validation Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80 border-b border-slate-800/80">
        <div className="p-4">
          <div className="text-[11px] text-slate-400">
            P(Return &gt; +{ml.targetThresholdPct}% in {ml.horizonDays}D)
          </div>
          <div
            className={`mt-1.5 text-2xl font-mono font-semibold tabular-nums ${
              ml.probPositive >= 0.56
                ? 'text-emerald-400'
                : ml.probPositive <= 0.44
                  ? 'text-rose-400'
                  : 'text-slate-100'
            }`}
          >
            {Math.round(ml.probPositive * 100)}%
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            LogReg {Math.round(ml.logisticProbPositive * 100)}% · Boosted {Math.round(ml.ensembleProbPositive * 100)}%
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] text-slate-400">Walk-Forward OOS Accuracy</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">
            {ml.validation.outOfSampleAccuracyPct.toFixed(1)}%
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            Baseline Up Rate: {ml.validation.baselineUpRatePct.toFixed(1)}%
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] text-slate-400">Brier Calibration Score</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-slate-100">
            {ml.validation.brierScore.toFixed(3)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Lower is better (0.25 = coin flip)
          </div>
        </div>

        <div className="p-4">
          <div className="text-[11px] text-slate-400">Analog {ml.horizonDays}D Return (P25–P75)</div>
          <div className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-slate-100">
            {ml.expectedReturnRangePct.p25 > 0 ? '+' : ''}
            {ml.expectedReturnRangePct.p25.toFixed(1)}% to{' '}
            {ml.expectedReturnRangePct.p75 > 0 ? '+' : ''}
            {ml.expectedReturnRangePct.p75.toFixed(1)}%
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            Median: {ml.expectedReturnRangePct.median > 0 ? '+' : ''}
            {ml.expectedReturnRangePct.median.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Feature Drivers & Chronological Folds */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
        <div className="lg:col-span-6 p-5">
          <div className="text-xs font-semibold text-slate-200 mb-3">
            Top Standardized Feature Contributions
          </div>
          <ul className="divide-y divide-slate-800/60 text-xs">
            {ml.topFeatureDrivers.map((d) => (
              <li key={d.feature} className="py-2 flex items-center justify-between gap-2">
                <span className="text-slate-300">{d.feature}</span>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="text-slate-400">{d.valueFormatted}</span>
                  <span
                    className={
                      d.direction === 'bullish'
                        ? 'text-emerald-400'
                        : d.direction === 'bearish'
                          ? 'text-rose-400'
                          : 'text-slate-500'
                    }
                  >
                    {d.weightImpact > 0 ? '+' : ''}
                    {d.weightImpact.toFixed(2)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-6 p-5">
          <div className="text-xs font-semibold text-slate-200 mb-3">
            Chronological Expanding-Window Folds ({ml.horizonDays}D Embargo)
          </div>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-1.5">Fold</th>
                <th className="py-1.5 text-right">Train / Test</th>
                <th className="py-1.5 text-right">OOS Acc</th>
                <th className="py-1.5 text-right">Brier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {ml.validation.foldDetails.map((f) => (
                <tr key={f.fold}>
                  <td className="py-1.5 text-slate-300">Fold {f.fold}</td>
                  <td className="py-1.5 text-right text-slate-400">
                    {f.trainSamples} / {f.testSamples}
                  </td>
                  <td className="py-1.5 text-right text-slate-200">{f.accuracyPct.toFixed(1)}%</td>
                  <td className="py-1.5 text-right text-slate-300">{f.brierScore.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="px-5 py-3 border-t border-slate-800/80 bg-[#0A101E] text-[11.5px] text-slate-400">
        {ml.qualityGateNote}
      </div>
    </section>
  );
}

export function EvidenceAndRisksPanel({ report }: { report: StockRecommendationReport }) {
  return (
    <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-100">
          Structured Evidence &amp; Risk Audit
        </h2>
        {report.conflictDetected && (
          <span className="inline-flex items-center gap-1.5 text-xs text-amber-400 font-medium">
            <AlertTriangle className="h-3.5 w-3.5" />
            Cross-Pillar Conflict Flagged
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80 text-xs">
        <div className="p-5 space-y-2.5">
          <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Supporting Evidence</span>
          </div>
          <ul className="space-y-2 text-slate-300 leading-relaxed list-disc pl-4">
            {report.supportingEvidence.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="p-5 space-y-2.5">
          <div className="flex items-center gap-1.5 font-semibold text-rose-400">
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Counter-Evidence &amp; Risks</span>
          </div>
          <ul className="space-y-2 text-slate-300 leading-relaxed list-disc pl-4">
            {report.riskFactors.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="p-5 space-y-2.5">
          <div className="flex items-center gap-1.5 font-semibold text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Invalidation Conditions</span>
          </div>
          <ul className="space-y-2 text-slate-300 leading-relaxed list-disc pl-4">
            {report.invalidationConditions.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function GeminiNarrativeAndQAPanel({
  symbol,
  horizon,
  companyName,
}: {
  symbol: string;
  horizon: AdvisoryHorizon;
  companyName: string;
}) {
  const [narrative, setNarrative] = useState<AdvisorNarrativeResponse | null>(null);
  const [narrativeLoading, setNarrativeLoading] = useState(false);
  const [narrativeError, setNarrativeError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<AdvisorAskResponse[]>([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);

  const handleGenerateReport = async () => {
    setNarrativeLoading(true);
    setNarrativeError(null);
    try {
      const res = await api.generateAdvisorNarrative(symbol, horizon);
      setNarrative(res);
    } catch (err) {
      setNarrativeError(
        err instanceof Error ? err.message : 'Unable to generate AI research narrative.'
      );
    } finally {
      setNarrativeLoading(false);
    }
  };

  const handleAskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 4) return;
    setQaLoading(true);
    setQaError(null);
    try {
      const res = await api.askStockAdvisor(symbol, horizon, trimmed);
      setQaHistory((prev) => [res, ...prev.slice(0, 4)]);
      setQuestion('');
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Unable to answer research question.');
    } finally {
      setQaLoading(false);
    }
  };

  const suggestedQuestions =
    horizon === 'long_term'
      ? [
          `Why is ${symbol.replace('.NS', '')} rated at its current long-term score?`,
          'How do current global macro indicators affect this stock?',
          'What are the biggest fundamental risks to monitor?',
        ]
      : [
          'What invalidates this swing setup?',
          'How reliable is the 5-day walk-forward ML probability?',
          'Does current volume and RSI support a swing entry?',
        ];

  return (
    <div className="space-y-6">
      {/* On-Demand Natural Language Research Report */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Explainable AI Research Report (Gemini Synthesis)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Translates verified statistical, fundamental, macro, news, and walk-forward ML outputs into plain institutional English — zero fabricated figures.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleGenerateReport()}
            disabled={narrativeLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className={`h-3.5 w-3.5 ${narrativeLoading ? 'animate-spin' : ''}`} />
            {narrativeLoading ? 'Synthesizing Report...' : 'Generate AI Research Report'}
          </button>
        </div>

        {narrativeError && (
          <div className="flex items-start gap-2 text-xs text-rose-400 pt-2 border-t border-slate-800/80">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{narrativeError}</span>
          </div>
        )}

        {narrative && narrative.symbol === symbol && narrative.horizon === horizon && (
          <div className="pt-4 border-t border-slate-800/80 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-sky-400">Model: {narrative.model}</span>
              <span className="font-mono text-slate-500">
                Generated {formatTimestampIST(narrative.generatedAt)}
              </span>
            </div>

            <p className="text-sm text-slate-100 leading-relaxed">{narrative.executiveVerdict}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
              <div className="space-y-1.5">
                <div className="font-semibold text-emerald-400">Bull Case (Evidence-Backed)</div>
                <ul className="space-y-1.5 text-slate-300 list-disc pl-4 leading-relaxed">
                  {narrative.bullCase.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1.5">
                <div className="font-semibold text-rose-400">Bear Case &amp; Watchouts</div>
                <ul className="space-y-1.5 text-slate-300 list-disc pl-4 leading-relaxed">
                  {narrative.bearCase.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-3 border-t border-slate-800/70">
              <div>
                <div className="font-semibold text-slate-200 mb-1">Macro &amp; Sentiment Context</div>
                <p className="text-slate-300 leading-relaxed">{narrative.macroAndSentimentSynthesis}</p>
              </div>
              <div>
                <div className="font-semibold text-slate-200 mb-1">Research Monitoring Plan</div>
                <p className="text-slate-300 leading-relaxed">{narrative.horizonActionPlan}</p>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 font-mono pt-2 border-t border-slate-800/70">
              {narrative.evidenceBasis}
            </div>
          </div>
        )}
      </section>

      {/* Evidence-Grounded Interactive Research Q&A */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <MessageSquare className="h-4 w-4 text-sky-400" />
            <span>Ask StockPilot AI About {companyName}</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Answers are strictly grounded in the computed metrics, walk-forward ML diagnostics, and macro/news context for {symbol}.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {suggestedQuestions.map((sq) => (
            <button
              key={sq}
              type="button"
              onClick={() => setQuestion(sq)}
              className="px-2.5 py-1 text-[11.5px] bg-[#090E1A] hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-md transition-colors text-left"
            >
              {sq}
            </button>
          ))}
        </div>

        <form onSubmit={(e) => void handleAskSubmit(e)} className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={400}
            placeholder={`Ask an evidence-backed research question about ${symbol.replace('.NS', '')}...`}
            className="flex-1 px-3.5 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
          <button
            type="submit"
            disabled={qaLoading || question.trim().length < 4}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 border border-slate-700 rounded-md transition-colors shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            {qaLoading ? 'Analyzing...' : 'Ask'}
          </button>
        </form>

        {qaError && (
          <div className="text-xs text-rose-400 flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{qaError}</span>
          </div>
        )}

        {qaHistory.filter((item) => item.symbol === symbol).length > 0 && (
          <div className="divide-y divide-slate-800/70 pt-2 border-t border-slate-800/70">
            {qaHistory
              .filter((item) => item.symbol === symbol)
              .map((item, idx) => (
                <div key={idx} className="py-3.5 first:pt-1 space-y-2 text-xs">
                  <div className="font-medium text-sky-300">Q: {item.question}</div>
                  <p className="text-slate-200 leading-relaxed">{item.answer}</p>
                  {item.evidenceCitations.length > 0 && (
                    <div className="text-[11px] font-mono text-slate-400">
                      Citations: {item.evidenceCitations.join(' · ')}
                    </div>
                  )}
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
