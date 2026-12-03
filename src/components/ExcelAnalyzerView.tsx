import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Minus,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Table2,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { api } from '../services/api';
import type {
  ExcelAnalyzedStock,
  ExcelAnalyzeResponse,
  ExcelBacktestResponse,
  ExcelExplainResponse,
  ExcelMappableFieldKey,
  ExcelPillarKey,
  ExcelPillarWeights,
  ExcelRecommendationSignal,
  ExcelStrategyPreset,
  ExcelViewGroup,
} from '../types/excel';
import {
  EXCEL_39_PARAMETERS,
  EXCEL_PILLAR_META,
  EXCEL_PRESET_WEIGHTS,
  normalizePillarWeights,
  rescoreExcelStocksWithWeights,
  sanitizeSpreadsheetCell,
} from '../utils/excelRescore';

type SignalFilter = 'ALL' | 'BUY_GROUP' | 'HOLD' | 'SELL_GROUP' | 'NO_SIGNAL';
type SortField = 'rank' | 'score' | 'evidence' | 'coverage' | 'pe' | 'roe' | 'buyRatio' | 'instPct';
type WorkspaceTab = 'analyzer' | 'backtest';

const MAX_CLIENT_FILE_BYTES = 10 * 1024 * 1024;
const VIEW_GROUPS: Array<Exclude<ExcelViewGroup, 'Identifier'>> = [
  'Default View',
  'Financials View',
  'Historical View',
  'Share Holding Pattern View',
  'Fundamental View',
];

const MAPPABLE_FIELD_OPTIONS: Array<{
  group: string;
  options: Array<{ value: ExcelMappableFieldKey; label: string }>;
}> = [
  {
    group: 'Action',
    options: [{ value: 'IGNORE', label: 'Ignore Column' }],
  },
  {
    group: 'Stock Identifiers, Sector & Freshness',
    options: [
      { value: 'SYMBOL', label: 'SYMBOL (Scrip / Ticker)' },
      { value: 'COMPANY', label: 'COMPANY (Stock Name)' },
      { value: 'EXCHANGE', label: 'EXCHANGE (NSE / BSE)' },
      { value: 'SECTOR', label: 'SECTOR / INDUSTRY (Peer Grouping)' },
      { value: 'AS_OF_DATE', label: 'AS_OF_DATE (Observation Timestamp)' },
      { value: 'LTP', label: 'LTP (Last Traded / Close Price)' },
    ],
  },
  {
    group: 'Optional Historical Growth & QoQ Holdings',
    options: [
      { value: 'EPS_GROWTH', label: 'EPS_GROWTH (YoY Earnings Growth %)' },
      { value: 'FII_CHG', label: 'FII_CHG (Quarterly FII Holding Change %)' },
      { value: 'DII_CHG', label: 'DII_CHG (Quarterly DII Holding Change %)' },
      { value: 'PROMOTER_CHG', label: 'PROMOTER_CHG (Quarterly Promoter Change %)' },
    ],
  },
  ...VIEW_GROUPS.map((vg) => ({
    group: vg,
    options: EXCEL_39_PARAMETERS.filter((p) => p.viewGroup === vg).map((p) => ({
      value: p.key as ExcelMappableFieldKey,
      label: `${p.key} — ${p.label}`,
    })),
  })),
  {
    group: 'Split Pivot Columns (Optional)',
    options: [
      { value: 'S1', label: 'S1 (Support 1)' },
      { value: 'R1', label: 'R1 (Resistance 1)' },
      { value: 'S2', label: 'S2 (Support 2)' },
      { value: 'R2', label: 'R2 (Resistance 2)' },
      { value: 'S3', label: 'S3 (Support 3)' },
      { value: 'R3', label: 'R3 (Resistance 3)' },
    ],
  },
];

function SignalBadge({ signal }: { signal: ExcelRecommendationSignal }) {
  if (signal === 'STRONG BUY') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        <span>STRONG BUY</span>
      </span>
    );
  }
  if (signal === 'BUY') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 whitespace-nowrap">
        <TrendingUp className="h-3.5 w-3.5 shrink-0" />
        <span>BUY</span>
      </span>
    );
  }
  if (signal === 'HOLD') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/25 whitespace-nowrap">
        <Minus className="h-3.5 w-3.5 shrink-0" />
        <span>HOLD</span>
      </span>
    );
  }
  if (signal === 'SELL') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/25 whitespace-nowrap">
        <TrendingDown className="h-3.5 w-3.5 shrink-0" />
        <span>SELL</span>
      </span>
    );
  }
  if (signal === 'STRONG SELL') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30 whitespace-nowrap">
        <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
        <span>STRONG SELL</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-800 text-slate-300 border border-slate-700 whitespace-nowrap">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>NO SIGNAL</span>
    </span>
  );
}

function VerdictTag({ verdict }: { verdict: 'positive' | 'neutral' | 'negative' | 'info' }) {
  if (verdict === 'positive') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Positive</span>
      </span>
    );
  }
  if (verdict === 'negative') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Caution</span>
      </span>
    );
  }
  if (verdict === 'info') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
        <Info className="h-3.5 w-3.5 shrink-0" />
        <span>Descriptive</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
      <Minus className="h-3.5 w-3.5 shrink-0" />
      <span>Neutral</span>
    </span>
  );
}

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded spreadsheet file.'));
    reader.readAsDataURL(file);
  });
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatNum(val: number | string | null | undefined, prefix = '', suffix = ''): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  return `${prefix}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}${suffix}`;
}

