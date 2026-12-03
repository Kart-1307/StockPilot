import crypto from 'crypto';
import type {
  MacroEventCategory,
  NewsArticle,
  NewsFeedResponse,
  SectorSentimentBreakdown,
  SentimentLabel,
} from '../../src/types/intelligence.ts';
import { CURATED_INDIAN_STOCKS, DEFAULT_DASHBOARD_WATCH_SYMBOLS } from '../providers/nseUniverse.ts';
import { UpstoxClient, isUpstoxTokenConfigured } from '../providers/upstoxClient.ts';
import {
  classifyFinancialHeadlinesWithGemini,
  isGeminiConfigured,
} from '../services/aiService.ts';
import { BoundedTtlCache } from '../utils/cache.ts';

interface RawRssItem {
  title: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: string | null;
}

const NEWS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const NEWS_CACHE = new BoundedTtlCache<NewsFeedResponse>(NEWS_CACHE_TTL_MS, 100);

const STATIC_RSS_FEEDS: Array<{ label: string; url: string; maxItems: number }> = [
  {
    label: 'Economic Times Markets',
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
    maxItems: 14,
  },
  {
    label: 'Livemint Markets',
    url: 'https://www.livemint.com/rss/markets',
    maxItems: 14,
  },
  {
    label: 'Google News (India Markets)',
    url: 'https://news.google.com/rss/search?q=NSE+OR+NIFTY+OR+Sensex+OR+RBI+stock+market+India&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 16,
  },
  {
    label: 'Google News (Global Macro)',
    url: 'https://news.google.com/rss/search?q=%22Federal+Reserve%22+OR+%22Brent+Crude%22+OR+%22USD+INR%22+OR+%22RBI+monetary+policy%22+OR+FII+flows&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 14,
  },
];

const SECTOR_KEYWORDS: Array<{ sector: string; patterns: RegExp[]; defaultSymbols: string[] }> = [
  {
    sector: 'Banking & Finance',
    patterns: [
      /\b(rbi|repo rate|bank nifty|banking|banks|nbfc|credit growth|deposit|hdfc bank|icici bank|sbi|axis bank|kotak|bajaj finance|lender|lending|liquidity|nim|npa)\b/i,
    ],
    defaultSymbols: ['HDFCBANK.NS', 'ICICIBANK.NS', 'SBIN.NS', 'BAJFINANCE.NS'],
  },
  {
    sector: 'Information Technology',
    patterns: [
      /\b(it sector|nifty it|software|tech stocks|tcs|infosys|hcl tech|hcltech|wipro|nasdaq|us recession|ai spending|outsourcing|rupee weakens|dollar strengthens)\b/i,
    ],
    defaultSymbols: ['TCS.NS', 'INFY.NS', 'HCLTECH.NS', 'WIPRO.NS'],
  },
  {
    sector: 'Energy & Oil',
    patterns: [
      /\b(crude|brent|oil|opec|refining|petrochemical|ongc|reliance|gail|bpcl|hpcl|ioc|natural gas|energy)\b/i,
    ],
    defaultSymbols: ['RELIANCE.NS', 'ONGC.NS', 'NTPC.NS'],
  },
  {
    sector: 'Pharmaceuticals',
    patterns: [
      /\b(pharma|usfda|drug|generic|healthcare|sun pharma|cipla|dr reddy|nifty pharma|biotech|api)\b/i,
    ],
    defaultSymbols: ['SUNPHARMA.NS', 'DRREDDY.NS', 'CIPLA.NS'],
  },
  {
    sector: 'Automobile',
    patterns: [
      /\b(auto|automobile|ev|electric vehicle|passenger vehicle|suv|maruti|tata motors|mahindra|m&m|nifty auto|two-wheeler|tractor)\b/i,
    ],
    defaultSymbols: ['M&M.NS', 'MARUTI.NS', 'TATAMOTORS.NS'],
  },
  {
    sector: 'Consumer & FMCG',
    patterns: [
      /\b(fmcg|consumer|rural demand|monsoon|inflation|cpi|itc|hul|hindustan unilever|titan|jewellery|gold|retail|staples)\b/i,
    ],
    defaultSymbols: ['ITC.NS', 'HINDUNILVR.NS', 'TITAN.NS'],
  },
  {
    sector: 'Infrastructure & Capital Goods',
    patterns: [
      /\b(infra|infrastructure|capex|construction|defence|defense|hal|larsen|l&t|power|utilities|ntpc|railway|order book)\b/i,
    ],
    defaultSymbols: ['LT.NS', 'HAL.NS', 'NTPC.NS'],
  },
  {
    sector: 'Metals & Materials',
    patterns: [
      /\b(steel|metals|aluminium|copper|iron ore|china stimulus|tata steel|asian paints|paints|cement|commodity)\b/i,
    ],
    defaultSymbols: ['TATASTEEL.NS', 'ASIANPAINT.NS'],
  },
  {
    sector: 'Aviation',
    patterns: [/\b(aviation|airline|indigo|interglobe|atf|jet fuel|airfare)\b/i],
    defaultSymbols: ['INDIGO.NS'],
  },
];

