import type {
  ExcelAnalyzedStock,
  ExcelAnalyzeSummary,
  ExcelParameterDefinition,
  ExcelParameterKey,
  ExcelPillarBreakdown,
  ExcelPillarKey,
  ExcelPillarWeights,
  ExcelRecommendationSignal,
  ExcelStrategyPreset,
} from '../types/excel.ts';
import { classifyByIntervals, computeEvidenceQuality, type IntervalRule } from './excelMath.ts';

export const EVIDENCE_QUALITY_DISCLAIMER =
  'Measures spreadsheet data completeness, metric independence, timestamp freshness, consistency, and cross-pillar agreement — NOT the probability of future price appreciation.';

export const EXCEL_PILLAR_META: Array<{
  key: ExcelPillarKey;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    key: 'fundamentalValue',
    label: 'Fundamental Value & Yield',
    shortLabel: 'Fundamental Value',
    description: 'Industry-aware P/E, P/B, Implied ROE / Earnings Yield, Dividend Yield, Proposed Div',
  },
  {
    key: 'financialQuality',
    label: 'Financial Quality & Risk',
    shortLabel: 'Financial Quality',
    description: 'Gross Margin, QPAT Margin, Current Ratio, Composite Beta, Depreciation & Effective Tax',
  },
  {
    key: 'shareholding',
    label: 'Shareholding Trend (QoQ)',
    shortLabel: 'Shareholding Trend',
    description: 'Quarterly FII/DII/Promoter changes when present (static ownership is descriptive only)',
  },
  {
    key: 'priceAndPivots',
    label: 'Price Action, Pivots & 52W',
    shortLabel: 'Price & Pivots',
    description: 'OHLC Candle Strength, Price vs WTAVG, 52W Range Position, Pivot S1–R1, Intraday Rank',
  },
  {
    key: 'orderBookLiquidity',
    label: 'Liquidity & Snapshot Order Book',
    shortLabel: 'Liquidity & Book',
    description: 'Traded Turnover (TTV), Volume (TTQ), LTQ & dampened single-snapshot TBQ/TSQ imbalance',
  },
];

/**
 * Separated default weights:
 * - Long-Term sets Order Book to 0% so transient intraday order-book snapshots never drive long-term ratings.
 * - Swing reduces Order Book to 15% (prioritizing liquidity & price/pivot structure over snapshot TBQ/TSQ).
 */
export const EXCEL_PRESET_WEIGHTS: Record<ExcelStrategyPreset, ExcelPillarWeights> = {
  long_term: {
    fundamentalValue: 45,
    financialQuality: 35,
    shareholding: 5,
    priceAndPivots: 15,
    orderBookLiquidity: 0,
  },
  swing: {
    fundamentalValue: 15,
    financialQuality: 15,
    shareholding: 10,
    priceAndPivots: 45,
    orderBookLiquidity: 15,
  },
};

export const COMPOSITE_SIGNAL_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 33, score: 1, label: 'STRONG SELL' },
  { min: 33, max: 46, score: 2, label: 'SELL' },
  { min: 46, max: 61, score: 3, label: 'HOLD' },
  { min: 61, max: 74, score: 4, label: 'BUY' },
  { min: 74, max: null, score: 5, label: 'STRONG BUY' },
];

