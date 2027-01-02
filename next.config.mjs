import withPWAInit, { runtimeCaching as defaultRuntimeCaching } from '@ducanh2912/next-pwa'

const withPWA = withPWAInit({
  dest: 'public',
  register: false,
  cacheStartUrl: false,
  reloadOnOnline: false,
  disable: process.env.NODE_ENV !== 'production',
  fallbacks: { document: '/offline.html' },
  // Never cache authenticated institutional portals, private documents, or API responses offline
  workboxOptions: {
    skipWaiting: true,
    clientsClaim: true,
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      // Never give the App Router HTML in place of a Flight response.
      // Keep this matcher self-contained for Workbox serialization.
      {
        urlPattern: ({ request, url }) =>
          url.origin === self.location.origin &&
          (request.headers.has('RSC') || url.searchParams.has('_rsc')),
        handler: 'NetworkOnly',
      },
      {
        urlPattern: ({ request, url }) =>
          request.mode === 'navigate' && (
            url.pathname === '/' ||
            url.pathname.startsWith('/verify') ||
            url.pathname.startsWith('/events/public') ||
            url.pathname.startsWith('/responsibilities') ||
            url.pathname.startsWith('/maintenance') ||
            url.pathname.startsWith('/admin') ||
            url.pathname.startsWith('/student') ||
            url.pathname.startsWith('/faculty') ||
            url.pathname.startsWith('/change-password') ||
            url.pathname.startsWith('/login')
          ),
        handler: 'NetworkOnly',
        options: { precacheFallback: { fallbackURL: '/offline.html' } },
      },
      {
        urlPattern: ({ url }) => url.pathname.startsWith('/api') ||
          /^\/(?:verify|events\/public|admin|student|faculty|responsibilities|login|change-password|maintenance)(?:\/|$)/.test(url.pathname) ||
          url.pathname === '/',
        handler: 'NetworkOnly',
      },
      ...defaultRuntimeCaching,
    ],
  },
})

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  turbopack: {},
  compress: true,
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: ['lucide-react', '@base-ui/react'],
  },
  serverExternalPackages: ['exceljs'],
  outputFileTracingIncludes: {
    '/**': ['./certificates/prod-ca-2021.crt'],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: true,
  },
  headers: async () => [
    {
      source: '/ocr/v1/:path*',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    },
    {
      source: '/verify/:path*',
      headers: [
        { key: 'Cache-Control', value: 'private, no-store, no-cache, must-revalidate, max-age=0' },
        { key: 'Pragma', value: 'no-cache' },
        { key: 'Expires', value: '0' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      ],
    },
    {
      source: '/events/public/:path*',
      headers: [
        { key: 'Cache-Control', value: 'private, no-store, no-cache, must-revalidate, max-age=0' },
        { key: 'Pragma', value: 'no-cache' },
        { key: 'Expires', value: '0' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      ],
    },
    {
    source: '/:path*',
    headers: [
      {
        key: 'Content-Security-Policy',
        value: [
          "default-src 'self'",
          process.env.NODE_ENV !== 'production'
            ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://va.vercel-scripts.com"
            : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://va.vercel-scripts.com",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self' data:",
          "connect-src 'self' data: blob: https://vitals.vercel-insights.com https://va.vercel-scripts.com",
          "worker-src 'self'",
          "manifest-src 'self'",
          "frame-src 'self' blob:",
          "object-src 'self' blob:",
          "frame-ancestors 'self'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; '),
      },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ],
  }],
}

export default withPWA(nextConfig)
