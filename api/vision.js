// Vercel function for the #vision demo: challenge, image and verify routes.
// Source: demo/server/vision-api.ts (bundled into ./_lib by scripts/build-demo-api.mjs).
import { join } from 'node:path'
import { createVisionHandlerFromDisk } from './_lib/vision-server.mjs'

export default createVisionHandlerFromDisk(join(process.cwd(), 'demo', 'server', 'pool'))
