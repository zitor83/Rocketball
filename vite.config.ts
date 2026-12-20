import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Rocketball — Rocket League Lucas',
        short_name: 'Rocketball',
        description: 'Juego web 3D estilo Rocket League (3 contra 3 contra IA) para móvil y tablet.',
        theme_color: '#0b1224',
        background_color: '#0b1224',
        display: 'standalone',
        orientation: 'landscape',
        start_url: './',
        scope: './',
        lang: 'es',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,glb,wasm}'],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.ts'],
  },
} as never);
