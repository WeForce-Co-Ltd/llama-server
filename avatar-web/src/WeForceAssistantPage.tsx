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
import { DEFAULT_FULL_BODY_VRMA_DEMO } from './avatar/vrma-pose'
import { WeForceSpeechPlayer, extractSpeakableSentences } from './avatar/speech-player'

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
const STORAGE_KEY_VOICE = 'weforce_voice_enabled'
const STORAGE_KEY_THEME = 'weforce_theme'
// Timestamp: 2026-12-10 | Author: Gemini CLI — Replace raw Temp/MaxTokens inputs with safe 3-preset style selector.
const STORAGE_KEY_STYLE = 'weforce_reply_style'
const SAFE_MAX_TOKENS = 4096
const DEFAULT_VRM_URL = '/avatar/VRM1_Constraint_Twist_Sample.vrm'

type ReplyStyle = 'precise' | 'balanced' | 'creative'
const REPLY_STYLES: Record<ReplyStyle, { label: string; temperature: number }> = {
  precise: { label: '精準 (0.3)', temperature: 0.3 },
  balanced: { label: '標準 (0.7)', temperature: 0.7 },
  creative: { label: '創意 (1.0)', temperature: 1.0 },
}

type ThemeMode = 'dark' | 'light'

/* Timestamp: 2026-12-10 | Author: Gemini CLI — Wave 1 Light/Dark theme palettes. */
const THEMES: Record<
  ThemeMode,
  {
    pageBg: string
    headerBg: string
    chatBg: string
    inputBarBg: string
    inputBg: string
    stageBg: string
    border: string
    inputBorder: string
    text: string
    muted: string
    assistantBubbleBg: string
    assistantBubbleBorder: string
    assistantBubbleText: string
    btnBg: string
    badgeBg: string
    overlayBg: string
    attachBg: string
  }
> = {
  dark: {
    pageBg: '#0b1116',
    headerBg: '#111820',
    chatBg: '#0e151d',
    inputBarBg: '#111820',
    inputBg: '#0b1116',
    stageBg: 'radial-gradient(circle at 50% 35%, #1a2430 0%, #0b1116 78%)',
    border: '#1f2a37',
    inputBorder: '#334155',
    text: '#e6edf3',
    muted: '#9fb3c8',
    assistantBubbleBg: '#18222f',
    assistantBubbleBorder: '#263445',
    assistantBubbleText: '#ffffff',
    btnBg: '#1e293b',
    badgeBg: '#1f2937',
    overlayBg: 'rgba(17, 24, 32, 0.88)',
    attachBg: '#18222f',
  },
  light: {
    pageBg: '#f8fafc',
    headerBg: '#ffffff',
    chatBg: '#f1f5f9',
    inputBarBg: '#ffffff',
    inputBg: '#f8fafc',
    stageBg: 'radial-gradient(circle at 50% 35%, #ffffff 0%, #dbe4ee 82%)',
    border: '#cbd5e1',
    inputBorder: '#cbd5e1',
    text: '#0f172a',
    muted: '#475569',
    assistantBubbleBg: '#ffffff',
    assistantBubbleBorder: '#cbd5e1',
    assistantBubbleText: '#0f172a',
    btnBg: '#f1f5f9',
    badgeBg: '#f1f5f9',
    overlayBg: 'rgba(255, 255, 255, 0.90)',
    attachBg: '#e2e8f0',
  },
}

const INITIAL_GREETING: ChatMessage = {
  role: 'assistant',
  content: '您好！我是沃福仕（WeForce）地端 AI 助手，已連線至公司內部 llama-server。請問有什麼可以協助您的？',
}

/* Timestamp: 2026-12-10 | Author: Gemini CLI — wf3c.com.tw Audio Shopping Advisor mode metadata & starter chips. */
interface AdvisorInfo {
  mode: string
  title: string
  product_count: number
  in_stock_count: number
  synced_at_iso?: string
}

