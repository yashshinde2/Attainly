'use client'

import { Download } from 'lucide-react'
import { usePwaInstall } from '@/components/pwa-install-provider'

export function InstallPrompt({ compact = false }: { compact?: boolean }) {
  const { mounted, isStandalone, isInstalled, triggerInstall } = usePwaInstall()

  if (!mounted || isStandalone || isInstalled) return null

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => void triggerInstall()}
        aria-label="Install App"
        title="Install App"
        data-testid="install-app-button"
        className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0 sm:min-w-0 sm:h-8 sm:px-2.5"
      >
        <Download aria-hidden="true" size={14} className="shrink-0" />
        <span className="hidden md:inline">Install App</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => void triggerInstall()}
      data-testid="install-app-button"
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
    >
      <Download aria-hidden="true" size={15} />
      <span>Install App</span>
    </button>
  )
}
