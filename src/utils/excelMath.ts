/**
 * Pure mathematical formulas, strictly non-overlapping interval classifiers,
 * industry peer statistics, and Evidence Quality Score computation for the
 * StockPilot AI 39-Parameter Excel Stock Analyzer.
 */

export interface IntervalRule {
  /** Exclusive or inclusive lower bound; null means -Infinity */
  min: number | null;
  minInclusive?: boolean;
  /** Exclusive or inclusive upper bound; null means +Infinity */
  max: number | null;
  maxInclusive?: boolean;
  score: number;
  label: string;
}

/**
 * Evaluates a numeric value against strictly non-overlapping intervals.
 * Standard convention: half-open intervals [min, max) except open-ended tails (-Inf, a) and [z, +Inf).
 */
export function classifyByIntervals(
  value: number,
  intervals: readonly IntervalRule[],
  fallbackScore = 50
): { score: number; label: string } {
  if (!Number.isFinite(value)) {
    return { score: fallbackScore, label: 'Invalid numeric value' };
  }
  for (const rule of intervals) {
    const minOk =
      rule.min === null
        ? true
        : rule.minInclusive !== false
          ? value >= rule.min
          : value > rule.min;
    const maxOk =
      rule.max === null
        ? true
        : rule.maxInclusive === true
          ? value <= rule.max
          : value < rule.max;
    if (minOk && maxOk) {
      return { score: rule.score, label: rule.label };
    }
  }
  return { score: fallbackScore, label: 'Unclassified interval' };
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Order-Book Buy Pressure % = (TBQ / (TBQ + TSQ)) * 100
 * Defined strictly when TBQ >= 0, TSQ >= 0, and TBQ + TSQ > 0.
 */
export function computeOrderBookBuyPressurePct(
  tbq: number | null | undefined,
  tsq: number | null | undefined
): number | null {
  if (tbq === null || tbq === undefined || tsq === null || tsq === undefined) return null;
  if (!Number.isFinite(tbq) || !Number.isFinite(tsq) || tbq < 0 || tsq < 0) return null;
  const denom = tbq + tsq;
  if (denom <= 0) return null;
  return roundTo((tbq / denom) * 100, 1);
}

/**
 * 52-Week Range Position % = ((P - Low52) / (High52 - Low52)) * 100
 * Defined strictly when High52 > Low52 and P > 0.
 */
export function compute52WeekPositionPct(
  price: number | null | undefined,
  low52: number | null | undefined,
  high52: number | null | undefined
): number | null {
  if (
    price === null ||
    price === undefined ||
    low52 === null ||
    low52 === undefined ||
    high52 === null ||
    high52 === undefined
  ) {
    return null;
  }
  if (!Number.isFinite(price) || !Number.isFinite(low52) || !Number.isFinite(high52)) return null;
  if (price <= 0 || high52 <= low52) return null;
  return roundTo(((price - low52) / (high52 - low52)) * 100, 1);
}

/**
 * OHLC Candle Strength % (0–100):
 * Combines Close Location Value (CLV) and Normalized Candle Body Direction into ONE metric:
 *   CLV = clamp((P - LOW) / (HIGH - LOW), 0, 1)            [weight 0.60]
 *   BodyNorm = (clamp((P - OPEN) / (HIGH - LOW), -1, 1) + 1) / 2   [weight 0.40]
 *   CandleStrengthPct = (0.60 * CLV + 0.40 * BodyNorm) * 100
 * If OPEN is absent, uses CLV * 100. If HIGH === LOW and OPEN exists, uses sign of (P - OPEN).
 */
export function computeCandleStrengthPct(params: {
  price: number | null | undefined;
  open?: number | null;
  high?: number | null;
  low?: number | null;
}): number | null {
  const { price, open, high, low } = params;
  if (price === null || price === undefined || !Number.isFinite(price) || price <= 0) return null;

  const hasHL =
    high !== null &&
    high !== undefined &&
    low !== null &&
    low !== undefined &&
    Number.isFinite(high) &&
    Number.isFinite(low) &&
    high >= low &&
    low > 0;
  const hasOpen = open !== null && open !== undefined && Number.isFinite(open) && open > 0;

  if (!hasHL && !hasOpen) return null;

  if (hasHL) {
    const range = (high as number) - (low as number);
    if (range === 0) {
      if (!hasOpen) return 50;
      const diffPct = ((price - (open as number)) / (open as number)) * 100;
      return roundTo(clampNumber(50 + diffPct * 10, 0, 100), 1);
    }
    const clv = clampNumber((price - (low as number)) / range, 0, 1);
    if (hasOpen) {
      const bodyRaw = clampNumber((price - (open as number)) / range, -1, 1);
      const bodyNorm = (bodyRaw + 1) / 2;
      return roundTo((0.6 * clv + 0.4 * bodyNorm) * 100, 1);
    }
    return roundTo(clv * 100, 1);
  }

  // Only OPEN and Price available
  const openMovePct = ((price - (open as number)) / (open as number)) * 100;
  return roundTo(clampNumber(50 + openMovePct * 12, 0, 100), 1);
}

/**
 * Pivot Position Ratio = (P - S1) / (R1 - S1)
 * < 0 means below S1 support; [0, 1] inside S1–R1 channel; > 1 means breakout above R1.
 */
export function computePivotPositionRatio(
  price: number | null | undefined,
  support: number | null | undefined,
  resistance: number | null | undefined
): number | null {
  if (
    price === null ||
    price === undefined ||
    support === null ||
    support === undefined ||
    resistance === null ||
    resistance === undefined
  ) {
    return null;
  }
  if (!Number.isFinite(price) || !Number.isFinite(support) || !Number.isFinite(resistance)) {
    return null;
  }
  if (price <= 0 || resistance <= support) return null;
  return roundTo((price - support) / (resistance - support), 3);
}

/**
 * Effective Tax Rate % = (TAXCHARGES / (QPAT + TAXCHARGES)) * 100
 * Defined strictly when QPAT > 0 and TAXCHARGES >= 0 (so PBT > 0).
 */
export function computeEffectiveTaxRatePct(
  qpat: number | null | undefined,
  taxCharges: number | null | undefined
): number | null {
  if (qpat === null || qpat === undefined || taxCharges === null || taxCharges === undefined) {
    return null;
  }
  if (!Number.isFinite(qpat) || !Number.isFinite(taxCharges) || qpat <= 0 || taxCharges < 0) {
    return null;
  }
  const pbt = qpat + taxCharges;
  if (pbt <= 0) return null;
  return roundTo((taxCharges / pbt) * 100, 1);
}

/**
 * Depreciation Intensity % = (DEPRECIATION / SALES) * 100
 * Defined strictly when SALES > 0 and DEPRECIATION >= 0.
 */
export function computeDepreciationPctOfSales(
  depreciation: number | null | undefined,
  sales: number | null | undefined
): number | null {
  if (
    depreciation === null ||
    depreciation === undefined ||
    sales === null ||
    sales === undefined
  ) {
    return null;
  }
  if (!Number.isFinite(depreciation) || !Number.isFinite(sales) || sales <= 0 || depreciation < 0) {
    return null;
  }
  return roundTo((depreciation / sales) * 100, 1);
}

/**
 * Implied ROE Proxy % = (EPS / BV) * 100
 * Scale-invariant earnings quality measure unaffected by share count or stock splits.
 */
export function computeImpliedRoePct(
  eps: number | null | undefined,
  bv: number | null | undefined
): number | null {
  if (eps === null || eps === undefined || bv === null || bv === undefined) return null;
  if (!Number.isFinite(eps) || !Number.isFinite(bv) || bv <= 0) return null;
  return roundTo((eps / bv) * 100, 1);
}

/**
 * Earnings Yield % = (EPS / Price) * 100
 * Scale-invariant valuation yield (inverse of P/E).
 */
export function computeEarningsYieldPct(
  eps: number | null | undefined,
  price: number | null | undefined
): number | null {
  if (eps === null || eps === undefined || price === null || price === undefined) return null;
  if (!Number.isFinite(eps) || !Number.isFinite(price) || price <= 0) return null;
  return roundTo((eps / price) * 100, 2);
}

/**
 * Composite Multi-Horizon Beta:
 * Single non-double-counted beta estimate weighting longer stability more heavily:
 *   BETA12 (0.50), BETA6 (0.30), BETA3 (0.20), re-normalized over available horizons.
 */
export function computeCompositeBeta(params: {
  beta12?: number | null;
  beta6?: number | null;
  beta3?: number | null;
}): number | null {
  const entries: Array<{ val: number; w: number }> = [];
  if (params.beta12 !== undefined && params.beta12 !== null && Number.isFinite(params.beta12)) {
    entries.push({ val: params.beta12, w: 0.5 });
  }
  if (params.beta6 !== undefined && params.beta6 !== null && Number.isFinite(params.beta6)) {
    entries.push({ val: params.beta6, w: 0.3 });
  }
  if (params.beta3 !== undefined && params.beta3 !== null && Number.isFinite(params.beta3)) {
    entries.push({ val: params.beta3, w: 0.2 });
  }
  if (entries.length === 0) return null;
  const wSum = entries.reduce((acc, e) => acc + e.w, 0);
  const weighted = entries.reduce((acc, e) => acc + e.val * e.w, 0) / wSum;
  return roundTo(weighted, 2);
}

/**
 * Peer Percentile (0–100) using mid-rank formula:
 *   pct = ((count(< x) + 0.5 * count(== x)) / N) * 100
 * Returns null when fewer than minPeers (default 5) valid peers exist.
 */
export function computePeerPercentile(
  value: number,
  peerValues: readonly number[],
  higherIsBetter: boolean,
  minPeers = 5
): number | null {
  const valid = peerValues.filter((v) => Number.isFinite(v));
  if (valid.length < minPeers || !Number.isFinite(value)) return null;
  let below = 0;
  let equal = 0;
  for (const v of valid) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  const rawPct = ((below + 0.5 * equal) / valid.length) * 100;
  return roundTo(higherIsBetter ? rawPct : 100 - rawPct, 1);
}

export function computeMedian(values: readonly number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

/**
 * Evidence Quality Score (0–100):
 * Explicitly measures data completeness, metric independence, freshness, consistency,
 * and cross-pillar agreement. NEVER represents probability of future price appreciation.
 *
 * Formula:
 *   Completeness         (0.30) = min(1, independentMetricsCount / 10)
 *   MetricIndependence   (0.25) = min(1, activePillarCount / 4) * independenceRatio
 *     where independenceRatio = mappedFieldsCount > 0 ? min(1, independentMetricsCount / max(1, scoredEntriesCount)) : 0
 *   Freshness            (0.15) = 1.0 (verified <= 3d) | 0.72 (verified 4–14d) | 0.45 (verified > 14d) | 0.40 (unverified timestamp)
 *   Consistency          (0.15) = consistencyScore in [0, 1]
 *   CrossPillarAgreement (0.15) = activePillarCount >= 2 ? clamp(1 - pillarSpread / 100, 0.25, 1) : 0.60
 */
export function computeEvidenceQuality(params: {
  independentMetricsCount: number;
  activePillarCount: number;
  totalAuditedParams: number;
  freshnessStatus: 'verified_fresh' | 'verified_recent' | 'verified_stale' | 'unverified_timestamp';
  consistencyScore: number; // [0, 1]
  pillarSpread: number; // max - min active pillar score
}): {
  score: number;
  completenessPct: number;
  independencePct: number;
  freshnessPct: number;
  consistencyPct: number;
  agreementPct: number;
} {
  const completeness = clampNumber(params.independentMetricsCount / 10, 0, 1);

  // Independence rewards having diverse pillars + non-redundant signals
  const pillarDiversity = clampNumber(params.activePillarCount / 4, 0, 1);
  const signalBreadth = clampNumber(
    params.totalAuditedParams > 0
      ? params.independentMetricsCount / Math.min(params.totalAuditedParams, 12)
      : 0,
    0,
    1
  );
  const independence = clampNumber(pillarDiversity * 0.65 + signalBreadth * 0.35, 0, 1);

  const freshness =
    params.freshnessStatus === 'verified_fresh'
      ? 1.0
      : params.freshnessStatus === 'verified_recent'
        ? 0.75
        : params.freshnessStatus === 'verified_stale'
          ? 0.45
          : 0.4;

  const consistency = clampNumber(params.consistencyScore, 0, 1);

  const agreement =
    params.activePillarCount >= 2
      ? clampNumber(1 - Math.max(0, params.pillarSpread) / 100, 0.25, 1)
      : 0.6;

  const raw =
    (0.3 * completeness +
      0.25 * independence +
      0.15 * freshness +
      0.15 * consistency +
      0.15 * agreement) *
    100;

  return {
    score: Math.round(clampNumber(raw, 0, 100)),
    completenessPct: Math.round(completeness * 100),
    independencePct: Math.round(independence * 100),
    freshnessPct: Math.round(freshness * 100),
    consistencyPct: Math.round(consistency * 100),
    agreementPct: Math.round(agreement * 100),
  };
}

// =============================================================================
// STRICTLY NON-OVERLAPPING THRESHOLD TABLES ([min, max) half-open convention)
// =============================================================================

export const PE_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 20, label: 'PE <= 0 (loss-making/invalid)' },
  { min: 0, minInclusive: false, max: 15, score: 84, label: '0 < PE < 15 (deep value)' },
  { min: 15, max: 22, score: 76, label: '15 <= PE < 22 (reasonable value)' },
  { min: 22, max: 32, score: 62, label: '22 <= PE < 32 (moderate multiple)' },
  { min: 32, max: 45, score: 46, label: '32 <= PE < 45 (elevated multiple)' },
  { min: 45, max: 65, score: 34, label: '45 <= PE < 65 (expensive multiple)' },
  { min: 65, max: null, score: 22, label: 'PE >= 65 (stretched multiple)' },
];

