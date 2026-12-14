import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import App from './App.tsx'
import { getLanguage, onLanguage, loadLanguage } from './i18n'
import { watchPictures } from './utils/pictureBudget'
import { watchMemory } from './utils/memoryTrail'

// Pictures are asked for at the size they are drawn, and let go of while
// they are far from the screen — see utils/pictureBudget
watchPictures()
// A record of what the page holds over time, readable in Settings
watchMemory()

/**
 * The app drawn again from the top when the language changes, so every
 * piece of text is asked for afresh (see i18n). Nothing else is lost: what
 * the app keeps lives in storage and in module state, not in the tree.
 */
function InLanguage() {
  const [lang, setLang] = React.useState(getLanguage())
  React.useEffect(() => onLanguage(setLang), [])
  return <App key={lang} />
}

// The chosen language's table is in before the first frame, so the page
// does not appear in English and then change
void loadLanguage(getLanguage()).then(() => ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <InLanguage />
    </BrowserRouter>
    <Analytics />
  </React.StrictMode>,
))
