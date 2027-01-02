import React, { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, FileQuestion, Film, GraduationCap, Megaphone, PlayCircle, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AppNotification } from '../types';

interface NotificationBellProps {
  onSelectNotification: (item: AppNotification) => void;
}

function formatNotifTime(ts: number): string {
  if (!ts || ts <= 0) return 'Recent';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  try {
    return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  } catch {
    return 'Recent';
  }
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ onSelectNotification }) => {
  const {
    notifications,
    unreadNotifCount,
    markNotificationsRead,
    browserNotifPermission,
    requestBrowserNotifications,
  } = useStore();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      markNotificationsRead();
    }
  };

  const renderKindIcon = (kind: AppNotification['kind']) => {
    if (kind === 'video') return <Film className="w-4 h-4 text-purple-500 shrink-0" />;
    if (kind === 'banner') return <Megaphone className="w-4 h-4 text-amber-500 shrink-0" />;
    if (kind === 'testSet') return <PlayCircle className="w-4 h-4 text-emerald-500 shrink-0" />;
    if (kind === 'class') return <GraduationCap className="w-4 h-4 text-sky-500 shrink-0" />;
    return <FileQuestion className="w-4 h-4 text-blue-500 shrink-0" />;
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        className="relative p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        aria-label="Notifications"
        title="Notifications"
      >
        <Bell className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
        {unreadNotifCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono-num flex items-center justify-center ring-2 ring-white dark:ring-[#060b19]">
            {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-11 w-[calc(100vw-1rem)] sm:w-96 max-w-[384px] rounded-2xl bg-white dark:bg-[#0d162d] border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden animate-fade-in"
          role="dialog"
          aria-label="Notifications list"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Notifications</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Latest additions from question bank
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              aria-label="Close notifications"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No updates yet. New questions, videos, test sets, or banners will appear here.
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelectNotification(item);
                  }}
                  className="w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex items-start gap-3"
                >
                  <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                    {renderKindIcon(item.kind)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-blue-600 dark:text-sky-400 truncate">
                        {item.className || 'General'}
                      </span>
                      <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                        {formatNotifTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                      {item.title}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="px-4 py-3 bg-slate-50/90 dark:bg-slate-900/70 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            {browserNotifPermission === 'default' && (
              <button
                type="button"
                onClick={requestBrowserNotifications}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white brand-gradient-bg"
              >
                <BellRing className="w-3.5 h-3.5" />
                Enable notifications
              </button>
            )}
            {browserNotifPermission === 'granted' && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <BellRing className="w-3.5 h-3.5" />
                Browser alerts enabled while app is open
              </div>
            )}
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
              In-app bell alerts work automatically. Closed-app background push is not guaranteed without a push server.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
