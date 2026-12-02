import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import { ThemeProvider } from '@/components/theme-provider'
import './globals.css'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
})

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
})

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
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
      { url: '/icon.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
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
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(window.__attainlyPwaInit)return;window.__attainlyPwaInit=true;window.__attainlyDeferredInstallPrompt=null;window.__attainlyAppInstalled=false;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__attainlyDeferredInstallPrompt=e;window.dispatchEvent(new Event('attainly:pwa-prompt-ready'));});window.addEventListener('appinstalled',function(){window.__attainlyDeferredInstallPrompt=null;window.__attainlyAppInstalled=true;window.dispatchEvent(new Event('attainly:pwa-installed'));});}catch(_){}})();`,
          }}
        />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          {process.env.VERCEL === '1' && <Analytics />}
        </ThemeProvider>
      </body>
    </html>
  )
}