const WF3C_QUICK_PROMPTS = [
  '🎧 預算萬元內降噪／開放式耳機推薦',
  '🔊 Bose 跟 Marshall 藍牙喇叭怎麼選？',
  '🎬 客廳家庭劇院音響推薦',
  '🛠️ 保固與維修客服怎麼聯絡？',
]

function renderTextWithLinks(text: string, isLight: boolean) {
  const parts = text.split(/(https?:\/\/[^\s)）\]】>]+)/g)
  return parts.map((part, idx) => {
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            color: isLight ? '#b91c1c' : '#38bdf8',
            textDecoration: 'underline',
            wordBreak: 'break-all',
          }}
        >
          {part}
        </a>
      )
    }
    return <span key={idx}>{part}</span>
  })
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
  // Timestamp: 2026-12-10 | Author: Gemini CLI — Wave 2 offline voice toggle (default OFF for quiet office etiquette).
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_VOICE) === 'true',
  )
  const voiceEnabledRef = useRef(voiceEnabled)
  const speechPlayerRef = useRef<WeForceSpeechPlayer | null>(null)
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    () => (localStorage.getItem(STORAGE_KEY_THEME) === 'light' ? 'light' : 'dark'),
  )
  const theme = THEMES[themeMode]
  const turnSeqRef = useRef(0)
  const activeTurnRef = useRef<string | undefined>(undefined)
  const moodResetTimerRef = useRef<number | undefined>(undefined)
  const [replyStyle, setReplyStyle] = useState<ReplyStyle>(() => {
    const raw = localStorage.getItem(STORAGE_KEY_STYLE)
    return raw === 'precise' || raw === 'creative' ? raw : 'balanced'
  })
  const temperature = REPLY_STYLES[replyStyle].temperature
  const [health, setHealth] = useState<'unknown' | 'ok' | 'error'>('unknown')
  const [activeModel, setActiveModel] = useState<string>('default')
  const [advisorInfo, setAdvisorInfo] = useState<AdvisorInfo | null>(null)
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
    voiceEnabledRef.current = voiceEnabled
    localStorage.setItem(STORAGE_KEY_VOICE, voiceEnabled ? 'true' : 'false')
    if (!voiceEnabled) {
      speechPlayerRef.current?.stop()
    }
  }, [voiceEnabled])

  useEffect(() => {
    const player = new WeForceSpeechPlayer()
    speechPlayerRef.current = player
    return () => {
      player.dispose()
      speechPlayerRef.current = null
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_THEME, themeMode)
  }, [themeMode])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_STYLE, replyStyle)
  }, [replyStyle])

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
    runtime.setSpeechSource(() => speechPlayerRef.current?.speechMouth() ?? { active: false, level: 0 })
    runtimeRef.current = runtime
    let cancelled = false

    void (async () => {
      await runtime.loadUrl(DEFAULT_VRM_URL, 'WeForce Avatar')
      if (cancelled) return
      // Timestamp: 2026-12-10 | Author: Gemini CLI — Install bundled VRMA conversation gestures & greeting.
      try {
        const vrmaRes = await fetch(DEFAULT_FULL_BODY_VRMA_DEMO.publicUrl)
        if (vrmaRes.ok && !cancelled) {
          const buf = await vrmaRes.arrayBuffer()
          if (!cancelled) {
            await runtime.installDefaultConversationMotions(DEFAULT_FULL_BODY_VRMA_DEMO, buf)
          }
        }
      } catch {
        // Non-fatal: procedural idle still works if VRMA fetch fails
      }
      if (!cancelled) {
        setAvatarReady(true)
        // Timestamp: 2026-12-10 | Author: Gemini CLI — Brief subtle smile (0.28) during greeting bow, then return to natural neutral.
        runtime.activateConversation({ sessionId: 'weforce-session' })
        runtime.apply({ emotion: 'happy', intensity: 0.28, gesture: 'nod', gaze: 'user' })
        window.setTimeout(() => {
          if (!cancelled) {
            runtime.apply({ emotion: 'neutral', intensity: 0, gesture: 'none', gaze: 'user' })
          }
        }, 2000)
      }
    })().catch((err) => {
      if (!cancelled) setAvatarError(String(err))
    })

    return () => {
      cancelled = true
      if (moodResetTimerRef.current !== undefined) {
        window.clearTimeout(moodResetTimerRef.current)
      }
      runtime.dispose()
      runtimeRef.current = null
    }
  }, [avatarEnabled])

  // Gentle synthetic mouth animation only when streaming silently (voice OFF);
  // when voice is ON, real WebAudio a/i/u/e/o lip-sync drives the mouth directly.
  useEffect(() => {
    if (!streaming || voiceEnabled) {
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
  }, [streaming, voiceEnabled])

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
    // Timestamp: 2026-12-10 | Author: Gemini CLI — Auto-detect wf3c shopping advisor backend when hosted on port 8082.
    const base = apiBase.trim().replace(/\/+$/, '')
    void fetch(`${base}/api/advisor/info`, { signal: AbortSignal.timeout(2500) })
      .then(async (r) => {
        if (!r.ok) return
        const info = (await r.json()) as AdvisorInfo
        if (info?.mode === 'wf3c') {
          setAdvisorInfo(info)
          document.title = `${info.title} | WeForce`
          setMessages((prev) =>
            prev.length === 1 && prev[0].role === 'assistant'
              ? [
                  {
                    role: 'assistant',
                    content: `您好！歡迎來到沃福仕（wf3c.com.tw）AI 音訊導購顧問。我已同步官網最新 ${info.product_count} 件商品（涵蓋 Bose、Marshall、beyerdynamic 等原廠公司貨）。請問您想找耳機、藍牙喇叭、家庭劇院還是擴大機呢？`,
                  },
                ]
              : prev,
          )
        }
      })
      .catch(() => {
        // Normal internal assistant (port 8080) does not expose /api/advisor/info
      })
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

  async function sendMessage(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : input).trim()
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

    const turnId = `turn-${++turnSeqRef.current}`
    activeTurnRef.current = turnId
    speechPlayerRef.current?.stop()
    if (voiceEnabledRef.current) {
      void speechPlayerRef.current?.unlock()
    }
    if (moodResetTimerRef.current !== undefined) {
      window.clearTimeout(moodResetTimerRef.current)
      moodResetTimerRef.current = undefined
    }
    // Timestamp: 2026-12-10 | Author: Gemini CLI — Advance lifecycle turnId first so multi-turn THINKING transitions succeed.
    runtimeRef.current?.updateLifecycle({ sessionId: 'weforce-session', turnId })
    runtimeRef.current?.setRuntimeState('THINKING', { sessionId: 'weforce-session', turnId })
    runtimeRef.current?.apply({ emotion: 'thinking', intensity: 0.3, gesture: 'head_tilt', gaze: 'thinking' })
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
          max_tokens: SAFE_MAX_TOKENS,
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
      let ttsBuffer = ''
      let speakingStarted = false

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
              if (!speakingStarted) {
                speakingStarted = true
                // Timestamp: 2026-12-10 | Author: Gemini CLI — Seed spoken length before playbackStarted; use soft relaxed expression (no stiff grin).
                runtimeRef.current?.setSpokenTextLength(turnId, 48)
                runtimeRef.current?.playbackStarted(turnId, { sessionId: 'weforce-session', turnId })
                runtimeRef.current?.apply({ emotion: 'thinking', intensity: 0.25, gesture: 'none', gaze: 'user' })
              }
              acc += delta
              if (voiceEnabledRef.current) {
                ttsBuffer += delta
                const extracted = extractSpeakableSentences(ttsBuffer)
                ttsBuffer = extracted.remainder
                for (const sentence of extracted.sentences) {
                  speechPlayerRef.current?.enqueue(sentence, base)
                }
              }
              if (acc.length > 0 && acc.length % 220 < delta.length) {
                runtimeRef.current?.requestSemanticGesture('explain', { intensity: 0.75, speed: 0.85, source: 'semantic' })
              }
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
      if (voiceEnabledRef.current && ttsBuffer.trim().length > 0) {
        speechPlayerRef.current?.enqueue(ttsBuffer.trim(), base)
      }
      runtimeRef.current?.setSpokenTextLength(turnId, acc.length)
      // Timestamp: 2026-12-10 | Author: Gemini CLI — Trigger calm single nod + brief subtle smile (0.30), then return to neutral.
      runtimeRef.current?.playbackEnded(turnId)
      runtimeRef.current?.apply({ emotion: 'happy', intensity: 0.30, gesture: 'nod', gaze: 'user' })
      runtimeRef.current?.nodTest()
      moodResetTimerRef.current = window.setTimeout(() => {
        runtimeRef.current?.setRuntimeState('READY')
        runtimeRef.current?.apply({ emotion: 'neutral', intensity: 0, gesture: 'none', gaze: 'user' })
      }, 2000)
    } catch (err) {
      runtimeRef.current?.playbackEnded(turnId)
      runtimeRef.current?.setRuntimeState('READY')
      runtimeRef.current?.apply({ emotion: 'neutral', intensity: 0, gesture: 'none', gaze: 'user' })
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
        background: theme.pageBg,
        color: theme.text,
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
          borderBottom: `1px solid ${theme.border}`,
          background: theme.headerBg,
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              background: '#ffffff',
              padding: '6px 12px',
              borderRadius: 6,
              border: themeMode === 'light' ? '1px solid #e2e8f0' : 'none',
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
            {advisorInfo?.mode === 'wf3c' ? advisorInfo.title : '沃福仕地端 AI 助手'}
          </span>
          {advisorInfo?.mode === 'wf3c' && (
            <span
              style={{
                fontSize: 12,
                padding: '3px 9px',
                borderRadius: 999,
                background: 'rgba(229, 0, 17, 0.14)',
                border: '1px solid rgba(229, 0, 17, 0.45)',
                color: themeMode === 'light' ? '#b91c1c' : '#fca5a5',
                fontWeight: 600,
              }}
            >
              官網同步 {advisorInfo.product_count} 件商品
            </span>
          )}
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
              border: `1px solid ${theme.border}`,
              background: theme.badgeBg,
              color: theme.text,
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
            onClick={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            title="切換淺色／深色主題"
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: `1px solid ${theme.inputBorder}`,
              background: theme.btnBg,
              color: theme.text,
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {themeMode === 'dark' ? '☀️ 淺色' : '🌙 深色'}
          </button>
          <button
            onClick={() => {
              const next = !voiceEnabled
              setVoiceEnabled(next)
              if (next) {
                void speechPlayerRef.current?.unlock()
              } else {
                speechPlayerRef.current?.stop()
              }
            }}
            aria-pressed={voiceEnabled}
            title="開啟／關閉離線中文語音朗讀與母音對嘴（預設關閉）"
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: voiceEnabled ? '1px solid #0ea5e9' : `1px solid ${theme.inputBorder}`,
              background: voiceEnabled ? 'rgba(14, 165, 233, 0.16)' : theme.btnBg,
              color: voiceEnabled && themeMode === 'light' ? '#0369a1' : theme.text,
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {voiceEnabled ? '🔊 語音: ON' : '🔇 語音: OFF'}
          </button>
          <button
            onClick={() => setAvatarEnabled((prev) => !prev)}
            aria-pressed={avatarEnabled}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: avatarEnabled ? '1px solid #E50011' : `1px solid ${theme.inputBorder}`,
              background: avatarEnabled ? 'rgba(229, 0, 17, 0.16)' : theme.btnBg,
              color: avatarEnabled && themeMode === 'light' ? '#b91c1c' : theme.text,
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
              gap: 6,
              fontSize: 13,
              color: theme.muted,
            }}
          >
            風格
            <select
              value={replyStyle}
              onChange={(e) => setReplyStyle(e.target.value as ReplyStyle)}
              aria-label="回覆風格"
              title="選擇回覆風格（Max Tokens 安全鎖定 4096）"
              style={{
                padding: '5px 8px',
                borderRadius: 6,
                border: `1px solid ${theme.inputBorder}`,
                background: theme.inputBg,
                color: theme.text,
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <option value="precise">{REPLY_STYLES.precise.label}</option>
              <option value="balanced">{REPLY_STYLES.balanced.label}</option>
              <option value="creative">{REPLY_STYLES.creative.label}</option>
            </select>
          </label>
          <button
            onClick={() => {
              abortRef.current?.abort()
              speechPlayerRef.current?.stop()
              setStreaming(false)
              runtimeRef.current?.playbackEnded(activeTurnRef.current)
              runtimeRef.current?.setRuntimeState('READY')
              runtimeRef.current?.apply({ emotion: 'happy', intensity: 0.35, gesture: 'nod', gaze: 'user' })
              runtimeRef.current?.nodTest()
              setMessages([
                advisorInfo?.mode === 'wf3c'
                  ? {
                      role: 'assistant',
                      content: `您好！歡迎來到沃福仕（wf3c.com.tw）AI 音訊導購顧問。我已同步官網最新 ${advisorInfo.product_count} 件商品（涵蓋 Bose、Marshall、beyerdynamic 等原廠公司貨）。請問您想找耳機、藍牙喇叭、家庭劇院還是擴大機呢？`,
                    }
                  : INITIAL_GREETING,
              ])
            }}
            style={{
              padding: '6px 12px',
              borderRadius: 6,
              border: `1px solid ${theme.inputBorder}`,
              background: theme.btnBg,
              color: theme.text,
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
              background: theme.stageBg,
              borderRight: `1px solid ${theme.border}`,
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
                  color: theme.muted,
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
                  color: '#ef4444',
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
                  border: `1px solid ${theme.inputBorder}`,
                  background: theme.overlayBg,
                  color: theme.text,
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
            background: theme.chatBg,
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
                  background: m.role === 'user' ? '#E50011' : theme.assistantBubbleBg,
                  color: m.role === 'user' ? '#ffffff' : theme.assistantBubbleText,
                  border: m.role === 'user' ? 'none' : `1px solid ${theme.assistantBubbleBorder}`,
                  boxShadow: themeMode === 'light' && m.role === 'assistant' ? '0 1px 2px rgba(15,23,42,0.06)' : 'none',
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
                          background: 'rgba(0,0,0,0.2)',
                        }}
                      >
                        📎 {name}
                      </span>
                    ))}
                  </div>
                )}
                {m.content
                  ? m.role === 'assistant'
                    ? renderTextWithLinks(m.content, themeMode === 'light')
                    : m.content
                  : streaming && idx === messages.length - 1
                    ? '思考中…'
                    : ''}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          <div
            style={{
              padding: '12px 20px 14px',
              borderTop: `1px solid ${theme.border}`,
              background: theme.inputBarBg,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {advisorInfo?.mode === 'wf3c' && messages.length === 1 && !streaming && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {WF3C_QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    onClick={() => void sendMessage(q)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 999,
                      border: `1px solid ${theme.inputBorder}`,
                      background: theme.btnBg,
                      color: theme.text,
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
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
                      border: `1px solid ${theme.inputBorder}`,
                      background: theme.attachBg,
                      color: theme.text,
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
                        color: theme.muted,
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
                  border: `1px solid ${theme.inputBorder}`,
                  background: theme.btnBg,
                  color: theme.text,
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
                  border: `1px solid ${theme.inputBorder}`,
                  background: theme.inputBg,
                  color: theme.text,
                  fontSize: 16,
                  lineHeight: 1.5,
                  fontFamily: 'inherit',
                }}
              />
              {streaming ? (
                <button
                  onClick={() => {
                    abortRef.current?.abort()
                    speechPlayerRef.current?.stop()
                  }}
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
            {/* Timestamp: 2026-12-10 | Author: Gemini CLI — Ephemeral privacy & auto-clear notice for users. */}
            <div
              style={{
                marginTop: 6,
                fontSize: 12,
                color: theme.muted,
                textAlign: 'center',
                lineHeight: 1.4,
              }}
            >
              🔒 地端離線運行・對話不留痕且不存伺服器；重整頁面或點擊「新對話」將自動清除，重要內容請自行複製保存。
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
