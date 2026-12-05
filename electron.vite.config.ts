import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Entries use electron-vite defaults: src/main/index.ts, src/preload/index.ts, src/renderer/index.html.
// Main and preload build to CommonJS (the sandboxed preload requires it); the renderer bundles React.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    build: { minify: true }
  }
})
