import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = import.meta.dirname

/** `<!-- include sections/hero -->` becomes src/landing/sections/hero/section.html, so the copy ships in the page. */
const sections: Plugin = {
  name: 'landing-sections',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html.replace(/<!-- include (sections\/[\w-]+) -->/g, (_, name: string) =>
        readFileSync(resolve(root, 'src/landing', name, 'section.html'), 'utf8')),
  },
  handleHotUpdate({ file, server }) {
    if (file.endsWith('section.html')) server.ws.send({ type: 'full-reload' })
  },
}

// The API only accepts requests from ports 5173 and 4173, so fail instead of moving to another port.
export default defineConfig({
  appType: 'mpa',
  plugins: [sections, react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: { rollupOptions: { input: { landing: resolve(root, 'index.html'), app: resolve(root, 'app/index.html') } } },
})
