'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Loader2, Maximize2, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import { getAssistantDataModeLabel } from '@/lib/assistant/types'
import { useAssistant } from './assistant-context'
import { MessageComposer } from './message-composer'
import { AssistantComponentRenderer } from './response-components'

export function getRoleSuggestions(roleLabel: string): string[] {
  const r = roleLabel.toLowerCase()
  if (r.includes('admin')) {
    return [
      'Generate an achievement report for 2025-26',
      'Compare department participation in events',
      'Show pending verifications',
      'Prepare a data collection request',
    ]
  }
  if (r.includes('coordinator')) {
    return [
      'Show department statistics',
      'Find pending verification requests',
      'Generate a department achievement report',
    ]
  }
  if (r.includes('faculty') || r.includes('professor') || r.includes('teacher')) {
    return [
      'Summarize my publications',
      'Show pending verifications',
      'Review my certifications',
    ]
  }
  return [
    'Summarize my achievements',
    'Show my pending submissions',
    'Review my certifications',
  ]
}

export function AssistantThreadView({
  roleLabel,
  compact = false,
}: {
  roleLabel: string
  compact?: boolean
}) {
  const { activeConversation, streaming, sendMessage, resolveApproval } = useAssistant()
  const endRef = useRef<HTMLDivElement | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeConversation.messages.length, streaming])

  const suggestions = getRoleSuggestions(roleLabel)

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500)
    } catch {}
  }

  if (activeConversation.messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col justify-center gap-4 p-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--stroke)] bg-[var(--canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--subtle)]">
            <Sparkles size={12} aria-hidden="true" /> Attainly AI
          </div>
          <h3 className="text-base font-semibold text-[var(--ink)]">How can I help?</h3>
          <p className="text-xs text-[var(--subtle)]">
            Ask about your authorized records, reports, or pending tasks. Supports English, Marathi, Hindi, and Roman Marathi.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2">
          {suggestions.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendMessage(prompt)}
              className="rounded-xl border border-[var(--stroke)] bg-[var(--canvas)] px-3 py-2.5 text-left text-xs font-medium text-[var(--ink)] transition hover:bg-muted"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className={`flex-1 space-y-4 overflow-y-auto ${compact ? 'p-3' : 'p-4 sm:p-6'}`}>
      {activeConversation.messages.map((msg, idx) => {
        const isUser = msg.role === 'user'
        const prevUser = isUser ? null : activeConversation.messages[idx - 1]
        return (
          <div key={msg.id} className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[92%] space-y-2 rounded-2xl px-3.5 py-2.5 text-[13px] ${
                isUser
                  ? 'bg-primary text-primary-foreground'
                  : 'w-full border border-[var(--stroke)] bg-[var(--canvas)] text-[var(--ink)]'
              }`}
            >
              {!isUser && msg.progressStage && (
                <div className="inline-flex items-center gap-2 text-xs text-[var(--subtle)]">
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  <span>{msg.progressStage}</span>
                </div>
              )}

              {msg.content && (
                <p className={`whitespace-pre-wrap leading-relaxed ${msg.error ? 'text-destructive' : ''}`}>
                  {msg.content}
                </p>
              )}

              {!isUser && msg.components && msg.components.length > 0 && (
                <div className="space-y-2 pt-1">
                  {msg.components.map((comp, ci) =>
                    comp.type === 'text' && msg.content.trim().length > 0 ? null : (
                      <AssistantComponentRenderer
                        key={`${msg.id}_${ci}`}
                        component={comp}
                        onClarifySelect={(opt) => void sendMessage(opt)}
                        onApprovalResolve={resolveApproval}
                      />
                    ),
                  )}
                </div>
              )}
            </div>

            {!isUser && !msg.progressStage && (
              <div className="flex items-center gap-2 px-1 text-[10px] text-[var(--subtle)]">
                {msg.content && (
                  <button
                    type="button"
                    onClick={() => void handleCopy(msg.id, msg.content)}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                  >
                    {copiedId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                    {copiedId === msg.id ? 'Copied' : 'Copy'}
                  </button>
                )}
                {msg.error && prevUser?.role === 'user' && (
                  <button
                    type="button"
                    onClick={() => void sendMessage(prevUser.content)}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink)]"
                  >
                    <RotateCcw size={11} /> Retry
                  </button>
                )}
                {typeof msg.timingsMs?.total_ms === 'number' && (
                  <span className="tabular-nums">{(msg.timingsMs.total_ms / 1000).toFixed(1)}s</span>
                )}
              </div>
            )}
          </div>
        )
      })}
      <div ref={endRef} />
    </div>
  )
}

export function AssistantPanel({ roleLabel }: { roleLabel: string }) {
  const {
    isOpen,
    closePanel,
    draft,
    setDraft,
    streaming,
    sendMessage,
    stopGeneration,
    clearActiveConversation,
    activeConversation,
  } = useAssistant()

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePanel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, closePanel])

  if (!isOpen || typeof document === 'undefined') return null

  return createPortal(
    <div className="fixed inset-0 z-[100] flex justify-end bg-black/20 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none sm:pointer-events-none">
      <aside
        role="dialog"
        aria-label="Attainly AI assistant"
        className="pointer-events-auto flex h-full w-full flex-col border-l border-[var(--stroke)] bg-[var(--surface)] shadow-2xl sm:w-[440px]"
      >
        <header className="flex items-center justify-between gap-2 border-b border-[var(--stroke)] px-3.5 py-2.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]">
              <Sparkles size={14} className="text-primary" aria-hidden="true" />
              Attainly AI
            </h2>
            <p className="truncate text-[10px] font-medium text-[var(--subtle)]">
              {getAssistantDataModeLabel()}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {activeConversation.messages.length > 0 && (
              <button
                type="button"
                onClick={clearActiveConversation}
                aria-label="Clear conversation"
                title="Clear conversation"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--subtle)] hover:bg-muted hover:text-[var(--ink)]"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
            <Link
              href="/assistant"
              onClick={closePanel}
              aria-label="Expand to full workspace"
              title="Open full workspace"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--subtle)] hover:bg-muted hover:text-[var(--ink)]"
            >
              <Maximize2 size={14} aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={closePanel}
              aria-label="Close assistant"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--subtle)] hover:bg-muted hover:text-[var(--ink)]"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <AssistantThreadView roleLabel={roleLabel} compact />

        <MessageComposer
          value={draft}
          onChange={setDraft}
          onSend={() => void sendMessage()}
          onStop={stopGeneration}
          streaming={streaming}
        />
      </aside>
    </div>,
    document.body,
  )
}