const STOCK_MATCHERS: Array<{ symbol: string; shortSymbol: string; regex: RegExp }> =
  CURATED_INDIAN_STOCKS.filter((s) => s.exchange === 'NSE').map((stock) => {
    const baseName = stock.companyName
      .replace(/\b(Limited|Industries|Company|Corporation|India|Services)\b/gi, '')
      .replace(/[()'.]/g, '')
      .trim();
    const parts = [stock.shortSymbol];
    if (baseName.length >= 4) parts.push(baseName);
    if (stock.shortSymbol === 'M&M') parts.push('Mahindra');
    if (stock.shortSymbol === 'LT') parts.push('Larsen & Toubro', 'L&T');
    if (stock.shortSymbol === 'SBIN') parts.push('State Bank of India', 'SBI');
    if (stock.shortSymbol === 'HINDUNILVR') parts.push('HUL', 'Hindustan Unilever');
    if (stock.shortSymbol === 'BHARTIARTL') parts.push('Bharti Airtel', 'Airtel');
    if (stock.shortSymbol === 'INDIGO') parts.push('IndiGo', 'InterGlobe');
    if (stock.shortSymbol === 'BAJFINANCE') parts.push('Bajaj Finance');
    if (stock.shortSymbol === 'SUNPHARMA') parts.push('Sun Pharma');
    if (stock.shortSymbol === 'DRREDDY') parts.push('Dr Reddy');
    if (stock.shortSymbol === 'TATAMOTORS') parts.push('Tata Motors');
    if (stock.shortSymbol === 'TATASTEEL') parts.push('Tata Steel');
    if (stock.shortSymbol === 'ASIANPAINT') parts.push('Asian Paints');

    const escaped = parts
      .map((p) => p.trim())
      .filter((p) => p.length >= 2)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return {
      symbol: stock.symbol,
      shortSymbol: stock.shortSymbol,
      regex: new RegExp(`\\b(${escaped.join('|')})\\b`, 'i'),
    };
  });

const POSITIVE_LEXICON = [
  'rally', 'rallies', 'surge', 'surges', 'gain', 'gains', 'jump', 'jumps', 'soar', 'soars',
  'beats', 'beat', 'outperform', 'upgrade', 'upgraded', 'bullish', 'strong', 'growth',
  'expansion', 'record high', 'all-time high', 'profit rises', 'profit jumps', 'revenue rises',
  'inflow', 'inflows', 'rate cut', 'dovish', 'easing', 'recovery', 'rebound', 'robust',
  'optimism', 'positive', 'boost', 'boosts', 'breakout', 'momentum', 'resilient', 'dividend',
  'order win', 'buyback', 'approval', 'clears', 'surplus', 'cools', 'softens',
];

const NEGATIVE_LEXICON = [
  'fall', 'falls', 'drop', 'drops', 'slump', 'slumps', 'plunge', 'plunges', 'crash', 'tumble',
  'decline', 'declines', 'losses', 'loss', 'miss', 'misses', 'downgrade', 'downgraded', 'bearish',
  'weak', 'slowdown', 'recession', 'outflow', 'outflows', 'selloff', 'sell-off', 'rate hike',
  'hawkish', 'inflation spikes', 'inflation rises', 'tariff', 'tariffs', 'sanction', 'war',
  'conflict', 'tension', 'tensions', 'geopolitical', 'default', 'warning', 'probe', 'penalty',
  'volatile', 'volatility', 'headwind', 'pressure', 'pressures', 'drag', 'concern', 'concerns',
  'deficit widens', 'crude surges', 'oil spikes', 'rupee falls', 'rupee hits low', 'slide', 'slides',
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'amid', 'after',
  'says', 'said', 'will', 'what', 'here', 'news', 'today', 'india', 'indian', 'stock',
  'stocks', 'market', 'markets', 'share', 'shares', 'live', 'updates', 'update',
]);

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    });
}

