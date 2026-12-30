import { createContext } from 'react'

/** False inside a screen of the desktop app that is kept while another one is shown (App.tsx): it must not answer keys or keep listening. */
export const ScreenVisible = createContext(true)
