'use client'

import { usePathname } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { streamAssistantRun } from '@/lib/assistant/ag-ui-client'
import type { AssistantConversation, AssistantMessage, UIComponent } from '@/lib/assistant/types'

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
}

interface AssistantContextValue {
  isOpen: boolean
  openPanel: () => void
  closePanel: () => void
  togglePanel: () => void
  conversations: AssistantConversation[]
  activeId: string
  activeConversation: AssistantConversation
  draft: string
  setDraft: (v: string) => void
  streaming: boolean
  sendMessage: (text?: string, opts?: { resetConversation?: boolean; clearFilters?: boolean }) => Promise<void>
  stopGeneration: () => void
  createConversation: () => void
  selectConversation: (id: string) => void
  renameConversation: (id: string, title: string) => void
  deleteConversation: (id: string) => void
  clearActiveConversation: () => void
  resolveApproval: (actionId: string, decision: 'confirm' | 'reject', digest?: string) => Promise<void>
}

const AssistantContext = createContext<AssistantContextValue | null>(null)

function newConversation(): AssistantConversation {
  return {
    id: makeId('conv'),
    title: 'New conversation',
    messages: [],
    updatedAt: Date.now(),
  }
}

export function AssistantProvider({ children }: { children: ReactNode }) {
  const initialRef = useRef<AssistantConversation | null>(null)
  if (!initialRef.current) initialRef.current = newConversation()

  const [isOpen, setIsOpen] = useState(false)
  const [conversations, setConversations] = useState<AssistantConversation[]>([initialRef.current])
  const [activeId, setActiveId] = useState<string>(initialRef.current.id)
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const pathname = usePathname()

  // Defense-in-depth: clear in-memory conversations whenever returning to /login (logout/account switch)
  useEffect(() => {
    if (pathname === '/login') {
      abortRef.current?.abort()
      abortRef.current = null
      const fresh = newConversation()
      setConversations([fresh])
      setActiveId(fresh.id)
      setDraft('')
      setIsOpen(false)
      setStreaming(false)
    }
  }, [pathname])

  const activeConversation =
    conversations.find((c) => c.id === activeId) ?? conversations[0] ?? newConversation()

  const updateConv = useCallback((id: string, fn: (c: AssistantConversation) => AssistantConversation) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? fn(c) : c)))
  }, [])

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreaming(false)
  }, [])

  const sendMessage = useCallback(
    async (explicitText?: string, opts?: { resetConversation?: boolean; clearFilters?: boolean }) => {
      const text = (explicitText ?? draft).trim()
      if (!text || streaming) return
      if (explicitText === undefined) setDraft('')

      const convId = activeConversation.id
      const userMsg: AssistantMessage = {
        id: makeId('u'),
        role: 'user',
        content: text,
        createdAt: Date.now(),
      }
      const assistantMsgId = makeId('a')
      const assistantMsg: AssistantMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        progressStage: 'Checking permissions…',
        createdAt: Date.now(),
      }

      updateConv(convId, (c) => ({
        ...c,
        title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
        messages: [...c.messages, userMsg, assistantMsg],
        updatedAt: Date.now(),
      }))

      const controller = new AbortController()
      abortRef.current = controller
      setStreaming(true)

      try {
        await streamAssistantRun({
          conversationId: convId,
          message: text,
          resetConversation: opts?.resetConversation,
          clearFilters: opts?.clearFilters,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'CUSTOM' && event.name === 'progress') {
              const stage = String(event.value?.stage ?? '')
              if (stage) {
                updateConv(convId, (c) => ({
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, progressStage: stage } : m,
                  ),
                }))
              }
            } else if (event.type === 'TEXT_MESSAGE_CONTENT' && event.delta) {
              updateConv(convId, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: m.content + event.delta, progressStage: null }
                    : m,
                ),
              }))
            } else if (event.type === 'CUSTOM' && event.name === 'ui_components') {
              const comps = (event.value?.components ?? []) as UIComponent[]
              const action = typeof event.value?.action === 'string' ? event.value.action : undefined
              const timingsMs = (event.value?.timings_ms ?? undefined) as Record<string, number> | undefined
              updateConv(convId, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, components: comps, action, timingsMs, progressStage: null }
                    : m,
                ),
              }))
            } else if (event.type === 'RUN_ERROR') {
              updateConv(convId, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: event.message || 'Unable to complete this request.',
                        error: true,
                        progressStage: null,
                      }
                    : m,
                ),
              }))
            }
          },
        })
      } catch (err) {
        const aborted = err instanceof Error && err.name === 'AbortError'
        updateConv(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: aborted
                    ? m.content || 'Generation stopped.'
                    : err instanceof Error
                      ? err.message
                      : 'Attainly AI is temporarily unavailable.',
                  error: !aborted,
                  progressStage: null,
                }
              : m,
          ),
        }))
      } finally {
        if (abortRef.current === controller) abortRef.current = null
        setStreaming(false)
      }
    },
    [activeConversation.id, draft, streaming, updateConv],
  )

  const resolveApproval = useCallback(
    async (actionId: string, decision: 'confirm' | 'reject', digest?: string) => {
      const convId = activeConversation.id
      const res = await fetch('/api/assistant/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, actionId, decision, argumentsDigest: digest }),
      })
      const json = (await res.json().catch(() => null)) as { card?: UIComponent } | null
      if (json?.card) {
        updateConv(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => ({
            ...m,
            components: m.components?.map((comp) =>
              comp.type === 'approval_card' && comp.action_id === actionId ? json.card! : comp,
            ),
          })),
        }))
      }
    },
    [activeConversation.id, updateConv],
  )

  const createConversation = useCallback(() => {
    const c = newConversation()
    setConversations((prev) => [c, ...prev])
    setActiveId(c.id)
  }, [])

  const renameConversation = useCallback(
    (id: string, title: string) => {
      const trimmed = title.trim()
      if (!trimmed) return
      updateConv(id, (c) => ({ ...c, title: trimmed.slice(0, 80) }))
    },
    [updateConv],
  )

  const deleteConversation = useCallback(
    (id: string) => {
      setConversations((prev) => {
        const next = prev.filter((c) => c.id !== id)
        if (next.length === 0) {
          const fresh = newConversation()
          setActiveId(fresh.id)
          return [fresh]
        }
        if (activeId === id) setActiveId(next[0].id)
        return next
      })
    },
    [activeId],
  )

  const clearActiveConversation = useCallback(() => {
    updateConv(activeConversation.id, (c) => ({ ...c, messages: [], updatedAt: Date.now() }))
  }, [activeConversation.id, updateConv])

  return (
    <AssistantContext.Provider
      value={{
        isOpen,
        openPanel: () => setIsOpen(true),
        closePanel: () => setIsOpen(false),
        togglePanel: () => setIsOpen((v) => !v),
        conversations,
        activeId: activeConversation.id,
        activeConversation,
        draft,
        setDraft,
        streaming,
        sendMessage,
        stopGeneration,
        createConversation,
        selectConversation: setActiveId,
        renameConversation,
        deleteConversation,
        clearActiveConversation,
        resolveApproval,
      }}
    >
      {children}
    </AssistantContext.Provider>
  )
}

export function useAssistant() {
  const ctx = useContext(AssistantContext)
  if (!ctx) throw new Error('useAssistant must be used inside AssistantProvider')
  return ctx
}
