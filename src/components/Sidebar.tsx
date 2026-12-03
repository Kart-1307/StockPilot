import {
  Activity,
  BarChart3,
  CandlestickChart,
  Compass,
  FileSpreadsheet,
  Filter,
  GitCompare,
  Globe,
  History,
  LayoutDashboard,
  Newspaper,
  Settings,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, type ComponentType } from 'react';

export type NavSectionId =
  | 'dashboard'
  | 'explorer'
  | 'excel-analyzer'
  | 'screener'
  | 'long-term'
  | 'swing-trading'
  | 'global-intelligence'
  | 'news-sentiment'
  | 'comparison'
  | 'history'
  | 'model-performance'
  | 'settings';

export interface NavItemConfig {
  id: NavSectionId;
  label: string;
  stage: 'Stage 1' | 'Stage 2' | 'Stage 3' | 'Stage 4' | 'Stage 5';
  activeInStage1: boolean;
  icon: ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', stage: 'Stage 1', activeInStage1: true, icon: LayoutDashboard },
  { id: 'explorer', label: 'Stock Explorer', stage: 'Stage 1', activeInStage1: true, icon: CandlestickChart },
  { id: 'excel-analyzer', label: 'Excel Stock Analyzer', stage: 'Stage 4', activeInStage1: true, icon: FileSpreadsheet },
  { id: 'screener', label: 'AI Stock Screener', stage: 'Stage 4', activeInStage1: true, icon: Filter },
  { id: 'long-term', label: 'Long-Term Advisor', stage: 'Stage 4', activeInStage1: true, icon: Compass },
  { id: 'swing-trading', label: 'Swing Trading Advisor', stage: 'Stage 4', activeInStage1: true, icon: TrendingUp },
  { id: 'global-intelligence', label: 'Global Market Intelligence', stage: 'Stage 1', activeInStage1: true, icon: Globe },
  { id: 'news-sentiment', label: 'News & Sentiment', stage: 'Stage 3', activeInStage1: true, icon: Newspaper },
  { id: 'comparison', label: 'Stock Comparison', stage: 'Stage 2', activeInStage1: true, icon: GitCompare },
  { id: 'history', label: 'Recommendation History', stage: 'Stage 5', activeInStage1: true, icon: History },
  { id: 'model-performance', label: 'Model Performance', stage: 'Stage 5', activeInStage1: true, icon: BarChart3 },
  { id: 'settings', label: 'Settings', stage: 'Stage 1', activeInStage1: true, icon: Settings },
];

interface SidebarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleSelect = (id: NavSectionId) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col bg-[#0C1322] border-r border-slate-800/90">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-800/90 shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-400 shrink-0">
            <Activity className="h-4 w-4" />
          </span>
          <span className="text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            StockPilot AI
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 text-slate-400 hover:text-slate-100 rounded-md"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Primary Sidebar Navigation" className="flex-1 overflow-y-auto px-3 py-4">
        <div className="px-2.5 pb-2 text-[11px] font-medium text-slate-400">
          Workspace Modules
        </div>
        <ul className="space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelect(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-[13px] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive
                      ? 'bg-slate-800/90 text-slate-50 font-medium'
                      : item.activeInStage1
                        ? 'text-slate-300 hover:bg-slate-800/45 hover:text-slate-100'
                        : 'text-slate-400 hover:bg-slate-800/35 hover:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive
                          ? 'text-sky-400'
                          : item.activeInStage1
                            ? 'text-slate-400'
                            : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {!item.activeInStage1 && (
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {item.stage}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Research Governance Notice */}
      <div className="p-4 border-t border-slate-800/90 shrink-0">
        <div className="flex items-start gap-2.5 text-[11.5px] leading-relaxed text-slate-300">
          <ShieldCheck className="h-4 w-4 text-sky-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-slate-200">Research &amp; Education Only</div>
            <p className="mt-0.5 text-slate-400">
              No broker execution or real-money order routing. Market quotes are delayed/EOD.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-[256px] shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[272px] max-w-[82vw] h-full">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
