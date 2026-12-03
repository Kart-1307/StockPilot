import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const BASE_URL = (process.env.TEST_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function apiReq(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, contentType, text, json };
}

describe('StockPilot AI End-to-End Integration Suite (Stages 1–6)', () => {
  it('serves hardened HTML shell and defensive HTTP security headers on /', async () => {
    const res = await apiReq('/');
    assert.equal(res.status, 200);
    assert.match(res.contentType, /text\/html/i);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('referrer-policy'));
    assert.ok(res.headers.get('permissions-policy'));
  });

  it('returns Stage 6 health status with no-store cache control and SQLite persistence active', async () => {
    const res = await apiReq('/api/v1/health');
    assert.equal(res.status, 200);
    assert.match(res.contentType, /application\/json/i);
    assert.match(res.headers.get('cache-control') || '', /no-store/i);
    assert.equal(res.json?.status, 'ok');
    assert.equal(res.json?.databaseConfigured, true);
    assert.match(String(res.json?.stage || ''), /Stage 6/i);
  });

  it('serves Stage 1 Indian markets, Global indicators, and NSE/BSE stock listing including M&M.NS', async () => {
    const [indian, global, stocks] = await Promise.all([
      apiReq('/api/v1/markets/indian'),
      apiReq('/api/v1/global/indicators'),
      apiReq('/api/v1/stocks?exchange=ALL'),
    ]);

    assert.equal(indian.status, 200);
    assert.ok(Array.isArray(indian.json?.benchmarks) && indian.json.benchmarks.length >= 3);

    assert.equal(global.status, 200);
    assert.ok(Array.isArray(global.json?.macroIndicators) && global.json.macroIndicators.length >= 4);

    assert.equal(stocks.status, 200);
    const items = (stocks.json?.items as Array<{ symbol: string }>) || [];
    assert.ok(items.length >= 10);
    assert.ok(items.some((s) => s.symbol === 'M&M.NS'), 'Ampersand ticker M&M.NS must resolve cleanly');
  });

  it('serves Stage 2 Technical, Sector-Aware Fundamental, and Peer Comparison endpoints', async () => {
    const [tech, fund, cmp] = await Promise.all([
      apiReq('/api/v1/analysis/RELIANCE.NS/technical'),
      apiReq('/api/v1/analysis/HDFCBANK.NS/fundamental'),
      apiReq('/api/v1/analysis/compare?symbols=TCS.NS,INFY.NS'),
    ]);

    assert.equal(tech.status, 200);
    assert.ok(typeof tech.json?.dataPointsUsed === 'number' && tech.json.dataPointsUsed > 60);

    assert.equal(fund.status, 200);
    assert.equal(fund.json?.isFinancialSector, true, 'HDFCBANK.NS must use BFSI sector-aware scoring');

    assert.equal(cmp.status, 200);
    assert.ok(Array.isArray(cmp.json?.stocks) && cmp.json.stocks.length === 2);
  });

  it('serves Stage 3 Deduplicated News Sentiment (http/https URLs only) & Global Event Intelligence', async () => {
    const [news, events] = await Promise.all([
      apiReq('/api/v1/news'),
      apiReq('/api/v1/global/events'),
    ]);

    assert.equal(news.status, 200);
    const articles = (news.json?.articles as Array<{ url: string }>) || [];
    for (const a of articles) {
      assert.match(a.url, /^https?:\/\//i, `Unsafe article URL found: ${a.url}`);
    }

    assert.equal(events.status, 200);
    assert.ok(Array.isArray(events.json?.sectorImpacts) && events.json.sectorImpacts.length >= 6);
  });

  it('serves Stage 4 Walk-Forward ML Screener & Swing Trading ATR Setup', async () => {
    const [scr, swing] = await Promise.all([
      apiReq('/api/v1/recommendations?horizon=long_term'),
      apiReq('/api/v1/recommendations/ICICIBANK.NS?horizon=swing'),
    ]);

    assert.equal(scr.status, 200);
    assert.ok(typeof scr.json?.evaluatedCount === 'number' && scr.json.evaluatedCount >= 10);

    assert.equal(swing.status, 200);
    assert.ok(swing.json?.swingSetup !== null);
    assert.ok(Array.isArray(swing.json?.pillars) && swing.json.pillars.length === 4);
  });

  it('serves Stage 5 SQLite Audit Ledger, Strategy Backtest with Costs, and Model Performance Calibration', async () => {
    const [hist, bt, perf] = await Promise.all([
      apiReq('/api/v1/recommendations/history?limit=15'),
      apiReq('/api/v1/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: 'ICICIBANK.NS',
          strategyMode: 'swing_momentum',
          initialCapitalInr: 100000,
          brokeragePct: 0.03,
          sttPct: 0.1,
          exchangeAndSebiPct: 0.005,
          slippagePct: 0.05,
        }),
      }),
      apiReq('/api/v1/models/performance?horizon=long_term'),
    ]);

    assert.equal(hist.status, 200);
    assert.ok(typeof hist.json?.totalCount === 'number' && hist.json.totalCount >= 1);

    assert.equal(bt.status, 200);
    const btMetrics = bt.json?.metrics as { totalNetReturnPct: number; maxDrawdownPct: number };
    assert.equal(typeof btMetrics.totalNetReturnPct, 'number');
    assert.ok(btMetrics.maxDrawdownPct <= 0);

    assert.equal(perf.status, 200);
    assert.ok(Array.isArray(perf.json?.calibrationCurve) && perf.json.calibrationCurve.length === 5);
  });

  it('rejects invalid symbols, path traversal, unknown API routes, and malformed JSON cleanly as JSON', async () => {
    const [sqliSym, traversal, notFound, badJson, badQuestion] = await Promise.all([
      apiReq('/api/v1/stocks/RELIANCE;DROP%20TABLE'),
      apiReq('/api/v1/stocks/..%2F..%2Fetc%2Fpasswd'),
      apiReq('/api/v1/this-route-does-not-exist'),
      apiReq('/api/v1/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
      apiReq('/api/v1/advisor/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'TCS.NS', horizon: 'long_term', question: 'hi' }),
      }),
    ]);

    assert.equal(sqliSym.status, 400);
    assert.match(sqliSym.contentType, /application\/json/i);

    assert.equal(traversal.status, 400);
    assert.match(traversal.contentType, /application\/json/i);

    assert.equal(notFound.status, 404);
    assert.match(notFound.contentType, /application\/json/i);

    assert.equal(badJson.status, 400);
    assert.match(badJson.contentType, /application\/json/i);
    assert.ok(badJson.json?.error, 'Malformed JSON must return sanitized JSON error');

    assert.equal(badQuestion.status, 400);
    assert.match(badQuestion.contentType, /application\/json/i);
  });

  it('serves audited 39-Parameter Excel Analyzer, ranked export, and point-in-time Train/Val/OOS backtest', async () => {
    const tplRes = await fetch(`${BASE_URL}/api/v1/excel/template`);
    assert.equal(tplRes.status, 200);
    assert.match(
      tplRes.headers.get('content-type') || '',
      /spreadsheetml\.sheet/i
    );
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());
    assert.ok(tplBuf.length > 2000, 'Expected non-empty .xlsx template buffer');

    const analyzeRes = await apiReq('/api/v1/excel/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'StockPilot_39_Parameters_Template.xlsx',
        fileBase64: tplBuf.toString('base64'),
        preset: 'long_term',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const matched = (analyzeRes.json?.matchedParameters as string[]) || [];
    const stocks =
      (analyzeRes.json?.stocks as Array<{
        symbol: string;
        signal: string;
        sizeCategory: string;
        independentMetricsCount: number;
        evidenceQuality: { score: number; disclaimer: string };
        freshness: { status: string };
        consistency: { status: string };
      }>) || [];
    assert.equal(matched.length, 39);
    assert.equal(stocks.length, 8);
    assert.ok(stocks.some((s) => s.signal === 'STRONG BUY' || s.signal === 'BUY'));
    assert.ok(typeof stocks[0].evidenceQuality?.score === 'number');
    assert.match(stocks[0].evidenceQuality.disclaimer, /NOT the probability/i);
    assert.ok(stocks[0].independentMetricsCount >= 6);
    assert.ok(stocks[0].freshness?.status);
    assert.ok(stocks[0].consistency?.status);
    assert.ok(stocks[0].sizeCategory);

    const exportRes = await fetch(`${BASE_URL}/api/v1/excel/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stocks, preset: 'long_term' }),
    });
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-type') || '', /spreadsheetml\.sheet/i);

    const btRes = await apiReq('/api/v1/excel/backtest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset: 'long_term',
        symbols: ['ICICIBANK', 'SBIN', 'TCS', 'ITC', 'RELIANCE', 'SUNPHARMA'],
      }),
    });
    assert.equal(btRes.status, 200);
    const splits = btRes.json?.splits as {
      train: { endDate: string; horizons: Array<{ horizonDays: number }> };
      validation: { startDate: string; endDate: string; horizons: Array<{ horizonDays: number }> };
      outOfSample: { startDate: string; horizons: Array<{ horizonDays: number }> };
    };
    assert.ok(splits?.train && splits?.validation && splits?.outOfSample);
    assert.ok(splits.train.endDate < splits.validation.startDate);
    assert.ok(splits.validation.endDate < splits.outOfSample.startDate);
    assert.deepEqual(
      splits.outOfSample.horizons.map((h) => h.horizonDays),
      [5, 10, 20, 60]
    );
  });
});

