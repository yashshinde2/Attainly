'use client'

import { useEffect, useState } from 'react'

// A loading boundary can commit before the page finishes streaming.
// At that point React's navigation transition is no longer pending.
export function SlowPageRecovery() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 5000)
    return () => window.clearTimeout(timer)
  }, [])

  if (!slow) return null
  return (
    <p role="status" className="mb-4 text-sm">
      This page is taking longer than expected.{' '}
      <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>
        Reload page
      </button>
    </p>
  )
}
