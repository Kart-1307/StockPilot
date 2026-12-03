"""
Stage 3 Global Event Intelligence & India Sector Impact Mapping Engine (Python FastAPI).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from engines.sentiment_engine import fetch_and_score_news
from providers.yfinance_provider import YFinanceMarketProvider


def build_global_events_intelligence(provider: YFinanceMarketProvider) -> dict[str, Any]:
    global_data = provider.get_global_markets(force_refresh=False)
    news_data = fetch_and_score_news()

    all_quotes = {q.id: q for q in [*global_data.equities, *global_data.macroIndicators]}
    brent = all_quotes.get("brent-crude")
    usdinr = all_quotes.get("usd-inr")
    us10y = all_quotes.get("us-10y-yield")
    vix = all_quotes.get("cboe-vix")

    regime_signals = [
        {
            "id": "brent-crude",
            "indicator": "Brent Crude Oil",
            "symbol": "BZ=F",
            "latestValue": f"${brent.price:.2f}/bbl" if brent and brent.price is not None else "Unavailable",
            "changePercent": brent.changePercent if brent else None,
            "regime": "pressured" if brent and brent.price and brent.price >= 85 else "neutral",
            "indiaImplication": "Crude levels drive India's oil import bill and input costs across Aviation, Paints, and OMCs.",
        },
        {
            "id": "usd-inr",
            "indicator": "USD / INR Spot",
            "symbol": "INR=X",
            "latestValue": f"₹{usdinr.price:.2f}" if usdinr and usdinr.price is not None else "Unavailable",
            "changePercent": usdinr.changePercent if usdinr else None,
            "regime": "neutral",
            "indiaImplication": "INR direction balances IT/Pharma export tailwinds against imported commodity inflation.",
        },
        {
            "id": "us-10y-yield",
            "indicator": "US 10Y Treasury Yield",
            "symbol": "^TNX",
            "latestValue": f"{us10y.price:.2f}%" if us10y and us10y.price is not None else "Unavailable",
            "changePercent": us10y.changePercent if us10y else None,
            "regime": "pressured" if us10y and us10y.price and us10y.price >= 4.4 else "neutral",
            "indiaImplication": "Global risk-free yields influence foreign institutional equity allocation into India.",
        },
        {
            "id": "volatility",
            "indicator": "CBOE VIX",
            "symbol": "^VIX",
            "latestValue": f"{vix.price:.2f}" if vix and vix.price is not None else "Unavailable",
            "changePercent": vix.changePercent if vix else None,
            "regime": "elevated_risk" if vix and vix.price and vix.price >= 22 else "supportive",
            "indiaImplication": "Tracks global equity risk appetite and cross-market volatility spillovers.",
        },
    ]

    events = [
        {
            "id": a["id"],
            "headline": a["title"],
            "source": a["source"],
            "url": a["url"],
            "publishedAt": a["publishedAt"],
            "category": a["category"],
            "severity": "high" if abs(a["sentimentScore"]) >= 0.45 else "medium",
            "indiaImpact": "tailwind" if a["sentimentScore"] >= 0.18 else ("headwind" if a["sentimentScore"] <= -0.18 else "mixed"),
            "sentimentScore": a["sentimentScore"],
            "affectedSectors": a["affectedSectors"],
            "relatedSymbols": a["relatedSymbols"],
            "transmissionSummary": a["sentimentRationale"],
        }
        for a in news_data["articles"][:12]
    ]

    return {
        "regimeSignals": regime_signals,
        "events": events,
        "sectorImpacts": [],
        "overallMacroTone": "Cautious / Mixed",
        "macroSummary": f"Evaluated {len(regime_signals)} global indicators and {len(events)} deduplicated macro/market events.",
        "classifierEngine": news_data["classifierEngine"],
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "dataNotice": "Educational macro research intelligence only; delayed market quotes and public RSS feeds.",
    }
