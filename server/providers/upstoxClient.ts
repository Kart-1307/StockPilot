import zlib from 'node:zlib';
import type { AnnualFinancialPoint } from '../../src/types/analysis.ts';
import type { OHLCVBar } from '../../src/types/market.ts';
import type { RawYahooFundamentalBundle } from '../engines/fundamentalEngine.ts';
import { BoundedTtlCache } from '../utils/cache.ts';
import { CURATED_INDIAN_STOCKS } from './nseUniverse.ts';

const UPSTOX_BASE_URL = 'https://api.upstox.com';

export interface UpstoxQuoteEntry {
  instrumentKey: string;
  symbol: string;
  lastPrice: number | null;
  previousClose: number | null;
  open: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  timestamp: string | null;
}

export interface UpstoxNewsEntry {
  headline: string;
  summary: string;
  articleUrl: string;
  publishedAt: string | null;
}

export interface UpstoxResolvedInstrument {
  symbol: string;
  instrumentKey: string;
  isin: string | null;
  exchange: 'NSE' | 'BSE';
  isIndex: boolean;
}

const INDEX_SYMBOL_TO_UPSTOX: Record<string, string> = {
  '^NSEI': 'NSE_INDEX|Nifty 50',
  '^NSEBANK': 'NSE_INDEX|Nifty Bank',
  '^INDIAVIX': 'NSE_INDEX|India VIX',
  '^BSESN': 'BSE_INDEX|SENSEX',
  '^CNXIT': 'NSE_INDEX|Nifty IT',
  '^CNXAUTO': 'NSE_INDEX|Nifty Auto',
  '^CNXPHARMA': 'NSE_INDEX|Nifty Pharma',
  'NIFTY_FIN_SERVICE.NS': 'NSE_INDEX|Nifty Fin Service',
};

interface UpstoxBodInstrumentRow {
  segment?: string;
  exchange?: string;
  trading_symbol?: string;
  instrument_key?: string;
  isin?: string;
  instrument_type?: string;
}

function roundUpstox(val: number | null | undefined, digits = 2): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function toFiniteNum(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const cleaned = val.trim().replace(/[%,+\s]+$/g, '').replace(/^\+/, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return toFiniteNum(obj.company_value ?? obj.company ?? obj.value ?? obj.current ?? obj.raw);
  }
  return null;
}

export function isUpstoxTokenConfigured(rawToken?: string | null): boolean {
  const trimmed = (rawToken ?? '').trim();
  if (!trimmed) return false;
  if (/^(MY_|YOUR_|REPLACE_|PLACEHOLDER)/i.test(trimmed)) return false;
  return trimmed.length >= 16;
}

/**
 * Normalizes Upstox historical/intraday candle tuples ([isoTime, O, H, L, C, V, OI])
 * from reverse-chronological order into ascending StockPilot OHLCVBar entries.
 */
export function normalizeUpstoxCandles(
  rawCandles: unknown,
  intraday = false
): OHLCVBar[] {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) return [];
  const dedup = new Map<string, OHLCVBar>();

  for (const row of rawCandles) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const rawTime = String(row[0] ?? '').trim();
    const ms = Date.parse(rawTime);
    if (!Number.isFinite(ms)) continue;

    const open = toFiniteNum(row[1]);
    const high = toFiniteNum(row[2]);
    const low = toFiniteNum(row[3]);
    const close = toFiniteNum(row[4]);
    const vol = toFiniteNum(row[5]) ?? 0;

    if (
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      close <= 0
    ) {
      continue;
    }

    const unixSec = Math.floor(ms / 1000);
    const timeKey = intraday
      ? String(unixSec)
      : new Date(ms).toISOString().slice(0, 10);

    dedup.set(timeKey, {
      time: timeKey,
      timestamp: unixSec,
      open: roundUpstox(open, 2)!,
      high: roundUpstox(high, 2)!,
      low: roundUpstox(low, 2)!,
      close: roundUpstox(close, 2)!,
      adjClose: intraday ? null : roundUpstox(close, 2),
      volume: Math.max(0, Math.round(vol)),
    });
  }

  return Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function parseUpstoxPeriod(period: unknown, idx: number): { fy: string; asOf: string } {
  const raw = String(period ?? '').trim();
  const yrMatch = raw.match(/(20\d{2})/);
  const yr = yrMatch ? yrMatch[1] : String(2026 - idx);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return { fy: `FY${raw.slice(0, 4)}`, asOf: raw.slice(0, 10) };
  }
  return { fy: `FY${yr}`, asOf: `${yr}-03-31` };
}