function stripHtmlToPlainText(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(re);
  return match?.[1] ?? '';
}

function parseRssXml(xml: string, fallbackSource: string, maxItems: number): RawRssItem[] {
  const items: RawRssItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  for (const block of itemMatches) {
    if (items.length >= maxItems) break;

    let rawTitle = stripHtmlToPlainText(extractTag(block, 'title'));
    const rawLink = stripHtmlToPlainText(extractTag(block, 'link'));
    const rawDesc = stripHtmlToPlainText(extractTag(block, 'description'));
    const rawPubDate = stripHtmlToPlainText(extractTag(block, 'pubDate'));
    const rawSource = stripHtmlToPlainText(extractTag(block, 'source'));

    if (!rawTitle || !isSafeHttpUrl(rawLink)) continue;

    // Google News titles often end with " - Publisher Name"
    let source = rawSource || fallbackSource;
    const dashSplit = rawTitle.match(/^(.*)\s+-\s+([^-]{2,42})$/);
    if (dashSplit && !rawSource) {
      rawTitle = dashSplit[1].trim();
      source = dashSplit[2].trim();
    } else if (dashSplit && rawSource && dashSplit[2].trim().toLowerCase() === rawSource.toLowerCase()) {
      rawTitle = dashSplit[1].trim();
    }

    let publishedAt: string | null = null;
    if (rawPubDate) {
      const parsedDate = Date.parse(rawPubDate);
      if (!Number.isNaN(parsedDate)) {
        publishedAt = new Date(parsedDate).toISOString();
      }
    }

    const cleanSummary =
      rawDesc && rawDesc.toLowerCase() !== rawTitle.toLowerCase()
        ? rawDesc.slice(0, 280)
        : rawTitle;

    items.push({
      title: rawTitle.slice(0, 220),
      summary: cleanSummary,
      source: source.slice(0, 60),
      url: rawLink,
      publishedAt,
    });
  }

  return items;
}

function tokenizeTitle(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const tok of a) {
    if (b.has(tok)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function deduplicateItems(rawItems: RawRssItem[]): Array<RawRssItem & { duplicateCount: number }> {
  // Sort newest first so we keep the freshest headline in each duplicate cluster
  const sorted = [...rawItems].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });

  const clusters: Array<{
    item: RawRssItem;
    tokens: Set<string>;
    duplicateCount: number;
  }> = [];

  for (const item of sorted) {
    const tokens = tokenizeTitle(item.title);
    let merged = false;
    for (const cluster of clusters) {
      if (
        item.url === cluster.item.url ||
        item.title.toLowerCase() === cluster.item.title.toLowerCase() ||
        jaccardSimilarity(tokens, cluster.tokens) >= 0.58
      ) {
        cluster.duplicateCount += 1;
        // Prefer richer non-Google summary when available
        if (item.summary.length > cluster.item.summary.length + 25) {
          cluster.item.summary = item.summary;
        }
        merged = true;
        break;
      }
    }
    if (!merged) {
      clusters.push({ item, tokens, duplicateCount: 1 });
    }
  }

  return clusters.map((c) => ({ ...c.item, duplicateCount: c.duplicateCount }));
}

