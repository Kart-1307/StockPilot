import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | null = null;

export function isGeminiConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = key;
  }
  return cachedClient;
}

function extractReadableGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return 'Gemini AI is temporarily experiencing high demand (503). Please retry in a few seconds.';
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini API quota limit reached (429). Please retry shortly or verify quota in Settings > Secrets.';
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return 'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.';
  }
  return raw.slice(0, 220);
}

async function generateJsonWithResilience<T>(
  ai: GoogleGenAI,
  params: {
    contents: string;
    systemInstruction: string;
    responseSchema: Record<string, unknown>;
  }
): Promise<{ data: T; modelUsed: string }> {
  const attempts: Array<{ model: string; useThinking: boolean }> = [
    { model: DEFAULT_GEMINI_MODEL, useThinking: true },
    { model: FALLBACK_GEMINI_MODEL, useThinking: false },
  ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          ...(attempt.useThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
        },
      });
      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error(`Model ${attempt.model} returned an empty response.`);
      }
      return { data: JSON.parse(rawText) as T, modelUsed: attempt.model };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransient && i === 0) {
        // Still allow fallback only for transient overload; rethrow hard errors
        throw new Error(extractReadableGeminiError(err));
      }
      if (i < attempts.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 650));
      }
    }
  }

  throw new Error(extractReadableGeminiError(lastErr));
}

export interface StructuredSentimentItem {
  index: number;
  sentiment: 'positive' | 'neutral' | 'negative';
  score: number;
  confidence: number;
  rationale: string;
}

/**
 * Classifies a batch of financial headlines using Gemini with strict JSON schema output.
 * Designed as a pluggable provider inside StockPilot AI's model-independent NLP layer
 * (compatible with ProsusAI/finbert output schema in the Python FastAPI service).
 */
export async function classifyFinancialHeadlinesWithGemini(
  items: Array<{ index: number; title: string; summary: string; source: string }>
): Promise<{ items: StructuredSentimentItem[]; modelUsed: string } | null> {
  const ai = getGeminiClient();
  if (!ai || items.length === 0) return null;

  const compactInput = items.map((item) => ({
    index: item.index,
    title: item.title.slice(0, 220),
    summary: item.summary.slice(0, 240),
    source: item.source,
  }));

  try {
    const { data, modelUsed } = await generateJsonWithResilience<StructuredSentimentItem[]>(ai, {
      contents: `Classify the Indian equity market financial sentiment of each news item below. Evaluate strictly from an investor/fundamental/macro perspective for NSE/BSE equities. Return one entry per index.\n\nITEMS:\n${JSON.stringify(compactInput)}`,
      systemInstruction:
        'You are an institutional Indian equity and macroeconomic financial sentiment classifier (FinBERT-compatible output). Classify each item strictly as positive, neutral, or negative with a calibrated score between -1.0 and 1.0, confidence between 0.35 and 0.98, and a concise 1-sentence factual rationale grounded only in the headline/summary. Never invent numbers or events.',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            index: { type: Type.INTEGER },
            sentiment: {
              type: Type.STRING,
              enum: ['positive', 'neutral', 'negative'],
            },
            score: { type: Type.NUMBER },
            confidence: { type: Type.NUMBER },
            rationale: { type: Type.STRING },
          },
          required: ['index', 'sentiment', 'score', 'confidence', 'rationale'],
        },
      },
    });

    if (!Array.isArray(data)) return null;
    return { items: data, modelUsed };
  } catch (err) {
    console.warn(
      '[AI Service] Gemini batch sentiment classification unavailable:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

export interface GeneratedMacroBrief {
  modelUsed: string;
  executiveSummary: string;
  keyTakeaways: string[];
  sectorsToWatch: Array<{
    sector: string;
    stance: 'tailwind' | 'headwind' | 'mixed';
    reason: string;
  }>;
  riskWatchlist: string[];
}

export async function generateMacroIntelligenceBrief(context: {
  asOf: string;
  macroIndicators: Array<{ name: string; value: string; changePercent: number | null; regime: string }>;
  topEvents: Array<{ headline: string; category: string; indiaImpact: string; sectors: string[] }>;
  sectorImpacts: Array<{ sector: string; impact: string; netScore: number; drivers: string[] }>;
}): Promise<GeneratedMacroBrief> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const { data, modelUsed } = await generateJsonWithResilience<Omit<GeneratedMacroBrief, 'modelUsed'>>(
    ai,
    {
      contents: `Synthesize an institutional, evidence-grounded Indian equity market macro brief based ONLY on the live delayed indicators, active macro events, and sector impact scores provided below. Do NOT fabricate prices, targets, or buy/sell trade advice. Explicitly reference the observed numbers and headlines.\n\nLIVE DATA SNAPSHOT:\n${JSON.stringify(context)}`,
      systemInstruction:
        'You are StockPilot AI, an educational Indian stock market research intelligence engine. Produce concise, objective, institutional macroeconomic briefs grounded exclusively in the supplied live indicators and news headlines. Never invent data or issue trade execution advice.',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: {
            type: Type.STRING,
            description:
              '2-3 sentence objective summary of how current global macro indicators and news affect Indian equities.',
          },
          keyTakeaways: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              '3 to 4 crisp evidence-backed bullet takeaways referencing observed indicator moves or headlines.',
          },
          sectorsToWatch: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sector: { type: Type.STRING },
                stance: { type: Type.STRING, enum: ['tailwind', 'headwind', 'mixed'] },
                reason: { type: Type.STRING },
              },
              required: ['sector', 'stance', 'reason'],
            },
            description: 'Top 4 Indian equity sectors most affected right now.',
          },
          riskWatchlist: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 3 key macroeconomic or data risks to monitor.',
          },
        },
        required: ['executiveSummary', 'keyTakeaways', 'sectorsToWatch', 'riskWatchlist'],
      },
    }
  );

  return {
    modelUsed,
    ...data,
  };
}