export function ExcelAnalyzerView() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('analyzer');

  const [uploadedFile, setUploadedFile] = useState<{ fileName: string; fileBase64: string } | null>(
    null
  );
  const [analysis, setAnalysis] = useState<ExcelAnalyzeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [preset, setPreset] = useState<ExcelStrategyPreset>('long_term');
  const [rawWeights, setRawWeights] = useState<ExcelPillarWeights>({
    ...EXCEL_PRESET_WEIGHTS.long_term,
  });
  const [weightsPanelOpen, setWeightsPanelOpen] = useState(true);

  const [mappingDrawerOpen, setMappingDrawerOpen] = useState(false);
  const [draftOverrides, setDraftOverrides] = useState<Record<string, ExcelMappableFieldKey>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [sortField, setSortField] = useState<SortField>('rank');
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedStockId, setSelectedStockId] = useState<string | null>(null);
  const [auditViewFilter, setAuditViewFilter] = useState<
    'ALL' | Exclude<ExcelViewGroup, 'Identifier'> | 'Optional History'
  >('ALL');

  const [topBriefing, setTopBriefing] = useState<ExcelExplainResponse | null>(null);
  const [topBriefingLoading, setTopBriefingLoading] = useState(false);
  const [topBriefingError, setTopBriefingError] = useState<string | null>(null);

  const [stockBriefings, setStockBriefings] = useState<Record<string, ExcelExplainResponse>>({});
  const [stockBriefingLoading, setStockBriefingLoading] = useState(false);
  const [stockBriefingError, setStockBriefingError] = useState<string | null>(null);
  const [exportingXlsx, setExportingXlsx] = useState(false);

  // Point-in-Time Historical Backtesting state
  const [backtestPreset, setBacktestPreset] = useState<ExcelStrategyPreset>('long_term');
  const [backtestResult, setBacktestResult] = useState<ExcelBacktestResponse | null>(null);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  const normalizedWeights = useMemo(
    () => normalizePillarWeights(rawWeights, preset),
    [rawWeights, preset]
  );

  // Instant deterministic re-scoring when sliders change
  const rescored = useMemo(() => {
    if (!analysis) return null;
    return rescoreExcelStocksWithWeights(analysis.stocks, normalizedWeights, preset);
  }, [analysis, normalizedWeights, preset]);

  const rankedStocks = rescored?.stocks ?? [];
  const activeSummary = rescored?.summary ?? analysis?.summary ?? null;

  const selectedStock = useMemo(() => {
    if (!selectedStockId) return null;
    return rankedStocks.find((s) => s.id === selectedStockId) ?? null;
  }, [rankedStocks, selectedStockId]);

  const runServerAnalysis = useCallback(
    async (params: {
      fileName: string;
      fileBase64: string;
      sheetName?: string;
      targetPreset?: ExcelStrategyPreset;
      targetWeights?: ExcelPillarWeights;
      columnOverrides?: Record<string, ExcelMappableFieldKey>;
    }) => {
      setLoading(true);
      setError(null);
      setTopBriefing(null);
      setTopBriefingError(null);
      setStockBriefings({});
      setStockBriefingError(null);

      try {
        const usePreset = params.targetPreset ?? preset;
        const useWeights = params.targetWeights ?? normalizePillarWeights(rawWeights, usePreset);
        const result = await api.analyzeExcelWorkbook({
          fileName: params.fileName,
          fileBase64: params.fileBase64,
          sheetName: params.sheetName,
          preset: usePreset,
          customWeights: useWeights,
          columnOverrides: params.columnOverrides,
        });
        setAnalysis(result);
        setSelectedStockId(result.stocks[0]?.id ?? null);
        const nextOverrides: Record<string, ExcelMappableFieldKey> = {};
        for (const col of result.columnMappings) {
          nextOverrides[col.originalHeader] = col.mappedField;
        }
        setDraftOverrides(nextOverrides);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to parse and analyze the uploaded spreadsheet.'
        );
      } finally {
        setLoading(false);
      }
    },
    [preset, rawWeights]
  );

  const processSelectedFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (
        !lower.endsWith('.xlsx') &&
        !lower.endsWith('.csv') &&
        !lower.endsWith('.tsv') &&
        !lower.endsWith('.xls')
      ) {
        setError('Unsupported file type. Please upload an Excel (.xlsx, .xls) or CSV (.csv) file.');
        return;
      }
      if (file.size > MAX_CLIENT_FILE_BYTES) {
        setError('File exceeds the 10 MB size limit. Please upload a smaller Marketwatch sheet.');
        return;
      }
      try {
        const base64 = await readFileAsBase64(file);
        setUploadedFile({ fileName: file.name, fileBase64: base64 });
        await runServerAnalysis({ fileName: file.name, fileBase64: base64 });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to read spreadsheet file.');
      }
    },
    [runServerAnalysis]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void processSelectedFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processSelectedFile(file);
  };

  const handleDownloadSample = async () => {
    try {
      setError(null);
      const blob = await api.downloadExcelTemplate();
      triggerBlobDownload(blob, 'StockPilot_39_Parameters_Template.xlsx');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download sample Excel template.');
    }
  };

  const handleLoadSampleWorkbook = async () => {
    try {
      setLoading(true);
      setError(null);
      const blob = await api.downloadExcelTemplate();
      const base64 = await readFileAsBase64(blob);
      const fileName = 'StockPilot_39_Parameters_Template.xlsx';
      setUploadedFile({ fileName, fileBase64: base64 });
      await runServerAnalysis({ fileName, fileBase64: base64 });
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : 'Failed to load sample workbook.');
    }
  };

  const handleSheetChange = (nextSheet: string) => {
    if (!uploadedFile) return;
    void runServerAnalysis({
      fileName: uploadedFile.fileName,
      fileBase64: uploadedFile.fileBase64,
      sheetName: nextSheet,
    });
  };

  const handleApplyOverrides = () => {
    if (!uploadedFile || !analysis) return;
    setMappingDrawerOpen(false);
    void runServerAnalysis({
      fileName: uploadedFile.fileName,
      fileBase64: uploadedFile.fileBase64,
      sheetName: analysis.activeSheet,
      columnOverrides: draftOverrides,
    });
  };

  // Switching Long-Term vs Swing re-runs server scoring so separate LT vs Swing logic & risk filters apply!
  const handlePresetSwitch = (nextPreset: ExcelStrategyPreset) => {
    const nextWeights = { ...EXCEL_PRESET_WEIGHTS[nextPreset] };
    setPreset(nextPreset);
    setRawWeights(nextWeights);
    setTopBriefing(null);
    if (uploadedFile && analysis) {
      void runServerAnalysis({
        fileName: uploadedFile.fileName,
        fileBase64: uploadedFile.fileBase64,
        sheetName: analysis.activeSheet,
        targetPreset: nextPreset,
        targetWeights: nextWeights,
        columnOverrides: draftOverrides,
      });
    }
  };

  const handleWeightSliderChange = (key: ExcelPillarKey, value: number) => {
    setRawWeights((prev) => ({ ...prev, [key]: value }));
  };

  const handleResetWeights = () => {
    setRawWeights({ ...EXCEL_PRESET_WEIGHTS[preset] });
  };

  const handleToggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'rank' || field === 'pe');
    }
  };

  const filteredAndSortedStocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = rankedStocks.filter((st) => {
      if (q) {
        const hit =
          st.symbol.toLowerCase().includes(q) ||
          st.companyName.toLowerCase().includes(q) ||
          (st.sector ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (signalFilter === 'BUY_GROUP') return st.signal === 'STRONG BUY' || st.signal === 'BUY';
      if (signalFilter === 'HOLD') return st.signal === 'HOLD';
      if (signalFilter === 'SELL_GROUP') return st.signal === 'SELL' || st.signal === 'STRONG SELL';
      if (signalFilter === 'NO_SIGNAL') return st.signal === 'NO SIGNAL';
      return true;
    });

    const getVal = (st: ExcelAnalyzedStock): number => {
      switch (sortField) {
        case 'rank':
          return st.rank;
        case 'score':
          return st.compositeScore ?? -1;
        case 'evidence':
          return st.evidenceQuality.score;
        case 'coverage':
          return st.coveragePct;
        case 'pe': {
          const v = Number(st.rawValues.PE);
          return Number.isFinite(v) && v > 0 ? v : 99999;
        }
        case 'roe':
          return st.derived.impliedRoePct ?? -99999;
        case 'buyRatio':
          return st.derived.orderBookBuyRatioPct ?? -1;
        case 'instPct':
          return st.derived.institutionalHoldingPct ?? -1;
      }
    };

    return [...list].sort((a, b) => {
      const diff = getVal(a) - getVal(b);
      return sortAsc ? diff : -diff;
    });
  }, [rankedStocks, searchQuery, signalFilter, sortField, sortAsc]);

  const handleExportCsv = () => {
    if (!analysis || rankedStocks.length === 0) return;
    const headers = [
      'Rank',
      'Symbol',
      'Company',
      'Sector',
      'Size Class',
      'Rating',
      'Composite Score',
      'Evidence Quality Score',
      'Independent Metrics',
      'Coverage %',
      'Freshness',
      'Consistency',
      'Ref Price',
      'PE',
      'Implied ROE %',
      'Tier Gate Note',
      'Top Positive Driver',
      'Top Risk Factor',
    ];
    const escapeCsv = (v: string | number | null | undefined) => {
      const safe = sanitizeSpreadsheetCell(v);
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      headers.map(escapeCsv).join(','),
      ...rankedStocks.map((st) =>
        [
          st.rank,
          st.symbol,
          st.companyName,
          st.sector ?? '',
          st.sizeCategory,
          st.signal,
          st.compositeScore ?? '',
          st.evidenceQuality.score,
          st.independentMetricsCount,
          st.coveragePct,
          st.freshness.label,
          st.consistency.status,
          st.referencePrice ?? '',
          st.rawValues.PE ?? '',
          st.derived.impliedRoePct ?? '',
          st.tierGateNote ?? '',
          st.topPositiveDriver,
          st.topRiskFactor,
        ]
          .map(escapeCsv)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `StockPilot_Ranked_${preset}.csv`);
  };

  const handleExportXlsx = async () => {
    if (rankedStocks.length === 0) return;
    setExportingXlsx(true);
    try {
      const blob = await api.exportRankedExcelWorkbook({ stocks: rankedStocks, preset });
      triggerBlobDownload(blob, `StockPilot_Ranked_${preset}.xlsx`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export ranked Excel workbook.');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleGenerateTopBriefing = async () => {
    if (!analysis || rankedStocks.length === 0) return;
    setTopBriefingLoading(true);
    setTopBriefingError(null);
    try {
      const res = await api.explainExcelRecommendations({
        mode: 'top_picks',
        preset,
        weights: normalizedWeights,
        fileName: analysis.fileName,
        topStocks: rankedStocks.slice(0, 6),
      });
      setTopBriefing(res);
    } catch (err) {
      setTopBriefingError(
        err instanceof Error ? err.message : 'Unable to generate Gemini top picks briefing.'
      );
    } finally {
      setTopBriefingLoading(false);
    }
  };

  const handleGenerateStockBriefing = async (stock: ExcelAnalyzedStock) => {
    if (!analysis) return;
    setStockBriefingLoading(true);
    setStockBriefingError(null);
    try {
      const res = await api.explainExcelRecommendations({
        mode: 'single_stock',
        preset,
        weights: normalizedWeights,
        fileName: analysis.fileName,
        stock,
      });
      setStockBriefings((prev) => ({ ...prev, [stock.id]: res }));
    } catch (err) {
      setStockBriefingError(
        err instanceof Error ? err.message : 'Unable to generate Gemini stock briefing.'
      );
    } finally {
      setStockBriefingLoading(false);
    }
  };

  const handleRunBacktest = async (targetPreset: ExcelStrategyPreset) => {
    setBacktestPreset(targetPreset);
    setBacktestLoading(true);
    setBacktestError(null);
    try {
      const sheetSymbols = rankedStocks.slice(0, 12).map((s) => s.symbol);
      const res = await api.runExcelHistoricalBacktest({
        preset: targetPreset,
        symbols: sheetSymbols.length > 0 ? sheetSymbols : undefined,
      });
      setBacktestResult(res);
    } catch (err) {
      setBacktestError(
        err instanceof Error ? err.message : 'Unable to execute point-in-time historical validation.'
      );
    } finally {
      setBacktestLoading(false);
    }
  };

  const activeStockBriefing = selectedStock ? stockBriefings[selectedStock.id] ?? null : null;

  const filteredAudits = useMemo(() => {
    if (!selectedStock) return [];
    if (auditViewFilter === 'ALL') return selectedStock.parameterAudits;
    return selectedStock.parameterAudits.filter((a) => a.viewGroup === auditViewFilter);
  }, [selectedStock, auditViewFilter]);

  return (
    <div className="space-y-6">
      {/* Page Header & Top Workspace Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Excel Stock Analyzer
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-400">
            Audited 39-parameter spreadsheet scoring engine with zero double-counting, industry-aware benchmarks, freshness/consistency audits, minimum evidence gates, and chronological OOS validation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-md border border-slate-700/90 bg-[#0D1526] p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('analyzer')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                activeTab === 'analyzer'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-slate-100'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Sheet Analyzer</span>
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
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Historical Validation (OOS)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleDownloadSample()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0D1526] hover:bg-slate-800/80 text-slate-200 border border-slate-700/90 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-slate-400" />
            <span>Sample Excel</span>
          </button>

          {analysis && activeTab === 'analyzer' && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload New Sheet</span>
            </button>
          )}
        </div>
      </div>

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.tsv"
        onChange={handleFileInputChange}
        className="hidden"
        aria-label="Upload broker Excel or CSV file"
      />

      {/* Error Alert Banner */}
      {error && (
        <div className="bg-[#0D1526] border border-rose-500/40 rounded-lg px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-slate-400 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: POINT-IN-TIME HISTORICAL VALIDATION & BACKTEST (5/10/20/60D) */}
      {/* ================================================================= */}
      {activeTab === 'backtest' && (
        <div className="space-y-5">
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Point-in-Time Chronological Backtest (Train 50% / Validation 25% / Out-of-Sample 25%)
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Evaluates strictly causal scoring rules on next-session execution (OPEN t+1) across 5, 10, 20, and 60 trading-day horizons with Indian transaction costs and NIFTY 50 benchmark attribution. Thresholds calibrate strictly on Training dates only.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex rounded-md border border-slate-700/90 bg-[#090E1A] p-0.5">
                  <button
                    type="button"
                    onClick={() => setBacktestPreset('long_term')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      backtestPreset === 'long_term'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Long-Term Logic
                  </button>
                  <button
                    type="button"
                    onClick={() => setBacktestPreset('swing')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      backtestPreset === 'swing'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Swing Logic
                  </button>
                </div>

                <button
                  type="button"
                  disabled={backtestLoading}
                  onClick={() => void handleRunBacktest(backtestPreset)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap"
                >
                  {backtestLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>Run Chronological Validation</span>
                </button>
              </div>
            </div>

            {backtestError && (
              <div className="text-xs text-rose-300 flex items-center gap-2 pt-2 border-t border-slate-800/80">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                <span>{backtestError}</span>
              </div>
            )}
          </div>

          {backtestResult && (
            <div className="space-y-5">
              {/* Backtest Run Metadata */}
              <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-400">Strategy &amp; Universe</div>
                  <div className="mt-1 text-sm font-mono font-semibold text-slate-100">
                    {backtestResult.preset === 'long_term' ? 'Long-Term' : 'Swing'} ·{' '}
                    {backtestResult.universeSize} NSE stocks
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-400">Historical Window</div>
                  <div className="mt-1 text-sm font-mono font-semibold text-slate-100">
                    {backtestResult.dateRange.start} → {backtestResult.dateRange.end}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-400">Frozen Train Cutoff</div>
                  <div className="mt-1 text-sm font-mono font-semibold text-sky-400">
                    Score ≥ {backtestResult.splits.train.calibratedBuyCutoff}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-400">Round-Trip Cost Model</div>
                  <div className="mt-1 text-sm font-mono font-semibold text-amber-300">
                    {backtestResult.roundTripCostPct.toFixed(2)}% (Brokerage+STT+Slip)
                  </div>
                </div>
              </div>

              {/* 3 Chronological Split Cards (OOS Featured First!) */}
              {[
                backtestResult.splits.outOfSample,
                backtestResult.splits.validation,
                backtestResult.splits.train,
              ].map((split) => (
                <div
                  key={split.splitName}
                  className={`bg-[#0D1526] border rounded-lg overflow-hidden ${
                    split.splitName === 'out_of_sample'
                      ? 'border-sky-500/45'
                      : 'border-slate-800/90'
                  }`}
                >
                  <div className="px-5 py-3 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-100">{split.label}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400">
                      {split.startDate} → {split.endDate} · {split.rebalanceDatesCount} dates ·{' '}
                      {split.totalObservations} observations
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-800/80 text-[11px] text-slate-400 bg-[#090E1A]/50">
                          <th className="py-2.5 pl-5 pr-3">Horizon</th>
                          <th className="py-2.5 px-3 text-right">Buy Signals</th>
                          <th className="py-2.5 px-3 text-right">Win Rate</th>
                          <th className="py-2.5 px-3 text-right">Avg Gross Ret</th>
                          <th className="py-2.5 px-3 text-right">Avg Net Ret</th>
                          <th className="py-2.5 px-3 text-right">NIFTY 50 Ret</th>
                          <th className="py-2.5 px-3 text-right">Net Alpha</th>
                          <th className="py-2.5 px-3 pr-5 text-right">Max Drawdown</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                        {split.horizons.map((h) => (
                          <tr key={h.horizonDays} className="hover:bg-slate-800/35">
                            <td className="py-2.5 pl-5 pr-3 font-semibold text-slate-100">
                              {h.horizonDays} Trading Days
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-300">
                              {h.buySignalCount} / {h.signalCount}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-200">
                              {h.winRatePct !== null ? `${h.winRatePct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-300">
                              {h.avgGrossReturnPct !== null
                                ? `${h.avgGrossReturnPct >= 0 ? '+' : ''}${h.avgGrossReturnPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-semibold ${
                                h.avgNetReturnPct === null
                                  ? 'text-slate-500'
                                  : h.avgNetReturnPct >= 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                              }`}
                            >
                              {h.avgNetReturnPct !== null
                                ? `${h.avgNetReturnPct >= 0 ? '+' : ''}${h.avgNetReturnPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-400">
                              {h.benchmarkAvgReturnPct !== null
                                ? `${h.benchmarkAvgReturnPct >= 0 ? '+' : ''}${h.benchmarkAvgReturnPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-semibold ${
                                h.avgExcessReturnPct === null
                                  ? 'text-slate-500'
                                  : h.avgExcessReturnPct >= 0
                                    ? 'text-emerald-300'
                                    : 'text-rose-400'
                              }`}
                            >
                              {h.avgExcessReturnPct !== null
                                ? `${h.avgExcessReturnPct >= 0 ? '+' : ''}${h.avgExcessReturnPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 pr-5 text-right text-rose-400">
                              {h.maxDrawdownPct !== null ? `${h.maxDrawdownPct.toFixed(2)}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}

              {/* Anti-Leakage & Survivorship Disclosure */}
              <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-5 space-y-3 text-xs">
                <div className="font-semibold text-slate-200 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-sky-400" />
                  <span>Anti-Leakage Controls &amp; Survivorship Bias Disclosure</span>
                </div>
                <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                  {backtestResult.antiLeakageControls.map((ctrl, i) => (
                    <li key={i}>{ctrl}</li>
                  ))}
                </ul>
                <p className="text-amber-300/90 pt-2 border-t border-slate-800/70">
                  {backtestResult.survivorshipDisclosure}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: EXCEL SHEET ANALYZER                                       */}
      {/* ================================================================= */}
      {activeTab === 'analyzer' && !analysis && (
        <div className="space-y-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`bg-[#0D1526] border-2 border-dashed rounded-lg px-6 py-12 text-center transition-colors ${
              dragActive ? 'border-sky-400 bg-sky-500/5' : 'border-slate-700/90'
            }`}
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-400">
              {loading ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-6 w-6" />
              )}
            </div>

            <h2 className="mt-4 text-base font-semibold text-slate-100">
              {loading
                ? 'Parsing workbook, running consistency audit & scoring...'
                : 'Drop your Marketwatch Excel (.xlsx, .csv, .xls) file here'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-400 max-w-2xl mx-auto leading-relaxed">
              Automatically maps any subset of the 39 supported broker parameters plus optional SECTOR, AS_OF_DATE, and QoQ shareholding change columns (FII_CHG, DII_CHG, PROMOTER_CHG).
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors"
              >
                <Upload className="h-4 w-4" />
                <span>Select Excel / CSV File</span>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => void handleLoadSampleWorkbook()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-800/80 hover:bg-slate-800 disabled:opacity-60 text-slate-200 border border-slate-700 rounded-md transition-colors"
              >
                <Table2 className="h-4 w-4 text-sky-400" />
                <span>Analyze Sample 39-Param Sheet</span>
              </button>
            </div>

            <div className="mt-4 text-[11px] font-mono text-slate-500">
              Max 10 MB · Up to 2,000 rows · Zero double-counting · Minimum evidence tier gates · Unverified timestamp detection
            </div>
          </div>

          {/* 39 Supported Broker Parameters Reference Matrix */}
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  All 39 Supported Marketwatch Parameters (5 Broker Views)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Upload any partial export (e.g., 6–9 columns) or full 39-column sheet — missing columns are never fabricated.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                + SECTOR · AS_OF_DATE · FII_CHG · DII_CHG · EPS_GROWTH
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-800/80">
              {VIEW_GROUPS.map((vg) => {
                const params = EXCEL_39_PARAMETERS.filter((p) => p.viewGroup === vg);
                return (
                  <div key={vg} className="p-4">
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800/70">
                      <span className="text-xs font-semibold text-slate-200">{vg}</span>
                      <span className="text-[11px] font-mono text-slate-500">{params.length}</span>
                    </div>
                    <ul className="mt-2.5 space-y-1.5">
                      {params.map((p) => (
                        <li
                          key={p.key}
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="font-mono text-sky-300">{p.key}</span>
                          <span className="text-slate-400 truncate text-right">{p.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE ANALYSIS WORKSPACE */}
      {activeTab === 'analyzer' && analysis && activeSummary && (
        <div className="space-y-5">
          {/* File Metadata, Freshness Audit, Sheet Selector & Actions */}
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg px-5 py-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-100 min-w-0">
                    <FileSpreadsheet className="h-4 w-4 text-sky-400 shrink-0" />
                    <span className="truncate">{analysis.fileName}</span>
                  </div>
                  <span className="text-xs font-mono text-slate-400">
                    {analysis.matchedParameters.length}/{activeSummary.totalSupportedParameters}{' '}
                    params · {activeSummary.totalStocks} stocks · Avg Evidence Quality{' '}
                    {activeSummary.averageEvidenceQuality}/100
                  </span>
                </div>

                {/* Freshness & Consistency Status Strip */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono ${
                      analysis.freshnessSummary.status === 'verified_fresh'
                        ? 'text-emerald-400'
                        : analysis.freshnessSummary.status === 'verified_recent'
                          ? 'text-sky-300'
                          : 'text-amber-300'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    <span>{analysis.freshnessSummary.label}</span>
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 font-mono ${
                      activeSummary.consistencyIssuesCount === 0
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {activeSummary.consistencyIssuesCount === 0 ? (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {activeSummary.consistencyIssuesCount === 0
                        ? 'Data Consistency: Clean'
                        : `${activeSummary.consistencyIssuesCount} row(s) with consistency warnings/errors`}
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {analysis.sheetNames.length > 1 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    <span>Sheet:</span>
                    <select
                      value={analysis.activeSheet}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      disabled={loading}
                      className="bg-[#090E1A] border border-slate-700 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                    >
                      {analysis.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => setMappingDrawerOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#090E1A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md transition-colors"
                >
                  <Table2 className="h-3.5 w-3.5 text-sky-400" />
                  <span>Column Mapping</span>
                  {mappingDrawerOpen ? (
                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#090E1A] hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-md transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-slate-400" />
                  <span>CSV</span>
                </button>

                <button
                  type="button"
                  disabled={exportingXlsx}
                  onClick={() => void handleExportXlsx()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#090E1A] hover:bg-slate-800 disabled:opacity-60 text-slate-200 border border-slate-700 rounded-md transition-colors"
                >
                  {exportingXlsx ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  <span>Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  disabled={topBriefingLoading || rankedStocks.length === 0}
                  onClick={() => void handleGenerateTopBriefing()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors"
                >
                  {topBriefingLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>AI Top Picks Briefing</span>
                </button>
              </div>
            </div>

            {analysis.warnings.length > 0 && (
              <div className="pt-2.5 border-t border-slate-800/80 space-y-1">
                {analysis.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-amber-300/90">
                    <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Expandable Manual Column Mapping Override Drawer */}
            {mappingDrawerOpen && (
              <div className="pt-4 mt-2 border-t border-slate-800/90 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-100">
                      Column Header Mapping ({analysis.columnMappings.length} columns detected)
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Reassign any broker header name (including SECTOR, AS_OF_DATE, FII_CHG, DII_CHG) and click Apply Mapping.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleApplyOverrides}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Apply Mapping</span>
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto border border-slate-800 rounded-md divide-y divide-slate-800/70">
                  {analysis.columnMappings.map((col) => (
                    <div
                      key={`${col.columnIndex}-${col.originalHeader}`}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-[#090E1A]/60"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-slate-200">{col.originalHeader}</span>
                        <span className="ml-2 text-[11px] font-mono text-slate-500">
                          ({col.nonEmptyCount} rows · {col.viewGroup})
                        </span>
                      </div>
                      <select
                        value={draftOverrides[col.originalHeader] ?? col.mappedField}
                        onChange={(e) =>
                          setDraftOverrides((prev) => ({
                            ...prev,
                            [col.originalHeader]: e.target.value as ExcelMappableFieldKey,
                          }))
                        }
                        className="bg-[#0D1526] border border-slate-700 rounded px-2.5 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500 sm:w-80"
                      >
                        {MAPPABLE_FIELD_OPTIONS.map((grp) => (
                          <optgroup key={grp.group} label={grp.group}>
                            {grp.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Strategy Preset Switcher & 5 Live Custom Weight Sliders */}
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg px-5 py-4 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-200 mr-1">
                  Strategy &amp; Risk Logic:
                </span>
                <div className="inline-flex rounded-md border border-slate-700/90 bg-[#090E1A] p-0.5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handlePresetSwitch('long_term')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      preset === 'long_term'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Long-Term Value &amp; Quality
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handlePresetSwitch('swing')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      preset === 'swing'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Swing &amp; Intraday Momentum
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={handleResetWeights}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Preset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWeightsPanelOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 transition-colors"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{weightsPanelOpen ? 'Hide Sliders' : 'Custom Weights'}</span>
                </button>
              </div>
            </div>

            {weightsPanelOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-3 border-t border-slate-800/80">
                {EXCEL_PILLAR_META.map((pillar) => {
                  const rawVal = rawWeights[pillar.key];
                  const normVal = normalizedWeights[pillar.key];
                  return (
                    <div key={pillar.key} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-200 truncate">
                          {pillar.shortLabel}
                        </span>
                        <span className="font-mono tabular-nums text-sky-400 font-semibold shrink-0">
                          {normVal.toFixed(0)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        step={5}
                        value={rawVal}
                        onChange={(e) =>
                          handleWeightSliderChange(pillar.key, Number(e.target.value))
                        }
                        aria-label={`${pillar.label} weight`}
                        className="w-full accent-sky-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
                      />
                      <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                        {pillar.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4-Column Flat KPI Summary Strip */}
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
            <div className="px-5 py-4">
              <div className="text-xs text-slate-400">Buy Candidates (Gate-Verified)</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-400">
                  {activeSummary.strongBuyCount + activeSummary.buyCount}
                </span>
                <span className="text-xs font-mono text-slate-400">
                  ({activeSummary.strongBuyCount} Strong · {activeSummary.buyCount} Buy)
                </span>
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs text-slate-400">Hold / Gate-Capped</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-amber-300">
                  {activeSummary.holdCount}
                </span>
                <span className="text-xs font-mono text-slate-400">monitor / capped</span>
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs text-slate-400">Sell / Avoid</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-rose-400">
                  {activeSummary.sellCount + activeSummary.strongSellCount}
                </span>
                <span className="text-xs font-mono text-slate-400">
                  ({activeSummary.strongSellCount} Strong Sell)
                </span>
              </div>
            </div>

            <div className="px-5 py-4">
              <div className="text-xs text-slate-400">Avg Evidence Quality (Not Prob.)</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-100">
                  {activeSummary.averageEvidenceQuality}
                </span>
                <span className="text-xs font-mono text-slate-400">
                  /100 · {activeSummary.noSignalCount} No Signal
                </span>
              </div>
            </div>
          </div>

          {/* Optional Gemini Top Buy Picks Briefing (Explanation-Only) */}
          {topBriefingError && (
            <div className="bg-[#0D1526] border border-amber-500/35 rounded-lg px-4 py-3 text-xs text-amber-300 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>{topBriefingError}</span>
              </div>
              <button
                type="button"
                onClick={() => setTopBriefingError(null)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {topBriefing && (
            <div className="bg-[#0D1526] border border-sky-500/35 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-sky-400">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>AI Explanation of Verified Results (Read-Only Narrative)</span>
                    <span className="text-slate-500 font-mono">· {topBriefing.modelUsed}</span>
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-slate-100">
                    {topBriefing.headline}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setTopBriefing(null)}
                  aria-label="Close AI briefing"
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {topBriefing.executiveSummary}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-3 border-t border-slate-800/80 text-xs">
                <div>
                  <div className="font-semibold text-emerald-400 mb-2">Key Buy Drivers</div>
                  <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                    {topBriefing.keyBuyDrivers.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-rose-400 mb-2">Risks &amp; Caveats</div>
                  <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                    {topBriefing.keyRisksAndCaveats.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-sky-400 mb-2">Verification &amp; Data Gaps</div>
                  <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                    {topBriefing.actionableChecklist.map((pt, i) => (
                      <li key={`c-${i}`}>{pt}</li>
                    ))}
                    {topBriefing.dataGapsNoted.map((pt, i) => (
                      <li key={`g-${i}`} className="text-slate-400">
                        {pt}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-800/70">
                {topBriefing.disclaimer}
              </div>
            </div>
          )}

          {/* Ranked Buy Recommendations Table */}
          <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `All (${rankedStocks.length})` },
                    {
                      id: 'BUY_GROUP',
                      label: `Buy (${activeSummary.strongBuyCount + activeSummary.buyCount})`,
                    },
                    { id: 'HOLD', label: `Hold (${activeSummary.holdCount})` },
                    {
                      id: 'SELL_GROUP',
                      label: `Sell (${activeSummary.sellCount + activeSummary.strongSellCount})`,
                    },
                    { id: 'NO_SIGNAL', label: `No Signal (${activeSummary.noSignalCount})` },
                  ] as Array<{ id: SignalFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSignalFilter(tab.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      signalFilter === tab.id
                        ? 'bg-slate-800 text-slate-100 border border-slate-700'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full md:w-64">
                <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter symbol, company, sector..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/90 text-[11px] font-medium text-slate-400 bg-[#090E1A]/60">
                    <th className="py-2.5 pl-5 pr-2">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('rank')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>#</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">Stock · Sector / Size</th>
                    <th className="py-2.5 px-3">Rating</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('score')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>Score</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('evidence')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>Evidence Q.</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">Price</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('pe')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>P/E</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('roe')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>Implied ROE</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('buyRatio')}
                        className="inline-flex items-center gap-1 hover:text-slate-200"
                      >
                        <span>Snap TBQ%</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 pr-5 hidden xl:table-cell">Primary Driver / Gate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredAndSortedStocks.map((st) => {
                    const isSelected = selectedStock?.id === st.id;
                    return (
                      <tr
                        key={st.id}
                        onClick={() => setSelectedStockId(st.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-sky-500/10 hover:bg-sky-500/15'
                            : 'hover:bg-slate-800/45'
                        }`}
                      >
                        <td className="py-2.5 pl-5 pr-2 font-mono tabular-nums text-slate-400">
                          {st.rank}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-100">{st.symbol}</div>
                          <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                            {st.sector ?? st.companyName}
                            {st.sizeCategory !== 'Unclassified' ? ` · ${st.sizeCategory}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <SignalBadge signal={st.signal} />
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {st.compositeScore !== null ? (
                            <span
                              className={`font-semibold ${
                                st.compositeScore >= 65
                                  ? 'text-emerald-400'
                                  : st.compositeScore >= 46
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                              }`}
                            >
                              {st.compositeScore.toFixed(1)}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                          <span>{st.evidenceQuality.score}</span>
                          <span className="text-slate-500">/100</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                          {st.referencePrice !== null ? formatNum(st.referencePrice, '₹') : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                          {st.rawValues.PE !== undefined && st.rawValues.PE !== null
                            ? `${formatNum(st.rawValues.PE)}x`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                          {st.derived.impliedRoePct !== null
                            ? `${st.derived.impliedRoePct.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                          {st.derived.orderBookBuyRatioPct !== null
                            ? `${st.derived.orderBookBuyRatioPct.toFixed(0)}%`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 pr-5 hidden xl:table-cell text-slate-300 max-w-[270px] truncate">
                          {st.tierGateNote ? (
                            <span className="text-amber-300">{st.tierGateNote}</span>
                          ) : (
                            st.topPositiveDriver
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {filteredAndSortedStocks.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-xs text-slate-400">
                        No stocks match the current filter criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* SELECTED STOCK PARAMETER AUDIT INSPECTOR */}
          {selectedStock && (
            <div className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-800/90 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-semibold text-slate-100 font-mono">
                      {selectedStock.symbol}
                    </h2>
                    <span className="text-sm text-slate-300">{selectedStock.companyName}</span>
                    <SignalBadge signal={selectedStock.signal} />
                    {selectedStock.sizeCategory !== 'Unclassified' && (
                      <span className="text-xs font-mono text-slate-400">
                        · {selectedStock.sizeCategory}
                      </span>
                    )}
                    {selectedStock.sector && (
                      <span className="text-xs font-mono text-slate-400">
                        · {selectedStock.sector}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-400">
                    <span>Rank #{selectedStock.rank}</span>
                    <span>·</span>
                    <span>
                      Composite{' '}
                      <strong className="text-slate-100">
                        {selectedStock.compositeScore !== null
                          ? `${selectedStock.compositeScore.toFixed(1)}/100`
                          : 'N/A'}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Evidence Quality{' '}
                      <strong className="text-sky-300">
                        {selectedStock.evidenceQuality.score}/100
                      </strong>
                    </span>
                    <span>·</span>
                    <span>{selectedStock.independentMetricsCount} independent metrics</span>
                    {selectedStock.referencePrice !== null && (
                      <>
                        <span>·</span>
                        <span>
                          Ref {formatNum(selectedStock.referencePrice, '₹')} (
                          {selectedStock.referencePriceSource})
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={stockBriefingLoading}
                  onClick={() => void handleGenerateStockBriefing(selectedStock)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {stockBriefingLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Explain {selectedStock.symbol} with AI</span>
                </button>
              </div>

              {/* Tier Gate / Consistency Warnings Callout */}
              {(selectedStock.tierGateNote || selectedStock.consistency.issues.length > 0) && (
                <div className="px-5 py-3 border-b border-slate-800/80 bg-amber-500/5 space-y-1.5 text-xs">
                  {selectedStock.tierGateNote && (
                    <div className="flex items-start gap-2 text-amber-300">
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                      <span>
                        <strong>Tier Eligibility Gate:</strong> {selectedStock.tierGateNote}
                      </span>
                    </div>
                  )}
                  {selectedStock.consistency.issues.map((issue, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start gap-2 ${
                        issue.severity === 'error' ? 'text-rose-300' : 'text-amber-300/90'
                      }`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        <strong>[{issue.field}]</strong> {issue.message}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* 5-Pillar Breakdown + Evidence Quality Breakdown + Evidence/Risks */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
                <div className="lg:col-span-7 p-5 space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">
                      5-Pillar Non-Double-Counted Breakdown
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      Active Weights Re-Normalized to 100%
                    </span>
                  </div>

                  <div className="space-y-3">
                    {selectedStock.pillars.map((p) => {
                      const pct = p.score ?? 0;
                      const barColor =
                        p.score === null
                          ? 'bg-slate-700'
                          : p.score >= 66
                            ? 'bg-emerald-500'
                            : p.score >= 46
                              ? 'bg-amber-400'
                              : 'bg-rose-500';
                      return (
                        <div key={p.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-200 font-medium">{p.label}</span>
                            <div className="flex items-center gap-2 font-mono tabular-nums">
                              <span className="text-[11px] text-slate-500">
                                {p.available
                                  ? `Eff. Wt ${p.effectiveWeightPct.toFixed(0)}% · ${p.metricsEvaluated} indep.`
                                  : p.descriptiveOnly
                                    ? 'Descriptive only (no QoQ change)'
                                    : 'Unavailable'}
                              </span>
                              <span
                                className={`font-semibold w-10 text-right ${
                                  p.score === null
                                    ? 'text-slate-500'
                                    : p.score >= 66
                                      ? 'text-emerald-400'
                                      : p.score >= 46
                                        ? 'text-amber-300'
                                        : 'text-rose-400'
                                }`}
                              >
                                {p.score !== null ? p.score.toFixed(0) : '—'}
                              </span>
                            </div>
                          </div>
                          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${barColor} transition-all duration-150`}
                              style={{ width: `${p.available ? Math.max(4, pct) : 0}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Separate Evidence Quality Score Breakdown */}
                  <div className="pt-4 border-t border-slate-800/80 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-sky-300">
                        Evidence Quality Score ({selectedStock.evidenceQuality.score}/100)
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        Not a price-gain probability
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-2 text-[11px] font-mono tabular-nums">
                      <div>
                        <div className="text-slate-500">Complete</div>
                        <div className="text-slate-200 font-semibold">
                          {selectedStock.evidenceQuality.completenessPct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Indep.</div>
                        <div className="text-slate-200 font-semibold">
                          {selectedStock.evidenceQuality.independencePct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Freshness</div>
                        <div className="text-slate-200 font-semibold">
                          {selectedStock.evidenceQuality.freshnessPct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Consist.</div>
                        <div className="text-slate-200 font-semibold">
                          {selectedStock.evidenceQuality.consistencyPct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Agreement</div>
                        <div className="text-slate-200 font-semibold">
                          {selectedStock.evidenceQuality.agreementPct}%
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {selectedStock.evidenceQuality.disclaimer}
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-5 p-5 space-y-4 text-xs">
                  <div>
                    <div className="font-semibold text-emerald-400 mb-2">
                      Supporting Independent Evidence
                    </div>
                    {selectedStock.supportingEvidence.length > 0 ? (
                      <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                        {selectedStock.supportingEvidence.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-500">
                        No strong positive triggers detected in mapped columns.
                      </p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-800/80">
                    <div className="font-semibold text-rose-400 mb-2">
                      Risk Flags &amp; Caution Signals
                    </div>
                    {selectedStock.riskFactors.length > 0 ? (
                      <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                        {selectedStock.riskFactors.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-500">
                        No critical risk flags triggered among mapped parameters.
                      </p>
                    )}
                  </div>

                  {selectedStock.hasPillarConflict && selectedStock.conflictNote && (
                    <div className="pt-3 border-t border-slate-800/80 flex items-start gap-2 text-amber-300">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                      <span>{selectedStock.conflictNote}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional Per-Stock Gemini Explanation */}
              {stockBriefingError && (
                <div className="px-5 py-3 border-t border-slate-800/90 text-xs text-amber-300 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{stockBriefingError}</span>
                </div>
              )}

              {activeStockBriefing && (
                <div className="px-5 py-4 border-t border-sky-500/30 bg-sky-500/5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{activeStockBriefing.headline}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      · {activeStockBriefing.modelUsed} (explanation only)
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {activeStockBriefing.executiveSummary}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2 border-t border-slate-800/70">
                    <div>
                      <div className="font-medium text-emerald-400 mb-1">Verified Strengths</div>
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {activeStockBriefing.keyBuyDrivers.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-medium text-rose-400 mb-1">Verified Risks</div>
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {activeStockBriefing.keyRisksAndCaveats.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-medium text-sky-400 mb-1">Checklist &amp; Data Gaps</div>
                      <ul className="space-y-1 text-slate-300 list-disc pl-4">
                        {activeStockBriefing.actionableChecklist.map((d, i) => (
                          <li key={`a-${i}`}>{d}</li>
                        ))}
                        {activeStockBriefing.dataGapsNoted.map((d, i) => (
                          <li key={`g-${i}`} className="text-slate-400">
                            {d}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Parameter-by-Parameter Audit Table */}
              <div className="border-t border-slate-800/90">
                <div className="px-5 py-3 bg-[#090E1A]/50 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80">
                  <span className="text-xs font-semibold text-slate-200">
                    Parameter-by-Parameter Excel Audit ({filteredAudits.length} fields ·{' '}
                    {selectedStock.independentMetricsCount} scored independently)
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', ...VIEW_GROUPS, 'Optional History'] as const).map((vg) => (
                      <button
                        key={vg}
                        type="button"
                        onClick={() => setAuditViewFilter(vg)}
                        className={`px-2 py-1 text-[11px] rounded transition-colors ${
                          auditViewFilter === vg
                            ? 'bg-slate-800 text-slate-100 font-medium'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {vg === 'ALL' ? 'All Views' : vg.replace(' View', '')}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-[11px] text-slate-400">
                        <th className="py-2 pl-5 pr-3">Parameter</th>
                        <th className="py-2 px-3 text-right">Excel Value</th>
                        <th className="py-2 px-3">Derived Metric</th>
                        <th className="py-2 px-3 text-right">Score</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Benchmark Context</th>
                        <th className="py-2 px-3 pr-5">Deterministic Rule Rationale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredAudits.map((audit) => (
                        <tr key={audit.paramKey} className="hover:bg-slate-800/30">
                          <td className="py-2 pl-5 pr-3 whitespace-nowrap">
                            <span className="font-mono font-medium text-sky-300">
                              {audit.paramKey}
                            </span>
                            <span className="ml-2 text-slate-400 hidden sm:inline">
                              {audit.label}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                            {audit.rawDisplay}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                            {audit.derivedDisplay ?? '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                            {audit.contributesToScore && audit.score !== null
                              ? audit.score.toFixed(0)
                              : '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <VerdictTag verdict={audit.verdict} />
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-400 max-w-[210px]">
                            {audit.benchmarkContext}
                          </td>
                          <td className="py-2 px-3 pr-5 text-slate-300">{audit.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">{analysis.methodologyNote}</p>
        </div>
      )}
    </div>
  );
}
