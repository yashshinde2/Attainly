import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { ThemeProvider } from '@/components/theme-provider'
import { AssistantProvider } from '@/components/assistant/assistant-context'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'Attainly — Engineering College Portal', template: '%s | Attainly' },
  description: 'A connected workspace for engineering college students, faculty, and administrators.',
  applicationName: 'Attainly',
  manifest: '/manifest.webmanifest',
  generator: 'Next.js',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Attainly',
  },
  icons: {
    icon: [
      { url: '/attainly-mark.svg?v=2', type: 'image/svg+xml' },
      { url: '/favicon.ico?v=2', sizes: '16x16 32x32 48x48' },
      { url: '/icon-192x192.png?v=2', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png?v=2', sizes: '512x512', type: 'image/png' },
      { url: '/icon.png?v=2', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.ico?v=2',
    apple: [{ url: '/apple-touch-icon.png?v=2', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7f2' },
    { media: '(prefers-color-scheme: dark)', color: '#111827' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const registerServiceWorker = process.env.NODE_ENV === 'production'
    ? `if ('serviceWorker' in navigator) {
      const register = async () => {
        try {
          await navigator.serviceWorker.register('/sw.js')
        } catch (error) {
          if (error?.name === 'AbortError' && !navigator.serviceWorker.controller) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            try {
              await navigator.serviceWorker.register('/sw.js')
            } catch (retryError) {
              if (retryError?.name !== 'AbortError') console.error('Service worker registration failed', retryError)
            }
          } else if (error?.name !== 'AbortError') {
            console.error('Service worker registration failed', error)
          }
        }
      }
      window.addEventListener('load', register, { once: true })
    }`
    : ''

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(window.__attainlyPwaInit)return;window.__attainlyPwaInit=true;window.__attainlyDeferredInstallPrompt=null;window.__attainlyAppInstalled=false;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__attainlyDeferredInstallPrompt=e;window.dispatchEvent(new Event('attainly:pwa-prompt-ready'));});window.addEventListener('appinstalled',function(){window.__attainlyDeferredInstallPrompt=null;window.__attainlyAppInstalled=true;window.dispatchEvent(new Event('attainly:pwa-installed'));});}catch(_){}})();`,
          }}
        />
        {registerServiceWorker && <script dangerouslySetInnerHTML={{ __html: registerServiceWorker }} />}
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <AssistantProvider>{children}</AssistantProvider>
          {process.env.VERCEL === '1' && <Analytics />}
        </ThemeProvider>
      </body>
    </html>
  )
}
