'use client'

import dynamic from 'next/dynamic'
import { useEffect } from 'react'
import { Sparkles } from 'lucide-react'
import { isAssistantEnabled } from '@/lib/assistant/types'
import { useAssistant } from './assistant-context'

const LazyAssistantPanel = dynamic(
  () => import('./assistant-panel').then((m) => m.AssistantPanel),
  { ssr: false },
)

/**
 * Integrated top-navigation entry point for Attainly AI.
 * Hidden completely when NEXT_PUBLIC_ASSISTANT_ENABLED !== 'true'.
 * Lazy-loads the panel bundle only after the user opens it.
 */
export function AssistantTrigger({ roleLabel }: { roleLabel: string }) {
  const enabled = isAssistantEnabled()
  const { isOpen, togglePanel } = useAssistant()

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        togglePanel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, togglePanel])

  if (!enabled) return null

  return (
    <>
      <button
        type="button"
        onClick={togglePanel}
        aria-label="Ask Attainly"
        aria-expanded={isOpen}
        title="Ask Attainly (Ctrl+Shift+A)"
        className="inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] px-2.5 text-xs font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] sm:min-h-11 sm:px-3"
      >
        <Sparkles size={15} className="text-primary" aria-hidden="true" />
        <span className="hidden lg:inline">Ask Attainly</span>
      </button>
      {isOpen && <LazyAssistantPanel roleLabel={roleLabel} />}
    </>
  )
}
