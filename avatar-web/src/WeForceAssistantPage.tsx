/*
 * Code Attribution:
 * Timestamp: 2026-12-09
 * Author: Gemini CLI
 * Note: Standalone WeForce 3D VRM Assistant page (?mode=weforce) connecting directly
 *       to WeForce-Co-Ltd/llama-server OpenAI-compatible streaming API (/v1/chat/completions)
 *       with zero server GPU VRAM overhead (WebGL renders locally in browser).
 */
import { useEffect, useRef, useState } from 'react'
import { AvatarLifecycleController } from './avatar/runtime'

interface AttachmentItem {
  id: string
  name: string
  kind: 'image' | 'text'
  dataUrl?: string
  textContent?: string
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  images?: string[]
  attachmentNames?: string[]
}

const STORAGE_KEY_AVATAR = 'weforce_avatar_enabled'
const STORAGE_KEY_TEMP = 'weforce_temperature'
const STORAGE_KEY_MAX_TOKENS = 'weforce_max_tokens'
const DEFAULT_VRM_URL = '/avatar/VRM1_Constraint_Twist_Sample.vrm'

const INITIAL_GREETING: ChatMessage = {
  role: 'assistant',
  content: '您好！我是沃福仕（WeForce）地端 AI 助手，已連線至公司內部 llama-server。請問有什麼可以協助您的？',
}

