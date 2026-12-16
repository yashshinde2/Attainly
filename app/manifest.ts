import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Attainly — Engineering College Portal',
    short_name: 'Attainly',
    description: 'A connected workspace for engineering college communities.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f5f6f9',
    theme_color: '#172035',
    icons: [
      { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
