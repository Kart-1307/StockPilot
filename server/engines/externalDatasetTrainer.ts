import fs from 'node:fs';
import path from 'node:path';
import type { OHLCVBar } from '../../src/types/market.ts';
import {
  ML_FEATURE_NAMES,
  applyPlattScaler,
  buildCausalFeatureDataset,
  computeOverlapSampleWeights,
  computeRocAuc,
  fitBoostedStumps,
  fitLogisticRegression,
  fitPlattScaler,
  fitStandardizer,
  predictBoostedStumps,
  predictLogistic,
  resetExternalPanelModelCache,
  roundMl,
  transformMatrix,
  type ExternalPanelModelArtifact,
} from './mlPredictionEngine.ts';

interface PanelObservation {
  symbol: string;
  date: string;
  features: number[];
  forwardReturnPct: number;
}

export interface TrainExternalModelOptions {
  inputPath: string;
  horizonDays?: number;
  benchmarkPath?: string;
  outputPath?: string;
  datasetName?: string;
}

function normalizeDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  // Handle DD-MMM-YYYY (common NSE Bhavcopy format like 15-NOV-2024)
  const bhavMatch = cleaned.match(/^(\d{1,2})[-/]([A-Za-z]{3})[-/](\d{4})$/);
  if (bhavMatch) {
    const months: Record<string, string> = {
      jan: '01',
      feb: '02',
      mar: '03',
      apr: '04',
      may: '05',
      jun: '06',
      jul: '07',
      aug: '08',
      sep: '09',
      oct: '10',
      nov: '11',
      dec: '12',
    };
    const m = months[bhavMatch[2].toLowerCase()];
    if (m) return `${bhavMatch[3]}-${m}-${bhavMatch[1].padStart(2, '0')}`;
  }
  const parsed = Date.parse(cleaned);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const norm = headers.map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const cand of candidates) {
    const idx = norm.indexOf(cand.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseCsvRowsToSymbolBars(
  csvText: string,
  fallbackSymbol: string
): Map<string, OHLCVBar[]> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const symbolMap = new Map<string, OHLCVBar[]>();
  if (lines.length < 2) return symbolMap;

  const headers = splitCsvLine(lines[0]);
  const dateIdx = findColumnIndex(headers, ['Date', 'TIMESTAMP', 'TradeDate', 'Time']);
  const symIdx = findColumnIndex(headers, ['Symbol', 'SYMBOL', 'Ticker', 'SC_NAME']);
  const seriesIdx = findColumnIndex(headers, ['SERIES']);
  const openIdx = findColumnIndex(headers, ['Open', 'OPEN']);
  const highIdx = findColumnIndex(headers, ['High', 'HIGH']);
  const lowIdx = findColumnIndex(headers, ['Low', 'LOW']);
  const closeIdx = findColumnIndex(headers, ['Close', 'CLOSE', 'LAST', 'PREVCLOSE']);
  const adjCloseIdx = findColumnIndex(headers, ['Adj Close', 'AdjClose', 'ADJ_CLOSE']);
  const volIdx = findColumnIndex(headers, ['Volume', 'VOLUME', 'TOTTRDQTY', 'Shares Traded']);

  if (dateIdx === -1 || closeIdx === -1) return symbolMap;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length <= Math.max(dateIdx, closeIdx)) continue;

    // For NSE Bhavcopy, keep EQ / BE equity series when SERIES column exists
    if (seriesIdx !== -1) {
      const ser = (cols[seriesIdx] ?? '').trim().toUpperCase();
      if (ser && ser !== 'EQ' && ser !== 'BE' && ser !== 'SM') continue;
    }

    const date = normalizeDate(cols[dateIdx] ?? '');
    if (!date) continue;

    const close = Number(cols[closeIdx]);
    if (!Number.isFinite(close) || close <= 0) continue;

    const adjRaw = adjCloseIdx !== -1 ? Number(cols[adjCloseIdx]) : close;
    const adjClose = Number.isFinite(adjRaw) && adjRaw > 0 ? adjRaw : close;
    const open = openIdx !== -1 && Number.isFinite(Number(cols[openIdx])) ? Number(cols[openIdx]) : close;
    const high = highIdx !== -1 && Number.isFinite(Number(cols[highIdx])) ? Number(cols[highIdx]) : close;
    const low = lowIdx !== -1 && Number.isFinite(Number(cols[lowIdx])) ? Number(cols[lowIdx]) : close;
    const volume = volIdx !== -1 && Number.isFinite(Number(cols[volIdx])) ? Math.max(0, Number(cols[volIdx])) : 0;

    const rawSym = symIdx !== -1 ? (cols[symIdx] ?? '').trim().toUpperCase() : fallbackSymbol;
    const sym = rawSym || fallbackSymbol;

    const existing = symbolMap.get(sym) ?? [];
    const timestamp = Math.floor(Date.parse(date) / 1000);
    existing.push({ time: date, timestamp, open, high, low, close, adjClose, volume });
    symbolMap.set(sym, existing);
  }

  // Sort chronologically, dedup same date, and apply corporate-action discontinuity sanity filter
  for (const [sym, bars] of symbolMap.entries()) {
    const byDate = new Map<string, OHLCVBar>();
    for (const b of bars) byDate.set(b.time, b);
    const sorted = Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));

    // Drop corrupted zero/negative or extreme unadjusted split jumps (>65% single-day price ratio without Adj Close continuity)
    const clean: OHLCVBar[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const b = sorted[i];
      if (clean.length > 0) {
        const prev = clean[clean.length - 1];
        const prevPx = prev.adjClose ?? prev.close;
        const currPx = b.adjClose ?? b.close;
        const jump = prevPx > 0 ? Math.abs((currPx - prevPx) / prevPx) : 0;
        if (jump > 0.65) continue;
      }
      clean.push(b);
    }
    symbolMap.set(sym, clean);
  }

  return symbolMap;
}

