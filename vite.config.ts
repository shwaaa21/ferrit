import react from '@vitejs/plugin-react'
import { unplugin as stylex } from '@stylexjs/unplugin'
import { defineConfig } from 'vitest/config'

// The StyleX dev server hook (CSS hot-reload polling interval) keeps the
// vitest worker alive after tests finish. It isn't needed under vitest —
// only the compile transform matters there — so drop that hook in test env.
// Production build (`vite build`) is unaffected.
const stylexBase = stylex.vite({ useCSSLayers: true }) as never as Record<string, unknown>
const stylexPlugin = (process.env.VITEST === undefined
  ? stylexBase
  : { ...stylexBase, configureServer: undefined }) as never

// https://vite.dev/config/
export default defineConfig({
  // Keep StyleX before React to preserve Fast Refresh.
  plugins: [stylexPlugin, react() as never],
  server: {
    // Dev API (`npm run dev:api`). Same-origin /api keeps the session cookie.
    proxy: {
      "/api": { target: "http://127.0.0.1:3000", changeOrigin: false },
    },
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "test/integration/**/*.test.ts"],
    environment: "node",
    globals: false,
  },
})
