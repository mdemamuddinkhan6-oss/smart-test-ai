import React from 'react';

interface LogoProps {
  compact?: boolean;
  hideTextOnMobile?: boolean;
  showTagline?: boolean;
}

export const Logo: React.FC<LogoProps> = ({
  compact = false,
  hideTextOnMobile = false,
  showTagline = false,
}) => {
  return (
    <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 select-none">
      <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-600 flex items-center justify-center shadow-[0_6px_18px_-4px_rgba(79,70,229,0.55)] shrink-0">
        <svg viewBox="0 0 24 24" className="w-4 h-4 sm:w-5 sm:h-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3L2 8l10 5 10-5-10-5z" />
          <path d="M6 10.5V15c0 1.8 2.7 3.5 6 3.5s6-1.7 6-3.5v-4.5" />
          <path d="M9.5 13.5l1.8 1.8 3.7-3.6" stroke="#a5f3fc" strokeWidth="2.2" />
        </svg>
      </div>
      {!compact && (
        <div className={`min-w-0 ${hideTextOnMobile ? 'hidden sm:block' : ''}`}>
          <div className="font-display font-bold text-sm sm:text-base tracking-tight text-slate-900 dark:text-white whitespace-nowrap leading-tight">
            SMART TEST <span className="brand-gradient-text">AI</span>
          </div>
          {showTagline && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap leading-tight mt-0.5">
              Learn • Practice • Test • Improve
            </div>
          )}
        </div>
      )}
    </div>
  );
};
