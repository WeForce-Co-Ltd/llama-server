import * as THREE from 'three'
import type { BodyLifecycle } from './body-language'
import type { AvatarState } from './avatar-state'

export type ConversationMotionId =
  | 'restrained-clasped'
  | 'neutral-idle'
  | 'talking-idle'
  | 'interact'
  | 'chest-open'
  | 'folded-arms'
  | 'alternate-idle'
  | 'agreement'
  | 'disagreement'
  | 'explanation'

export const SEMANTIC_GESTURE_NAMES = [
  'greeting', 'nod', 'head_shake', 'explain', 'emphasize', 'thinking',
] as const
export type SemanticGestureName = typeof SEMANTIC_GESTURE_NAMES[number]

export interface SemanticGestureRequest extends BodyLifecycle {
  name: SemanticGestureName
  intensity: number
  speed: number
  source: 'state' | 'semantic' | 'diagnostic'
  timestampMs: number
}

export interface SemanticGestureSpec {
  motion: ConversationMotionId
  priority: number
  durationSeconds: number
  blendInSeconds: number
  blendOutSeconds: number
  interruptible: boolean
  cooldownSeconds: number
  allowedStates: readonly AvatarState[]
  exclusiveGroup: 'authored-humanoid-motion'
  fallback: ConversationMotionId
  weight: number
  speed: number
}

