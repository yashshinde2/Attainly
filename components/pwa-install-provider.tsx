'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, Share, Smartphone, X } from 'lucide-react'
import { detectInstallGuide, type PwaInstallGuide } from '@/lib/pwa-install'

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

declare global {
  interface Window {
    __attainlyDeferredInstallPrompt?: BeforeInstallPromptEvent | null
    __attainlyAppInstalled?: boolean
  }
}

interface PwaInstallContextValue {
  mounted: boolean
  canNativePrompt: boolean
  isStandalone: boolean
  isInstalled: boolean
  guide: PwaInstallGuide
  triggerInstall: () => Promise<void>
  closeGuide: () => void
}

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null)

function checkStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true
  )
}

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false)
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null)
  const [isStandalone, setIsStandalone] = useState(false)
  const [isInstalled, setIsInstalled] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [guide, setGuide] = useState<PwaInstallGuide>(() => detectInstallGuide('', 0))

  useEffect(() => {
    setMounted(true)
    setGuide(detectInstallGuide(window.navigator.userAgent, window.navigator.maxTouchPoints ?? 0))
    setIsStandalone(checkStandaloneMode())

    // Pick up any early beforeinstallprompt / appinstalled captured before React hydration
    if (window.__attainlyAppInstalled) {
      setIsInstalled(true)
      deferredPromptRef.current = null
      setDeferredPrompt(null)
    } else if (window.__attainlyDeferredInstallPrompt) {
      deferredPromptRef.current = window.__attainlyDeferredInstallPrompt
      setDeferredPrompt(window.__attainlyDeferredInstallPrompt)
    }

    const standaloneQuery = window.matchMedia('(display-mode: standalone)')
    const onDisplayChange = () => setIsStandalone(checkStandaloneMode())
    standaloneQuery.addEventListener?.('change', onDisplayChange)

    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      const bip = event as BeforeInstallPromptEvent
      window.__attainlyDeferredInstallPrompt = bip
      deferredPromptRef.current = bip
      setDeferredPrompt(bip)
    }

    const onPromptReady = () => {
      if (window.__attainlyDeferredInstallPrompt) {
        deferredPromptRef.current = window.__attainlyDeferredInstallPrompt
        setDeferredPrompt(window.__attainlyDeferredInstallPrompt)
      }
    }

    const onAppInstalled = () => {
      window.__attainlyDeferredInstallPrompt = null
      window.__attainlyAppInstalled = true
      deferredPromptRef.current = null
      setIsInstalled(true)
      setDeferredPrompt(null)
      setGuideOpen(false)
    }

    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('attainly:pwa-prompt-ready', onPromptReady)
    window.addEventListener('appinstalled', onAppInstalled)
    window.addEventListener('attainly:pwa-installed', onAppInstalled)

    // Feature-detect getInstalledRelatedApps() where supported
    const navWithRelated = window.navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string; id?: string }>>
    }
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            setIsInstalled(true)
          }
        })
        .catch(() => {})
    }

    // Purge legacy/obsolete private or auth entries from upgraded service worker caches
    if ('caches' in window) {
      void (async () => {
        try {
          const keys = await window.caches.keys()
          for (const key of keys) {
            if (key === 'apis' || key === 'pages') {
              await window.caches.delete(key)
              continue
            }
            if (key.includes('pages')) {
              const cache = await window.caches.open(key)
              const reqs = await cache.keys()
              for (const req of reqs) {
                const p = new URL(req.url).pathname
                if (
                  p.startsWith('/student') ||
                  p.startsWith('/faculty') ||
                  p.startsWith('/admin') ||
                  p.startsWith('/login') ||
                  p.startsWith('/change-password') ||
                  p.startsWith('/api')
                ) {
                  await cache.delete(req)
                }
              }
            }
          }
        } catch {
          // Ignore cache cleanup errors in restricted browsing modes
        }
      })()
    }

    return () => {
      standaloneQuery.removeEventListener?.('change', onDisplayChange)
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('attainly:pwa-prompt-ready', onPromptReady)
      window.removeEventListener('appinstalled', onAppInstalled)
      window.removeEventListener('attainly:pwa-installed', onAppInstalled)
    }
  }, [])

  useEffect(() => {
    if (!guideOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGuideOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [guideOpen])

  const triggerInstall = useCallback(async () => {
    const promptEvent = deferredPromptRef.current ?? window.__attainlyDeferredInstallPrompt ?? deferredPrompt
    if (promptEvent) {
      try {
        await promptEvent.prompt()
        const choice = await promptEvent.userChoice
        window.__attainlyDeferredInstallPrompt = null
        deferredPromptRef.current = null
        setDeferredPrompt(null)
        if (choice?.outcome === 'accepted') {
          window.__attainlyAppInstalled = true
          setIsInstalled(true)
          setGuideOpen(false)
        }
        return
      } catch {
        window.__attainlyDeferredInstallPrompt = null
        deferredPromptRef.current = null
        setDeferredPrompt(null)
      }
    }
    setGuideOpen(true)
  }, [deferredPrompt])

  const closeGuide = useCallback(() => setGuideOpen(false), [])

  const value = useMemo<PwaInstallContextValue>(
    () => ({
      mounted,
      canNativePrompt: Boolean(deferredPrompt),
      isStandalone,
      isInstalled,
      guide,
      triggerInstall,
      closeGuide,
    }),
    [mounted, deferredPrompt, isStandalone, isInstalled, guide, triggerInstall, closeGuide],
  )

  return (
    <PwaInstallContext.Provider value={value}>
      {children}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGuideOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-dialog-title"
            className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  {guide.platform === 'ios' ? <Share aria-hidden="true" size={18} /> : <Smartphone aria-hidden="true" size={18} />}
                </span>
                <div>
                  <h2 id="pwa-install-dialog-title" className="text-base font-semibold tracking-tight">
                    {guide.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{guide.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeGuide}
                aria-label="Close install instructions"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            <ol className="mt-5 space-y-2.5">
              {guide.steps.map((step, idx) => (
                <li key={step} className="flex items-start gap-3 rounded-xl border border-border/70 bg-background p-3 text-xs leading-relaxed">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                    {idx + 1}
                  </span>
                  <span className="text-foreground">{step}</span>
                </li>
              ))}
            </ol>

            {guide.note && (
              <p className="mt-3 rounded-xl border border-border bg-muted/50 p-3 text-[11px] leading-relaxed text-muted-foreground">
                {guide.note}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              {Boolean(deferredPrompt) && (
                <button
                  type="button"
                  onClick={() => void triggerInstall()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Download aria-hidden="true" size={14} />
                  Install Now
                </button>
              )}
              <button
                type="button"
                onClick={closeGuide}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  deferredPrompt
                    ? 'border border-border bg-background text-foreground hover:bg-muted'
                    : 'bg-primary text-primary-foreground hover:opacity-90'
                }`}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </PwaInstallContext.Provider>
  )
}

export function usePwaInstall(): PwaInstallContextValue {
  const ctx = useContext(PwaInstallContext)
  if (!ctx) {
    return {
      mounted: false,
      canNativePrompt: false,
      isStandalone: false,
      isInstalled: false,
      guide: detectInstallGuide('', 0),
      triggerInstall: async () => {},
      closeGuide: () => {},
    }
  }
  return ctx
}
