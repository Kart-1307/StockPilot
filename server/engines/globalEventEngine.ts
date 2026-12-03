import type {
  GlobalBriefResponse,
  GlobalEventsResponse,
  ImpactDirection,
  ImpactSeverity,
  MacroEventItem,
  MacroRegimeSignal,
  NewsFeedResponse,
  SectorImpactRow,
} from '../../src/types/intelligence.ts';
import type { GlobalMarketsResponse, IndianMarketsResponse, MarketIndexQuote } from '../../src/types/market.ts';
import { DEFAULT_GEMINI_MODEL, generateMacroIntelligenceBrief } from '../services/aiService.ts';

interface SectorBlueprint {
  sector: string;
  proxySymbols: string[];
  newsKeys: string[];
}

const INDIA_SECTORS: SectorBlueprint[] = [
  {
    sector: 'Information Technology',
    proxySymbols: ['TCS.NS', 'INFY.NS', 'HCLTECH.NS', 'WIPRO.NS'],
    newsKeys: ['Information Technology'],
  },
  {
    sector: 'Banking & Finance',
    proxySymbols: ['HDFCBANK.NS', 'ICICIBANK.NS', 'SBIN.NS', 'BAJFINANCE.NS'],
    newsKeys: ['Banking & Finance'],
  },
  {
    sector: 'Energy (Upstream & Integrated)',
    proxySymbols: ['ONGC.NS', 'RELIANCE.NS', 'NTPC.NS'],
    newsKeys: ['Energy & Oil'],
  },
  {
    sector: 'Aviation & Paints (Oil-Sensitive)',
    proxySymbols: ['INDIGO.NS', 'ASIANPAINT.NS'],
    newsKeys: ['Aviation', 'Metals & Materials'],
  },
  {
    sector: 'Pharmaceuticals',
    proxySymbols: ['SUNPHARMA.NS', 'DRREDDY.NS', 'CIPLA.NS'],
    newsKeys: ['Pharmaceuticals'],
  },
  {
    sector: 'Automobile',
    proxySymbols: ['M&M.NS', 'MARUTI.NS', 'TATAMOTORS.NS'],
    newsKeys: ['Automobile'],
  },
  {
    sector: 'Consumer & FMCG',
    proxySymbols: ['ITC.NS', 'HINDUNILVR.NS', 'TITAN.NS'],
    newsKeys: ['Consumer & FMCG'],
  },
  {
    sector: 'Infrastructure & Defence',
    proxySymbols: ['LT.NS', 'HAL.NS'],
    newsKeys: ['Infrastructure & Capital Goods'],
  },
];

function findQuote(list: MarketIndexQuote[], id: string): MarketIndexQuote | undefined {
  return list.find((q) => q.id === id);
}