export interface GeneratedAdvisorNarrative {
  modelUsed: string;
  executiveVerdict: string;
  bullCase: string[];
  bearCase: string[];
  macroAndSentimentSynthesis: string;
  horizonActionPlan: string;
  keyRisksAndInvalidation: string[];
}

export async function generateAdvisorNarrative(context: {
  symbol: string;
  companyName: string;
  sector: string;
  horizon: 'long_term' | 'swing';
  signal: string;
  compositeScore: number;
  confidencePct: number;
  price: number | null;
  asOfDate: string | null;
  pillars: Array<{ label: string; weightPct: number; score: number | null; summary: string }>;
  mlSummary: string;
  supportingEvidence: string[];
  riskFactors: string[];
  swingSetup: unknown;
}): Promise<GeneratedAdvisorNarrative> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const { data, modelUsed } = await generateJsonWithResilience<
    Omit<GeneratedAdvisorNarrative, 'modelUsed'>
  >(ai, {
    contents: `Generate an explainable institutional research report for ${context.companyName} (${context.symbol}) strictly grounded in the quantitative, fundamental, macro, news sentiment, and walk-forward ML JSON below. NEVER invent prices, ratios, or news events that are not present in this data. Clearly explain WHY the engine issued ${context.signal} (${context.compositeScore}/100, ${context.confidencePct}% confidence) for the ${context.horizon === 'long_term' ? 'Long-Term (1M–6M)' : 'Swing Trading (1D–10D)'} horizon.\n\nVERIFIED ANALYTICS PAYLOAD:\n${JSON.stringify(context)}`,
    systemInstruction:
      'You are StockPilot AI, an explainable Indian equity research analyst. Translate structured backend analytics into clear, balanced, institutional English. Never fabricate numbers, never claim guaranteed returns, and explicitly remind users this is educational research, not broker trade execution.',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        executiveVerdict: {
          type: Type.STRING,
          description: '2-3 sentence evidence-backed explanation of the current rating and score.',
        },
        bullCase: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 4 concise positive evidence points citing exact supplied metrics.',
        },
        bearCase: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 4 concise risk or headwind points citing exact supplied metrics.',
        },
        macroAndSentimentSynthesis: {
          type: Type.STRING,
          description: '2 sentences linking sector macro exposure and financial news sentiment to this stock.',
        },
        horizonActionPlan: {
          type: Type.STRING,
          description: 'Objective research framing for the chosen horizon (long-term monitoring checkpoints or swing ATR/risk parameters if present).',
        },
        keyRisksAndInvalidation: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 3 concrete invalidation triggers.',
        },
      },
      required: [
        'executiveVerdict',
        'bullCase',
        'bearCase',
        'macroAndSentimentSynthesis',
        'horizonActionPlan',
        'keyRisksAndInvalidation',
      ],
    },
  });

  return {
    modelUsed,
    ...data,
  };
}

