from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

import yfinance as yf


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def compute_fundamental_analysis(symbol: str, source: str = "yfinance / Corporate Filings") -> dict[str, Any]:
    """Sector-aware fundamental engine using yfinance filings. Never treats missing values as zero."""
    ticker = yf.Ticker(symbol)
    info = ticker.info or {}

    sector = str(info.get("sector") or "Unclassified")
    industry = str(info.get("industry") or "Indian Listed Equity")
    is_financial = any(k in f"{sector} {industry}".lower() for k in ("bank", "financial", "nbfc", "insurance"))

    rev_growth = _safe_float(info.get("revenueGrowth"))
    earn_growth = _safe_float(info.get("earningsGrowth"))
    eps = _safe_float(info.get("trailingEps"))
    roe = _safe_float(info.get("returnOnEquity"))
    op_margin = _safe_float(info.get("operatingMargins"))
    net_margin = _safe_float(info.get("profitMargins"))
    pe = _safe_float(info.get("trailingPE"))
    pb = _safe_float(info.get("priceToBook"))
    dte_pct = _safe_float(info.get("debtToEquity"))
    fcf = _safe_float(info.get("freeCashflow"))
    market_cap = _safe_float(info.get("marketCap"))

    # Compute ROCE from annual income statement & balance sheet for non-financial firms
    roce_pct: Optional[float] = None
    if not is_financial:
        try:
            inc = ticker.income_stmt
            bs = ticker.balance_sheet
            if inc is not None and not inc.empty and bs is not None and not bs.empty:
                ebit = _safe_float(inc.loc["EBIT"].iloc[0]) if "EBIT" in inc.index else None
                total_assets = _safe_float(bs.loc["Total Assets"].iloc[0]) if "Total Assets" in bs.index else None
                curr_liab = (
                    _safe_float(bs.loc["Current Liabilities"].iloc[0]) if "Current Liabilities" in bs.index else None
                )
                if ebit is not None and total_assets is not None and curr_liab is not None:
                    cap_emp = total_assets - curr_liab
                    if cap_emp > 0:
                        roce_pct = round((ebit / cap_emp) * 100.0, 2)
        except Exception:
            roce_pct = None

    return {
        "symbol": symbol,
        "companyName": info.get("longName") or info.get("shortName") or symbol,
        "exchange": "BSE" if symbol.endswith(".BO") else "NSE",
        "sector": sector,
        "industry": industry,
        "isFinancialSector": is_financial,
        "marketCap": market_cap,
        "missingDataNotice": "Unavailable financial fields are returned as null and never coerced to zero.",
        "rawMetrics": {
            "revenueGrowthPct": round(rev_growth * 100.0, 2) if rev_growth is not None else None,
            "netProfitGrowthPct": round(earn_growth * 100.0, 2) if earn_growth is not None else None,
            "eps": round(eps, 2) if eps is not None else None,
            "roePct": round(roe * 100.0, 2) if roe is not None else None,
            "rocePct": None if is_financial else roce_pct,
            "debtToEquity": None if is_financial else (round(dte_pct / 100.0, 2) if dte_pct is not None else None),
            "peRatio": round(pe, 2) if pe is not None else None,
            "pbRatio": round(pb, 2) if pb is not None else None,
            "operatingMarginPct": round(op_margin * 100.0, 2) if op_margin is not None else None,
            "netProfitMarginPct": round(net_margin * 100.0, 2) if net_margin is not None else None,
            "freeCashFlow": None if is_financial else fcf,
        },
        "source": source,
        "computedAt": datetime.now(timezone.utc).isoformat(),
    }