function categorizeArticle(text: string): MacroEventCategory {
  if (/\b(rbi|reserve bank|repo rate|mpc|federal reserve|fed|powell|fomc|ecb|boj|central bank|interest rate|treasury yield)\b/i.test(text)) {
    return 'Central Banks (RBI / Fed)';
  }
  if (/\b(brent|crude|opec|oil price|wti|petroleum|lng|natural gas|refinery)\b/i.test(text)) {
    return 'Crude Oil & Energy';
  }
  if (/\b(rupee|usd\/inr|inr|dollar index|dxy|forex|fx reserves|currency)\b/i.test(text)) {
    return 'Currency & FX (USD/INR)';
  }
  if (/\b(fii|fpi|dii|foreign investor|institutional flow|block deal|bulk deal|nifty|sensex|vix|fund flow)\b/i.test(text)) {
    return 'FII / DII & Market Flows';
  }
  if (/\b(cpi|wpi|inflation|gdp|pmi|iip|unemployment|payroll|fiscal deficit|macro|economy)\b/i.test(text)) {
    return 'Inflation & Macro Growth';
  }
  if (/\b(tariff|trade war|geopolitic|sanction|china|middle east|red sea|war|conflict|export ban|trump|us trade)\b/i.test(text)) {
    return 'Geopolitics & Trade';
  }
  return 'Corporate & Earnings';
}

function detectSectorsAndSymbols(text: string, forcedSymbol?: string): {
  affectedSectors: string[];
  relatedSymbols: string[];
} {
  const sectors = new Set<string>();
  const symbols = new Set<string>();

  if (forcedSymbol) {
    symbols.add(forcedSymbol);
    const meta = CURATED_INDIAN_STOCKS.find((s) => s.symbol === forcedSymbol);
    if (meta) sectors.add(meta.sector);
  }

  for (const matcher of STOCK_MATCHERS) {
    if (matcher.regex.test(text)) {
      symbols.add(matcher.symbol);
    }
  }

  for (const entry of SECTOR_KEYWORDS) {
    if (entry.patterns.some((p) => p.test(text))) {
      sectors.add(entry.sector);
    }
  }

  if (sectors.size === 0) {
    sectors.add('Broad Market (NIFTY 50)');
  }

  return {
    affectedSectors: Array.from(sectors).slice(0, 3),
    relatedSymbols: Array.from(symbols).slice(0, 4),
  };
}

function classifyWithLexicon(title: string, summary: string): {
  sentiment: SentimentLabel;
  score: number;
  confidence: number;
  rationale: string;
} {
  const combined = `${title} ${summary}`.toLowerCase();
  let posHits = 0;
  let negHits = 0;
  const matchedPos: string[] = [];
  const matchedNeg: string[] = [];

  for (const term of POSITIVE_LEXICON) {
    if (combined.includes(term)) {
      posHits += 1;
      if (matchedPos.length < 3) matchedPos.push(term);
    }
  }
  for (const term of NEGATIVE_LEXICON) {
    if (combined.includes(term)) {
      negHits += 1;
      if (matchedNeg.length < 3) matchedNeg.push(term);
    }
  }

  const total = posHits + negHits;
  if (total === 0) {
    return {
      sentiment: 'neutral',
      score: 0,
      confidence: 0.55,
      rationale: 'Informational market update without strong directional financial tone.',
    };
  }

  const rawScore = (posHits - negHits) / Math.max(total, 2);
  const score = Math.round(Math.max(-0.95, Math.min(0.95, rawScore)) * 100) / 100;
  const confidence = Math.round(Math.min(0.88, 0.52 + Math.abs(score) * 0.35) * 100) / 100;

  if (score >= 0.18) {
    return {
      sentiment: 'positive',
      score,
      confidence,
      rationale: `Constructive financial tone detected (${matchedPos.join(', ')}).`,
    };
  }
  if (score <= -0.18) {
    return {
      sentiment: 'negative',
      score,
      confidence,
      rationale: `Cautious or adverse tone detected (${matchedNeg.join(', ')}).`,
    };
  }
  return {
    sentiment: 'neutral',
    score,
    confidence: 0.58,
    rationale: 'Balanced positive and negative market cues in headline and summary.',
  };
}

