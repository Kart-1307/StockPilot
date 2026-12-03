from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException, Query
from config import get_settings
from models.schemas import StockDetailResponse, StockHistoryResponse, Timeframe
from providers.yfinance_provider import YFinanceMarketProvider

router = APIRouter(prefix="/api/v1/stocks", tags=["Stocks"])
_settings = get_settings()
_provider = YFinanceMarketProvider(
    ttl_seconds=_settings.cache_ttl_seconds,
    demo_mode=_settings.market_data_provider == "demo",
)


@router.get("")
def list_stocks(
    exchange: str = Query(default="ALL", pattern="^(ALL|NSE|BSE)$"),
    sector: Optional[str] = Query(default=None),
    quotes: bool = Query(default=True),
):
    items = _provider.list_stocks(exchange=exchange, sector=sector, include_quotes=quotes)
    return {
        "count": len(items),
        "exchange": exchange,
        "items": [i.model_dump() for i in items],
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "source": _provider.name,
    }


@router.get("/search")
def search_stocks(
    q: str = Query(default="", max_length=64),
    exchange: str = Query(default="ALL", pattern="^(ALL|NSE|BSE)$"),
):
    results = _provider.search_stocks(query=q, exchange=exchange)
    return {
        "query": q,
        "exchange": exchange,
        "count": len(results),
        "results": [r.model_dump() for r in results],
    }


@router.get("/{symbol}", response_model=StockDetailResponse)
def get_stock_detail(symbol: str):
    try:
        return _provider.get_stock_detail(symbol)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{symbol}/history", response_model=StockHistoryResponse)
def get_stock_history(
    symbol: str,
    timeframe: Timeframe = Query(default="6M"),
):
    try:
        return _provider.get_stock_history(symbol, timeframe)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
