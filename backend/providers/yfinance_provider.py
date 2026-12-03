from __future__ import annotations

import re
import time
from datetime import datetime, timezone
from typing import Any, Optional

import yfinance as yf

from models.schemas import (
    GlobalMarketsResponse,
    HistoricalReturns,
    IndianMarketsResponse,
    MarketDirection,
    MarketIndexQuote,
    OHLCVBar,
    SearchResultItem,
    StockDetailResponse,
    StockHistoryResponse,
    StockInstrument,
    StockQuoteDetail,
    StockSnapshot,
    Timeframe,
    VolumeAnalysis,
)
from providers.base import MarketDataProvider

SYMBOL_PATTERN = re.compile(r"^[A-Za-z0-9^.=_\-&]{1,24}$")

CORPORATE_ACTION_NOTE = (
    "Historical daily/weekly OHLCV retrieved via yfinance with auto_adjust=False "
    "and explicit Adj Close preserved where available to document splits and dividends. "
    "Data is delayed/historical for research purposes only."
)

TIMEFRAME_MAP: dict[Timeframe, tuple[str, str, bool]] = {
    "1D": ("1d", "5m", True),
    "1W": ("5d", "15m", True),
    "1M": ("1mo", "1d", False),
    "3M": ("3mo", "1d", False),
    "6M": ("6mo", "1d", False),
    "1Y": ("1y", "1d", False),
    "5Y": ("5y", "1wk", False),
}

INDIAN_INDICES = [
    ("nifty-50", "^NSEI", "NIFTY 50", "indian_benchmark", "India · NSE", "INR", None),
    ("bank-nifty", "^NSEBANK", "BANK NIFTY", "indian_benchmark", "India · NSE", "INR", None),
    ("sensex", "^BSESN", "BSE SENSEX", "indian_benchmark", "India · BSE", "INR", None),
    ("india-vix", "^INDIAVIX", "INDIA VIX", "indian_benchmark", "India · NSE Volatility", "PTS", None),
    ("nifty-it", "^CNXIT", "NIFTY IT", "indian_sectoral", "India · Sectoral", "INR", None),
    ("nifty-fin-service", "NIFTY_FIN_SERVICE.NS", "NIFTY FIN SERVICE", "indian_sectoral", "India · Sectoral", "INR", None),
    ("nifty-auto", "^CNXAUTO", "NIFTY AUTO", "indian_sectoral", "India · Sectoral", "INR", None),
    ("nifty-pharma", "^CNXPHARMA", "NIFTY PHARMA", "indian_sectoral", "India · Sectoral", "INR", None),
]

GLOBAL_INDICES = [
    ("sp500", "^GSPC", "S&P 500", "global_equity", "United States", "USD", None),
    ("nasdaq", "^IXIC", "NASDAQ Composite", "global_equity", "United States", "USD", None),
    ("dow-jones", "^DJI", "Dow Jones Industrial", "global_equity", "United States", "USD", None),
    ("gift-nifty", "GIFTNIFTY", "GIFT Nifty", "global_equity", "India · NSE IX (GIFT City)", "USD", None),
    ("usd-inr", "INR=X", "USD / INR", "macro_fx_commodity", "FX · Spot Rate", "INR", None),
    ("brent-crude", "BZ=F", "Brent Crude Oil", "macro_fx_commodity", "Energy · ICE Futures", "USD", "/bbl"),
    ("gold", "GC=F", "Gold Futures", "macro_fx_commodity", "Metals · COMEX", "USD", "/oz"),
    ("us-10y-yield", "^TNX", "US 10Y Treasury Yield", "macro_fx_commodity", "Rates · US Treasury", "%", "%"),
    ("cboe-vix", "^VIX", "CBOE VIX", "macro_fx_commodity", "Volatility · US Equity", "PTS", None),
    ("us-dollar-index", "DX-Y.NYB", "US Dollar Index (DXY)", "macro_fx_commodity", "FX · ICE Index", "PTS", None),
]

