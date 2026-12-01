'use client'

import { signIn } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { resolvePostLoginDestination } from '@/lib/auth-redirect'

const AUTH_TIMEOUT_MS = 20_000

export function LoginForm() {
  const searchParams = useSearchParams()
  const submittingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const [activeRole, setActiveRole] = useState<'admin' | 'faculty' | 'student' | null>(null)
  const [error, setError] = useState('')

  const resetPending = () => {
    submittingRef.current = false
    setPending(false)
    setActiveRole(null)
  }

  async function handleLogin(email: string, password: string, role?: 'admin' | 'faculty' | 'student') {
    if (submittingRef.current) return
    submittingRef.current = true
    setPending(true)
    if (role) setActiveRole(role)
    setError('')

    try {
      const result = await Promise.race([
        signIn('credentials', {
          email,
          password,
          redirect: false,
        }),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('AUTH_TIMEOUT')), AUTH_TIMEOUT_MS),
        ),
      ])

      if (!result || result.error || result.ok === false) {
        setError(
          result?.error === 'SERVICE_UNAVAILABLE'
            ? 'Authentication service is temporarily busy. Please try again in a moment.'
            : 'Email or password was not recognized.',
        )
        resetPending()
        return
      }

      // Confirm session establishment from server-signed JWT cookie before navigating
      const sessionRes = await fetch('/api/auth/session', { cache: 'no-store' })
      const session = (await sessionRes.json().catch(() => null)) as {
        user?: { id?: string; roleKey?: string; mustChangePassword?: boolean }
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

      // Guard against browser-aborted navigation leaving button stuck
      window.setTimeout(resetPending, 12_000)
      window.location.assign(destination)
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'AUTH_TIMEOUT'
          ? 'Sign-in timed out. Please check your connection and try again.'
          : 'Sign-in is temporarily unavailable. Please try again.',
      )
      resetPending()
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
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="email" className="text-sm font-medium">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="username"
            className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-medium">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <button
          type="submit"
          disabled={pending}
          className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition active:scale-[0.98] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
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
    </div>
  )
}
