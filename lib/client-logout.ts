'use client'

import { clearAllAttainlyDrafts } from '@/components/shared/smart-evidence-uploader'

export const AUTH_CHANNEL_NAME = 'attainly-auth'
export const AUTH_SYNC_STORAGE_KEY = 'attainly-auth-sync'
export const AUTH_HB_STORAGE_KEY = 'attainly-auth-hb-ts'

let logoutEpoch = 0
let inFlightLogout = false

export function getLogoutEpoch(): number {
  return logoutEpoch
}

export function isLogoutInProgress(): boolean {
  return inFlightLogout
}

export function broadcastOpaqueAuthSync(
  payload:
    | { type: 'LOGOUT'; sessionId: string | null; ts: number }
    | { type: 'LOGIN'; sessionId?: string | null; ts: number }
    | { type: 'ACTIVITY'; sessionId: string; lastActivityAt: number; ts: number },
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
  inFlightLogout = true
  logoutEpoch += 1
  options?.onConceal?.()

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.attainlyLoggingOut = 'true'
  }

  try {
    const res = await fetch('/api/auth/logout', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
    })
    if (!res.ok && res.status !== 401) {
      options?.onError?.('Sign-out could not be confirmed by the server. Please retry.')
      return false
    }
  } catch {
    options?.onError?.('Network error while signing out. Protected view remains locked — please retry.')
    return false
  }

  clearAllAttainlyDrafts()
  broadcastOpaqueAuthSync({
    type: 'LOGOUT',
    sessionId: options?.sessionId ?? null,
    ts: Date.now(),
  })

  // Fire-and-forget owned cache cleanup without blocking navigation
  void purgeAttainlyOwnedCaches()

  const reason = options?.reason ?? 'manual'
  const target = reason === 'manual' ? '/login' : `/login?reason=${reason}`
  window.location.replace(target)
  return true
}
