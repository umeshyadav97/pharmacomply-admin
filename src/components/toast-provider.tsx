'use client';

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn, generateId } from '@/lib/utils';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: string;
  key: string;
  kind: ToastKind;
  title: string;
  description?: string;
  exiting: boolean;
}

interface ToastContextValue {
  notify: (input: { kind: ToastKind; title: string; description?: string; durationMs?: number }) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const DEFAULT_DURATION: Record<ToastKind, number> = {
  success: 2500,
  info: 3000,
  warning: 3000,
  error: 3000,
};

const EXIT_ANIMATION_MS = 170;

function sanitizeToastMessage(text?: string): string | undefined {
  if (!text) return undefined;
  // Never display stack traces or excessive internal payloads in user notifications.
  const firstLine = text.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return undefined;
  if (firstLine.length > 220) {
    return `${firstLine.slice(0, 217)}...`;
  }
  return firstLine;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const exitTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const activeKeyByIdRef = useRef<Map<string, string>>(new Map());
  const activeKeysRef = useRef<Set<string>>(new Set());

  const dismiss = useCallback((id: string) => {
    const autoTimer = timersRef.current.get(id);
    if (autoTimer) {
      clearTimeout(autoTimer);
      timersRef.current.delete(id);
    }

    const key = activeKeyByIdRef.current.get(id);
    if (key) {
      activeKeysRef.current.delete(key);
      activeKeyByIdRef.current.delete(id);
    }

    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, exiting: true } : item)),
    );

    if (exitTimersRef.current.has(id)) return;
    const exitTimer = setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
      exitTimersRef.current.delete(id);
    }, EXIT_ANIMATION_MS);
    exitTimersRef.current.set(id, exitTimer);
  }, []);

  const notify = useCallback(
    (input: {
      kind: ToastKind;
      title: string;
      description?: string;
      durationMs?: number;
    }) => {
      const safeTitle = sanitizeToastMessage(input.title) || 'Notification';
      const safeDesc = sanitizeToastMessage(input.description);
      const dedupeKey = `${input.kind}::${safeTitle}::${safeDesc ?? ''}`;

      // Deduplicate synchronously via ref so React Strict Mode / concurrent batching
      // never creates duplicate active toasts or drops auto-dismiss timers.
      if (activeKeysRef.current.has(dedupeKey)) {
        return;
      }

      const id = generateId('toast');
      activeKeysRef.current.add(dedupeKey);
      activeKeyByIdRef.current.set(id, dedupeKey);

      const next: ToastItem = {
        id,
        key: dedupeKey,
        kind: input.kind,
        title: safeTitle,
        description: safeDesc,
        exiting: false,
      };

      setItems((prev) => {
        const capped = prev.slice(-3);
        // If an older active toast is evicted due to stack cap, clean up its timer/key.
        if (prev.length >= 4) {
          for (const evicted of prev.slice(0, prev.length - 3)) {
            const oldTimer = timersRef.current.get(evicted.id);
            if (oldTimer) {
              clearTimeout(oldTimer);
              timersRef.current.delete(evicted.id);
            }
            const oldKey = activeKeyByIdRef.current.get(evicted.id);
            if (oldKey) {
              activeKeysRef.current.delete(oldKey);
              activeKeyByIdRef.current.delete(evicted.id);
            }
          }
        }
        return [...capped, next];
      });

      const duration = input.durationMs ?? DEFAULT_DURATION[input.kind];
      const timer = setTimeout(() => dismiss(id), duration);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    const exitTimers = exitTimersRef.current;
    const activeKeys = activeKeysRef.current;
    const activeKeyById = activeKeyByIdRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      exitTimers.forEach((timer) => clearTimeout(timer));
      exitTimers.clear();
      activeKeys.clear();
      activeKeyById.clear();
    };
  }, []);

  const success = useCallback(
    (title: string, description?: string) => notify({ kind: 'success', title, description }),
    [notify],
  );
  const error = useCallback(
    (title: string, description?: string) => notify({ kind: 'error', title, description }),
    [notify],
  );
  const warning = useCallback(
    (title: string, description?: string) => notify({ kind: 'warning', title, description }),
    [notify],
  );
  const info = useCallback(
    (title: string, description?: string) => notify({ kind: 'info', title, description }),
    [notify],
  );

  // Memoized context value guarantees a stable `useToast()` identity so consumers
  // with `toast` in `useCallback`/`useEffect` deps never re-fetch on toast updates.
  const value = useMemo<ToastContextValue>(
    () => ({ notify, success, error, warning, info }),
    [notify, success, error, warning, info],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Global top-right toast stack (top: 24px, right: 24px; safe mobile margins) */}
      <div
        className="pointer-events-none fixed left-4 right-4 top-4 z-[70] flex flex-col gap-2.5 sm:left-auto sm:right-6 sm:top-6 sm:w-full sm:max-w-sm"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {items.map((item) => {
          const Icon =
            item.kind === 'success'
              ? CheckCircle2
              : item.kind === 'error'
                ? AlertCircle
                : item.kind === 'warning'
                  ? AlertTriangle
                  : Info;
          const isAlert = item.kind === 'error' || item.kind === 'warning';
          return (
            <div
              key={item.id}
              role={isAlert ? 'alert' : 'status'}
              className={cn(
                'pointer-events-auto flex items-start gap-3 rounded-2xl border bg-white p-4 shadow-lg',
                item.exiting ? 'pc-toast-exit' : 'pc-toast-enter',
                item.kind === 'success' && 'border-emerald-200',
                item.kind === 'error' && 'border-rose-200',
                item.kind === 'warning' && 'border-amber-200',
                item.kind === 'info' && 'border-brand-100',
              )}
            >
              <Icon
                size={18}
                className={cn(
                  'mt-0.5 shrink-0',
                  item.kind === 'success' && 'text-emerald-600',
                  item.kind === 'error' && 'text-rose-600',
                  item.kind === 'warning' && 'text-amber-600',
                  item.kind === 'info' && 'text-brand-600',
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#123b33]">{item.title}</div>
                {item.description && (
                  <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.description}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(item.id)}
                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
