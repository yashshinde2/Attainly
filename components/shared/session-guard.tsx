'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'
import { AlertTriangle, LogOut } from 'lucide-react'
import { clearAllAttainlyDrafts } from '@/components/shared/smart-evidence-uploader'
import {
  SESSION_HEARTBEAT_MIN_INTERVAL_MS,
  SESSION_INACTIVITY_LIMIT_MS,
  SESSION_INACTIVITY_WARNING_MS,
} from '@/lib/session-policy'

const AUTH_CHANNEL_NAME = 'attainly-auth'
const AUTH_STORAGE_KEY = 'attainly-auth-event'

export function broadcastAuthEvent(type: 'LOGOUT' | 'LOGIN', userEmail?: string) {
  const payload = JSON.stringify({ type, userEmail: userEmail ?? null, ts: Date.now() })
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, payload)
  } catch {
    // Ignore storage restriction
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME)
      ch.postMessage(payload)
      ch.close()
    }
  } catch {
    // Ignore BroadcastChannel restriction
  }
}

export async function purgeSensitiveRuntimeCaches() {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const names = await window.caches.keys()
      await Promise.all(
        names
          .filter((name) => !name.includes('static') && !name.includes('image') && !name.includes('font'))
          .map((name) => window.caches.delete(name)),
      )
    }
  } catch {
    // Non-fatal
  }
}

export function SessionGuard({ userEmail }: { userEmail: string }) {
  const lastActivityRef = useRef<number>(Date.now())
  const lastHeartbeatRef = useRef<number>(Date.now())
  const signingOutRef = useRef(false)
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null)

  const performSignOut = useCallback(async (reason: 'idle' | 'expired' | 'manual' = 'manual') => {
    if (signingOutRef.current) return
    signingOutRef.current = true
    clearAllAttainlyDrafts()
    await purgeSensitiveRuntimeCaches()
    broadcastAuthEvent('LOGOUT', userEmail)
    const callbackUrl = reason === 'manual' ? '/login' : `/login?reason=${reason}`
    await signOut({ callbackUrl })
  }, [userEmail])

  const sendHeartbeat = useCallback(async () => {
    const now = Date.now()
    lastActivityRef.current = now
    lastHeartbeatRef.current = now
    setSecondsRemaining(null)
    try {
      const res = await fetch('/api/auth/session-activity', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (res.status === 401) {
        await performSignOut('expired')
      }
    } catch {
      // Transient offline state handled on next check
    }
  }, [performSignOut])

  const verifySessionAlive = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session-activity', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (res.status === 401) {
        clearAllAttainlyDrafts()
        await purgeSensitiveRuntimeCaches()
        window.location.replace('/login?reason=expired')
      }
    } catch {
      // Ignore transient network failure
    }
  }, [])

  useEffect(() => {
    const handleEventPayload = (raw: string | null) => {
      if (!raw || signingOutRef.current) return
      try {
        const parsed = JSON.parse(raw) as { type?: string; userEmail?: string | null }
        if (parsed.type === 'LOGOUT') {
          signingOutRef.current = true
          clearAllAttainlyDrafts()
          void purgeSensitiveRuntimeCaches().finally(() => {
            window.location.replace('/login?reason=expired')
          })
        } else if (parsed.type === 'LOGIN' && parsed.userEmail && parsed.userEmail !== userEmail) {
          // Another account signed in in another tab — prevent stale-account mutations
          window.location.reload()
        }
      } catch {
        // Ignore malformed payloads
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_STORAGE_KEY) {
        handleEventPayload(e.newValue)
      }
    }
    window.addEventListener('storage', onStorage)

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME)
      channel.onmessage = (event) => handleEventPayload(typeof event.data === 'string' ? event.data : null)
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void verifySessionAlive()
      }
    }
    window.addEventListener('pageshow', onPageShow)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void verifySessionAlive()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    const onActivity = () => {
      if (signingOutRef.current) return
      const now = Date.now()
      // Do not auto-dismiss once warning is already visible unless user clicks "Stay signed in"
      if (now - lastActivityRef.current >= SESSION_INACTIVITY_LIMIT_MS - SESSION_INACTIVITY_WARNING_MS) {
        return
      }
      lastActivityRef.current = now
      if (now - lastHeartbeatRef.current >= SESSION_HEARTBEAT_MIN_INTERVAL_MS) {
        lastHeartbeatRef.current = now
        void fetch('/api/auth/session-activity', {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
        }).then((res) => {
          if (res.status === 401) void performSignOut('expired')
        }).catch(() => {})
      }
    }

    const activityEvents = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    for (const evt of activityEvents) {
      window.addEventListener(evt, onActivity, { passive: true })
    }

    const intervalId = window.setInterval(() => {
      if (signingOutRef.current) return
      const idleMs = Date.now() - lastActivityRef.current
      if (idleMs >= SESSION_INACTIVITY_LIMIT_MS) {
        void performSignOut('idle')
        return
      }
      const warnThreshold = SESSION_INACTIVITY_LIMIT_MS - SESSION_INACTIVITY_WARNING_MS
      if (idleMs >= warnThreshold) {
        setSecondsRemaining(Math.max(1, Math.ceil((SESSION_INACTIVITY_LIMIT_MS - idleMs) / 1000)))
      } else {
        setSecondsRemaining(null)
      }
    }, 1000)

    return () => {
      window.removeEventListener('storage', onStorage)
      channel?.close()
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
      for (const evt of activityEvents) {
        window.removeEventListener(evt, onActivity)
      }
      window.clearInterval(intervalId)
    }
  }, [performSignOut, userEmail, verifySessionAlive])

  if (secondsRemaining === null) return null

  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="session-timeout-title"
      className="fixed bottom-20 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-amber-500/40 bg-card p-4 shadow-xl min-[871px]:bottom-6"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
        <div className="flex-1">
          <h2 id="session-timeout-title" className="text-sm font-semibold text-foreground">
            Session expiring in {secondsRemaining}s
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            You will be signed out after 15 minutes of inactivity to protect your account.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void sendHeartbeat()}
              className="min-h-[38px] rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              Stay signed in
            </button>
            <button
              type="button"
              onClick={() => void performSignOut('manual')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <LogOut size={13} aria-hidden="true" /> Sign out
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
