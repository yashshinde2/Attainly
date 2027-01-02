'use client'

import { useEffect, useRef, type KeyboardEvent } from 'react'
import { SendHorizontal, Square } from 'lucide-react'
import { getAssistantDataModeLabel } from '@/lib/assistant/types'

export function MessageComposer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  placeholder = 'Ask Attainly AI…',
}: {
  value: string
  onChange: (next: string) => void
  onSend: () => void
  onStop: () => void
  streaming: boolean
  placeholder?: string
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [value])

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!streaming && value.trim()) onSend()
    }
  }

  return (
    <div className="border-t border-[var(--stroke)] bg-[var(--surface)] p-3">
      <div className="flex items-end gap-2 rounded-xl border border-[var(--input)] bg-[var(--canvas)] px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={ref}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label="Message Attainly AI"
          className="max-h-36 min-h-[24px] flex-1 resize-none bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--subtle)]"
        />
        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop generation"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive text-white hover:opacity-90"
          >
            <Square size={14} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSend}
            disabled={!value.trim()}
            aria-label="Send message"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SendHorizontal size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[10px] text-[var(--subtle)]">
        Enter to send · Shift+Enter for new line · {getAssistantDataModeLabel()}
      </p>
    </div>
  )
}
