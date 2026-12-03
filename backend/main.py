import logging
from datetime import datetime, timezone
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from config import get_settings
from routers import advisor, analysis, excel, intelligence, markets, performance, stocks

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version="6.0.0-stage6",
    description=(
        "StockPilot AI Stage 6 Production-Ready REST API — Indian (NSE/BSE) & Global market data, "
        "statistical/fundamental engines, Global Event Intelligence, FinBERT news sentiment, "
        "walk-forward ML explainable AI advisory, SQLite audit ledger, and strategy backtesting."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


app.include_router(markets.router)
app.include_router(stocks.router)
app.include_router(analysis.router)
app.include_router(intelligence.router)
app.include_router(performance.router)
app.include_router(advisor.router)
app.include_router(excel.router)


@app.get("/api/v1/health", tags=["System"])
def health_check():
    return {
        "status": "ok",
        "stage": "Stage 6 — Hardened & Production-Ready (Stages 1–6 Complete)",
        "activeProvider": f"yfinance ({settings.market_data_provider})",
        "backendMode": "fastapi",
        "cacheTtlSeconds": settings.cache_ttl_seconds,
        "geminiConfigured": bool(settings.gemini_api_key and settings.gemini_api_key != "MY_GEMINI_API_KEY"),
        "databaseConfigured": True,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
