import type { Plugin } from 'vite'
export function appBox(options: { entry: string; frameScript: string; pagePolicy(frameScriptHash: string): string }): Plugin