export function loadExternalCsvDirectoryOrFile(inputPath: string): Map<string, OHLCVBar[]> {
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Dataset path does not exist: ${resolved}`);
  }

  const combined = new Map<string, OHLCVBar[]>();
  const stat = fs.statSync(resolved);
  const files = stat.isDirectory()
    ? fs
        .readdirSync(resolved)
        .filter((f) => f.toLowerCase().endsWith('.csv'))
        .map((f) => path.join(resolved, f))
    : [resolved];

  if (files.length === 0) {
    throw new Error(`No .csv files found in ${resolved}`);
  }

  for (const file of files) {
    const baseName = path.basename(file, path.extname(file)).toUpperCase();
    const text = fs.readFileSync(file, 'utf-8');
    const parsed = parseCsvRowsToSymbolBars(text, baseName);
    for (const [sym, bars] of parsed.entries()) {
      const merged = combined.get(sym) ?? [];
      merged.push(...bars);
      combined.set(sym, merged);
    }
  }

  for (const [sym, bars] of combined.entries()) {
    const byDate = new Map<string, OHLCVBar>();
    for (const b of bars) byDate.set(b.time, b);
    combined.set(
      sym,
      Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time))
    );
  }

  return combined;
}

function buildCrossSectionalBenchmark(symbolBarsMap: Map<string, OHLCVBar[]>): OHLCVBar[] {
  const dateReturns = new Map<string, number[]>();
  for (const bars of symbolBarsMap.values()) {
    for (let i = 1; i < bars.length; i += 1) {
      const prev = bars[i - 1].adjClose ?? bars[i - 1].close;
      const curr = bars[i].adjClose ?? bars[i].close;
      if (prev > 0 && curr > 0) {
        const arr = dateReturns.get(bars[i].time) ?? [];
        arr.push((curr - prev) / prev);
        dateReturns.set(bars[i].time, arr);
      }
    }
  }
  const dates = Array.from(dateReturns.keys()).sort();
  const bench: OHLCVBar[] = [];
  let level = 10000;
  for (const d of dates) {
    const rets = dateReturns.get(d) ?? [0];
    const meanRet = rets.reduce((a, b) => a + b, 0) / rets.length;
    level = Math.max(100, level * (1 + meanRet));
    bench.push({
      time: d,
      timestamp: Math.floor(Date.parse(d) / 1000),
      open: level,
      high: level,
      low: level,
      close: level,
      adjClose: level,
      volume: 0,
    });
  }
  return bench;
}

/**
 * Trains a multi-stock cross-sectional ML panel model using chronological date-level
 * expanding-window walk-forward validation with embargo, saving to data/models/panel_model.json.
 */
export function trainPanelModelFromPath(options: TrainExternalModelOptions): {
  artifact: ExternalPanelModelArtifact;
  outputPath: string;
} {
  const horizonDays = options.horizonDays ?? 20;
  const outputPath = path.resolve(
    options.outputPath ?? path.join(process.cwd(), 'data', 'models', 'panel_model.json')
  );
  const symbolBarsMap = loadExternalCsvDirectoryOrFile(options.inputPath);

  let benchmarkBars: OHLCVBar[] = [];
  if (options.benchmarkPath) {
    const benchMap = loadExternalCsvDirectoryOrFile(options.benchmarkPath);
    const first = benchMap.values().next();
    if (!first.done) benchmarkBars = first.value;
  }
  if (benchmarkBars.length < 60) {
    const nifty = symbolBarsMap.get('^NSEI') ?? symbolBarsMap.get('NIFTY50') ?? symbolBarsMap.get('NIFTY');
    benchmarkBars = nifty && nifty.length >= 60 ? nifty : buildCrossSectionalBenchmark(symbolBarsMap);
  }

  const observations: PanelObservation[] = [];
  const activeSymbols: string[] = [];

  for (const [symbol, bars] of symbolBarsMap.entries()) {
    if (symbol === '^NSEI' || symbol === 'NIFTY50' || symbol === 'NIFTY') continue;
    if (bars.length < 95) continue;
    const rows = buildCausalFeatureDataset(bars, benchmarkBars, horizonDays);
    const labeled = rows.filter((r) => r.forwardReturnPct !== null);
    if (labeled.length < 20) continue;
    activeSymbols.push(symbol);
    for (const r of labeled) {
      observations.push({
        symbol,
        date: r.date,
        features: r.features,
        forwardReturnPct: r.forwardReturnPct ?? 0,
      });
    }
  }

  if (observations.length < 180) {
    throw new Error(
      `Insufficient panel observations after feature warmup (${observations.length} found; need at least 180 across symbols).`
    );
  }

  // Group observations chronologically by date and compute cross-sectional median target per date
  const byDate = new Map<string, PanelObservation[]>();
  for (const obs of observations) {
    const arr = byDate.get(obs.date) ?? [];
    arr.push(obs);
    byDate.set(obs.date, arr);
  }
  const uniqueDates = Array.from(byDate.keys()).sort();
  if (uniqueDates.length < 60) {
    throw new Error(`Insufficient chronological dates (${uniqueDates.length}); need at least 60.`);
  }

  const dateMedianRet = new Map<string, number>();
  for (const d of uniqueDates) {
    const rets = (byDate.get(d) ?? []).map((o) => o.forwardReturnPct).sort((a, b) => a - b);
    const mid = Math.floor(rets.length / 2);
    dateMedianRet.set(d, rets.length % 2 === 1 ? rets[mid] : (rets[mid - 1] + rets[mid]) / 2);
  }

  const labeledAll = observations
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((o) => ({
      ...o,
      y: (o.forwardReturnPct > (dateMedianRet.get(o.date) ?? 0) ? 1 : 0) as 0 | 1,
    }));

  // 4-fold chronological date-level walk-forward validation with embargo gap
  const folds = 4;
  const minTrainDateIdx = Math.max(25, Math.floor(uniqueDates.length * 0.48));
  const dateFoldSize = Math.floor((uniqueDates.length - minTrainDateIdx) / folds);
  if (dateFoldSize < 5) {
    throw new Error(`Date span too narrow for 4-fold validation (${uniqueDates.length} dates).`);
  }

  const priorOosProbs: number[] = [];
  const priorOosActuals: number[] = [];
  const finalOosProbs: number[] = [];
  const finalOosActuals: Array<0 | 1> = [];
  let foldsCompleted = 0;

  for (let f = 0; f < folds; f += 1) {
    const testDateStartIdx = minTrainDateIdx + f * dateFoldSize;
    const testDateEndIdx =
      f === folds - 1
        ? uniqueDates.length
        : Math.min(uniqueDates.length, testDateStartIdx + dateFoldSize);
    const embargoDates = Math.max(5, Math.min(horizonDays, Math.floor(testDateStartIdx * 0.35)));
    const trainDateEndIdx = Math.max(15, testDateStartIdx - embargoDates);

    const trainCutoffDate = uniqueDates[trainDateEndIdx - 1];
    const testStartDate = uniqueDates[testDateStartIdx];
    const testEndDate = uniqueDates[testDateEndIdx - 1];

    const trainSubset = labeledAll.filter((o) => o.date <= trainCutoffDate);
    const testSubset = labeledAll.filter((o) => o.date >= testStartDate && o.date <= testEndDate);
    if (trainSubset.length < 40 || testSubset.length < 15) continue;

    const XTrainRaw = trainSubset.map((o) => o.features);
    const yTrain = trainSubset.map((o) => o.y);
    const XTestRaw = testSubset.map((o) => o.features);

    const scaler = fitStandardizer(XTrainRaw);
    const XTrain = transformMatrix(XTrainRaw, scaler);
    const XTest = transformMatrix(XTestRaw, scaler);
    const weights = computeOverlapSampleWeights(XTrain.length, horizonDays);

    const logModel = fitLogisticRegression(XTrain, yTrain, 2.2, 0.11, 180, weights);
    const boostModel = fitBoostedStumps(XTrain, yTrain, 20, 0.14, weights);
    const foldPlatt = priorOosProbs.length >= 30 ? fitPlattScaler(priorOosProbs, priorOosActuals) : null;

    const rawProbs: number[] = [];
    for (let i = 0; i < XTest.length; i += 1) {
      const pRaw = 0.55 * predictLogistic(XTest[i], logModel) + 0.45 * predictBoostedStumps(XTest[i], boostModel);
      const pCal = applyPlattScaler(pRaw, foldPlatt);
      rawProbs.push(pRaw);
      finalOosProbs.push(pCal);
      finalOosActuals.push(testSubset[i].y);
    }
    for (let i = 0; i < rawProbs.length; i += 1) {
      priorOosProbs.push(rawProbs[i]);
      priorOosActuals.push(testSubset[i].y);
    }
    foldsCompleted += 1;
  }

  if (finalOosProbs.length === 0) {
    throw new Error('Walk-forward cross-validation produced 0 out-of-sample predictions.');
  }

  let correct = 0;
  let brierSum = 0;
  let posSum = 0;
  for (let i = 0; i < finalOosProbs.length; i += 1) {
    const pred = finalOosProbs[i] >= 0.5 ? 1 : 0;
    if (pred === finalOosActuals[i]) correct += 1;
    brierSum += (finalOosProbs[i] - finalOosActuals[i]) ** 2;
    posSum += finalOosActuals[i];
  }

  const oosAccuracyPct = roundMl((correct / finalOosProbs.length) * 100, 1);
  const brierScore = roundMl(brierSum / finalOosProbs.length, 3);
  const pBar = posSum / finalOosProbs.length;
  const baselineUpRatePct = roundMl(pBar * 100, 1);
  const climBrier = pBar * (1 - pBar);
  const brierSkillScore = climBrier > 1e-4 ? roundMl(1 - brierScore / climBrier, 3) : 0;
  const rocAuc = computeRocAuc(finalOosProbs, finalOosActuals);
  const passesQualityGate =
    brierSkillScore > 0 && (rocAuc === null || rocAuc >= 0.53) && finalOosProbs.length >= 30;

  // Final model fitted on full labeled panel
  const XFullRaw = labeledAll.map((o) => o.features);
  const yFull = labeledAll.map((o) => o.y);
  const fullScaler = fitStandardizer(XFullRaw);
  const XFull = transformMatrix(XFullRaw, fullScaler);
  const fullWeights = computeOverlapSampleWeights(XFull.length, horizonDays);

  const finalLogModel = fitLogisticRegression(XFull, yFull, 2.2, 0.11, 180, fullWeights);
  const finalBoostModel = fitBoostedStumps(XFull, yFull, 20, 0.14, fullWeights);
  const finalPlatt = priorOosProbs.length >= 30 ? fitPlattScaler(priorOosProbs, priorOosActuals) : null;

  const artifact: ExternalPanelModelArtifact = {
    version: 1,
    trainedAt: new Date().toISOString(),
    datasetName: options.datasetName ?? path.basename(options.inputPath),
    horizonDays,
    targetMode: 'cross_sectional_median_excess',
    featureNames: [...ML_FEATURE_NAMES],
    symbolsCount: activeSymbols.length,
    totalRowsEvaluated: labeledAll.length,
    scaler: fullScaler,
    logisticModel: finalLogModel,
    boostModel: finalBoostModel,
    plattScaler: finalPlatt,
    validation: {
      folds: foldsCompleted,
      oosPredictions: finalOosProbs.length,
      oosAccuracyPct,
      baselineUpRatePct,
      brierScore,
      brierSkillScore,
      rocAuc,
      passesQualityGate,
    },
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(artifact, null, 2), 'utf-8');
  fs.renameSync(tmpPath, outputPath);
  resetExternalPanelModelCache();

  return { artifact, outputPath };
}