export const PB_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 18, label: 'P/B <= 0 (negative equity)' },
  { min: 0, minInclusive: false, max: 1.8, score: 82, label: '0 < P/B < 1.8 (asset-backed value)' },
  { min: 1.8, max: 3.5, score: 72, label: '1.8 <= P/B < 3.5 (disciplined P/B)' },
  { min: 3.5, max: 5.5, score: 58, label: '3.5 <= P/B < 5.5 (moderate P/B)' },
  { min: 5.5, max: 8.5, score: 44, label: '5.5 <= P/B < 8.5 (premium P/B)' },
  { min: 8.5, max: null, score: 30, label: 'P/B >= 8.5 (rich P/B)' },
];

export const IMPLIED_ROE_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 18, label: 'Implied ROE <= 0% (loss-making)' },
  { min: 0, minInclusive: false, max: 8, score: 44, label: '0% < ROE < 8% (below cost of equity)' },
  { min: 8, max: 14, score: 62, label: '8% <= ROE < 14% (adequate return)' },
  { min: 14, max: 22, score: 78, label: '14% <= ROE < 22% (strong return)' },
  { min: 22, max: null, score: 88, label: 'ROE >= 22% (high capital efficiency)' },
];

export const DIV_YIELD_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 45, label: 'Div Yield <= 0%' },
  { min: 0, minInclusive: false, max: 0.5, score: 54, label: '0% < Div Yield < 0.5%' },
  { min: 0.5, max: 1.5, score: 64, label: '0.5% <= Div Yield < 1.5%' },
  { min: 1.5, max: 3.0, score: 74, label: '1.5% <= Div Yield < 3.0%' },
  { min: 3.0, max: 7.5, score: 82, label: '3.0% <= Div Yield < 7.5%' },
  { min: 7.5, max: null, score: 66, label: 'Div Yield >= 7.5% (verify payout sustainability)' },
];

