#!/usr/bin/env node
/**
 * Local stand-in for the Vercel deployment: serves demo/dist as static files
 * and /api/vision through the SAME bundle Vercel runs (api/vision.js).
 * For e2e checks only:  node demo/server/serve.mjs --port 8799
 * (wrap it in crew's e2e_server.py when a free port + teardown is needed).
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
process.chdir(root) // api/vision.js resolves the pool from process.cwd(), as on Vercel
const { default: vision } = await import('../../api/vision.js')

const dist = join(root, 'demo', 'dist')
const argPort = process.argv.indexOf('--port')
const port = Number(argPort > -1 ? process.argv[argPort + 1] : process.env.PORT || 8799)
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname === '/api/vision') return vision(req, res)
  let path = normalize(join(dist, decodeURIComponent(url.pathname)))
  if (!path.startsWith(dist)) {
    res.statusCode = 403
    return res.end()
  }
  try {
    if ((await stat(path)).isDirectory()) path = join(path, 'index.html')
  } catch {
    if (!extname(path)) path += '.html'
  }
  try {
    const body = await readFile(path)
    res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream')
    res.end(body)
  } catch {
    res.statusCode = 404
    res.end('not found')
  }
}).listen(port, '127.0.0.1', () => console.log(`demo + api on http://127.0.0.1:${port}`))