function fmtVal(q: MarketIndexQuote | undefined): string {
  if (!q || q.price === null) return 'Unavailable';
  if (q.unit === '%') return `${q.price.toFixed(2)}%`;
  if (q.currency === 'USD' && q.unit) return `$${q.price.toFixed(2)}${q.unit}`;
  if (q.id === 'usd-inr') return `₹${q.price.toFixed(2)}`;
  return q.price.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function buildRegimeSignals(
  globalMarkets: GlobalMarketsResponse,
  indianMarkets: IndianMarketsResponse | null
): MacroRegimeSignal[] {
  const allGlobal = [...globalMarkets.equities, ...globalMarkets.macroIndicators];
  const brent = findQuote(allGlobal, 'brent-crude');
  const usdinr = findQuote(allGlobal, 'usd-inr');
  const us10y = findQuote(allGlobal, 'us-10y-yield');
  const dxy = findQuote(allGlobal, 'us-dollar-index');
  const vix = findQuote(allGlobal, 'cboe-vix');
  const nasdaq = findQuote(allGlobal, 'nasdaq');
  const indiaVix = indianMarkets?.benchmarks.find((b) => b.id === 'india-vix');

  const signals: MacroRegimeSignal[] = [];

  // 1. Brent Crude
  {
    const px = brent?.price ?? null;
    const chg = brent?.changePercent ?? null;
    let regime: MacroRegimeSignal['regime'] = 'unavailable';
    let indiaImplication = 'Brent crude quote unavailable; unable to assess oil-import pressure.';
    if (px !== null) {
      if (px >= 85 || (chg !== null && chg >= 2.0)) {
        regime = 'pressured';
        indiaImplication = 'Elevated/rising crude raises India import bill, inflation risk, and input costs for Aviation, Paints, and OMCs.';
      } else if (px <= 72 || (chg !== null && chg <= -2.0)) {
        regime = 'supportive';
        indiaImplication = 'Softening crude eases India current-account pressure and supports margins in Aviation, Paints, and Consumer sectors.';
      } else {
        regime = 'neutral';
        indiaImplication = 'Brent crude sits in a manageable band for India macro stability and refining margins.';
      }
    }
    signals.push({
      id: 'brent-crude',
      indicator: 'Brent Crude Oil',
      symbol: brent?.symbol ?? 'BZ=F',
      latestValue: fmtVal(brent),
      changePercent: chg,
      regime,
      indiaImplication,
    });
  }

  // 2. USD / INR
  {
    const px = usdinr?.price ?? null;
    const chg = usdinr?.changePercent ?? null;
    let regime: MacroRegimeSignal['regime'] = 'unavailable';
    let indiaImplication = 'USD/INR quote unavailable.';
    if (px !== null) {
      if (chg !== null && chg >= 0.35) {
        regime = 'pressured';
        indiaImplication = 'Rupee depreciation aids IT & Pharma export realizations but increases imported inflation and FII hedging cost.';
      } else if (chg !== null && chg <= -0.35) {
        regime = 'supportive';
        indiaImplication = 'Rupee strength lowers imported input inflation and encourages foreign institutional equity inflows.';
      } else {
        regime = 'neutral';
        indiaImplication = 'USD/INR trading relatively stable with limited immediate FX shock to corporate earnings.';
      }
    }
    signals.push({
      id: 'usd-inr',
      indicator: 'USD / INR Spot',
      symbol: usdinr?.symbol ?? 'INR=X',
      latestValue: fmtVal(usdinr),
      changePercent: chg,
      regime,
      indiaImplication,
    });
  }

  // 3. US 10Y Treasury Yield
  {
    const px = us10y?.price ?? null;
    const chg = us10y?.changePercent ?? null;
    let regime: MacroRegimeSignal['regime'] = 'unavailable';
    let indiaImplication = 'US 10Y yield quote unavailable.';
    if (px !== null) {
      if (px >= 4.4 || (chg !== null && chg >= 1.5)) {
        regime = 'pressured';
        indiaImplication = 'Higher US sovereign yields tighten global liquidity and often trigger cautious FII flows in Indian equities.';
      } else if (px <= 3.8 || (chg !== null && chg <= -1.5)) {
        regime = 'supportive';
        indiaImplication = 'Easing US yields improve emerging-market equity risk appetite and valuation multiples.';
      } else {
        regime = 'neutral';
        indiaImplication = 'US 10Y yield remains range-bound without acute global discount-rate pressure.';
      }
    }
    signals.push({
      id: 'us-10y-yield',
      indicator: 'US 10Y Treasury Yield',
      symbol: us10y?.symbol ?? '^TNX',
      latestValue: fmtVal(us10y),
      changePercent: chg,
      regime,
      indiaImplication,
    });
  }

  // 4. Global & India Volatility (CBOE VIX / India VIX)
  {
    const vixPx = vix?.price ?? null;
    const ivixPx = indiaVix?.price ?? null;
    const chg = vix?.changePercent ?? null;
    let regime: MacroRegimeSignal['regime'] = 'unavailable';
    let indiaImplication = 'Volatility benchmarks unavailable.';
    if (vixPx !== null) {
      if (vixPx >= 22 || (ivixPx !== null && ivixPx >= 20)) {
        regime = 'elevated_risk';
        indiaImplication = 'Elevated equity volatility signals defensive positioning and wider intraday swings in high-beta NSE stocks.';
      } else if (vixPx <= 15 && (ivixPx === null || ivixPx <= 15)) {
        regime = 'supportive';
        indiaImplication = 'Contained global and India VIX reflect constructive risk appetite and stable liquidity conditions.';
      } else {
        regime = 'neutral';
        indiaImplication = 'Moderate volatility environment; monitor central bank and global equity cues.';
      }
    }
    signals.push({
      id: 'volatility',
      indicator: 'CBOE VIX / India VIX',
      symbol: vix?.symbol ?? '^VIX',
      latestValue: vixPx !== null ? `${vixPx.toFixed(2)}${ivixPx !== null ? ` / ${ivixPx.toFixed(2)}` : ''}` : 'Unavailable',
      changePercent: chg,
      regime,
      indiaImplication,
    });
  }

  // 5. US Tech & Dollar Index Cue
  {
    const px = nasdaq?.price ?? null;
    const chg = nasdaq?.changePercent ?? null;
    const dxyChg = dxy?.changePercent ?? null;
    let regime: MacroRegimeSignal['regime'] = 'unavailable';
    let indiaImplication = 'NASDAQ Composite quote unavailable.';
    if (px !== null) {
      if (chg !== null && chg >= 0.75) {
        regime = 'supportive';
        indiaImplication = `Positive US tech lead (${chg > 0 ? '+' : ''}${chg.toFixed(2)}%) historically supports sentiment in NIFTY IT and global growth equities.`;
      } else if (chg !== null && chg <= -0.75) {
        regime = 'pressured';
        indiaImplication = `US tech pullback (${chg.toFixed(2)}%) creates near-term sentiment overhang for Indian IT exporters.`;
      } else {
        regime = 'neutral';
        indiaImplication = `US equities muted${dxyChg !== null ? ` (DXY ${dxyChg >= 0 ? '+' : ''}${dxyChg.toFixed(2)}%)` : ''}; domestic Indian earnings and RBI cues dominate.`;
      }
    }
    signals.push({
      id: 'nasdaq-cue',
      indicator: 'NASDAQ Composite Cue',
      symbol: nasdaq?.symbol ?? '^IXIC',
      latestValue: fmtVal(nasdaq),
      changePercent: chg,
      regime,
      indiaImplication,
    });
  }

  return signals;
}

function deriveTransmissionSummary(category: MacroEventItem['category'], sectors: string[], sentimentScore: number): string {
  const sectorList = sectors.join(', ');
  switch (category) {
    case 'Central Banks (RBI / Fed)':
      return sentimentScore >= 0
        ? `Monetary policy tone appears constructive for domestic liquidity, credit growth, and valuation multiples across ${sectorList}.`
        : `Tighter central-bank or yield commentary may weigh on rate-sensitive multiples and FII inflows affecting ${sectorList}.`;
    case 'Crude Oil & Energy':
      return sentimentScore >= 0
        ? `Energy developments lean constructive for domestic macro balance and margin outlook in ${sectorList}.`
        : `Crude oil volatility impacts India import costs and input margins across ${sectorList}.`;
    case 'Currency & FX (USD/INR)':
      return `FX movement alters export competitiveness for IT/Pharma while shifting imported cost inflation across ${sectorList}.`;
    case 'FII / DII & Market Flows':
      return sentimentScore >= 0
        ? `Institutional flow commentary points to constructive capital support across ${sectorList}.`
        : `Institutional outflow or market-breadth pressure warrants caution in high-beta names within ${sectorList}.`;
    case 'Geopolitics & Trade':
      return `Global trade and geopolitical developments can shift supply chains, commodity risk premia, and FII risk appetite in ${sectorList}.`;
    case 'Inflation & Macro Growth':
      return `Macro growth and inflation prints shape RBI policy trajectory and earnings visibility across ${sectorList}.`;
    default:
      return `Sector-level corporate developments directly influence earnings expectations in ${sectorList}.`;
  }
}

export function buildGlobalEventIntelligence(
  globalMarkets: GlobalMarketsResponse,
  indianMarkets: IndianMarketsResponse | null,
  newsFeed: NewsFeedResponse
): GlobalEventsResponse {
  const regimeSignals = buildRegimeSignals(globalMarkets, indianMarkets);

  const allGlobal = [...globalMarkets.equities, ...globalMarkets.macroIndicators];
  const brent = findQuote(allGlobal, 'brent-crude');
  const usdinr = findQuote(allGlobal, 'usd-inr');
  const us10y = findQuote(allGlobal, 'us-10y-yield');
  const nasdaq = findQuote(allGlobal, 'nasdaq');
  const vix = findQuote(allGlobal, 'cboe-vix');

  // Filter live articles prioritizing macro-relevant categories, then high-conviction market stories
  const macroPriority = new Set([
    'Central Banks (RBI / Fed)',
    'Crude Oil & Energy',
    'Currency & FX (USD/INR)',
    'Inflation & Macro Growth',
    'Geopolitics & Trade',
    'FII / DII & Market Flows',
  ]);

  const sortedArticles = [...newsFeed.articles].sort((a, b) => {
    const aMacro = macroPriority.has(a.category) ? 1 : 0;
    const bMacro = macroPriority.has(b.category) ? 1 : 0;
    if (aMacro !== bMacro) return bMacro - aMacro;
    return Math.abs(b.sentimentScore) - Math.abs(a.sentimentScore);
  });

  const events: MacroEventItem[] = sortedArticles.slice(0, 12).map((art) => {
    const absScore = Math.abs(art.sentimentScore);
    const isMacroCat = macroPriority.has(art.category);
    const severity: ImpactSeverity =
      (isMacroCat && (absScore >= 0.45 || art.duplicateCount >= 2)) || absScore >= 0.7
        ? 'high'
        : isMacroCat || absScore >= 0.25
          ? 'medium'
          : 'low';

    const indiaImpact: ImpactDirection =
      art.sentimentScore >= 0.18
        ? 'tailwind'
        : art.sentimentScore <= -0.18
          ? 'headwind'
          : 'mixed';

    return {
      id: art.id,
      headline: art.title,
      source: art.source,
      url: art.url,
      publishedAt: art.publishedAt,
      category: art.category,
      severity,
      indiaImpact,
      sentimentScore: art.sentimentScore,
      affectedSectors: art.affectedSectors,
      relatedSymbols: art.relatedSymbols,
      transmissionSummary:
        art.sentimentRationale ||
        deriveTransmissionSummary(art.category, art.affectedSectors, art.sentimentScore),
    };
  });

  // Compute India Sector Impact Matrix combining live macro moves + live sector news sentiment
  const sectorSentimentMap = new Map(newsFeed.sectorSentiment.map((s) => [s.sector, s]));

  const sectorImpacts: SectorImpactRow[] = INDIA_SECTORS.map((blueprint) => {
    let score = 0;
    const drivers: string[] = [];

    // Aggregate matching news sentiment
    let artCount = 0;
    let weightedSum = 0;
    for (const k of blueprint.newsKeys) {
      const hit = sectorSentimentMap.get(k);
      if (hit) {
        artCount += hit.articleCount;
        weightedSum += hit.avgScore * hit.articleCount;
      }
    }
    const newsAvg = artCount > 0 ? Math.round((weightedSum / artCount) * 100) / 100 : null;
    const newsContribution = newsAvg !== null ? newsAvg * 45 : 0;
    if (newsAvg !== null) {
      score += newsContribution;
      drivers.push(`News tone ${newsAvg >= 0 ? '+' : ''}${newsAvg.toFixed(2)} (${artCount} articles)`);
    }

    // Apply live macro indicator transmissions
    const brentChg = brent?.changePercent ?? null;
    const brentPx = brent?.price ?? null;
    const fxChg = usdinr?.changePercent ?? null;
    const y10Chg = us10y?.changePercent ?? null;
    const y10Px = us10y?.price ?? null;
    const nqChg = nasdaq?.changePercent ?? null;
    const vixPx = vix?.price ?? null;

    if (blueprint.sector === 'Information Technology') {
      if (nqChg !== null && Math.abs(nqChg) >= 0.3) {
        score += Math.max(-25, Math.min(25, nqChg * 12));
        drivers.push(`NASDAQ ${nqChg >= 0 ? '+' : ''}${nqChg.toFixed(2)}%`);
      }
      if (fxChg !== null && Math.abs(fxChg) >= 0.15) {
        score += Math.max(-15, Math.min(15, fxChg * 22));
        drivers.push(`USD/INR ${fxChg >= 0 ? '+' : ''}${fxChg.toFixed(2)}%`);
      }
    } else if (blueprint.sector === 'Banking & Finance') {
      if (y10Chg !== null && Math.abs(y10Chg) >= 0.5) {
        score -= Math.max(-20, Math.min(20, y10Chg * 8));
        drivers.push(`US 10Y Yield ${y10Chg >= 0 ? '+' : ''}${y10Chg.toFixed(2)}%`);
      }
      if (vixPx !== null && vixPx >= 20) {
        score -= 12;
        drivers.push(`CBOE VIX elevated (${vixPx.toFixed(1)})`);
      }
    } else if (blueprint.sector === 'Energy (Upstream & Integrated)') {
      if (brentChg !== null && Math.abs(brentChg) >= 0.4) {
        score += Math.max(-25, Math.min(25, brentChg * 9));
        drivers.push(`Brent Crude ${brentChg >= 0 ? '+' : ''}${brentChg.toFixed(2)}%`);
      }
    } else if (blueprint.sector === 'Aviation & Paints (Oil-Sensitive)') {
      if (brentChg !== null && Math.abs(brentChg) >= 0.4) {
        score -= Math.max(-30, Math.min(30, brentChg * 11));
        drivers.push(`Brent Crude ${brentChg >= 0 ? '+' : ''}${brentChg.toFixed(2)}% (inverse cost sensitivity)`);
      }
      if (brentPx !== null && brentPx >= 85) {
        score -= 12;
        drivers.push(`Brent above $85/bbl ($${brentPx.toFixed(1)})`);
      }
    } else if (blueprint.sector === 'Pharmaceuticals') {
      if (fxChg !== null && Math.abs(fxChg) >= 0.15) {
        score += Math.max(-15, Math.min(15, fxChg * 18));
        drivers.push(`USD/INR export realization (${fxChg >= 0 ? '+' : ''}${fxChg.toFixed(2)}%)`);
      }
      if (vixPx !== null && vixPx >= 20) {
        score += 10;
        drivers.push('Defensive rotation support under elevated VIX');
      }
    } else if (blueprint.sector === 'Automobile') {
      if (brentChg !== null && Math.abs(brentChg) >= 0.8) {
        score -= Math.max(-15, Math.min(15, brentChg * 6));
        drivers.push(`Fuel/commodity cue (Brent ${brentChg >= 0 ? '+' : ''}${brentChg.toFixed(2)}%)`);
      }
      if (y10Px !== null && y10Px >= 4.4) {
        score -= 8;
        drivers.push('Global rates elevated');
      }
    } else if (blueprint.sector === 'Consumer & FMCG') {
      if (brentChg !== null && Math.abs(brentChg) >= 0.8) {
        score -= Math.max(-12, Math.min(12, brentChg * 5));
        drivers.push(`Packaging/input inflation cue (Brent ${brentChg >= 0 ? '+' : ''}${brentChg.toFixed(2)}%)`);
      }
      if (vixPx !== null && vixPx >= 20) {
        score += 8;
        drivers.push('Defensive earnings resilience');
      }
    } else if (blueprint.sector === 'Infrastructure & Defence') {
      if (y10Chg !== null && Math.abs(y10Chg) >= 0.8) {
        score -= Math.max(-12, Math.min(12, y10Chg * 5));
        drivers.push(`Global rate sensitivity (US 10Y ${y10Chg >= 0 ? '+' : ''}${y10Chg.toFixed(2)}%)`);
      }
    }

    const netScore = Math.round(Math.max(-100, Math.min(100, score)));
    const pureMacroScore = Math.round(Math.max(-100, Math.min(100, score - newsContribution)));
    const impact: ImpactDirection =
      netScore >= 12 ? 'tailwind' : netScore <= -12 ? 'headwind' : 'mixed';

    if (drivers.length === 0) {
      drivers.push('No acute macro shock or directional news cluster detected');
    }

    const rationale =
      impact === 'tailwind'
        ? `Constructive macro & news balance (${netScore > 0 ? '+' : ''}${netScore}) driven by ${drivers.slice(0, 2).join(' and ')}.`
        : impact === 'headwind'
          ? `Macro/sentiment pressure (${netScore}) driven by ${drivers.slice(0, 2).join(' and ')}.`
          : `Balanced or muted macro transmission (${netScore > 0 ? '+' : ''}${netScore}); monitor ${drivers[0]}.`;

    return {
      sector: blueprint.sector,
      impact,
      netScore,
      pureMacroScore,
      macroDrivers: drivers.slice(0, 3),
      newsSentimentAvg: newsAvg,
      articleCount: artCount,
      proxySymbols: blueprint.proxySymbols,
      rationale,
    };
  });

  sectorImpacts.sort((a, b) => Math.abs(b.netScore) - Math.abs(a.netScore));

  // Overall macro tone
  const supportiveCount = regimeSignals.filter((r) => r.regime === 'supportive').length;
  const pressuredCount = regimeSignals.filter(
    (r) => r.regime === 'pressured' || r.regime === 'elevated_risk'
  ).length;
  const newsNet = newsFeed.summary.netSentimentScore;

  let overallMacroTone: GlobalEventsResponse['overallMacroTone'] = 'Cautious / Mixed';
  if (supportiveCount >= pressuredCount + 1 && newsNet >= 0.05) {
    overallMacroTone = 'Constructive';
  } else if (pressuredCount >= supportiveCount + 2 || newsNet <= -0.2) {
    overallMacroTone = 'Risk-Off / Pressured';
  }

  const topTailwinds = sectorImpacts.filter((s) => s.impact === 'tailwind').map((s) => s.sector);
  const topHeadwinds = sectorImpacts.filter((s) => s.impact === 'headwind').map((s) => s.sector);

  const macroSummary = [
    `Macro regime screens ${overallMacroTone} across ${regimeSignals.length} tracked global indicators and ${newsFeed.deduplicatedCount} deduplicated financial news stories (net tone ${newsNet >= 0 ? '+' : ''}${newsNet.toFixed(2)}).`,
    topTailwinds.length > 0 ? `Relative tailwinds: ${topTailwinds.slice(0, 3).join(', ')}.` : null,
    topHeadwinds.length > 0 ? `Relative headwinds: ${topHeadwinds.slice(0, 3).join(', ')}.` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    regimeSignals,
    events,
    sectorImpacts,
    overallMacroTone,
    macroSummary,
    classifierEngine: newsFeed.classifierEngine,
    fetchedAt: new Date().toISOString(),
    dataNotice:
      'Macro event-to-sector mapping combines live delayed global market quotes with deduplicated financial RSS feeds. Research & educational intelligence only — not investment advice.',
  };
}

export async function buildGeminiGlobalBrief(
  eventsData: GlobalEventsResponse
): Promise<GlobalBriefResponse> {
  const brief = await generateMacroIntelligenceBrief({
    asOf: eventsData.fetchedAt,
    macroIndicators: eventsData.regimeSignals.map((r) => ({
      name: r.indicator,
      value: r.latestValue,
      changePercent: r.changePercent,
      regime: r.regime,
    })),
    topEvents: eventsData.events.slice(0, 8).map((e) => ({
      headline: e.headline,
      category: e.category,
      indiaImpact: e.indiaImpact,
      sectors: e.affectedSectors,
    })),
    sectorImpacts: eventsData.sectorImpacts.map((s) => ({
      sector: s.sector,
      impact: s.impact,
      netScore: s.netScore,
      drivers: s.macroDrivers,
    })),
  });

  return {
    model: brief.modelUsed || DEFAULT_GEMINI_MODEL,
    generatedAt: new Date().toISOString(),
    executiveSummary: brief.executiveSummary,
    keyTakeaways: brief.keyTakeaways,
    sectorsToWatch: brief.sectorsToWatch,
    riskWatchlist: brief.riskWatchlist,
    evidenceBasis: `Grounded in ${eventsData.regimeSignals.length} live macro indicators and ${eventsData.events.length} deduplicated news events synced at ${eventsData.fetchedAt}.`,
  };
}