/**
 * Maps Upstox Company Fundamentals v2 responses into RawYahooFundamentalBundle
 * so existing sector-aware evaluation (Piotroski, BFSI ROE/P/B, PEG) works identically.
 */
export function mapUpstoxFundamentalsToBundle(params: {
  keyRatios?: Record<string, unknown> | Array<Record<string, unknown>> | null;
  incomeStatement?: unknown;
  balanceSheet?: unknown;
  cashFlow?: unknown;
  profile?: Record<string, unknown> | null;
}): RawYahooFundamentalBundle | null {
  // Normalize Key Ratios whether Upstox returns an array of { name, company_value } or a keyed object
  const krMap: Record<string, number | null> = {};
  if (Array.isArray(params.keyRatios)) {
    for (const row of params.keyRatios) {
      if (!row || typeof row !== 'object') continue;
      const name = String(row.name ?? row.ratio ?? '').trim().toLowerCase();
      const val = toFiniteNum(row.company_value ?? row.value ?? row.company);
      if (name && val !== null) krMap[name] = val;
    }
  }
  const krObj = (!Array.isArray(params.keyRatios) && params.keyRatios ? params.keyRatios : {}) as Record<
    string,
    unknown
  >;
  const prof = (params.profile ?? {}) as Record<string, unknown>;

  const pickRatio = (...keys: string[]): number | null => {
    for (const k of keys) {
      const fromArr = krMap[k.toLowerCase()];
      if (fromArr !== undefined && fromArr !== null) return fromArr;
      const val = toFiniteNum(krObj[k]);
      if (val !== null) return val;
    }
    return null;
  };

  const peRatio = roundUpstox(pickRatio('P/E', 'pe', 'pe_ratio', 'peRatio', 'trailing_pe'), 2);
  const pbRatio = roundUpstox(pickRatio('P/B', 'pb', 'pb_ratio', 'pbRatio', 'price_to_book'), 2);
  const roePct = roundUpstox(pickRatio('ROE', 'roe', 'roe_pct', 'return_on_equity'), 2);
  const eps = roundUpstox(pickRatio('EPS', 'eps', 'trailing_eps', 'basic_eps'), 2);
  let debtToEquityRatio = roundUpstox(
    pickRatio('Debt/Equity', 'debt_to_equity', 'debtToEquity', 'de_ratio'),
    2
  );
  let operatingMarginPct = roundUpstox(
    pickRatio('Operating Margin', 'operating_margin', 'operating_profit_margin', 'opm'),
    2
  );
  let netProfitMarginPct = roundUpstox(
    pickRatio('Net Margin', 'net_margin', 'net_profit_margin', 'npm'),
    2
  );

  // Detect live Upstox structured category payloads ({ units_in: 'crore', income_statement: [...] }, etc.)
  const incObj =
    params.incomeStatement && typeof params.incomeStatement === 'object' && !Array.isArray(params.incomeStatement)
      ? (params.incomeStatement as Record<string, unknown>)
      : null;
  const bsObj =
    params.balanceSheet && typeof params.balanceSheet === 'object' && !Array.isArray(params.balanceSheet)
      ? (params.balanceSheet as Record<string, unknown>)
      : null;
  const cfObj =
    params.cashFlow && typeof params.cashFlow === 'object' && !Array.isArray(params.cashFlow)
      ? (params.cashFlow as Record<string, unknown>)
      : null;

  const scaleUnit = (u: unknown): number =>
    String(u ?? '').toLowerCase().includes('crore') ? 10_000_000 : 1;

  if (incObj && Array.isArray(incObj.income_statement)) {
    const incScale = scaleUnit(incObj.units_in);
    const cfScale = cfObj ? scaleUnit(cfObj.units_in) : incScale;
    const bsScale = bsObj ? scaleUnit(bsObj.units_in) : incScale;

    type HistPoint = { period?: string; value?: unknown; change?: unknown };
    const findCatHistory = (arr: unknown, catName: string): HistPoint[] => {
      if (!Array.isArray(arr)) return [];
      const hit = arr.find(
        (x) =>
          x &&
          typeof x === 'object' &&
          String((x as Record<string, unknown>).category ?? (x as Record<string, unknown>).particular ?? '')
            .toLowerCase() === catName.toLowerCase()
      ) as Record<string, unknown> | undefined;
      return Array.isArray(hit?.history) ? (hit.history as HistPoint[]) : [];
    };

    const revHist = findCatHistory(incObj.income_statement, 'revenue');
    const opHist = findCatHistory(incObj.income_statement, 'operating_profit');
    const patHist = findCatHistory(incObj.income_statement, 'net_profit');
    const ocfHist = cfObj ? findCatHistory(cfObj.cash_flow, 'operating') : [];
    const invHist = cfObj ? findCatHistory(cfObj.cash_flow, 'investing') : [];

    const periodMap = new Map<string, AnnualFinancialPoint>();
    const maxLen = Math.min(4, Math.max(revHist.length, patHist.length, ocfHist.length));
    for (let i = 0; i < maxLen; i += 1) {
      const refPeriod = revHist[i]?.period ?? patHist[i]?.period ?? ocfHist[i]?.period;
      const { fy, asOf } = parseUpstoxPeriod(refPeriod, i);
      const revRaw = toFiniteNum(revHist[i]?.value);
      const opRaw = toFiniteNum(opHist[i]?.value);
      const patRaw = toFiniteNum(patHist[i]?.value);
      const ocfRaw = toFiniteNum(ocfHist[i]?.value);
      periodMap.set(asOf, {
        fiscalYear: fy,
        asOfDate: asOf,
        revenue: revRaw !== null ? revRaw * incScale : null,
        netIncome: patRaw !== null ? patRaw * incScale : null,
        operatingCashFlow: ocfRaw !== null ? ocfRaw * cfScale : null,
        freeCashFlow: null,
        ebit: opRaw !== null ? opRaw * incScale : null,
      });
    }

    const annualHistory = Array.from(periodMap.values()).sort((a, b) =>
      a.asOfDate.localeCompare(b.asOfDate)
    );

    const rev0 = toFiniteNum(revHist[0]?.value);
    const rev1 = toFiniteNum(revHist[1]?.value);
    const op0 = toFiniteNum(opHist[0]?.value);
    const pat0 = toFiniteNum(patHist[0]?.value);
    const pat1 = toFiniteNum(patHist[1]?.value);
    const ocf0 = toFiniteNum(ocfHist[0]?.value);
    void invHist;

    if (operatingMarginPct === null && rev0 && rev0 > 0 && op0 !== null) {
      operatingMarginPct = roundUpstox((op0 / rev0) * 100, 2);
    }
    if (netProfitMarginPct === null && rev0 && rev0 > 0 && pat0 !== null) {
      netProfitMarginPct = roundUpstox((pat0 / rev0) * 100, 2);
    }

    let revenueGrowthPct = roundUpstox(toFiniteNum(revHist[0]?.change), 2);
    if (revenueGrowthPct === null && rev0 !== null && rev1 !== null && rev1 > 0) {
      revenueGrowthPct = roundUpstox(((rev0 - rev1) / rev1) * 100, 2);
    }

    let earningsGrowthPct = roundUpstox(toFiniteNum(patHist[0]?.change), 2);
    if (earningsGrowthPct === null && pat0 !== null && pat1 !== null && pat1 > 0) {
      earningsGrowthPct = roundUpstox(((pat0 - pat1) / pat1) * 100, 2);
    }

    const bsTopHist = Array.isArray(bsObj?.history) ? (bsObj.history as Array<Record<string, unknown>>) : [];
    const totalAssetsRaw = toFiniteNum(bsTopHist[0]?.total_asset);
    const totalLiabRaw = toFiniteNum(bsTopHist[0]?.total_liability);
    const currLiabHist = bsObj ? findCatHistory(bsObj.full_statement, 'Current Liabilities') : [];
    const nonCurrLiabHist = bsObj ? findCatHistory(bsObj.full_statement, 'Non-Current Liabilities') : [];
    const currLiabRaw = toFiniteNum(currLiabHist[0]?.value);
    const nonCurrLiabRaw = toFiniteNum(nonCurrLiabHist[0]?.value);

    if (debtToEquityRatio === null && totalAssetsRaw !== null && totalLiabRaw !== null && nonCurrLiabRaw !== null) {
      const equityRaw = totalAssetsRaw - totalLiabRaw;
      if (equityRaw > 0) {
        debtToEquityRatio = roundUpstox(nonCurrLiabRaw / equityRaw, 2);
      }
    }

    const latestPoint = annualHistory[annualHistory.length - 1];
    return {
      sector: typeof prof.sector === 'string' && prof.sector.trim() ? prof.sector.trim() : undefined,
      industry: typeof prof.industry === 'string' && prof.industry.trim() ? prof.industry.trim() : undefined,
      marketCap: toFiniteNum(prof.market_cap ?? prof.market_cap_inr ?? krObj.market_cap),
      peRatio,
      pbRatio,
      eps,
      roePct,
      debtToEquityRatio,
      operatingMarginPct,
      netProfitMarginPct,
      revenueGrowthPct,
      earningsGrowthPct,
      freeCashFlow: null,
      operatingCashFlow: ocf0 !== null ? ocf0 * cfScale : null,
      mostRecentQuarter: latestPoint?.asOfDate ?? null,
      lastFiscalYearEnd: latestPoint?.asOfDate ?? null,
      annualHistory,
      latestEBIT: op0 !== null ? op0 * incScale : null,
      latestTotalAssets: totalAssetsRaw !== null ? totalAssetsRaw * bsScale : null,
      latestCurrentLiabilities: currLiabRaw !== null ? currLiabRaw * bsScale : null,
      latestAnnualAsOf: latestPoint?.asOfDate ?? null,
      source: 'Upstox Company Fundamentals v2 (ISIN Filing)',
    };
  }

  // Fallback parser for row-array payloads (custom or unit-test fixtures)
  const extractRows = (payload: unknown): Array<Record<string, unknown>> => {
    if (Array.isArray(payload)) {
      return payload.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
    }
    if (payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>;
      for (const candidate of [p.statements, p.yearly, p.annual, p.data, p.rows]) {
        if (Array.isArray(candidate)) {
          return candidate.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
        }
      }
    }
    return [];
  };

  const incRows = extractRows(params.incomeStatement);
  const bsRows = extractRows(params.balanceSheet);
  const cfRows = extractRows(params.cashFlow);

  const pickRowNum = (row: Record<string, unknown> | undefined, ...keys: string[]): number | null => {
    if (!row) return null;
    for (const k of keys) {
      const val = toFiniteNum(row[k]);
      if (val !== null) return val;
    }
    const full = row.full_statement as Record<string, unknown> | undefined;
    if (full && typeof full === 'object') {
      for (const k of keys) {
        const val = toFiniteNum(full[k]);
        if (val !== null) return val;
      }
    }
    return null;
  };

  const pickRowYear = (row: Record<string, unknown>, idx: number): { fy: string; asOf: string } => {
    const rawDate = String(
      row.period_end_date ?? row.as_of_date ?? row.date ?? row.year ?? row.fiscal_year ?? ''
    ).trim();
    const yrMatch = rawDate.match(/(20\d{2})/);
    const yr = yrMatch ? yrMatch[1] : `FY-${idx}`;
    const iso = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : yrMatch ? `${yr}-03-31` : `${2025 - idx}-03-31`;
    return { fy: `FY${yr}`, asOf: iso };
  };

  const annualHistory: AnnualFinancialPoint[] = [];
  const maxYears = Math.min(4, Math.max(incRows.length, cfRows.length));
  for (let i = 0; i < maxYears; i += 1) {
    const inc = incRows[i];
    const cf = cfRows[i];
    const srcRow = inc ?? cf;
    if (!srcRow) continue;
    const { fy, asOf } = pickRowYear(srcRow, i);
    const revenue = pickRowNum(inc, 'revenue', 'total_revenue', 'sales', 'income_from_operations');
    const netIncome = pickRowNum(inc, 'net_profit', 'net_income', 'profit_after_tax', 'pat');
    const ebit = pickRowNum(inc, 'ebit', 'operating_profit', 'pbit');
    const ocf = pickRowNum(cf, 'operating_cash_flow', 'cash_from_operating_activity', 'ocf');
    const capex = pickRowNum(cf, 'capital_expenditure', 'capex', 'purchase_of_fixed_assets');
    const fcfDirect = pickRowNum(cf, 'free_cash_flow', 'fcf');
    const freeCashFlow =
      fcfDirect !== null ? fcfDirect : ocf !== null && capex !== null ? ocf - Math.abs(capex) : null;
    annualHistory.push({
      fiscalYear: fy,
      asOfDate: asOf,
      revenue,
      netIncome,
      operatingCashFlow: ocf,
      freeCashFlow,
      ebit,
    });
  }

  annualHistory.sort((a, b) => a.asOfDate.localeCompare(b.asOfDate));
  const latestInc = incRows[0];
  const prevInc = incRows[1];
  const latestBs = bsRows[0];
  const latestCf = cfRows[0];

  let revenueGrowthPct = roundUpstox(
    pickRatio('revenue_growth', 'revenue_growth_pct') ??
      pickRowNum(latestInc, 'revenue_growth_pct', 'yoy_revenue_growth'),
    2
  );
  if (revenueGrowthPct === null && latestInc && prevInc) {
    const revCurr = pickRowNum(latestInc, 'revenue', 'total_revenue', 'sales');
    const revPrev = pickRowNum(prevInc, 'revenue', 'total_revenue', 'sales');
    if (revCurr !== null && revPrev !== null && revPrev > 0) {
      revenueGrowthPct = roundUpstox(((revCurr - revPrev) / revPrev) * 100, 2);
    }
  }

  let earningsGrowthPct = roundUpstox(
    pickRatio('earnings_growth', 'profit_growth_pct') ??
      pickRowNum(latestInc, 'profit_growth_pct', 'yoy_profit_growth'),
    2
  );
  if (earningsGrowthPct === null && latestInc && prevInc) {
    const niCurr = pickRowNum(latestInc, 'net_profit', 'net_income', 'pat');
    const niPrev = pickRowNum(prevInc, 'net_profit', 'net_income', 'pat');
    if (niCurr !== null && niPrev !== null && niPrev > 0) {
      earningsGrowthPct = roundUpstox(((niCurr - niPrev) / niPrev) * 100, 2);
    }
  }

  const latestOCF = pickRowNum(latestCf, 'operating_cash_flow', 'cash_from_operating_activity', 'ocf');
  const latestCapex = pickRowNum(latestCf, 'capital_expenditure', 'capex');
  const latestFcfDirect = pickRowNum(latestCf, 'free_cash_flow', 'fcf');
  const freeCashFlow =
    latestFcfDirect !== null
      ? latestFcfDirect
      : latestOCF !== null && latestCapex !== null
        ? latestOCF - Math.abs(latestCapex)
        : null;

  const latestEBIT = pickRowNum(latestInc, 'ebit', 'operating_profit', 'pbit');
  const latestTotalAssets = pickRowNum(latestBs, 'total_assets', 'assets');
  const latestCurrentLiabilities = pickRowNum(latestBs, 'current_liabilities', 'total_current_liabilities');

  const marketCapRaw = toFiniteNum(prof.market_cap ?? prof.market_cap_inr ?? krObj.market_cap);
  const sector = typeof prof.sector === 'string' && prof.sector.trim() ? prof.sector.trim() : undefined;
  const industry = typeof prof.industry === 'string' && prof.industry.trim() ? prof.industry.trim() : undefined;

  const hasAny =
    peRatio !== null ||
    pbRatio !== null ||
    roePct !== null ||
    revenueGrowthPct !== null ||
    annualHistory.length > 0;

  if (!hasAny) return null;

  const latestPoint = annualHistory[annualHistory.length - 1];
  return {
    sector,
    industry,
    marketCap: marketCapRaw,
    peRatio,
    pbRatio,
    eps,
    roePct,
    debtToEquityRatio,
    operatingMarginPct,
    netProfitMarginPct,
    revenueGrowthPct,
    earningsGrowthPct,
    freeCashFlow,
    operatingCashFlow: latestOCF,
    mostRecentQuarter: latestPoint?.asOfDate ?? null,
    lastFiscalYearEnd: latestPoint?.asOfDate ?? null,
    annualHistory,
    latestEBIT,
    latestTotalAssets,
    latestCurrentLiabilities,
    latestAnnualAsOf: latestPoint?.asOfDate ?? null,
    source: 'Upstox Company Fundamentals v2 (ISIN Filing)',
  };
}

