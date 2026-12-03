import re
import yfinance as yf
from fastapi import APIRouter, HTTPException

from engines.fundamental_engine import compute_fundamental_analysis
from engines.statistical_engine import compute_statistical_analysis

router = APIRouter(prefix="/api/v1/analysis", tags=["Analysis"])
SYMBOL_PATTERN = re.compile(r"^[A-Za-z0-9^.=_\-&]{1,24}$")


def _clean_symbol(symbol: str) -> str:
    cleaned = symbol.strip().upper()
    if not SYMBOL_PATTERN.match(cleaned):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol format.")
    return cleaned


@router.get("/{symbol}/technical")
def get_technical_analysis(symbol: str):
    safe = _clean_symbol(symbol)
    stock_df = yf.Ticker(safe).history(period="2y", interval="1d", auto_adjust=False)
    bench_df = yf.Ticker("^NSEI").history(period="2y", interval="1d", auto_adjust=False)
    return compute_statistical_analysis(
        symbol=safe,
        company_name=safe,
        exchange="BSE" if safe.endswith(".BO") else "NSE",
        sector="Indian Equities",
        currency="INR",
        stock_df=stock_df,
        benchmark_df=bench_df,
        source="yfinance (Delayed & Historical EOD)",
    )


@router.get("/{symbol}/fundamental")
def get_fundamental_analysis(symbol: str):
    safe = _clean_symbol(symbol)
    return compute_fundamental_analysis(safe)
