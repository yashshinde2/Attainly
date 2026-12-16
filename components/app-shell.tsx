'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { PortalShell } from '@/components/shared/portal-shell'
import { type NavGroupConfig, type PortalType } from '@/lib/portal-navigation'

const PortalShellContext = createContext(false)

export function usePortalShellActive() {
  return useContext(PortalShellContext)
}

export function useInsidePortalShell() {
  return useContext(PortalShellContext)
}

export function AppShell({
  portal,
  navGroups,
  institutionName,
  userName,
  userEmail,
  roleLabel,
  academicYearLabel,
  children,
}: {
  portal: PortalType
  navGroups: NavGroupConfig[]
  institutionName: string
  userName: string
  userEmail: string
  roleLabel: string
  academicYearLabel?: string | null
  children: ReactNode
}) {
  return (
    <PortalShellContext.Provider value={true}>
      <PortalShell
        portal={portal}
        navGroups={navGroups}
        institutionName={institutionName}
        userName={userName}
        userEmail={userEmail}
        roleLabel={roleLabel}
        academicYearLabel={academicYearLabel ?? null}
      >
        {children}
      </PortalShell>
    </PortalShellContext.Provider>
  )
}
