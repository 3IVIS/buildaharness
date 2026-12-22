// The hosted Studio (buildaharness.com/studio/) is built with VITE_STUDIO_ONLY=1: it has no flow canvas, and an empty or unknown address
// opens the start screen. The normal build keeps the canvas as its default view. The literal `import.meta.env.VITE_STUDIO_ONLY` is what
// Vite replaces at build time; written any other way (through a cast, say) the flag would silently be ignored in the built page.
export function studioOnly(flag: unknown = import.meta.env.VITE_STUDIO_ONLY): boolean {
  return flag === '1'
}
