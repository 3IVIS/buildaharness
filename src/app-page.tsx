// A preview of the shared-app page for the three sample apps (app.html?sample=<id>). Not part of any published build yet.
import './app-screen/box/jitless'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppScreen } from './app-screen/AppScreen'
import { sharedApp } from './app-screen/shared-app'

const designs = import.meta.glob('./studio/templates-generated/*/design.json', { eager: true, import: 'default' }) as Record<string, unknown>
const wanted = new URLSearchParams(location.search).get('sample') ?? 'doc-triage'
const design = designs[`./studio/templates-generated/${wanted}/design.json`]
const root = createRoot(document.getElementById('root')!)
root.render(<StrictMode>{design ? <AppScreen app={sharedApp(design)} /> : <p>There is no sample called that.</p>}</StrictMode>)
