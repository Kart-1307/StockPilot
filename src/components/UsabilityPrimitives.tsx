import { HelpCircle, Keyboard, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

const METRIC_GLOSSARY: Record<string, { title: string; summary: string }> = {
  brierSkillScore: {
    title: 'Brier Skill Score (BSS)',
    summary:
      'Compares ML probability calibration against guessing the base historical rate. Values > 0 indicate genuine out-of-sample skill; <= 0 triggers automatic ML muting.',
  },
  rocAuc: {
    title: 'Out-of-Sample ROC-AUC',
    summary:
      'Measures ranking separation between positive and lagging outcomes (0.50 = coin flip, >= 0.53 required to pass StockPilot quality gate).',
  },
  piotroskiFScore: {
    title: 'Piotroski F-Score (0–9)',
    summary:
      'Multi-signal accounting quality check across profitability, cash-flow coverage, leverage discipline, and year-over-year operating progression.',
  },
  sortino: {
    title: 'Sortino Ratio (India 6.5% Rf)',
    summary:
      'Excess annualised CAGR divided solely by downside volatility, avoiding penalizing upside breakouts.',
  },
  pureMacro: {
    title: 'Decoupled Pure Macro Pillar',
    summary:
      'Measures Brent crude, USD/INR, US 10Y yields, NASDAQ, and VIX transmission independently of financial news headlines so sentiment is never double-counted.',
  },
  forecastCone: {
    title: 'Forward Analog Forecast Cone (+5D / +20D)',
    summary:
      'Projects the Walk-Forward ML analog median and P25–P75 empirical uncertainty range over upcoming trading days. Uses statistical drift when the ML skill gate fails.',
  },
};

export function MetricInfoTip({
  term,
  label,
}: {
  term: keyof typeof METRIC_GLOSSARY;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const entry = METRIC_GLOSSARY[term];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!entry) return null;

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        aria-label={label ?? `Explain ${entry.title}`}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="inline-flex items-center justify-center p-0.5 ml-1 text-slate-400 hover:text-sky-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 rounded-md border border-slate-700 bg-[#0A101E] p-2.5 text-[11px] leading-relaxed text-slate-200 shadow-xl z-50 text-left font-normal"
        >
          <span className="block font-semibold text-sky-300 mb-0.5">{entry.title}</span>
          <span>{entry.summary}</span>
        </span>
      )}
    </span>
  );
}

export function ErrorStateCard({
  title,
  detail,
  hint,
  onRetry,
  retryLabel = 'Retry Request',
}: {
  title: string;
  detail: string;
  hint?: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="bg-rose-950/35 border border-rose-500/40 rounded-lg p-5 text-xs text-rose-100 space-y-2"
    >
      <div className="flex items-start gap-2.5">
        <TriangleAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
        <div className="space-y-1 min-w-0">
          <div className="font-semibold text-sm text-rose-200">{title}</div>
          <p className="text-rose-100/90 leading-relaxed">{detail}</p>
          {hint && <p className="text-slate-300 text-[11px]">{hint}</p>}
        </div>
      </div>
      {onRetry && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium border border-slate-700 transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {retryLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function HelpShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg border border-slate-700 bg-[#0D1526] p-5 shadow-2xl space-y-4 text-xs text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-sky-400" />
            <h2 id="help-modal-title" className="text-sm font-semibold text-slate-50">
              Keyboard Shortcuts &amp; Research Guide
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide modal"
            className="p-1 text-slate-400 hover:text-slate-100 rounded"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="font-semibold text-slate-300 uppercase tracking-wider text-[11px]">
            Keyboard Accelerators (Shneiderman &amp; WCAG)
          </div>
          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="bg-[#090E1A] border border-slate-800 rounded px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-300">Quick Symbol Search</span>
              <kbd className="text-sky-300">/ or Ctrl+K</kbd>
            </div>
            <div className="bg-[#090E1A] border border-slate-800 rounded px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-300">Navigate Suggestions</span>
              <kbd className="text-sky-300">↑ / ↓ / Enter</kbd>
            </div>
            <div className="bg-[#090E1A] border border-slate-800 rounded px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-300">Switch Timeframe (Explorer)</span>
              <kbd className="text-sky-300">1 – 7</kbd>
            </div>
            <div className="bg-[#090E1A] border border-slate-800 rounded px-2.5 py-1.5 flex justify-between">
              <span className="text-slate-300">Dismiss Menus / Modals</span>
              <kbd className="text-sky-300">Esc</kbd>
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-3">
          <div className="font-semibold text-slate-300 uppercase tracking-wider text-[11px]">
            Engine Principles
          </div>
          <ul className="space-y-1.5 text-slate-300 leading-relaxed list-disc pl-4">
            <li>
              <strong>4 Decoupled Pillars:</strong> Statistical/Technical, Sector-Aware Fundamentals,
              Pure Global Macro, and 48h Time-Decayed News Sentiment.
            </li>
            <li>
              <strong>ML Quality Gate:</strong> Walk-forward ML blends into signals only when out-of-sample{' '}
              <code>BSS &gt; 0</code> and <code>ROC-AUC &gt;= 0.53</code>.
            </li>
            <li>
              <strong>Forward Forecast Cone:</strong> Dashed median + dotted P25–P75 bounds represent empirical
              scenario envelopes, never guaranteed execution prices.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
