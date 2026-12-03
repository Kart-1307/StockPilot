from __future__ import annotations

import re
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from config import get_settings
from engines.backtest_engine import run_causal_backtest_df
from engines.ledger_store import query_ledger_rows
from providers.yfinance_provider import YFinanceMarketProvider

router = APIRouter(prefix="/api/v1", tags=["Stage 5 — Backtesting & Performance"])
_settings = get_settings()
provider = YFinanceMarketProvider(
    ttl_seconds=_settings.cache_ttl_seconds,
    demo_mode=_settings.market_data_provider == "demo",
)
SYMBOL_REGEX = re.compile(r"^[A-Za-z0-9^.=_\-&]{1,24}$")


class BacktestRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=24)
    strategyMode: Literal["long_term_trend", "swing_momentum", "mean_reversion_rsi"] = "long_term_trend"
    initialCapitalInr: float = Field(default=100_000.0, ge=10_000.0, le=100_000_000.0)
    brokeragePct: float = Field(default=0.03, ge=0.0, le=1.0)
    sttPct: float = Field(default=0.10, ge=0.0, le=1.0)
    exchangeAndSebiPct: float = Field(default=0.005, ge=0.0, le=0.5)
    slippagePct: float = Field(default=0.05, ge=0.0, le=1.0)


@router.get("/recommendations/history")
def get_recommendations_history(
    symbol: Optional[str] = Query(default=None),
    horizon: str = Query(default="all"),
    signal: str = Query(default="ALL"),
    limit: int = Query(default=100, ge=1, le=200),
):
    if symbol and not SYMBOL_REGEX.match(symbol.strip()):
        raise HTTPException(status_code=400, detail="Invalid stock symbol format.")
    return query_ledger_rows(symbol=symbol, horizon=horizon, signal=signal, limit=limit)


@router.post("/backtest/run")
def post_backtest_run(req: BacktestRequest):
    clean = req.symbol.strip().upper()
    if not SYMBOL_REGEX.match(clean):
        raise HTTPException(status_code=400, detail="Provide a valid NSE/BSE stock symbol.")
    try:
        stock_df = provider.get_daily_dataframe(clean, period="2y")
        bench_df = provider.get_daily_dataframe("^NSEI", period="2y")
        return run_causal_backtest_df(
            symbol=clean,
            stock_df=stock_df,
            benchmark_df=bench_df,
            strategy_mode=req.strategyMode,
            initial_capital_inr=req.initialCapitalInr,
            brokerage_pct=req.brokeragePct,
            stt_pct=req.sttPct,
            exchange_sebi_pct=req.exchangeAndSebiPct,
            slippage_pct=req.slippagePct,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Backtest execution failed: {exc}") from exc
