import re
from datetime import datetime, timezone
from typing import Literal

import yfinance as yf
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from engines.fundamental_engine import compute_fundamental_analysis
from engines.ml_engine import run_walk_forward_ml_python
from engines.statistical_engine import compute_statistical_analysis

router = APIRouter(prefix="/api/v1", tags=["AI Advisor"])
SYMBOL_PATTERN = re.compile(r"^[A-Za-z0-9^.=_\-&]{1,24}$")


class AnalyzeRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=24)
    horizon: Literal["long_term", "swing"] = "long_term"


def _validate_symbol(symbol: str) -> str:
    cleaned = symbol.strip().upper()
    if not SYMBOL_PATTERN.match(cleaned):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol format.")
    return cleaned


@router.get("/recommendations/{symbol}")
def get_symbol_recommendation_py(
    symbol: str,
    horizon: Literal["long_term", "swing"] = Query(default="long_term"),
):
    safe = _validate_symbol(symbol)
    stock_df = yf.Ticker(safe).history(period="2y", interval="1d", auto_adjust=False)
    bench_df = yf.Ticker("^NSEI").history(period="2y", interval="1d", auto_adjust=False)

    tech = compute_statistical_analysis(
        symbol=safe,
        company_name=safe,
        exchange="BSE" if safe.endswith(".BO") else "NSE",
        sector="Indian Equities",
        currency="INR",
        stock_df=stock_df,
        benchmark_df=bench_df,
        source="yfinance (Delayed & Historical EOD)",
    )
    fund = compute_fundamental_analysis(safe)
    ml = run_walk_forward_ml_python(
        stock_df=stock_df,
        benchmark_df=bench_df,
        horizon_days=20 if horizon == "long_term" else 5,
        target_threshold_pct=1.5 if horizon == "long_term" else 0.5,
    )

    stat_score = tech.get("statisticalScore", {}).get("score", 50)
    fund_score = fund.get("score", {}).get("overallScore")
    if horizon == "long_term":
        composite = int(round((0.6 * (fund_score if fund_score is not None else 50)) + (0.4 * stat_score)))
    else:
        composite = int(round((0.7 * stat_score) + (0.3 * (fund_score if fund_score is not None else 50))))

    if fund_score is None and horizon == "long_term":
        signal = "NO SIGNAL"
    elif composite >= 74:
        signal = "STRONG BUY"
    elif composite >= 60:
        signal = "BUY"
    elif composite <= 28:
        signal = "STRONG SELL"
    elif composite <= 41:
        signal = "SELL"
    else:
        signal = "HOLD"

    return {
        "symbol": safe,
        "horizon": horizon,
        "signal": signal,
        "compositeScore": composite,
        "technical": tech.get("statisticalScore"),
        "fundamental": fund.get("score"),
        "mlPrediction": ml,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }
