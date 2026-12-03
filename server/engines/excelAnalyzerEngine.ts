import ExcelJS from 'exceljs';
import type {
  ExcelAnalyzedStock,
  ExcelAnalyzeRequest,
  ExcelAnalyzeResponse,
  ExcelColumnMappingEntry,
  ExcelDataConsistencyAudit,
  ExcelDataFreshnessAudit,
  ExcelDerivedMetrics,
  ExcelMappableFieldKey,
  ExcelOptionalHistoryKey,
  ExcelParameterAuditItem,
  ExcelParameterKey,
  ExcelPillarBreakdown,
  ExcelPillarKey,
  ExcelSizeCategory,
  ExcelStrategyPreset,
  ExcelViewGroup,
} from '../../src/types/excel.ts';
import {
  BETA_LONG_TERM_INTERVALS,
  BETA_SWING_INTERVALS,
  clampNumber,
  classifyByIntervals,
  compute52WeekPositionPct,
  computeCandleStrengthPct,
  computeCompositeBeta,
  computeDepreciationPctOfSales,
  computeEarningsYieldPct,
  computeEffectiveTaxRatePct,
  computeImpliedRoePct,
  computeMedian,
  computeOrderBookBuyPressurePct,
  computePeerPercentile,
  computePivotPositionRatio,
  CURRENT_RATIO_FALLBACK_INTERVALS,
  DIV_YIELD_FALLBACK_INTERVALS,
  GROSS_MARGIN_FALLBACK_INTERVALS,
  IMPLIED_ROE_INTERVALS,
  ORDER_BOOK_DAMPENED_INTERVALS,
  PAT_MARGIN_FALLBACK_INTERVALS,
  PB_FALLBACK_INTERVALS,
  PE_FALLBACK_INTERVALS,
  QOQ_HOLDING_CHANGE_INTERVALS,
  RANGE_52W_LONG_TERM_INTERVALS,
  RANGE_52W_SWING_INTERVALS,
  type IntervalRule,
} from '../../src/utils/excelMath.ts';
import {
  EVIDENCE_QUALITY_DISCLAIMER,
  EXCEL_39_PARAMETERS,
  EXCEL_PARAM_BY_KEY,
  EXCEL_PILLAR_META,
  normalizePillarWeights,
  rescoreExcelStocksWithWeights,
  sanitizeSpreadsheetCell,
} from '../../src/utils/excelRescore.ts';

export const MAX_EXCEL_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_EXCEL_ROWS = 2000;

interface ParsedSheetGrid {
  name: string;
  rows: unknown[][];
}

interface ParsedWorkbookResult {
  sheetNames: string[];
  activeSheet: string;
  rows: unknown[][];
}

const IDENTIFIER_FIELDS = new Set<ExcelMappableFieldKey>([
  'SYMBOL',
  'COMPANY',
  'EXCHANGE',
  'SECTOR',
  'AS_OF_DATE',
  'LTP',
]);
const OPTIONAL_HISTORY_FIELDS = new Set<ExcelMappableFieldKey>([
  'EPS_GROWTH',
  'FII_CHG',
  'DII_CHG',
  'PROMOTER_CHG',
]);
const PIVOT_HELPER_FIELDS = new Set<ExcelMappableFieldKey>(['S1', 'R1', 'S2', 'R2', 'S3', 'R3']);

function normalizeHeaderToken(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[_\-()[\]:/\\]/g, '');
}

const HEADER_ALIAS_MAP: Record<string, ExcelMappableFieldKey> = (() => {
  const map: Record<string, ExcelMappableFieldKey> = {};
  const register = (field: ExcelMappableFieldKey, aliases: string[]) => {
    map[normalizeHeaderToken(field)] = field;
    for (const alias of aliases) {
      map[normalizeHeaderToken(alias)] = field;
    }
  };

  // Identifiers & Metadata
  register('SYMBOL', [
    'SCRIP',
    'SCRIPNAME',
    'SCRIPCODE',
    'TICKER',
    'STOCK',
    'STOCKSYMBOL',
    'TRADINGSYMBOL',
    'NSESYMBOL',
    'BSESYMBOL',
    'SYMBOLNAME',
    'INSTRUMENT',
    'CODE',
  ]);
  register('COMPANY', [
    'COMPANYNAME',
    'NAME',
    'STOCKNAME',
    'SECURITYNAME',
    'DESCRIPTION',
    'FULLNAME',
  ]);
  register('EXCHANGE', ['EXCH', 'MKT', 'MARKET', 'SEGMENT']);
  register('SECTOR', ['INDUSTRY', 'SECTORNAME', 'INDUSTRYGROUP', 'GICSSECTOR']);
  register('AS_OF_DATE', ['DATE', 'ASOFDATE', 'TIMESTAMP', 'TRADE_DATE', 'TRADEDATE', 'OBSERVATIONDATE', 'DATA_DATE']);
  register('LTP', [
    'LASTPRICE',
    'CMP',
    'PRICE',
    'CLOSE',
    'CLOSEPRICE',
    'CURRENTPRICE',
    'LASTTRADEDPRICE',
    'LAST',
    'RATE',
  ]);

  // Optional Historical Growth / Quarterly Holding Change Columns
  register('EPS_GROWTH', ['EPSGROWTH', 'EPSGROWTH%', 'EPSYOY', 'EPSYOY%', 'EARNINGSGROWTH']);
  register('FII_CHG', ['FIICHG', 'FIIQOQ', 'FIIQOQ%', 'FIICHANGE', 'FII_CHANGE', 'DELTAFII']);
  register('DII_CHG', ['DIICHG', 'DIIQOQ', 'DIIQOQ%', 'DIICHANGE', 'DII_CHANGE', 'DELTADII']);
  register('PROMOTER_CHG', [
    'PROMOTERCHG',
    'PROMOTERQOQ',
    'PROMOTERCHANGE',
    'INDIAN_CHG',
    'INDIANCHG',
    'INDIANQOQ',
  ]);

  // Default View (8)
  register('TTQ', ['TOTALTRADEDQTY', 'TOTALTRADEDQUANTITY', 'TRADEDQTY', 'VOLUME', 'VOL', 'QTY']);
  register('OPEN', ['OPENPRICE', 'DAYOPEN']);
  register('TTV', ['TOTALTRADEDVALUE', 'TRADEDVALUE', 'TURNOVER', 'VALUE', 'TRADEDTURNOVER']);
  register('PRECLS', ['PREVCLOSE', 'PREVIOUSCLOSE', 'PCLOSE', 'PREVCLS', 'PREVCLOSING', 'PRVCLS']);
  register('HIGH', ['DAYHIGH', 'HIGHPRICE']);
  register('LOW', ['DAYLOW', 'LOWPRICE']);
  register('WTAVG', ['VWAP', 'WEIGHTEDAVG', 'WEIGHTEDAVERAGE', 'AVGPRICE', 'ATP', 'AVGRATE']);
  register('T+1', ['T1', 'TPLUS1', 'SETTLEMENT', 'SETTLEMENTCYCLE']);

  // Financials View (10)
  register('GROSSPROFIT', ['GROSS_PROFIT', 'GP', 'GROSSPROFITCR']);
  register('SALES', ['REVENUE', 'NETSALES', 'TOTALSALES', 'TOPLINE', 'SALESCR']);
  register('NIFTYWEIGHTAGE', ['NIFTYWEIGHT', 'NIFTYWT', 'NIFTY50WEIGHT', 'INDEXWEIGHTAGE']);
  register('DEPRECIATION', ['DEPR', 'DEP']);
  register('CURRRATIO', ['CURRENTRATIO', 'CURRENT_RATIO', 'CR']);
  register('QPAT', ['QUARTERLYPAT', 'QTRPAT', 'PAT', 'NETPROFIT', 'QUARTERPAT']);
  register('BETA12', ['BETA12M', '12MBETA', 'BETA1Y', 'BETA_12']);
  register('BETA6', ['BETA6M', '6MBETA', 'BETA_6']);
  register('TAXCHARGES', ['TAX', 'TAXEXPENSE', 'TAXES', 'TAX_CHARGES']);
  register('BETA3', ['BETA3M', '3MBETA', 'BETA_3', 'BETA']);

  // Historical View (3)
  register('52WKLOW', ['52WLOW', '52WEEKLOW', '52WKL', 'YEARLOW', '52WL']);
  register('52WKHIGH', ['52WHIGH', '52WEEKHIGH', '52WKH', 'YEARHIGH', '52WH']);
  register('INTRADAYRANK', ['INTRARANK', 'INTRA_RANK', 'RANKINTRADAY']);

  // Share Holding Pattern View (5)
  register('INDIAN%AGE', [
    'INDIAN%',
    'INDIANPCT',
    'INDIANHOLDING',
    'INDIANPERCENTAGE',
    'PROMOTER%AGE',
    'PROMOTER%',
    'PROMOTERHOLDING',
  ]);
  register('OTHER%AGE', ['OTHER%', 'OTHERPCT', 'OTHERHOLDING', 'PUBLIC%', 'RETAIL%']);
  register('FII%AGE', ['FII%', 'FIIPCT', 'FIIHOLDING', 'FIIPERCENTAGE', 'FPI%', 'FPI%AGE']);
  register('FOREIGN%AGE', ['FOREIGN%', 'FOREIGNPCT', 'FOREIGNHOLDING', 'FOREIGNPERCENTAGE']);
  register('DII%AGE', ['DII%', 'DIIPCT', 'DIIHOLDING', 'DIIPERCENTAGE', 'MF%', 'INSTITUTIONAL%']);

  // Fundamental View (13)
  register('FACEVALUE', ['FV', 'FACE_VALUE']);
  register('BV', ['BOOKVALUE', 'BVPS', 'BOOKVALUEPERSHARE', 'BOOK_VALUE']);
  register('PROPOSEDDIV.', ['PROPOSEDDIV', 'PROPOSEDDIVIDEND', 'PROPDIV', 'DIVIDEND']);
  register('S1-R1', ['S1R1', 'S1/R1', 'PIVOT1', 'S1_R1']);
  register('MKTCAP', ['MARKETCAP', 'MCAP', 'MARKETCAPITALIZATION', 'MKTCAPCR']);
  register('LTQ', ['LASTTRADEDQTY', 'LASTQTY']);
  register('S3-R3', ['S3R3', 'S3/R3', 'PIVOT3', 'S3_R3']);
  register('TBQ', ['TOTALBUYQTY', 'BUYQTY', 'TOTBUYQTY', 'BIDQTY']);
  register('S2-R2', ['S2R2', 'S2/R2', 'PIVOT2', 'S2_R2']);
  register('DIV.YIELD', ['DIVYIELD', 'DIVIDENDYIELD', 'DIVYIELD%', 'DY']);
  register('EPS', ['EARNINGSPERSHARE', 'TTMEPS', 'EPSINR']);
  register('TSQ', ['TOTALSELLQTY', 'SELLQTY', 'TOTSELLQTY', 'ASKQTY']);
  register('PE', ['PERATIO', 'P/E', 'PE_RATIO', 'PRICETOEARNINGS', 'TTMPE']);

  // Optional split pivot columns
  register('S1', ['SUPPORT1']);
  register('R1', ['RESISTANCE1']);
  register('S2', ['SUPPORT2']);
  register('R2', ['RESISTANCE2']);
  register('S3', ['SUPPORT3']);
  register('R3', ['RESISTANCE3']);

  return map;
})();

export function mapHeaderToCanonicalField(header: string): ExcelMappableFieldKey {
  const cleaned = header.trim();
  if (!cleaned) return 'IGNORE';
  const normalized = normalizeHeaderToken(cleaned);
  if (HEADER_ALIAS_MAP[normalized]) return HEADER_ALIAS_MAP[normalized];
  const stripped = normalized.replace(/[.%,]/g, '');
  if (HEADER_ALIAS_MAP[stripped]) return HEADER_ALIAS_MAP[stripped];
  return 'IGNORE';
}

function getFieldViewGroup(
  field: ExcelMappableFieldKey
): ExcelViewGroup | 'Optional History' | 'Ignored' {
  if (field === 'IGNORE') return 'Ignored';
  if (IDENTIFIER_FIELDS.has(field)) return 'Identifier';
  if (OPTIONAL_HISTORY_FIELDS.has(field)) return 'Optional History';
  if (PIVOT_HELPER_FIELDS.has(field)) return 'Fundamental View';
  const def = EXCEL_PARAM_BY_KEY[field as ExcelParameterKey];
  return def ? def.viewGroup : 'Ignored';
}

export function parseFlexibleNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return null;

  let text = String(raw).trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  if (['-', '--', 'NA', 'N/A', 'NIL', 'NULL', 'NAN'].includes(upper)) return null;

  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1).trim();
  }

  text = text
    .replace(/₹/g, '')
    .replace(/^RS\.?/i, '')
    .replace(/^INR/i, '')
    .replace(/,/g, '')
    .replace(/%/g, '')
    .trim();

  let multiplier = 1;
  const suffixMatch = text.match(/^([+-]?\d*\.?\d+)\s*(CRORES?|CR\.?|LAKHS?|LAC|L|K|M|B|BN|TN)?$/i);
  if (suffixMatch) {
    const baseNum = Number(suffixMatch[1]);
    if (!Number.isFinite(baseNum)) return null;
    const suffix = (suffixMatch[2] || '').toUpperCase().replace(/\./g, '');
    if (suffix === 'CR' || suffix === 'CRORE' || suffix === 'CRORES') multiplier = 1;
    else if (suffix === 'L' || suffix === 'LAC' || suffix === 'LAKH' || suffix === 'LAKHS') multiplier = 0.01;
    else if (suffix === 'K') multiplier = 1_000;
    else if (suffix === 'M') multiplier = 1_000_000;
    else if (suffix === 'B' || suffix === 'BN') multiplier = 1_000_000_000;
    const val = baseNum * multiplier;
    return negative ? -Math.abs(val) : val;
  }

  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  return negative ? -Math.abs(parsed) : parsed;
}

export function parsePivotPair(raw: unknown): { support: number; resistance: number } | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const cleaned = text.replace(/₹/g, '').replace(/,/g, '');
  const matches = cleaned.match(/-?\d+(?:\.\d+)?/g);
  if (!matches || matches.length < 2) return null;
  const first = Number(matches[0]);
  const second = Number(matches[1]);
  if (!Number.isFinite(first) || !Number.isFinite(second) || first <= 0 || second <= 0) return null;
  return {
    support: Math.min(first, second),
    resistance: Math.max(first, second),
  };
}

