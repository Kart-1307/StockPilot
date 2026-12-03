from typing import Literal, Optional
from pydantic import BaseModel, Field


DataStatus = Literal["delayed", "historical", "unavailable"]
MarketDirection = Literal["advancing", "declining", "flat", "unavailable"]
Timeframe = Literal["1D", "1W", "1M", "3M", "6M", "1Y", "5Y"]


class MarketIndexQuote(BaseModel):
    id: str
    symbol: str
    displayName: str
    category: Literal[
        "indian_benchmark",
        "indian_sectoral",
        "global_equity",
        "macro_fx_commodity",
    ]
    region: str
    currency: str
    unit: Optional[str] = None
    price: Optional[float] = None
    previousClose: Optional[float] = None
    change: Optional[float] = None
    changePercent: Optional[float] = None
    dayHigh: Optional[float] = None
    dayLow: Optional[float] = None
    direction: MarketDirection
    timestamp: Optional[str] = None
    source: str
    dataStatus: DataStatus
    statusNote: Optional[str] = None


class IndianMarketsResponse(BaseModel):
    benchmarks: list[MarketIndexQuote]
    sectoral: list[MarketIndexQuote]
    fetchedAt: str
    provider: str
    freshnessWarning: str


class GlobalMarketsResponse(BaseModel):
    equities: list[MarketIndexQuote]
    macroIndicators: list[MarketIndexQuote]
    fetchedAt: str
    provider: str
    freshnessWarning: str


class StockInstrument(BaseModel):
    symbol: str
    shortSymbol: str
    companyName: str
    exchange: Literal["NSE", "BSE"]
    sector: str
    industry: str
    currency: str = "INR"
    isin: Optional[str] = None


class StockSnapshot(StockInstrument):
    price: Optional[float] = None
    previousClose: Optional[float] = None
    change: Optional[float] = None
    changePercent: Optional[float] = None
    volume: Optional[int] = None
    dayHigh: Optional[float] = None
    dayLow: Optional[float] = None
    timestamp: Optional[str] = None
    dataStatus: DataStatus
    source: str


class OHLCVBar(BaseModel):
    time: str
    timestamp: int
    open: float
    high: float
    low: float
    close: float
    adjClose: Optional[float] = None
    volume: int = Field(ge=0)


class HistoricalReturns(BaseModel):
    return1D: Optional[float] = None
    return1W: Optional[float] = None
    return1M: Optional[float] = None
    return3M: Optional[float] = None
    return6M: Optional[float] = None
    return1Y: Optional[float] = None


class VolumeAnalysis(BaseModel):
    latestVolume: Optional[int] = None
    avgVolume20D: Optional[int] = None
    volumeRatio: Optional[float] = None
    volumeChangePercent: Optional[float] = None


class StockQuoteDetail(BaseModel):
    price: Optional[float] = None
    previousClose: Optional[float] = None
    open: Optional[float] = None
    dayHigh: Optional[float] = None
    dayLow: Optional[float] = None
    change: Optional[float] = None
    changePercent: Optional[float] = None
    week52High: Optional[float] = None
    week52Low: Optional[float] = None
    marketCap: Optional[float] = None
    exchangeTimezone: Optional[str] = None
    timestamp: Optional[str] = None
    source: str
    dataStatus: DataStatus
    statusNote: Optional[str] = None


class StockDetailResponse(BaseModel):
    instrument: StockInstrument
    quote: StockQuoteDetail
    returns: HistoricalReturns
    volumeAnalysis: VolumeAnalysis
    corporateActionNote: str


class StockHistoryResponse(BaseModel):
    symbol: str
    companyName: str
    exchange: str
    currency: str
    timeframe: Timeframe
    interval: str
    bars: list[OHLCVBar]
    lastUpdated: Optional[str] = None
    source: str
    dataStatus: DataStatus
    isAdjusted: bool
    corporateActionNote: str
    warning: Optional[str] = None


class SearchResultItem(BaseModel):
    symbol: str
    shortSymbol: str
    companyName: str
    exchange: Literal["NSE", "BSE", "INDEX"]
    sector: str
    industry: str
    source: Literal["curated", "yahoo_search"]
