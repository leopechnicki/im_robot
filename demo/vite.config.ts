import { defineConfig, type Plugin } from 'vite'
import { resolve } from 'path'
import { readFileSync } from 'fs'

// Read the current package version at build time so the demo never
// drifts from what's actually published on npm.
const pkgJson = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf-8')) as {
  version: string
}

const IMAGE_POOL_PATH = resolve(__dirname, 'server/pool/pool.json')

/** Number of entries in the vision pool manifest; 0 when it is missing, empty or invalid. */
export function visionPoolSize(path = IMAGE_POOL_PATH): number {
  try {
    const data = JSON.parse(readFileSync(path, 'utf-8')) as unknown
    return Array.isArray(data) ? data.length : 0
  } catch {
    return 0
  }
}

/**
 * Strip every `<!-- vision:start --> ... <!-- vision:end -->` block (the
 * #vision section and its nav links) when the image pool manifest is empty,
 * so an empty pool never renders a dead section or a link to it.
 */
export function stripVision(html: string, poolSize: number): string {
  if (poolSize > 0) return html
  return html.replace(/[ \t]*<!-- vision:start -->[\s\S]*?<!-- vision:end -->\n?/g, '')
}

function visionCutLine(): Plugin {
  return {
    name: 'vision-cut-line',
    transformIndexHtml(html) {
      return stripVision(html, visionPoolSize())
    },
  }
}

/** Preload the display face only (DESIGN 3.3); its hashed URL is known after bundling. */
function preloadDisplayFont(): Plugin {
  return {
    name: 'preload-display-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((f) =>
          /space-grotesk-latin-wght-normal.*\.woff2$/.test(f),
        )
        if (!file) return []
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `/${file}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head',
          },
        ]
      },
    },
  }
}

export default defineConfig({
  define: {
    // Injected at build time. Referenced in demo/src/prompt.ts via a
    // matching `declare const __IMROBOT_VERSION__: string`.
    __IMROBOT_VERSION__: JSON.stringify(pkgJson.version),
  },
  plugins: [
    {
      name: 'html-version-inject',
      transformIndexHtml(html) {
        return html.replace(/%IMROBOT_VERSION%/g, pkgJson.version)
      },
    },
    visionCutLine(),
    preloadDisplayFont(),
  ],
  resolve: {
    alias: {
      imrobot: resolve(__dirname, '../src'),
      'imrobot/core': resolve(__dirname, '../src/core'),
      'imrobot/server': resolve(__dirname, '../src/server'),
      'imrobot/web-component': resolve(__dirname, '../src/web-component'),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        docs: resolve(__dirname, 'docs.html'),
      },
    },
  },
})
