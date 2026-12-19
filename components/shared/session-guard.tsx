'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Lock, LogOut, RefreshCw, WifiOff } from 'lucide-react'
import { clearAllAttainlyDrafts } from '@/components/shared/smart-evidence-uploader'
import {
  AUTH_CHANNEL_NAME,
  AUTH_HB_STORAGE_KEY,
  AUTH_SYNC_STORAGE_KEY,
  broadcastOpaqueAuthSync,
  getLogoutEpoch,
  getSharedLogoutSnapshot,
  isLogoutInProgress,
  lockViewForExternalLogout,
  performCentralizedLogout,
  purgeAttainlyOwnedCaches,
  setActiveSessionId,
  subscribeSharedLogoutState,
  type SharedLogoutSnapshot,
} from '@/lib/client-logout'
import {
  SESSION_HEARTBEAT_MIN_INTERVAL_MS,
  SESSION_INACTIVITY_LIMIT_MS,
  SESSION_INACTIVITY_WARNING_MS,
} from '@/lib/session-policy'

const MAX_INIT_FAILURES = 3
const BROADCAST_THROTTLE_MS = 10_000

interface SessionActivitySnapshot {
  authenticated: boolean
  sessionId?: string
  issuedAt?: number
  lastActivityAt?: number
  expiresAt?: number
  serverNow?: number
}

function setBackgroundInert(inert: boolean) {
  if (typeof document === 'undefined') return
  const targets = document.querySelectorAll('header, main, nav, footer')
  for (const el of targets) {
    if (el.closest('[data-attainly-session-overlay]')) continue
    if (inert) {
      el.setAttribute('inert', '')
      el.setAttribute('aria-hidden', 'true')
    } else {
      el.removeAttribute('inert')
      el.removeAttribute('aria-hidden')
    }
  }
}

