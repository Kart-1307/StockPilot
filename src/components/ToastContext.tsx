import { CheckCircle2, Info, RotateCcw, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export type ToastTone = 'info' | 'success' | 'warning';

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface ToastEntry extends ToastOptions {
  id: string;
  tone: ToastTone;
}

interface ToastContextValue {
  pushToast: (options: ToastOptions) => void;
  announce: (text: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
  announce: () => {},
});

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const [liveMessage, setLiveMessage] = useState('');

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const announce = useCallback((text: string) => {
    setLiveMessage(text);
  }, []);

  const pushToast = useCallback(
    (options: ToastOptions) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entry: ToastEntry = {
        ...options,
        id,
        tone: options.tone ?? 'info',
      };
      setToasts((prev) => [...prev.slice(-2), entry]);
      setLiveMessage(options.message);
      const ttl = options.durationMs ?? 5000;
      window.setTimeout(() => dismiss(id), ttl);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ pushToast, announce }}>
      {children}

      {/* WCAG 4.1.3 Polite Screen Reader Status Announcer */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </div>

      {/* Shneiderman Golden Rule #3 & #6: Informative Feedback + Easy Undo */}
      {toasts.length > 0 && (
        <div
          aria-label="Workspace notifications"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 pointer-events-none"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 shadow-xl text-xs ${
                toast.tone === 'success'
                  ? 'bg-[#0D1E2E] border-emerald-500/40 text-emerald-100'
                  : toast.tone === 'warning'
                    ? 'bg-[#22190D] border-amber-500/40 text-amber-100'
                    : 'bg-[#0D1526] border-slate-700 text-slate-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {toast.tone === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                ) : toast.tone === 'warning' ? (
                  <TriangleAlert className="h-4 w-4 text-amber-400 shrink-0" />
                ) : (
                  <Info className="h-4 w-4 text-sky-400 shrink-0" />
                )}
                <span className="truncate">{toast.message}</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      dismiss(toast.id);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-medium transition-colors"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {toast.actionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dismiss(toast.id)}
                  aria-label="Dismiss notification"
                  className="p-1 text-slate-400 hover:text-slate-100 rounded"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}
