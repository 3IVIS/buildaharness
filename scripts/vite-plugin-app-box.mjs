// For the shared-app page (src/app-screen): builds the box's worker into one string (`virtual:app-box`), and writes the
// page's content rules into app.html when it is built.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const ID = 'virtual:app-box'

/** `alias`: the config's own package aliases, so the box holds the same code as the page. */
export function appBox({ entry, frameScript, pagePolicy }) {
  let aliases = []
  return {
    name: 'app-box',
    configResolved(config) { aliases = config.resolve.alias },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    async load(id) {
      if (id !== `\0${ID}`) return undefined
      const result = await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        metafile: true,
        logLevel: 'silent',
        plugins: [{
          name: 'vite-aliases',
          setup(b) {
            b.onResolve({ filter: /^@buildaharness\// }, (args) => {
              const found = aliases.find((a) => typeof a.find === 'string' && (args.path === a.find || args.path.startsWith(`${a.find}/`)))
              return found ? { path: found.replacement + args.path.slice(found.find.length) } : undefined
            })
          },
        }],
      })
      for (const input of Object.keys(result.metafile.inputs)) if (!input.includes('node_modules')) this.addWatchFile(resolve(input))
      return `export default ${JSON.stringify(result.outputFiles[0].text)}`
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        // only the built page: the dev server injects scripts of its own
        if (!context.bundle || !context.filename.endsWith('/app.html')) return html
        const hash = createHash('sha256').update(readFileSync(frameScript, 'utf8')).digest('base64')
        return { html, tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: pagePolicy(hash) }, injectTo: 'head-prepend' }] }
      },
    },
  }
}