export function parseObservationDate(raw: unknown): Date | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;
  const str = String(raw).trim();
  if (!str) return null;

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const d = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3])));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  // Indian DD-MM-YYYY or DD/MM/YYYY
  const inMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (inMatch) {
    const d = new Date(Date.UTC(Number(inMatch[3]), Number(inMatch[2]) - 1, Number(inMatch[1])));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

export function evaluateFreshness(
  asOfDateRaw: string | null,
  referenceNow: Date = new Date()
): ExcelDataFreshnessAudit {
  if (!asOfDateRaw) {
    return {
      status: 'unverified_timestamp',
      asOfDate: null,
      ageDays: null,
      label: 'Unverified Timestamp (no observation date column)',
    };
  }
  const parsed = parseObservationDate(asOfDateRaw);
  if (!parsed) {
    return {
      status: 'unverified_timestamp',
      asOfDate: null,
      ageDays: null,
      label: 'Unverified Timestamp (unparseable observation date)',
    };
  }
  const isoDate = parsed.toISOString().slice(0, 10);
  const diffMs = referenceNow.getTime() - parsed.getTime();
  const ageDays = Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
  if (diffMs < -24 * 60 * 60 * 1000) {
    return {
      status: 'unverified_timestamp',
      asOfDate: isoDate,
      ageDays: null,
      label: `Unverified Timestamp (future date ${isoDate})`,
    };
  }
  if (ageDays <= 3) {
    return {
      status: 'verified_fresh',
      asOfDate: isoDate,
      ageDays,
      label: `Verified Fresh (${isoDate}, ${ageDays}d old)`,
    };
  }
  if (ageDays <= 14) {
    return {
      status: 'verified_recent',
      asOfDate: isoDate,
      ageDays,
      label: `Verified Recent (${isoDate}, ${ageDays}d old)`,
    };
  }
  return {
    status: 'verified_stale',
    asOfDate: isoDate,
    ageDays,
    label: `Stale Snapshot (${isoDate}, ${ageDays}d old)`,
  };
}

function classifySizeCategory(mktCap: number | undefined): ExcelSizeCategory {
  if (mktCap === undefined || !Number.isFinite(mktCap) || mktCap <= 0) return 'Unclassified';
  // Standard Indian SEBI-aligned Market Cap tiers (assumed in ₹ Crores, standard for NSE/BSE broker terminals)
  if (mktCap >= 20000) return 'Large Cap';
  if (mktCap >= 5000) return 'Mid Cap';
  if (mktCap >= 500) return 'Small Cap';
  return 'Micro Cap';
}

function normalizeSectorName(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  return cleaned;
}

function isBfsiSector(sector: string | null): boolean {
  if (!sector) return false;
  return /(bank|nbfc|bfsi|financial|insurance|lending|finance)/i.test(sector);
}

interface SectorFallbackProfile {
  label: string;
  peIntervals: readonly IntervalRule[];
  pbIntervals: readonly IntervalRule[];
  skipCurrentRatio?: boolean;
  skipGrossMargin?: boolean;
}

function getSectorFallbackProfile(sector: string | null): SectorFallbackProfile {
  if (!sector) {
    return {
      label: 'Fallback Absolute Benchmark (No Sector Column)',
      peIntervals: PE_FALLBACK_INTERVALS,
      pbIntervals: PB_FALLBACK_INTERVALS,
    };
  }
  if (isBfsiSector(sector)) {
    return {
      label: `Sector Fallback (${sector} — BFSI)`,
      peIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 20, label: 'PE <= 0' },
        { min: 0, minInclusive: false, max: 12, score: 86, label: '0 < PE < 12' },
        { min: 12, max: 18, score: 78, label: '12 <= PE < 18' },
        { min: 18, max: 25, score: 62, label: '18 <= PE < 25' },
        { min: 25, max: 35, score: 44, label: '25 <= PE < 35' },
        { min: 35, max: null, score: 26, label: 'PE >= 35' },
      ],
      pbIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 18, label: 'P/B <= 0' },
        { min: 0, minInclusive: false, max: 1.5, score: 84, label: '0 < P/B < 1.5' },
        { min: 1.5, max: 2.8, score: 74, label: '1.5 <= P/B < 2.8' },
        { min: 2.8, max: 4.2, score: 56, label: '2.8 <= P/B < 4.2' },
        { min: 4.2, max: null, score: 34, label: 'P/B >= 4.2' },
      ],
      skipCurrentRatio: true,
      skipGrossMargin: true,
    };
  }
  if (/(it|software|tech|technology)/i.test(sector)) {
    return {
      label: `Sector Fallback (${sector} — IT Services)`,
      peIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 20, label: 'PE <= 0' },
        { min: 0, minInclusive: false, max: 20, score: 84, label: '0 < PE < 20' },
        { min: 20, max: 28, score: 76, label: '20 <= PE < 28' },
        { min: 28, max: 38, score: 62, label: '28 <= PE < 38' },
        { min: 38, max: 52, score: 46, label: '38 <= PE < 52' },
        { min: 52, max: null, score: 28, label: 'PE >= 52' },
      ],
      pbIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 18, label: 'P/B <= 0' },
        { min: 0, minInclusive: false, max: 4.5, score: 80, label: '0 < P/B < 4.5' },
        { min: 4.5, max: 8.5, score: 68, label: '4.5 <= P/B < 8.5' },
        { min: 8.5, max: 14.0, score: 54, label: '8.5 <= P/B < 14' },
        { min: 14.0, max: null, score: 34, label: 'P/B >= 14' },
      ],
    };
  }
  if (/(fmcg|consumer|staples)/i.test(sector)) {
    return {
      label: `Sector Fallback (${sector} — FMCG)`,
      peIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 20, label: 'PE <= 0' },
        { min: 0, minInclusive: false, max: 28, score: 84, label: '0 < PE < 28' },
        { min: 28, max: 40, score: 74, label: '28 <= PE < 40' },
        { min: 40, max: 55, score: 58, label: '40 <= PE < 55' },
        { min: 55, max: null, score: 34, label: 'PE >= 55' },
      ],
      pbIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 18, label: 'P/B <= 0' },
        { min: 0, minInclusive: false, max: 6.0, score: 78, label: '0 < P/B < 6' },
        { min: 6.0, max: 11.0, score: 64, label: '6 <= P/B < 11' },
        { min: 11.0, max: 18.0, score: 48, label: '11 <= P/B < 18' },
        { min: 18.0, max: null, score: 32, label: 'P/B >= 18' },
      ],
    };
  }
  if (/(utilit|power|oil|gas|energy|metals|mining)/i.test(sector)) {
    return {
      label: `Sector Fallback (${sector} — Cyclical/Utilities)`,
      peIntervals: [
        { min: null, max: 0, maxInclusive: true, score: 20, label: 'PE <= 0' },
        { min: 0, minInclusive: false, max: 11, score: 86, label: '0 < PE < 11' },
        { min: 11, max: 17, score: 76, label: '11 <= PE < 17' },
        { min: 17, max: 25, score: 60, label: '17 <= PE < 25' },
        { min: 25, max: 35, score: 42, label: '25 <= PE < 35' },
        { min: 35, max: null, score: 26, label: 'PE >= 35' },
      ],
      pbIntervals: PB_FALLBACK_INTERVALS,
    };
  }
  return {
    label: `Fallback Absolute Benchmark (${sector}, <5 sector peers)`,
    peIntervals: PE_FALLBACK_INTERVALS,
    pbIntervals: PB_FALLBACK_INTERVALS,
  };
}

function extractExcelJsCellValue(cell: ExcelJS.Cell): unknown {
  const val = cell.value;
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val) {
      const result = (val as { result?: unknown }).result;
      if (typeof result === 'number' || typeof result === 'string' || typeof result === 'boolean') {
        return result;
      }
      return null;
    }
    if ('richText' in val && Array.isArray((val as { richText?: Array<{ text?: string }> }).richText)) {
      return (val as { richText: Array<{ text?: string }> }).richText
        .map((chunk) => chunk.text ?? '')
        .join('');
    }
    if ('text' in val && typeof (val as { text?: unknown }).text === 'string') {
      return (val as { text: string }).text;
    }
  }
  return cell.text ? cell.text.trim() : null;
}

function parseDelimitedText(text: string): unknown[][] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = normalized.split('\n').find((l) => l.trim().length > 0) ?? '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delimiter = tabCount >= commaCount && tabCount > 0 ? '\t' : semiCount > commaCount ? ';' : ',';

  const rows: unknown[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(current.trim());
      current = '';
    } else if (ch === '\n') {
      row.push(current.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      current = '';
      if (rows.length > MAX_EXCEL_ROWS + 25) break;
    } else {
      current += ch;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function parseHtmlTableXls(html: string): unknown[][] {
  const rows: unknown[][] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const cells: string[] = [];
    const tdRegex = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(trMatch[1])) !== null) {
      cells.push(decodeHtmlEntities(tdMatch[1]));
    }
    if (cells.some((c) => c.length > 0)) rows.push(cells);
    if (rows.length > MAX_EXCEL_ROWS + 25) break;
  }
  return rows;
}

export async function parseWorkbookBuffer(params: {
  fileName: string;
  buffer: Buffer;
  requestedSheet?: string;
}): Promise<ParsedWorkbookResult> {
  const { fileName, buffer, requestedSheet } = params;
  if (buffer.length === 0) throw new Error('Uploaded file is empty.');
  if (buffer.length > MAX_EXCEL_FILE_BYTES) {
    throw new Error('Uploaded file exceeds the 10 MB security size limit.');
  }

  const lowerName = fileName.toLowerCase();
  const isZipXlsx = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOleBinaryXls =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (lowerName.endsWith('.xlsx') || isZipXlsx) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const sheets: ParsedSheetGrid[] = [];
    workbook.eachSheet((ws) => {
      const grid: unknown[][] = [];
      const rowLimit = Math.min(ws.rowCount, MAX_EXCEL_ROWS + 25);
      for (let r = 1; r <= rowLimit; r += 1) {
        const wsRow = ws.getRow(r);
        const colCount = Math.min(wsRow.cellCount || ws.columnCount || 0, 120);
        const values: unknown[] = [];
        let hasValue = false;
        for (let c = 1; c <= colCount; c += 1) {
          const v = extractExcelJsCellValue(wsRow.getCell(c));
          if (v !== null && String(v).trim() !== '') hasValue = true;
          values.push(v);
        }
        if (hasValue) grid.push(values);
      }
      if (grid.length > 0) sheets.push({ name: ws.name, rows: grid });
    });

    if (sheets.length === 0) {
      throw new Error('No populated worksheets were found in the uploaded Excel file.');
    }

    const active =
      (requestedSheet ? sheets.find((s) => s.name === requestedSheet) : null) ?? sheets[0];
    return {
      sheetNames: sheets.map((s) => s.name),
      activeSheet: active.name,
      rows: active.rows,
    };
  }

  if (isOleBinaryXls) {
    throw new Error(
      'Legacy binary .xls (BIFF8) files are blocked for security. Please re-save as Excel Workbook (.xlsx) or .csv and upload again.'
    );
  }

  const text = buffer.toString('utf8');
  if (/<table\b/i.test(text) && /<tr\b/i.test(text)) {
    const htmlRows = parseHtmlTableXls(text);
    if (htmlRows.length === 0) {
      throw new Error('Could not extract table rows from the uploaded .xls file.');
    }
    return { sheetNames: ['Marketwatch'], activeSheet: 'Marketwatch', rows: htmlRows };
  }

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.xls')) {
    const delimitedRows = parseDelimitedText(text);
    if (delimitedRows.length === 0) {
      throw new Error('Uploaded CSV/spreadsheet contains no readable rows.');
    }
    return { sheetNames: ['Sheet1'], activeSheet: 'Sheet1', rows: delimitedRows };
  }

  throw new Error('Unsupported file format. Please upload a .xlsx, .csv, or broker .xls table export.');
}

