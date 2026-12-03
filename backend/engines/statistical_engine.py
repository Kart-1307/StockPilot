from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

import numpy as np
import pandas as pd
from scipy import stats

RISK_FREE_RATE_INDIA = 0.065  # 6.5% India G-Sec / T-Bill proxy
TRADING_DAYS_PER_YEAR = 252


def _safe_round(val: Any, digits: int = 2) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        if np.isnan(f) or np.isinf(f):
            return None
        return round(f, digits)
    except (TypeError, ValueError):
        return None


def compute_wilder_rsi(series: pd.Series, period: int = 14) -> pd.Series:
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = -delta.clip(upper=0.0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return rsi.fillna(100.0).where(avg_gain.notna(), np.nan)


def compute_statistical_analysis(
    symbol: str,
    company_name: str,
    exchange: str,
    sector: str,
    currency: str,
    stock_df: pd.DataFrame,
    benchmark_df: pd.DataFrame,
    source: str,
    benchmark_symbol: str = "^NSEI",
) -> dict[str, Any]:
    """Dedicated Python statistical & technical analysis engine using Pandas, NumPy & SciPy."""
    corporate_action_note = (
        "Return-based statistics (returns, volatility, Sharpe, Beta, correlation, max drawdown, "
        "relative strength) use split- and dividend-adjusted closes (Adj Close) where available. "
        "Chart overlays (EMA, SMA, Bollinger Bands, ATR) reflect split-adjusted OHLC prices."
    )

    if stock_df is None or len(stock_df) < 25:
        return {
            "symbol": symbol,
            "companyName": company_name,
            "exchange": exchange,
            "sector": sector,
            "currency": currency,
            "benchmarkSymbol": benchmark_symbol,
            "dataPointsUsed": 0 if stock_df is None else len(stock_df),
            "dataStatus": "unavailable",
            "corporateActionNote": corporate_action_note,
            "statisticalScore": {
                "score": None,
                "orientation": "Insufficient Data",
                "supportingFactors": [],
                "cautionFactors": ["At least 25 trading sessions are required."],
            },
            "source": source,
            "computedAt": datetime.now(timezone.utc).isoformat(),
        }

    df = stock_df.copy().dropna(subset=["Open", "High", "Low", "Close"])
    close = df["Close"].astype(float)
    adj_close = (
        df["Adj Close"].astype(float).where(df["Adj Close"].notna(), close)
        if "Adj Close" in df.columns
        else close
    )
    high = df["High"].astype(float)
    low = df["Low"].astype(float)
    vol = df["Volume"].astype(float) if "Volume" in df.columns else pd.Series(0.0, index=df.index)

    # Technical Indicators
    ema20 = close.ewm(span=20, adjust=False).mean()
    ema50 = close.ewm(span=50, adjust=False).mean()
    ema200 = close.ewm(span=200, adjust=False).mean() if len(close) >= 200 else pd.Series(np.nan, index=df.index)

    sma20 = close.rolling(20).mean()
    sma50 = close.rolling(50).mean()
    sma100 = close.rolling(100).mean()
    sma200 = close.rolling(200).mean()

    rsi14_series = compute_wilder_rsi(close, 14)

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd_line = ema12 - ema26
    macd_signal = macd_line.ewm(span=9, adjust=False).mean()
    macd_hist = macd_line - macd_signal

    bb_mid = close.rolling(20).mean()
    bb_std = close.rolling(20).std(ddof=0)
    bb_upper = bb_mid + 2.0 * bb_std
    bb_lower = bb_mid - 2.0 * bb_std

    prev_close = close.shift(1)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    atr14_series = tr.ewm(alpha=1 / 14, min_periods=14, adjust=False).mean()

    # Returns & Volatility on Adjusted Close
    daily_rets = adj_close.pct_change().dropna()
    rolling_vol20 = adj_close.pct_change().rolling(20).std() * np.sqrt(TRADING_DAYS_PER_YEAR) * 100.0
    trailing_1y_rets = daily_rets.tail(TRADING_DAYS_PER_YEAR)
    ann_vol = float(trailing_1y_rets.std() * np.sqrt(TRADING_DAYS_PER_YEAR)) if len(trailing_1y_rets) >= 20 else None
    sharpe = None
    sortino = None
    if ann_vol and ann_vol > 0 and len(trailing_1y_rets) >= 40:
        cum_factor = float((1.0 + trailing_1y_rets).clip(lower=0.01).prod())
        cagr = (cum_factor ** (TRADING_DAYS_PER_YEAR / len(trailing_1y_rets))) - 1.0 if cum_factor > 0 else 0.0
        sharpe = float((cagr - RISK_FREE_RATE_INDIA) / ann_vol)
        daily_rf = RISK_FREE_RATE_INDIA / TRADING_DAYS_PER_YEAR
        downside_dev = float(np.sqrt(np.mean(np.minimum(0.0, trailing_1y_rets.values - daily_rf) ** 2)) * np.sqrt(TRADING_DAYS_PER_YEAR))
        if downside_dev > 1e-6:
            sortino = float((cagr - RISK_FREE_RATE_INDIA) / downside_dev)

    # Max Drawdown (1Y)
    dd_series = adj_close.tail(TRADING_DAYS_PER_YEAR)
    rolling_peak = dd_series.cummax()
    drawdowns = (dd_series - rolling_peak) / rolling_peak
    max_dd = float(drawdowns.min()) * 100.0 if len(drawdowns) > 0 else None
    trough_idx = drawdowns.idxmin() if len(drawdowns) > 0 else None
    peak_idx = dd_series.loc[:trough_idx].idxmax() if trough_idx is not None else None

    # Z-Scores
    z20 = (
        float((close.iloc[-1] - close.tail(20).mean()) / close.tail(20).std())
        if len(close) >= 20 and close.tail(20).std() > 0
        else None
    )
    z60 = (
        float((close.iloc[-1] - close.tail(60).mean()) / close.tail(60).std())
        if len(close) >= 60 and close.tail(60).std() > 0
        else None
    )

    # Linear Regression Trend (60D via SciPy)
    reg_slice = close.tail(60).values
    slope_val, r_sq, ann_drift = None, None, None
    trend_label = "Insufficient history"
    if len(reg_slice) >= 10:
        x = np.arange(len(reg_slice), dtype=float)
        res = stats.linregress(x, reg_slice)
        slope_val = float(res.slope)
        r_sq = float(res.rvalue ** 2)
        ann_drift = (slope_val / float(np.mean(reg_slice))) * TRADING_DAYS_PER_YEAR * 100.0
        if r_sq >= 0.35 and ann_drift > 12:
            trend_label = "Structured Uptrend"
        elif r_sq >= 0.15 and ann_drift > 5:
            trend_label = "Mild Upward Drift"
        elif r_sq >= 0.35 and ann_drift < -12:
            trend_label = "Structured Downtrend"
        elif r_sq >= 0.15 and ann_drift < -5:
            trend_label = "Mild Downward Drift"
        else:
            trend_label = "Sideways / Weak Fit"

    # Benchmark alignment (NIFTY 50)
    beta_nifty, corr_nifty = None, None
    rs_1m = rs_3m = rs_6m = rs_1y = None
    if benchmark_df is not None and not benchmark_df.empty:
        b_adj = (
            benchmark_df["Adj Close"].astype(float).where(benchmark_df["Adj Close"].notna(), benchmark_df["Close"].astype(float))
            if "Adj Close" in benchmark_df.columns
            else benchmark_df["Close"].astype(float)
        )
        s_norm = pd.Series(adj_close.values, index=df.index.strftime("%Y-%m-%d"))
        b_norm = pd.Series(b_adj.values, index=benchmark_df.index.strftime("%Y-%m-%d"))
        joined = pd.DataFrame({"s": s_norm, "b": b_norm}).dropna().tail(TRADING_DAYS_PER_YEAR)
        if len(joined) >= 30:
            rets_j = joined.pct_change().dropna()
            cov = float(rets_j["s"].cov(rets_j["b"]))
            var_b = float(rets_j["b"].var())
            if var_b > 0:
                beta_nifty = cov / var_b
            corr_nifty = float(rets_j["s"].corr(rets_j["b"]))

            def _rs_spread(days: int) -> Optional[float]:
                if len(joined) <= days:
                    return None
                s_r = (joined["s"].iloc[-1] / joined["s"].iloc[-(days + 1)] - 1.0) * 100.0
                b_r = (joined["b"].iloc[-1] / joined["b"].iloc[-(days + 1)] - 1.0) * 100.0
                return float(s_r - b_r)

            rs_1m = _rs_spread(21)
            rs_3m = _rs_spread(63)
            rs_6m = _rs_spread(126)
            rs_1y = _rs_spread(min(248, len(joined) - 1))

    latest_price = float(close.iloc[-1])
    latest_vol = int(vol.iloc[-1]) if vol.iloc[-1] > 0 else None
    avg_vol_20 = int(vol.tail(20).mean()) if vol.tail(20).mean() > 0 else None

    def _pct_back(days: int) -> Optional[float]:
        if len(adj_close) <= days:
            return None
        base = float(adj_close.iloc[-(days + 1)])
        return ((float(adj_close.iloc[-1]) - base) / base) * 100.0 if base > 0 else None

    return {
        "symbol": symbol,
        "companyName": company_name,
        "exchange": exchange,
        "sector": sector,
        "currency": currency,
        "benchmarkSymbol": benchmark_symbol,
        "asOfDate": df.index[-1].strftime("%Y-%m-%d"),
        "dataPointsUsed": len(df),
        "priceUsedForStats": "Adj Close for returns/risk; split-adjusted OHLC for chart indicators",
        "corporateActionNote": corporate_action_note,
        "dataStatus": "historical",
        "latestPrice": _safe_round(latest_price, 2),
        "technicalIndicators": {
            "rsi14": _safe_round(rsi14_series.iloc[-1], 2),
            "macd": {
                "macd": _safe_round(macd_line.iloc[-1], 2),
                "signal": _safe_round(macd_signal.iloc[-1], 2),
                "histogram": _safe_round(macd_hist.iloc[-1], 2),
                "regime": "Bullish" if macd_hist.iloc[-1] > 0 else "Bearish",
            },
            "ema": {
                "ema20": _safe_round(ema20.iloc[-1], 2),
                "ema50": _safe_round(ema50.iloc[-1], 2),
                "ema200": _safe_round(ema200.iloc[-1], 2),
            },
            "sma": {
                "sma20": _safe_round(sma20.iloc[-1], 2),
                "sma50": _safe_round(sma50.iloc[-1], 2),
                "sma100": _safe_round(sma100.iloc[-1], 2),
                "sma200": _safe_round(sma200.iloc[-1], 2),
            },
            "bollingerBands": {
                "upper": _safe_round(bb_upper.iloc[-1], 2),
                "middle": _safe_round(bb_mid.iloc[-1], 2),
                "lower": _safe_round(bb_lower.iloc[-1], 2),
                "percentB": _safe_round(
                    ((latest_price - bb_lower.iloc[-1]) / (bb_upper.iloc[-1] - bb_lower.iloc[-1])) * 100.0, 1
                )
                if bb_upper.iloc[-1] != bb_lower.iloc[-1]
                else None,
                "bandwidthPct": _safe_round(((bb_upper.iloc[-1] - bb_lower.iloc[-1]) / bb_mid.iloc[-1]) * 100.0, 2)
                if bb_mid.iloc[-1] > 0
                else None,
            },
            "atr14": _safe_round(atr14_series.iloc[-1], 2),
            "atrPercent": _safe_round((atr14_series.iloc[-1] / latest_price) * 100.0, 2) if latest_price > 0 else None,
            "volume": {
                "latestVolume": latest_vol,
                "avgVolume20D": avg_vol_20,
                "volumeRatio": _safe_round(latest_vol / avg_vol_20, 2) if latest_vol and avg_vol_20 else None,
                "volumeChangePct": _safe_round(((latest_vol - avg_vol_20) / avg_vol_20) * 100.0, 1)
                if latest_vol and avg_vol_20
                else None,
            },
        },
        "statisticalMetrics": {
            "dailyReturnPct": _safe_round(_pct_back(1), 2),
            "weeklyReturnPct": _safe_round(_pct_back(5), 2),
            "monthlyReturnPct": _safe_round(_pct_back(21), 2),
            "annualisedVolatilityPct": _safe_round(ann_vol * 100.0, 2) if ann_vol is not None else None,
            "rollingVolatility20DPct": _safe_round(rolling_vol20.iloc[-1], 2),
            "betaVsNifty": _safe_round(beta_nifty, 2),
            "correlationVsNifty": _safe_round(corr_nifty, 2),
            "sharpeRatio": _safe_round(sharpe, 2),
            "sortinoRatio": _safe_round(sortino, 2),
            "riskFreeRateAssumptionPct": RISK_FREE_RATE_INDIA * 100.0,
            "maxDrawdownPct": _safe_round(max_dd, 2),
            "maxDrawdownPeakDate": peak_idx.strftime("%Y-%m-%d") if peak_idx is not None else None,
            "maxDrawdownTroughDate": trough_idx.strftime("%Y-%m-%d") if trough_idx is not None else None,
            "zScore20D": _safe_round(z20, 2),
            "zScore60D": _safe_round(z60, 2),
            "linearRegression60D": {
                "slopePerDay": _safe_round(slope_val, 3),
                "annualisedDriftPct": _safe_round(ann_drift, 2),
                "rSquared": _safe_round(r_sq, 3),
                "trendLabel": trend_label,
            },
            "momentum": {
                "roc10D": _safe_round(_pct_back(10), 2),
                "roc20D": _safe_round(_pct_back(20), 2),
                "roc60D": _safe_round(_pct_back(60), 2),
                "roc6_1M": _safe_round(float((adj_close.iloc[-22] / adj_close.iloc[-127] - 1.0) * 100.0), 2) if len(adj_close) > 127 and adj_close.iloc[-127] > 0 else None,
                "roc12_1M": _safe_round(float((adj_close.iloc[-22] / adj_close.iloc[-253] - 1.0) * 100.0), 2) if len(adj_close) > 253 and adj_close.iloc[-253] > 0 else None,
            },
            "relativeStrengthVsNifty": {
                "outperformance1M": _safe_round(rs_1m, 2),
                "outperformance3M": _safe_round(rs_3m, 2),
                "outperformance6M": _safe_round(rs_6m, 2),
                "outperformance1Y": _safe_round(rs_1y, 2),
                "currentRatio": None,
            },
        },
        "source": source,
        "computedAt": datetime.now(timezone.utc).isoformat(),
    }
