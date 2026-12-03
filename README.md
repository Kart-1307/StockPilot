# StockPilot AI — Indian Stock Market Advisory & Quantitative Research Platform

> **Personal Research & Educational Platform Only.** StockPilot AI does not execute trades, place broker orders, or handle real-money transactions. When using free public feeds, quotes reflect delayed/end-of-day exchange snapshots; configuring an Upstox Analytics Token enables live Upstox V2/V3 market quotes, historical candles, ISIN fundamentals, and equity news for NSE/BSE instruments. Market data is never fabricated when unavailable.

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ React 19 + TypeScript + Tailwind CSS v4 Workspace (src/)                │
│ TradingView Lightweight Charts v5 (+5D/+20D Forecast Cone) & Recharts   │
│ WCAG 2.1 AA · Nielsen & Shneiderman UX · Keyboard Shortcuts (/ / Ctrl+K)│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ REST (/api/v1/*)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Integrated Node.js / Express Gateway (server.ts)                        │
│ Rate Limiting · Security Headers · Excel/CSV Engine · Optional FastAPI  │
└──────────┬────────────────────┴───────────────────────┬─────────────────┘
           │                                            │ (BACKEND_URL)
           ▼                                            ▼
┌────────────────────────────────────────┐   ┌────────────────────────────┐
│ Hybrid Market Data & Quant Engines     │   │ Optional Python FastAPI    │
│ • Upstox V2/V3 Client (Quotes, V3 OHLC │   │ (backend/)                 │
│   Candles, Fundamentals V2, News V2)   │   │ • Pandas / NumPy / SciPy   │
│ • Automatic Yahoo Finance Fallback     │   │ • scikit-learn Walk-Fwd ML │
│ • 18-Feature Walk-Forward ML + Panel   │   │ • SQLite Audit Ledger      │
│ • Gemini / Lexicon News & Global Macro │   └────────────────────────────┘
│ • SQLite Audit Ledger (WAL mode)       │
└────────────────────────────────────────┘
```

---

## Core Modules & Capabilities

### 1. Market Data & Stock Explorer (`Dashboard`, `Stock Explorer`, `Comparison`)
- **Hybrid Upstox V2/V3 + Yahoo Finance Provider** ([`hybridMarketProvider.ts`](server/providers/hybridMarketProvider.ts), [`upstoxClient.ts`](server/providers/upstoxClient.ts), [`yahooFinanceProvider.ts`](server/providers/yahooFinanceProvider.ts)):
  - Automatically resolves NSE/BSE symbols to ISIN instrument keys (`NSE_EQ|...`, `BSE_EQ|...`, `NSE_INDEX|...`) via curated metadata + 24h-cached BOD instrument masters (`NSE.json.gz` / `BSE.json.gz`).
  - Batches live quotes via `/v3/market-quote/quotes`, fetches intraday/daily/weekly candles via `/v3/historical-candle`, and falls back seamlessly to Yahoo Finance for global benchmarks (`S&P 500`, `NASDAQ`, `USD/INR`, `Brent Crude`, `US 10Y`, `CBOE VIX`, `DXY`) or unsupported tickers.
- **Interactive Charts with Forward Prediction Cones** ([`CandlestickChart.tsx`](src/components/CandlestickChart.tsx), [`forecastProjection.ts`](src/utils/forecastProjection.ts)):
  - TradingView Lightweight Charts candlesticks/close line with volume histogram and toggleable `EMA20`, `EMA50`, `EMA200`, and `Bollinger Bands (20, 2σ)`.
  - **`Pred: Off | +5D | +20D`** trajectory overlay plotting the empirical **Median** prediction dashed line bounded by dotted **`P25`–`P75`** uncertainty cones (plus Swing `T1` / `Stop-Loss` horizontal levels) and live future-date crosshair readouts.

### 2. Quantitative, Statistical & Fundamental Engines
- **Statistical & Technical Engine** ([`statisticalEngine.ts`](server/engines/statisticalEngine.ts)):
  - Wilder RSI (14) with primary-trend regime awareness, MACD (12, 26, 9), Bollinger `%B` & Bandwidth, ATR (14) & ATR%, and 20D Volume accumulation/distribution confirmation.
  - Geometric CAGR **Sharpe Ratio**, downside-risk **Sortino Ratio** (`6.5%` India risk-free benchmark), Max Drawdown with peak/trough dates, Beta & Correlation vs `NIFTY 50`, `1M`–`1Y` relative strength, and intermediate skip-1M factors (`6_1M`, `12_1M`).
- **Sector-Aware Fundamental Engine** ([`fundamentalEngine.ts`](server/engines/fundamentalEngine.ts)):
  - Supports both **Upstox Company Fundamentals V2** (`/v2/fundamentals/{isin}/...`) and Yahoo Finance filings across Growth, Profitability, Balance Sheet/Cash Flow, and Valuation pillars.
  - BFSI-aware adjustments evaluate banking stability via **ROE/P/B value efficiency** rather than industrial Debt-to-Equity or margin double-counting.
  - Computes adapted **Piotroski F-Score (0–9)**, **PEG Ratio**, **EBIT/Total Assets**, and multi-year FCF/OCF conversion consistency without zero-coercing missing values.

### 3. Walk-Forward Machine Learning & External Panel Trainer
- **Zero-Leakage Walk-Forward ML** ([`mlPredictionEngine.ts`](server/engines/mlPredictionEngine.ts), [`ml_engine.py`](backend/engines/ml_engine.py)):
  - **18 causal features**: multi-horizon returns (`5D`, `20D`), RSI, EMA distances (`20/50/200`), volatility, 20D Z-score, MACD spread, `NIFTY 50` relative strength, volume ratio, OBV 20D trend, ATR%, 52W high proximity, Bollinger `%B`, `6_1M` skip momentum, plus trend-deterministic regime flags (`Above EMA 50`, `MACD Positive`).
  - Uses benchmark-excess forward targets, inverse-overlap sample weighting, chronological **4-fold expanding-window CV** with strict `horizonDays` embargo, data-driven training-fold quantile stump splits, out-of-fold **Platt calibration**, and training collinearity diagnostics.
  - Enforces a hard **ML Quality Gate (`Brier Skill Score > 0` and `ROC-AUC >= 0.53` across `≥ 30` OOS predictions)**—noisy models are automatically muted from recommendation blending.
- **External Dataset Trainer CLI** ([`externalDatasetTrainer.ts`](server/engines/externalDatasetTrainer.ts), [`trainExternalModel.ts`](server/scripts/trainExternalModel.ts)):
  - Supports single multi-stock CSVs, per-stock CSV folders, and NSE Bhavcopy files via `npm run ml:train`. Validates cross-sectional median excess targets chronologically and saves `data/models/panel_model.json`, blending automatically (`60/40`) when calibrated.

### 4. Global Macro, Deduplicated News & Explainable Recommendations
- **Time-Decayed Financial News & Macro Intelligence** ([`newsSentimentEngine.ts`](server/engines/newsSentimentEngine.ts), [`globalEventEngine.ts`](server/engines/globalEventEngine.ts)):
  - Combines **Upstox News V2** and live Indian/global RSS feeds with Jaccard deduplication, strict `http:`/`https:` URL validation, 48-hour exponential time decay, post-close IST awareness, 4-moment dispersion stats, and volatility-regime damping.
  - Decouples `pureMacroScore` from news sentiment so headlines are never double-counted inside multi-factor scoring.
- **Advisory Engine, Screener & Audit Ledger** ([`recommendationEngine.ts`](server/engines/recommendationEngine.ts), [`advisoryService.ts`](server/engines/advisoryService.ts), [`ledgerStore.ts`](server/engines/ledgerStore.ts)):
  - Weighted **Long-Term (`1M–6M`)** & **Swing (`1D–10D`)** theses with `^NSEI < EMA200` regime tightening, resistance-aware T1 targets + 1%-risk sizing guidance, and strict `NO SIGNAL` gating on conflicting/thin evidence.
  - **AI Screener** supports both **Weighted Composite** and **Wolff-Echterling Iterative Factor Funnel (`Value → Quality → Momentum`)**.
  - Persistent WAL-mode SQLite ledger (`data/stockpilot_ledger.sqlite`) with live mark-to-market return tracking, ML-gate vs. non-gate hit-rate attribution, and CSV export.
- **Strategy Backtesting & 39-Parameter Excel Analyzer** ([`backtestEngine.ts`](server/engines/backtestEngine.ts), [`excelAnalyzerEngine.ts`](server/engines/excelAnalyzerEngine.ts), [`excelBacktestEngine.ts`](server/engines/excelBacktestEngine.ts)):
  - Strict next-session-open strategy backtester modeling NSE delivery brokerage, STT, exchange/SEBI fees, and slippage.
  - 39-parameter audited Excel/CSV workbook parser, peer-relative scorer, chronological Train/Validation/OOS backtester, and formatted `.xlsx` ranked export ([`excelExportEngine.ts`](server/engines/excelExportEngine.ts)).

### 5. Usability & Accessibility (Nielsen, Shneiderman & WCAG 2.1 AA)
- Skip-to-main-content link, global `:focus-visible` outlines, `@media (prefers-reduced-motion: reduce)`, WCAG AA contrast tokens (`slate-400+`), `aria-live="polite"` notifications, and ARIA `tablist`/`combobox` roles.
- **Toast + 5-second Undo** on Watchlist removal, confirmation guards before destructive cache clears, filter resets, `?` metric glossary tooltips, and keyboard shortcuts (`/` or `Ctrl+K` quick jump, `1`–`7` Explorer timeframes, `Esc` dismiss).

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js `20+`** (tested on Node `v24` + npm `11`)
- **Optional:** Python `3.10+` if running the FastAPI parity backend

### 1. Configure Environment
```powershell
cp .env.example .env
```
Edit `.env`:
- `GEMINI_API_KEY`: Optional Google Gemini key for narrative synthesis, macro briefs, and Q&A (`@google/genai`).
- `NSE_LICENSED_FEED_KEY`: Optional **Upstox Analytics Token** (1-year read-only Bearer token) for live NSE/BSE quotes, V3 candles, ISIN fundamentals, and Upstox news. Leave blank to use free Yahoo Finance + RSS feeds cleanly.
- `MARKET_DATA_PROVIDER`: `"yahoo"` *(default — auto-upgrades to Upstox if `NSE_LICENSED_FEED_KEY` is configured)* | `"upstox"` | `"demo"` *(offline fallback)*.

### 2. Install & Run (Port `3000`)
```powershell
npm install
npm run dev
```
The server prints both your local URL (`http://localhost:3000`) and LAN IPv4 network URLs.

### 3. Production Build & Run
```powershell
npm run build
# PowerShell:
$env:NODE_ENV="production"; npx tsx server.ts
```

### 4. Train External Multi-Stock ML Panel Model (Optional)
```powershell
npm run ml:train -- --input path\to\stocks_csv_or_folder --horizon 20
```

### 5. Optional Python FastAPI Parity Backend (Port `8000`)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```
Set `BACKEND_URL="http://127.0.0.1:8000"` in `.env` and run `npm run dev`. OpenAPI docs are served at `http://localhost:8000/docs`.

---

## REST API Surface (`/api/v1/*`)

| Endpoint | Description |
| :--- | :--- |
| `GET /api/v1/health` | System status, active data provider, cache stats, Gemini/DB flags |
| `GET /api/v1/markets/india` · `/global` | Indian benchmarks/sectorals & global macro indicators |
| `GET /api/v1/stocks` · `/stocks/search` | Curated & live NSE/BSE universe quotes and symbol search |
| `GET /api/v1/stocks/:symbol` · `/stocks/:symbol/history` | Detailed stock snapshot, returns, volume ratio, and `1D`–`5Y` OHLCV bars |
| `GET /api/v1/analysis/:symbol/technical` · `/fundamental` | Statistical/technical indicators & sector-aware fundamentals + Piotroski F-Score |
| `GET /api/v1/analysis/compare` · `/signals/dashboard` | Multi-stock comparison & dashboard statistical signals |
| `GET /api/v1/news` · `/global/events` · `POST /api/v1/global/brief` | Deduplicated news sentiment, macro matrix, and AI global brief |
| `GET /api/v1/recommendations` (`?horizon=&mode=`) · `/:symbol` | AI Screener (`weighted` / `iterative_funnel`) & full ML advisory thesis |
| `GET /api/v1/recommendations/history` · `POST .../snapshot` | Persistent SQLite audit ledger with live mark-to-market evaluation |
| `POST /api/v1/advisor/analyse` · `/advisor/ask` | Gemini narrative synthesis & interactive metric-grounded Q&A |
| `POST /api/v1/backtest/run` · `GET /api/v1/models/performance` | Causal NSE-cost backtester & walk-forward ML calibration telemetry |
| `POST /api/v1/excel/analyze` · `/export` · `/explain` · `/backtest` | 39-parameter workbook analyzer, formatted `.xlsx` export, & PIT backtest |

---

## Verification & Test Commands

```powershell
# TypeScript static typecheck (strict checks)
npx tsc --noEmit --strict --noUnusedLocals --noUnusedParameters --noImplicitReturns --noFallthroughCasesInSwitch

# Deterministic quantitative, ML, Upstox, Excel & chart projection unit tests (29 tests / 11 suites)
npm run test:unit

# Production Vite bundle check
npm run build

# End-to-end API & security integration tests (run while server is listening on :3000)
npm run test:integration

# Python FastAPI unit tests (inside backend virtual environment)
python -m unittest discover -s backend/tests -v
```

---

## Project Structure

```text
.
├── server.ts                         # Express + Vite gateway, rate limiters & FastAPI fallback proxy
├── server/
│   ├── engines/                      # Statistical, Fundamental, ML, External Trainer, Sentiment, Macro,
│   │                                 # Recommendation, Advisory, Model Perf, Backtest, SQLite Ledger, Excel
│   ├── providers/                    # MarketDataProvider, UpstoxClient, HybridUpstoxProvider, Yahoo, NSE Universe
│   ├── scripts/trainExternalModel.ts # CLI trainer (npm run ml:train)
│   ├── middleware/                   # Rate limiter & security/no-store middleware
│   ├── services/aiService.ts         # Server-side Gemini structured NLP & advisor explanations
│   └── utils/cache.ts                # Bounded LRU TTL cache with single-flight coalescing
├── src/
│   ├── App.tsx                       # Workspace shell, URL sync, Ctrl+K / combobox & ToastProvider
│   ├── components/                   # 12 lazy-loaded views, CandlestickChart, UsabilityPrimitives & panels
│   ├── services/api.ts               # Typed frontend REST client
│   ├── types/                        # Shared TypeScript API contracts
│   └── utils/                        # Forecast trajectory builder, 39-param Excel math/rescore & formatters
├── backend/                          # Optional Python FastAPI parity service (routers, engines, providers, tests)
├── tests/                            # Unit (engines.test.ts) & E2E HTTP (integration.test.ts) test suites
├── .env.example                      # Sanitized environment template (no real secrets)
├── .gitignore                        # Excludes .env*, node_modules, dist, .venv, data/, sqlite & logs
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Security & Git Hygiene Notes
- `.env*` (except `.env.example`), `data/`, `node_modules/`, `dist/`, `.venv/`, `__pycache__/`, and `*.sqlite` / `*.db` files are excluded via `.gitignore` so local API keys and databases are never committed.
- Never commit `.env` or personal Upstox / Gemini / database credentials.
