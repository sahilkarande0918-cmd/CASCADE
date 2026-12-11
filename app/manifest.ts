import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Cascade: city mobility under failure',
    short_name: 'Cascade',
    description: 'Simulate floods, earthquakes and closures, see who loses access, and plan the recovery. Works offline once opened.',
    start_url: '/mobility',
    display: 'standalone',
    background_color: '#FFF4E8',
    theme_color: '#FFB020',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