CURATED_STOCKS: list[StockInstrument] = [
    StockInstrument(symbol="RELIANCE.NS", shortSymbol="RELIANCE", companyName="Reliance Industries Limited", exchange="NSE", sector="Energy", industry="Oil, Gas & Petrochemicals", isin="INE002A01018"),
    StockInstrument(symbol="TCS.NS", shortSymbol="TCS", companyName="Tata Consultancy Services Limited", exchange="NSE", sector="Information Technology", industry="IT Consulting & Software Services", isin="INE467B01029"),
    StockInstrument(symbol="HDFCBANK.NS", shortSymbol="HDFCBANK", companyName="HDFC Bank Limited", exchange="NSE", sector="Banking & Finance", industry="Private Sector Bank", isin="INE040A01034"),
    StockInstrument(symbol="ICICIBANK.NS", shortSymbol="ICICIBANK", companyName="ICICI Bank Limited", exchange="NSE", sector="Banking & Finance", industry="Private Sector Bank", isin="INE090A01021"),
    StockInstrument(symbol="INFY.NS", shortSymbol="INFY", companyName="Infosys Limited", exchange="NSE", sector="Information Technology", industry="IT Consulting & Software Services", isin="INE009A01021"),
    StockInstrument(symbol="BHARTIARTL.NS", shortSymbol="BHARTIARTL", companyName="Bharti Airtel Limited", exchange="NSE", sector="Telecom", industry="Telecom Services", isin="INE397D01024"),
    StockInstrument(symbol="SBIN.NS", shortSymbol="SBIN", companyName="State Bank of India", exchange="NSE", sector="Banking & Finance", industry="Public Sector Bank", isin="INE062A01020"),
    StockInstrument(symbol="LT.NS", shortSymbol="LT", companyName="Larsen & Toubro Limited", exchange="NSE", sector="Infrastructure", industry="Engineering & Construction", isin="INE018A01030"),
    StockInstrument(symbol="ITC.NS", shortSymbol="ITC", companyName="ITC Limited", exchange="NSE", sector="Consumer Staples", industry="Diversified FMCG", isin="INE154A01025"),
    StockInstrument(symbol="SUNPHARMA.NS", shortSymbol="SUNPHARMA", companyName="Sun Pharmaceutical Industries Limited", exchange="NSE", sector="Pharmaceuticals", industry="Specialty & Generic Pharma", isin="INE044A01036"),
    StockInstrument(symbol="M&M.NS", shortSymbol="M&M", companyName="Mahindra & Mahindra Limited", exchange="NSE", sector="Automobile", industry="Automobiles & Farm Equipment", isin="INE101A01026"),
    StockInstrument(symbol="RELIANCE.BO", shortSymbol="RELIANCE", companyName="Reliance Industries Limited (BSE)", exchange="BSE", sector="Energy", industry="Oil, Gas & Petrochemicals", isin="INE002A01018"),
    StockInstrument(symbol="TCS.BO", shortSymbol="TCS", companyName="Tata Consultancy Services Limited (BSE)", exchange="BSE", sector="Information Technology", industry="IT Consulting & Software Services", isin="INE467B01029"),
    StockInstrument(symbol="HDFCBANK.BO", shortSymbol="HDFCBANK", companyName="HDFC Bank Limited (BSE)", exchange="BSE", sector="Banking & Finance", industry="Private Sector Bank", isin="INE040A01034"),
]


def _direction(change: Optional[float]) -> MarketDirection:
    if change is None:
        return "unavailable"
    if change > 1e-4:
        return "advancing"
    if change < -1e-4:
        return "declining"
    return "flat"


def _validate_symbol(symbol: str) -> str:
    cleaned = symbol.strip().upper()
    if not SYMBOL_PATTERN.match(cleaned):
        raise ValueError("Invalid ticker symbol format.")
    return cleaned