export function SessionGuard() {
  const sessionIdRef = useRef<string | null>(null)
  // H03: Strictly separate server-confirmed activity from provisional browser input
  const serverConfirmedActivityRef = useRef<number>(Date.now())
  const lastProvisionalInputRef = useRef<number>(0)
  const lastBroadcastRef = useRef<number>(0)
  const expiresAtRef = useRef<number>(Date.now() + 60 * 60 * 1000)
  const clockOffsetRef = useRef<number>(0)
  const lastLocalHbRef = useRef<number>(0)
  const initializedRef = useRef<boolean>(false)
  const initFailuresRef = useRef<number>(0)

  const [logoutState, setLogoutState] = useState<SharedLogoutSnapshot>(() => getSharedLogoutSnapshot())
  const [initLocked, setInitLocked] = useState(false)
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null)
  const [heartbeatPending, setHeartbeatPending] = useState(false)
  const [heartbeatError, setHeartbeatError] = useState('')
  const staySignedInRef = useRef<HTMLButtonElement | null>(null)
  const retryLogoutRef = useRef<HTMLButtonElement | null>(null)
  const retryInitRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    setLogoutState(getSharedLogoutSnapshot())
    return subscribeSharedLogoutState(() => {
      setLogoutState(getSharedLogoutSnapshot())
    })
  }, [])

  // H05: Make background content inert & move focus when locked/concealed
  useEffect(() => {
    const locked = logoutState.concealed || initLocked
    setBackgroundInert(locked)
    if (logoutState.concealed && logoutState.status === 'error') {
      retryLogoutRef.current?.focus()
    } else if (initLocked) {
      retryInitRef.current?.focus()
    }
    return () => {
      if (!locked) setBackgroundInert(false)
    }
  }, [initLocked, logoutState.concealed, logoutState.status])

  const serverNow = useCallback(() => Date.now() + clockOffsetRef.current, [])

  const triggerLogout = useCallback(async (reason: 'manual' | 'idle' | 'expired') => {
    await performCentralizedLogout({
      reason,
      sessionId: sessionIdRef.current,
    })
  }, [])

  const syncFromServer = useCallback(async (): Promise<SessionActivitySnapshot | null> => {
    const epochAtStart = getLogoutEpoch()
    try {
      const res = await fetch('/api/auth/session-activity', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (epochAtStart !== getLogoutEpoch() || isLogoutInProgress()) return null
      if (res.status === 401) {
        lockViewForExternalLogout()
        clearAllAttainlyDrafts()
        void purgeAttainlyOwnedCaches()
        window.location.replace('/login?reason=expired')
        return null
      }
      if (!res.ok) {
        if (!initializedRef.current) {
          initFailuresRef.current += 1
          if (initFailuresRef.current >= MAX_INIT_FAILURES) setInitLocked(true)
        }
        return null
      }
      const data = (await res.json()) as SessionActivitySnapshot
      if (epochAtStart !== getLogoutEpoch() || isLogoutInProgress()) return null
      if (
        data.authenticated &&
        data.sessionId &&
        typeof data.lastActivityAt === 'number' &&
        typeof data.expiresAt === 'number'
      ) {
        if (typeof data.serverNow === 'number') {
          clockOffsetRef.current = data.serverNow - Date.now()
        }
        sessionIdRef.current = data.sessionId
        setActiveSessionId(data.sessionId)
        serverConfirmedActivityRef.current = initializedRef.current
          ? Math.max(serverConfirmedActivityRef.current, data.lastActivityAt)
          : data.lastActivityAt
        expiresAtRef.current = data.expiresAt
        initializedRef.current = true
        initFailuresRef.current = 0
        setInitLocked(false)
        return data
      }
    } catch {
      // H02: Bound initialization failures so protected content cannot remain visible indefinitely offline
      if (!initializedRef.current) {
        initFailuresRef.current += 1
        if (initFailuresRef.current >= MAX_INIT_FAILURES) setInitLocked(true)
      }
    }
    return null
  }, [])

  const sendHeartbeat = useCallback(
    async (fromWarningButton = false) => {
      if (isLogoutInProgress()) return
      const epochAtStart = getLogoutEpoch()
      if (fromWarningButton) {
        setHeartbeatPending(true)
        setHeartbeatError('')
      }
      try {
        const res = await fetch('/api/auth/session-activity', {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
        })
        if (epochAtStart !== getLogoutEpoch() || isLogoutInProgress()) return
        if (res.status === 401) {
          await triggerLogout('expired')
          return
        }
        if (!res.ok) {
          if (fromWarningButton) {
            setHeartbeatError('Could not confirm session with server. Please retry.')
          }
          return
        }
        const data = (await res.json()) as {
          ok?: boolean
          sessionId?: string
          lastActivityAt?: number
          expiresAt?: number
          serverNow?: number
        }
        if (epochAtStart !== getLogoutEpoch() || isLogoutInProgress()) return
        if (data.ok && typeof data.lastActivityAt === 'number') {
          if (typeof data.serverNow === 'number') {
            clockOffsetRef.current = data.serverNow - Date.now()
          }
          serverConfirmedActivityRef.current = data.lastActivityAt
          if (typeof data.expiresAt === 'number') {
            expiresAtRef.current = data.expiresAt
          }
          if (data.sessionId) {
            sessionIdRef.current = data.sessionId
            setActiveSessionId(data.sessionId)
            const nowMs = Date.now()
            if (fromWarningButton || nowMs - lastBroadcastRef.current >= BROADCAST_THROTTLE_MS) {
              lastBroadcastRef.current = nowMs
              broadcastOpaqueAuthSync({
                type: 'HEARTBEAT_ACK',
                sessionId: data.sessionId,
                lastActivityAt: data.lastActivityAt,
                ts: nowMs,
              })
            }
            try {
              localStorage.setItem(AUTH_HB_STORAGE_KEY, String(nowMs))
            } catch {
              // Ignore
            }
          }
          setSecondsRemaining(null)
          setHeartbeatError('')
        }
      } catch {
        if (fromWarningButton) {
          setHeartbeatError('Network error while extending session. Please retry.')
        }
      } finally {
        if (fromWarningButton) setHeartbeatPending(false)
      }
    },
    [triggerLogout],
  )

  useEffect(() => {
    void syncFromServer()

    const handleSyncPayload = (raw: string | null) => {
      if (!raw) return
      try {
        const parsed = JSON.parse(raw) as {
          type?: string
          sessionId?: string | null
          lastActivityAt?: number
        }
        if (parsed.type === 'LOGOUT') {
          if (!parsed.sessionId || !sessionIdRef.current || parsed.sessionId === sessionIdRef.current) {
            lockViewForExternalLogout()
            clearAllAttainlyDrafts()
            void purgeAttainlyOwnedCaches()
            window.location.replace('/login?reason=expired')
          }
        } else if (
          parsed.type === 'HEARTBEAT_ACK' &&
          parsed.sessionId &&
          sessionIdRef.current &&
          parsed.sessionId === sessionIdRef.current &&
          typeof parsed.lastActivityAt === 'number'
        ) {
          if (parsed.lastActivityAt > serverConfirmedActivityRef.current) {
            serverConfirmedActivityRef.current = parsed.lastActivityAt
            setSecondsRemaining(null)
          }
        } else if (parsed.type === 'LOGIN') {
          if (!parsed.sessionId || (sessionIdRef.current && parsed.sessionId !== sessionIdRef.current)) {
            lockViewForExternalLogout()
            window.location.reload()
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_SYNC_STORAGE_KEY) handleSyncPayload(e.newValue)
    }
    window.addEventListener('storage', onStorage)

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME)
      channel.onmessage = (event) => handleSyncPayload(typeof event.data === 'string' ? event.data : null)
    }

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void syncFromServer()
    }
    window.addEventListener('pageshow', onPageShow)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncFromServer()
    }
    document.addEventListener('visibilitychange', onVisibility)

    const onOnline = () => {
      void syncFromServer()
    }
    window.addEventListener('online', onOnline)

    const onActivity = () => {
      if (isLogoutInProgress() || !initializedRef.current) return
      const now = serverNow()
      const confirmedIdleMs = now - serverConfirmedActivityRef.current
      if (confirmedIdleMs >= SESSION_INACTIVITY_LIMIT_MS - SESSION_INACTIVITY_WARNING_MS) {
        return
      }
      lastProvisionalInputRef.current = now

      const clientNow = Date.now()
      let sharedHbTs = lastLocalHbRef.current
      try {
        const stored = Number(localStorage.getItem(AUTH_HB_STORAGE_KEY) || '0')
        if (Number.isFinite(stored)) sharedHbTs = Math.max(sharedHbTs, stored)
      } catch {
        // Ignore
      }
      if (clientNow - sharedHbTs >= SESSION_HEARTBEAT_MIN_INTERVAL_MS) {
        lastLocalHbRef.current = clientNow
        try {
          localStorage.setItem(AUTH_HB_STORAGE_KEY, String(clientNow))
        } catch {
          // Ignore
        }
        void sendHeartbeat(false)
      }
    }

    const activityEvents = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    for (const evt of activityEvents) {
      window.addEventListener(evt, onActivity, { passive: true })
    }

    let checkingExpiry = false
    const intervalId = window.setInterval(() => {
      if (isLogoutInProgress()) return
      if (!initializedRef.current) {
        if (!checkingExpiry && initFailuresRef.current < MAX_INIT_FAILURES) {
          checkingExpiry = true
          void syncFromServer().finally(() => {
            checkingExpiry = false
          })
        }
        return
      }
      const now = serverNow()
      if (now >= expiresAtRef.current) {
        void triggerLogout('expired')
        return
      }
      // H03: Warning & expiration strictly use server-confirmed activity
      const idleMs = now - serverConfirmedActivityRef.current
      if (idleMs >= SESSION_INACTIVITY_LIMIT_MS) {
        if (!checkingExpiry) {
          checkingExpiry = true
          void syncFromServer().then((fresh) => {
            checkingExpiry = false
            if (!fresh) {
              if (serverNow() - serverConfirmedActivityRef.current >= SESSION_INACTIVITY_LIMIT_MS) {
                void triggerLogout('idle')
              }
              return
            }
            if (serverNow() - serverConfirmedActivityRef.current >= SESSION_INACTIVITY_LIMIT_MS) {
              void triggerLogout('idle')
            } else {
              setSecondsRemaining(null)
            }
          })
        }
        return
      }
      const warnThreshold = SESSION_INACTIVITY_LIMIT_MS - SESSION_INACTIVITY_WARNING_MS
      if (idleMs >= warnThreshold) {
        const sec = Math.max(1, Math.ceil((SESSION_INACTIVITY_LIMIT_MS - idleMs) / 1000))
        setSecondsRemaining((prev) => {
          if (prev === null) {
            window.setTimeout(() => staySignedInRef.current?.focus(), 0)
          }
          return sec
        })
      } else {
        setSecondsRemaining(null)
      }
    }, 1000)

    return () => {
      window.removeEventListener('storage', onStorage)
      channel?.close()
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      for (const evt of activityEvents) {
        window.removeEventListener(evt, onActivity)
      }
      window.clearInterval(intervalId)
    }
  }, [sendHeartbeat, serverNow, syncFromServer, triggerLogout])

  if (logoutState.concealed) {
    return (
      <div
        data-attainly-session-overlay="true"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="session-locked-title"
        className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-6"
      >
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-xl">
          <Lock className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />
          <h2 id="session-locked-title" className="mt-3 text-base font-semibold text-foreground">
            {logoutState.status === 'error' ? 'Sign-out incomplete' : 'Signing out…'}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {logoutState.status === 'error'
              ? logoutState.errorMessage
              : 'Securing your workspace and clearing session credentials.'}
          </p>
          {logoutState.status === 'error' && (
            <button
              ref={retryLogoutRef}
              type="button"
              onClick={() => void triggerLogout(logoutState.reason)}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCw size={15} aria-hidden="true" /> Retry sign out
            </button>
          )}
        </div>
      </div>
    )
  }

  if (initLocked) {
    return (
      <div
        data-attainly-session-overlay="true"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="session-init-title"
        className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-6"
      >
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-xl">
          <WifiOff className="mx-auto h-8 w-8 text-amber-500" aria-hidden="true" />
          <h2 id="session-init-title" className="mt-3 text-base font-semibold text-foreground">
            Unable to verify session
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Protected content is paused until your session can be confirmed with the server.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              ref={retryInitRef}
              type="button"
              onClick={() => {
                initFailuresRef.current = 0
                void syncFromServer()
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshCw size={15} aria-hidden="true" /> Retry verification
            </button>
            <button
              type="button"
              onClick={() => void triggerLogout('manual')}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              <LogOut size={15} aria-hidden="true" /> Sign out
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (secondsRemaining === null) return null

  return (
    <div
      data-attainly-session-overlay="true"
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
          {heartbeatError && (
            <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
              {heartbeatError}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              ref={staySignedInRef}
              type="button"
              disabled={heartbeatPending}
              onClick={() => void sendHeartbeat(true)}
              className="min-h-[38px] rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {heartbeatPending ? 'Confirming…' : 'Stay signed in'}
            </button>
            <button
              type="button"
              onClick={() => void triggerLogout('manual')}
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
