import type {
  AnnualFinancialPoint,
  FundamentalAnalysisResponse,
  FundamentalMetricItem,
  FundamentalMetricStatus,
  FundamentalPillarScore,
} from '../../src/types/analysis.ts';
import type { StockInstrument } from '../../src/types/market.ts';

export interface RawYahooFundamentalBundle {
  sector?: string;
  industry?: string;
  marketCap: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  eps: number | null;
  roePct: number | null;
  debtToEquityRatio: number | null;
  operatingMarginPct: number | null;
  netProfitMarginPct: number | null;
  revenueGrowthPct: number | null;
  earningsGrowthPct: number | null;
  freeCashFlow: number | null;
  operatingCashFlow: number | null;
  mostRecentQuarter: string | null;
  lastFiscalYearEnd: string | null;
  annualHistory: AnnualFinancialPoint[];
  latestEBIT: number | null;
  latestTotalAssets: number | null;
  latestCurrentLiabilities: number | null;
  latestAnnualAsOf: string | null;
  source: string;
}

interface SectorBenchmarkProfile {
  label: string;
  isFinancial: boolean;
  peGoodMax: number;
  peFairMax: number;
  pbGoodMax: number;
  pbFairMax: number;
  roeGoodMin: number;
  roceGoodMin: number;
  opMarginGoodMin: number;
  netMarginGoodMin: number;
  dteGoodMax: number;
  dteCautionMin: number;
  revGrowthGoodMin: number;
  profitGrowthGoodMin: number;
}

const SECTOR_PROFILES: Record<string, SectorBenchmarkProfile> = {
  financial: {
    label: 'Indian Banking & Financial Services',
    isFinancial: true,
    peGoodMax: 20,
    peFairMax: 28,
    pbGoodMax: 2.6,
    pbFairMax: 4.0,
    roeGoodMin: 14,
    roceGoodMin: 0, // N/A for banks
    opMarginGoodMin: 25,
    netMarginGoodMin: 18,
    dteGoodMax: 0, // N/A for banks
    dteCautionMin: 0,
    revGrowthGoodMin: 12,
    profitGrowthGoodMin: 14,
  },
  technology: {
    label: 'Indian IT Services & Technology',
    isFinancial: false,
    peGoodMax: 26,
    peFairMax: 34,
    pbGoodMax: 7.5,
    pbFairMax: 12.0,
    roeGoodMin: 22,
    roceGoodMin: 24,
    opMarginGoodMin: 18,
    netMarginGoodMin: 14,
    dteGoodMax: 0.25,
    dteCautionMin: 0.6,
    revGrowthGoodMin: 8,
    profitGrowthGoodMin: 10,
  },
  energy: {
    label: 'Energy, Oil & Gas',
    isFinancial: false,
    peGoodMax: 18,
    peFairMax: 26,
    pbGoodMax: 2.2,
    pbFairMax: 3.5,
    roeGoodMin: 12,
    roceGoodMin: 12,
    opMarginGoodMin: 12,
    netMarginGoodMin: 7,
    dteGoodMax: 0.6,
    dteCautionMin: 1.2,
    revGrowthGoodMin: 8,
    profitGrowthGoodMin: 10,
  },
  pharma: {
    label: 'Indian Pharmaceuticals & Healthcare',
    isFinancial: false,
    peGoodMax: 28,
    peFairMax: 38,
    pbGoodMax: 4.8,
    pbFairMax: 7.5,
    roeGoodMin: 15,
    roceGoodMin: 16,
    opMarginGoodMin: 20,
    netMarginGoodMin: 14,
    dteGoodMax: 0.35,
    dteCautionMin: 0.8,
    revGrowthGoodMin: 10,
    profitGrowthGoodMin: 12,
  },
  consumer: {
    label: 'Consumer Staples & Discretionary',
    isFinancial: false,
    peGoodMax: 38,
    peFairMax: 55,
    pbGoodMax: 9.0,
    pbFairMax: 16.0,
    roeGoodMin: 20,
    roceGoodMin: 22,
    opMarginGoodMin: 18,
    netMarginGoodMin: 12,
    dteGoodMax: 0.3,
    dteCautionMin: 0.8,
    revGrowthGoodMin: 8,
    profitGrowthGoodMin: 10,
  },
  auto_industrial: {
    label: 'Automobile, Infrastructure & Industrials',
    isFinancial: false,
    peGoodMax: 24,
    peFairMax: 34,
    pbGoodMax: 4.5,
    pbFairMax: 7.0,
    roeGoodMin: 14,
    roceGoodMin: 15,
    opMarginGoodMin: 12,
    netMarginGoodMin: 8,
    dteGoodMax: 0.6,
    dteCautionMin: 1.3,
    revGrowthGoodMin: 10,
    profitGrowthGoodMin: 12,
  },
  general: {
    label: 'Broad NSE / BSE Corporate Benchmark',
    isFinancial: false,
    peGoodMax: 24,
    peFairMax: 35,
    pbGoodMax: 4.0,
    pbFairMax: 6.5,
    roeGoodMin: 15,
    roceGoodMin: 15,
    opMarginGoodMin: 15,
    netMarginGoodMin: 10,
    dteGoodMax: 0.5,
    dteCautionMin: 1.0,
    revGrowthGoodMin: 10,
    profitGrowthGoodMin: 12,
  },
};

