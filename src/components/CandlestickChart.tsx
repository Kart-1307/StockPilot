import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type LineData,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { AlertTriangle, BarChart2, CandlestickChart as CandleIcon, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { StockRecommendationReport } from '../types/advisor';
import type { IndicatorSeriesPoint, TechnicalAnalysisResponse } from '../types/analysis';
import type { OHLCVBar, StockHistoryResponse, Timeframe } from '../types/market';
import { buildForwardForecastProjection, type ForecastPoint } from '../utils/forecastProjection';
import { formatPrice, formatSignedPercent, formatTimestampIST, formatVolume } from '../utils/formatters';
import { MetricInfoTip } from './UsabilityPrimitives';

const TIMEFRAMES: Timeframe[] = ['1D', '1W', '1M', '3M', '6M', '1Y', '5Y'];
export type ForecastHorizonMode = 'off' | '5d' | '20d';

interface CandlestickChartProps {
  history: StockHistoryResponse | null;
  indicatorSeries?: IndicatorSeriesPoint[];
  technical?: TechnicalAnalysisResponse | null;
  recommendation?: StockRecommendationReport | null;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  defaultForecastMode?: ForecastHorizonMode;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

function toChartTime(bar: OHLCVBar, intraday: boolean): Time {
  if (intraday) {
    return bar.timestamp as UTCTimestamp;
  }
  return bar.time as Time;
}

export function CandlestickChart({
  history,
  indicatorSeries = [],
  technical = null,
  recommendation = null,
  timeframe,
  onTimeframeChange,
  defaultForecastMode = '5d',
  loading,
  error,
  onRetry,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [chartType, setChartType] = useState<'candles' | 'line'>('candles');
  const [showEma20, setShowEma20] = useState(false);
  const [showEma50, setShowEma50] = useState(true);
  const [showEma200, setShowEma200] = useState(false);
  const [showBollinger, setShowBollinger] = useState(false);
  const [forecastMode, setForecastMode] = useState<ForecastHorizonMode>(defaultForecastMode);
  const [hoveredBar, setHoveredBar] = useState<OHLCVBar | null>(null);
  const [hoveredForecast, setHoveredForecast] = useState<ForecastPoint | null>(null);

  const isIntraday = timeframe === '1D' || timeframe === '1W';
  const bars = history?.bars ?? [];
  const latestBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const activeBar = hoveredBar ?? latestBar;

  const forecastBundle = useMemo(() => {
    if (isIntraday || forecastMode === 'off' || !latestBar) return null;
    const horizonDays: 5 | 20 = forecastMode === '20d' ? 20 : 5;
    if (!recommendation?.mlPrediction && !technical) return null;
    return buildForwardForecastProjection({
      latestBar,
      horizonDays,
      mlPrediction: recommendation?.mlPrediction ?? null,
      technical,
      swingSetup: recommendation?.swingSetup ?? null,
    });
  }, [isIntraday, forecastMode, latestBar, recommendation, technical]);

  const barByTimeKey = useMemo(() => {
    const map = new Map<string, OHLCVBar>();
    for (const b of bars) {
      map.set(isIntraday ? String(b.timestamp) : b.time, b);
    }
    return map;
  }, [bars, isIntraday]);

  const forecastByDate = useMemo(() => {
    const map = new Map<string, ForecastPoint>();
    if (forecastBundle) {
      for (const pt of forecastBundle.points) {
        if (pt.dayOffset > 0) map.set(pt.date, pt);
      }
    }
    return map;
  }, [forecastBundle]);

  const indicatorByDate = useMemo(() => {
    const map = new Map<string, IndicatorSeriesPoint>();
    for (const pt of indicatorSeries) {
      map.set(pt.date, pt);
    }
    return map;
  }, [indicatorSeries]);

  useEffect(() => {
    setHoveredBar(null);
    setHoveredForecast(null);
  }, [history?.symbol, timeframe]);

  useEffect(() => {
    setForecastMode(defaultForecastMode);
  }, [defaultForecastMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || bars.length === 0) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: 410,
      layout: {
        background: { type: ColorType.Solid, color: '#0D1526' },
        textColor: '#94A3B8',
        fontFamily: '"IBM Plex Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.7)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.7)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#475569',
          labelBackgroundColor: '#1E293B',
        },
        horzLine: {
          color: '#475569',
          labelBackgroundColor: '#1E293B',
        },
      },
      rightPriceScale: {
        borderColor: '#1E293B',
        scaleMargins: {
          top: 0.08,
          bottom: 0.24,
        },
      },
      timeScale: {
        borderColor: '#1E293B',
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: forecastBundle ? 4 : 1,
      },
    });

    chartRef.current = chart;

    if (chartType === 'candles') {
      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#10B981',
        downColor: '#EF4444',
        borderUpColor: '#10B981',
        borderDownColor: '#EF4444',
        wickUpColor: '#10B981',
        wickDownColor: '#EF4444',
      });

      const candleData: CandlestickData<Time>[] = bars.map((b) => ({
        time: toChartTime(b, isIntraday),
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }));
      candleSeries.setData(candleData);
    } else {
      const lineSeries = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
      });

      const lineData: LineData<Time>[] = bars.map((b) => ({
        time: toChartTime(b, isIntraday),
        value: b.close,
      }));
      lineSeries.setData(lineData);
    }

    // Optional Stage 2 Moving Average & Bollinger Overlays (daily timeframes)
    if (!isIntraday && indicatorByDate.size > 0) {
      const addOverlay = (
        extractor: (pt: IndicatorSeriesPoint) => number | null,
        color: string,
        lineWidth: 1 | 2 = 1
      ) => {
        const pts: LineData<Time>[] = [];
        for (const b of bars) {
          const ind = indicatorByDate.get(b.time);
          const v = ind ? extractor(ind) : null;
          if (v !== null) {
            pts.push({ time: b.time as Time, value: v });
          }
        }
        if (pts.length > 1) {
          const s = chart.addSeries(LineSeries, {
            color,
            lineWidth,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          s.setData(pts);
        }
      };

      if (showEma20) addOverlay((p) => p.ema20, '#38BDF8', 1);
      if (showEma50) addOverlay((p) => p.ema50, '#F59E0B', 2);
      if (showEma200) addOverlay((p) => p.ema200, '#A78BFA', 2);
      if (showBollinger) {
        addOverlay((p) => p.bbUpper, 'rgba(148, 163, 184, 0.55)', 1);
        addOverlay((p) => p.bbLower, 'rgba(148, 163, 184, 0.55)', 1);
      }
    }

    // Engine-Driven Forward Prediction Trajectory & Uncertainty Cone (P25 - Median - P75)
    if (forecastBundle && forecastBundle.points.length >= 2) {
      const isPositive = forecastBundle.medianChangePct > 0.35;
      const isNegative = forecastBundle.medianChangePct < -0.35;
      const medianColor = isPositive ? '#10B981' : isNegative ? '#F43F5E' : '#38BDF8';
      const coneColor = 'rgba(148, 163, 184, 0.55)';

      const upperSeries = chart.addSeries(LineSeries, {
        color: coneColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      upperSeries.setData(
        forecastBundle.points.map((pt) => ({ time: pt.date as Time, value: pt.upperP75 }))
      );

      const lowerSeries = chart.addSeries(LineSeries, {
        color: coneColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      lowerSeries.setData(
        forecastBundle.points.map((pt) => ({ time: pt.date as Time, value: pt.lowerP25 }))
      );

      const medianSeries = chart.addSeries(LineSeries, {
        color: medianColor,
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: true,
        title: `Pred +${forecastBundle.horizonDays}D`,
      });
      medianSeries.setData(
        forecastBundle.points.map((pt) => ({ time: pt.date as Time, value: pt.median }))
      );

      if (forecastBundle.target1 !== null) {
        medianSeries.createPriceLine({
          price: forecastBundle.target1,
          color: 'rgba(16, 185, 129, 0.7)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'T1',
        });
      }
      if (forecastBundle.stopLoss !== null) {
        medianSeries.createPriceLine({
          price: forecastBundle.stopLoss,
          color: 'rgba(244, 63, 94, 0.7)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: 'Stop',
        });
      }
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.8,
        bottom: 0,
      },
    });

    const volumeData: HistogramData<Time>[] = bars.map((b) => ({
      time: toChartTime(b, isIntraday),
      value: b.volume,
      color: b.close >= b.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)',
    }));
    volumeSeries.setData(volumeData);

    chart.timeScale().fitContent();

    const onCrosshairMove = (param: MouseEventParams<Time>) => {
      if (!param.time) {
        setHoveredBar(null);
        setHoveredForecast(null);
        return;
      }
      const key = typeof param.time === 'number' ? String(param.time) : String(param.time);
      const foundBar = barByTimeKey.get(key);
      if (foundBar) {
        setHoveredBar(foundBar);
        setHoveredForecast(null);
        return;
      }
      const foundForecast = forecastByDate.get(key);
      if (foundForecast) {
        setHoveredForecast(foundForecast);
      }
    };

    chart.subscribeCrosshairMove(onCrosshairMove);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) {
          chart.applyOptions({ width: w });
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [
    bars,
    barByTimeKey,
    forecastByDate,
    forecastBundle,
    indicatorByDate,
    chartType,
    isIntraday,
    showEma20,
    showEma50,
    showEma200,
    showBollinger,
  ]);

  const currency = history?.currency || 'INR';
  const lastForecastPoint =
    forecastBundle && forecastBundle.points.length > 1
      ? forecastBundle.points[forecastBundle.points.length - 1]
      : null;

  return (
    <section
      aria-label={`${history?.symbol ?? 'Stock'} interactive price chart and forecast`}
      className="bg-[#0D1526] border border-slate-800/90 rounded-lg overflow-hidden"
    >
      {/* Toolbar: Timeframe Selector + Technical Overlays + Forecast Cone Toggle + Chart Mode */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800/90">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Chart timeframe"
            className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80"
          >
            {TIMEFRAMES.map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTimeframeChange(tf)}
                  className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    active
                      ? 'bg-sky-500/20 text-sky-300 font-medium'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          {!isIntraday && indicatorByDate.size > 0 && (
            <div
              role="group"
              aria-label="Technical overlays"
              className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80"
            >
              <button
                type="button"
                aria-pressed={showEma20}
                onClick={() => setShowEma20((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  showEma20 ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                EMA20
              </button>
              <button
                type="button"
                aria-pressed={showEma50}
                onClick={() => setShowEma50((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  showEma50 ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                EMA50
              </button>
              <button
                type="button"
                aria-pressed={showEma200}
                onClick={() => setShowEma200((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  showEma200 ? 'bg-violet-500/20 text-violet-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                EMA200
              </button>
              <button
                type="button"
                aria-pressed={showBollinger}
                onClick={() => setShowBollinger((v) => !v)}
                className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  showBollinger ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                BB(20)
              </button>
            </div>
          )}

          {/* Engine Forward Prediction Overlay Controls */}
          {!isIntraday && (recommendation?.mlPrediction || technical) && (
            <div
              role="group"
              aria-label="Forward prediction trajectory"
              className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80"
            >
              <span className="inline-flex items-center gap-1 pl-1.5 pr-1 text-[11px] text-sky-300">
                <Sparkles className="h-3 w-3" />
                Pred
                <MetricInfoTip term="forecastCone" />
              </span>
              {(['off', '5d', '20d'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={forecastMode === m}
                  onClick={() => setForecastMode(m)}
                  className={`px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                    forecastMode === m
                      ? m === 'off'
                        ? 'bg-slate-800 text-slate-200'
                        : 'bg-sky-500/25 text-sky-200 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m === 'off' ? 'Off' : `+${m.toUpperCase()}`}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400">
            <span>Interval: {history?.interval ?? '—'}</span>
            <span aria-hidden="true">·</span>
            <span>{bars.length} bars</span>
          </div>

          <div
            role="group"
            aria-label="Chart display type"
            className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80"
          >
            <button
              type="button"
              aria-pressed={chartType === 'candles'}
              onClick={() => setChartType('candles')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                chartType === 'candles'
                  ? 'bg-slate-800 text-slate-100 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <CandleIcon className="h-3.5 w-3.5" />
              Candles
            </button>
            <button
              type="button"
              aria-pressed={chartType === 'line'}
              onClick={() => setChartType('line')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                chartType === 'line'
                  ? 'bg-slate-800 text-slate-100 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart2 className="h-3.5 w-3.5" />
              Close Line
            </button>
          </div>
        </div>
      </div>

      {/* Live OHLCV Crosshair Readout Strip (switches smoothly to Forward Prediction Cone on hover) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/70 bg-[#0A101E] text-xs font-mono tabular-nums">
        {hoveredForecast ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="text-sky-300 font-semibold">
              Forecast {hoveredForecast.date} (+{hoveredForecast.dayOffset}D)
            </span>
            <span className="text-slate-400">
              Median:{' '}
              <span className="text-slate-100 font-medium">
                {formatPrice(hoveredForecast.median, currency)}
              </span>
            </span>
            <span className="text-slate-400">
              IQR Cone (P25–P75):{' '}
              <span className="text-slate-200">
                {formatPrice(hoveredForecast.lowerP25, currency)} –{' '}
                {formatPrice(hoveredForecast.upperP75, currency)}
              </span>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="text-slate-400">
              {activeBar
                ? isIntraday
                  ? formatTimestampIST(new Date(activeBar.timestamp * 1000).toISOString())
                  : activeBar.time
                : 'No bar selected'}
            </span>
            <span className="text-slate-400">
              O <span className="text-slate-100">{formatPrice(activeBar?.open, currency)}</span>
            </span>
            <span className="text-slate-400">
              H <span className="text-emerald-400">{formatPrice(activeBar?.high, currency)}</span>
            </span>
            <span className="text-slate-400">
              L <span className="text-rose-400">{formatPrice(activeBar?.low, currency)}</span>
            </span>
            <span className="text-slate-400">
              C <span className="text-slate-100 font-medium">{formatPrice(activeBar?.close, currency)}</span>
            </span>
            <span className="text-slate-400">
              Vol <span className="text-slate-200">{formatVolume(activeBar?.volume)}</span>
            </span>
          </div>
        )}

        {forecastBundle && lastForecastPoint && (
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-200">
              {forecastBundle.passesQualityGate ? 'ML Calibrated' : 'Drift + IQR Cone'} · +
              {forecastBundle.horizonDays}D Target:{' '}
              {formatPrice(lastForecastPoint.median, currency)} (
              {formatSignedPercent(forecastBundle.medianChangePct)})
            </span>
          </div>
        )}
      </div>

      {/* Screen-Reader Accessible Summary of Chart Data */}
      <p className="sr-only">
        {history?.symbol ?? 'Selected equity'} price chart showing {bars.length} bars. Latest close{' '}
        {latestBar ? formatPrice(latestBar.close, currency) : 'unavailable'}.
        {forecastBundle && lastForecastPoint
          ? ` Projected ${forecastBundle.horizonDays}-day median price is ${formatPrice(lastForecastPoint.median, currency)}, ranging from ${formatPrice(lastForecastPoint.lowerP25, currency)} to ${formatPrice(lastForecastPoint.upperP75, currency)}.`
          : ''}
      </p>

      {/* Chart Canvas Area */}
      <div className="relative min-h-[410px] w-full">
        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0D1526]/90">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-700 border-t-sky-400" />
            <p className="mt-3 text-xs text-slate-300">Loading historical OHLCV bars...</p>
          </div>
        )}

        {!loading && error && (
          <div className="flex flex-col items-center justify-center h-[410px] px-6 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-400 mb-2" />
            <p className="text-sm font-medium text-slate-200">Unable to load chart data</p>
            <p className="mt-1 text-xs text-slate-400 max-w-md">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md transition-colors"
            >
              Retry Fetch
            </button>
          </div>
        )}

        {!loading && !error && bars.length === 0 && (
          <div className="flex flex-col items-center justify-center h-[410px] px-6 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-400 mb-2" />
            <p className="text-sm font-medium text-slate-200">No historical price bars available</p>
            <p className="mt-1 text-xs text-slate-400 max-w-md">
              {history?.warning ||
                'Upstream source returned no candles for this timeframe. Try selecting 1M, 3M, 6M, or 1Y.'}
            </p>
          </div>
        )}

        <div
          ref={containerRef}
          role="img"
          aria-label={`Price candlestick chart for ${history?.symbol ?? 'equity'}`}
          className={`w-full ${bars.length === 0 || error ? 'hidden' : 'block'}`}
        />
      </div>

      {/* Data Provenance & Forward Prediction Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-800/80 text-[11.5px] text-slate-400 bg-[#0A101E]">
        <span>
          Source: {history?.source ?? '—'} · Last bar: {formatTimestampIST(history?.lastUpdated)}
        </span>
        <span>
          {forecastBundle
            ? forecastBundle.summaryNote
            : history?.isAdjusted
              ? 'Split-adjusted OHLC · Adjusted Close preserved'
              : 'Intraday delayed bars (unadjusted)'}
        </span>
      </div>
    </section>
  );
}
