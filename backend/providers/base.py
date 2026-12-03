from abc import ABC, abstractmethod
from typing import Optional
from models.schemas import (
    GlobalMarketsResponse,
    IndianMarketsResponse,
    SearchResultItem,
    StockDetailResponse,
    StockHistoryResponse,
    StockSnapshot,
    Timeframe,
)


class MarketDataProvider(ABC):
    """Abstract provider interface for NSE/BSE and global market data feeds."""

    name: str

    @abstractmethod
    def get_indian_markets(self, force_refresh: bool = False) -> IndianMarketsResponse:
        ...

    @abstractmethod
    def get_global_markets(self, force_refresh: bool = False) -> GlobalMarketsResponse:
        ...

    @abstractmethod
    def list_stocks(
        self,
        exchange: str = "ALL",
        sector: Optional[str] = None,
        include_quotes: bool = True,
    ) -> list[StockSnapshot]:
        ...

    @abstractmethod
    def search_stocks(self, query: str, exchange: str = "ALL") -> list[SearchResultItem]:
        ...

    @abstractmethod
    def get_stock_detail(self, symbol: str) -> StockDetailResponse:
        ...

    @abstractmethod
    def get_stock_history(self, symbol: str, timeframe: Timeframe) -> StockHistoryResponse:
        ...