export const EXCEL_39_PARAMETERS: ExcelParameterDefinition[] = [
  // Default View (8)
  { key: 'TTQ', label: 'Total Traded Qty', viewGroup: 'Default View', pillar: 'orderBookLiquidity', description: 'Session volume participation' },
  { key: 'OPEN', label: 'Open Price', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Opening traded price (feeds OHLC candle strength)' },
  { key: 'TTV', label: 'Total Traded Value', viewGroup: 'Default View', pillar: 'orderBookLiquidity', description: 'Session traded turnover liquidity' },
  { key: 'PRECLS', label: 'Previous Close', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Prior session closing price' },
  { key: 'HIGH', label: 'Day High', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Session high price (feeds OHLC candle strength)' },
  { key: 'LOW', label: 'Day Low', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Session low price (feeds OHLC candle strength)' },
  { key: 'WTAVG', label: 'Weighted Avg (VWAP)', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Volume-weighted average traded price' },
  { key: 'T+1', label: 'Settlement Cycle (T+1)', viewGroup: 'Default View', pillar: 'priceAndPivots', description: 'Settlement / surveillance segment indicator' },

  // Financials View (10)
  { key: 'GROSSPROFIT', label: 'Gross Profit', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Gross operating profit (Gross Margin % with Sales)' },
  { key: 'SALES', label: 'Sales / Revenue', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Top-line revenue denominator for margin & depreciation ratios' },
  { key: 'NIFTYWEIGHTAGE', label: 'Nifty Weightage', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Index constituent metadata (separated from fundamental quality)' },
  { key: 'DEPRECIATION', label: 'Depreciation', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Capital asset depreciation intensity (% of Sales)' },
  { key: 'CURRRATIO', label: 'Current Ratio', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Short-term balance-sheet liquidity ratio (non-BFSI)' },
  { key: 'QPAT', label: 'Quarterly PAT', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Quarterly Profit After Tax (PAT Margin % with Sales)' },
  { key: 'BETA12', label: '12M Beta', viewGroup: 'Financials View', pillar: 'financialQuality', description: '12-month systematic beta (feeds composite beta)' },
  { key: 'BETA6', label: '6M Beta', viewGroup: 'Financials View', pillar: 'financialQuality', description: '6-month systematic beta (feeds composite beta)' },
  { key: 'TAXCHARGES', label: 'Tax Charges', viewGroup: 'Financials View', pillar: 'financialQuality', description: 'Corporate tax expense (Effective Tax Rate %)' },
  { key: 'BETA3', label: '3M Beta', viewGroup: 'Financials View', pillar: 'financialQuality', description: '3-month short-term beta (feeds composite beta)' },

  // Historical View (3)
  { key: '52WKLOW', label: '52-Week Low', viewGroup: 'Historical View', pillar: 'priceAndPivots', description: '52-week lowest price (paired with 52WKHIGH)' },
  { key: '52WKHIGH', label: '52-Week High', viewGroup: 'Historical View', pillar: 'priceAndPivots', description: '52-week highest price (single 52W Position metric)' },
  { key: 'INTRADAYRANK', label: 'Intraday Rank', viewGroup: 'Historical View', pillar: 'priceAndPivots', description: 'Broker intraday activity rank' },

  // Share Holding Pattern View (5)
  { key: 'INDIAN%AGE', label: 'Indian % Holding', viewGroup: 'Share Holding Pattern View', pillar: 'shareholding', description: 'Descriptive domestic/promoter ownership %' },
  { key: 'OTHER%AGE', label: 'Other % Holding', viewGroup: 'Share Holding Pattern View', pillar: 'shareholding', description: 'Descriptive public / non-institutional float %' },
  { key: 'FII%AGE', label: 'FII % Holding', viewGroup: 'Share Holding Pattern View', pillar: 'shareholding', description: 'Descriptive FII stake % (use FII_CHG for QoQ trend)' },
  { key: 'FOREIGN%AGE', label: 'Foreign % Holding', viewGroup: 'Share Holding Pattern View', pillar: 'shareholding', description: 'Descriptive total foreign ownership %' },
  { key: 'DII%AGE', label: 'DII % Holding', viewGroup: 'Share Holding Pattern View', pillar: 'shareholding', description: 'Descriptive DII stake % (use DII_CHG for QoQ trend)' },

  // Fundamental View (13)
  { key: 'FACEVALUE', label: 'Face Value', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Nominal share face value (reference only)' },
  { key: 'BV', label: 'Book Value', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Book value per share (P/B & Implied ROE)' },
  { key: 'PROPOSEDDIV.', label: 'Proposed Dividend', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Proposed dividend distribution' },
  { key: 'S1-R1', label: 'Pivot S1–R1', viewGroup: 'Fundamental View', pillar: 'priceAndPivots', description: 'Primary support & resistance pivot band' },
  { key: 'MKTCAP', label: 'Market Cap', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Size classification & peer grouping metadata (not quality)' },
  { key: 'LTQ', label: 'Last Traded Qty', viewGroup: 'Fundamental View', pillar: 'orderBookLiquidity', description: 'Most recent trade lot size' },
  { key: 'S3-R3', label: 'Pivot S3–R3', viewGroup: 'Fundamental View', pillar: 'priceAndPivots', description: 'Outer pivot band (context only; not double-counted)' },
  { key: 'TBQ', label: 'Total Buy Qty', viewGroup: 'Fundamental View', pillar: 'orderBookLiquidity', description: 'Pending bids (single dampened Buy Pressure metric with TSQ)' },
  { key: 'S2-R2', label: 'Pivot S2–R2', viewGroup: 'Fundamental View', pillar: 'priceAndPivots', description: 'Secondary pivot band (context only; not double-counted)' },
  { key: 'DIV.YIELD', label: 'Dividend Yield', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Annual dividend yield (%)' },
  { key: 'EPS', label: 'Earnings Per Share', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Evaluated via Implied ROE, Earnings Yield & EPS Growth (not raw ₹)' },
  { key: 'TSQ', label: 'Total Sell Qty', viewGroup: 'Fundamental View', pillar: 'orderBookLiquidity', description: 'Pending offers (paired with TBQ; not double-counted)' },
  { key: 'PE', label: 'P/E Ratio', viewGroup: 'Fundamental View', pillar: 'fundamentalValue', description: 'Industry-aware Price-to-Earnings multiple' },
];

export const EXCEL_PARAM_BY_KEY: Record<ExcelParameterKey, ExcelParameterDefinition> =
  EXCEL_39_PARAMETERS.reduce(
    (acc, item) => {
      acc[item.key] = item;
      return acc;
    },
    {} as Record<ExcelParameterKey, ExcelParameterDefinition>
  );

export function normalizePillarWeights(
  input?: Partial<ExcelPillarWeights>,
  preset: ExcelStrategyPreset = 'long_term'
): ExcelPillarWeights {
  const base = EXCEL_PRESET_WEIGHTS[preset];
  const raw: ExcelPillarWeights = {
    fundamentalValue: Math.max(0, Number(input?.fundamentalValue ?? base.fundamentalValue) || 0),
    financialQuality: Math.max(0, Number(input?.financialQuality ?? base.financialQuality) || 0),
    shareholding: Math.max(0, Number(input?.shareholding ?? base.shareholding) || 0),
    priceAndPivots: Math.max(0, Number(input?.priceAndPivots ?? base.priceAndPivots) || 0),
    orderBookLiquidity: Math.max(0, Number(input?.orderBookLiquidity ?? base.orderBookLiquidity) || 0),
  };

  const total =
    raw.fundamentalValue +
    raw.financialQuality +
    raw.shareholding +
    raw.priceAndPivots +
    raw.orderBookLiquidity;

  if (total <= 0) {
    return { ...base };
  }

  return {
    fundamentalValue: Number(((raw.fundamentalValue / total) * 100).toFixed(1)),
    financialQuality: Number(((raw.financialQuality / total) * 100).toFixed(1)),
    shareholding: Number(((raw.shareholding / total) * 100).toFixed(1)),
    priceAndPivots: Number(((raw.priceAndPivots / total) * 100).toFixed(1)),
    orderBookLiquidity: Number(((raw.orderBookLiquidity / total) * 100).toFixed(1)),
  };
}

export interface TierClassificationInput {
  preset: ExcelStrategyPreset;
  compositeScore: number | null;
  independentMetricsCount: number;
  activePillarCount: number;
  evidenceQualityScore: number;
  hasPillarConflict: boolean;
  consistencyErrorCount: number;
  severeRiskFlags: readonly string[];
  pillars: readonly ExcelPillarBreakdown[];
}

export interface TierClassificationResult {
  signal: ExcelRecommendationSignal;
  uncappedSignal: ExcelRecommendationSignal;
  tierGateNote: string | null;
}

/**
 * Deterministic, strictly non-overlapping recommendation classification with
 * separate Long-Term vs Swing minimum-evidence & risk-filter gates.
 * A high composite score NEVER overrides insufficient fundamental coverage,
 * poor evidence quality, data errors, or severe risk flags.
 */
export function classifyExcelSignalWithGates(
  input: TierClassificationInput
): TierClassificationResult {
  const {
    preset,
    compositeScore,
    independentMetricsCount,
    activePillarCount,
    evidenceQualityScore,
    hasPillarConflict,
    consistencyErrorCount,
    severeRiskFlags,
    pillars,
  } = input;

  if (compositeScore === null || independentMetricsCount < 3 || activePillarCount < 1) {
    return {
      signal: 'NO SIGNAL',
      uncappedSignal: 'NO SIGNAL',
      tierGateNote: `Insufficient independent metrics (${independentMetricsCount} < 3 minimum required).`,
    };
  }

  const uncappedSignal = classifyByIntervals(
    compositeScore,
    COMPOSITE_SIGNAL_INTERVALS,
    3
  ).label as ExcelRecommendationSignal;

  // Hard NO SIGNAL gates
  if (consistencyErrorCount >= 2) {
    return {
      signal: 'NO SIGNAL',
      uncappedSignal,
      tierGateNote: `Blocked by ${consistencyErrorCount} critical spreadsheet data consistency errors.`,
    };
  }
  if (evidenceQualityScore < 32) {
    return {
      signal: 'NO SIGNAL',
      uncappedSignal,
      tierGateNote: `Evidence Quality Score (${evidenceQualityScore}/100) is below the 32-point minimum threshold.`,
    };
  }
  if (hasPillarConflict && compositeScore >= 44 && compositeScore < 58) {
    return {
      signal: 'NO SIGNAL',
      uncappedSignal,
      tierGateNote:
        'Assigned NO SIGNAL due to severe cross-pillar divergence in the ambiguous score band [44, 58).',
    };
  }

  const pillarMap = new Map(pillars.map((p) => [p.key, p]));
  const fundPillar = pillarMap.get('fundamentalValue');
  const qualPillar = pillarMap.get('financialQuality');
  const pricePillar = pillarMap.get('priceAndPivots');

  const hasLongTermFundamentalLossFlag = severeRiskFlags.some(
    (f) => /loss-making|negative book value|liquidity distress|consistency error/i.test(f)
  );
  const hasSwingRiskFlag = severeRiskFlags.some(
    (f) => /surveillance|zero traded|consistency error/i.test(f)
  );

  // Evaluate STRONG BUY & BUY minimum evidence & risk gates
  if (uncappedSignal === 'STRONG BUY' || uncappedSignal === 'BUY') {
    const buyBlockReasons: string[] = [];

    if (consistencyErrorCount > 0) {
      buyBlockReasons.push('critical data consistency error');
    }
    if (evidenceQualityScore < 48) {
      buyBlockReasons.push(`Evidence Quality ${evidenceQualityScore} < 48 required for BUY`);
    }
    if (independentMetricsCount < 4) {
      buyBlockReasons.push(`only ${independentMetricsCount} independent metrics (< 4 required for BUY)`);
    }

    if (preset === 'long_term') {
      const hasAnyFundamental = Boolean(fundPillar?.available || qualPillar?.available);
      if (!hasAnyFundamental) {
        buyBlockReasons.push('missing Fundamental Value and Financial Quality coverage for Long-Term BUY');
      }
      if (hasLongTermFundamentalLossFlag) {
        buyBlockReasons.push('severe fundamental/balance-sheet risk flag active');
      }
    } else {
      if (!pricePillar?.available) {
        buyBlockReasons.push('missing Price/Pivot/52W coverage for Swing BUY');
      }
      if (hasSwingRiskFlag) {
        buyBlockReasons.push('swing surveillance/illiquidity risk flag active');
      }
    }

    if (buyBlockReasons.length > 0) {
      const missingCorePillar =
        (preset === 'long_term' && !fundPillar?.available && !qualPillar?.available) ||
        (preset === 'swing' && !pricePillar?.available);
      return {
        signal: missingCorePillar ? 'NO SIGNAL' : 'HOLD',
        uncappedSignal,
        tierGateNote: `Capped from ${uncappedSignal}: ${buyBlockReasons.join('; ')}.`,
      };
    }

    // Now check stricter STRONG BUY eligibility gates
    if (uncappedSignal === 'STRONG BUY') {
      const strongBuyBlockReasons: string[] = [];
      if (evidenceQualityScore < 65) {
        strongBuyBlockReasons.push(`Evidence Quality ${evidenceQualityScore} < 65 required for STRONG BUY`);
      }
      if (independentMetricsCount < 6) {
        strongBuyBlockReasons.push(`only ${independentMetricsCount} independent metrics (< 6 required)`);
      }
      if (severeRiskFlags.length > 0) {
        strongBuyBlockReasons.push(`${severeRiskFlags.length} severe risk flag(s) present`);
      }
      if (hasPillarConflict) {
        strongBuyBlockReasons.push('cross-pillar conflict detected');
      }
      if (preset === 'long_term') {
        if (!fundPillar?.available || !qualPillar?.available) {
          strongBuyBlockReasons.push('requires both Fundamental Value & Financial Quality pillars');
        } else if ((fundPillar.score ?? 0) < 55 || (qualPillar.score ?? 0) < 55) {
          strongBuyBlockReasons.push('both Fundamental Value & Financial Quality must score >= 55');
        }
      } else if (!pricePillar?.available || (pricePillar.score ?? 0) < 60) {
        strongBuyBlockReasons.push('Swing STRONG BUY requires Price & Pivots score >= 60');
      }

      if (strongBuyBlockReasons.length > 0) {
        return {
          signal: 'BUY',
          uncappedSignal,
          tierGateNote: `Downgraded from STRONG BUY to BUY: ${strongBuyBlockReasons.join('; ')}.`,
        };
      }
      return { signal: 'STRONG BUY', uncappedSignal, tierGateNote: null };
    }

    return { signal: 'BUY', uncappedSignal, tierGateNote: null };
  }

  // Check STRONG SELL minimum evidence gate
  if (uncappedSignal === 'STRONG SELL') {
    if (evidenceQualityScore < 45 || independentMetricsCount < 4) {
      return {
        signal: 'SELL',
        uncappedSignal,
        tierGateNote: `Capped from STRONG SELL to SELL: insufficient evidence quality (${evidenceQualityScore}/100) or metric breadth (${independentMetricsCount}).`,
      };
    }
    return { signal: 'STRONG SELL', uncappedSignal, tierGateNote: null };
  }

  return { signal: uncappedSignal, uncappedSignal, tierGateNote: null };
}

/**
 * Re-computes composite scores, effective weights, Evidence Quality Score,
 * minimum-evidence tier gates, ratings, and ranks deterministically when preset or sliders change.
 */
export function rescoreExcelStocksWithWeights(
  stocks: ExcelAnalyzedStock[],
  weightsInput: ExcelPillarWeights,
  preset: ExcelStrategyPreset = 'long_term'
): { stocks: ExcelAnalyzedStock[]; summary: ExcelAnalyzeSummary } {
  const weights = normalizePillarWeights(weightsInput, preset);

  const rescored = stocks.map((stock) => {
    const activePillars = stock.pillars.filter((p) => p.available && p.score !== null);
    const activeBaseWeightSum = activePillars.reduce((sum, p) => sum + weights[p.key], 0);

    const updatedPillars: ExcelPillarBreakdown[] = stock.pillars.map((p) => {
      const baseWeight = weights[p.key];
      let effectiveWeightPct = 0;
      if (p.available && p.score !== null) {
        effectiveWeightPct =
          activeBaseWeightSum > 0
            ? Number(((baseWeight / activeBaseWeightSum) * 100).toFixed(1))
            : Number((100 / Math.max(1, activePillars.length)).toFixed(1));
      }
      return {
        ...p,
        baseWeightPct: baseWeight,
        effectiveWeightPct,
      };
    });

    let compositeScore: number | null = null;
    if (activePillars.length > 0 && stock.independentMetricsCount >= 1) {
      const weightedSum = updatedPillars.reduce((acc, p) => {
        if (!p.available || p.score === null) return acc;
        return acc + p.score * (p.effectiveWeightPct / 100);
      }, 0);
      compositeScore = Number(Math.max(0, Math.min(100, weightedSum)).toFixed(1));
    }

    const weightedActiveScores = updatedPillars
      .filter((p) => p.available && p.score !== null && p.effectiveWeightPct >= 10)
      .map((p) => p.score as number);
    const maxPillar = weightedActiveScores.length > 0 ? Math.max(...weightedActiveScores) : 0;
    const minPillar = weightedActiveScores.length > 0 ? Math.min(...weightedActiveScores) : 0;
    const spread = weightedActiveScores.length >= 2 ? maxPillar - minPillar : 0;
    const hasPillarConflict =
      weightedActiveScores.length >= 2 && spread >= 38 && maxPillar >= 65 && minPillar <= 38;
    const conflictNote = hasPillarConflict
      ? `Cross-pillar divergence detected (spread ${Math.round(spread)} pts between strongest and weakest active pillars).`
      : null;

    const eq = computeEvidenceQuality({
      independentMetricsCount: stock.independentMetricsCount,
      activePillarCount: activePillars.length,
      totalAuditedParams: stock.parameterAudits.length,
      freshnessStatus: stock.freshness.status,
      consistencyScore: stock.consistency.consistencyScore,
      pillarSpread: spread,
    });

    const gate = classifyExcelSignalWithGates({
      preset,
      compositeScore,
      independentMetricsCount: stock.independentMetricsCount,
      activePillarCount: activePillars.length,
      evidenceQualityScore: eq.score,
      hasPillarConflict,
      consistencyErrorCount: stock.consistency.errorCount,
      severeRiskFlags: stock.severeRiskFlags,
      pillars: updatedPillars,
    });

    return {
      ...stock,
      pillars: updatedPillars,
      compositeScore,
      evidenceQuality: {
        ...eq,
        disclaimer: EVIDENCE_QUALITY_DISCLAIMER,
      },
      confidencePct: eq.score,
      signal: gate.signal,
      uncappedSignal: gate.uncappedSignal,
      tierGateNote: gate.tierGateNote,
      hasPillarConflict,
      conflictNote,
    };
  });

  const signalPriority: Record<ExcelRecommendationSignal, number> = {
    'STRONG BUY': 5,
    BUY: 4,
    HOLD: 3,
    SELL: 2,
    'STRONG SELL': 1,
    'NO SIGNAL': 0,
  };

  rescored.sort((a, b) => {
    const aNoSig = a.signal === 'NO SIGNAL' ? 1 : 0;
    const bNoSig = b.signal === 'NO SIGNAL' ? 1 : 0;
    if (aNoSig !== bNoSig) return aNoSig - bNoSig;
    const sigDiff = signalPriority[b.signal] - signalPriority[a.signal];
    if (sigDiff !== 0) return sigDiff;
    const scoreDiff = (b.compositeScore ?? -1) - (a.compositeScore ?? -1);
    if (Math.abs(scoreDiff) > 0.05) return scoreDiff;
    return b.evidenceQuality.score - a.evidenceQuality.score;
  });

  const ranked = rescored.map((s, idx) => ({ ...s, rank: idx + 1 }));

  const mappedParams = new Set<string>();
  const activePillarSet = new Set<ExcelPillarKey>();
  let totalCov = 0;
  let totalEq = 0;
  let unverifiedTimestampCount = 0;
  let consistencyIssuesCount = 0;

  let strongBuyCount = 0;
  let buyCount = 0;
  let holdCount = 0;
  let sellCount = 0;
  let strongSellCount = 0;
  let noSignalCount = 0;

  for (const s of ranked) {
    totalCov += s.coveragePct;
    totalEq += s.evidenceQuality.score;
    if (s.freshness.status === 'unverified_timestamp') unverifiedTimestampCount += 1;
    if (s.consistency.status !== 'clean') consistencyIssuesCount += 1;
    for (const audit of s.parameterAudits) {
      if (audit.paramKey in EXCEL_PARAM_BY_KEY) {
        mappedParams.add(audit.paramKey);
      }
    }
    for (const p of s.pillars) {
      if (p.available) activePillarSet.add(p.key);
    }
    if (s.signal === 'STRONG BUY') strongBuyCount += 1;
    else if (s.signal === 'BUY') buyCount += 1;
    else if (s.signal === 'HOLD') holdCount += 1;
    else if (s.signal === 'SELL') sellCount += 1;
    else if (s.signal === 'STRONG SELL') strongSellCount += 1;
    else noSignalCount += 1;
  }

  const summary: ExcelAnalyzeSummary = {
    totalStocks: ranked.length,
    strongBuyCount,
    buyCount,
    holdCount,
    sellCount,
    strongSellCount,
    noSignalCount,
    averageCoveragePct: ranked.length > 0 ? Number((totalCov / ranked.length).toFixed(1)) : 0,
    averageEvidenceQuality: ranked.length > 0 ? Math.round(totalEq / ranked.length) : 0,
    unverifiedTimestampCount,
    consistencyIssuesCount,
    mappedParameterCount: mappedParams.size,
    totalSupportedParameters: EXCEL_39_PARAMETERS.length,
    activePillarCount: activePillarSet.size,
  };

  return { stocks: ranked, summary };
}

/**
 * Neutralizes spreadsheet formula injection prefixes (=, +, -, @, tab/CR) for safe CSV/Excel exports.
 */
export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const trimmedStart = str.trimStart();
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${str}`;
  }
  return str;
}
