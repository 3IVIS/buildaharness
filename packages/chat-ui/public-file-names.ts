import type { Plugin } from 'vite'

/**
 * The website is built with Jekyll, which does not publish a file whose name starts with `_`: the page then asks for it and gets
 * nothing. Rollup names some shared chunks that way (`_commonjs-dynamic-modules`, `__vite-browser-external`), which broke reading
 * Word and PowerPoint files on the live pages. This drops the leading underscores, and fails the build if one slips through.
 */
export function publicFileNames(): Plugin {
  return {
    name: 'public-file-names',
    outputOptions: (options) => ({ ...options, sanitizeFileName: (name: string) => name.replace(/[\0?*:]/g, '_').replace(/^_+/, '') }),
    generateBundle(_options, bundle) {
      const hidden = Object.keys(bundle).filter((path) => /(^|\/)_/.test(path))
      if (hidden.length > 0) this.error(`The website would not publish these files: ${hidden.join(', ')}`)
    },
  }
}
