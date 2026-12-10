import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import AvatarOnlyView from './AvatarOnlyView'
import WeForceAssistantPage from './WeForceAssistantPage'
import './style.css'

/* Timestamp: 2026-12-10 | Author: Gemini CLI
 * Default root (/) renders WeForceAssistantPage; ?mode=avatar renders standalone full-screen avatar. */
const mode = new URLSearchParams(window.location.search).get('mode')
const RootView = mode === 'avatar' ? AvatarOnlyView : WeForceAssistantPage

createRoot(document.getElementById('root')!).render(
  <StrictMode><RootView /></StrictMode>,
)