export const SEMANTIC_GESTURE_SPECS: Readonly<Record<SemanticGestureName, SemanticGestureSpec>> = {
  greeting: { motion: 'interact', priority: 60, durationSeconds: 2, blendInSeconds: .2, blendOutSeconds: .3, interruptible: true, cooldownSeconds: 30, allowedStates: ['ATTENTIVE', 'LISTENING'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'neutral-idle', weight: 1, speed: 1 },
  nod: { motion: 'agreement', priority: 55, durationSeconds: 2.5, blendInSeconds: .18, blendOutSeconds: .3, interruptible: true, cooldownSeconds: 8, allowedStates: ['ATTENTIVE', 'LISTENING', 'END_OF_TURN_PENDING'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'neutral-idle', weight: .8, speed: 1 },
  head_shake: { motion: 'disagreement', priority: 70, durationSeconds: 2.5, blendInSeconds: .18, blendOutSeconds: .3, interruptible: true, cooldownSeconds: 8, allowedStates: ['ATTENTIVE', 'LISTENING', 'SPEAKING'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'neutral-idle', weight: .9, speed: 1 },
  explain: { motion: 'explanation', priority: 65, durationSeconds: 2.5, blendInSeconds: .22, blendOutSeconds: .35, interruptible: true, cooldownSeconds: 10, allowedStates: ['SPEAKING'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'talking-idle', weight: .82, speed: .92 },
  emphasize: { motion: 'explanation', priority: 68, durationSeconds: 1.65, blendInSeconds: .16, blendOutSeconds: .25, interruptible: true, cooldownSeconds: 12, allowedStates: ['SPEAKING'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'talking-idle', weight: 1, speed: 1.28 },
  thinking: { motion: 'folded-arms', priority: 50, durationSeconds: 3, blendInSeconds: .3, blendOutSeconds: .4, interruptible: true, cooldownSeconds: 4, allowedStates: ['THINKING', 'TOOL_WAIT'], exclusiveGroup: 'authored-humanoid-motion', fallback: 'folded-arms', weight: 1, speed: .9 },
}

export interface ConversationMotionDiagnostics {
  installed: string[]
  catalogReady: boolean
  active?: ConversationMotionId
  mappedStateMotion: ConversationMotionId
  state: AvatarState
  mode?: 'loop' | 'once'
  ownership: 'persistent-state' | 'temporary' | 'suspended' | 'unavailable'
  suspended: boolean
  actionRunning: boolean
  actionEnabled: boolean
  actionPaused: boolean
  actionTimeSeconds?: number
  actionDurationSeconds?: number
  effectiveWeight?: number
  effectiveTimeScale?: number
  queueDepth: number
  activeGesture?: SemanticGestureName
  gestureSource?: SemanticGestureRequest['source']
  lifecycle?: BodyLifecycle
  useCase?: string
  lastReconcileReason?: string
}

export const DEFAULT_CONVERSATION_MOTION_USE_CASES: Readonly<Record<ConversationMotionId, string>> = {
  'restrained-clasped': 'calm stopped, error, and recovery stance',
  'neutral-idle': 'relaxed standing between turns',
  'talking-idle': 'small head and chest movements during audible playback',
  interact: 'one small greeting bow when Free Run becomes active',
  'chest-open': 'gentle attentive posture on entering listening',
  'folded-arms': 'small head tilt while thinking',
  'alternate-idle': 'bounded interruption recovery',
  agreement: 'brief acknowledgement at the user-speech endpoint',
  disagreement: 'bounded disagreement / head-shake semantic gesture',
  explanation: 'subtle head and chest accent while explaining',
}

interface ActiveMotion {
  id: ConversationMotionId
  action: THREE.AnimationAction
  clip: THREE.AnimationClip
  mode: 'loop' | 'once'
  fallback?: ConversationMotionId
  gesture?: SemanticGestureName
  request?: SemanticGestureRequest
}

interface QueuedGesture { request: SemanticGestureRequest; expiresAt: number }

interface FadingAction {
  action: THREE.AnimationAction
  remaining: number
}

const LOOP_TRANSITION_SECONDS = 0.38

/**
 * Small, closed controller for the authenticated local conversation-motion set.
 * It consumes the renderer's existing update delta and owns no timers, root
 * tracks, expressions, look-at, camera state, or external lifecycle.
 */
export class ConversationMotionController {
  private root: THREE.Object3D
  private clips: ReadonlyMap<ConversationMotionId, THREE.AnimationClip>
  private mixer: THREE.AnimationMixer
  private active?: ActiveMotion
  private fading: FadingAction[] = []
  private state: AvatarState = 'BOOTING'
  private playbackActive = false
  private suspended = false
  private greetedSessions = new Set<string>()
  private lifecycle: BodyLifecycle = {}
  private queue: QueuedGesture[] = []
  private cooldownUntil = new Map<SemanticGestureName, number>()
  private elapsed = 0
  private playbackElapsed = 0
  private activeTurnId?: string
  private spokenCharacters = new Map<string, number>()
  private explainStarted = new Set<string>()
  private emphasizeStarted = new Set<string>()
  private lastReconcileReason?: string

  constructor(
    root: THREE.Object3D,
    clips: ReadonlyMap<ConversationMotionId, THREE.AnimationClip>,
  ) {
    this.root = root
    this.clips = clips
    this.mixer = new THREE.AnimationMixer(root)
  }

  setState(state: AvatarState, lifecycle: BodyLifecycle = {}): void {
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    if (state === this.state) {
      this.reconcileCurrentStateMotion('state-reasserted', lifecycle)
      return
    }
    const previous = this.state
    this.state = state
    this.queue = this.queue.filter(({ request }) => SEMANTIC_GESTURE_SPECS[request.name].allowedStates.includes(state))
    if (
      this.active?.gesture
      && SEMANTIC_GESTURE_SPECS[this.active.gesture].allowedStates.includes(state)
    ) return
    if (state === 'LISTENING' && previous !== 'LISTENING') {
      this.play('chest-open', 'once', 'neutral-idle')
      return
    }
    if (state === 'END_OF_TURN_PENDING') {
      this.play('agreement', 'once', 'folded-arms')
      return
    }
    if (state === 'THINKING' && this.active?.id === 'agreement' && this.active.mode === 'once') {
      return
    }
    this.reconcileCurrentStateMotion('state-transition', lifecycle)
  }

  updateLifecycle(lifecycle: BodyLifecycle): boolean {
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    this.queue = this.queue.filter(({ request, expiresAt }) => (
      expiresAt >= this.elapsed && this.lifecycleMatches(request)
    ))
    if (this.active?.request && !this.lifecycleMatches(this.active.request)) {
      const obsolete = this.active.action
      obsolete.fadeOut(LOOP_TRANSITION_SECONDS)
      this.fading.push({ action: obsolete, remaining: LOOP_TRANSITION_SECONDS })
      this.active = undefined
    }
    this.reconcileCurrentStateMotion('lifecycle-updated')
    return true
  }

  activateConversation(sessionId?: string): boolean {
    const key = sessionId || 'local-session'
    if (this.greetedSessions.has(key)) return false
    this.greetedSessions.add(key)
    this.requestGesture({ name: 'greeting', intensity: 1, speed: 1, source: 'state', timestampMs: this.elapsed * 1000, sessionId })
    return true
  }

  requestGesture(request: SemanticGestureRequest): boolean {
    if (!SEMANTIC_GESTURE_NAMES.includes(request.name)) return false
    if (!this.lifecycleMatches(request)) return false
    const spec = SEMANTIC_GESTURE_SPECS[request.name]
    if (!spec.allowedStates.includes(this.state)) return false
    if ((this.cooldownUntil.get(request.name) ?? 0) > this.elapsed) return false
    const normalized = { ...request, intensity: THREE.MathUtils.clamp(request.intensity, .25, 1), speed: THREE.MathUtils.clamp(request.speed, .5, 1.5) }
    if (this.active?.gesture) {
      const current = SEMANTIC_GESTURE_SPECS[this.active.gesture]
      if (current.priority > spec.priority || !current.interruptible) {
        if (this.queue.length >= 2) return false
        this.queue.push({ request: normalized, expiresAt: this.elapsed + Math.max(2, spec.durationSeconds) })
        return true
      }
    }
    this.startGesture(normalized)
    return true
  }

  setSpokenTextLength(turnId: string, characters: number): void {
    this.spokenCharacters.set(turnId, Math.max(0, Math.floor(characters)))
  }

  playbackStarted(turnId?: string, lifecycle: BodyLifecycle = {}): void {
    this.playbackActive = true
    this.activeTurnId = turnId
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    this.playbackElapsed = 0
    this.play('talking-idle', 'loop')
    if (turnId && (this.spokenCharacters.get(turnId) ?? 0) >= 28 && !this.explainStarted.has(turnId)) {
      this.explainStarted.add(turnId)
      this.requestGesture({ name: 'explain', intensity: .8, speed: 1, source: 'state', timestampMs: this.elapsed * 1000, ...this.lifecycle })
    }
  }

  playbackEnded(): void {
    this.playbackActive = false
    this.activeTurnId = undefined
    this.playbackElapsed = 0
    this.reconcileCurrentStateMotion('playback-ended')
  }

  interrupt(): void {
    this.playbackActive = false
    this.activeTurnId = undefined
    this.playbackElapsed = 0
    this.state = 'INTERRUPTED'
    this.queue = []
    this.play('alternate-idle', 'loop')
  }

  setSuspended(suspended: boolean): void {
    if (suspended === this.suspended) {
      if (!suspended) this.reconcileCurrentStateMotion('ownership-reasserted')
      return
    }
    this.suspended = suspended
    if (suspended) this.stopActions()
    else this.reconcileCurrentStateMotion('ownership-restored')
  }

  reconcileCurrentStateMotion(reason: string, lifecycle: BodyLifecycle = {}): boolean {
    if (!this.lifecycleMatches(lifecycle)) return false
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    this.lastReconcileReason = reason
    if (this.suspended || this.clips.size === 0) return false
    if (this.active?.mode === 'once' && this.activeActionIsHealthy(this.active)) return true
    const expected = this.stateMotion()
    if (
      this.active?.id === expected
      && this.active.mode === 'loop'
      && this.activeActionIsHealthy(this.active)
    ) return true
    this.play(expected, 'loop', undefined, true)
    return Boolean(
      this.active?.id === expected
      && this.active.mode === 'loop'
      && this.activeActionIsHealthy(this.active)
    )
  }

  update(delta: number): void {
    if (this.suspended) return
    const bounded = Math.min(0.1, Math.max(0, delta))
    this.elapsed += bounded
    if (this.playbackActive) {
      this.playbackElapsed += bounded
      const turnId = this.activeTurnId
      if (turnId && this.playbackElapsed >= 4.5 && (this.spokenCharacters.get(turnId) ?? 0) >= 80 && !this.emphasizeStarted.has(turnId)) {
        this.emphasizeStarted.add(turnId)
        this.requestGesture({ name: 'emphasize', intensity: .85, speed: 1, source: 'state', timestampMs: this.elapsed * 1000, ...this.lifecycle })
      }
    }
    this.mixer.update(bounded)
    this.fading = this.fading.filter((entry) => {
      entry.remaining -= bounded
      if (entry.remaining > 0) return true
      entry.action.stop()
      return false
    })
    if (this.active?.mode === 'once' && this.active.action.time >= this.active.clip.duration - 1e-4) {
      if (this.active.gesture) this.cooldownUntil.set(this.active.gesture, this.elapsed + SEMANTIC_GESTURE_SPECS[this.active.gesture].cooldownSeconds)
      if (!this.startNextQueued()) this.reconcileCurrentStateMotion('temporary-motion-completed')
      return
    }
  }

  diagnostics(): ConversationMotionDiagnostics {
    const action = this.active?.action
    return {
      installed: [...this.clips.keys()].sort(),
      catalogReady: this.clips.size > 0,
      active: this.active?.id,
      mappedStateMotion: this.stateMotion(),
      state: this.state,
      mode: this.active?.mode,
      ownership: this.suspended ? 'suspended'
        : !this.active ? 'unavailable'
          : this.active.mode === 'once' ? 'temporary' : 'persistent-state',
      suspended: this.suspended,
      actionRunning: action?.isRunning() ?? false,
      actionEnabled: action?.enabled ?? false,
      actionPaused: action?.paused ?? false,
      actionTimeSeconds: action?.time,
      actionDurationSeconds: this.active?.clip.duration,
      effectiveWeight: action?.getEffectiveWeight(),
      effectiveTimeScale: action?.getEffectiveTimeScale(),
      queueDepth: this.queue.length,
      activeGesture: this.active?.gesture,
      gestureSource: this.active?.request?.source,
      lifecycle: { ...this.lifecycle },
      useCase: this.active ? DEFAULT_CONVERSATION_MOTION_USE_CASES[this.active.id] : undefined,
      lastReconcileReason: this.lastReconcileReason,
    }
  }

  dispose(): void {
    this.stopActions()
    for (const clip of this.clips.values()) this.mixer.uncacheClip(clip)
    this.mixer.uncacheRoot(this.root)
    this.greetedSessions.clear()
    this.spokenCharacters.clear()
    this.explainStarted.clear()
    this.emphasizeStarted.clear()
  }

  private stateMotion(): ConversationMotionId {
    if (this.playbackActive) return 'talking-idle'
    if (this.state === 'THINKING' || this.state === 'TOOL_WAIT') return 'folded-arms'
    if (this.state === 'SLEEP' || this.state === 'ERROR' || this.state === 'RECOVERING') return 'restrained-clasped'
    if (this.state === 'INTERRUPTED') return 'alternate-idle'
    return 'neutral-idle'
  }

  private play(
    requested: ConversationMotionId,
    mode: 'loop' | 'once',
    fallback?: ConversationMotionId,
    force = false,
    gesture?: SemanticGestureName,
    request?: SemanticGestureRequest,
  ): void {
    if (this.suspended) return
    const id = this.clips.has(requested) ? requested : this.fallbackMotion()
    const clip = this.clips.get(id)
    if (!clip) return
    if (
      !force
      && this.active?.id === id
      && this.active.mode === mode
      && this.activeActionIsHealthy(this.active)
    ) return
    const previousMotion = this.active
    const previous = previousMotion?.action
    const action = this.mixer.clipAction(clip)
    this.fading = this.fading.filter((entry) => {
      if (entry.action !== action) return true
      entry.action.stopFading()
      return false
    })
    if (previous === action) previous.stop()
    else if (previous) {
      const blendOut = previousMotion?.gesture
        ? SEMANTIC_GESTURE_SPECS[previousMotion.gesture].blendOutSeconds
        : LOOP_TRANSITION_SECONDS
      previous.fadeOut(blendOut)
      this.fading.push({ action: previous, remaining: blendOut })
    }
    action.enabled = true
    action.clampWhenFinished = mode === 'once'
    action.setLoop(mode === 'once' ? THREE.LoopOnce : THREE.LoopRepeat, mode === 'once' ? 1 : Infinity)
    const spec = gesture ? SEMANTIC_GESTURE_SPECS[gesture] : undefined
    const requestedSpeed = (spec?.speed ?? 1) * (request?.speed ?? 1)
    const timeScale = spec && mode === 'once'
      ? clip.duration / (spec.durationSeconds / requestedSpeed)
      : requestedSpeed
    action.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight((spec?.weight ?? 1) * (request?.intensity ?? 1)).fadeIn(spec?.blendInSeconds ?? LOOP_TRANSITION_SECONDS).play()
    this.active = { id, action, clip, mode, fallback, gesture, request }
  }

  private fallbackMotion(): ConversationMotionId {
    for (const id of ['neutral-idle', 'alternate-idle', 'restrained-clasped'] as const) {
      if (this.clips.has(id)) return id
    }
    return [...this.clips.keys()][0] ?? 'neutral-idle'
  }

  private stopActions(): void {
    this.mixer.stopAllAction()
    this.active = undefined
    this.fading = []
    this.queue = []
  }

  private startGesture(request: SemanticGestureRequest): void {
    const spec = SEMANTIC_GESTURE_SPECS[request.name]
    this.play(spec.motion, 'once', spec.fallback, true, request.name, request)
  }

  private startNextQueued(): boolean {
    while (this.queue.length) {
      const queued = this.queue.shift()!
      if (queued.expiresAt < this.elapsed || !this.lifecycleMatches(queued.request)) continue
      if (!SEMANTIC_GESTURE_SPECS[queued.request.name].allowedStates.includes(this.state)) continue
      this.startGesture(queued.request)
      return true
    }
    return false
  }

  private activeActionIsHealthy(active: ActiveMotion): boolean {
    return active.action.enabled
      && !active.action.paused
      && active.action.isRunning()
      && Number.isFinite(active.action.time)
      && Number.isFinite(active.action.getEffectiveWeight())
      && Number.isFinite(active.action.getEffectiveTimeScale())
      && active.action.getEffectiveWeight() > 1e-6
      && Math.abs(active.action.getEffectiveTimeScale()) > 1e-6
  }

  private lifecycleMatches(request: BodyLifecycle): boolean {
    for (const key of ['sessionId', 'turnId', 'generationId'] as const) {
      if (request[key] && this.lifecycle[key] && request[key] !== this.lifecycle[key]) return false
    }
    return true
  }
}
