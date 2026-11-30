import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/graduate'
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

// Ask the browser not to evict our local data (Safari can clear storage of non-persisted sites).
navigator.storage?.persist?.().catch(() => {})
