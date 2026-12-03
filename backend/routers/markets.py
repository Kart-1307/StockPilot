from fastapi import APIRouter, Query
from config import get_settings
from models.schemas import GlobalMarketsResponse, IndianMarketsResponse
from providers.yfinance_provider import YFinanceMarketProvider

router = APIRouter(prefix="/api/v1", tags=["Markets"])
_settings = get_settings()
_provider = YFinanceMarketProvider(
    ttl_seconds=_settings.cache_ttl_seconds,
    demo_mode=_settings.market_data_provider == "demo",
)


@router.get("/markets/indian", response_model=IndianMarketsResponse)
def get_indian_markets(refresh: bool = Query(default=False)):
    return _provider.get_indian_markets(force_refresh=refresh)


@router.get("/global/indicators", response_model=GlobalMarketsResponse)
def get_global_indicators(refresh: bool = Query(default=False)):
    return _provider.get_global_markets(force_refresh=refresh)
