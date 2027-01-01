import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, ExternalLink, Sparkles } from 'lucide-react';
import defaultBannerImg from '../assets/images/smart_test_hero_banner_1798822264796.jpg';
import { useStore } from '../context/StoreContext';
import { normalizeClassKey } from '../data/seedClasses';
import type { BannerItem } from '../types';

interface BannerCarouselProps {
  onOpenClass: (classId: string) => void;
  onStartTest: () => void;
}

function getSafeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export const BannerCarousel: React.FC<BannerCarouselProps> = ({ onOpenClass, onStartTest }) => {
  const { store } = useStore();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const touchStartX = useRef<number | null>(null);

  const slides: Array<BannerItem & { isDefault?: boolean }> = useMemo(() => {
    if (store.banners.length > 0) {
      return store.banners;
    }
    return [
      {
        id: 'default-smart-test-banner',
        title: 'SMART TEST AI',
        subtitle: 'Learn • Practice • Test • Improve',
        imageUrl: defaultBannerImg,
        order: 0,
        visible: true,
        isDefault: true,
      },
    ];
  }, [store.banners]);

  const safeIndex = activeIndex >= slides.length ? 0 : activeIndex;

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const id = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 5500);
    return () => window.clearInterval(id);
  }, [slides.length, paused]);

  const goPrev = () => setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
  const goNext = () => setActiveIndex((prev) => (prev + 1) % slides.length);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || slides.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = touchStartX.current - endX;
    if (Math.abs(diff) > 40) {
      if (diff > 0) goNext();
      else goPrev();
    }
    touchStartX.current = null;
  };

  const resolveClassTarget = (banner: BannerItem): string | null => {
    if (banner.classId) {
      const byId = store.classes.find(
        (c) => normalizeClassKey(c.id) === normalizeClassKey(banner.classId)
      );
      if (byId) return byId.id;
    }
    if (banner.className) {
      const key = normalizeClassKey(banner.className);
      const byName = store.classes.find(
        (c) => normalizeClassKey(c.name) === key || normalizeClassKey(c.id) === key
      );
      if (byName) return byName.id;
    }
    return null;
  };

  return (
    <section
      className="relative rounded-2xl overflow-hidden border border-slate-200/80 dark:border-blue-500/25 shadow-lg shadow-slate-950/10 dark:shadow-blue-950/35"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      aria-label="Featured banners"
    >
      <div
        className="flex transition-transform duration-500 ease-out"
        style={{ transform: `translateX(-${safeIndex * 100}%)` }}
      >
        {slides.map((banner) => {
          const classTargetId = resolveClassTarget(banner);
          const safeLink = getSafeExternalUrl(banner.linkUrl);
          const hasImage = Boolean(banner.imageUrl) && !failedImages[banner.id];

          const innerContent = (
            <div className="relative w-full h-44 sm:h-52 lg:h-56 flex items-end">
              {/* Background image or gradient fallback */}
              <div className="absolute inset-0 bg-gradient-to-br from-[#070f26] via-[#132257] to-[#3b1578]" />
              {hasImage && (
                <img
                  src={banner.imageUrl}
                  alt={banner.title}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((prev) => ({ ...prev, [banner.id]: true }))}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
              {/* High-contrast directional gradient scrim */}
              <div className="absolute inset-0 bg-gradient-to-r from-[#04091a]/92 via-[#071029]/72 to-transparent" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#04091a]/85 via-transparent to-transparent" />

              {/* Overlay Content */}
              <div className="relative z-10 w-full p-5 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="max-w-xl space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{banner.className ? banner.className : 'Featured'}</span>
                  </div>
                  <h2 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-white">
                    {banner.title}
                  </h2>
                  {banner.subtitle && (
                    <p className="text-xs sm:text-sm text-slate-200/90 line-clamp-2">
                      {banner.subtitle}
                    </p>
                  )}
                </div>

                <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white bg-blue-600/90 hover:bg-blue-500 backdrop-blur-sm border border-white/15 self-start sm:self-end shrink-0 transition-colors">
                  {classTargetId ? (
                    <>
                      Explore Class
                      <ArrowRight className="w-4 h-4" />
                    </>
                  ) : safeLink ? (
                    <>
                      Open Link
                      <ExternalLink className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      Start Practice
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </span>
              </div>
            </div>
          );

          if (!classTargetId && safeLink) {
            return (
              <a
                key={banner.id}
                href={safeLink}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full shrink-0 block focus:outline-none"
              >
                {innerContent}
              </a>
            );
          }

          return (
            <button
              key={banner.id}
              type="button"
              onClick={() => {
                if (classTargetId) onOpenClass(classTargetId);
                else onStartTest();
              }}
              className="w-full shrink-0 block text-left focus:outline-none cursor-pointer"
            >
              {innerContent}
            </button>
          );
        })}
      </div>

      {/* Carousel Controls */}
      {slides.length > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous banner"
            className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-950/85 text-white items-center justify-center border border-white/15 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next banner"
            className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-950/85 text-white items-center justify-center border border-white/15 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div className="absolute bottom-3 right-5 z-20 flex items-center gap-1.5">
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                aria-label={`Go to banner ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all ${
                  idx === safeIndex ? 'w-6 bg-sky-400' : 'w-1.5 bg-white/45 hover:bg-white/75'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
};
