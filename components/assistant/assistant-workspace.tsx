'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft, MessageSquarePlus, PanelLeft, Pencil, Search, Sparkles, Trash2 } from 'lucide-react'
import { getAssistantDataModeLabel } from '@/lib/assistant/types'
import { useAssistant } from './assistant-context'
import { AssistantThreadView } from './assistant-panel'
import { MessageComposer } from './message-composer'

export function AssistantWorkspace({
  roleLabel,
  backHref,
}: {
  roleLabel: string
  backHref: string
}) {
  const {
    conversations,
    activeId,
    draft,
    setDraft,
    streaming,
    sendMessage,
    stopGeneration,
    createConversation,
    selectConversation,
    renameConversation,
    deleteConversation,
  } = useAssistant()

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')

  const filtered = conversations.filter((c) =>
    c.title.toLowerCase().includes(query.trim().toLowerCase()),
  )

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--canvas)] text-[var(--ink)]">
      {sidebarOpen && (
        <aside className="flex w-72 shrink-0 flex-col border-r border-[var(--stroke)] bg-[var(--surface)] max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--stroke)] p-3">
            <span className="flex items-center gap-1.5 text-sm font-bold">
              <Sparkles size={15} className="text-primary" aria-hidden="true" />
              Attainly AI
            </span>
            <button
              type="button"
              onClick={createConversation}
              aria-label="New conversation"
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              <MessageSquarePlus size={13} aria-hidden="true" /> New
            </button>
          </div>

          <div className="border-b border-[var(--stroke)] p-2.5">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--input)] bg-[var(--canvas)] px-2.5 py-1.5">
              <Search size={13} className="text-[var(--subtle)]" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search conversations…"
                aria-label="Search conversations"
                className="w-full bg-transparent text-xs outline-none placeholder:text-[var(--subtle)]"
              />
            </div>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto p-2" aria-label="Conversation history">
            {filtered.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs ${
                  conv.id === activeId
                    ? 'bg-primary/10 font-semibold text-[var(--ink)]'
                    : 'text-[var(--subtle)] hover:bg-muted hover:text-[var(--ink)]'
                }`}
              >
                {editingId === conv.id ? (
                  <input
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onBlur={() => {
                      renameConversation(conv.id, editTitle)
                      setEditingId(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        renameConversation(conv.id, editTitle)
                        setEditingId(null)
                      } else if (e.key === 'Escape') {
                        setEditingId(null)
                      }
                    }}
                    className="min-w-0 flex-1 rounded border border-[var(--input)] bg-[var(--surface)] px-1.5 py-0.5 text-xs outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => selectConversation(conv.id)}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {conv.title}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Rename conversation"
                  onClick={() => {
                    setEditingId(conv.id)
                    setEditTitle(conv.title)
                  }}
                  className="hidden rounded p-1 hover:bg-[var(--surface)] group-hover:inline-flex"
                >
                  <Pencil size={11} />
                </button>
                <button
                  type="button"
                  aria-label="Delete conversation"
                  onClick={() => {
                    if (window.confirm('Delete this conversation from the current session?')) {
                      deleteConversation(conv.id)
                    }
                  }}
                  className="hidden rounded p-1 text-destructive hover:bg-[var(--surface)] group-hover:inline-flex"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </nav>

          <div className="border-t border-[var(--stroke)] p-2.5">
            <Link
              href={backHref}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--input)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold hover:bg-muted"
            >
              <ArrowLeft size={13} aria-hidden="true" /> Return to portal
            </Link>
          </div>
        </aside>
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-[var(--stroke)] bg-[var(--surface)] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label="Toggle sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--input)] hover:bg-muted"
            >
              <PanelLeft size={15} aria-hidden="true" />
            </button>
            <div>
              <h1 className="text-sm font-bold text-[var(--ink)]">Attainly AI Workspace</h1>
              <p className="text-[10px] text-[var(--subtle)]">
                {getAssistantDataModeLabel()} · Session memory only
              </p>
            </div>
          </div>
          <Link
            href={backHref}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--input)] px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
          >
            <ArrowLeft size={12} aria-hidden="true" /> Back
          </Link>
        </header>

        <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col">
          <AssistantThreadView roleLabel={roleLabel} />
          <MessageComposer
            value={draft}
            onChange={setDraft}
            onSend={() => void sendMessage()}
            onStop={stopGeneration}
            streaming={streaming}
          />
        </div>
      </main>
    </div>
  )
}
