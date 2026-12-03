from typing import Optional
import re
from fastapi import APIRouter, HTTPException, Query

from config import get_settings
from engines.global_event_engine import build_global_events_intelligence
from engines.sentiment_engine import fetch_and_score_news
from providers.yfinance_provider import YFinanceMarketProvider

router = APIRouter(prefix="/api/v1", tags=["Intelligence"])
SYMBOL_PATTERN = re.compile(r"^[A-Za-z0-9^.=_\-&]{1,24}$")

_settings = get_settings()
_provider = YFinanceMarketProvider(
    ttl_seconds=_settings.cache_ttl_seconds,
    demo_mode=_settings.market_data_provider == "demo",
)


@router.get("/news")
def get_news_sentiment(
    symbol: Optional[str] = Query(default=None),
    sentiment: Optional[str] = Query(default=None),
):
    if symbol and not SYMBOL_PATTERN.match(symbol.strip()):
        raise HTTPException(status_code=400, detail="Invalid ticker symbol format.")
    data = fetch_and_score_news(symbol=symbol.strip() if symbol else None)
    if sentiment in ("positive", "neutral", "negative"):
        data["articles"] = [a for a in data["articles"] if a["sentiment"] == sentiment]
    return data


@router.get("/global/events")
def get_global_events():
    return build_global_events_intelligence(_provider)