function detectHeaderRowIndex(rows: unknown[][]): number {
  const scanCount = Math.min(rows.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < scanCount; i += 1) {
    const row = rows[i];
    let recognizedCount = 0;
    let nonEmptyCount = 0;
    for (const cell of row) {
      const str = String(cell ?? '').trim();
      if (!str) continue;
      nonEmptyCount += 1;
      if (mapHeaderToCanonicalField(str) !== 'IGNORE') recognizedCount += 1;
    }
    const score = recognizedCount * 10 + Math.min(nonEmptyCount, 8);
    if (score > bestScore && nonEmptyCount >= 2) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function clampScore(val: number): number {
  return Number(clampNumber(val, 5, 98).toFixed(1));
}

function verdictFromScore(score: number): 'positive' | 'neutral' | 'negative' {
  if (score >= 64) return 'positive';
  if (score < 44) return 'negative';
  return 'neutral';
}

function formatNumDisplay(val: number, suffix = ''): string {
  const abs = Math.abs(val);
  const formatted =
    abs >= 1000
      ? val.toLocaleString('en-IN', { maximumFractionDigits: 2 })
      : Number.isInteger(val)
        ? String(val)
        : val.toFixed(2);
  return `${formatted}${suffix}`;
}

interface ExtractedRowRecord {
  rowNumber: number;
  symbol: string;
  companyName: string;
  exchange: string | null;
  sector: string | null;
  asOfDateRaw: string | null;
  explicitLtp: number | null;
  rawNumeric: Partial<Record<ExcelParameterKey | ExcelOptionalHistoryKey, number>>;
  rawString: Partial<Record<ExcelParameterKey, string>>;
  pivots: {
    s1: number | null;
    r1: number | null;
    s2: number | null;
    r2: number | null;
    s3: number | null;
    r3: number | null;
  };
}

function resolveReferencePrice(rec: ExtractedRowRecord): {
  price: number | null;
  source: string | null;
} {
  const n = rec.rawNumeric;
  if (rec.explicitLtp !== null && rec.explicitLtp > 0) {
    return { price: rec.explicitLtp, source: 'LTP' };
  }
  if (n.WTAVG !== undefined && n.WTAVG > 0) {
    return { price: n.WTAVG, source: 'WTAVG' };
  }
  if (n.HIGH !== undefined && n.LOW !== undefined && n.HIGH > 0 && n.LOW > 0) {
    return { price: Number(((n.HIGH + n.LOW) / 2).toFixed(2)), source: 'Mid(HIGH,LOW)' };
  }
  if (n.PRECLS !== undefined && n.PRECLS > 0) {
    return { price: n.PRECLS, source: 'PRECLS' };
  }
  if (n.OPEN !== undefined && n.OPEN > 0) {
    return { price: n.OPEN, source: 'OPEN' };
  }
  return { price: null, source: null };
}

function runDataConsistencyAudit(
  rec: ExtractedRowRecord,
  refPrice: number | null
): ExcelDataConsistencyAudit {
  const n = rec.rawNumeric;
  const issues: ExcelDataConsistencyAudit['issues'] = [];

  if (n.HIGH !== undefined && n.LOW !== undefined && n.HIGH < n.LOW) {
    issues.push({
      severity: 'error',
      field: 'HIGH/LOW',
      message: `Day HIGH (${n.HIGH}) is lower than Day LOW (${n.LOW}).`,
    });
  }
  if (
    refPrice !== null &&
    n.HIGH !== undefined &&
    n.LOW !== undefined &&
    n.HIGH >= n.LOW &&
    (refPrice > n.HIGH * 1.005 || refPrice < n.LOW * 0.995)
  ) {
    issues.push({
      severity: 'warning',
      field: 'LTP/HIGH/LOW',
      message: `Reference price (${refPrice}) sits outside session LOW–HIGH (${n.LOW}–${n.HIGH}).`,
    });
  }
  if (n['52WKHIGH'] !== undefined && n['52WKLOW'] !== undefined && n['52WKHIGH'] < n['52WKLOW']) {
    issues.push({
      severity: 'error',
      field: '52WKHIGH/52WKLOW',
      message: `52W High (${n['52WKHIGH']}) is lower than 52W Low (${n['52WKLOW']}).`,
    });
  }
  if (
    refPrice !== null &&
    n['52WKHIGH'] !== undefined &&
    n['52WKLOW'] !== undefined &&
    n['52WKHIGH'] >= n['52WKLOW'] &&
    (refPrice > n['52WKHIGH'] * 1.02 || refPrice < n['52WKLOW'] * 0.98)
  ) {
    issues.push({
      severity: 'warning',
      field: '52W Range',
      message: `Reference price (${refPrice}) falls outside reported 52W range (${n['52WKLOW']}–${n['52WKHIGH']}).`,
    });
  }
  if (refPrice !== null && n.PE !== undefined && n.EPS !== undefined && n.PE > 0 && n.EPS > 0) {
    const impliedPe = refPrice / n.EPS;
    const relDiff = Math.abs(n.PE - impliedPe) / Math.max(1, impliedPe);
    if (relDiff > 0.25) {
      issues.push({
        severity: 'warning',
        field: 'PE/EPS',
        message: `Reported P/E (${n.PE.toFixed(1)}x) diverges >25% from Price/EPS (${impliedPe.toFixed(1)}x).`,
      });
    }
  }
  if (n.GROSSPROFIT !== undefined && n.SALES !== undefined && n.SALES > 0 && n.GROSSPROFIT > n.SALES * 1.02) {
    issues.push({
      severity: 'warning',
      field: 'GROSSPROFIT/SALES',
      message: `Gross Profit (${n.GROSSPROFIT}) exceeds Sales (${n.SALES}); verify unit alignment.`,
    });
  }
  if (
    n.QPAT !== undefined &&
    n.GROSSPROFIT !== undefined &&
    n.GROSSPROFIT > 0 &&
    n.QPAT > n.GROSSPROFIT * 1.05
  ) {
    issues.push({
      severity: 'warning',
      field: 'QPAT/GROSSPROFIT',
      message: `Quarterly PAT (${n.QPAT}) exceeds Gross Profit (${n.GROSSPROFIT}); check for one-time other income or unit mismatch.`,
    });
  }

  const nonNegativeFields: ExcelParameterKey[] = ['TTQ', 'TTV', 'TBQ', 'TSQ', 'LTQ', 'MKTCAP', 'CURRRATIO'];
  for (const field of nonNegativeFields) {
    const val = n[field];
    if (val !== undefined && val < 0) {
      issues.push({
        severity: 'error',
        field,
        message: `${field} cannot be negative (${val}).`,
      });
    }
  }

  const pctFields: ExcelParameterKey[] = ['INDIAN%AGE', 'FOREIGN%AGE', 'OTHER%AGE', 'FII%AGE', 'DII%AGE'];
  for (const pf of pctFields) {
    const val = n[pf];
    if (val !== undefined && (val < 0 || val > 100)) {
      issues.push({
        severity: 'error',
        field: pf,
        message: `${pf} (${val}%) is outside valid [0%, 100%] bounds.`,
      });
    }
  }
  if (n['INDIAN%AGE'] !== undefined && n['FOREIGN%AGE'] !== undefined && n['OTHER%AGE'] !== undefined) {
    const sum = n['INDIAN%AGE'] + n['FOREIGN%AGE'] + n['OTHER%AGE'];
    if (sum > 103) {
      issues.push({
        severity: 'warning',
        field: 'Shareholding',
        message: `INDIAN% + FOREIGN% + OTHER% sums to ${sum.toFixed(1)}% (>100%).`,
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const consistencyScore = clampNumber(1 - errorCount * 0.35 - warningCount * 0.12, 0.1, 1);

  return {
    status: errorCount > 0 ? 'errors' : warningCount > 0 ? 'warnings' : 'clean',
    consistencyScore: Number(consistencyScore.toFixed(2)),
    errorCount,
    warningCount,
    issues,
  };
}

interface PeerDistributionBucket {
  PE: number[];
  PB: number[];
  DIVYIELD: number[];
  GROSSMARGIN: number[];
  PATMARGIN: number[];
  CURRRATIO: number[];
  TTV: number[];
  TTQ: number[];
  LTQ: number[];
  INTRADAYRANK: number[];
}

function createEmptyPeerBucket(): PeerDistributionBucket {
  return {
    PE: [],
    PB: [],
    DIVYIELD: [],
    GROSSMARGIN: [],
    PATMARGIN: [],
    CURRRATIO: [],
    TTV: [],
    TTQ: [],
    LTQ: [],
    INTRADAYRANK: [],
  };
}

export async function analyzeExcelWorkbook(
  request: ExcelAnalyzeRequest
): Promise<ExcelAnalyzeResponse> {
  const fileName = String(request.fileName || 'uploaded.xlsx').trim().slice(0, 160);
  if (!request.fileBase64 || typeof request.fileBase64 !== 'string') {
    throw new Error('No Excel file content was provided.');
  }

  const cleanBase64 = request.fileBase64.includes(',')
    ? request.fileBase64.slice(request.fileBase64.indexOf(',') + 1)
    : request.fileBase64;
  const buffer = Buffer.from(cleanBase64, 'base64');

  const parsed = await parseWorkbookBuffer({
    fileName,
    buffer,
    requestedSheet: request.sheetName,
  });

  const preset: ExcelStrategyPreset = request.preset === 'swing' ? 'swing' : 'long_term';
  const weights = normalizePillarWeights(request.customWeights, preset);
  const warnings: string[] = [];

  const headerRowIdx = detectHeaderRowIndex(parsed.rows);
  const rawHeaderRow = parsed.rows[headerRowIdx] ?? [];
  const dataRowsAll = parsed.rows.slice(headerRowIdx + 1);
  if (dataRowsAll.length > MAX_EXCEL_ROWS) {
    warnings.push(
      `Sheet contained ${dataRowsAll.length} rows; capped at the first ${MAX_EXCEL_ROWS} stock rows.`
    );
  }
  const dataRows = dataRowsAll.slice(0, MAX_EXCEL_ROWS);

  if (dataRows.length === 0) {
    throw new Error('No stock data rows were found below the detected header row.');
  }

  const overrides = request.columnOverrides ?? {};
  const maxCols = Math.max(rawHeaderRow.length, ...dataRows.slice(0, 20).map((r) => r.length));

  const columnMappings: ExcelColumnMappingEntry[] = [];
  for (let colIdx = 0; colIdx < maxCols; colIdx += 1) {
    const rawHeader = String(rawHeaderRow[colIdx] ?? '').trim() || `Column_${colIdx + 1}`;
    const overrideKey = overrides[rawHeader] ?? overrides[String(colIdx)];
    const autoField = mapHeaderToCanonicalField(rawHeader);
    const mappedField: ExcelMappableFieldKey = overrideKey ?? autoField;

    let nonEmptyCount = 0;
    for (const r of dataRows) {
      const cellVal = r[colIdx];
      if (cellVal !== null && cellVal !== undefined && String(cellVal).trim() !== '') {
        nonEmptyCount += 1;
      }
    }

    columnMappings.push({
      columnIndex: colIdx,
      originalHeader: rawHeader,
      mappedField,
      viewGroup: getFieldViewGroup(mappedField),
      autoMatched: !overrideKey && autoField !== 'IGNORE',
      nonEmptyCount,
    });
  }

  const matchedParamSet = new Set<ExcelParameterKey>();
  for (const col of columnMappings) {
    if (col.mappedField in EXCEL_PARAM_BY_KEY) {
      matchedParamSet.add(col.mappedField as ExcelParameterKey);
    } else if (col.mappedField === 'S1' || col.mappedField === 'R1') {
      matchedParamSet.add('S1-R1');
    } else if (col.mappedField === 'S2' || col.mappedField === 'R2') {
      matchedParamSet.add('S2-R2');
    } else if (col.mappedField === 'S3' || col.mappedField === 'R3') {
      matchedParamSet.add('S3-R3');
    }
  }

  const matchedParameters = EXCEL_39_PARAMETERS.map((p) => p.key).filter((k) =>
    matchedParamSet.has(k)
  );
  const unmappedHeaders = columnMappings
    .filter((c) => c.mappedField === 'IGNORE' && c.nonEmptyCount > 0)
    .map((c) => c.originalHeader);

  if (matchedParameters.length === 0) {
    throw new Error(
      'None of the 39 supported broker parameters were detected in the headers. Open Column Mapping or download the sample Excel template.'
    );
  }

  // Extract normalized records
  const extractedRecords: ExtractedRowRecord[] = [];
  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    const rowNumber = headerRowIdx + i + 2;

    let symbol = '';
    let companyName = '';
    let exchange: string | null = null;
    let sector: string | null = null;
    let asOfDateRaw: string | null = null;
    let explicitLtp: number | null = null;
    const rawNumeric: Partial<Record<ExcelParameterKey | ExcelOptionalHistoryKey, number>> = {};
    const rawString: Partial<Record<ExcelParameterKey, string>> = {};
    const pivots = {
      s1: null as number | null,
      r1: null as number | null,
      s2: null as number | null,
      r2: null as number | null,
      s3: null as number | null,
      r3: null as number | null,
    };

    for (const col of columnMappings) {
      const cell = row[col.columnIndex];
      if (cell === null || cell === undefined || String(cell).trim() === '') continue;
      const cellText = String(cell).trim();

      if (col.mappedField === 'SYMBOL') symbol = cellText.toUpperCase();
      else if (col.mappedField === 'COMPANY') companyName = cellText;
      else if (col.mappedField === 'EXCHANGE') exchange = cellText.toUpperCase();
      else if (col.mappedField === 'SECTOR') sector = normalizeSectorName(cellText);
      else if (col.mappedField === 'AS_OF_DATE') asOfDateRaw = cellText;
      else if (col.mappedField === 'LTP') {
        const n = parseFlexibleNumber(cell);
        if (n !== null && n > 0) explicitLtp = n;
      } else if (col.mappedField === 'S1') pivots.s1 = parseFlexibleNumber(cell);
      else if (col.mappedField === 'R1') pivots.r1 = parseFlexibleNumber(cell);
      else if (col.mappedField === 'S2') pivots.s2 = parseFlexibleNumber(cell);
      else if (col.mappedField === 'R2') pivots.r2 = parseFlexibleNumber(cell);
      else if (col.mappedField === 'S3') pivots.s3 = parseFlexibleNumber(cell);
      else if (col.mappedField === 'R3') pivots.r3 = parseFlexibleNumber(cell);
      else if (OPTIONAL_HISTORY_FIELDS.has(col.mappedField)) {
        const parsedNum = parseFlexibleNumber(cell);
        if (parsedNum !== null) {
          rawNumeric[col.mappedField as ExcelOptionalHistoryKey] = parsedNum;
        }
      } else if (col.mappedField !== 'IGNORE') {
        const key = col.mappedField as ExcelParameterKey;
        if (key === 'S1-R1' || key === 'S2-R2' || key === 'S3-R3') {
          rawString[key] = cellText;
          const pair = parsePivotPair(cellText);
          if (pair) {
            if (key === 'S1-R1') {
              pivots.s1 = pair.support;
              pivots.r1 = pair.resistance;
            } else if (key === 'S2-R2') {
              pivots.s2 = pair.support;
              pivots.r2 = pair.resistance;
            } else {
              pivots.s3 = pair.support;
              pivots.r3 = pair.resistance;
            }
          }
        } else if (key === 'T+1') {
          rawString[key] = cellText;
        } else {
          const parsedNum = parseFlexibleNumber(cell);
          if (parsedNum !== null) rawNumeric[key] = parsedNum;
          else rawString[key] = cellText;
        }
      }
    }

    if (!symbol && !companyName) {
      const firstTextCol = row.find(
        (c) => typeof c === 'string' && c.trim().length > 0 && parseFlexibleNumber(c) === null
      );
      if (firstTextCol) symbol = String(firstTextCol).trim().toUpperCase().slice(0, 32);
    }

    const hasAnyMetric =
      Object.keys(rawNumeric).length > 0 ||
      Object.keys(rawString).length > 0 ||
      pivots.s1 !== null ||
      pivots.r1 !== null;

    if (!symbol && !companyName && !hasAnyMetric) continue;
    if (/^(TOTAL|AVERAGE|SUMMARY|GRAND TOTAL)$/i.test(symbol || companyName)) continue;

    extractedRecords.push({
      rowNumber,
      symbol: (symbol || companyName || `ROW_${rowNumber}`).slice(0, 32),
      companyName: (companyName || symbol || `Stock Row ${rowNumber}`).slice(0, 96),
      exchange,
      sector,
      asOfDateRaw,
      explicitLtp,
      rawNumeric,
      rawString,
      pivots,
    });
  }

  if (extractedRecords.length === 0) {
    throw new Error('No valid stock rows with analyzable parameter values were found.');
  }

  // Build industry-grouped peer distributions AND global sheet distributions
  const globalPeers = createEmptyPeerBucket();
  const sectorPeersMap = new Map<string, PeerDistributionBucket>();

  for (const rec of extractedRecords) {
    const n = rec.rawNumeric;
    const { price } = resolveReferencePrice(rec);
    const pb = price !== null && n.BV !== undefined && n.BV > 0 ? price / n.BV : null;
    const gm =
      n.GROSSPROFIT !== undefined && n.SALES !== undefined && n.SALES > 0
        ? (n.GROSSPROFIT / n.SALES) * 100
        : null;
    const pm =
      n.QPAT !== undefined && n.SALES !== undefined && n.SALES > 0
        ? (n.QPAT / n.SALES) * 100
        : null;

    const pushTo = (bucket: PeerDistributionBucket) => {
      if (n.PE !== undefined && n.PE > 0 && n.PE < 500) bucket.PE.push(n.PE);
      if (pb !== null && pb > 0 && pb < 100) bucket.PB.push(pb);
      if (n['DIV.YIELD'] !== undefined && n['DIV.YIELD'] >= 0) bucket.DIVYIELD.push(n['DIV.YIELD']);
      if (gm !== null) bucket.GROSSMARGIN.push(gm);
      if (pm !== null) bucket.PATMARGIN.push(pm);
      if (n.CURRRATIO !== undefined && n.CURRRATIO > 0) bucket.CURRRATIO.push(n.CURRRATIO);
      if (n.TTV !== undefined && n.TTV > 0) bucket.TTV.push(n.TTV);
      if (n.TTQ !== undefined && n.TTQ > 0) bucket.TTQ.push(n.TTQ);
      if (n.LTQ !== undefined && n.LTQ > 0) bucket.LTQ.push(n.LTQ);
      if (n.INTRADAYRANK !== undefined && n.INTRADAYRANK > 0) bucket.INTRADAYRANK.push(n.INTRADAYRANK);
    };

    pushTo(globalPeers);
    if (rec.sector) {
      const sKey = rec.sector.toLowerCase();
      if (!sectorPeersMap.has(sKey)) sectorPeersMap.set(sKey, createEmptyPeerBucket());
      pushTo(sectorPeersMap.get(sKey)!);
    }
  }

  const now = new Date();

  const preliminaryStocks: ExcelAnalyzedStock[] = extractedRecords.map((rec, idx) => {
    const n = rec.rawNumeric;
    const s = rec.rawString;
    const { price: referencePrice, source: referencePriceSource } = resolveReferencePrice(rec);

    const sectorKey = rec.sector ? rec.sector.toLowerCase() : null;
    const sectorPeers = sectorKey ? sectorPeersMap.get(sectorKey) ?? null : null;
    const sectorProfile = getSectorFallbackProfile(rec.sector);

    const freshness = evaluateFreshness(rec.asOfDateRaw, now);
    const consistency = runDataConsistencyAudit(rec, referencePrice);
    const sizeCategory = classifySizeCategory(n.MKTCAP);
    const niftyConstituent = Boolean(n.NIFTYWEIGHTAGE !== undefined && n.NIFTYWEIGHTAGE > 0);

    // Derived metrics using pure documented formulas
    const priceToBook =
      referencePrice !== null && n.BV !== undefined && n.BV > 0
        ? Number((referencePrice / n.BV).toFixed(2))
        : null;
    const impliedRoePct = computeImpliedRoePct(n.EPS, n.BV);
    const earningsYieldPct = computeEarningsYieldPct(n.EPS, referencePrice);
    const grossMarginPct =
      n.GROSSPROFIT !== undefined && n.SALES !== undefined && n.SALES > 0
        ? Number(((n.GROSSPROFIT / n.SALES) * 100).toFixed(1))
        : null;
    const qpatMarginPct =
      n.QPAT !== undefined && n.SALES !== undefined && n.SALES > 0
        ? Number(((n.QPAT / n.SALES) * 100).toFixed(1))
        : null;
    const depreciationPctOfSales = computeDepreciationPctOfSales(n.DEPRECIATION, n.SALES);
    const effectiveTaxRatePct = computeEffectiveTaxRatePct(n.QPAT, n.TAXCHARGES);
    const compositeBeta = computeCompositeBeta({
      beta12: n.BETA12,
      beta6: n.BETA6,
      beta3: n.BETA3,
    });
    const institutionalHoldingPct =
      n['FII%AGE'] !== undefined || n['DII%AGE'] !== undefined
        ? Number(((n['FII%AGE'] ?? 0) + (n['DII%AGE'] ?? 0)).toFixed(1))
        : null;
    const orderBookBuyRatioPct = computeOrderBookBuyPressurePct(n.TBQ, n.TSQ);
    const candleStrengthPct = computeCandleStrengthPct({
      price: referencePrice,
      open: n.OPEN,
      high: n.HIGH,
      low: n.LOW,
    });
    const range52WeekPct = compute52WeekPositionPct(referencePrice, n['52WKLOW'], n['52WKHIGH']);
    const dayChangePct =
      referencePrice !== null && n.PRECLS !== undefined && n.PRECLS > 0
        ? Number((((referencePrice - n.PRECLS) / n.PRECLS) * 100).toFixed(2))
        : null;
    const priceVsWtavgPct =
      referencePrice !== null && n.WTAVG !== undefined && n.WTAVG > 0
        ? Number((((referencePrice - n.WTAVG) / n.WTAVG) * 100).toFixed(2))
        : null;
    const pivotPositionRatio = computePivotPositionRatio(referencePrice, rec.pivots.s1, rec.pivots.r1);

    let pivotPositionLabel: string | null = null;
    if (pivotPositionRatio !== null) {
      if (pivotPositionRatio > 1.0) pivotPositionLabel = 'Above R1 Breakout';
      else if (pivotPositionRatio < 0) pivotPositionLabel = 'Below S1 Breakdown';
      else if (pivotPositionRatio < 0.35) pivotPositionLabel = 'Near S1 Support';
      else if (pivotPositionRatio >= 0.78) pivotPositionLabel = 'Approaching R1 Resistance';
      else pivotPositionLabel = 'Inside S1–R1 Channel';
    }

    const derived: ExcelDerivedMetrics = {
      priceToBook,
      impliedRoePct,
      earningsYieldPct,
      grossMarginPct,
      qpatMarginPct,
      depreciationPctOfSales,
      effectiveTaxRatePct,
      compositeBeta,
      institutionalHoldingPct,
      orderBookBuyRatioPct,
      candleStrengthPct,
      range52WeekPct,
      dayChangePct,
      priceVsWtavgPct,
      pivotPositionRatio,
      pivotS1: rec.pivots.s1,
      pivotR1: rec.pivots.r1,
      pivotS2: rec.pivots.s2,
      pivotR2: rec.pivots.r2,
      pivotS3: rec.pivots.s3,
      pivotR3: rec.pivots.r3,
      pivotPositionLabel,
    };

    const pillarBuckets: Record<ExcelPillarKey, Array<{ group: string; score: number; weight: number }>> = {
      fundamentalValue: [],
      financialQuality: [],
      shareholding: [],
      priceAndPivots: [],
      orderBookLiquidity: [],
    };
    const scoredMetricGroups = new Set<string>();
    const parameterAudits: ExcelParameterAuditItem[] = [];
    const positiveNotes: Array<{ score: number; text: string }> = [];
    const negativeNotes: Array<{ score: number; text: string }> = [];
    const severeRiskFlags: string[] = [];

    if (consistency.errorCount > 0) {
      severeRiskFlags.push(
        `Data consistency error: ${consistency.issues.find((i) => i.severity === 'error')?.message ?? 'invalid numeric bounds'}`
      );
    }

    const addAudit = (item: {
      paramKey: ExcelParameterKey | ExcelOptionalHistoryKey;
      label?: string;
      viewGroup?: Exclude<ExcelViewGroup, 'Identifier'> | 'Optional History';
      pillar?: ExcelPillarKey;
      rawDisplay: string;
      derivedDisplay?: string | null;
      score: number | null;
      contributesToScore: boolean;
      metricGroup: string;
      benchmarkContext: string;
      weight?: number;
      rationale: string;
      evidenceLabel?: string;
    }) => {
      const def =
        item.paramKey in EXCEL_PARAM_BY_KEY
          ? EXCEL_PARAM_BY_KEY[item.paramKey as ExcelParameterKey]
          : null;
      const pillar = item.pillar ?? def?.pillar ?? 'fundamentalValue';
      const viewGroup = item.viewGroup ?? def?.viewGroup ?? 'Optional History';
      const label = item.label ?? def?.label ?? item.paramKey;

      // Enforce zero double-counting by metricGroup!
      const actuallyContributes =
        item.contributesToScore && item.score !== null && !scoredMetricGroups.has(item.metricGroup);

      const verdict =
        !actuallyContributes || item.score === null ? 'info' : verdictFromScore(item.score);

      parameterAudits.push({
        paramKey: item.paramKey,
        label,
        viewGroup,
        pillar,
        rawDisplay: item.rawDisplay,
        derivedDisplay: item.derivedDisplay ?? null,
        score: actuallyContributes ? item.score : null,
        contributesToScore: actuallyContributes,
        metricGroup: item.metricGroup,
        benchmarkContext: item.benchmarkContext,
        verdict,
        rationale: item.rationale,
      });

      if (actuallyContributes && item.score !== null) {
        scoredMetricGroups.add(item.metricGroup);
        pillarBuckets[pillar].push({
          group: item.metricGroup,
          score: item.score,
          weight: item.weight ?? 1,
        });
        if (item.score >= 68 && item.evidenceLabel) {
          positiveNotes.push({ score: item.score, text: item.evidenceLabel });
        } else if (item.score < 42 && item.evidenceLabel) {
          negativeNotes.push({ score: item.score, text: item.evidenceLabel });
        }
      }
    };

    // Helper for industry-aware scoring with explicit fallback label
    const scoreWithIndustryAwareness = (opts: {
      value: number;
      sectorValues: readonly number[] | undefined;
      higherIsBetter: boolean;
      fallbackIntervals: readonly IntervalRule[];
      fallbackLabel: string;
    }): { score: number; context: string; intervalLabel: string } => {
      const fallback = classifyByIntervals(opts.value, opts.fallbackIntervals);
      const sectorPct = opts.sectorValues
        ? computePeerPercentile(opts.value, opts.sectorValues, opts.higherIsBetter, 5)
        : null;
      if (sectorPct !== null && rec.sector && opts.sectorValues) {
        const med = computeMedian(opts.sectorValues);
        const blended = clampScore(fallback.score * 0.5 + sectorPct * 0.5);
        return {
          score: blended,
          context: `Industry-Peer Adjusted (N=${opts.sectorValues.length} in ${rec.sector}, median ${med !== null ? med.toFixed(1) : 'N/A'})`,
          intervalLabel: fallback.label,
        };
      }
      return {
        score: fallback.score,
        context: opts.fallbackLabel,
        intervalLabel: fallback.label,
      };
    };

    // =========================================================================
    // PILLAR 1: Fundamental Value & Yield (MKTCAP & FACEVALUE excluded from quality score)
    // =========================================================================
    if (n.PE !== undefined) {
      if (n.PE <= 0) {
        severeRiskFlags.push(`Loss-making / non-positive P/E (${formatNumDisplay(n.PE)}x)`);
        addAudit({
          paramKey: 'PE',
          rawDisplay: `${formatNumDisplay(n.PE)}x`,
          derivedDisplay: earningsYieldPct !== null ? `EY ${earningsYieldPct.toFixed(1)}%` : null,
          score: 20,
          contributesToScore: true,
          metricGroup: 'VALUATION_PE',
          benchmarkContext: sectorProfile.label,
          weight: 1.5,
          rationale: 'Non-positive P/E indicates negative or zero trailing earnings.',
          evidenceLabel: `Non-positive P/E (${formatNumDisplay(n.PE)}x)`,
        });
      } else {
        const res = scoreWithIndustryAwareness({
          value: n.PE,
          sectorValues: sectorPeers?.PE,
          higherIsBetter: false,
          fallbackIntervals: sectorProfile.peIntervals,
          fallbackLabel: sectorProfile.label,
        });
        addAudit({
          paramKey: 'PE',
          rawDisplay: `${formatNumDisplay(n.PE)}x`,
          derivedDisplay: earningsYieldPct !== null ? `EY ${earningsYieldPct.toFixed(1)}%` : null,
          score: res.score,
          contributesToScore: true,
          metricGroup: 'VALUATION_PE',
          benchmarkContext: res.context,
          weight: 1.5,
          rationale: `${res.intervalLabel} — ${res.context}.`,
          evidenceLabel: `P/E ${formatNumDisplay(n.PE)}x (${res.score >= 68 ? 'attractive valuation' : 'elevated valuation'})`,
        });
      }
    }

    // BV -> P/B Valuation
    if (n.BV !== undefined) {
      if (n.BV <= 0) {
        severeRiskFlags.push(`Negative book value (BV ₹${formatNumDisplay(n.BV)})`);
        addAudit({
          paramKey: 'BV',
          rawDisplay: `₹${formatNumDisplay(n.BV)}`,
          score: 18,
          contributesToScore: true,
          metricGroup: 'VALUATION_PB',
          benchmarkContext: sectorProfile.label,
          weight: 1.2,
          rationale: 'Negative or zero book value indicates eroded shareholder equity.',
          evidenceLabel: `Negative Book Value (₹${formatNumDisplay(n.BV)})`,
        });
      } else if (priceToBook !== null) {
        const res = scoreWithIndustryAwareness({
          value: priceToBook,
          sectorValues: sectorPeers?.PB,
          higherIsBetter: false,
          fallbackIntervals: sectorProfile.pbIntervals,
          fallbackLabel: sectorProfile.label,
        });
        addAudit({
          paramKey: 'BV',
          rawDisplay: `₹${formatNumDisplay(n.BV)}`,
          derivedDisplay: `P/B ${priceToBook.toFixed(2)}x`,
          score: res.score,
          contributesToScore: true,
          metricGroup: 'VALUATION_PB',
          benchmarkContext: res.context,
          weight: 1.2,
          rationale: `${res.intervalLabel} — ${res.context}.`,
          evidenceLabel: `P/B ${priceToBook.toFixed(2)}x`,
        });
      } else {
        addAudit({
          paramKey: 'BV',
          rawDisplay: `₹${formatNumDisplay(n.BV)}`,
          score: null,
          contributesToScore: false,
          metricGroup: 'VALUATION_PB',
          benchmarkContext: 'Descriptive (Price required to derive P/B)',
          rationale: 'Positive book value; upload LTP/Price to evaluate Price-to-Book ratio.',
        });
      }
    }

    // EPS -> NEVER scored by raw rupee value! Uses Implied ROE (EPS/BV) or EPS Growth %
    if (n.EPS !== undefined) {
      if (n.EPS <= 0) {
        severeRiskFlags.push(`Loss-making / non-positive EPS (₹${formatNumDisplay(n.EPS)})`);
        addAudit({
          paramKey: 'EPS',
          rawDisplay: `₹${formatNumDisplay(n.EPS)}`,
          derivedDisplay: impliedRoePct !== null ? `Implied ROE ${impliedRoePct.toFixed(1)}%` : null,
          score: n.EPS < 0 ? 16 : 26,
          contributesToScore: true,
          metricGroup: 'EARNINGS_PROFITABILITY_ROE',
          benchmarkContext: 'Scale-Invariant Earnings Check',
          weight: 1.2,
          rationale: 'Negative or zero EPS indicates operating losses regardless of share count.',
          evidenceLabel: `Loss-making EPS (₹${formatNumDisplay(n.EPS)})`,
        });
      } else if (impliedRoePct !== null) {
        const roeEval = classifyByIntervals(impliedRoePct, IMPLIED_ROE_INTERVALS);
        addAudit({
          paramKey: 'EPS',
          rawDisplay: `₹${formatNumDisplay(n.EPS)}`,
          derivedDisplay: `Implied ROE ${impliedRoePct.toFixed(1)}%`,
          score: roeEval.score,
          contributesToScore: true,
          metricGroup: 'EARNINGS_PROFITABILITY_ROE',
          benchmarkContext: 'Scale-Invariant Implied ROE (EPS / BV)',
          weight: 1.25,
          rationale: `Evaluated via scale-invariant Implied ROE (${impliedRoePct.toFixed(1)}%), avoiding share-count/split distortion of raw EPS.`,
          evidenceLabel: `Implied ROE ${impliedRoePct.toFixed(1)}% (EPS/BV)`,
        });
      } else {
        // Positive raw EPS without BV cannot be judged universally due to share count / face value differences
        addAudit({
          paramKey: 'EPS',
          rawDisplay: `₹${formatNumDisplay(n.EPS)}`,
          derivedDisplay: earningsYieldPct !== null ? `EY ${earningsYieldPct.toFixed(1)}%` : null,
          score: null,
          contributesToScore: false,
          metricGroup: 'EPS_RAW_DESCRIPTIVE',
          benchmarkContext: 'Descriptive (Raw EPS depends on share count/splits)',
          rationale:
            'Positive EPS confirmed; not scored by raw rupee level because absolute EPS depends on share count and stock splits (add BV or EPS_GROWTH for scale-invariant scoring).',
        });
      }
    }

    // Optional EPS_GROWTH column
    if (n.EPS_GROWTH !== undefined) {
      const egEval = classifyByIntervals(n.EPS_GROWTH, [
        { min: null, max: -10, score: 22, label: 'EPS Growth < -10% (contraction)' },
        { min: -10, max: 0, score: 38, label: '-10% <= EPS Growth < 0%' },
        { min: 0, max: 8, score: 54, label: '0% <= EPS Growth < 8%' },
        { min: 8, max: 18, score: 72, label: '8% <= EPS Growth < 18%' },
        { min: 18, max: null, score: 86, label: 'EPS Growth >= 18% (strong compounding)' },
      ]);
      addAudit({
        paramKey: 'EPS_GROWTH',
        label: 'EPS Growth (YoY)',
        viewGroup: 'Optional History',
        pillar: 'fundamentalValue',
        rawDisplay: `${formatNumDisplay(n.EPS_GROWTH)}%`,
        score: egEval.score,
        contributesToScore: true,
        metricGroup: 'EARNINGS_GROWTH',
        benchmarkContext: 'Historical Earnings Growth Benchmark',
        weight: 1.2,
        rationale: egEval.label,
        evidenceLabel: `EPS Growth ${formatNumDisplay(n.EPS_GROWTH)}%`,
      });
    }

    if (n['DIV.YIELD'] !== undefined) {
      const res = scoreWithIndustryAwareness({
        value: n['DIV.YIELD'],
        sectorValues: sectorPeers?.DIVYIELD,
        higherIsBetter: true,
        fallbackIntervals: DIV_YIELD_FALLBACK_INTERVALS,
        fallbackLabel: 'Fallback Absolute Benchmark (Div Yield)',
      });
      addAudit({
        paramKey: 'DIV.YIELD',
        rawDisplay: `${formatNumDisplay(n['DIV.YIELD'])}%`,
        score: res.score,
        contributesToScore: true,
        metricGroup: 'DIVIDEND_YIELD',
        benchmarkContext: res.context,
        weight: 0.85,
        rationale: `${res.intervalLabel} — ${res.context}.`,
        evidenceLabel: `Div Yield ${formatNumDisplay(n['DIV.YIELD'])}%`,
      });
    }

    if (n['PROPOSEDDIV.'] !== undefined) {
      // Only contributes if DIV.YIELD is absent (avoids double-counting dividend income!)
      const hasDivYield = n['DIV.YIELD'] !== undefined;
      const pdScore = n['PROPOSEDDIV.'] > 0 ? 64 : 46;
      addAudit({
        paramKey: 'PROPOSEDDIV.',
        rawDisplay: formatNumDisplay(n['PROPOSEDDIV.']),
        score: hasDivYield ? null : pdScore,
        contributesToScore: !hasDivYield,
        metricGroup: 'DIVIDEND_YIELD',
        benchmarkContext: hasDivYield
          ? 'Descriptive (Captured via DIV.YIELD; not double-counted)'
          : 'Dividend Payout Presence Check',
        weight: 0.5,
        rationale: hasDivYield
          ? 'Recorded as descriptive payout info; dividend return is scored once via DIV.YIELD.'
          : n['PROPOSEDDIV.'] > 0
            ? 'Active proposed dividend recorded.'
            : 'No proposed dividend recorded.',
      });
    }

    // MKTCAP -> Separated from Fundamental Quality! Used strictly for size classification.
    if (n.MKTCAP !== undefined) {
      addAudit({
        paramKey: 'MKTCAP',
        rawDisplay: formatNumDisplay(n.MKTCAP),
        derivedDisplay: sizeCategory,
        score: null,
        contributesToScore: false,
        metricGroup: 'SIZE_CLASSIFICATION',
        benchmarkContext: 'Size Classification Only (Excluded from Quality Score)',
        rationale: `Classified as ${sizeCategory}. Market capitalization is separated from fundamental quality so large companies are not rewarded purely for size.`,
      });
    }

    if (n.FACEVALUE !== undefined) {
      addAudit({
        paramKey: 'FACEVALUE',
        rawDisplay: `₹${formatNumDisplay(n.FACEVALUE)}`,
        score: null,
        contributesToScore: false,
        metricGroup: 'FACEVALUE_REF',
        benchmarkContext: 'Reference Parameter Only',
        rationale: 'Nominal share face value (accounting reference; neutral in scoring).',
      });
    }

    // =========================================================================
    // PILLAR 2: Financial Quality & Risk
    // =========================================================================
    if (n.GROSSPROFIT !== undefined) {
      if (sectorProfile.skipGrossMargin) {
        addAudit({
          paramKey: 'GROSSPROFIT',
          rawDisplay: formatNumDisplay(n.GROSSPROFIT),
          derivedDisplay: grossMarginPct !== null ? `Margin ${grossMarginPct.toFixed(1)}%` : null,
          score: null,
          contributesToScore: false,
          metricGroup: 'GROSS_MARGIN_BFSI_SKIP',
          benchmarkContext: `${sectorProfile.label} (Gross Margin N/A for BFSI)`,
          rationale:
            'Banks/NBFCs do not follow industrial gross-margin accounting; displayed as descriptive info.',
        });
      } else if (grossMarginPct !== null) {
        const res = scoreWithIndustryAwareness({
          value: grossMarginPct,
          sectorValues: sectorPeers?.GROSSMARGIN,
          higherIsBetter: true,
          fallbackIntervals: GROSS_MARGIN_FALLBACK_INTERVALS,
          fallbackLabel: 'Fallback Absolute Benchmark (Gross Margin)',
        });
        addAudit({
          paramKey: 'GROSSPROFIT',
          rawDisplay: formatNumDisplay(n.GROSSPROFIT),
          derivedDisplay: `Gross Margin ${grossMarginPct.toFixed(1)}%`,
          score: res.score,
          contributesToScore: true,
          metricGroup: 'GROSS_MARGIN',
          benchmarkContext: res.context,
          weight: 1.25,
          rationale: `${res.intervalLabel} — ${res.context}.`,
          evidenceLabel: `Gross Margin ${grossMarginPct.toFixed(1)}%`,
        });
      } else {
        addAudit({
          paramKey: 'GROSSPROFIT',
          rawDisplay: formatNumDisplay(n.GROSSPROFIT),
          score: n.GROSSPROFIT <= 0 ? 22 : null,
          contributesToScore: n.GROSSPROFIT <= 0,
          metricGroup: 'GROSS_MARGIN',
          benchmarkContext: 'Requires SALES column for scale-invariant margin %',
          weight: 1.0,
          rationale:
            n.GROSSPROFIT <= 0
              ? 'Non-positive gross profit.'
              : 'Positive gross profit (add SALES column to compute scale-invariant Gross Margin %).',
        });
      }
    }

    // SALES -> Used as denominator for margins & depreciation; descriptive only to avoid double-counting!
    if (n.SALES !== undefined) {
      addAudit({
        paramKey: 'SALES',
        rawDisplay: formatNumDisplay(n.SALES),
        score: n.SALES <= 0 ? 20 : null,
        contributesToScore: n.SALES <= 0,
        metricGroup: 'SALES_DENOMINATOR',
        benchmarkContext: 'Revenue Scale Denominator (Not Double-Counted)',
        weight: 0.7,
        rationale:
          n.SALES <= 0
            ? 'Zero or negative reported revenue.'
            : 'Revenue denominator used for Gross Margin, PAT Margin, and Depreciation % (not scored separately by raw size).',
      });
    }

    if (n.QPAT !== undefined) {
      if (n.QPAT < 0) {
        severeRiskFlags.push(`Quarterly net loss (QPAT ${formatNumDisplay(n.QPAT)})`);
        addAudit({
          paramKey: 'QPAT',
          rawDisplay: formatNumDisplay(n.QPAT),
          derivedDisplay: qpatMarginPct !== null ? `PAT Margin ${qpatMarginPct.toFixed(1)}%` : null,
          score: 18,
          contributesToScore: true,
          metricGroup: 'PAT_PROFITABILITY',
          benchmarkContext: 'Profitability Floor Check',
          weight: 1.4,
          rationale: 'Negative quarterly PAT signals near-term earnings loss.',
          evidenceLabel: `Quarterly Net Loss (QPAT ${formatNumDisplay(n.QPAT)})`,
        });
      } else if (qpatMarginPct !== null) {
        const res = scoreWithIndustryAwareness({
          value: qpatMarginPct,
          sectorValues: sectorPeers?.PATMARGIN,
          higherIsBetter: true,
          fallbackIntervals: PAT_MARGIN_FALLBACK_INTERVALS,
          fallbackLabel: 'Fallback Absolute Benchmark (PAT Margin)',
        });
        addAudit({
          paramKey: 'QPAT',
          rawDisplay: formatNumDisplay(n.QPAT),
          derivedDisplay: `PAT Margin ${qpatMarginPct.toFixed(1)}%`,
          score: res.score,
          contributesToScore: true,
          metricGroup: 'PAT_PROFITABILITY',
          benchmarkContext: res.context,
          weight: 1.4,
          rationale: `${res.intervalLabel} — ${res.context}.`,
          evidenceLabel: `PAT Margin ${qpatMarginPct.toFixed(1)}%`,
        });
      } else {
        addAudit({
          paramKey: 'QPAT',
          rawDisplay: formatNumDisplay(n.QPAT),
          score: 64,
          contributesToScore: true,
          metricGroup: 'PAT_PROFITABILITY',
          benchmarkContext: 'Positive Profitability Check (Add SALES for margin %)',
          weight: 0.9,
          rationale: 'Positive quarterly profit confirmed (add SALES for scale-invariant PAT margin %).',
        });
      }
    }

    if (n.CURRRATIO !== undefined) {
      if (sectorProfile.skipCurrentRatio) {
        addAudit({
          paramKey: 'CURRRATIO',
          rawDisplay: `${formatNumDisplay(n.CURRRATIO)}x`,
          score: null,
          contributesToScore: false,
          metricGroup: 'CURRENT_RATIO_BFSI_SKIP',
          benchmarkContext: `${sectorProfile.label} (Current Ratio N/A for BFSI)`,
          rationale:
            'Industrial current ratio does not apply to banking/NBFC balance sheets; recorded as descriptive.',
        });
      } else {
        if (n.CURRRATIO < 0.8) {
          severeRiskFlags.push(`Liquidity distress (Current Ratio ${formatNumDisplay(n.CURRRATIO)}x < 0.8x)`);
        }
        const res = scoreWithIndustryAwareness({
          value: n.CURRRATIO,
          sectorValues: sectorPeers?.CURRRATIO,
          higherIsBetter: true,
          fallbackIntervals: CURRENT_RATIO_FALLBACK_INTERVALS,
          fallbackLabel: 'Fallback Absolute Benchmark (Current Ratio)',
        });
        addAudit({
          paramKey: 'CURRRATIO',
          rawDisplay: `${formatNumDisplay(n.CURRRATIO)}x`,
          score: res.score,
          contributesToScore: true,
          metricGroup: 'LIQUIDITY_CURRENT_RATIO',
          benchmarkContext: res.context,
          weight: 1.1,
          rationale: `${res.intervalLabel} — ${res.context}.`,
          evidenceLabel: `Current Ratio ${formatNumDisplay(n.CURRRATIO)}x`,
        });
      }
    }

    // BETA3/6/12 -> ONE single composite beta metric (zero triple-counting!)
    if (compositeBeta !== null) {
      const betaIntervals =
        preset === 'swing' ? BETA_SWING_INTERVALS : BETA_LONG_TERM_INTERVALS;
      const betaEval = classifyByIntervals(compositeBeta, betaIntervals);
      const primaryBetaKey: 'BETA12' | 'BETA6' | 'BETA3' =
        n.BETA12 !== undefined ? 'BETA12' : n.BETA6 !== undefined ? 'BETA6' : 'BETA3';

      const betaList: Array<{ key: 'BETA12' | 'BETA6' | 'BETA3'; val: number | undefined }> = [
        { key: 'BETA12', val: n.BETA12 },
        { key: 'BETA6', val: n.BETA6 },
        { key: 'BETA3', val: n.BETA3 },
      ];
      for (const b of betaList) {
        if (b.val === undefined) continue;
        const isPrimary = b.key === primaryBetaKey;
        addAudit({
          paramKey: b.key,
          rawDisplay: formatNumDisplay(b.val),
          derivedDisplay: isPrimary ? `Composite Beta ${compositeBeta.toFixed(2)}` : 'Included in Composite Beta',
          score: isPrimary ? betaEval.score : null,
          contributesToScore: isPrimary,
          metricGroup: 'SYSTEMATIC_BETA_COMPOSITE',
          benchmarkContext: isPrimary
            ? `${preset === 'swing' ? 'Swing' : 'Long-Term'} Beta Risk Band`
            : 'Paired Constituent (Not Double-Counted)',
          weight: 0.9,
          rationale: isPrimary
            ? `${betaEval.label} (weighted 12M/6M/3M composite beta ${compositeBeta.toFixed(2)}).`
            : 'Combined into single Composite Beta metric to prevent triple-counting.',
          evidenceLabel: isPrimary ? `Composite Beta ${compositeBeta.toFixed(2)}` : undefined,
        });
      }
    }

    // NIFTYWEIGHTAGE -> Separated from Fundamental Quality! Index metadata only.
    if (n.NIFTYWEIGHTAGE !== undefined) {
      addAudit({
        paramKey: 'NIFTYWEIGHTAGE',
        rawDisplay: `${formatNumDisplay(n.NIFTYWEIGHTAGE)}%`,
        derivedDisplay: niftyConstituent ? 'Nifty Constituent' : 'Non-Nifty',
        score: null,
        contributesToScore: false,
        metricGroup: 'INDEX_WEIGHT_META',
        benchmarkContext: 'Index Metadata Only (Excluded from Quality Score)',
        rationale:
          'Nifty index weightage is recorded as benchmark metadata and separated from fundamental quality.',
      });
    }

    if (n.DEPRECIATION !== undefined) {
      if (depreciationPctOfSales !== null) {
        const depEval = classifyByIntervals(depreciationPctOfSales, [
          { min: null, max: 4, score: 74, label: 'Dep < 4% of Sales (asset-light)' },
          { min: 4, max: 10, score: 62, label: '4% <= Dep < 10% of Sales (normal)' },
          { min: 10, max: 18, score: 48, label: '10% <= Dep < 18% of Sales (capital-intensive)' },
          { min: 18, max: null, score: 34, label: 'Dep >= 18% of Sales (heavy asset drag)' },
        ]);
        addAudit({
          paramKey: 'DEPRECIATION',
          rawDisplay: formatNumDisplay(n.DEPRECIATION),
          derivedDisplay: `${depreciationPctOfSales.toFixed(1)}% of Sales`,
          score: depEval.score,
          contributesToScore: true,
          metricGroup: 'DEPRECIATION_INTENSITY',
          benchmarkContext: 'Formula: (DEPRECIATION / SALES) * 100',
          weight: 0.55,
          rationale: depEval.label,
        });
      } else {
        addAudit({
          paramKey: 'DEPRECIATION',
          rawDisplay: formatNumDisplay(n.DEPRECIATION),
          score: null,
          contributesToScore: false,
          metricGroup: 'DEPRECIATION_INTENSITY',
          benchmarkContext: 'Descriptive (Requires positive SALES)',
          rationale: 'Depreciation recorded; positive SALES required to compute Depreciation % of Sales.',
        });
      }
    }

    if (n.TAXCHARGES !== undefined) {
      if (effectiveTaxRatePct !== null) {
        const taxEval = classifyByIntervals(effectiveTaxRatePct, [
          { min: null, max: 12, score: 56, label: 'Eff. Tax < 12% (verify tax exemptions)' },
          { min: 12, max: 32, score: 68, label: '12% <= Eff. Tax < 32% (normal corporate rate)' },
          { min: 32, max: 40, score: 52, label: '32% <= Eff. Tax < 40% (elevated tax)' },
          { min: 40, max: null, score: 42, label: 'Eff. Tax >= 40% (high tax burden / adjustment)' },
        ]);
        addAudit({
          paramKey: 'TAXCHARGES',
          rawDisplay: formatNumDisplay(n.TAXCHARGES),
          derivedDisplay: `Eff. Tax ${effectiveTaxRatePct.toFixed(1)}%`,
          score: taxEval.score,
          contributesToScore: true,
          metricGroup: 'EFFECTIVE_TAX_RATE',
          benchmarkContext: 'Formula: TAXCHARGES / (QPAT + TAXCHARGES)',
          weight: 0.45,
          rationale: taxEval.label,
        });
      } else {
        addAudit({
          paramKey: 'TAXCHARGES',
          rawDisplay: formatNumDisplay(n.TAXCHARGES),
          score: null,
          contributesToScore: false,
          metricGroup: 'EFFECTIVE_TAX_RATE',
          benchmarkContext: 'Descriptive (Requires QPAT > 0)',
          rationale: 'Tax charge recorded; positive QPAT required to compute Effective Tax Rate %.',
        });
      }
    }

    // =========================================================================
    // PILLAR 3: Shareholding (Static Ownership = Descriptive Only; QoQ Changes Scored!)
    // =========================================================================
    const hasQoqHoldingChanges =
      n.FII_CHG !== undefined || n.DII_CHG !== undefined || n.PROMOTER_CHG !== undefined;

    if (n.FII_CHG !== undefined) {
      const fiiEval = classifyByIntervals(n.FII_CHG, QOQ_HOLDING_CHANGE_INTERVALS);
      addAudit({
        paramKey: 'FII_CHG',
        label: 'FII QoQ Change',
        viewGroup: 'Optional History',
        pillar: 'shareholding',
        rawDisplay: `${n.FII_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.FII_CHG)}%`,
        score: fiiEval.score,
        contributesToScore: true,
        metricGroup: 'QOQ_FII_CHANGE',
        benchmarkContext: 'Quarterly Institutional Flow Trend',
        weight: 1.2,
        rationale: `FII QoQ change: ${fiiEval.label}.`,
        evidenceLabel: `FII QoQ ${n.FII_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.FII_CHG)}%`,
      });
    }
    if (n.DII_CHG !== undefined) {
      const diiEval = classifyByIntervals(n.DII_CHG, QOQ_HOLDING_CHANGE_INTERVALS);
      addAudit({
        paramKey: 'DII_CHG',
        label: 'DII QoQ Change',
        viewGroup: 'Optional History',
        pillar: 'shareholding',
        rawDisplay: `${n.DII_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.DII_CHG)}%`,
        score: diiEval.score,
        contributesToScore: true,
        metricGroup: 'QOQ_DII_CHANGE',
        benchmarkContext: 'Quarterly Institutional Flow Trend',
        weight: 1.2,
        rationale: `DII QoQ change: ${diiEval.label}.`,
        evidenceLabel: `DII QoQ ${n.DII_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.DII_CHG)}%`,
      });
    }
    if (n.PROMOTER_CHG !== undefined) {
      const promEval = classifyByIntervals(n.PROMOTER_CHG, QOQ_HOLDING_CHANGE_INTERVALS);
      addAudit({
        paramKey: 'PROMOTER_CHG',
        label: 'Promoter QoQ Change',
        viewGroup: 'Optional History',
        pillar: 'shareholding',
        rawDisplay: `${n.PROMOTER_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.PROMOTER_CHG)}%`,
        score: promEval.score,
        contributesToScore: true,
        metricGroup: 'QOQ_PROMOTER_CHANGE',
        benchmarkContext: 'Quarterly Promoter Trend',
        weight: 1.1,
        rationale: `Promoter QoQ change: ${promEval.label}.`,
        evidenceLabel: `Promoter QoQ ${n.PROMOTER_CHG >= 0 ? '+' : ''}${formatNumDisplay(n.PROMOTER_CHG)}%`,
      });
    }

    // Static ownership columns are ALWAYS descriptive (never automatically rewarded!)
    const staticOwnershipFields: Array<{ key: ExcelParameterKey; derivedText?: string | null }> = [
      {
        key: 'FII%AGE',
        derivedText:
          institutionalHoldingPct !== null ? `FII+DII ${institutionalHoldingPct.toFixed(1)}%` : null,
      },
      { key: 'DII%AGE' },
      { key: 'INDIAN%AGE' },
      { key: 'FOREIGN%AGE' },
      { key: 'OTHER%AGE' },
    ];
    for (const item of staticOwnershipFields) {
      const val = n[item.key];
      if (val === undefined) continue;
      addAudit({
        paramKey: item.key,
        rawDisplay: `${formatNumDisplay(val)}%`,
        derivedDisplay: item.derivedText ?? null,
        score: null,
        contributesToScore: false,
        metricGroup: `STATIC_${item.key}`,
        benchmarkContext: 'Descriptive Ownership Info (Static % Not Scored)',
        rationale:
          'Static ownership percentage is informational only and not rewarded automatically. Supply FII_CHG / DII_CHG / PROMOTER_CHG columns to score quarterly holding changes.',
      });
    }

    // =========================================================================
    // PILLAR 4: Price Action, Pivots & 52-Week Position (ZERO DOUBLE-COUNTING)
    // =========================================================================
    if (n.PRECLS !== undefined) {
      let score: number | null = null;
      let rationale = 'Previous close captured as session reference.';
      if (dayChangePct !== null && referencePriceSource !== 'PRECLS') {
        const changeIntervals: readonly IntervalRule[] =
          preset === 'swing'
            ? [
                { min: null, max: -2.5, score: 24, label: 'Day Chg < -2.5% (heavy sell-off)' },
                { min: -2.5, max: -0.8, score: 38, label: '-2.5% <= Day Chg < -0.8%' },
                { min: -0.8, max: 0.3, score: 52, label: '-0.8% <= Day Chg < +0.3% (flat)' },
                { min: 0.3, max: 1.5, score: 68, label: '+0.3% <= Day Chg < +1.5% (positive)' },
                { min: 1.5, max: 4.5, score: 78, label: '+1.5% <= Day Chg < +4.5% (strong momentum)' },
                { min: 4.5, max: null, score: 66, label: 'Day Chg >= +4.5% (extended move)' },
              ]
            : [
                { min: null, max: -3.5, score: 38, label: 'Day Chg < -3.5% (sharp pullback)' },
                { min: -3.5, max: -0.5, score: 54, label: '-3.5% <= Day Chg < -0.5% (mild dip)' },
                { min: -0.5, max: 2.0, score: 64, label: '-0.5% <= Day Chg < +2.0% (orderly trade)' },
                { min: 2.0, max: 4.5, score: 60, label: '+2.0% <= Day Chg < +4.5% (strong session)' },
                { min: 4.5, max: null, score: 48, label: 'Day Chg >= +4.5% (avoid chasing spike)' },
              ];
        const chgEval = classifyByIntervals(dayChangePct, changeIntervals);
        score = chgEval.score;
        rationale = chgEval.label;
      }
      addAudit({
        paramKey: 'PRECLS',
        rawDisplay: `₹${formatNumDisplay(n.PRECLS)}`,
        derivedDisplay:
          dayChangePct !== null ? `${dayChangePct >= 0 ? '+' : ''}${dayChangePct.toFixed(2)}%` : null,
        score,
        contributesToScore: score !== null,
        metricGroup: 'SESSION_RETURN_PRECLS',
        benchmarkContext: `${preset === 'swing' ? 'Swing' : 'Long-Term'} Session Move`,
        weight: preset === 'swing' ? 1.0 : 0.6,
        rationale,
        evidenceLabel:
          dayChangePct !== null
            ? `Session Move ${dayChangePct >= 0 ? '+' : ''}${dayChangePct.toFixed(2)}%`
            : undefined,
      });
    }

    if (n.WTAVG !== undefined) {
      let score: number | null = null;
      let rationale = 'Session VWAP (WTAVG) captured as price anchor.';
      if (priceVsWtavgPct !== null && referencePriceSource !== 'WTAVG') {
        const vwapEval = classifyByIntervals(priceVsWtavgPct, [
          { min: null, max: -1.5, score: 30, label: 'Price < -1.5% vs VWAP (supply overhead)' },
          { min: -1.5, max: -0.3, score: 42, label: '-1.5% <= vs VWAP < -0.3%' },
          { min: -0.3, max: 0.3, score: 56, label: '-0.3% <= vs VWAP < +0.3% (at VWAP)' },
          { min: 0.3, max: 2.5, score: 78, label: '+0.3% <= vs VWAP < +2.5% (buyers above VWAP)' },
          { min: 2.5, max: null, score: 66, label: 'Price >= +2.5% vs VWAP (extended)' },
        ]);
        score = vwapEval.score;
        rationale = vwapEval.label;
      }
      addAudit({
        paramKey: 'WTAVG',
        rawDisplay: `₹${formatNumDisplay(n.WTAVG)}`,
        derivedDisplay:
          priceVsWtavgPct !== null && referencePriceSource !== 'WTAVG'
            ? `${priceVsWtavgPct >= 0 ? '+' : ''}${priceVsWtavgPct.toFixed(2)}% vs VWAP`
            : null,
        score,
        contributesToScore: score !== null,
        metricGroup: 'VWAP_SPREAD',
        benchmarkContext: 'Formula: (Price - WTAVG) / WTAVG',
        weight: preset === 'swing' ? 1.15 : 0.6,
        rationale,
        evidenceLabel:
          priceVsWtavgPct !== null && referencePriceSource !== 'WTAVG'
            ? `VWAP Spread ${priceVsWtavgPct >= 0 ? '+' : ''}${priceVsWtavgPct.toFixed(2)}%`
            : undefined,
      });
    }

    // OHLC (OPEN, HIGH, LOW) -> ONE single Candle Strength metric (ZERO double/triple-counting!)
    const hasAnyOhlc = n.HIGH !== undefined || n.LOW !== undefined || n.OPEN !== undefined;
    if (hasAnyOhlc) {
      const candleScore =
        candleStrengthPct !== null
          ? classifyByIntervals(candleStrengthPct, [
              { min: null, max: 25, score: 30, label: 'Candle Strength < 25% (weak close near low)' },
              { min: 25, max: 45, score: 44, label: '25% <= Candle Strength < 45%' },
              { min: 45, max: 65, score: 58, label: '45% <= Candle Strength < 65% (balanced)' },
              { min: 65, max: 82, score: 74, label: '65% <= Candle Strength < 82% (constructive)' },
              { min: 82, max: null, score: 80, label: 'Candle Strength >= 82% (strong close near high)' },
            ])
          : null;

      const primaryOhlcKey: 'HIGH' | 'OPEN' | 'LOW' =
        n.HIGH !== undefined ? 'HIGH' : n.OPEN !== undefined ? 'OPEN' : 'LOW';

      const ohlcEntries: Array<{ key: 'OPEN' | 'HIGH' | 'LOW'; val: number | undefined }> = [
        { key: 'OPEN', val: n.OPEN },
        { key: 'HIGH', val: n.HIGH },
        { key: 'LOW', val: n.LOW },
      ];
      for (const entry of ohlcEntries) {
        if (entry.val === undefined) continue;
        const isPrimary = entry.key === primaryOhlcKey;
        addAudit({
          paramKey: entry.key,
          rawDisplay: `₹${formatNumDisplay(entry.val)}`,
          derivedDisplay:
            isPrimary && candleStrengthPct !== null
              ? `Candle Strength ${candleStrengthPct.toFixed(1)}%`
              : 'Paired in OHLC Candle Strength',
          score: isPrimary && candleScore ? candleScore.score : null,
          contributesToScore: isPrimary && candleScore !== null,
          metricGroup: 'OHLC_CANDLE_STRENGTH',
          benchmarkContext: isPrimary
            ? 'Formula: 0.60*CLV + 0.40*BodyNorm (Single Metric)'
            : 'Paired OHLC Field (Not Double-Counted)',
          weight: preset === 'swing' ? 1.1 : 0.55,
          rationale: isPrimary && candleScore
            ? `${candleScore.label} — consolidates OPEN/HIGH/LOW into one candle-strength metric.`
            : 'Feeds the single OHLC Candle Strength metric (zero double-counting).',
          evidenceLabel:
            isPrimary && candleStrengthPct !== null
              ? `OHLC Candle Strength ${candleStrengthPct.toFixed(0)}%`
              : undefined,
        });
      }
    }

    // 52WKHIGH & 52WKLOW -> ONE single 52-Week Range Position metric (ZERO double-counting!)
    if (n['52WKHIGH'] !== undefined || n['52WKLOW'] !== undefined) {
      const rangeIntervals =
        preset === 'swing' ? RANGE_52W_SWING_INTERVALS : RANGE_52W_LONG_TERM_INTERVALS;
      const posEval =
        range52WeekPct !== null ? classifyByIntervals(range52WeekPct, rangeIntervals) : null;
      const primary52Key: '52WKHIGH' | '52WKLOW' =
        n['52WKHIGH'] !== undefined ? '52WKHIGH' : '52WKLOW';

      for (const key of ['52WKHIGH', '52WKLOW'] as const) {
        const val = n[key];
        if (val === undefined) continue;
        const isPrimary = key === primary52Key;
        addAudit({
          paramKey: key,
          rawDisplay: `₹${formatNumDisplay(val)}`,
          derivedDisplay:
            isPrimary && range52WeekPct !== null
              ? `52W Pos ${range52WeekPct.toFixed(1)}%`
              : 'Paired in 52W Position',
          score: isPrimary && posEval ? posEval.score : null,
          contributesToScore: isPrimary && posEval !== null,
          metricGroup: 'RANGE_52W_POSITION',
          benchmarkContext: isPrimary
            ? `${preset === 'swing' ? 'Swing' : 'Long-Term'} 52W Position (Single Metric)`
            : 'Paired 52W Bound (Not Double-Counted)',
          weight: 1.2,
          rationale:
            isPrimary && posEval
              ? `${posEval.label} — single combined 52-week range position metric.`
              : 'Combined with 52WKHIGH into a single 52-Week Position metric (zero double-counting).',
          evidenceLabel:
            isPrimary && range52WeekPct !== null
              ? `52W Range Position ${range52WeekPct.toFixed(0)}%`
              : undefined,
        });
      }
    }

    // S1-R1, S2-R2, S3-R3 -> ONE single Pivot Structure metric anchored on S1-R1
    const hasS1R1 = rec.pivots.s1 !== null && rec.pivots.r1 !== null;
    if (hasS1R1 || s['S1-R1']) {
      let pivotScore: number | null = null;
      let rationale = 'Pivot S1–R1 bounds parsed.';
      if (pivotPositionRatio !== null) {
        const pivotEval = classifyByIntervals(pivotPositionRatio, [
          { min: null, max: 0, score: 30, label: 'Ratio < 0.00 (below S1 support breakdown)' },
          { min: 0, max: 0.38, score: 76, label: '0.00 <= Ratio < 0.38 (near S1 support)' },
          { min: 0.38, max: 0.78, score: 62, label: '0.38 <= Ratio < 0.78 (mid S1–R1 channel)' },
          { min: 0.78, max: 1.0, score: 48, label: '0.78 <= Ratio < 1.00 (approaching R1 resistance)' },
          { min: 1.0, max: null, score: 78, label: 'Ratio >= 1.00 (breakout above R1)' },
        ]);
        pivotScore = pivotEval.score;
        rationale = `${pivotEval.label} (Pivot Ratio ${pivotPositionRatio.toFixed(2)}).`;
      }
      addAudit({
        paramKey: 'S1-R1',
        rawDisplay:
          s['S1-R1'] ??
          (hasS1R1 ? `${formatNumDisplay(rec.pivots.s1!)} - ${formatNumDisplay(rec.pivots.r1!)}` : '—'),
        derivedDisplay:
          pivotPositionRatio !== null
            ? `${pivotPositionLabel} (${pivotPositionRatio.toFixed(2)})`
            : null,
        score: pivotScore,
        contributesToScore: pivotScore !== null,
        metricGroup: 'PIVOT_STRUCTURE',
        benchmarkContext: 'Formula: (Price - S1) / (R1 - S1) (Single Pivot Metric)',
        weight: preset === 'swing' ? 1.15 : 0.5,
        rationale,
        evidenceLabel: pivotPositionLabel ? `Pivot S1–R1: ${pivotPositionLabel}` : undefined,
      });
    }

    for (const outerKey of ['S2-R2', 'S3-R3'] as const) {
      const sup = outerKey === 'S2-R2' ? rec.pivots.s2 : rec.pivots.s3;
      const res = outerKey === 'S2-R2' ? rec.pivots.r2 : rec.pivots.r3;
      if (sup === null && res === null && !s[outerKey]) continue;
      addAudit({
        paramKey: outerKey,
        rawDisplay:
          s[outerKey] ?? (sup !== null && res !== null ? `${formatNumDisplay(sup)} - ${formatNumDisplay(res)}` : '—'),
        derivedDisplay: 'Outer Pivot Reference',
        score: null,
        contributesToScore: false,
        metricGroup: `OUTER_PIVOT_${outerKey}`,
        benchmarkContext: 'Context Only (Not Double-Counted with S1-R1)',
        rationale:
          'Outer pivot band displayed for stop/target reference; primary pivot structure is scored once via S1–R1.',
      });
    }

    if (n.INTRADAYRANK !== undefined) {
      const rankEval = classifyByIntervals(n.INTRADAYRANK, [
        { min: null, max: 1, score: 50, label: 'Invalid rank < 1' },
        { min: 1, max: 11, score: 82, label: 'Rank 1–10 (top intraday activity)' },
        { min: 11, max: 26, score: 72, label: 'Rank 11–25 (active)' },
        { min: 26, max: 61, score: 58, label: 'Rank 26–60 (moderate)' },
        { min: 61, max: 121, score: 46, label: 'Rank 61–120 (low activity)' },
        { min: 121, max: null, score: 36, label: 'Rank >= 121 (quiet)' },
      ]);
      const peerPct = computePeerPercentile(n.INTRADAYRANK, globalPeers.INTRADAYRANK, false, 5);
      const score = peerPct !== null ? clampScore(rankEval.score * 0.65 + peerPct * 0.35) : rankEval.score;
      addAudit({
        paramKey: 'INTRADAYRANK',
        rawDisplay: `#${formatNumDisplay(n.INTRADAYRANK)}`,
        score: preset === 'swing' ? score : null,
        contributesToScore: preset === 'swing',
        metricGroup: 'INTRADAY_RANK',
        benchmarkContext:
          preset === 'swing'
            ? peerPct !== null
              ? 'Swing Activity Rank (Peer Adjusted)'
              : 'Swing Activity Rank (Absolute)'
            : 'Descriptive in Long-Term Mode',
        weight: 0.75,
        rationale:
          preset === 'swing'
            ? rankEval.label
            : 'Intraday rank is transient and excluded from Long-Term scoring.',
      });
    }

    if (s['T+1'] !== undefined) {
      const t1 = s['T+1']!.toUpperCase();
      const isSurveillance = /(T2T|GSM|ESM|ASM|BE\b)/.test(t1);
      if (isSurveillance) {
        severeRiskFlags.push(`Surveillance / Trade-to-Trade restriction (${s['T+1']})`);
      }
      addAudit({
        paramKey: 'T+1',
        rawDisplay: s['T+1']!,
        score: isSurveillance ? 32 : null,
        contributesToScore: isSurveillance,
        metricGroup: 'SETTLEMENT_SURVEILLANCE',
        benchmarkContext: isSurveillance ? 'Surveillance Risk Filter' : 'Standard Settlement Reference',
        weight: 0.5,
        rationale: isSurveillance
          ? 'Surveillance / Trade-to-Trade restriction limits intraday liquidity and blocks Swing BUY.'
          : 'Standard T+1 rolling settlement.',
      });
    }

    // =========================================================================
    // PILLAR 5: Liquidity & Dampened Single-Snapshot Order Book (ZERO DOUBLE-COUNTING)
    // =========================================================================
    if (n.TBQ !== undefined || n.TSQ !== undefined) {
      const obEval =
        orderBookBuyRatioPct !== null
          ? classifyByIntervals(orderBookBuyRatioPct, ORDER_BOOK_DAMPENED_INTERVALS)
          : null;

      if (n.TBQ !== undefined) {
        addAudit({
          paramKey: 'TBQ',
          rawDisplay: formatNumDisplay(n.TBQ),
          derivedDisplay:
            orderBookBuyRatioPct !== null ? `Snapshot Buy % ${orderBookBuyRatioPct.toFixed(1)}%` : null,
          score: obEval ? obEval.score : null,
          contributesToScore: obEval !== null,
          metricGroup: 'ORDER_BOOK_IMBALANCE',
          benchmarkContext: 'Dampened [38, 66] Single-Snapshot Metric (Not Guaranteed Demand)',
          weight: 0.65,
          rationale: obEval
            ? `${obEval.label}. Single-snapshot TBQ/TSQ imbalance is dampened because pending orders can cancel rapidly and do not guarantee future buying.`
            : 'Total Buy Qty present (TSQ required to compute buy-pressure ratio).',
          evidenceLabel:
            orderBookBuyRatioPct !== null
              ? `Snapshot Buy Ratio ${orderBookBuyRatioPct.toFixed(0)}% (dampened)`
              : undefined,
        });
      }
      if (n.TSQ !== undefined) {
        addAudit({
          paramKey: 'TSQ',
          rawDisplay: formatNumDisplay(n.TSQ),
          derivedDisplay:
            orderBookBuyRatioPct !== null
              ? `Sell Share ${(100 - orderBookBuyRatioPct).toFixed(1)}%`
              : 'Paired with TBQ',
          score: null,
          contributesToScore: false,
          metricGroup: 'ORDER_BOOK_IMBALANCE',
          benchmarkContext: 'Paired Constituent of Buy Pressure (Not Double-Counted)',
          rationale:
            'Combined with TBQ into ONE dampened Buy Pressure metric so order-book imbalance is never double-counted.',
        });
      }
    }

    // Traded Turnover (TTV) & Volume (TTQ) -> Liquidity quality (TTV primary; TTQ fallback if TTV absent to prevent double-counting turnover & volume!)
    if (n.TTV !== undefined) {
      if (n.TTV === 0) {
        severeRiskFlags.push('Zero traded turnover (TTV = 0)');
      }
      const peerPct = computePeerPercentile(n.TTV, globalPeers.TTV, true, 5);
      const ttvScore =
        n.TTV <= 0
          ? 24
          : peerPct !== null
            ? clampScore(58 * 0.4 + peerPct * 0.6)
            : 66;
      addAudit({
        paramKey: 'TTV',
        rawDisplay: formatNumDisplay(n.TTV),
        score: ttvScore,
        contributesToScore: true,
        metricGroup: 'LIQUIDITY_TURNOVER',
        benchmarkContext:
          peerPct !== null ? 'Sheet Peer Liquidity Percentile' : 'Absolute Liquidity Floor',
        weight: 1.2,
        rationale:
          n.TTV > 0
            ? 'Traded turnover evaluates execution liquidity (prioritized over transient order-book depth).'
            : 'Zero traded turnover flags severe illiquidity.',
        evidenceLabel: ttvScore >= 70 ? `Strong Liquidity Turnover (TTV ${formatNumDisplay(n.TTV)})` : undefined,
      });
    }

    if (n.TTQ !== undefined) {
      if (n.TTQ === 0) {
        severeRiskFlags.push('Zero traded volume (TTQ = 0)');
      }
      const hasTtv = n.TTV !== undefined;
      const peerPct = computePeerPercentile(n.TTQ, globalPeers.TTQ, true, 5);
      const ttqScore =
        n.TTQ <= 0 ? 24 : peerPct !== null ? clampScore(56 * 0.45 + peerPct * 0.55) : 64;
      addAudit({
        paramKey: 'TTQ',
        rawDisplay: formatNumDisplay(n.TTQ),
        score: hasTtv ? null : ttqScore,
        contributesToScore: !hasTtv,
        metricGroup: 'LIQUIDITY_TURNOVER',
        benchmarkContext: hasTtv
          ? 'Descriptive (Liquidity Scored Once via TTV)'
          : 'Fallback Liquidity Metric (TTV Absent)',
        weight: 1.0,
        rationale: hasTtv
          ? 'Displayed for volume context; liquidity is scored once via TTV to avoid double-counting.'
          : n.TTQ > 0
            ? 'Session share volume confirms active trading.'
            : 'Zero session volume.',
      });
    }

    if (n.LTQ !== undefined) {
      addAudit({
        paramKey: 'LTQ',
        rawDisplay: formatNumDisplay(n.LTQ),
        score: null,
        contributesToScore: false,
        metricGroup: 'LTQ_DESCRIPTIVE',
        benchmarkContext: 'Descriptive Tape Print (Single-Tick Noise Excluded)',
        rationale: 'Last traded lot size is a single-tick print and excluded from scoring.',
      });
    }

    // Aggregate the 5 pillars
    const pillars: ExcelPillarBreakdown[] = EXCEL_PILLAR_META.map((meta) => {
      const items = pillarBuckets[meta.key];
      if (items.length === 0) {
        const isStaticShareholding =
          meta.key === 'shareholding' &&
          !hasQoqHoldingChanges &&
          (n['FII%AGE'] !== undefined ||
            n['DII%AGE'] !== undefined ||
            n['INDIAN%AGE'] !== undefined ||
            n['FOREIGN%AGE'] !== undefined ||
            n['OTHER%AGE'] !== undefined);
        return {
          key: meta.key,
          label: meta.label,
          score: null,
          available: false,
          descriptiveOnly: isStaticShareholding,
          metricsEvaluated: 0,
          baseWeightPct: weights[meta.key],
          effectiveWeightPct: 0,
          summary: isStaticShareholding
            ? 'Descriptive only (static ownership % is not scored; add FII_CHG/DII_CHG for QoQ trend).'
            : 'No independent scorable metrics in sheet (weight re-normalized).',
        };
      }
      const wSum = items.reduce((acc, it) => acc + it.weight, 0);
      const rawScore = Number(
        (items.reduce((acc, it) => acc + it.score * it.weight, 0) / Math.max(0.001, wSum)).toFixed(1)
      );
      const summary =
        rawScore >= 72
          ? `Strong (${rawScore.toFixed(0)}/100 · ${items.length} independent metric${items.length > 1 ? 's' : ''})`
          : rawScore >= 52
            ? `Moderate (${rawScore.toFixed(0)}/100 · ${items.length} independent metric${items.length > 1 ? 's' : ''})`
            : `Weak (${rawScore.toFixed(0)}/100 · ${items.length} independent metric${items.length > 1 ? 's' : ''})`;
      return {
        key: meta.key,
        label: meta.label,
        score: rawScore,
        available: true,
        metricsEvaluated: items.length,
        baseWeightPct: weights[meta.key],
        effectiveWeightPct: 0,
        summary,
      };
    });

    const independentMetricsCount = scoredMetricGroups.size;
    const mappedCoreCount = parameterAudits.filter((a) => a.paramKey in EXCEL_PARAM_BY_KEY).length;
    const coveragePct = Number(((mappedCoreCount / EXCEL_39_PARAMETERS.length) * 100).toFixed(1));

    positiveNotes.sort((a, b) => b.score - a.score);
    negativeNotes.sort((a, b) => a.score - b.score);

    const supportingEvidence = positiveNotes.slice(0, 5).map((p) => p.text);
    const riskFactors = [
      ...severeRiskFlags,
      ...consistency.issues.map((ci) => ci.message),
      ...negativeNotes.slice(0, 4).map((nItem) => nItem.text),
    ].slice(0, 6);

    const rawValues: Partial<Record<ExcelParameterKey | ExcelOptionalHistoryKey, number | string | null>> = {};
    for (const k of Object.keys(n) as Array<ExcelParameterKey | ExcelOptionalHistoryKey>) {
      rawValues[k] = n[k] ?? null;
    }
    for (const k of Object.keys(s) as ExcelParameterKey[]) {
      if (rawValues[k] === undefined) rawValues[k] = s[k] ?? null;
    }

    return {
      id: `${rec.symbol}_${rec.rowNumber}_${idx}`,
      rank: idx + 1,
      rowNumber: rec.rowNumber,
      symbol: rec.symbol,
      companyName: rec.companyName,
      exchange: rec.exchange,
      sector: rec.sector,
      sizeCategory,
      niftyConstituent,
      referencePrice,
      referencePriceSource,
      rawValues,
      derived,
      mappedFieldsCount: mappedCoreCount,
      independentMetricsCount,
      scorableMetricsCount: independentMetricsCount,
      coveragePct,
      freshness,
      consistency,
      evidenceQuality: {
        score: 0,
        completenessPct: 0,
        independencePct: 0,
        freshnessPct: 0,
        consistencyPct: 0,
        agreementPct: 0,
        disclaimer: EVIDENCE_QUALITY_DISCLAIMER,
      },
      pillars,
      parameterAudits,
      compositeScore: null,
      confidencePct: 0,
      signal: 'NO SIGNAL',
      uncappedSignal: 'NO SIGNAL',
      tierGateNote: null,
      severeRiskFlags,
      hasPillarConflict: false,
      conflictNote: null,
      supportingEvidence,
      riskFactors,
      topPositiveDriver: supportingEvidence[0] ?? 'No standout positive driver in mapped columns',
      topRiskFactor: riskFactors[0] ?? 'No critical risk flags in mapped columns',
    };
  });

  const { stocks: rankedStocks, summary } = rescoreExcelStocksWithWeights(
    preliminaryStocks,
    weights,
    preset
  );

  // Sheet-level freshness summary
  const firstVerified = rankedStocks.find((st) => st.freshness.status !== 'unverified_timestamp');
  const freshnessSummary: ExcelDataFreshnessAudit = firstVerified
    ? firstVerified.freshness
    : {
        status: 'unverified_timestamp',
        asOfDate: null,
        ageDays: null,
        label: 'Unverified Timestamp — add an AS_OF_DATE column to verify snapshot freshness',
      };

  if (summary.unverifiedTimestampCount === summary.totalStocks) {
    warnings.push(
      'Unverified Timestamp: No observation date column (AS_OF_DATE / DATE) was detected. Evidence Quality freshness score is capped accordingly.'
    );
  }
  if (summary.consistencyIssuesCount > 0) {
    warnings.push(
      `Data Consistency Audit flagged ${summary.consistencyIssuesCount} stock row(s) with mathematical/bounds warnings or errors.`
    );
  }
  if (matchedParameters.length <= 9) {
    warnings.push(
      `Detected ${matchedParameters.length} of 39 supported broker parameters. Missing columns were excluded and active pillar weights re-normalized to 100%.`
    );
  }

  return {
    fileName,
    sheetNames: parsed.sheetNames,
    activeSheet: parsed.activeSheet,
    preset,
    weights,
    analyzedAt: now.toISOString(),
    columnMappings,
    matchedParameters,
    unmappedHeaders,
    warnings,
    freshnessSummary,
    summary,
    stocks: rankedStocks,
    methodologyNote:
      'Audited deterministic scoring strictly from your uploaded spreadsheet: zero double-counting of derived metrics (TBQ/TSQ, 52W, OHLC, Beta, Pivots), industry-aware valuation/quality thresholds with explicit fallbacks, descriptive-only static shareholding, size-separated Market Cap/Nifty Weight, minimum evidence & risk tier gates, and a separate Evidence Quality Score (not a price probability).',
  };
}

/**
 * Generates a real .xlsx sample workbook containing all 39 exact headers from the user's
 * Marketwatch Column Chooser screenshot + SECTOR, AS_OF_DATE, and optional QoQ FII/DII change columns.
 */
export async function buildSampleExcelWorkbookBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockPilot AI';
  workbook.created = new Date();
  const todayIso = new Date().toISOString().slice(0, 10);

  const fullSheet = workbook.addWorksheet('Marketwatch_39_Params');
  const fullHeaders = [
    'SYMBOL',
    'COMPANY',
    'EXCHANGE',
    'SECTOR',
    'AS_OF_DATE',
    'LTP',
    'FII_CHG',
    'DII_CHG',
    ...EXCEL_39_PARAMETERS.map((p) => p.key),
  ];

  fullSheet.addRow(fullHeaders);
  const headerRow = fullSheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };

  const sampleRows: Array<Record<string, string | number>> = [
    {
      SYMBOL: 'ICICIBANK',
      COMPANY: 'ICICI Bank Ltd',
      EXCHANGE: 'NSE',
      SECTOR: 'Banking',
      AS_OF_DATE: todayIso,
      LTP: 1324.5,
      FII_CHG: 1.4,
      DII_CHG: 0.9,
      TTQ: 14850000,
      OPEN: 1304.0,
      TTV: 195200,
      PRECLS: 1296.4,
      HIGH: 1331.2,
      LOW: 1299.5,
      WTAVG: 1314.8,
      'T+1': 'T+1',
      GROSSPROFIT: 28400,
      SALES: 47200,
      NIFTYWEIGHTAGE: 8.12,
      DEPRECIATION: 410,
      CURRRATIO: 1.85,
      QPAT: 11745,
      BETA12: 0.94,
      BETA6: 0.91,
      TAXCHARGES: 3780,
      BETA3: 0.88,
      '52WKLOW': 985.5,
      '52WKHIGH': 1362.0,
      INTRADAYRANK: 4,
      'INDIAN%AGE': 46.2,
      'OTHER%AGE': 8.2,
      'FII%AGE': 44.8,
      'FOREIGN%AGE': 45.6,
      'DII%AGE': 39.7,
      FACEVALUE: 2,
      BV: 382.4,
      'PROPOSEDDIV.': 10,
      'S1-R1': '1305 - 1348',
      MKTCAP: 932400,
      LTQ: 420,
      'S3-R3': '1265 - 1390',
      TBQ: 1845000,
      'S2-R2': '1286 - 1368',
      'DIV.YIELD': 0.8,
      EPS: 65.4,
      TSQ: 642000,
      PE: 20.2,
    },
    {
      SYMBOL: 'SBIN',
      COMPANY: 'State Bank of India',
      EXCHANGE: 'NSE',
      SECTOR: 'Banking',
      AS_OF_DATE: todayIso,
      LTP: 846.2,
      FII_CHG: 0.8,
      DII_CHG: 1.6,
      TTQ: 16200000,
      OPEN: 832.0,
      TTV: 136500,
      PRECLS: 829.8,
      HIGH: 852.0,
      LOW: 830.5,
      WTAVG: 841.6,
      'T+1': 'T+1',
      GROSSPROFIT: 38200,
      SALES: 112500,
      NIFTYWEIGHTAGE: 3.12,
      DEPRECIATION: 880,
      CURRRATIO: 1.52,
      QPAT: 18331,
      BETA12: 1.12,
      BETA6: 1.08,
      TAXCHARGES: 5940,
      BETA3: 1.04,
      '52WKLOW': 600.6,
      '52WKHIGH': 912.0,
      INTRADAYRANK: 6,
      'INDIAN%AGE': 57.5,
      'OTHER%AGE': 13.8,
      'FII%AGE': 11.2,
      'FOREIGN%AGE': 11.6,
      'DII%AGE': 24.4,
      FACEVALUE: 1,
      BV: 454.5,
      'PROPOSEDDIV.': 13.7,
      'S1-R1': '830 - 864',
      MKTCAP: 755200,
      LTQ: 540,
      'S3-R3': '800 - 896',
      TBQ: 2180000,
      'S2-R2': '815 - 880',
      'DIV.YIELD': 1.62,
      EPS: 78.4,
      TSQ: 980000,
      PE: 10.8,
    },
    {
      SYMBOL: 'TCS',
      COMPANY: 'Tata Consultancy Services',
      EXCHANGE: 'NSE',
      SECTOR: 'IT Services',
      AS_OF_DATE: todayIso,
      LTP: 4148.0,
      FII_CHG: 0.5,
      DII_CHG: 0.7,
      TTQ: 3250000,
      OPEN: 4105.0,
      TTV: 134400,
      PRECLS: 4092.5,
      HIGH: 4165.0,
      LOW: 4095.0,
      WTAVG: 4126.4,
      'T+1': 'T+1',
      GROSSPROFIT: 26800,
      SALES: 64250,
      NIFTYWEIGHTAGE: 3.95,
      DEPRECIATION: 1240,
      CURRRATIO: 2.55,
      QPAT: 12444,
      BETA12: 0.68,
      BETA6: 0.72,
      TAXCHARGES: 4120,
      BETA3: 0.7,
      '52WKLOW': 3591.0,
      '52WKHIGH': 4592.0,
      INTRADAYRANK: 9,
      'INDIAN%AGE': 72.3,
      'OTHER%AGE': 7.9,
      'FII%AGE': 12.6,
      'FOREIGN%AGE': 13.1,
      'DII%AGE': 11.4,
      FACEVALUE: 1,
      BV: 268.0,
      'PROPOSEDDIV.': 73,
      'S1-R1': '4100 - 4210',
      MKTCAP: 1498500,
      LTQ: 185,
      'S3-R3': '4010 - 4315',
      TBQ: 620000,
      'S2-R2': '4055 - 4260',
      'DIV.YIELD': 1.85,
      EPS: 134.8,
      TSQ: 310000,
      PE: 30.8,
    },
    {
      SYMBOL: 'ITC',
      COMPANY: 'ITC Ltd',
      EXCHANGE: 'NSE',
      SECTOR: 'FMCG',
      AS_OF_DATE: todayIso,
      LTP: 482.6,
      FII_CHG: 0.3,
      DII_CHG: 1.1,
      TTQ: 19400000,
      OPEN: 477.0,
      TTV: 93400,
      PRECLS: 475.2,
      HIGH: 485.4,
      LOW: 476.1,
      WTAVG: 480.3,
      'T+1': 'T+1',
      GROSSPROFIT: 10920,
      SALES: 18460,
      NIFTYWEIGHTAGE: 4.18,
      DEPRECIATION: 450,
      CURRRATIO: 2.84,
      QPAT: 5120,
      BETA12: 0.62,
      BETA6: 0.58,
      TAXCHARGES: 1680,
      BETA3: 0.61,
      '52WKLOW': 399.3,
      '52WKHIGH': 528.5,
      INTRADAYRANK: 12,
      'INDIAN%AGE': 45.4,
      'OTHER%AGE': 13.4,
      'FII%AGE': 40.4,
      'FOREIGN%AGE': 41.2,
      'DII%AGE': 44.1,
      FACEVALUE: 1,
      BV: 59.8,
      'PROPOSEDDIV.': 13.75,
      'S1-R1': '474 - 494',
      MKTCAP: 603200,
      LTQ: 850,
      'S3-R3': '458 - 512',
      TBQ: 2450000,
      'S2-R2': '466 - 503',
      'DIV.YIELD': 2.9,
      EPS: 16.6,
      TSQ: 1120000,
      PE: 29.1,
    },
    {
      SYMBOL: 'RELIANCE',
      COMPANY: 'Reliance Industries Ltd',
      EXCHANGE: 'NSE',
      SECTOR: 'Energy',
      AS_OF_DATE: todayIso,
      LTP: 1308.0,
      FII_CHG: -0.3,
      DII_CHG: 0.6,
      TTQ: 11900000,
      OPEN: 1304.0,
      TTV: 155400,
      PRECLS: 1306.5,
      HIGH: 1318.0,
      LOW: 1298.0,
      WTAVG: 1307.2,
      'T+1': 'T+1',
      GROSSPROFIT: 43200,
      SALES: 235400,
      NIFTYWEIGHTAGE: 8.65,
      DEPRECIATION: 12800,
      CURRRATIO: 1.18,
      QPAT: 16563,
      BETA12: 1.05,
      BETA6: 1.02,
      TAXCHARGES: 5720,
      BETA3: 0.99,
      '52WKLOW': 1217.0,
      '52WKHIGH': 1608.8,
      INTRADAYRANK: 19,
      'INDIAN%AGE': 50.3,
      'OTHER%AGE': 11.6,
      'FII%AGE': 21.8,
      'FOREIGN%AGE': 22.3,
      'DII%AGE': 16.9,
      FACEVALUE: 10,
      BV: 604.0,
      'PROPOSEDDIV.': 10,
      'S1-R1': '1292 - 1326',
      MKTCAP: 1769800,
      LTQ: 310,
      'S3-R3': '1262 - 1358',
      TBQ: 1120000,
      'S2-R2': '1278 - 1342',
      'DIV.YIELD': 0.38,
      EPS: 51.2,
      TSQ: 1180000,
      PE: 25.5,
    },
    {
      SYMBOL: 'SUNPHARMA',
      COMPANY: 'Sun Pharmaceutical Ind.',
      EXCHANGE: 'NSE',
      SECTOR: 'Pharma',
      AS_OF_DATE: todayIso,
      LTP: 1842.0,
      FII_CHG: 0.9,
      DII_CHG: 0.4,
      TTQ: 2450000,
      OPEN: 1825.0,
      TTV: 45100,
      PRECLS: 1819.5,
      HIGH: 1854.0,
      LOW: 1820.0,
      WTAVG: 1836.2,
      'T+1': 'T+1',
      GROSSPROFIT: 9850,
      SALES: 13290,
      NIFTYWEIGHTAGE: 1.84,
      DEPRECIATION: 620,
      CURRRATIO: 2.42,
      QPAT: 3040,
      BETA12: 0.58,
      BETA6: 0.54,
      TAXCHARGES: 590,
      BETA3: 0.52,
      '52WKLOW': 1208.0,
      '52WKHIGH': 1960.0,
      INTRADAYRANK: 15,
      'INDIAN%AGE': 54.5,
      'OTHER%AGE': 9.1,
      'FII%AGE': 17.8,
      'FOREIGN%AGE': 18.2,
      'DII%AGE': 18.6,
      FACEVALUE: 1,
      BV: 274.5,
      'PROPOSEDDIV.': 13.5,
      'S1-R1': '1816 - 1872',
      MKTCAP: 441900,
      LTQ: 140,
      'S3-R3': '1768 - 1920',
      TBQ: 410000,
      'S2-R2': '1792 - 1895',
      'DIV.YIELD': 0.73,
      EPS: 46.2,
      TSQ: 235000,
      PE: 39.9,
    },
    {
      SYMBOL: 'PAYTM',
      COMPANY: 'One97 Communications',
      EXCHANGE: 'NSE',
      SECTOR: 'Fintech',
      AS_OF_DATE: todayIso,
      LTP: 642.0,
      FII_CHG: -1.8,
      DII_CHG: -0.6,
      TTQ: 4820000,
      OPEN: 662.0,
      TTV: 31200,
      PRECLS: 668.5,
      HIGH: 666.0,
      LOW: 636.0,
      WTAVG: 651.4,
      'T+1': 'T+1',
      GROSSPROFIT: 810,
      SALES: 1660,
      NIFTYWEIGHTAGE: 0,
      DEPRECIATION: 195,
      CURRRATIO: 1.92,
      QPAT: -208,
      BETA12: 1.64,
      BETA6: 1.72,
      TAXCHARGES: 12,
      BETA3: 1.81,
      '52WKLOW': 310.0,
      '52WKHIGH': 998.0,
      INTRADAYRANK: 82,
      'INDIAN%AGE': 28.4,
      'OTHER%AGE': 46.8,
      'FII%AGE': 18.2,
      'FOREIGN%AGE': 24.8,
      'DII%AGE': 6.6,
      FACEVALUE: 1,
      BV: 204.0,
      'PROPOSEDDIV.': 0,
      'S1-R1': '648 - 682',
      MKTCAP: 40850,
      LTQ: 95,
      'S3-R3': '618 - 715',
      TBQ: 340000,
      'S2-R2': '632 - 698',
      'DIV.YIELD': 0,
      EPS: -14.8,
      TSQ: 985000,
      PE: -43.4,
    },
    {
      SYMBOL: 'IDEA',
      COMPANY: 'Vodafone Idea Ltd',
      EXCHANGE: 'NSE',
      SECTOR: 'Telecom',
      AS_OF_DATE: todayIso,
      LTP: 8.15,
      FII_CHG: -2.4,
      DII_CHG: -1.1,
      TTQ: 412000000,
      OPEN: 8.45,
      TTV: 33800,
      PRECLS: 8.5,
      HIGH: 8.55,
      LOW: 8.05,
      WTAVG: 8.31,
      'T+1': 'T+1',
      GROSSPROFIT: 2150,
      SALES: 10930,
      NIFTYWEIGHTAGE: 0,
      DEPRECIATION: 5420,
      CURRRATIO: 0.42,
      QPAT: -7175,
      BETA12: 1.78,
      BETA6: 1.84,
      TAXCHARGES: 4,
      BETA3: 1.92,
      '52WKLOW': 7.55,
      '52WKHIGH': 19.15,
      INTRADAYRANK: 115,
      'INDIAN%AGE': 37.3,
      'OTHER%AGE': 48.9,
      'FII%AGE': 12.6,
      'FOREIGN%AGE': 13.8,
      'DII%AGE': 1.2,
      FACEVALUE: 10,
      BV: -14.2,
      'PROPOSEDDIV.': 0,
      'S1-R1': '8.25 - 8.75',
      MKTCAP: 56800,
      LTQ: 5000,
      'S3-R3': '7.60 - 9.25',
      TBQ: 18500000,
      'S2-R2': '7.95 - 9.00',
      'DIV.YIELD': 0,
      EPS: -4.2,
      TSQ: 54200000,
      PE: -1.9,
    },
  ];

  for (const rowObj of sampleRows) {
    fullSheet.addRow(
      fullHeaders.map((h) => {
        const val = rowObj[h] ?? '';
        return typeof val === 'string' ? sanitizeSpreadsheetCell(val) : val;
      })
    );
  }
  fullSheet.columns.forEach((col) => {
    col.width = 16;
  });

  // Tab 2: Compact 9-column Marketwatch export matching screenshot's 9-column limit
  const compactSheet = workbook.addWorksheet('Compact_9_Col_Example');
  const compactHeaders = [
    'SYMBOL',
    'COMPANY',
    'LTP',
    'TTQ',
    'TTV',
    'PRECLS',
    'FACEVALUE',
    'BV',
    'LTQ',
    'TBQ',
    'EPS',
    'TSQ',
  ];
  compactSheet.addRow(compactHeaders);
  compactSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  compactSheet.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };
  for (const rowObj of sampleRows) {
    compactSheet.addRow(compactHeaders.map((h) => rowObj[h] ?? ''));
  }
  compactSheet.columns.forEach((col) => {
    col.width = 16;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
