import { ArrowLeft, Layers } from 'lucide-react';
import type { NavSectionId } from './Sidebar';

interface RoadmapModuleSpec {
  title: string;
  stage: string;
  endpoint: string;
  summary: string;
  deliverables: string[];
  governanceRule: string;
}

const ROADMAP_SPECS: Record<string, RoadmapModuleSpec> = {
  screener: {
    title: 'AI Stock Screener',
    stage: 'Stage 4',
    endpoint: 'GET /api/v1/recommendations',
    summary:
      'Multi-factor screening across NSE and BSE equities combining statistical indicators (35%), fundamentals (25%), global macro impact (20%), and FinBERT news sentiment (20%).',
    deliverables: [
      'Filter by STRONG BUY, BUY, HOLD, SELL, STRONG SELL, and NO SIGNAL',
      'Separate Long-Term Investing vs Swing Trading screening profiles',
      'Minimum confidence and data freshness filters (stale or conflicting inputs force NO SIGNAL)',
      'Full factor-by-factor evidence breakdown per shortlisted company',
    ],
    governanceRule:
      'Recommendations are never produced from arbitrary score thresholds alone and require verified Python analytics plus data freshness validation.',
  },
  'long-term': {
    title: 'Long-Term Advisor',
    stage: 'Stage 2 & Stage 4',
    endpoint: 'POST /api/v1/advisor/analyse (horizon=long_term)',
    summary:
      'Fundamental research reports evaluating 1-month, 3-month, and 6-month investment theses across growth, profitability, capital efficiency, cash flow, and valuation.',
    deliverables: [
      'Sector-aware ROE, ROCE, Debt-to-Equity, P/E, P/B, and Free Cash Flow diagnostics',
      'Explicit reporting period and disclosure source for every ratio (missing data never zeroed)',
      'Macro exposure and long-term structural risk summary',
      'Gemini API natural-language synthesis strictly grounded in structured Python outputs',
    ],
    governanceRule:
      'The LLM explains structured numerical analysis computed by the backend and never invents financial figures or independent price targets.',
  },
  'swing-trading': {
    title: 'Swing Trading Advisor',
    stage: 'Stage 2 & Stage 4',
    endpoint: 'POST /api/v1/advisor/analyse (horizon=swing)',
    summary:
      'Short-horizon 1-day, 5-day, and 10-day statistical setups built on trend alignment, RSI, MACD, volume expansion, ATR volatility, and historical support/resistance estimates.',
    deliverables: [
      'Data-derived entry zone, stop-loss scenario, and target scenarios clearly labelled as estimates',
      'Risk-to-reward calculation, signal expiry timestamp, and explicit invalidation conditions',
      'Walk-forward validated probability of positive vs negative return distribution',
      'Strict separation from long-term fundamental recommendations',
    ],
    governanceRule:
      'No automated order placement or broker execution is permitted. All setups are educational research estimates.',
  },
  'news-sentiment': {
    title: 'News & Sentiment Engine',
    stage: 'Stage 3',
    endpoint: 'GET /api/v1/news',
    summary:
      'Deduplicated financial news ingestion classified via FinBERT into Positive, Negative, or Neutral sentiment with entity and sector extraction.',
    deliverables: [
      'Classification distinguishing Official Exchange Disclosures, Breaking News, Opinions, and Rumours',
      'Entity extraction mapping articles to NSE/BSE symbols and affected sectors',
      'Deduplication pipeline preventing syndicate echo chambers from skewing sentiment scores',
      'Direct source attribution and publication timestamps',
    ],
    governanceRule:
      'News sentiment is weighted alongside technical, fundamental, and macro context and is never treated as a standalone trading signal.',
  },
  comparison: {
    title: 'Stock Comparison',
    stage: 'Stage 2',
    endpoint: 'GET /api/v1/analysis/{symbol}/fundamental & /technical',
    summary:
      'Side-by-side peer analysis across multiple NSE/BSE equities covering financial health, valuation, profitability, volatility, relative strength, and global exposure.',
    deliverables: [
      'Multi-stock financial matrix (Revenue Growth, Profit Growth, ROE, ROCE, Debt-to-Equity, P/E, P/B)',
      'Normalized historical return comparison and rolling volatility overlay',
      'Beta, correlation, and relative strength against NIFTY 50',
      'Structured strengths and weaknesses report',
    ],
    governanceRule:
      'Peer comparisons normalize reporting periods and flag missing filings transparently.',
  },
  history: {
    title: 'Recommendation History',
    stage: 'Stage 5',
    endpoint: 'GET /api/v1/recommendations/history',
    summary:
      'Immutable PostgreSQL/SQLite audit ledger tracking every past recommendation, timestamp, evidence snapshot, and subsequent realized market performance.',
    deliverables: [
      'Chronological log of all past signals across Long-Term and Swing Trading modes',
      'Realized return tracking at 5D, 10D, 1M, 3M, and 6M post-signal horizons',
      'Comparison against NIFTY 50 buy-and-hold benchmark',
      'Audit inspection of invalidated signals and NO SIGNAL outcomes',
    ],
    governanceRule:
      'Historical records are append-only to prevent survivorship bias or retroactive editing.',
  },
  'model-performance': {
    title: 'Model Performance & Backtesting',
    stage: 'Stage 5',
    endpoint: 'GET /api/v1/models/performance',
    summary:
      'Walk-forward validation telemetry, prediction calibration curves, and transaction-cost-adjusted strategy backtests for Logistic Regression, Random Forest, and XGBoost models.',
    deliverables: [
      'Strict chronological train/test splits with zero future-data leakage',
      'Calibration reliability curves comparing predicted probabilities vs observed win rates',
      'Transaction cost and slippage-adjusted return vs simple benchmark comparison',
      'Model version registry with live degradation alerts',
    ],
    governanceRule:
      'Unvalidated ML forecasts are never surfaced as reliable predictions.',
  },
};

interface StageRoadmapViewProps {
  sectionId: NavSectionId;
  onBackToDashboard: () => void;
  onOpenExplorer: () => void;
}

export function StageRoadmapView({
  sectionId,
  onBackToDashboard,
  onOpenExplorer,
}: StageRoadmapViewProps) {
  const spec = ROADMAP_SPECS[sectionId];

  if (!spec) {
    return null;
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="border-b border-slate-800/80 pb-5">
        <div className="flex items-center gap-2 text-xs font-mono text-sky-400">
          <Layers className="h-4 w-4" />
          <span>Scheduled for {spec.stage}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-slate-400">{spec.endpoint}</span>
        </div>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-50">
          {spec.title}
        </h1>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">{spec.summary}</p>
      </div>

      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Planned Capabilities</h2>
          <ul className="mt-3 space-y-2.5 text-sm text-slate-300 list-disc pl-5">
            {spec.deliverables.map((item) => (
              <li key={item} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-4 border-t border-slate-800/80">
          <h3 className="text-xs font-semibold text-amber-400">Integrity &amp; Governance Policy</h3>
          <p className="mt-1 text-xs text-slate-400 leading-relaxed">{spec.governanceRule}</p>
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Dashboard
          </button>
          <button
            type="button"
            onClick={onOpenExplorer}
            className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Open Stock Explorer
          </button>
        </div>
      </section>
    </div>
  );
}
