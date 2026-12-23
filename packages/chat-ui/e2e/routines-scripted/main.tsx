/**
 * The real Routines page (RoutinesApp) with scripted model calls and real IndexedDB storage, for e2e/routines.spec.ts. Nothing here reaches a model
 * or the network, so no key is needed. Served by vite.routines-scripted.config.ts.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { applyBrowserLayerSettings } from '/src/layer-env'
import { RoutinesApp } from '/src/routines/RoutinesApp'
import { webRoutinesServices } from '/src/routines/routines-services'
import { scriptedLlm } from './llm'

applyBrowserLayerSettings(undefined)
const llm = scriptedLlm()
const services = webRoutinesServices({
  chat: () => ({ llm, model: 'scripted', suggestions: [], setModel: () => undefined, assistant: async () => { throw new Error('the scripted page has no answer turn') } }),
})
createRoot(document.getElementById('root')!).render(<StrictMode><RoutinesApp services={services} /></StrictMode>)
