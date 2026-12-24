import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'

const archiveAssets = ['worker-bundle.js', 'libarchive.wasm']
const archiveData = (name: string) =>
  readFileSync(new URL('../../node_modules/libarchive.js/dist/' + name, import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  base: './',
  worker: {
    plugins: () => [
      {
        name: 'djvu-canvas',
        resolveId(id) {
          if (id === 'pngjs/browser') return '\0unused-djvu-png'
        },
        load(id) {
          if (id === '\0unused-djvu-png') return 'export default {}'
        },
      },
    ],
  },
  plugins: [
    react(),
    {
      name: 'book-workers',
      configureServer(server) {
        server.middlewares.use('/archive', (req, res, next) => {
          const name = req.url?.slice(1).split('?')[0]
          if (!name || !archiveAssets.includes(name)) return next()
          res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
          res.end(archiveData(name))
        })
      },
      generateBundle() {
        for (const name of archiveAssets)
          this.emitFile({
            type: 'asset',
            fileName: 'archive/' + name,
            source: archiveData(name),
          })
      },
    },
  ],
  build: {
    rolldownOptions: { input: ['workspace.html', 'index.html', 'native.html', 'reader.html', 'print.html'] },
  },
})
