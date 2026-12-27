import withPWAInit, { runtimeCaching as defaultRuntimeCaching } from '@ducanh2912/next-pwa'

const withPWA = withPWAInit({
  dest: 'public',
  register: false,
  reloadOnOnline: false,
  disable: process.env.NODE_ENV !== 'production',
  fallbacks: { document: '/offline.html' },
  // Never cache authenticated institutional portals, private documents, or API responses offline
  workboxOptions: {
    skipWaiting: true,
    clientsClaim: true,
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      {
        urlPattern: ({ url }) =>
          url.pathname === '/' ||
          url.pathname.startsWith('/maintenance') ||
          url.pathname.startsWith('/admin') ||
          url.pathname.startsWith('/student') ||
          url.pathname.startsWith('/faculty') ||
          url.pathname.startsWith('/change-password') ||
          url.pathname.startsWith('/login'),
        handler: 'NetworkOnly',
        options: { precacheFallback: { fallbackURL: '/offline.html' } },
      },
      {
        urlPattern: ({ url }) => url.pathname.startsWith('/api'),
        handler: 'NetworkOnly',
      },
      ...defaultRuntimeCaching,
    ],
  },
})

/** @type {import('next').NextConfig} */
const nextConfig = {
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
  headers: async () => [{
    source: '/:path*',
    headers: [
      {
        key: 'Content-Security-Policy',
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://va.vercel-scripts.com",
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
