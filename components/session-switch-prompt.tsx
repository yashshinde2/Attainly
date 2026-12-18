'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { performCentralizedLogout } from '@/lib/client-logout'

export function SessionSwitchPrompt({
  name,
  roleKey,
  portalUrl,
}: {
  name: string
  roleKey: string
  portalUrl: string
}) {
  const [error, setError] = useState('')
  const [isSigningOut, setIsSigningOut] = useState(false)

  const roleLabel =
    roleKey === 'INSTITUTION_ADMIN'
      ? 'Admin'
      : roleKey === 'DEPARTMENT_COORDINATOR'
        ? 'Coordinator'
        : roleKey === 'FACULTY'
          ? 'Faculty'
          : 'Student'

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border bg-background p-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Active session</p>
        <p className="mt-1 text-base font-semibold text-foreground">{name}</p>
        <span className="mt-1.5 inline-block rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
          {roleLabel}
        </span>
      </div>

      <div className="flex flex-col gap-2 pt-2">
        <a href={portalUrl} className="rounded-xl bg-primary px-4 py-2.5 text-center text-sm font-semibold text-primary-foreground">
          Open {roleLabel} workspace &rarr;
        </a>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button
          type="button"
          disabled={isSigningOut}
          onClick={async () => {
            setIsSigningOut(true)
            setError('')
            const ok = await performCentralizedLogout({
              reason: 'manual',
              onError: (msg) => {
                setError(msg)
                setIsSigningOut(false)
              },
            })
            if (!ok) {
              setIsSigningOut(false)
            }
          }}
          className="flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          {isSigningOut ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              <span>Signing out…</span>
            </>
          ) : (
            <span>Sign out &amp; switch account</span>
          )}
        </button>
      </div>
    </div>
  )
}