class YFinanceMarketProvider(MarketDataProvider):
    name = "yfinance (Delayed & Historical EOD)"

    def __init__(self, ttl_seconds: int = 180, demo_mode: bool = False) -> None:
        self._ttl = max(30, ttl_seconds)
        self._demo = demo_mode
        self._cache: dict[str, tuple[float, Any]] = {}

    def _get_cache(self, key: str) -> Any:
        entry = self._cache.get(key)
        if not entry:
            return None
        expires_at, val = entry
        if time.time() > expires_at:
            self._cache.pop(key, None)
            return None
        return val

    def _set_cache(self, key: str, value: Any) -> None:
        self._cache[key] = (time.time() + self._ttl, value)

    def _fetch_index_quote(self, spec: tuple[str, str, str, str, str, str, Optional[str]]) -> MarketIndexQuote:
        idx_id, symbol, name, category, region, currency, unit = spec
        if symbol == "GIFTNIFTY" or self._demo:
            return MarketIndexQuote(
                id=idx_id,
                symbol=symbol,
                displayName=name,
                category=category,  # type: ignore[arg-type]
                region=region,
                currency=currency,
                unit=unit,
                direction="unavailable",
                source="Unavailable (Licensed Feed Required)" if symbol == "GIFTNIFTY" else "Offline Demo Mode",
                dataStatus="unavailable",
                statusNote="Requires licensed NSE IX feed." if symbol == "GIFTNIFTY" else "Demo mode active: no fabricated prices.",
            )

        try:
            df = yf.Ticker(symbol).history(period="5d", interval="1d", auto_adjust=False)
            if df.empty:
                raise ValueError("Empty series")
            latest = df.iloc[-1]
            prev = df.iloc[-2] if len(df) > 1 else None
            price = round(float(latest["Close"]), 2)
            prev_close = round(float(prev["Close"]), 2) if prev is not None else None
            change = round(price - prev_close, 2) if prev_close is not None else None
            change_pct = round((change / prev_close) * 100, 2) if change is not None and prev_close else None
            ts_iso = df.index[-1].to_pydatetime().astimezone(timezone.utc).isoformat()
            return MarketIndexQuote(
                id=idx_id,
                symbol=symbol,
                displayName=name,
                category=category,  # type: ignore[arg-type]
                region=region,
                currency=currency,
                unit=unit,
                price=price,
                previousClose=prev_close,
                change=change,
                changePercent=change_pct,
                dayHigh=round(float(latest["High"]), 2),
                dayLow=round(float(latest["Low"]), 2),
                direction=_direction(change),
                timestamp=ts_iso,
                source=self.name,
                dataStatus="delayed",
            )
        except Exception:
            return MarketIndexQuote(
                id=idx_id,
                symbol=symbol,
                displayName=name,
                category=category,  # type: ignore[arg-type]
                region=region,
                currency=currency,
                unit=unit,
                direction="unavailable",
                source=self.name,
                dataStatus="unavailable",
                statusNote="Temporarily unavailable from upstream source.",
            )

    def get_indian_markets(self, force_refresh: bool = False) -> IndianMarketsResponse:
        if not force_refresh:
            cached = self._get_cache("markets:indian")
            if cached:
                return cached
        quotes = [self._fetch_index_quote(spec) for spec in INDIAN_INDICES]
        resp = IndianMarketsResponse(
            benchmarks=[q for q in quotes if q.category == "indian_benchmark"],
            sectoral=[q for q in quotes if q.category == "indian_sectoral"],
            fetchedAt=datetime.now(timezone.utc).isoformat(),
            provider=self.name,
            freshnessWarning="Exchange quotes via yfinance are delayed or end-of-day. Always verify timestamps.",
        )
        self._set_cache("markets:indian", resp)
        return resp

    def get_global_markets(self, force_refresh: bool = False) -> GlobalMarketsResponse:
        if not force_refresh:
            cached = self._get_cache("markets:global")
            if cached:
                return cached
        quotes = [self._fetch_index_quote(spec) for spec in GLOBAL_INDICES]
        resp = GlobalMarketsResponse(
            equities=[q for q in quotes if q.category == "global_equity"],
            macroIndicators=[q for q in quotes if q.category == "macro_fx_commodity"],
            fetchedAt=datetime.now(timezone.utc).isoformat(),
            provider=self.name,
            freshnessWarning="Global indices and commodity futures reflect latest delayed settlement data.",
        )
        self._set_cache("markets:global", resp)
        return resp

    def list_stocks(
        self,
        exchange: str = "ALL",
        sector: Optional[str] = None,
        include_quotes: bool = True,
    ) -> list[StockSnapshot]:
        items = [
            s
            for s in CURATED_STOCKS
            if (exchange == "ALL" or s.exchange == exchange)
            and (not sector or sector.lower() == "all" or s.sector.lower() == sector.lower())
        ]
        results: list[StockSnapshot] = []
        for inst in items:
            if not include_quotes or self._demo:
                results.append(
                    StockSnapshot(
                        **inst.model_dump(),
                        dataStatus="unavailable" if self._demo else "historical",
                        source=self.name,
                    )
                )
                continue
            try:
                df = yf.Ticker(inst.symbol).history(period="5d", interval="1d", auto_adjust=False)
                latest = df.iloc[-1]
                prev = df.iloc[-2] if len(df) > 1 else None
                price = round(float(latest["Close"]), 2)
                prev_close = round(float(prev["Close"]), 2) if prev is not None else None
                change = round(price - prev_close, 2) if prev_close is not None else None
                change_pct = round((change / prev_close) * 100, 2) if change is not None and prev_close else None
                ts_iso = df.index[-1].to_pydatetime().astimezone(timezone.utc).isoformat()
                results.append(
                    StockSnapshot(
                        **inst.model_dump(),
                        price=price,
                        previousClose=prev_close,
                        change=change,
                        changePercent=change_pct,
                        volume=int(latest["Volume"]),
                        dayHigh=round(float(latest["High"]), 2),
                        dayLow=round(float(latest["Low"]), 2),
                        timestamp=ts_iso,
                        dataStatus="delayed",
                        source=self.name,
                    )
                )
            except Exception:
                results.append(
                    StockSnapshot(**inst.model_dump(), dataStatus="unavailable", source=self.name)
                )
        return results

    def search_stocks(self, query: str, exchange: str = "ALL") -> list[SearchResultItem]:
        q = query.strip().lower()
        matches: list[SearchResultItem] = []
        for s in CURATED_STOCKS:
            if exchange != "ALL" and s.exchange != exchange:
                continue
            if not q or q in s.symbol.lower() or q in s.companyName.lower() or q in s.sector.lower():
                matches.append(
                    SearchResultItem(
                        symbol=s.symbol,
                        shortSymbol=s.shortSymbol,
                        companyName=s.companyName,
                        exchange=s.exchange,
                        sector=s.sector,
                        industry=s.industry,
                        source="curated",
                    )
                )
        return matches[:20]

    def _resolve_instrument(self, symbol: str) -> StockInstrument:
        for s in CURATED_STOCKS:
            if s.symbol == symbol:
                return s
        is_bse = symbol.endswith(".BO")
        return StockInstrument(
            symbol=symbol,
            shortSymbol=re.sub(r"\.(NS|BO)$", "", symbol),
            companyName=symbol,
            exchange="BSE" if is_bse else "NSE",
            sector="Unclassified",
            industry="BSE Listed Equity" if is_bse else "NSE Listed Equity",
        )

    def get_stock_detail(self, symbol: str) -> StockDetailResponse:
        safe = _validate_symbol(symbol)
        instrument = self._resolve_instrument(safe)
        if self._demo:
            return StockDetailResponse(
                instrument=instrument,
                quote=StockQuoteDetail(
                    source="Offline Demo Mode",
                    dataStatus="unavailable",
                    statusNote="Demo mode active: no fabricated quotes.",
                ),
                returns=HistoricalReturns(),
                volumeAnalysis=VolumeAnalysis(),
                corporateActionNote=CORPORATE_ACTION_NOTE,
            )

        df = yf.Ticker(safe).history(period="1y", interval="1d", auto_adjust=False)
        if df.empty:
            return StockDetailResponse(
                instrument=instrument,
                quote=StockQuoteDetail(
                    source=self.name,
                    dataStatus="unavailable",
                    statusNote="No historical series available from yfinance.",
                ),
                returns=HistoricalReturns(),
                volumeAnalysis=VolumeAnalysis(),
                corporateActionNote=CORPORATE_ACTION_NOTE,
            )

        closes = df["Close"].dropna()
        latest_row = df.iloc[-1]
        price = round(float(latest_row["Close"]), 2)
        prev_close = round(float(df.iloc[-2]["Close"]), 2) if len(df) > 1 else None
        change = round(price - prev_close, 2) if prev_close is not None else None
        change_pct = round((change / prev_close) * 100, 2) if change is not None and prev_close else None

        def pct_back(days: int) -> Optional[float]:
            if len(closes) <= days:
                return None
            base = float(closes.iloc[-(days + 1)])
            return round(((price - base) / base) * 100, 2) if base > 0 else None

        vols = df["Volume"].dropna()
        latest_vol = int(latest_row["Volume"]) if "Volume" in df else None
        avg_vol_20 = int(vols.tail(20).mean()) if len(vols) > 0 else None
        vol_ratio = round(latest_vol / avg_vol_20, 2) if latest_vol and avg_vol_20 else None
        vol_chg = round(((latest_vol - avg_vol_20) / avg_vol_20) * 100, 1) if latest_vol and avg_vol_20 else None

        ts_iso = df.index[-1].to_pydatetime().astimezone(timezone.utc).isoformat()
        return StockDetailResponse(
            instrument=instrument,
            quote=StockQuoteDetail(
                price=price,
                previousClose=prev_close,
                open=round(float(latest_row["Open"]), 2),
                dayHigh=round(float(latest_row["High"]), 2),
                dayLow=round(float(latest_row["Low"]), 2),
                change=change,
                changePercent=change_pct,
                week52High=round(float(df["High"].max()), 2),
                week52Low=round(float(df["Low"].min()), 2),
                timestamp=ts_iso,
                source=self.name,
                dataStatus="delayed",
            ),
            returns=HistoricalReturns(
                return1D=change_pct,
                return1W=pct_back(5),
                return1M=pct_back(21),
                return3M=pct_back(63),
                return6M=pct_back(126),
                return1Y=round(((price - float(closes.iloc[0])) / float(closes.iloc[0])) * 100, 2) if len(closes) >= 200 else None,
            ),
            volumeAnalysis=VolumeAnalysis(
                latestVolume=latest_vol,
                avgVolume20D=avg_vol_20,
                volumeRatio=vol_ratio,
                volumeChangePercent=vol_chg,
            ),
            corporateActionNote=CORPORATE_ACTION_NOTE,
        )

    def get_stock_history(self, symbol: str, timeframe: Timeframe) -> StockHistoryResponse:
        safe = _validate_symbol(symbol)
        instrument = self._resolve_instrument(safe)
        period, interval, intraday = TIMEFRAME_MAP.get(timeframe, ("6mo", "1d", False))

        if self._demo:
            return StockHistoryResponse(
                symbol=safe,
                companyName=instrument.companyName,
                exchange=instrument.exchange,
                currency=instrument.currency,
                timeframe=timeframe,
                interval=interval,
                bars=[],
                source="Offline Demo Mode",
                dataStatus="unavailable",
                isAdjusted=False,
                corporateActionNote=CORPORATE_ACTION_NOTE,
                warning="Demo mode active; historical OHLCV fetch disabled.",
            )

        df = yf.Ticker(safe).history(period=period, interval=interval, auto_adjust=False)
        bars: list[OHLCVBar] = []
        for idx, row in df.iterrows():
            ts = int(idx.to_pydatetime().timestamp())
            time_str = str(ts) if intraday else idx.strftime("%Y-%m-%d")
            adj = float(row["Adj Close"]) if "Adj Close" in row and row["Adj Close"] == row["Adj Close"] else None
            bars.append(
                OHLCVBar(
                    time=time_str,
                    timestamp=ts,
                    open=round(float(row["Open"]), 2),
                    high=round(float(row["High"]), 2),
                    low=round(float(row["Low"]), 2),
                    close=round(float(row["Close"]), 2),
                    adjClose=round(adj, 2) if adj is not None else None,
                    volume=max(0, int(row["Volume"])),
                )
            )

        last_updated = (
            datetime.fromtimestamp(bars[-1].timestamp, tz=timezone.utc).isoformat() if bars else None
        )
        return StockHistoryResponse(
            symbol=safe,
            companyName=instrument.companyName,
            exchange=instrument.exchange,
            currency=instrument.currency,
            timeframe=timeframe,
            interval=interval,
            bars=bars,
            lastUpdated=last_updated,
            source=self.name,
            dataStatus=("delayed" if intraday else "historical") if bars else "unavailable",
            isAdjusted=not intraday,
            corporateActionNote=CORPORATE_ACTION_NOTE,
            warning=None if bars else "No historical OHLCV bars available for this timeframe.",
        )

    def get_daily_dataframe(self, symbol: str, period: str = "2y") -> Any:
        """Fetch daily OHLCV DataFrame (with TTL cache) for backtesting & ML engines."""
        safe = _validate_symbol(symbol)
        if self._demo:
            import pandas as pd

            return pd.DataFrame()

        cache_key = f"df:{safe}:{period}"
        cached = self._get_cache(cache_key)
        if cached is not None:
            return cached

        df = yf.Ticker(safe).history(period=period, interval="1d", auto_adjust=False)
        if df is not None and not df.empty:
            self._set_cache(cache_key, df)
        return df