export async function answerStockResearchQuestion(context: {
  symbol: string;
  companyName: string;
  horizon: 'long_term' | 'swing';
  question: string;
  reportSnapshot: unknown;
}): Promise<{ modelUsed: string; answer: string; evidenceCitations: string[] }> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const { data, modelUsed } = await generateJsonWithResilience<{
    answer: string;
    evidenceCitations: string[];
  }>(ai, {
    contents: `Answer the user's research question about ${context.companyName} (${context.symbol}) using ONLY the verified analytics snapshot below. If the question asks for information not present in the snapshot (such as live order-book depth or future guaranteed prices), explicitly state that it is not available in the verified dataset.\n\nUSER QUESTION:\n${context.question.slice(0, 400)}\n\nVERIFIED ANALYTICS SNAPSHOT:\n${JSON.stringify(context.reportSnapshot)}`,
    systemInstruction:
      'You are StockPilot AI Research Assistant. Answer concisely (3-5 sentences) strictly grounded in the provided verified metrics, walk-forward ML diagnostics, macro regime, and news sentiment. Include 2-4 exact metric citations. Never give guaranteed profit promises or broker execution advice.',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: { type: Type.STRING },
        evidenceCitations: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['answer', 'evidenceCitations'],
    },
  });

  return {
    modelUsed,
    answer: data.answer,
    evidenceCitations: data.evidenceCitations,
  };
}

export interface GeneratedExcelBriefing {
  modelUsed: string;
  headline: string;
  executiveSummary: string;
  keyBuyDrivers: string[];
  keyRisksAndCaveats: string[];
  actionableChecklist: string[];
  dataGapsNoted: string[];
}

export async function generateExcelStockBriefing(context: {
  mode: 'single_stock' | 'top_picks';
  fileName: string;
  preset: 'long_term' | 'swing';
  weights: Record<string, number>;
  payload: unknown;
}): Promise<GeneratedExcelBriefing> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const modePrompt =
    context.mode === 'single_stock'
      ? 'Explain ONLY the verified calculated results for this single uploaded stock. Do NOT alter, recalculate, or override its deterministic Composite Score, Evidence Quality Score, Tier Gate, or Buy/Hold/Sell/No Signal verdict.'
      : 'Synthesize a concise research explanation comparing the verified Top Buy candidates from the uploaded broker Excel sheet. Do NOT recalculate, alter, or override any numerical score, Evidence Quality Score, or recommendation verdict.';

  const { data, modelUsed } = await generateJsonWithResilience<
    Omit<GeneratedExcelBriefing, 'modelUsed'>
  >(ai, {
    contents: `${modePrompt} NEVER invent live prices, news events, or ratios not present in the JSON below. Remember: Evidence Quality Score reflects data completeness, independence, freshness, consistency, and agreement — NEVER describe it as a probability of future price appreciation. Call out any unverified timestamps, consistency warnings, tier gates, or missing columns under dataGapsNoted.\n\nSTRATEGY PRESET: ${context.preset}\nACTIVE WEIGHTS: ${JSON.stringify(context.weights)}\nSOURCE FILE: ${context.fileName}\n\nVERIFIED CALCULATED ANALYTICS:\n${JSON.stringify(context.payload)}`,
    systemInstruction:
      'You are StockPilot AI, an explainable Indian equity research narrator. You are STRICTLY restricted to explaining verified calculated results produced by the deterministic backend engine. You must NEVER generate new numerical scores, modify the recommendation tier, contradict tier risk gates, treat Evidence Quality as price-gain probability, or fabricate external market facts. Frame all insights as personal research and education.',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        headline: {
          type: Type.STRING,
          description: 'Crisp 8-14 word institutional takeaway headline.',
        },
        executiveSummary: {
          type: Type.STRING,
          description: '2-3 sentence evidence-backed explanation citing exact uploaded Excel figures.',
        },
        keyBuyDrivers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '3 to 4 concrete positive points citing exact Excel metrics.',
        },
        keyRisksAndCaveats: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 4 risk factors or weaknesses observed in the uploaded sheet.',
        },
        actionableChecklist: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 3 objective research verification steps before making any personal decision.',
        },
        dataGapsNoted: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '1 to 3 notable missing broker columns (from the 39 supported parameters) if coverage < 100%, or a confirmation that core pillars were well covered.',
        },
      },
      required: [
        'headline',
        'executiveSummary',
        'keyBuyDrivers',
        'keyRisksAndCaveats',
        'actionableChecklist',
        'dataGapsNoted',
      ],
    },
  });

  return {
    modelUsed,
    ...data,
  };
}

