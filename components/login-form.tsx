'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { resolvePostLoginDestination } from '@/lib/auth-redirect'

const AUTH_TIMEOUT_MS = 20_000
const NAV_FALLBACK_MS = 12_000

export function LoginForm() {
  const searchParams = useSearchParams()
  const formRef = useRef<HTMLFormElement | null>(null)
  const submittingRef = useRef(false)
  const attemptIdRef = useRef(0)
  const csrfTokenRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const navTimerRef = useRef<number | null>(null)
  const [pending, setPending] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [activeRole, setActiveRole] = useState<'admin' | 'faculty' | 'student' | null>(null)
  const reasonParam = searchParams.get('reason')
  const [error, setError] = useState(
    reasonParam === 'idle'
      ? 'You were signed out after 15 minutes of inactivity.'
      : reasonParam === 'expired'
        ? 'Your session expired. Please sign in again.'
        : '',
  )

  useEffect(() => {
    const clearCredentials = () => {
      formRef.current?.reset()
      setShowPassword(false)
    }
    clearCredentials()
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearCredentials()
    }
    window.addEventListener('pageshow', onPageShow)

    // Warm CSRF token in background while user reads/types so submit skips 2 sequential Auth.js GETs
    void fetch('/api/auth/csrf', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { csrfToken?: string } | null) => {
        if (data?.csrfToken) csrfTokenRef.current = data.csrfToken
      })
      .catch(() => {})

    return () => {
      window.removeEventListener('pageshow', onPageShow)
      abortRef.current?.abort('UNMOUNT')
      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current)
    }
  }, [])

  const resetPending = () => {
    submittingRef.current = false
    setPending(false)
    setActiveRole(null)
  }

  async function handleLogin(email: string, password: string, role?: 'admin' | 'faculty' | 'student') {
    if (submittingRef.current) return
    submittingRef.current = true
    const attemptId = ++attemptIdRef.current
    setPending(true)
    if (role) setActiveRole(role)
    setError('')

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const timeoutId = window.setTimeout(() => controller.abort('AUTH_TIMEOUT'), AUTH_TIMEOUT_MS)

    try {
      const postCredentials = async (token: string) =>
        fetch('/api/auth/callback/credentials', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            csrfToken: token,
            email,
            password,
            callbackUrl: '/',
            json: 'true',
          }).toString(),
          signal: controller.signal,
        })

      let csrfToken = csrfTokenRef.current
      if (!csrfToken) {
        const csrfRes = await fetch('/api/auth/csrf', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        })
        const csrfJson = (await csrfRes.json().catch(() => null)) as { csrfToken?: string } | null
        csrfToken = csrfJson?.csrfToken ?? null
        if (csrfToken) csrfTokenRef.current = csrfToken
      }

      if (!csrfToken) {
        throw new Error('CSRF_UNAVAILABLE')
      }

      let authRes = await postCredentials(csrfToken)
      if (attemptId !== attemptIdRef.current) return

      let authJson = (await authRes.json().catch(() => null)) as { url?: string } | null
      let parsedUrl: URL | null = null
      if (authJson?.url) {
        try {
          parsedUrl = new URL(authJson.url, window.location.origin)
        } catch {
          parsedUrl = null
        }
      }

      // If NextAuth rejected a stale/missing CSRF token, refresh once and retry
      if (authRes.status === 403 || parsedUrl?.searchParams.get('csrf') === 'true') {
        const csrfRes = await fetch('/api/auth/csrf', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        })
        const csrfJson = (await csrfRes.json().catch(() => null)) as { csrfToken?: string } | null
        if (!csrfJson?.csrfToken) throw new Error('CSRF_UNAVAILABLE')
        csrfTokenRef.current = csrfJson.csrfToken
        authRes = await postCredentials(csrfJson.csrfToken)
        if (attemptId !== attemptIdRef.current) return
        authJson = (await authRes.json().catch(() => null)) as { url?: string } | null
        try {
          parsedUrl = authJson?.url ? new URL(authJson.url, window.location.origin) : null
        } catch {
          parsedUrl = null
        }
      }

      const authError = parsedUrl?.searchParams.get('error') ?? null
      const csrfFailed = parsedUrl?.searchParams.get('csrf') === 'true'

      if (!authRes.ok || authError || csrfFailed) {
        csrfTokenRef.current = null
        setError(
          authError === 'SERVICE_UNAVAILABLE'
            ? 'Authentication service is temporarily busy. Please try again in a moment.'
            : csrfFailed
              ? 'Security token expired. Please try signing in again.'
              : 'Email or password was not recognized.',
        )
        resetPending()
        return
      }

      // Single authoritative session confirmation before navigating
      const sessionRes = await fetch('/api/auth/session', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
      })
      if (attemptId !== attemptIdRef.current) return

      const session = (await sessionRes.json().catch(() => null)) as {
        user?: { id?: string; email?: string; roleKey?: string; mustChangePassword?: boolean }
      } | null

      if (!sessionRes.ok || !session?.user?.id) {
        setError('Session could not be confirmed. Please try signing in again.')
        resetPending()
        return
      }

      const destination = resolvePostLoginDestination({
        roleKey: session.user.roleKey,
        mustChangePassword: session.user.mustChangePassword,
        callbackUrl: searchParams.get('callbackUrl'),
        origin: window.location.origin,
      })

      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current)
      navTimerRef.current = window.setTimeout(() => {
        if (attemptId === attemptIdRef.current) resetPending()
      }, NAV_FALLBACK_MS)
      try {
        localStorage.setItem(
          'attainly-auth-event',
          JSON.stringify({ type: 'LOGIN', userId: session.user.id, userEmail: session.user.email ?? email, ts: Date.now() }),
        )
      } catch {
        // Ignore storage errors in restricted contexts
      }
      window.location.assign(destination)
    } catch (err) {
      if (attemptId !== attemptIdRef.current) return
      if (controller.signal.aborted && controller.signal.reason !== 'AUTH_TIMEOUT') return
      const isTimeout = controller.signal.aborted && controller.signal.reason === 'AUTH_TIMEOUT'
      setError(
        isTimeout
          ? 'Sign-in timed out. Please check your connection and try again.'
          : err instanceof Error && err.message === 'CSRF_UNAVAILABLE'
            ? 'Security token could not be verified. Please refresh and try again.'
            : 'Sign-in is temporarily unavailable. Please try again.',
      )
      resetPending()
    } finally {
      window.clearTimeout(timeoutId)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const email = String(formData.get('email') || '')
    const password = String(formData.get('password') || '')
    await handleLogin(email, password)
  }

  return (
    <div className="flex flex-col gap-6">
      <form ref={formRef} onSubmit={handleSubmit} autoComplete="off" className="flex flex-col gap-4">
        <div>
          <label htmlFor="email" className="text-[15px] font-medium">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="off"
            className="mt-1.5 min-h-[48px] w-full rounded-[11px] border border-input bg-background px-3.5 py-2.5 text-base outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div>
          <label htmlFor="password" className="text-[15px] font-medium">Password</label>
          <div className="relative mt-1.5">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="off"
              className="min-h-[48px] w-full rounded-[11px] border border-input bg-background px-3.5 py-2.5 pr-12 text-base outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-1.5 top-1/2 flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button
          type="submit"
          disabled={pending}
          className="mt-1 flex min-h-[48px] items-center justify-center gap-2 rounded-[11px] bg-primary px-4 py-3 text-base font-semibold text-primary-foreground shadow-sm transition active:scale-[0.98] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending && !activeRole ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              <span>Signing in…</span>
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      {process.env.NEXT_PUBLIC_ENABLE_LOCAL_DEMO_BUTTONS === 'true' && (
        <div className="border-t border-border pt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            1-Click Demo Accounts
          </p>
          <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            Password: <strong className="text-foreground">AttainlyDemo!2026</strong>
          </span>
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => handleLogin('admin@attainly.demo', 'AttainlyDemo!2026', 'admin')}
            className={`flex items-center justify-between rounded-xl border p-2.5 text-left transition active:scale-[0.98] hover:bg-muted ${
              activeRole === 'admin'
                ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                : 'border-border bg-background'
            }`}
          >
            <div>
              <p className="text-xs font-semibold text-foreground">Alex Admin (Institution Admin)</p>
              <p className="text-[11px] text-muted-foreground">admin@attainly.demo</p>
            </div>
            <div className="flex items-center gap-1.5">
              {activeRole === 'admin' ? (
                <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  <Loader2 size={11} className="animate-spin" /> Opening…
                </span>
              ) : (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground">
                  /admin
                </span>
              )}
            </div>
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => handleLogin('faculty@attainly.demo', 'AttainlyDemo!2026', 'faculty')}
            className={`flex items-center justify-between rounded-xl border p-2.5 text-left transition active:scale-[0.98] hover:bg-muted ${
              activeRole === 'faculty'
                ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                : 'border-border bg-background'
            }`}
          >
            <div>
              <p className="text-xs font-semibold text-foreground">Frankie Faculty (Faculty Portal)</p>
              <p className="text-[11px] text-muted-foreground">faculty@attainly.demo</p>
            </div>
            <div className="flex items-center gap-1.5">
              {activeRole === 'faculty' ? (
                <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  <Loader2 size={11} className="animate-spin" /> Opening…
                </span>
              ) : (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground">
                  /faculty
                </span>
              )}
            </div>
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => handleLogin('student@attainly.demo', 'AttainlyDemo!2026', 'student')}
            className={`flex items-center justify-between rounded-xl border p-2.5 text-left transition active:scale-[0.98] hover:bg-muted ${
              activeRole === 'student'
                ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                : 'border-border bg-background'
            }`}
          >
            <div>
              <p className="text-xs font-semibold text-foreground">Sam Student (Student Portal)</p>
              <p className="text-[11px] text-muted-foreground">student@attainly.demo</p>
            </div>
            <div className="flex items-center gap-1.5">
              {activeRole === 'student' ? (
                <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  <Loader2 size={11} className="animate-spin" /> Opening…
                </span>
              ) : (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground">
                  /student
                </span>
              )}
            </div>
          </button>
        </div>
      </div>
      )}
    </div>
  )
}
