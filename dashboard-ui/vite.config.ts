import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: here,
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: path.join(here, '..', 'dist', 'dashboard-ui'), emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 900 },
})