export class UpstoxClient {
  private readonly apiCache = new BoundedTtlCache<unknown>(120_000, 500);
  private readonly registryCache = new BoundedTtlCache<Map<string, { key: string; isin: string | null }>>(
    24 * 60 * 60 * 1000,
    4
  );
  private disabledUntilMs = 0;
  private readonly accessToken: string;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
  }

  get isAvailable(): boolean {
    return isUpstoxTokenConfigured(this.accessToken) && Date.now() >= this.disabledUntilMs;
  }

  private async fetchJson<T>(url: string, timeoutMs = 8000): Promise<T | null> {
    if (!this.isAvailable) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.accessToken.trim()}`,
        },
      });
      if (resp.status === 401 || resp.status === 403) {
        this.disabledUntilMs = Date.now() + 5 * 60 * 1000;
        console.warn('[Upstox] Access token rejected (401/403); falling back to Yahoo Finance for 5 minutes.');
        return null;
      }
      if (!resp.ok) {
        return null;
      }
      const json = (await resp.json()) as { status?: string; data?: T };
      if (json.status && json.status !== 'success') return null;
      return json.data ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadExchangeRegistry(exchange: 'NSE' | 'BSE'): Promise<Map<string, { key: string; isin: string | null }>> {
    return this.registryCache.getOrLoad(`bod:${exchange}`, async () => {
      const map = new Map<string, { key: string; isin: string | null }>();
      const url = `https://assets.upstox.com/market-quote/instruments/exchange/${exchange}.json.gz`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const resp = await fetch(url, { signal: controller.signal });
        if (!resp.ok) return map;
        const buf = Buffer.from(await resp.arrayBuffer());
        const decompressed = zlib.gunzipSync(buf).toString('utf-8');
        const rows = JSON.parse(decompressed) as UpstoxBodInstrumentRow[];
        for (const row of rows) {
          if (row.segment !== `${exchange}_EQ` || !row.trading_symbol || !row.instrument_key) continue;
          map.set(row.trading_symbol.toUpperCase(), {
            key: row.instrument_key,
            isin: row.isin ?? null,
          });
        }
      } catch {
        // Fallback smoothly when remote BOD registry fetch fails
      } finally {
        clearTimeout(timer);
      }
      return map;
    });
  }

  async resolveInstrumentKey(symbol: string): Promise<UpstoxResolvedInstrument | null> {
    const clean = symbol.trim().toUpperCase();
    const indexKey = INDEX_SYMBOL_TO_UPSTOX[clean];
    if (indexKey) {
      return {
        symbol: clean,
        instrumentKey: indexKey,
        isin: null,
        exchange: clean === '^BSESN' ? 'BSE' : 'NSE',
        isIndex: true,
      };
    }

    const curated = CURATED_INDIAN_STOCKS.find((s) => s.symbol === clean);
    if (curated?.isin) {
      const ex = curated.exchange === 'BSE' ? 'BSE' : 'NSE';
      return {
        symbol: clean,
        instrumentKey: `${ex}_EQ|${curated.isin}`,
        isin: curated.isin,
        exchange: ex,
        isIndex: false,
      };
    }

    if (!clean.endsWith('.NS') && !clean.endsWith('.BO')) {
      return null;
    }
    const exchange: 'NSE' | 'BSE' = clean.endsWith('.BO') ? 'BSE' : 'NSE';
    const shortSym = clean.replace(/\.(NS|BO)$/i, '');
    const registry = await this.loadExchangeRegistry(exchange);
    const hit = registry.get(shortSym);
    if (!hit) return null;

    return {
      symbol: clean,
      instrumentKey: hit.key,
      isin: hit.isin,
      exchange,
      isIndex: false,
    };
  }

  async getMarketQuotes(instrumentKeys: string[]): Promise<Map<string, UpstoxQuoteEntry>> {
    const result = new Map<string, UpstoxQuoteEntry>();
    if (!this.isAvailable || instrumentKeys.length === 0) return result;

    const uniqueKeys = Array.from(new Set(instrumentKeys));
    const chunkSize = 250;
    for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
      const slice = uniqueKeys.slice(i, i + chunkSize);
      const joined = encodeURIComponent(slice.join(','));
      const data = await this.fetchJson<Record<string, Record<string, unknown>>>(
        `${UPSTOX_BASE_URL}/v3/market-quote/quotes?instrument_key=${joined}`
      );
      if (!data) continue;

      for (const [respKey, raw] of Object.entries(data)) {
        const instKey = String(raw.instrument_token ?? respKey);
        const ohlc = (raw.ohlc ?? {}) as Record<string, unknown>;
        const lastPrice = roundUpstox(toFiniteNum(raw.last_price), 2);
        const netChg = toFiniteNum(raw.net_change);
        const ohlcClose = toFiniteNum(ohlc.close);
        const prevClose =
          lastPrice !== null && netChg !== null
            ? roundUpstox(lastPrice - netChg, 2)
            : roundUpstox(ohlcClose, 2);

        const tsRaw = raw.timestamp ?? raw.last_trade_time;
        let isoTs: string | null = null;
        if (typeof tsRaw === 'number' && Number.isFinite(tsRaw)) {
          isoTs = new Date(tsRaw > 1e12 ? tsRaw : tsRaw * 1000).toISOString();
        } else if (typeof tsRaw === 'string' && Number.isFinite(Date.parse(tsRaw))) {
          isoTs = new Date(tsRaw).toISOString();
        }

        const entry: UpstoxQuoteEntry = {
          instrumentKey: instKey,
          symbol: String(raw.symbol ?? ''),
          lastPrice,
          previousClose: prevClose,
          open: roundUpstox(toFiniteNum(ohlc.open), 2),
          dayHigh: roundUpstox(toFiniteNum(ohlc.high), 2),
          dayLow: roundUpstox(toFiniteNum(ohlc.low), 2),
          volume: toFiniteNum(raw.volume),
          timestamp: isoTs,
        };
        result.set(instKey, entry);
        result.set(respKey, entry);
      }
    }

    return result;
  }

  async getHistoricalCandles(
    instrumentKey: string,
    unit: 'minutes' | 'hours' | 'days' | 'weeks' | 'months',
    interval: number,
    toDate: string,
    fromDate: string
  ): Promise<OHLCVBar[]> {
    const cacheKey = `candles:${instrumentKey}:${unit}:${interval}:${toDate}:${fromDate}`;
    return this.apiCache.getOrLoad(
      cacheKey,
      async () => {
        const url = `${UPSTOX_BASE_URL}/v3/historical-candle/${encodeURIComponent(instrumentKey)}/${unit}/${interval}/${toDate}/${fromDate}`;
        const data = await this.fetchJson<{ candles?: unknown }>(url, 10000);
        return normalizeUpstoxCandles(data?.candles, unit === 'minutes' || unit === 'hours');
      },
      { ttlMs: 120_000, shouldCache: (bars) => bars.length > 0 }
    );
  }

  async getIntradayCandles(
    instrumentKey: string,
    unit: 'minutes' | 'hours' = 'minutes',
    interval = 5
  ): Promise<OHLCVBar[]> {
    const cacheKey = `intraday:${instrumentKey}:${unit}:${interval}`;
    return this.apiCache.getOrLoad(
      cacheKey,
      async () => {
        const url = `${UPSTOX_BASE_URL}/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/${unit}/${interval}`;
        const data = await this.fetchJson<{ candles?: unknown }>(url, 8000);
        return normalizeUpstoxCandles(data?.candles, true);
      },
      { ttlMs: 45_000, shouldCache: (bars) => bars.length > 0 }
    );
  }

  async getFundamentalBundle(isin: string): Promise<RawYahooFundamentalBundle | null> {
    if (!this.isAvailable || !isin) return null;
    const cacheKey = `fund:${isin}`;
    return this.apiCache.getOrLoad(
      cacheKey,
      async () => {
        const enc = encodeURIComponent(isin);
        const [kr, inc, bs, cf, prof] = await Promise.all([
          this.fetchJson<Record<string, unknown> | Array<Record<string, unknown>>>(
            `${UPSTOX_BASE_URL}/v2/fundamentals/${enc}/key-ratios`
          ),
          this.fetchJson<unknown>(`${UPSTOX_BASE_URL}/v2/fundamentals/${enc}/income-statement?type=consolidated&time_period=yearly&fs=true`),
          this.fetchJson<unknown>(`${UPSTOX_BASE_URL}/v2/fundamentals/${enc}/balance-sheet?type=consolidated&fs=true`),
          this.fetchJson<unknown>(`${UPSTOX_BASE_URL}/v2/fundamentals/${enc}/cash-flow?type=consolidated`),
          this.fetchJson<Record<string, unknown>>(`${UPSTOX_BASE_URL}/v2/fundamentals/${enc}/profile`),
        ]);
        return mapUpstoxFundamentalsToBundle({
          keyRatios: kr,
          incomeStatement: inc,
          balanceSheet: bs,
          cashFlow: cf,
          profile: prof,
        });
      },
      { ttlMs: 900_000 }
    );
  }

  async getInstrumentNews(instrumentKeys: string[]): Promise<UpstoxNewsEntry[]> {
    if (!this.isAvailable || instrumentKeys.length === 0) return [];
    const slice = instrumentKeys.slice(0, 30);
    const cacheKey = `news:${slice.join(',')}`;
    return this.apiCache.getOrLoad(
      cacheKey,
      async () => {
        const qs = encodeURIComponent(slice.join(','));
        const data = await this.fetchJson<Record<string, Array<Record<string, unknown>>>>(
          `${UPSTOX_BASE_URL}/v2/news?category=instrument_keys&instrument_keys=${qs}&page_size=50`
        );
        if (!data) return [];
        const entries: UpstoxNewsEntry[] = [];
        for (const list of Object.values(data)) {
          if (!Array.isArray(list)) continue;
          for (const item of list) {
            const headline = String(item.heading ?? item.headline ?? item.title ?? '').trim();
            const url = String(item.article_link ?? item.article_url ?? item.url ?? '').trim();
            if (!headline || !url) continue;
            const summary = String(item.summary ?? headline).trim();
            const ts = toFiniteNum(item.published_time ?? item.published_timestamp);
            entries.push({
              headline,
              summary,
              articleUrl: url,
              publishedAt: ts !== null ? new Date(ts > 1e12 ? ts : ts * 1000).toISOString() : null,
            });
          }
        }
        return entries;
      },
      { ttlMs: 300_000 }
    );
  }
}