export default function WeForceAssistantPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const runtimeRef = useRef<AvatarLifecycleController | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  const apiBase = (new URLSearchParams(window.location.search).get('api') ?? '').trim().replace(/\/+$/, '')
  const [avatarEnabled, setAvatarEnabled] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_AVATAR) !== 'false',
  )
  const [temperature, setTemperature] = useState<number>(() => {
    const saved = Number(localStorage.getItem(STORAGE_KEY_TEMP))
    return Number.isFinite(saved) && saved >= 0 && saved <= 2 ? saved : 0.7
  })
  const [maxTokens, setMaxTokens] = useState<number>(() => {
    const saved = Number(localStorage.getItem(STORAGE_KEY_MAX_TOKENS))
    return Number.isFinite(saved) && saved >= 64 ? Math.round(saved) : 4096
  })
  const [health, setHealth] = useState<'unknown' | 'ok' | 'error'>('unknown')
  const [activeModel, setActiveModel] = useState<string>('default')
  const [avatarReady, setAvatarReady] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_GREETING])
  const [attachments, setAttachments] = useState<AttachmentItem[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_AVATAR, avatarEnabled ? 'true' : 'false')
  }, [avatarEnabled])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_TEMP, String(temperature))
  }, [temperature])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_MAX_TOKENS, String(maxTokens))
  }, [maxTokens])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (!avatarEnabled) {
      setAvatarReady(false)
      setAvatarError('')
      return
    }
    const canvas = canvasRef.current
    if (!canvas) return
    const runtime = new AvatarLifecycleController(canvas)
    runtimeRef.current = runtime
    let cancelled = false

    void runtime
      .loadUrl(DEFAULT_VRM_URL, 'WeForce Avatar')
      .then(() => {
        if (!cancelled) setAvatarReady(true)
      })
      .catch((err) => {
        if (!cancelled) setAvatarError(String(err))
      })

    return () => {
      cancelled = true
      runtime.dispose()
      runtimeRef.current = null
    }
  }, [avatarEnabled])

  // Gentle mouth animation synced to streaming state
  useEffect(() => {
    if (!streaming) {
      runtimeRef.current?.setManualMouth(0)
      return
    }
    let phase = 0
    const timer = window.setInterval(() => {
      phase += 0.55
      const open = 0.18 + 0.34 * Math.abs(Math.sin(phase))
      runtimeRef.current?.setManualMouth(open)
    }, 90)
    return () => {
      window.clearInterval(timer)
      runtimeRef.current?.setManualMouth(0)
    }
  }, [streaming])

  async function checkHealth(targetBase = apiBase) {
    const base = targetBase.trim().replace(/\/+$/, '')
    try {
      const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) {
        setHealth('error')
        return
      }
      setHealth('ok')
      const mRes = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(4000) }).catch(() => null)
      if (mRes && mRes.ok) {
        const json = (await mRes.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string }> }
        const id = json.data?.[0]?.id || json.models?.[0]?.name
        if (id) setActiveModel(id)
      }
    } catch {
      setHealth('error')
    }
  }

  useEffect(() => {
    void checkHealth(apiBase)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function readFilesAsAttachments(fileList: FileList | File[]) {
    const files = Array.from(fileList)
    for (const file of files) {
      const id = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      if (file.type.startsWith('image/')) {
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setAttachments((prev) => [
              ...prev,
              { id, name: file.name || 'image.png', kind: 'image', dataUrl: reader.result as string },
            ])
          }
        }
        reader.readAsDataURL(file)
      } else {
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setAttachments((prev) => [
              ...prev,
              { id, name: file.name, kind: 'text', textContent: reader.result as string },
            ])
          }
        }
        reader.readAsText(file)
      }
    }
  }

  async function sendMessage() {
    const text = input.trim()
    if ((!text && attachments.length === 0) || streaming) return

    const currentAttachments = [...attachments]
    const imageUrls = currentAttachments
      .filter((a) => a.kind === 'image' && a.dataUrl)
      .map((a) => a.dataUrl as string)
    const textFilesBlock = currentAttachments
      .filter((a) => a.kind === 'text' && a.textContent !== undefined)
      .map((a) => `\n\n--- 附件：${a.name} ---\n${a.textContent}`)
      .join('')
    const combinedText = `${text || (imageUrls.length > 0 ? '請說明這張圖片的內容。' : '')}${textFilesBlock}`

    const userMsg: ChatMessage = {
      role: 'user',
      content: text || (imageUrls.length > 0 ? '（已附加圖片）' : `（已附加 ${currentAttachments.map((a) => a.name).join(', ')}）`),
      images: imageUrls.length > 0 ? imageUrls : undefined,
      attachmentNames: currentAttachments.filter((a) => a.kind === 'text').map((a) => a.name),
    }

    const nextHistory: ChatMessage[] = [...messages, userMsg]
    setMessages([...nextHistory, { role: 'assistant', content: '' }])
    setInput('')
    setAttachments([])
    setStreaming(true)
    runtimeRef.current?.thinkingGazeTest()

    const controller = new AbortController()
    abortRef.current = controller
    const base = apiBase.replace(/\/+$/, '')

    const apiMessages = nextHistory.map((m, idx) => {
      const isCurrentUser = idx === nextHistory.length - 1 && m.role === 'user'
      const msgText = isCurrentUser ? combinedText : m.content
      if (m.images && m.images.length > 0) {
        return {
          role: m.role,
          content: [
            { type: 'text', text: msgText },
            ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        }
      }
      return { role: m.role, content: msgText }
    })

    try {
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer weforce-local',
        },
        body: JSON.stringify({
          model: activeModel || 'default',
          stream: true,
          temperature,
          max_tokens: maxTokens,
          messages: apiMessages,
        }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} (${res.statusText || 'connection failed'})`)
      }
      setHealth('ok')

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let acc = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (payload === '[DONE]') continue
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>
            }
            const delta = parsed.choices?.[0]?.delta?.content
            if (delta) {
              acc += delta
              setMessages((prev) => {
                const copy = [...prev]
                copy[copy.length - 1] = { role: 'assistant', content: acc }
                return copy
              })
            }
          } catch {
            // Ignore partial/keepalive SSE frames
          }
        }
      }
      runtimeRef.current?.nodTest()
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setHealth('error')
        setMessages((prev) => {
          const copy = [...prev]
          copy[copy.length - 1] = {
            role: 'assistant',
            content: `無法連線至 ${base}/v1/chat/completions：${String(err)}\n\n請確認公司內網 llama-server 位址與 CORS/Proxy 設定。`,
          }
          return copy
        })
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateRows: '60px 1fr',
        width: '100vw',
        height: '100vh',
        background: '#0b1116',
        color: '#e6edf3',
        fontFamily: '"PingFang TC", "Noto Sans TC", system-ui, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Top WeForce Brand Header */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 20px',
          borderBottom: '1px solid #1f2a37',
          background: '#111820',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              background: '#ffffff',
              padding: '6px 12px',
              borderRadius: 6,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <img
              src="/avatar/weforce-logo.svg"
              alt="WeForce"
              style={{ height: 18, display: 'block' }}
            />
          </div>
          <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: '0.02em' }}>
            沃福仕地端 AI 助手
          </span>
          <button
            onClick={() => void checkHealth()}
            title="點擊重新檢查模型與連線狀態"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              padding: '4px 10px',
              borderRadius: 999,
              border: '1px solid #263445',
              background: '#1f2937',
              color: '#cbd5e1',
              cursor: 'pointer',
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background:
                  health === 'ok' ? '#22c55e' : health === 'error' ? '#ef4444' : '#64748b',
              }}
            />
            {health === 'ok' ? activeModel : health === 'error' ? '離線（點擊重試）' : '連線中…'}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            onClick={() => setAvatarEnabled((prev) => !prev)}
            aria-pressed={avatarEnabled}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: avatarEnabled ? '1px solid #E50011' : '1px solid #334155',
              background: avatarEnabled ? 'rgba(229, 0, 17, 0.18)' : '#1e293b',
              color: '#ffffff',
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            Avatar: {avatarEnabled ? 'ON' : 'OFF'}
          </button>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 13,
              color: '#9fb3c8',
            }}
          >
            Temp
            <input
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                if (Number.isFinite(v)) setTemperature(Math.min(2, Math.max(0, v)))
              }}
              aria-label="Temperature"
              style={{
                width: 58,
                padding: '5px 6px',
                borderRadius: 6,
                border: '1px solid #334155',
                background: '#0b1116',
                color: '#e6edf3',
                fontSize: 13,
              }}
            />
          </label>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 13,
              color: '#9fb3c8',
            }}
          >
            Max Tokens
            <input
              type="number"
              min={64}
              max={65536}
              step={256}
              value={maxTokens}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10)
                if (Number.isFinite(v)) setMaxTokens(Math.min(65536, Math.max(64, v)))
              }}
              aria-label="Max Tokens"
              style={{
                width: 78,
                padding: '5px 6px',
                borderRadius: 6,
                border: '1px solid #334155',
                background: '#0b1116',
                color: '#e6edf3',
                fontSize: 13,
              }}
            />
          </label>
          <button
            onClick={() => {
              abortRef.current?.abort()
              setStreaming(false)
              setMessages([INITIAL_GREETING])
            }}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#e6edf3',
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            新對話
          </button>
        </div>
      </header>

      {/* Main Split View: Optional Left 3D Avatar (28%) + Right Chat (72% or 100%) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: avatarEnabled ? 'minmax(280px, 28%) 1fr' : '1fr',
          minHeight: 0,
        }}
      >
        {avatarEnabled && (
          <section
            aria-label="WeForce 3D Avatar"
            style={{
              position: 'relative',
              background: 'radial-gradient(circle at 50% 35%, #1a2430 0%, #0b1116 78%)',
              borderRight: '1px solid #1f2a37',
              overflow: 'hidden',
            }}
          >
            <canvas
              ref={canvasRef}
              style={{ display: 'block', width: '100%', height: '100%' }}
            />
            {!avatarReady && !avatarError && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#9fb3c8',
                  fontSize: 16,
                  pointerEvents: 'none',
                }}
              >
                載入 3D 角色中…
              </div>
            )}
            {avatarError && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'grid',
                  placeItems: 'center',
                  color: '#f87171',
                  padding: 24,
                }}
              >
                {avatarError}
              </div>
            )}
            <div
              style={{
                position: 'absolute',
                left: 12,
                bottom: 12,
                right: 12,
                display: 'flex',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <button
                onClick={() => runtimeRef.current?.resetView()}
                style={{
                  pointerEvents: 'auto',
                  padding: '6px 14px',
                  borderRadius: 8,
                  border: '1px solid #334155',
                  background: 'rgba(17, 24, 32, 0.88)',
                  color: '#e6edf3',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                重置視角
              </button>
            </div>
          </section>
        )}

        {/* Right: llama-server Chat Panel */}
        <section
          aria-label="WeForce AI Chat"
          style={{
            display: 'grid',
            gridTemplateRows: '1fr auto',
            minHeight: 0,
            background: '#0e151d',
          }}
        >
          <div
            style={{
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {messages.map((m, idx) => (
              <div
                key={idx}
                style={{
                  alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '86%',
                  padding: '12px 16px',
                  borderRadius: 12,
                  fontSize: 16,
                  lineHeight: 1.65,
                  whiteSpace: 'pre-wrap',
                  background: m.role === 'user' ? '#E50011' : '#18222f',
                  color: '#ffffff',
                  border: m.role === 'user' ? 'none' : '1px solid #263445',
                }}
              >
                {m.images && m.images.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                    {m.images.map((src, i) => (
                      <img
                        key={i}
                        src={src}
                        alt={`attachment-${i}`}
                        style={{ maxWidth: 220, maxHeight: 180, borderRadius: 8, display: 'block' }}
                      />
                    ))}
                  </div>
                )}
                {m.attachmentNames && m.attachmentNames.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                    {m.attachmentNames.map((name, i) => (
                      <span
                        key={i}
                        style={{
                          fontSize: 12,
                          padding: '2px 8px',
                          borderRadius: 6,
                          background: 'rgba(0,0,0,0.25)',
                        }}
                      >
                        📎 {name}
                      </span>
                    ))}
                  </div>
                )}
                {m.content || (streaming && idx === messages.length - 1 ? '思考中…' : '')}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          <div
            style={{
              padding: '12px 20px 14px',
              borderTop: '1px solid #1f2a37',
              background: '#111820',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {attachments.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 8px',
                      borderRadius: 8,
                      border: '1px solid #334155',
                      background: '#18222f',
                      fontSize: 13,
                    }}
                  >
                    {att.kind === 'image' && att.dataUrl ? (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }}
                      />
                    ) : (
                      <span>📄</span>
                    )}
                    <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {att.name}
                    </span>
                    <button
                      onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                      aria-label={`移除 ${att.name}`}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: '#9fb3c8',
                        cursor: 'pointer',
                        fontSize: 15,
                        padding: '0 2px',
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
              <label
                title="附加圖片或文字檔案（也支援 Cmd+V 貼上截圖）"
                aria-label="附加檔案"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  border: '1px solid #334155',
                  background: '#1e293b',
                  color: '#e6edf3',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
                <input
                  type="file"
                  multiple
                  accept="image/*,.txt,.md,.csv,.json,.py,.ts,.tsx,.js,.jsx,.html,.css,.xml,.yaml,.yml,.log"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    if (e.target.files) readFilesAsAttachments(e.target.files)
                    e.target.value = ''
                  }}
                />
              </label>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={(e) => {
                  const files = e.clipboardData?.files
                  if (files && files.length > 0) {
                    e.preventDefault()
                    readFilesAsAttachments(files)
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void sendMessage()
                  }
                }}
                rows={2}
                placeholder="輸入問題，或點左側迴紋針附加圖片／檔案（支援 Cmd+V 貼上截圖）…"
                style={{
                  flex: 1,
                  resize: 'none',
                  padding: '10px 14px',
                  borderRadius: 10,
                  border: '1px solid #334155',
                  background: '#0b1116',
                  color: '#e6edf3',
                  fontSize: 16,
                  lineHeight: 1.5,
                  fontFamily: 'inherit',
                }}
              />
              {streaming ? (
                <button
                  onClick={() => abortRef.current?.abort()}
                  style={{
                    padding: '12px 18px',
                    borderRadius: 10,
                    border: 'none',
                    background: '#475569',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: 15,
                    cursor: 'pointer',
                  }}
                >
                  停止
                </button>
              ) : (
                <button
                  onClick={() => void sendMessage()}
                  style={{
                    padding: '12px 20px',
                    borderRadius: 10,
                    border: 'none',
                    background: '#E50011',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: 15,
                    cursor: 'pointer',
                  }}
                >
                  送出
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
