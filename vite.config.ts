import { thirdPartyNotices } from './scripts/third-party-notices'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const packageInfo = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const { dictionaryResponse }: {
  dictionaryResponse: (url: URL, version: string) => Promise<Response> | undefined
} = createRequire(import.meta.url)('./shared/dictionaryProxy.cjs')

function dictionaryRoutes(): Plugin {
  return {
    name: 'dictionary-routes',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET') return next()
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const task = dictionaryResponse(url, packageInfo.version)
          if (!task) return next()
          const response = await task
          const body = Buffer.from(await response.arrayBuffer())
          res.statusCode = response.status
          response.headers.forEach((value, key) => res.setHeader(key, value))
          res.end(body)
        } catch {
          res.statusCode = 502
          res.end('Unable to load resource')
        }
      })
    },
  }
}

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(packageInfo.version) },
  plugins: [react(), dictionaryRoutes(), thirdPartyNotices()],
  server: { port: 3000 },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
})
