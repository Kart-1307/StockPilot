import { HelpCircle, Menu, RefreshCw, Search } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NAV_ITEMS, Sidebar, type NavSectionId } from './components/Sidebar';
import type { ExplorerTab } from './components/StockExplorerView';
import { ToastProvider, useToast } from './components/ToastContext';
import { HelpShortcutsModal } from './components/UsabilityPrimitives';
import { api } from './services/api';
import type { AdvisoryHorizon, ScreenerResponse } from './types/advisor';
import type { DashboardSignalsResponse } from './types/analysis';
import type { GlobalEventsResponse, NewsFeedResponse } from './types/intelligence';
import type {
  GlobalMarketsResponse,
  IndianMarketsResponse,
  SearchResultItem,
  StockSnapshot,
  Timeframe,
} from './types/market';

const AIScreenerView = lazy(() =>
  import('./components/AIScreenerView').then((m) => ({ default: m.AIScreenerView }))
);
const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const ExcelAnalyzerView = lazy(() =>
  import('./components/ExcelAnalyzerView').then((m) => ({ default: m.ExcelAnalyzerView }))
);
const GlobalIntelligenceView = lazy(() =>
  import('./components/GlobalIntelligenceView').then((m) => ({ default: m.GlobalIntelligenceView }))
);
const LongTermAdvisorView = lazy(() =>
  import('./components/LongTermAdvisorView').then((m) => ({ default: m.LongTermAdvisorView }))
);
const ModelPerformanceView = lazy(() =>
  import('./components/ModelPerformanceView').then((m) => ({ default: m.ModelPerformanceView }))
);
const NewsSentimentView = lazy(() =>
  import('./components/NewsSentimentView').then((m) => ({ default: m.NewsSentimentView }))
);
const RecommendationHistoryView = lazy(() =>
  import('./components/RecommendationHistoryView').then((m) => ({
    default: m.RecommendationHistoryView,
  }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const StockComparisonView = lazy(() =>
  import('./components/StockComparisonView').then((m) => ({ default: m.StockComparisonView }))
);
const StockExplorerView = lazy(() =>
  import('./components/StockExplorerView').then((m) => ({ default: m.StockExplorerView }))
);
const SwingTradingAdvisorView = lazy(() =>
  import('./components/SwingTradingAdvisorView').then((m) => ({
    default: m.SwingTradingAdvisorView,
  }))
);

const DEFAULT_WATCHLIST = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'];
const VALID_SECTIONS = new Set<NavSectionId>(NAV_ITEMS.map((item) => item.id));
const VALID_EXPLORER_TABS = new Set<ExplorerTab>(['overview', 'technical', 'fundamental']);
const SAFE_SYMBOL_REGEX = /^[A-Za-z0-9^.=_\-&]{1,24}$/;

function parseRouteStateFromUrl(): {
  section: NavSectionId;
  symbol: string;
  tab: ExplorerTab;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawView = params.get('view') as NavSectionId | null;
    const rawSymbol = (params.get('symbol') || '').trim().toUpperCase();
    const rawTab = params.get('tab') as ExplorerTab | null;

    return {
      section: rawView && VALID_SECTIONS.has(rawView) ? rawView : 'dashboard',
      symbol: rawSymbol && SAFE_SYMBOL_REGEX.test(rawSymbol) ? rawSymbol : 'RELIANCE.NS',
      tab: rawTab && VALID_EXPLORER_TABS.has(rawTab) ? rawTab : 'overview',
    };
  } catch {
    return { section: 'dashboard', symbol: 'RELIANCE.NS', tab: 'overview' };
  }
}

function ModuleLoadingFallback() {
  return (
    <div className="rounded-lg border border-slate-800/80 bg-[#0D1526] p-8 text-center text-xs text-slate-400">
      Loading workspace module...
    </div>
  );
}

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  return (
    <ToastProvider>
      <AppWorkspace />
    </ToastProvider>
  );
}

function AppWorkspace() {
  const { pushToast, announce } = useToast();
  const initialRoute = useRef(parseRouteStateFromUrl());
  const [activeSection, setActiveSection] = useState<NavSectionId>(initialRoute.current.section);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const [selectedSymbol, setSelectedSymbol] = useState<string>(initialRoute.current.symbol);
  const [explorerTab, setExplorerTab] = useState<ExplorerTab>(initialRoute.current.tab);
  const isPopStateRef = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteStateFromUrl();
      isPopStateRef.current = true;
      setActiveSection(next.section);
      setSelectedSymbol(next.symbol);
      setExplorerTab(next.tab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }
    try {
      const params = new URLSearchParams();
      if (activeSection !== 'dashboard') {
        params.set('view', activeSection);
      }
      if (
        activeSection === 'explorer' ||
        activeSection === 'long-term' ||
        activeSection === 'swing-trading' ||
        activeSection === 'model-performance'
      ) {
        params.set('symbol', selectedSymbol);
      }
      if (activeSection === 'explorer' && explorerTab !== 'overview') {
        params.set('tab', explorerTab);
      }
      const nextSearch = params.toString();
      const targetUrl = nextSearch ? `?${nextSearch}` : window.location.pathname;
      const currentSearch = window.location.search.replace(/^\?/, '');
      if (currentSearch !== nextSearch) {
        window.history.pushState(null, '', targetUrl);
      }
    } catch {
      // ignore history errors in sandboxed iframes
    }
  }, [activeSection, selectedSymbol, explorerTab]);
  const [defaultExchange, setDefaultExchange] = useState<'ALL' | 'NSE' | 'BSE'>(() =>
    loadStoredJson<'ALL' | 'NSE' | 'BSE'>('stockpilot_exchange', 'ALL')
  );
  const [defaultTimeframe, setDefaultTimeframe] = useState<Timeframe>(() =>
    loadStoredJson<Timeframe>('stockpilot_timeframe', '6M')
  );
  const [watchlist, setWatchlist] = useState<string[]>(() =>
    loadStoredJson<string[]>('stockpilot_watchlist', DEFAULT_WATCHLIST)
  );

  // Dashboard, Global, Stage 3 & Stage 4 Intelligence state
  const [indianMarkets, setIndianMarkets] = useState<IndianMarketsResponse | null>(null);
  const [globalMarkets, setGlobalMarkets] = useState<GlobalMarketsResponse | null>(null);
  const [trackedStocks, setTrackedStocks] = useState<StockSnapshot[]>([]);
  const [dashboardSignals, setDashboardSignals] = useState<DashboardSignalsResponse | null>(null);
  const [globalEvents, setGlobalEvents] = useState<GlobalEventsResponse | null>(null);
  const [newsFeed, setNewsFeed] = useState<NewsFeedResponse | null>(null);
  const [screenerLongTerm, setScreenerLongTerm] = useState<ScreenerResponse | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketError, setMarketError] = useState<string | null>(null);

  // Header quick-search state & keyboard navigation
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState<SearchResultItem[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickActiveIdx, setQuickActiveIdx] = useState(-1);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Global keyboard shortcuts: "/" or Ctrl+K to jump to stock search
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const inInput = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setQuickOpen(true);
      } else if (!inInput && e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setQuickOpen(true);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('stockpilot_exchange', JSON.stringify(defaultExchange));
    } catch {
      // ignore storage errors
    }
  }, [defaultExchange]);

  useEffect(() => {
    try {
      window.localStorage.setItem('stockpilot_timeframe', JSON.stringify(defaultTimeframe));
    } catch {
      // ignore storage errors
    }
  }, [defaultTimeframe]);

  useEffect(() => {
    try {
      window.localStorage.setItem('stockpilot_watchlist', JSON.stringify(watchlist));
    } catch {
      // ignore storage errors
    }
  }, [watchlist]);

  const fetchMarketData = useCallback(async (forceRefresh = false) => {
    setMarketLoading(true);
    setMarketError(null);
    try {
      const [indRes, globRes, stocksRes, signalsRes, eventsRes, newsRes, screenerRes] =
        await Promise.allSettled([
          api.getIndianMarkets(forceRefresh),
          api.getGlobalIndicators(forceRefresh),
          api.listStocks({ exchange: 'ALL', quotes: true }),
          api.getDashboardSignals(forceRefresh),
          api.getGlobalEvents(forceRefresh),
          api.getNewsSentiment({ refresh: forceRefresh }),
          api.getRecommendations({ horizon: 'long_term', refresh: forceRefresh }),
        ]);

      if (indRes.status === 'fulfilled') setIndianMarkets(indRes.value);
      if (globRes.status === 'fulfilled') setGlobalMarkets(globRes.value);
      if (stocksRes.status === 'fulfilled') setTrackedStocks(stocksRes.value.items);
      if (signalsRes.status === 'fulfilled') setDashboardSignals(signalsRes.value);
      if (eventsRes.status === 'fulfilled') setGlobalEvents(eventsRes.value);
      if (newsRes.status === 'fulfilled') setNewsFeed(newsRes.value);
      if (screenerRes.status === 'fulfilled') setScreenerLongTerm(screenerRes.value);

      if (indRes.status === 'rejected' && globRes.status === 'rejected') {
        const reason =
          indRes.reason instanceof Error
            ? indRes.reason.message
            : 'Unable to reach StockPilot AI market data API.';
        setMarketError(reason);
      } else if (forceRefresh) {
        pushToast({ message: 'Market intelligence feeds refreshed.', tone: 'success' });
      }
    } finally {
      setMarketLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void fetchMarketData(false);
  }, [fetchMarketData]);

  // Quick search dropdown in top bar
  useEffect(() => {
    if (!quickOpen) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchStocks(quickQuery, 'ALL');
        if (!cancelled) {
          setQuickResults(res.results.slice(0, 8));
          setQuickActiveIdx(-1);
        }
      } catch {
        if (!cancelled) setQuickResults([]);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quickQuery, quickOpen]);

  // Close quick search on outside click
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setQuickOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const handleOpenStock = useCallback((symbol: string, tab: ExplorerTab = 'overview') => {
    setSelectedSymbol(symbol);
    setExplorerTab(tab);
    setActiveSection('explorer');
    setQuickOpen(false);
    setQuickQuery('');
    setQuickActiveIdx(-1);
    announce(`Opened ${symbol} in Stock Explorer`);
  }, [announce]);

  const handleOpenAdvisor = useCallback((symbol: string, horizon: AdvisoryHorizon) => {
    setSelectedSymbol(symbol);
    setActiveSection(horizon === 'swing' ? 'swing-trading' : 'long-term');
    setQuickOpen(false);
    setQuickQuery('');
  }, []);

  const handleToggleWatchlist = useCallback((symbol: string) => {
    setWatchlist((prev) => {
      const exists = prev.includes(symbol);
      if (exists) {
        pushToast({
          message: `Removed ${symbol} from Watchlist`,
          tone: 'info',
          actionLabel: 'Undo',
          onAction: () => {
            setWatchlist((curr) => (curr.includes(symbol) ? curr : [...curr, symbol]));
          },
        });
        return prev.filter((s) => s !== symbol);
      }
      pushToast({
        message: `Added ${symbol} to Watchlist`,
        tone: 'success',
      });
      return [...prev, symbol];
    });
  }, [pushToast]);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeSection);
  const providerBadge = indianMarkets?.provider?.toLowerCase().includes('upstox')
    ? 'Upstox V3 Live'
    : 'Yahoo Delayed';

  return (
    <div className="min-h-screen flex bg-[#090E1A] text-slate-100">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Workspace Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#090E1A]/95 backdrop-blur border-b border-slate-800/90 px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Left: Mobile Menu + Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-300 hover:text-slate-100 rounded-md"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0 whitespace-nowrap">
              <span className="text-slate-400 hidden sm:inline">StockPilot AI</span>
              <span aria-hidden="true" className="text-slate-500 hidden sm:inline">/</span>
              <span className="font-medium text-slate-100 truncate">
                {activeNav?.label ?? 'Dashboard'}
              </span>
              {activeSection === 'explorer' && (
                <>
                  <span aria-hidden="true" className="text-slate-500">/</span>
                  <span className="font-mono text-sky-400 text-xs">{selectedSymbol}</span>
                </>
              )}
            </div>
          </div>

          {/* Center: Accessible Keyboard Quick Stock Jump Combobox */}
          <div ref={searchBoxRef} className="relative flex-1 max-w-sm hidden md:block">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-expanded={quickOpen && quickResults.length > 0}
              aria-controls="quick-search-listbox"
              aria-activedescendant={
                quickActiveIdx >= 0 && quickResults[quickActiveIdx]
                  ? `quick-opt-${quickResults[quickActiveIdx].symbol}`
                  : undefined
              }
              value={quickQuery}
              onFocus={() => setQuickOpen(true)}
              onChange={(e) => {
                setQuickQuery(e.target.value);
                setQuickOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setQuickOpen(true);
                  setQuickActiveIdx((idx) =>
                    quickResults.length > 0 ? (idx + 1) % quickResults.length : -1
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setQuickActiveIdx((idx) =>
                    quickResults.length > 0
                      ? (idx - 1 + quickResults.length) % quickResults.length
                      : -1
                  );
                } else if (e.key === 'Enter' && quickActiveIdx >= 0 && quickResults[quickActiveIdx]) {
                  e.preventDefault();
                  handleOpenStock(quickResults[quickActiveIdx].symbol, 'overview');
                } else if (e.key === 'Escape') {
                  setQuickOpen(false);
                  searchInputRef.current?.blur();
                }
              }}
              placeholder="Jump to NSE/BSE symbol (/ or Ctrl+K)..."
              aria-label="Quick search Indian equities"
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#0D1526] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
            />

            {quickOpen && quickResults.length > 0 && (
              <div
                id="quick-search-listbox"
                role="listbox"
                className="absolute left-0 right-0 mt-1.5 bg-[#0D1526] border border-slate-700/90 rounded-md shadow-xl overflow-hidden z-50 divide-y divide-slate-800/70"
              >
                {quickResults.map((item, idx) => (
                  <button
                    key={item.symbol}
                    id={`quick-opt-${item.symbol}`}
                    role="option"
                    aria-selected={idx === quickActiveIdx}
                    type="button"
                    onClick={() => handleOpenStock(item.symbol, 'overview')}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                      idx === quickActiveIdx ? 'bg-slate-800/90' : 'hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-medium text-slate-100">
                        {item.shortSymbol}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {item.companyName}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {item.exchange}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Live Feed Status Pill, Shortcuts Help & Primary Refresh */}
          <div className="flex items-center gap-2 shrink-0">
            <span
              title="Active market data source"
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-800 bg-[#0D1526] text-[11px] font-mono text-slate-300"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  indianMarkets ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {providerBadge}
            </span>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Open keyboard shortcuts and methodology guide"
              title="Keyboard Shortcuts & Research Guide"
              className="p-2 text-slate-300 hover:text-slate-100 bg-[#0D1526] border border-slate-800 rounded-md transition-colors"
            >
              <HelpCircle className="h-4 w-4" />
            </button>

            <button
              type="button"
              aria-busy={marketLoading}
              onClick={() => void fetchMarketData(true)}
              disabled={marketLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-md transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${marketLoading ? 'animate-spin' : ''}`} />
              <span>Refresh Markets</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto focus:outline-none"
        >
          <Suspense fallback={<ModuleLoadingFallback />}>
            {activeSection === 'dashboard' && (
              <DashboardView
                indianMarkets={indianMarkets}
                globalMarkets={globalMarkets}
                trackedStocks={trackedStocks}
                dashboardSignals={dashboardSignals}
                globalEvents={globalEvents}
                newsFeed={newsFeed}
                screenerLongTerm={screenerLongTerm}
                loading={marketLoading}
                error={marketError}
                onRefresh={() => void fetchMarketData(true)}
                onSelectStock={handleOpenStock}
                onOpenAdvisor={handleOpenAdvisor}
                onNavigate={setActiveSection}
              />
            )}

            {activeSection === 'explorer' && (
              <StockExplorerView
                selectedSymbol={selectedSymbol}
                initialTab={explorerTab}
                onSelectSymbol={(sym) => {
                  setSelectedSymbol(sym);
                  setExplorerTab('overview');
                }}
                defaultExchange={defaultExchange}
                defaultTimeframe={defaultTimeframe}
                watchlist={watchlist}
                onToggleWatchlist={handleToggleWatchlist}
              />
            )}

            {activeSection === 'excel-analyzer' && <ExcelAnalyzerView />}

            {activeSection === 'screener' && (
              <AIScreenerView
                initialLongTerm={screenerLongTerm}
                onOpenAdvisor={handleOpenAdvisor}
                onOpenExplorer={(sym) => handleOpenStock(sym, 'overview')}
              />
            )}

            {activeSection === 'long-term' && (
              <LongTermAdvisorView
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSelectedSymbol}
                onOpenExplorer={(sym) => handleOpenStock(sym, 'fundamental')}
              />
            )}

            {activeSection === 'swing-trading' && (
              <SwingTradingAdvisorView
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSelectedSymbol}
                onOpenExplorer={(sym) => handleOpenStock(sym, 'technical')}
              />
            )}

            {activeSection === 'comparison' && (
              <StockComparisonView
                onSelectStock={(sym) => handleOpenStock(sym, 'fundamental')}
              />
            )}

            {activeSection === 'global-intelligence' && (
              <GlobalIntelligenceView
                globalMarkets={globalMarkets}
                globalEvents={globalEvents}
                loading={marketLoading}
                onSelectSymbol={(sym) => handleOpenStock(sym, 'overview')}
                onRefreshEvents={() => void fetchMarketData(true)}
              />
            )}

            {activeSection === 'news-sentiment' && (
              <NewsSentimentView
                initialData={newsFeed}
                onSelectStock={(sym) => handleOpenStock(sym, 'overview')}
              />
            )}

            {activeSection === 'history' && (
              <RecommendationHistoryView
                onOpenAdvisor={handleOpenAdvisor}
                onOpenExplorer={(sym) => handleOpenStock(sym, 'overview')}
              />
            )}

            {activeSection === 'model-performance' && (
              <ModelPerformanceView
                selectedSymbol={selectedSymbol}
                onOpenAdvisor={handleOpenAdvisor}
              />
            )}

            {activeSection === 'settings' && (
              <SettingsView
                defaultExchange={defaultExchange}
                onDefaultExchangeChange={setDefaultExchange}
                defaultTimeframe={defaultTimeframe}
                onDefaultTimeframeChange={setDefaultTimeframe}
                onCacheCleared={() => void fetchMarketData(true)}
              />
            )}
          </Suspense>
        </main>
      </div>

      <HelpShortcutsModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
