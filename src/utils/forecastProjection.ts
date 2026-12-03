import type { SwingSetupEstimates, WalkForwardMLPrediction } from '../types/advisor';
import type { TechnicalAnalysisResponse } from '../types/analysis';
import type { OHLCVBar } from '../types/market';

export interface ForecastPoint {
  date: string;
  dayOffset: number;
  median: number;
  lowerP25: number;
  upperP75: number;
}

export interface ForecastProjectionBundle {
  horizonDays: 5 | 20;
  sourceMode: 'ml_calibrated' | 'analog_noisy' | 'statistical_drift';
  passesQualityGate: boolean;
  probPositive: number | null;
  anchorDate: string;
  anchorPrice: number;
  medianChangePct: number;
  p25ChangePct: number;
  p75ChangePct: number;
  stopLoss: number | null;
  target1: number | null;
  points: ForecastPoint[];
  summaryNote: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function addFutureTradingDates(startIsoDate: string, count: number): string[] {
  const baseMs = Date.parse(`${startIsoDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return [];
  const d = new Date(baseMs);
  const dates: string[] = [];
  while (dates.length < count) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      dates.push(d.toISOString().slice(0, 10));
    }
  }
  return dates;
}

/**
 * Generates an honest forward prediction trajectory + interquartile uncertainty cone (P25-P75)
 * anchored to the latest verified close using Walk-Forward ML analogs and/or 60D linear drift.
 */
export function buildForwardForecastProjection(params: {
  latestBar: OHLCVBar | null;
  horizonDays: 5 | 20;
  mlPrediction?: WalkForwardMLPrediction | null;
  technical?: TechnicalAnalysisResponse | null;
  swingSetup?: SwingSetupEstimates | null;
}): ForecastProjectionBundle | null {
  const { latestBar, horizonDays, mlPrediction, technical, swingSetup } = params;
  if (!latestBar || !Number.isFinite(latestBar.close) || latestBar.close <= 0) {
    return null;
  }

  const anchorPrice = latestBar.close;
  const anchorDate = latestBar.time.slice(0, 10);
  const futureDates = addFutureTradingDates(anchorDate, horizonDays);
  if (futureDates.length === 0) return null;

  // Statistical drift + volatility cone baseline
  const annDriftPct = technical?.statisticalMetrics.linearRegression60D.annualisedDriftPct ?? 0;
  const annVolPct = technical?.statisticalMetrics.annualisedVolatilityPct ?? 24;
  const statMedianPct = (annDriftPct * horizonDays) / 252;
  const iqrSpreadPct = 0.6745 * annVolPct * Math.sqrt(horizonDays / 252);
  const statP25 = statMedianPct - iqrSpreadPct;
  const statP75 = statMedianPct + iqrSpreadPct;

  let sourceMode: ForecastProjectionBundle['sourceMode'] = 'statistical_drift';
  let medianChangePct = statMedianPct;
  let p25ChangePct = statP25;
  let p75ChangePct = statP75;
  let passesQualityGate = false;
  let probPositive: number | null = null;

  if (mlPrediction && mlPrediction.horizonDays === horizonDays) {
    passesQualityGate = mlPrediction.passesQualityGate;
    probPositive = mlPrediction.probPositive;
    const mlMed = mlPrediction.expectedReturnRangePct.median;
    const mlP25 = mlPrediction.expectedReturnRangePct.p25;
    const mlP75 = mlPrediction.expectedReturnRangePct.p75;

    if (mlPrediction.passesQualityGate) {
      sourceMode = 'ml_calibrated';
      medianChangePct = mlMed;
      p25ChangePct = mlP25;
      p75ChangePct = mlP75;
    } else {
      sourceMode = 'analog_noisy';
      // Blend noisy analog slightly with statistical volatility cone rather than trusting uncalibrated signal
      medianChangePct = 0.35 * mlMed + 0.65 * statMedianPct;
      p25ChangePct = Math.min(0.4 * mlP25 + 0.6 * statP25, medianChangePct - 0.5);
      p75ChangePct = Math.max(0.4 * mlP75 + 0.6 * statP75, medianChangePct + 0.5);
    }
  } else if (mlPrediction) {
    // Scale available horizon ML analog cautiously when toggling 5D vs 20D on Explorer
    const ratio = horizonDays / Math.max(1, mlPrediction.horizonDays);
    passesQualityGate = mlPrediction.passesQualityGate;
    probPositive = mlPrediction.probPositive;
    sourceMode = mlPrediction.passesQualityGate ? 'ml_calibrated' : 'analog_noisy';
    const scaledMed = mlPrediction.expectedReturnRangePct.median * ratio;
    const halfBand =
      Math.max(1, (mlPrediction.expectedReturnRangePct.p75 - mlPrediction.expectedReturnRangePct.p25) / 2) *
      Math.sqrt(ratio);
    medianChangePct = mlPrediction.passesQualityGate ? scaledMed : 0.4 * scaledMed + 0.6 * statMedianPct;
    p25ChangePct = medianChangePct - halfBand;
    p75ChangePct = medianChangePct + halfBand;
  }

  // Clamp extreme synthetic spikes cleanly to plausible horizon bounds
  const cap = horizonDays === 5 ? 25 : 45;
  medianChangePct = round2(Math.max(-cap, Math.min(cap, medianChangePct)));
  p25ChangePct = round2(Math.max(-cap * 1.3, Math.min(medianChangePct, p25ChangePct)));
  p75ChangePct = round2(Math.min(cap * 1.3, Math.max(medianChangePct, p75ChangePct)));

  const points: ForecastPoint[] = [
    {
      date: anchorDate,
      dayOffset: 0,
      median: round2(anchorPrice),
      lowerP25: round2(anchorPrice),
      upperP75: round2(anchorPrice),
    },
  ];

  const medStepPct = medianChangePct;
  const lowDevPct = p25ChangePct - medianChangePct;
  const highDevPct = p75ChangePct - medianChangePct;

  for (let i = 0; i < futureDates.length; i += 1) {
    const step = i + 1;
    const frac = step / horizonDays;
    const sqrtFrac = Math.sqrt(frac);
    const medVal = anchorPrice * (1 + (medStepPct * frac) / 100);
    const lowVal = Math.max(1, anchorPrice * (1 + (medStepPct * frac + lowDevPct * sqrtFrac) / 100));
    const highVal = anchorPrice * (1 + (medStepPct * frac + highDevPct * sqrtFrac) / 100);

    points.push({
      date: futureDates[i],
      dayOffset: step,
      median: round2(medVal),
      lowerP25: round2(Math.min(medVal, lowVal)),
      upperP75: round2(Math.max(medVal, highVal)),
    });
  }

  const summaryNote =
    sourceMode === 'ml_calibrated'
      ? `Calibrated ML + Analog +${horizonDays}D cone (${probPositive !== null ? `${Math.round(probPositive * 100)}% P(Up)` : 'Active'}) — P25 ${p25ChangePct > 0 ? '+' : ''}${p25ChangePct}% to P75 ${p75ChangePct > 0 ? '+' : ''}${p75ChangePct}%.`
      : sourceMode === 'analog_noisy'
        ? `ML gate held back (noisy OOS calibration); blended +${horizonDays}D regression drift & volatility IQR cone.`
        : `+${horizonDays}D 60-day linear drift & annualised volatility IQR cone (research scenario only).`;

  return {
    horizonDays,
    sourceMode,
    passesQualityGate,
    probPositive,
    anchorDate,
    anchorPrice,
    medianChangePct,
    p25ChangePct,
    p75ChangePct,
    stopLoss: horizonDays === 5 && swingSetup?.available ? swingSetup.stopLoss : null,
    target1: horizonDays === 5 && swingSetup?.available ? swingSetup.target1 : null,
    points,
    summaryNote,
  };
}
