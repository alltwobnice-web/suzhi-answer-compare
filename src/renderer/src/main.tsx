import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import './styles/reader.css'
import './styles/browse.css'
import './styles/graph.css'
import './styles/panels.css'
import './styles/app.css'
import './styles/tools.css'
import './styles/compare.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
