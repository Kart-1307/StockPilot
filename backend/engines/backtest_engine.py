from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

import numpy as np
import pandas as pd

INDIA_RISK_FREE_RATE = 0.065

StrategyMode = Literal["long_term_trend", "swing_momentum", "mean_reversion_rsi"]


def run_causal_backtest_df(
    symbol: str,
    stock_df: pd.DataFrame,
    benchmark_df: Optional[pd.DataFrame] = None,
    strategy_mode: StrategyMode = "long_term_trend",
    initial_capital_inr: float = 100_000.0,
    brokerage_pct: float = 0.03,
    stt_pct: float = 0.10,
    exchange_sebi_pct: float = 0.005,
    slippage_pct: float = 0.05,
) -> Dict[str, Any]:
    """
    Strictly causal daily OHLCV strategy backtester with corporate-action adjusted OHLC
    and modeled Indian equity trading costs (brokerage, NSE STT, exchange/SEBI fees, slippage).
    Signals computed on bar t close execute on bar (t+1) open.
    """
    if stock_df is None or len(stock_df) < 90:
        raise ValueError(f"Insufficient daily OHLCV bars for {symbol} (minimum 90 required).")

    df = stock_df.copy().sort_index()
    close_col = "Adj Close" if "Adj Close" in df.columns else "Close"
    ratio = (df[close_col] / df["Close"].replace(0, np.nan)).fillna(1.0)
    df["adj_open"] = df["Open"] * ratio
    df["adj_high"] = df["High"] * ratio
    df["adj_low"] = df["Low"] * ratio
    df["adj_close"] = df[close_col]

    closes = df["adj_close"]
    df["ema20"] = closes.ewm(span=20, adjust=False).mean()
    df["ema50"] = closes.ewm(span=50, adjust=False).mean()
    df["ema200"] = closes.ewm(span=200, adjust=False).mean()
    ema12 = closes.ewm(span=12, adjust=False).mean()
    ema26 = closes.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    df["macd_hist"] = macd - macd.ewm(span=9, adjust=False).mean()

    delta = closes.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    rs = gain / loss.replace(0, np.nan)
    df["rsi14"] = (100 - (100 / (1 + rs))).fillna(50.0)

    prev_close = closes.shift(1)
    tr = pd.concat(
        [
            df["adj_high"] - df["adj_low"],
            (df["adj_high"] - prev_close).abs(),
            (df["adj_low"] - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    df["atr14"] = tr.ewm(alpha=1 / 14, adjust=False).mean()
    df["vol20"] = df["Volume"].rolling(20).mean()
    df["z20"] = (closes - closes.rolling(20).mean()) / closes.rolling(20).std().replace(0, np.nan)

    bench_series: Optional[pd.Series] = None
    if benchmark_df is not None and not benchmark_df.empty:
        bcol = "Adj Close" if "Adj Close" in benchmark_df.columns else "Close"
        bench_series = benchmark_df[bcol].reindex(df.index).ffill()

    one_way_cost = (brokerage_pct + stt_pct + exchange_sebi_pct + slippage_pct) / 100.0
    start_idx = 200 if len(df) > 260 else 60
    start_price = float(df["adj_close"].iloc[start_idx])
    start_bench = float(bench_series.iloc[start_idx]) if bench_series is not None and pd.notna(bench_series.iloc[start_idx]) else None

    cash = float(initial_capital_inr)
    shares = 0.0
    in_pos = False
    entry_idx = -1
    entry_price = 0.0
    entry_date = ""
    peak_since_entry = 0.0
    stop_price = 0.0
    target_price = float("inf")
    pending_entry: Optional[str] = None
    pending_exit: Optional[str] = None
    signal_reason = ""

    trades: List[Dict[str, Any]] = []
    equity_curve: List[Dict[str, Any]] = []
    daily_rets: List[float] = []
    peak_eq = cash
    max_dd = 0.0
    prev_eq = cash

    for i in range(start_idx, len(df)):
        row = df.iloc[i]
        dt_str = df.index[i].strftime("%Y-%m-%d")
        exec_open = float(row["adj_open"]) if row["adj_open"] > 0 else float(row["adj_close"])

        if pending_exit and in_pos:
            net_ret = ((exec_open * (1 - one_way_cost)) / (entry_price * (1 + one_way_cost)) - 1.0) * 100.0
            gross_ret = ((exec_open - entry_price) / entry_price) * 100.0
            cash = shares * exec_open * (1 - one_way_cost)
            shares = 0.0
            in_pos = False
            trades.append(
                {
                    "tradeNo": len(trades) + 1,
                    "entryDate": entry_date,
                    "exitDate": dt_str,
                    "entryPrice": round(entry_price, 2),
                    "exitPrice": round(exec_open, 2),
                    "holdingSessions": i - entry_idx,
                    "signalReason": signal_reason,
                    "exitReason": pending_exit,
                    "grossReturnPct": round(gross_ret, 2),
                    "costPct": round(gross_ret - net_ret, 2),
                    "netReturnPct": round(net_ret, 2),
                    "equityAfterTradeInr": round(cash, 2),
                }
            )
            pending_exit = None
        elif pending_entry and not in_pos:
            shares = cash / (exec_open * (1 + one_way_cost))
            cash = 0.0
            in_pos = True
            entry_idx = i
            entry_price = exec_open
            entry_date = dt_str
            signal_reason = pending_entry
            peak_since_entry = exec_open
            cur_atr = float(df["atr14"].iloc[i - 1]) if pd.notna(df["atr14"].iloc[i - 1]) else exec_open * 0.02
            if strategy_mode == "swing_momentum":
                stop_price = exec_open - 2.0 * cur_atr
                target_price = exec_open + 3.2 * cur_atr
            elif strategy_mode == "mean_reversion_rsi":
                stop_price = exec_open - 1.8 * cur_atr
                target_price = float("inf")
            else:
                stop_price = exec_open * 0.88
                target_price = float("inf")
            pending_entry = None

        if in_pos and float(row["adj_high"]) > peak_since_entry:
            peak_since_entry = float(row["adj_high"])

        eq = shares * float(row["adj_close"]) if in_pos else cash
        if eq > peak_eq:
            peak_eq = eq
        dd = ((eq - peak_eq) / peak_eq) * 100.0 if peak_eq > 0 else 0.0
        if dd < max_dd:
            max_dd = dd
        if i > start_idx and prev_eq > 0:
            daily_rets.append((eq - prev_eq) / prev_eq)
        prev_eq = eq

        bench_eq = None
        if start_bench and bench_series is not None and pd.notna(bench_series.iloc[i]):
            bench_eq = round((float(bench_series.iloc[i]) / start_bench) * initial_capital_inr, 2)

        equity_curve.append(
            {
                "date": dt_str,
                "strategyEquity": round(eq, 2),
                "benchmarkEquity": bench_eq,
                "buyHoldEquity": round((float(row["adj_close"]) / start_price) * initial_capital_inr, 2),
                "drawdownPct": round(dd, 2),
            }
        )

        if i == len(df) - 1:
            continue

        px = float(row["adj_close"])
        rsi = float(row["rsi14"])
        if not in_pos:
            if strategy_mode == "long_term_trend":
                if px > float(row["ema50"]) > float(row["ema200"]) and 45 <= rsi <= 72:
                    pending_entry = f"Close > EMA50 > EMA200, RSI {rsi:.1f}"
            elif strategy_mode == "swing_momentum":
                if px > float(row["ema20"]) and float(row["macd_hist"]) > 0 and 50 <= rsi <= 68:
                    pending_entry = f"Close > EMA20, MACD+, RSI {rsi:.1f}"
            else:
                z20 = float(row["z20"]) if pd.notna(row["z20"]) else 0.0
                if px > float(row["ema200"]) and rsi < 38 and z20 < -1.0:
                    pending_entry = f"Uptrend Pullback, RSI {rsi:.1f}, Z {z20:.2f}"
        else:
            held = i - entry_idx
            if strategy_mode == "long_term_trend":
                if px <= peak_since_entry * 0.88:
                    pending_exit = "12% trailing drawdown stop"
                elif px < float(row["ema50"]):
                    pending_exit = "Close below EMA 50"
            elif strategy_mode == "swing_momentum":
                if px <= stop_price:
                    pending_exit = "2.0x ATR stop-loss"
                elif px >= target_price:
                    pending_exit = "3.2x ATR target hit"
                elif float(row["macd_hist"]) < 0 and held >= 2:
                    pending_exit = "MACD flipped negative"
                elif held >= 10:
                    pending_exit = "10-session holding cap"
            else:
                if px <= stop_price:
                    pending_exit = "1.8x ATR stop-loss"
                elif rsi >= 58:
                    pending_exit = f"RSI mean reversion target ({rsi:.1f})"
                elif held >= 15:
                    pending_exit = "15-session holding cap"

    final_eq = equity_curve[-1]["strategyEquity"]
    net_ret_pct = ((final_eq - initial_capital_inr) / initial_capital_inr) * 100.0
    wins = [t for t in trades if t["netReturnPct"] > 0]
    sharpe = None
    if len(daily_rets) >= 20:
        arr = np.array(daily_rets, dtype=float)
        std = float(np.std(arr))
        if std > 1e-8:
            sharpe = round(float(((np.mean(arr) - INDIA_RISK_FREE_RATE / 252.0) / std) * np.sqrt(252)), 2)

    return {
        "symbol": symbol,
        "strategyMode": strategy_mode,
        "startDate": equity_curve[0]["date"],
        "endDate": equity_curve[-1]["date"],
        "initialCapitalInr": initial_capital_inr,
        "finalEquityInr": round(final_eq, 2),
        "costs": {
            "brokeragePct": brokerage_pct,
            "sttPct": stt_pct,
            "exchangeAndSebiPct": exchange_sebi_pct,
            "slippagePct": slippage_pct,
            "roundTripTotalPct": round(one_way_cost * 200.0, 3),
        },
        "metrics": {
            "totalNetReturnPct": round(net_ret_pct, 2),
            "maxDrawdownPct": round(max_dd, 2),
            "sharpeRatio": sharpe,
            "totalTrades": len(trades),
            "winRatePct": round((len(wins) / len(trades)) * 100.0, 1) if trades else None,
        },
        "equityCurve": equity_curve,
        "trades": trades,
        "computedAt": datetime.now(timezone.utc).isoformat(),
    }