export const GROSS_MARGIN_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 18, label: 'Gross Margin <= 0%' },
  { min: 0, minInclusive: false, max: 10, score: 36, label: '0% < Gross Margin < 10%' },
  { min: 10, max: 20, score: 52, label: '10% <= Gross Margin < 20%' },
  { min: 20, max: 35, score: 68, label: '20% <= Gross Margin < 35%' },
  { min: 35, max: 50, score: 78, label: '35% <= Gross Margin < 50%' },
  { min: 50, max: null, score: 86, label: 'Gross Margin >= 50%' },
];

export const PAT_MARGIN_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0, maxInclusive: true, score: 18, label: 'PAT Margin <= 0% (loss)' },
  { min: 0, minInclusive: false, max: 5, score: 48, label: '0% < PAT Margin < 5%' },
  { min: 5, max: 10, score: 64, label: '5% <= PAT Margin < 10%' },
  { min: 10, max: 18, score: 78, label: '10% <= PAT Margin < 18%' },
  { min: 18, max: null, score: 88, label: 'PAT Margin >= 18%' },
];

export const CURRENT_RATIO_FALLBACK_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0.8, score: 22, label: 'Current Ratio < 0.8x (liquidity stress)' },
  { min: 0.8, max: 1.0, score: 34, label: '0.8x <= Current Ratio < 1.0x (tight)' },
  { min: 1.0, max: 1.2, score: 54, label: '1.0x <= Current Ratio < 1.2x (adequate)' },
  { min: 1.2, max: 1.5, score: 72, label: '1.2x <= Current Ratio < 1.5x (healthy)' },
  { min: 1.5, max: 3.0, score: 84, label: '1.5x <= Current Ratio < 3.0x (optimal)' },
  { min: 3.0, max: 4.5, score: 70, label: '3.0x <= Current Ratio < 4.5x (conservative)' },
  { min: 4.5, max: null, score: 58, label: 'Current Ratio >= 4.5x (excess working capital)' },
];