function selectSectorProfile(sectorRaw: string, industryRaw: string): SectorBenchmarkProfile {
  const s = `${sectorRaw} ${industryRaw}`.toLowerCase();
  if (s.includes('bank') || s.includes('financial') || s.includes('nbfc') || s.includes('insurance')) {
    return SECTOR_PROFILES.financial;
  }
  if (s.includes('tech') || s.includes('software') || s.includes('it ')) {
    return SECTOR_PROFILES.technology;
  }
  if (s.includes('energy') || s.includes('oil') || s.includes('gas') || s.includes('petro')) {
    return SECTOR_PROFILES.energy;
  }
  if (s.includes('pharma') || s.includes('health') || s.includes('drug')) {
    return SECTOR_PROFILES.pharma;
  }
  if (s.includes('consumer') || s.includes('fmcg') || s.includes('staple') || s.includes('retail')) {
    return SECTOR_PROFILES.consumer;
  }
  if (s.includes('auto') || s.includes('infra') || s.includes('industrial') || s.includes('defence') || s.includes('aerospace')) {
    return SECTOR_PROFILES.auto_industrial;
  }
  return SECTOR_PROFILES.general;
}

function round(val: number | null | undefined, digits = 2): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function formatInrCrores(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'Not Available';
  const cr = val / 10_000_000;
  const sign = cr < 0 ? '-' : '';
  return `${sign}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.abs(cr))} Cr`;
}

function scoreHigherIsBetter(val: number | null, goodMin: number, neutralMin: number): { score: number | null; status: FundamentalMetricStatus } {
  if (val === null) return { score: null, status: 'unavailable' };
  if (val >= goodMin) {
    const bonus = Math.min(20, ((val - goodMin) / Math.max(Math.abs(goodMin), 5)) * 15);
    return { score: Math.min(100, Math.round(80 + bonus)), status: 'favorable' };
  }
  if (val >= neutralMin) {
    const ratio = (val - neutralMin) / Math.max(goodMin - neutralMin, 1);
    return { score: Math.round(50 + ratio * 28), status: 'neutral' };
  }
  return { score: Math.max(15, Math.round(45 - Math.min(30, (neutralMin - val) * 1.5))), status: 'caution' };
}

function scoreLowerIsBetter(val: number | null, goodMax: number, fairMax: number): { score: number | null; status: FundamentalMetricStatus } {
  if (val === null) return { score: null, status: 'unavailable' };
  if (val <= 0) return { score: 25, status: 'caution' }; // Negative P/E or abnormal ratio
  if (val <= goodMax) {
    // Smooth continuous curve rewarding cheaper valuation multiples without step cliffs
    const discountRatio = Math.max(0, Math.min(1, (goodMax - val) / Math.max(goodMax, 0.5)));
    return { score: Math.round(80 + discountRatio * 15), status: 'favorable' };
  }
  if (val <= fairMax) {
    const ratio = (fairMax - val) / Math.max(fairMax - goodMax, 1);
    return { score: Math.round(52 + ratio * 26), status: 'neutral' };
  }
  return { score: Math.max(20, Math.round(48 - Math.min(28, ((val - fairMax) / fairMax) * 30))), status: 'caution' };
}

