'use client'

import { SessionProvider } from 'next-auth/react'
import { ThemeProvider as NextThemesProvider } from 'next-themes'
import type { ComponentProps } from 'react'
import { PwaInstallProvider } from '@/components/pwa-install-provider'

export function ThemeProvider({ children, ...props }: ComponentProps<typeof NextThemesProvider>) {
  return (
    <SessionProvider refetchOnWindowFocus={false} refetchWhenOffline={false} refetchInterval={0}>
      <NextThemesProvider {...props}>
        <PwaInstallProvider>{children}</PwaInstallProvider>
      </NextThemesProvider>
    </SessionProvider>
  )
}
