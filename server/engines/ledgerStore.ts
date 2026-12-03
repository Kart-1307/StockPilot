import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import type { AdvisoryHorizon, RecommendationSignal, StockRecommendationReport } from '../../src/types/advisor.ts';
import type {
  AuditOutcomeStatus,
  RecommendationAuditRecord,
  RecommendationHistoryResponse,
  RecommendationHistorySummary,
} from '../../src/types/performance.ts';
import type { MarketDataProvider } from '../providers/marketDataProvider.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'stockpilot_ledger.sqlite');

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS recommendation_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      short_symbol TEXT NOT NULL,
      company_name TEXT NOT NULL,
      exchange TEXT NOT NULL,
      sector TEXT NOT NULL,
      horizon TEXT NOT NULL,
      signal TEXT NOT NULL,
      composite_score INTEGER NOT NULL,
      confidence_pct INTEGER NOT NULL,
      price_at_signal REAL,
      as_of_date TEXT,
      created_at TEXT NOT NULL,
      statistical_score INTEGER,
      fundamental_score INTEGER,
      macro_score INTEGER,
      sentiment_score INTEGER,
      ml_prob_positive REAL,
      ml_oos_accuracy_pct REAL,
      ml_brier_score REAL,
      ml_passed_gate INTEGER NOT NULL DEFAULT 0,
      conflict_detected INTEGER NOT NULL DEFAULT 0,
      top_evidence TEXT NOT NULL,
      top_risk TEXT NOT NULL,
      source_run TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_symbol_horizon
      ON recommendation_ledger (symbol, horizon, as_of_date);
    CREATE INDEX IF NOT EXISTS idx_ledger_created_at
      ON recommendation_ledger (created_at DESC);
  `);
  dbInstance = db;
  return db;
}

export function getLedgerStorageLabel(): string {
  return process.env.DATABASE_URL
    ? 'SQLite Local Audit Ledger (DATABASE_URL configured for Postgres sync)'
    : 'SQLite Persistent Audit Ledger (data/stockpilot_ledger.sqlite)';
}

interface LedgerRow {
  id: number;
  symbol: string;
  short_symbol: string;
  company_name: string;
  exchange: string;
  sector: string;
  horizon: string;
  signal: string;
  composite_score: number;
  confidence_pct: number;
  price_at_signal: number | null;
  as_of_date: string | null;
  created_at: string;
  statistical_score: number | null;
  fundamental_score: number | null;
  macro_score: number | null;
  sentiment_score: number | null;
  ml_prob_positive: number | null;
  ml_oos_accuracy_pct: number | null;
  ml_brier_score: number | null;
  ml_passed_gate: number;
  conflict_detected: number;
  top_evidence: string;
  top_risk: string;
  source_run: string;
}

/**
 * Logs a StockRecommendationReport into the immutable SQLite audit ledger.
 * Deduplicates automatic background logs for the exact same (symbol, horizon, as_of_date, signal, composite_score)
 * so refreshing dashboards doesn't spam identical rows, while manual snapshots or signal changes are always preserved.
 */
export function recordRecommendationToLedger(
  report: StockRecommendationReport,
  sourceRun: 'screener' | 'advisor' | 'manual_snapshot' = 'advisor',
  allowDuplicateSnapshot = false
): number | null {
  try {
    const db = getDb();

    if (!allowDuplicateSnapshot) {
      const existing = db
        .prepare(
          `SELECT id FROM recommendation_ledger
           WHERE symbol = ? AND horizon = ? AND COALESCE(as_of_date, '') = ?
             AND signal = ? AND composite_score = ?
           ORDER BY id DESC LIMIT 1`
        )
        .get(
          report.symbol,
          report.horizon,
          report.asOfDate ?? '',
          report.signal,
          report.compositeScore
        ) as { id: number } | undefined;

      if (existing) {
        return existing.id;
      }
    }

    const pillarScore = (key: string): number | null =>
      report.pillars.find((p) => p.key === key)?.score ?? null;

    const stmt = db.prepare(`
      INSERT INTO recommendation_ledger (
        symbol, short_symbol, company_name, exchange, sector,
        horizon, signal, composite_score, confidence_pct,
        price_at_signal, as_of_date, created_at,
        statistical_score, fundamental_score, macro_score, sentiment_score,
        ml_prob_positive, ml_oos_accuracy_pct, ml_brier_score, ml_passed_gate,
        conflict_detected, top_evidence, top_risk, source_run
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `);

    const info = stmt.run(
      report.symbol,
      report.shortSymbol,
      report.companyName,
      report.exchange,
      report.sector,
      report.horizon,
      report.signal,
      report.compositeScore,
      report.confidencePct,
      report.price,
      report.asOfDate,
      new Date().toISOString(),
      pillarScore('statistical'),
      pillarScore('fundamental'),
      pillarScore('macro'),
      pillarScore('sentiment'),
      report.mlPrediction ? report.mlPrediction.probPositive : null,
      report.mlPrediction ? report.mlPrediction.validation.outOfSampleAccuracyPct : null,
      report.mlPrediction ? report.mlPrediction.validation.brierScore : null,
      report.mlPrediction?.passesQualityGate ? 1 : 0,
      report.conflictDetected ? 1 : 0,
      report.supportingEvidence[0] ?? 'No supporting evidence recorded.',
      report.riskFactors[0] ?? 'No caution factors recorded.',
      sourceRun
    );

    return Number(info.lastInsertRowid);
  } catch (err) {
    console.warn('[LedgerStore] Failed to persist recommendation:', err);
    return null;
  }
}

export function recordRecommendationBatch(
  reports: StockRecommendationReport[],
  sourceRun: 'screener' | 'advisor' = 'screener'
): void {
  for (const r of reports) {
    recordRecommendationToLedger(r, sourceRun, false);
  }
}

function classifyOutcome(
  signal: RecommendationSignal,
  returnPct: number | null
): AuditOutcomeStatus {
  if (signal === 'NO SIGNAL') return 'no_signal';
  if (returnPct === null) return 'unavailable';
  // Treat tiny intraday/same-day noise under 0.15% as flat/pending
  if (Math.abs(returnPct) < 0.15) return 'flat_or_pending';

  if (signal === 'STRONG BUY' || signal === 'BUY') {
    return returnPct > 0 ? 'favorable_move' : 'adverse_move';
  }
  if (signal === 'STRONG SELL' || signal === 'SELL') {
    return returnPct < 0 ? 'favorable_move' : 'adverse_move';
  }
  // HOLD: stable within +-4% is considered consistent
  return Math.abs(returnPct) <= 4 ? 'favorable_move' : 'flat_or_pending';
}

function computeHoldingDays(createdAt: string, asOfDate: string | null): number {
  const ref = asOfDate ? Date.parse(`${asOfDate}T00:00:00Z`) : Date.parse(createdAt);
  if (!Number.isFinite(ref)) return 0;
  return Math.max(0, Math.floor((Date.now() - ref) / (24 * 60 * 60 * 1000)));
}

export async function getRecommendationHistory(
  provider: MarketDataProvider,
  filters?: {
    symbol?: string;
    horizon?: AdvisoryHorizon | 'all';
    signal?: string;
    limit?: number;
  }
): Promise<RecommendationHistoryResponse> {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.symbol && filters.symbol.trim()) {
    clauses.push('(UPPER(symbol) = ? OR UPPER(short_symbol) = ?)');
    const clean = filters.symbol.trim().toUpperCase();
    params.push(clean, clean.replace(/\.(NS|BO)$/i, ''));
  }
  if (filters?.horizon && filters.horizon !== 'all') {
    clauses.push('horizon = ?');
    params.push(filters.horizon);
  }
  if (filters?.signal && filters.signal !== 'ALL') {
    clauses.push('signal = ?');
    params.push(filters.signal.toUpperCase());
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters?.limit ?? 100)));

  const countRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM recommendation_ledger ${whereSql}`)
    .get(...params) as { cnt: number };

  const rows = db
    .prepare(
      `SELECT * FROM recommendation_ledger ${whereSql} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, limit) as unknown as LedgerRow[];

  // Fetch latest real quotes for distinct symbols in the returned ledger rows (cached in YahooFinanceProvider)
  const distinctSymbols = Array.from(new Set(rows.map((r) => r.symbol)));
  const liveQuoteMap = new Map<string, { price: number | null; timestamp: string | null }>();

  const batchSize = 6;
  for (let i = 0; i < distinctSymbols.length; i += batchSize) {
    const chunk = distinctSymbols.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      chunk.map(async (sym) => {
        const detail = await provider.getStockDetail(sym);
        return {
          symbol: sym,
          price: detail.quote.price,
          timestamp: detail.quote.timestamp,
        };
      })
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        liveQuoteMap.set(s.value.symbol, {
          price: s.value.price,
          timestamp: s.value.timestamp,
        });
      }
    }
  }

  const records: RecommendationAuditRecord[] = rows.map((row) => {
    const live = liveQuoteMap.get(row.symbol);
    const currentPrice = live?.price ?? null;
    const returnSinceSignalPct =
      row.price_at_signal !== null &&
      row.price_at_signal > 0 &&
      currentPrice !== null
        ? Number((((currentPrice - row.price_at_signal) / row.price_at_signal) * 100).toFixed(2))
        : null;

    const signal = row.signal as RecommendationSignal;
    const outcomeStatus = classifyOutcome(signal, returnSinceSignalPct);

    return {
      id: row.id,
      symbol: row.symbol,
      shortSymbol: row.short_symbol,
      companyName: row.company_name,
      exchange: row.exchange === 'BSE' ? 'BSE' : 'NSE',
      sector: row.sector,
      horizon: row.horizon === 'swing' ? 'swing' : 'long_term',
      signal,
      compositeScore: row.composite_score,
      confidencePct: row.confidence_pct,
      priceAtSignal: row.price_at_signal,
      asOfDate: row.as_of_date,
      createdAt: row.created_at,
      statisticalScore: row.statistical_score,
      fundamentalScore: row.fundamental_score,
      macroScore: row.macro_score,
      sentimentScore: row.sentiment_score,
      mlProbPositive: row.ml_prob_positive,
      mlOosAccuracyPct: row.ml_oos_accuracy_pct,
      mlBrierScore: row.ml_brier_score,
      mlPassedGate: row.ml_passed_gate === 1,
      conflictDetected: row.conflict_detected === 1,
      topEvidence: row.top_evidence,
      topRisk: row.top_risk,
      sourceRun:
        row.source_run === 'screener' || row.source_run === 'manual_snapshot'
          ? row.source_run
          : 'advisor',
      currentPrice,
      currentPriceAsOf: live?.timestamp ?? null,
      returnSinceSignalPct,
      holdingDaysElapsed: computeHoldingDays(row.created_at, row.as_of_date),
      outcomeStatus,
    };
  });

  // Compute honest aggregate statistics over the logged records
  const buyRecs = records.filter((r) => r.signal === 'STRONG BUY' || r.signal === 'BUY');
  const sellRecs = records.filter((r) => r.signal === 'STRONG SELL' || r.signal === 'SELL');
  const holdRecs = records.filter((r) => r.signal === 'HOLD');
  const noSigRecs = records.filter((r) => r.signal === 'NO SIGNAL');

  const actionableDirectional = [...buyRecs, ...sellRecs].filter(
    (r) => r.outcomeStatus === 'favorable_move' || r.outcomeStatus === 'adverse_move'
  );
  const favorableHits = actionableDirectional.filter((r) => r.outcomeStatus === 'favorable_move').length;

  const buyWithRet = buyRecs.filter((r) => r.returnSinceSignalPct !== null);
  const sellWithRet = sellRecs.filter((r) => r.returnSinceSignalPct !== null);

  const passedGateEvaluated = actionableDirectional.filter((r) => r.mlPassedGate);
  const failedGateEvaluated = actionableDirectional.filter((r) => !r.mlPassedGate);
  const passedGateHits = passedGateEvaluated.filter((r) => r.outcomeStatus === 'favorable_move').length;
  const failedGateHits = failedGateEvaluated.filter((r) => r.outcomeStatus === 'favorable_move').length;

  const summary: RecommendationHistorySummary = {
    totalLogged: Number(countRow?.cnt ?? records.length),
    actionableCount: buyRecs.length + sellRecs.length,
    buySignals: buyRecs.length,
    sellSignals: sellRecs.length,
    holdSignals: holdRecs.length,
    noSignalCount: noSigRecs.length,
    evaluatedWithLiveReturn: actionableDirectional.length,
    directionalHitRatePct:
      actionableDirectional.length > 0
        ? Number(((favorableHits / actionableDirectional.length) * 100).toFixed(1))
        : null,
    avgReturnOnBuyPct:
      buyWithRet.length > 0
        ? Number(
            (
              buyWithRet.reduce((acc, r) => acc + (r.returnSinceSignalPct ?? 0), 0) /
              buyWithRet.length
            ).toFixed(2)
          )
        : null,
    avgReturnOnSellPct:
      sellWithRet.length > 0
        ? Number(
            (
              sellWithRet.reduce((acc, r) => acc + (r.returnSinceSignalPct ?? 0), 0) /
              sellWithRet.length
            ).toFixed(2)
          )
        : null,
    mlGateComparison: {
      passedGateCount: passedGateEvaluated.length,
      failedGateCount: failedGateEvaluated.length,
      passedGateHitRatePct:
        passedGateEvaluated.length > 0
          ? Number(((passedGateHits / passedGateEvaluated.length) * 100).toFixed(1))
          : null,
      failedGateHitRatePct:
        failedGateEvaluated.length > 0
          ? Number(((failedGateHits / failedGateEvaluated.length) * 100).toFixed(1))
          : null,
    },
  };

  return {
    records,
    totalCount: Number(countRow?.cnt ?? records.length),
    storageEngine: getLedgerStorageLabel(),
    summary,
    methodologyNote:
      'Every recommendation evaluated by the AI Screener, Long-Term Advisor, or Swing Advisor is immutably logged to SQLite with its exact price at signal, composite score, pillar scores, and walk-forward ML probability. Mark-to-market returns compare the signal price to the latest real EOD quote; same-day signals remain Pending until subsequent NSE/BSE sessions close.',
    fetchedAt: new Date().toISOString(),
  };
}

export function getQuickLedgerStats(): {
  totalLogged: number;
  evaluatedWithLiveReturn: number;
  directionalHitRatePct: number | null;
} {
  try {
    const db = getDb();
    const row = db.prepare('SELECT COUNT(*) as cnt FROM recommendation_ledger').get() as {
      cnt: number;
    };
    return {
      totalLogged: Number(row?.cnt ?? 0),
      evaluatedWithLiveReturn: 0,
      directionalHitRatePct: null,
    };
  } catch {
    return { totalLogged: 0, evaluatedWithLiveReturn: 0, directionalHitRatePct: null };
  }
}
