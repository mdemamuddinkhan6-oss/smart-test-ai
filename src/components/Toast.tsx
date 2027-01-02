import React from 'react';
import { AlertCircle, ArrowRight, BellRing, CheckCircle2, Info, X } from 'lucide-react';
import { type ToastActionTarget, useStore } from '../context/StoreContext';

interface ToastContainerProps {
  onToastAction?: (target: ToastActionTarget) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ onToastAction }) => {
  const { toasts, dismissToast } = useStore();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-16 lg:bottom-5 right-3 sm:right-5 z-50 flex flex-col gap-2 w-[calc(100vw-1.5rem)] max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const isLiveUpdate = Boolean(t.actionTarget);

        const icon = isLiveUpdate ? (
          <BellRing className="w-4 h-4 text-sky-500 shrink-0 animate-pulse" />
        ) : t.type === 'success' ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
        ) : t.type === 'error' ? (
          <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
        ) : t.type === 'warning' ? (
          <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
        ) : (
          <Info className="w-4 h-4 text-blue-500 shrink-0" />
        );

        const borderClass = isLiveUpdate
          ? 'border-blue-500/60 dark:border-sky-400/50 bg-white dark:bg-[#0d1a3a] shadow-xl shadow-blue-950/20'
          : t.type === 'success'
            ? 'border-emerald-500/30 bg-white dark:bg-[#0f1933]'
            : t.type === 'error'
              ? 'border-rose-500/30 bg-white dark:bg-[#0f1933]'
              : t.type === 'warning'
                ? 'border-amber-500/30 bg-white dark:bg-[#0f1933]'
                : 'border-blue-500/30 bg-white dark:bg-[#0f1933]';

        return (
          <div
            key={t.id}
            role={isLiveUpdate ? 'button' : 'status'}
            tabIndex={isLiveUpdate ? 0 : undefined}
            onClick={() => {
              if (t.actionTarget && onToastAction) {
                onToastAction(t.actionTarget);
                dismissToast(t.id);
              }
            }}
            onKeyDown={(e) => {
              if (isLiveUpdate && (e.key === 'Enter' || e.key === ' ') && t.actionTarget && onToastAction) {
                e.preventDefault();
                onToastAction(t.actionTarget);
                dismissToast(t.id);
              }
            }}
            className={`pointer-events-auto animate-fade-in flex items-start gap-2.5 px-4 py-3 rounded-2xl border ${borderClass} shadow-lg text-sm text-slate-800 dark:text-slate-100 ${
              isLiveUpdate ? 'cursor-pointer hover:border-sky-400 transition-colors' : ''
            }`}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <p className={`leading-snug ${isLiveUpdate ? 'font-bold text-slate-900 dark:text-white' : ''}`}>
                {t.message}
              </p>
              {t.subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300 truncate">
                  {t.subtitle}
                </p>
              )}
              {isLiveUpdate && (
                <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-sky-400">
                  Tap to open
                  <ArrowRight className="w-3 h-3" />
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                dismissToast(t.id);
              }}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors p-0.5 shrink-0"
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