export const BETA_LONG_TERM_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0.3, score: 60, label: 'Beta < 0.30 (very low market linkage)' },
  { min: 0.3, max: 0.65, score: 74, label: '0.30 <= Beta < 0.65 (defensive)' },
  { min: 0.65, max: 1.15, score: 78, label: '0.65 <= Beta < 1.15 (balanced market risk)' },
  { min: 1.15, max: 1.45, score: 52, label: '1.15 <= Beta < 1.45 (elevated volatility)' },
  { min: 1.45, max: null, score: 34, label: 'Beta >= 1.45 (high systematic risk)' },
];

export const BETA_SWING_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 0.5, score: 48, label: 'Beta < 0.50 (slow swing responsiveness)' },
  { min: 0.5, max: 0.85, score: 64, label: '0.50 <= Beta < 0.85 (moderate swing beta)' },
  { min: 0.85, max: 1.45, score: 78, label: '0.85 <= Beta < 1.45 (optimal swing tradability)' },
  { min: 1.45, max: 1.85, score: 54, label: '1.45 <= Beta < 1.85 (volatile — tighten stops)' },
  { min: 1.85, max: null, score: 36, label: 'Beta >= 1.85 (extreme whip-saw risk)' },
];

/**
 * Dampened Order-Book Buy Pressure intervals (capped to [38, 66]) so a single snapshot
 * never dominates recommendations or implies guaranteed future buying pressure.
 */
