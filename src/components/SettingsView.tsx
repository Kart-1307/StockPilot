import { CheckCircle2, RefreshCw, Server, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type { SystemHealthResponse, Timeframe } from '../types/market';
import { formatTimestampIST } from '../utils/formatters';
import { useToast } from './ToastContext';

interface SettingsViewProps {
  defaultExchange: 'ALL' | 'NSE' | 'BSE';
  onDefaultExchangeChange: (ex: 'ALL' | 'NSE' | 'BSE') => void;
  defaultTimeframe: Timeframe;
  onDefaultTimeframeChange: (tf: Timeframe) => void;
  onCacheCleared: () => void;
}

const TIMEFRAME_OPTIONS: Timeframe[] = ['1M', '3M', '6M', '1Y', '5Y'];

export function SettingsView({
  defaultExchange,
  onDefaultExchangeChange,
  defaultTimeframe,
  onDefaultTimeframeChange,
  onCacheCleared,
}: SettingsViewProps) {
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const { pushToast } = useToast();

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getHealth();
      setHealth(data);
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleClearCache = async () => {
    setClearing(true);
    setConfirmClear(false);
    setStatusMessage(null);
    try {
      await api.clearCache();
      setStatusMessage('Server market data cache cleared. Next request will fetch fresh quotes.');
      pushToast({ message: 'Server market cache cleared.', tone: 'success' });
      onCacheCleared();
      await loadHealth();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to clear cache.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="border-b border-slate-800/80 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
          Workspace &amp; Provider Settings
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure local explorer defaults, inspect backend data provider connectivity, and manage server caching.
        </p>
      </div>

      {/* Workspace Preferences */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-6 space-y-5">
        <h2 className="text-sm font-semibold text-slate-100">Explorer Preferences</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Default Exchange Filter
            </label>
            <div className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80">
              {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => onDefaultExchangeChange(ex)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                    defaultExchange === ex
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ex === 'ALL' ? 'All (NSE + BSE)' : ex}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Default Candlestick Timeframe
            </label>
            <div className="flex items-center gap-1 bg-[#090E1A] p-1 rounded-md border border-slate-800/80">
              {TIMEFRAME_OPTIONS.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onDefaultTimeframeChange(tf)}
                  className={`flex-1 py-1.5 text-xs font-mono rounded transition-colors ${
                    defaultTimeframe === tf
                      ? 'bg-sky-500/20 text-sky-300 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Backend & Market Data Provider Diagnostics */}
      <section className="bg-[#0D1526] border border-slate-800/90 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Backend Provider &amp; Cache Configuration
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadHealth()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#090E1A] border border-slate-800 hover:border-slate-700 text-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
            {confirmClear ? (
              <div className="inline-flex items-center gap-1.5 bg-amber-950/40 border border-amber-500/40 rounded-md px-2.5 py-1 text-xs">
                <span className="text-amber-200">Confirm clear?</span>
                <button
                  type="button"
                  onClick={() => void handleClearCache()}
                  disabled={clearing}
                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium"
                >
                  Yes, Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                disabled={clearing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Market Cache
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-md px-3.5 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        <dl className="divide-y divide-slate-800/70 text-xs">
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-slate-400">Active Deployment Stage</dt>
            <dd className="text-slate-100 font-medium">{health?.stage ?? 'Loading...'}</dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-slate-400">Market Data Provider</dt>
            <dd className="text-slate-100 font-mono">{health?.activeProvider ?? '—'}</dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-slate-400">API Gateway Mode</dt>
            <dd className="text-slate-200 font-mono">
              {health?.backendMode === 'fastapi-proxy'
                ? 'FastAPI Proxy (BACKEND_URL)'
                : 'Integrated TypeScript Gateway (Python FastAPI also available in /backend)'}
            </dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-slate-400">Server Cache Entries / TTL</dt>
            <dd className="text-slate-200 font-mono tabular-nums">
              {health ? `${health.cachedEntries} cached keys · ${health.cacheTtlSeconds}s TTL` : '—'}
            </dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-slate-400">Last Health Check</dt>
            <dd className="text-slate-400 font-mono tabular-nums">
              {formatTimestampIST(health?.timestamp)}
            </dd>
          </div>
        </dl>

        <div className="pt-4 border-t border-slate-800/80 text-xs text-slate-400 leading-relaxed">
          <div className="font-medium text-slate-200 mb-1">Environment &amp; Credentials Boundary</div>
          All external API credentials (such as <code className="font-mono text-slate-300">GEMINI_API_KEY</code> for Stage 4 explanations, <code className="font-mono text-slate-300">DATABASE_URL</code> for PostgreSQL/Supabase, or licensed NSE/BSE market-feed keys) are managed exclusively via server-side environment variables and are never entered or exposed in the browser UI.
        </div>
      </section>
    </div>
  );
}
