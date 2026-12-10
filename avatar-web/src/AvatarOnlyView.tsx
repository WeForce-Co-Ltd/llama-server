/*
 * Code Attribution:
 * Timestamp: 2026-12-09
 * Author: Gemini CLI
 * Note: Standalone full-screen VRM avatar-only view (?mode=avatar) decoupled from voice/LLM UI.
 */
import { useEffect, useRef, useState } from 'react'
import { AvatarLifecycleController } from './avatar/runtime'

const LOCAL_VRM_URL = '/avatar/VRM1_Constraint_Twist_Sample.vrm'
const BACKEND_VRM_URL = '/api/v1/avatar-fixture'

export default function AvatarOnlyView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const runtimeRef = useRef<AvatarLifecycleController | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState<string>('')

  const params = new URLSearchParams(window.location.search)
  const transparent = params.get('bg') === 'transparent'

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const runtime = new AvatarLifecycleController(canvas)
    runtimeRef.current = runtime

    let cancelled = false
    void (async () => {
      let response = await fetch(LOCAL_VRM_URL).catch(() => null)
      if (!response || !response.ok) {
        response = await fetch(BACKEND_VRM_URL)
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} loading VRM avatar`)
      }
      const buffer = await response.arrayBuffer()
      if (cancelled) return
      await runtime.load(
        new File([buffer], 'VRM1_Constraint_Twist_Sample.vrm', { type: 'model/gltf-binary' }),
      )
      if (!cancelled) setStatus('ready')
    })().catch((err) => {
      if (!cancelled) {
        setStatus('error')
        setErrorMsg(String(err))
      }
    })

    return () => {
      cancelled = true
      runtime.dispose()
      runtimeRef.current = null
    }
  }, [])

  return (
    <main
      aria-label="Avatar only viewport"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        margin: 0,
        padding: 0,
        overflow: 'hidden',
        background: transparent ? 'transparent' : '#0b1116',
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label="VRM avatar only canvas"
        style={{ display: 'block', width: '100%', height: '100%' }}
      />
      {status === 'loading' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            color: '#9fb3c8',
            fontFamily: 'system-ui, sans-serif',
            pointerEvents: 'none',
          }}
        >
          Loading VRM avatar…
        </div>
      )}
      {status === 'error' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            color: '#f87171',
            fontFamily: 'system-ui, sans-serif',
            padding: 24,
            textAlign: 'center',
          }}
        >
          Failed to load VRM avatar: {errorMsg}
        </div>
      )}
    </main>
  )
}
