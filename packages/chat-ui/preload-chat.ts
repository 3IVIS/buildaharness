import type { Plugin } from 'vite'

/**
 * The chat is loaded after the first screen (src/boot). This names its files in the page itself, so the browser fetches them
 * alongside the first script instead of after it; at low priority, so the first screen is not held up.
 */
export function preloadChatPlugin(base: string): Plugin {
  return {
    name: 'preload-chat',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const chunks = Object.values(bundle ?? {}).flatMap((f) => (f.type === 'chunk' ? [f] : []))
        const root = chunks.find((c) => c.moduleIds.some((id) => id.endsWith('/src/boot/root.tsx')))
        if (!root) return html
        const scripts = [root.fileName, ...root.imports].filter((f) => !html.includes(f))
        return scripts.map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, fetchpriority: 'low', href: base + f }, injectTo: 'head' as const }))
      },
    },
  }
}