export const ORDER_BOOK_DAMPENED_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 34, score: 38, label: 'Buy Pressure < 34% (snapshot offer-heavy)' },
  { min: 34, max: 46, score: 45, label: '34% <= Buy Pressure < 46% (mild offer skew)' },
  { min: 46, max: 57, score: 52, label: '46% <= Buy Pressure < 57% (balanced snapshot)' },
  { min: 57, max: 68, score: 60, label: '57% <= Buy Pressure < 68% (mild bid skew)' },
  { min: 68, max: null, score: 66, label: 'Buy Pressure >= 68% (snapshot bid-heavy; transient)' },
];

export const RANGE_52W_LONG_TERM_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 15, score: 34, label: '52W Pos < 15% (near 52W low; verify turnaround)' },
  { min: 15, max: 35, score: 56, label: '15% <= 52W Pos < 35% (value pullback zone)' },
  { min: 35, max: 75, score: 78, label: '35% <= 52W Pos < 75% (healthy accumulation trend)' },
  { min: 75, max: 92, score: 68, label: '75% <= 52W Pos < 92% (upper trend)' },
  { min: 92, max: null, score: 54, label: '52W Pos >= 92% (extended near 52W high)' },
];

export const RANGE_52W_SWING_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: 18, score: 28, label: '52W Pos < 18% (weak downtrend structure)' },
  { min: 18, max: 35, score: 42, label: '18% <= 52W Pos < 35% (overhead supply)' },
  { min: 35, max: 55, score: 60, label: '35% <= 52W Pos < 55% (base building)' },
  { min: 55, max: 85, score: 82, label: '55% <= 52W Pos < 85% (optimal momentum trend)' },
  { min: 85, max: 96, score: 76, label: '85% <= 52W Pos < 96% (breakout zone)' },
  { min: 96, max: null, score: 66, label: '52W Pos >= 96% (extended breakout)' },
];

export const QOQ_HOLDING_CHANGE_INTERVALS: readonly IntervalRule[] = [
  { min: null, max: -2.0, score: 30, label: 'QoQ Change < -2.0% (notable distribution)' },
  { min: -2.0, max: -0.4, score: 44, label: '-2.0% <= QoQ Change < -0.4% (mild trimming)' },
  { min: -0.4, max: 0.4, score: 54, label: '-0.4% <= QoQ Change < +0.4% (stable holding)' },
  { min: 0.4, max: 1.5, score: 72, label: '+0.4% <= QoQ Change < +1.5% (accumulation)' },
  { min: 1.5, max: null, score: 84, label: 'QoQ Change >= +1.5% (strong accumulation)' },
];
