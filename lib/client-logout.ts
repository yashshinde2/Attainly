'use client'

import { clearAllAttainlyDrafts } from '@/components/shared/smart-evidence-uploader'

export const AUTH_CHANNEL_NAME = 'attainly-auth'
export const AUTH_SYNC_STORAGE_KEY = 'attainly-auth-sync'
export const AUTH_HB_STORAGE_KEY = 'attainly-auth-hb-ts'

export type SharedLogoutStatus = 'idle' | 'pending' | 'error'

export interface SharedLogoutSnapshot {
  status: SharedLogoutStatus
  concealed: boolean
  errorMessage: string
  reason: 'manual' | 'idle' | 'expired'
  sessionId: string | null
}

let logoutEpoch = 0
let inFlightLogout = false
let snapshot: SharedLogoutSnapshot = {
  status: 'idle',
  concealed: false,
  errorMessage: '',
  reason: 'manual',
  sessionId: null,
}
const listeners = new Set<() => void>()

function emitSnapshot(next: Partial<SharedLogoutSnapshot>) {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeSharedLogoutState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getSharedLogoutSnapshot(): SharedLogoutSnapshot {
  return snapshot
}

export function setActiveSessionId(sessionId: string | null): void {
  if (snapshot.sessionId !== sessionId && !snapshot.concealed) {
    snapshot = { ...snapshot, sessionId }
  }
}

export function lockViewForExternalLogout(): void {
  logoutEpoch += 1
  emitSnapshot({
    status: 'pending',
    concealed: true,
    errorMessage: '',
  })
}

export function getLogoutEpoch(): number {
  return logoutEpoch
}

export function isLogoutInProgress(): boolean {
  return inFlightLogout || snapshot.concealed
}

export function broadcastOpaqueAuthSync(
  payload:
    | { type: 'LOGOUT'; sessionId: string | null; ts: number }
    | { type: 'LOGIN'; sessionId?: string | null; ts: number }
    | { type: 'HEARTBEAT_ACK'; sessionId: string; lastActivityAt: number; ts: number },
): void {
  const serialized = JSON.stringify(payload)
  try {
    localStorage.setItem(AUTH_SYNC_STORAGE_KEY, serialized)
  } catch {
    // Ignore storage restriction
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME)
      ch.postMessage(serialized)
      ch.close()
    }
  } catch {
    // Ignore BroadcastChannel restriction
  }
}

export async function purgeAttainlyOwnedCaches(): Promise<void> {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const names = await window.caches.keys()
      await Promise.all(
        names
          .filter((name) => name.toLowerCase().startsWith('attainly-'))
          .map((name) => window.caches.delete(name)),
      )
    }
  } catch {
    // Non-fatal
  }
}

export async function performCentralizedLogout(options?: {
  reason?: 'manual' | 'idle' | 'expired'
  sessionId?: string | null
  onConceal?: () => void
  onError?: (message: string) => void
}): Promise<boolean> {
  if (inFlightLogout) return false
  inFlightLogout = true
  logoutEpoch += 1
  const reason = options?.reason ?? snapshot.reason ?? 'manual'
  const sessionId = options?.sessionId ?? snapshot.sessionId ?? null

  emitSnapshot({
    status: 'pending',
    concealed: true,
    errorMessage: '',
    reason,
    sessionId,
  })
  options?.onConceal?.()

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.attainlyLoggingOut = 'true'
  }

  let isStaleSession = false
  try {
    const res = await fetch('/api/auth/logout', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sessionId ? { expectedSessionId: sessionId } : {}),
    })
    if (!res.ok && res.status !== 401) {
      const msg = 'Sign-out could not be confirmed by the server. Protected content remains locked — please retry.'
      emitSnapshot({ status: 'error', concealed: true, errorMessage: msg })
      options?.onError?.(msg)
      return false
    }
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { staleSession?: boolean } | null
      isStaleSession = Boolean(data?.staleSession)
    }
  } catch {
    const msg = 'Network error while signing out. Protected view remains locked — please retry.'
    emitSnapshot({ status: 'error', concealed: true, errorMessage: msg })
    options?.onError?.(msg)
    return false
  } finally {
    inFlightLogout = false
  }

  // H01: Do NOT broadcast LOGOUT or clear newer account drafts/caches when this tab was stale
  if (isStaleSession) {
    window.location.replace('/login?reason=expired')
    return true
  }

  clearAllAttainlyDrafts()
  broadcastOpaqueAuthSync({
    type: 'LOGOUT',
    sessionId,
    ts: Date.now(),
  })

  // Fire-and-forget owned cache cleanup without blocking navigation
  void purgeAttainlyOwnedCaches()

  const target = reason === 'manual' ? '/login' : `/login?reason=${reason}`
  window.location.replace(target)
  return true
}