export function buildFundamentalAnalysis(
  instrument: StockInstrument,
  raw: RawYahooFundamentalBundle
): FundamentalAnalysisResponse {
  const effectiveSector = raw.sector || instrument.sector;
  const effectiveIndustry = raw.industry || instrument.industry;
  const profile = selectSectorProfile(effectiveSector, effectiveIndustry);

  const mrqPeriod = raw.mostRecentQuarter ? `TTM / MRQ ${raw.mostRecentQuarter}` : 'Latest Reported TTM';
  const fyPeriod = raw.latestAnnualAsOf
    ? `Annual FY (${raw.latestAnnualAsOf})`
    : raw.lastFiscalYearEnd
      ? `Annual FY (${raw.lastFiscalYearEnd})`
      : 'Annual Filing';

  // Compute annual YoY Revenue & Net Profit growth fallback if quarterly growth missing
  let revenueGrowthPct = raw.revenueGrowthPct;
  let netProfitGrowthPct = raw.earningsGrowthPct;
  let revPeriod = mrqPeriod;
  let profitPeriod = mrqPeriod;

  const sortedAnnual = [...raw.annualHistory].sort((a, b) => a.asOfDate.localeCompare(b.asOfDate));
  if (revenueGrowthPct === null && sortedAnnual.length >= 2) {
    const prev = sortedAnnual[sortedAnnual.length - 2].revenue;
    const curr = sortedAnnual[sortedAnnual.length - 1].revenue;
    if (prev && curr && prev > 0) {
      revenueGrowthPct = round(((curr - prev) / prev) * 100, 2);
      revPeriod = `FY YoY (${sortedAnnual[sortedAnnual.length - 1].fiscalYear})`;
    }
  }
  if (netProfitGrowthPct === null && sortedAnnual.length >= 2) {
    const prev = sortedAnnual[sortedAnnual.length - 2].netIncome;
    const curr = sortedAnnual[sortedAnnual.length - 1].netIncome;
    if (prev && curr && prev > 0) {
      netProfitGrowthPct = round(((curr - prev) / prev) * 100, 2);
      profitPeriod = `FY YoY (${sortedAnnual[sortedAnnual.length - 1].fiscalYear})`;
    }
  }

  // Compute ROCE = EBIT / (Total Assets - Current Liabilities) for non-financial companies
  let rocePct: number | null = null;
  if (
    !profile.isFinancial &&
    raw.latestEBIT !== null &&
    raw.latestTotalAssets !== null &&
    raw.latestCurrentLiabilities !== null
  ) {
    const capitalEmployed = raw.latestTotalAssets - raw.latestCurrentLiabilities;
    if (capitalEmployed > 0) {
      rocePct = round((raw.latestEBIT / capitalEmployed) * 100, 2);
    }
  }

  // Cash flow consistency across annual filings (non-financial companies)
  const cfYears = sortedAnnual.filter((y) => y.freeCashFlow !== null || y.operatingCashFlow !== null);
  const positiveFcfYears = cfYears.filter((y) => (y.freeCashFlow ?? -1) > 0).length;
  const positiveOcfYears = cfYears.filter((y) => (y.operatingCashFlow ?? -1) > 0).length;
  const ocfNiRatios = sortedAnnual
    .filter((y) => y.operatingCashFlow !== null && y.netIncome !== null && y.netIncome > 0)
    .map((y) => y.operatingCashFlow! / y.netIncome!);
  const avgOcfToNetIncomeRatio =
    ocfNiRatios.length > 0
      ? round(ocfNiRatios.reduce((a, b) => a + b, 0) / ocfNiRatios.length, 2)
      : null;

  const cfConsistencyPct =
    !profile.isFinancial && cfYears.length > 0
      ? round((positiveFcfYears / cfYears.length) * 100, 0)
      : null;

  // Evaluate each metric strictly (NEVER converting null to 0!)
  const revEval = scoreHigherIsBetter(revenueGrowthPct, profile.revGrowthGoodMin, 3);
  const profEval = scoreHigherIsBetter(netProfitGrowthPct, profile.profitGrowthGoodMin, 3);
  const roeEval = scoreHigherIsBetter(raw.roePct, profile.roeGoodMin, 9);
  const roceEval = profile.isFinancial
    ? { score: null, status: 'not_applicable' as FundamentalMetricStatus }
    : scoreHigherIsBetter(rocePct, profile.roceGoodMin, 9);
  const opMarginEval = scoreHigherIsBetter(raw.operatingMarginPct, profile.opMarginGoodMin, 8);
  const netMarginEval = scoreHigherIsBetter(raw.netProfitMarginPct, profile.netMarginGoodMin, 5);
  const peEval = scoreLowerIsBetter(raw.peRatio, profile.peGoodMax, profile.peFairMax);
  const pbEval = scoreLowerIsBetter(raw.pbRatio, profile.pbGoodMax, profile.pbFairMax);

  const dteEval: { score: number | null; status: FundamentalMetricStatus } = profile.isFinancial
    ? { score: null, status: 'not_applicable' }
    : raw.debtToEquityRatio === null
      ? { score: null, status: 'unavailable' }
      : raw.debtToEquityRatio <= profile.dteGoodMax
        ? { score: 88, status: 'favorable' }
        : raw.debtToEquityRatio <= profile.dteCautionMin
          ? { score: 62, status: 'neutral' }
          : { score: 30, status: 'caution' };

  const bfsiJustifiedEff =
    profile.isFinancial && raw.roePct !== null && raw.pbRatio !== null && raw.pbRatio > 0
      ? round(raw.roePct / raw.pbRatio, 2)
      : null;
  const bfsiEffEval = profile.isFinancial
    ? scoreHigherIsBetter(bfsiJustifiedEff, 7.5, 4.0)
    : { score: null, status: 'not_applicable' as FundamentalMetricStatus };

  const pegRatio =
    raw.peRatio !== null && raw.peRatio > 0 && netProfitGrowthPct !== null && netProfitGrowthPct > 1
      ? round(raw.peRatio / netProfitGrowthPct, 2)
      : null;

  const gpaPct =
    raw.latestEBIT !== null && raw.latestTotalAssets !== null && raw.latestTotalAssets > 0
      ? round((raw.latestEBIT / raw.latestTotalAssets) * 100, 2)
      : null;

  // Adapted Piotroski-style F-Score (0-9 quality signals using available balance-sheet & cash-flow checks)
  let piotroskiFScore: number | null = null;
  {
    const checks: boolean[] = [];
    const latestAnn = sortedAnnual[sortedAnnual.length - 1];
    const prevAnn = sortedAnnual.length >= 2 ? sortedAnnual[sortedAnnual.length - 2] : undefined;

    if (raw.eps !== null) checks.push(raw.eps > 0);
    else if (latestAnn?.netIncome !== null && latestAnn?.netIncome !== undefined) checks.push(latestAnn.netIncome > 0);

    if (raw.roePct !== null) checks.push(raw.roePct >= 12);
    if (revenueGrowthPct !== null) checks.push(revenueGrowthPct > 0);
    if (netProfitGrowthPct !== null) checks.push(netProfitGrowthPct > 0);
    if (raw.operatingMarginPct !== null) checks.push(raw.operatingMarginPct >= profile.opMarginGoodMin * 0.7);
    if (raw.netProfitMarginPct !== null) checks.push(raw.netProfitMarginPct > 5);

    if (!profile.isFinancial) {
      if (latestAnn?.operatingCashFlow !== null && latestAnn?.operatingCashFlow !== undefined) {
        checks.push(latestAnn.operatingCashFlow > 0);
      } else if (raw.freeCashFlow !== null) {
        checks.push(raw.freeCashFlow > 0);
      }
      if (avgOcfToNetIncomeRatio !== null) checks.push(avgOcfToNetIncomeRatio >= 1.0);
      if (raw.debtToEquityRatio !== null) checks.push(raw.debtToEquityRatio <= profile.dteGoodMax);
      if (
        prevAnn?.revenue &&
        latestAnn?.revenue &&
        prevAnn.revenue > 0 &&
        latestAnn.revenue > prevAnn.revenue &&
        prevAnn.netIncome &&
        latestAnn.netIncome &&
        latestAnn.netIncome / latestAnn.revenue > prevAnn.netIncome / prevAnn.revenue
      ) {
        checks.push(true);
      } else if (prevAnn?.revenue && latestAnn?.revenue) {
        checks.push(false);
      }
    } else if (bfsiJustifiedEff !== null) {
      checks.push(bfsiJustifiedEff >= 6.0);
    }

    if (checks.length >= 4) {
      const passed = checks.filter(Boolean).length;
      piotroskiFScore = Math.min(9, Math.round((passed / checks.length) * 9));
    }
  }

  const fcfEval: { score: number | null; status: FundamentalMetricStatus } = profile.isFinancial
    ? { score: null, status: 'not_applicable' }
    : raw.freeCashFlow === null
      ? { score: null, status: 'unavailable' }
      : raw.freeCashFlow > 0
        ? { score: 82, status: 'favorable' }
        : { score: 35, status: 'caution' };

  const cfConsistencyEval: { score: number | null; status: FundamentalMetricStatus } = profile.isFinancial
    ? { score: null, status: 'not_applicable' }
    : cfConsistencyPct === null
      ? { score: null, status: 'unavailable' }
      : cfConsistencyPct >= 75
        ? { score: 88, status: 'favorable' }
        : cfConsistencyPct >= 50
          ? { score: 62, status: 'neutral' }
          : { score: 34, status: 'caution' };

  const epsStatus: FundamentalMetricStatus =
    raw.eps === null ? 'unavailable' : raw.eps > 0 ? 'favorable' : 'caution';

  const metrics: FundamentalMetricItem[] = [
    {
      key: 'revenueGrowth',
      label: 'Revenue Growth (YoY)',
      category: 'growth',
      value: revenueGrowthPct,
      formattedValue: revenueGrowthPct !== null ? `${revenueGrowthPct > 0 ? '+' : ''}${revenueGrowthPct.toFixed(2)}%` : 'Not Available',
      sectorBenchmark: `≥ ${profile.revGrowthGoodMin}% (${profile.label})`,
      status: revEval.status,
      source: raw.source,
      reportingPeriod: revPeriod,
      explanation: 'Year-over-year top-line expansion reflecting demand traction and pricing power.',
    },
    {
      key: 'netProfitGrowth',
      label: 'Net Profit Growth (YoY)',
      category: 'growth',
      value: netProfitGrowthPct,
      formattedValue: netProfitGrowthPct !== null ? `${netProfitGrowthPct > 0 ? '+' : ''}${netProfitGrowthPct.toFixed(2)}%` : 'Not Available',
      sectorBenchmark: `≥ ${profile.profitGrowthGoodMin}%`,
      status: profEval.status,
      source: raw.source,
      reportingPeriod: profitPeriod,
      explanation: 'Bottom-line earnings expansion after operating expenses, interest, and taxes.',
    },
    {
      key: 'eps',
      label: 'Trailing EPS (TTM)',
      category: 'profitability',
      value: raw.eps,
      formattedValue: raw.eps !== null ? `₹${raw.eps.toFixed(2)}` : 'Not Available',
      sectorBenchmark: 'Positive & expanding',
      status: epsStatus,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Trailing 12-month diluted earnings per share attributable to equity holders.',
    },
    {
      key: 'roe',
      label: 'Return on Equity (ROE)',
      category: 'profitability',
      value: raw.roePct,
      formattedValue: raw.roePct !== null ? `${raw.roePct.toFixed(2)}%` : 'Not Available',
      sectorBenchmark: `≥ ${profile.roeGoodMin}%`,
      status: roeEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Net income generated per rupee of shareholder equity; core long-term compounding indicator.',
    },
    {
      key: 'roce',
      label: 'Return on Capital Employed (ROCE)',
      category: 'profitability',
      value: profile.isFinancial ? null : rocePct,
      formattedValue: profile.isFinancial
        ? 'N/A (Banking / BFSI)'
        : rocePct !== null
          ? `${rocePct.toFixed(2)}%`
          : 'Not Available',
      sectorBenchmark: profile.isFinancial ? 'Evaluated via ROE & ROA' : `≥ ${profile.roceGoodMin}%`,
      status: roceEval.status,
      source: raw.source,
      reportingPeriod: fyPeriod,
      explanation: profile.isFinancial
        ? 'Not applicable to banks/NBFCs because customer deposits are operational funding rather than industrial capital employed.'
        : 'Computed as Annual EBIT ÷ (Total Assets − Current Liabilities) to assess pre-tax efficiency across equity and debt.',
    },
    {
      key: 'operatingMargin',
      label: 'Operating Margin',
      category: 'profitability',
      value: raw.operatingMarginPct,
      formattedValue: raw.operatingMarginPct !== null ? `${raw.operatingMarginPct.toFixed(2)}%` : 'Not Available',
      sectorBenchmark: `≥ ${profile.opMarginGoodMin}%`,
      status: opMarginEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Core operating profitability before non-operating items and financing structure.',
    },
    {
      key: 'netProfitMargin',
      label: 'Net Profit Margin',
      category: 'profitability',
      value: raw.netProfitMarginPct,
      formattedValue: raw.netProfitMarginPct !== null ? `${raw.netProfitMarginPct.toFixed(2)}%` : 'Not Available',
      sectorBenchmark: `≥ ${profile.netMarginGoodMin}%`,
      status: netMarginEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Percentage of total revenue retained as final net profit.',
    },
    {
      key: 'debtToEquity',
      label: 'Debt-to-Equity Ratio',
      category: 'stability',
      value: profile.isFinancial ? null : raw.debtToEquityRatio,
      formattedValue: profile.isFinancial
        ? 'N/A (Banking / BFSI)'
        : raw.debtToEquityRatio !== null
          ? `${raw.debtToEquityRatio.toFixed(2)}x`
          : 'Not Available',
      sectorBenchmark: profile.isFinancial ? 'Regulated Capital Adequacy' : `≤ ${profile.dteGoodMax}x`,
      status: dteEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: profile.isFinancial
        ? 'Standard corporate Debt-to-Equity is structurally inapplicable to deposit-taking financial institutions.'
        : 'Measures financial leverage relative to shareholder equity; lower leverage cushions earnings during rate-hike cycles.',
    },
    {
      key: 'peRatio',
      label: 'Price-to-Earnings (P/E)',
      category: 'valuation',
      value: raw.peRatio,
      formattedValue: raw.peRatio !== null ? `${raw.peRatio.toFixed(2)}x` : 'Not Available',
      sectorBenchmark: `≤ ${profile.peGoodMax}x attractive · ≤ ${profile.peFairMax}x fair`,
      status: peEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Trailing market valuation multiple relative to reported EPS, benchmarked against Indian sector norms.',
    },
    {
      key: 'pbRatio',
      label: 'Price-to-Book (P/B)',
      category: 'valuation',
      value: raw.pbRatio,
      formattedValue: raw.pbRatio !== null ? `${raw.pbRatio.toFixed(2)}x` : 'Not Available',
      sectorBenchmark: `≤ ${profile.pbGoodMax}x attractive · ≤ ${profile.pbFairMax}x fair`,
      status: pbEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: 'Market valuation relative to accounting net book value per share (primary anchor for banks and asset-heavy businesses).',
    },
    {
      key: 'freeCashFlow',
      label: 'Free Cash Flow (TTM)',
      category: 'cashflow',
      value: profile.isFinancial ? null : raw.freeCashFlow,
      formattedValue: profile.isFinancial ? 'N/A (Banking / BFSI)' : formatInrCrores(raw.freeCashFlow),
      sectorBenchmark: profile.isFinancial ? 'Evaluated via Asset Quality' : 'Positive (> ₹0)',
      status: fcfEval.status,
      source: raw.source,
      reportingPeriod: mrqPeriod,
      explanation: profile.isFinancial
        ? 'Loan disbursements and deposit flows distort industrial free cash flow for banks.'
        : 'Cash generated by operations after capital expenditure, available for debt reduction, dividends, or reinvestment.',
    },
    {
      key: 'cashFlowConsistency',
      label: 'Cash-Flow Consistency (Multi-Year)',
      category: 'cashflow',
      value: cfConsistencyPct,
      formattedValue: profile.isFinancial
        ? 'N/A (Banking / BFSI)'
        : cfYears.length > 0
          ? `${positiveFcfYears}/${cfYears.length} yrs FCF+ (${positiveOcfYears}/${cfYears.length} OCF+)`
          : 'Not Available',
      sectorBenchmark: profile.isFinancial ? 'N/A' : '≥ 75% positive FCF years',
      status: cfConsistencyEval.status,
      source: raw.source,
      reportingPeriod: sortedAnnual.length > 0 ? `${sortedAnnual[0].fiscalYear}–${sortedAnnual[sortedAnnual.length - 1].fiscalYear}` : fyPeriod,
      explanation:
        'Tracks how reliably the company converts accounting profits into positive operating and free cash flows across annual filings.',
    },
  ];

  // Pillar Aggregation (strictly ignoring null/not_applicable metrics so missing data never depresses scores as zero)
  const buildPillar = (
    name: string,
    weightPct: number,
    scores: Array<number | null>,
    summary: string
  ): FundamentalPillarScore => {
    const valid = scores.filter((s): s is number => s !== null);
    return {
      name,
      score: valid.length > 0 ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : null,
      weightPct,
      metricsAvailable: valid.length,
      metricsTotal: scores.length,
      summary,
    };
  };

  const growthPillar = buildPillar(
    'Growth Momentum',
    25,
    [revEval.score, profEval.score],
    'Evaluates top-line revenue and bottom-line earnings expansion against Indian sector norms.'
  );
  const profitPillar = buildPillar(
    'Profitability & Capital Efficiency',
    30,
    profile.isFinancial
      ? [roeEval.score, opMarginEval.score, netMarginEval.score]
      : [roeEval.score, roceEval.score, opMarginEval.score, netMarginEval.score],
    'Measures ROE, ROCE (non-BFSI), operating margins, and net profit conversion.'
  );
  const stabilityPillar = buildPillar(
    'Balance Sheet & Cash-Flow Quality',
    20,
    profile.isFinancial ? [bfsiEffEval.score, pbEval.score] : [dteEval.score, fcfEval.score, cfConsistencyEval.score],
    profile.isFinancial
      ? 'Evaluates BFSI ROE-to-P/B capital efficiency without industrial debt-to-equity distortion or margin double-counting.'
      : 'Assesses debt discipline, free cash flow generation, and multi-year cash conversion consistency.'
  );
  const valuationPillar = buildPillar(
    'Sector-Relative Valuation',
    25,
    [peEval.score, pbEval.score],
    `Benchmarks trailing P/E and P/B multiples against ${profile.label} valuation ranges.`
  );

  const pillars = [growthPillar, profitPillar, stabilityPillar, valuationPillar];
  const scoredPillars = pillars.filter((p) => p.score !== null);
  const totalWeight = scoredPillars.reduce((sum, p) => sum + p.weightPct, 0);
  const overallScore =
    scoredPillars.length >= 2 && totalWeight > 0
      ? Math.round(scoredPillars.reduce((sum, p) => sum + p.score! * p.weightPct, 0) / totalWeight)
      : null;

  const applicableMetrics = metrics.filter((m) => m.status !== 'not_applicable');
  const populatedMetrics = applicableMetrics.filter((m) => m.status !== 'unavailable');
  const dataCoveragePct =
    applicableMetrics.length > 0 ? Math.round((populatedMetrics.length / applicableMetrics.length) * 100) : 0;

  let ratingLabel: FundamentalAnalysisResponse['researchScore']['ratingLabel'] = 'Insufficient Data';
  if (overallScore !== null && dataCoveragePct >= 50) {
    if (overallScore >= 75) ratingLabel = 'Strong Fundamentals';
    else if (overallScore >= 60) ratingLabel = 'Solid Fundamentals';
    else if (overallScore >= 45) ratingLabel = 'Moderate / Mixed';
    else ratingLabel = 'Weak / Elevated Risk';
  }

  const strengths = metrics
    .filter((m) => m.status === 'favorable')
    .slice(0, 5)
    .map((m) => `${m.label}: ${m.formattedValue} (${m.reportingPeriod})`);

  const watchouts = metrics
    .filter((m) => m.status === 'caution')
    .slice(0, 5)
    .map((m) => `${m.label}: ${m.formattedValue} vs benchmark ${m.sectorBenchmark}`);

  return {
    symbol: instrument.symbol,
    companyName: instrument.companyName,
    exchange: instrument.exchange,
    sector: effectiveSector,
    industry: effectiveIndustry,
    sectorProfile: profile.label,
    isFinancialSector: profile.isFinancial,
    currency: instrument.currency,
    marketCap: raw.marketCap,
    mostRecentQuarter: raw.mostRecentQuarter,
    lastFiscalYearEnd: raw.lastFiscalYearEnd,
    dataStatus:
      dataCoveragePct >= 75 ? 'available' : dataCoveragePct > 0 ? 'partial' : 'unavailable',
    missingDataNotice:
      'Any unavailable fundamental fields are explicitly labelled "Not Available" and excluded from pillar averages—never treated as zero.',
    researchScore: {
      overallScore: dataCoveragePct >= 50 ? overallScore : null,
      ratingLabel,
      dataCoveragePct,
      pillars,
      strengths,
      watchouts,
    },
    metrics,
    annualHistory: sortedAnnual,
    cashFlowSummary: {
      positiveFcfYears,
      positiveOcfYears,
      totalYearsEvaluated: cfYears.length,
      avgOcfToNetIncomeRatio,
    },
    piotroskiFScore,
    gpaPct,
    pegRatio,
    source: raw.source,
    computedAt: new Date().toISOString(),
  };
}