async function fetchRssFeed(url: string, label: string, maxItems: number): Promise<RawRssItem[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StockPilotResearch/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssXml(xml, label, maxItems);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

export function clearNewsCache(): void {
  NEWS_CACHE.clear();
}

async function fetchUpstoxNewsItems(cleanSymbol: string | null): Promise<RawRssItem[]> {
  const token = process.env.NSE_LICENSED_FEED_KEY;
  if (process.env.MARKET_DATA_PROVIDER === 'demo' || !isUpstoxTokenConfigured(token)) {
    return [];
  }

  const client = new UpstoxClient(token!.trim());
  let keys: string[] = [];
  if (cleanSymbol) {
    const resolved = await client.resolveInstrumentKey(cleanSymbol);
    if (resolved && !resolved.isIndex) {
      keys = [resolved.instrumentKey];
    }
  } else {
    keys = DEFAULT_DASHBOARD_WATCH_SYMBOLS.map((sym) => {
      const meta = CURATED_INDIAN_STOCKS.find((s) => s.symbol === sym);
      return meta?.isin ? `NSE_EQ|${meta.isin}` : '';
    }).filter(Boolean);
  }

  if (keys.length === 0) return [];
  const entries = await client.getInstrumentNews(keys);
  return entries
    .filter((e) => isSafeHttpUrl(e.articleUrl))
    .map((e) => ({
      title: stripHtmlToPlainText(e.headline).slice(0, 240),
      summary: stripHtmlToPlainText(e.summary).slice(0, 420),
      source: 'Upstox Market News',
      url: e.articleUrl,
      publishedAt: e.publishedAt,
    }));
}

export async function getFinancialNewsSentiment(options?: {
  symbol?: string;
  forceRefresh?: boolean;
}): Promise<NewsFeedResponse> {
  const cleanSymbol = options?.symbol ? options.symbol.trim().toUpperCase() : null;
  const cacheKey = cleanSymbol ? `news:${cleanSymbol}` : 'news:ALL';

  return NEWS_CACHE.getOrLoad(
    cacheKey,
    async () => {

  let feedSpecs = [...STATIC_RSS_FEEDS];
  if (cleanSymbol) {
    const meta = CURATED_INDIAN_STOCKS.find((s) => s.symbol === cleanSymbol);
    const shortName = meta?.shortSymbol || cleanSymbol.replace(/\.(NS|BO)$/i, '');
    const companyQuery = meta ? `"${meta.companyName.replace(/ Limited$/i, '')}" OR ${shortName}` : shortName;
    const stockFeedUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${companyQuery} NSE OR stock India`)}&hl=en-IN&gl=IN&ceid=IN:en`;
    feedSpecs = [
      { label: `Google News (${shortName})`, url: stockFeedUrl, maxItems: 18 },
      STATIC_RSS_FEEDS[0],
      STATIC_RSS_FEEDS[1],
    ];
  }

  const [settled, upstoxItems] = await Promise.all([
    Promise.all(feedSpecs.map((f) => fetchRssFeed(f.url, f.label, f.maxItems))),
    fetchUpstoxNewsItems(cleanSymbol).catch(() => []),
  ]);

  const sourcesUsed: string[] = [];
  const rawItems: RawRssItem[] = [];
  if (upstoxItems.length > 0) {
    sourcesUsed.push('Upstox Market News v2');
    rawItems.push(...upstoxItems);
  }
  settled.forEach((items, idx) => {
    if (items.length > 0) {
      sourcesUsed.push(feedSpecs[idx].label);
      rawItems.push(...items);
    }
  });

  const deduplicated = deduplicateItems(rawItems);
  const workingSet = cleanSymbol
    ? deduplicated
        .filter((item, idx) => {
          if (idx < 14) return true;
          const shortSym = cleanSymbol.replace(/\.(NS|BO)$/i, '');
          return `${item.title} ${item.summary}`.toUpperCase().includes(shortSym);
        })
        .slice(0, 24)
    : deduplicated.slice(0, 28);

  // Primary NLP Sentiment Classifier: Server-side Gemini 4 Hydrogen (FinBERT-compatible structured schema)
  let classifierEngine = 'Financial Lexicon Classifier (FinBERT-Compatible Schema)';
  let classifierNotice =
    'Classified via deterministic Loughran-McDonald financial lexicon. Configure GEMINI_API_KEY (Node) or ProsusAI/finbert (Python FastAPI) for neural transformer scoring.';

  const geminiInput = workingSet.map((item, idx) => ({
    index: idx,
    title: item.title,
    summary: item.summary,
    source: item.source,
  }));

  const geminiResults = isGeminiConfigured()
    ? await classifyFinancialHeadlinesWithGemini(geminiInput)
    : null;

  const geminiMap = new Map<number, { sentiment: SentimentLabel; score: number; confidence: number; rationale: string }>();
  if (geminiResults && geminiResults.items.length > 0) {
    for (const r of geminiResults.items) {
      if (typeof r.index === 'number') {
        const clampedScore = Math.round(Math.max(-1, Math.min(1, Number(r.score) || 0)) * 100) / 100;
        const clampedConf = Math.round(Math.max(0.25, Math.min(0.99, Number(r.confidence) || 0.7)) * 100) / 100;
        geminiMap.set(r.index, {
          sentiment: r.sentiment === 'positive' || r.sentiment === 'negative' ? r.sentiment : 'neutral',
          score: clampedScore,
          confidence: clampedConf,
          rationale: (r.rationale || '').trim() || 'Classified by Gemini financial NLP model.',
        });
      }
    }
    if (geminiMap.size > 0) {
      classifierEngine = `${geminiResults.modelUsed} (Structured Financial NLP · FinBERT Schema)`;
      classifierNotice =
        `Live headlines deduplicated server-side and classified using ${geminiResults.modelUsed} structured financial sentiment scoring (compatible with ProsusAI/finbert in the Python FastAPI engine).`;
    }
  }

  const articles: NewsArticle[] = workingSet.map((item, idx) => {
    const combinedText = `${item.title} ${item.summary}`;
    const category = categorizeArticle(combinedText);
    const { affectedSectors, relatedSymbols } = detectSectorsAndSymbols(combinedText, cleanSymbol ?? undefined);
    const scored = geminiMap.get(idx) ?? classifyWithLexicon(item.title, item.summary);

    const id = crypto
      .createHash('sha1')
      .update(`${item.url}|${item.title}`)
      .digest('hex')
      .slice(0, 12);

    return {
      id,
      title: item.title,
      summary: item.summary,
      source: item.source,
      url: item.url,
      publishedAt: item.publishedAt,
      category,
      sentiment: scored.sentiment,
      sentimentScore: scored.score,
      confidence: scored.confidence,
      affectedSectors,
      relatedSymbols,
      duplicateCount: item.duplicateCount,
      sentimentRationale: scored.rationale,
    };
  });

  // Aggregate time-decayed & dispersion statistics + sector sentiment breakdown
  let positiveCount = 0;
  let neutralCount = 0;
  let negativeCount = 0;
  let weightedSum = 0;
  let totalWeight = 0;
  let postCloseCount = 0;
  const rawScores: number[] = [];
  const nowMs = Date.now();

  const sectorStats = new Map<
    string,
    { count: number; pos: number; neu: number; neg: number; weightedSum: number; weightSum: number }
  >();

  for (const art of articles) {
    if (art.sentiment === 'positive') positiveCount += 1;
    else if (art.sentiment === 'negative') negativeCount += 1;
    else neutralCount += 1;
    rawScores.push(art.sentimentScore);

    let ageHours = 24;
    if (art.publishedAt) {
      const ts = Date.parse(art.publishedAt);
      if (Number.isFinite(ts)) {
        ageHours = Math.max(0, (nowMs - ts) / 3_600_000);
        // Check NSE close 15:30 IST (= 10:00 UTC)
        const d = new Date(ts);
        if (d.getUTCHours() > 10 || (d.getUTCHours() === 10 && d.getUTCMinutes() >= 0)) {
          postCloseCount += 1;
        }
      }
    }
    const w =
      Math.exp(-ageHours / 48) *
      (1 + Math.log1p(Math.max(0, art.duplicateCount - 1))) *
      Math.max(0.25, art.confidence);
    weightedSum += art.sentimentScore * w;
    totalWeight += w;

    for (const sec of art.affectedSectors) {
      const cur = sectorStats.get(sec) ?? { count: 0, pos: 0, neu: 0, neg: 0, weightedSum: 0, weightSum: 0 };
      cur.count += 1;
      if (art.sentiment === 'positive') cur.pos += 1;
      else if (art.sentiment === 'negative') cur.neg += 1;
      else cur.neu += 1;
      cur.weightedSum += art.sentimentScore * w;
      cur.weightSum += w;
      sectorStats.set(sec, cur);
    }
  }

  const netSentimentScore =
    totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) / 100 : 0;
  const overallBias: SentimentLabel =
    netSentimentScore >= 0.12 ? 'positive' : netSentimentScore <= -0.12 ? 'negative' : 'neutral';

  // 4-moment dispersion stats (Mean, StdDev, Skewness, Disagreement dispersion)
  let statMean = 0;
  let statStd = 0;
  let statSkew = 0;
  let statDispersion = 0;
  if (rawScores.length > 0) {
    statMean = rawScores.reduce((a, b) => a + b, 0) / rawScores.length;
    const variance =
      rawScores.reduce((acc, s) => acc + (s - statMean) ** 2, 0) / Math.max(1, rawScores.length);
    statStd = Math.sqrt(variance);
    if (statStd > 1e-6 && rawScores.length >= 3) {
      statSkew =
        rawScores.reduce((acc, s) => acc + ((s - statMean) / statStd) ** 3, 0) / rawScores.length;
    }
    const sortedScores = [...rawScores].sort((a, b) => a - b);
    const q75 = sortedScores[Math.floor(0.75 * (sortedScores.length - 1))];
    const q25 = sortedScores[Math.floor(0.25 * (sortedScores.length - 1))];
    statDispersion = q75 - q25;
  }

  const sectorSentiment: SectorSentimentBreakdown[] = Array.from(sectorStats.entries())
    .map(([sector, st]) => {
      const avgScore =
        st.weightSum > 0 ? Math.round((st.weightedSum / st.weightSum) * 100) / 100 : 0;
      const bias: SentimentLabel =
        avgScore >= 0.12 ? 'positive' : avgScore <= -0.12 ? 'negative' : 'neutral';
      return {
        sector,
        articleCount: st.count,
        positiveCount: st.pos,
        neutralCount: st.neu,
        negativeCount: st.neg,
        avgScore,
        bias,
      };
    })
    .sort((a, b) => b.articleCount - a.articleCount);

  const response: NewsFeedResponse = {
    articles,
    totalFetched: rawItems.length,
    deduplicatedCount: articles.length,
    summary: {
      positiveCount,
      neutralCount,
      negativeCount,
      netSentimentScore,
      overallBias,
      sentimentStats: {
        mean: Math.round(statMean * 1000) / 1000,
        stdDev: Math.round(statStd * 1000) / 1000,
        skewness: Math.round(statSkew * 1000) / 1000,
        dispersion: Math.round(statDispersion * 1000) / 1000,
        postCloseCount,
      },
    },
    sectorSentiment,
    classifierEngine,
    classifierNotice,
    querySymbol: cleanSymbol,
    sourcesUsed,
    fetchedAt: new Date().toISOString(),
  };

  return response;
    },
    { forceRefresh: options?.forceRefresh }
  );
}
