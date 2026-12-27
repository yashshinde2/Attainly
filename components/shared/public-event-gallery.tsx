'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { PublicEventMediaItem } from '@/lib/public-verification/event-sharing'

export function PublicEventGallery({ photos }: { photos: PublicEventMediaItem[] }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    if (activeIndex === null) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setActiveIndex(null)
      if (e.key === 'ArrowRight') setActiveIndex((i) => (i === null ? null : (i + 1) % photos.length))
      if (e.key === 'ArrowLeft') setActiveIndex((i) => (i === null ? null : (i - 1 + photos.length) % photos.length))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeIndex, photos.length])

  if (photos.length === 0) return null
  const active = activeIndex !== null ? photos[activeIndex] : null

  return (
    <section aria-label="Approved event photographs" className="space-y-3">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-slate-500">
        Event Gallery
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((photo, idx) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setActiveIndex(idx)}
            className="group relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#132249] dark:border-slate-800 dark:bg-slate-800"
            aria-label={`View photograph: ${photo.altText || photo.caption || `Photo ${idx + 1}`}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.mediaUrl}
              alt={photo.altText || photo.caption || `Event photograph ${idx + 1}`}
              loading="lazy"
              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
            />
          </button>
        ))}
      </div>

      {active && activeIndex !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Event photograph viewer"
          onTouchStart={(e) => { touchStartX.current = e.touches[0]?.clientX ?? null }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return
            const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current
            if (dx > 50) setActiveIndex((activeIndex - 1 + photos.length) % photos.length)
            if (dx < -50) setActiveIndex((activeIndex + 1) % photos.length)
            touchStartX.current = null
          }}
        >
          <button
            type="button"
            onClick={() => setActiveIndex(null)}
            aria-label="Close photograph viewer"
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X size={20} />
          </button>
          {photos.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setActiveIndex((activeIndex - 1 + photos.length) % photos.length)}
                aria-label="Previous photograph"
                className="absolute left-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex((activeIndex + 1) % photos.length)}
                aria-label="Next photograph"
                className="absolute right-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronRight size={22} />
              </button>
            </>
          )}
          <figure className="max-h-[88dvh] max-w-4xl text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={active.mediaUrl}
              alt={active.altText || active.caption || 'Event photograph'}
              className="mx-auto max-h-[76dvh] w-auto rounded-lg object-contain"
            />
            {(active.caption || active.altText) && (
              <figcaption className="mt-3 text-sm text-slate-200">
                {active.caption || active.altText} ({activeIndex + 1} / {photos.length})
              </figcaption>
            )}
          </figure>
        </div>
      )}
    </section>
  )
}
