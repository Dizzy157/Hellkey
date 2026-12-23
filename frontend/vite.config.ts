import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createConnection } from 'node:net'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const BACKEND_PORT = 8010
const backendDir = fileURLToPath(new URL('../backend', import.meta.url))

const portInUse = (port: number) =>
  new Promise<boolean>(resolve => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    socket.once('connect', () => {
      socket.end()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

// `npm run dev` also starts the Python backend for video -> MIDI, unless it already runs
function backend(): Plugin {
  let child: ChildProcess | null = null
  return {
    name: 'hellkey-backend',
    apply: 'serve',
    async configureServer() {
      const uvicorn = `${backendDir}/.venv/bin/uvicorn`
      if (!existsSync(uvicorn) || (await portInUse(BACKEND_PORT))) return
      child = spawn(uvicorn, ['main:app', '--port', String(BACKEND_PORT), '--log-level', 'warning'], {
        cwd: backendDir,
        stdio: 'inherit',
      })
      process.once('exit', () => child?.kill())
    },
  }
}

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/; the deploy workflow sets BASE_PATH
  base: process.env.BASE_PATH ?? '/',
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': `http://localhost:${BACKEND_PORT}` },
  },
  plugins: [
    backend(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Hellkey',
        short_name: 'Hellkey',
        description: 'Klavier üben mit fallenden Noten und MIDI-Keyboard',
        lang: 'de',
        display: 'standalone',
        background_color: '#0d0f13',
        theme_color: '#14171d',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // app shell, piano samples and the example song are cached at install, so the app works offline
        globPatterns: ['**/*.{js,css,html,png,mp3}', 'samples/test-c-major.mid'],
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
})
