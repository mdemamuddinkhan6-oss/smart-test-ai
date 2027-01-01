import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useStore();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const icon =
          t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : t.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
          ) : t.type === 'warning' ? (
            <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-blue-500 shrink-0" />
          );

        const borderClass =
          t.type === 'success'
            ? 'border-emerald-500/30'
            : t.type === 'error'
              ? 'border-rose-500/30'
              : t.type === 'warning'
                ? 'border-amber-500/30'
                : 'border-blue-500/30';

        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto animate-fade-in flex items-start gap-2.5 px-4 py-3 rounded-xl bg-white dark:bg-[#0f1933] border ${borderClass} shadow-lg text-sm text-slate-800 dark:text-slate-100`}
          >
            <div className="mt-0.5">{icon}</div>
            <p className="flex-1 leading-snug">{t.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors p-0.5"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
