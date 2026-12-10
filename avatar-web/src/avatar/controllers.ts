import * as THREE from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { SpeechMouth } from '../types'
import type { VisemeName } from 'three-vrm-lip-sync'
import type { AvatarControl } from '../types'

const EMOTION_EXPRESSIONS: Record<AvatarControl['emotion'], string[]> = {
  neutral: [], happy: ['happy', 'relaxed'], excited: ['happy', 'surprised'],
  concerned: ['sad'], sad: ['sad'], annoyed: ['angry'], thinking: ['relaxed'],
  surprised: ['surprised'],
}

const VOWEL_ALIASES: Record<VisemeName, string[]> = {
  aa: ['aa', 'a'], ih: ['ih', 'i'], ou: ['ou', 'u'], ee: ['ee', 'e'], oh: ['oh', 'o'],
}

function bone(vrm: VRM, names: VRMHumanBoneName[]): THREE.Object3D | null {
  for (const name of names) {
    const node = vrm.humanoid?.getNormalizedBoneNode(name)
    if (node) return node
  }
  return null
}

export class ExpressionArbiter {
  private current = new Map<string, number>()
  private claims = new Map<string, Map<string, { value: number; priority: number }>>()
  private available = new Set<string>()
  private mouthOverrides = new Map<string, string>()

  attach(vrm: VRM): void {
    this.current.clear()
    this.claims.clear()
    const expressions = vrm.expressionManager?.expressions ?? []
    this.available = new Set(expressions.map((item) => item.expressionName))
    this.mouthOverrides = new Map(expressions.map((item) => [item.expressionName, item.overrideMouth]))
  }

  names(): string[] { return [...this.available].sort() }
  supports(name: string): boolean { return this.available.has(name) }
  resolve(candidates: string[]): string | undefined {
    for (const candidate of candidates) {
      if (this.supports(candidate)) return candidate
      const insensitive = [...this.available].find(
        (name) => name.toLowerCase() === candidate.toLowerCase(),
      )
      if (insensitive) return insensitive
    }
    return undefined
  }

  set(source: string, name: string, value: number, priority = 50): boolean {
    if (!this.supports(name)) return false
    const sourceClaims = this.claims.get(source) ?? new Map()
    sourceClaims.set(name, { value: THREE.MathUtils.clamp(value, 0, 1), priority })
    this.claims.set(source, sourceClaims)
    return true
  }

  clearSource(source: string): void { this.claims.delete(source) }

  reset(): void {
    this.claims.clear()
    for (const name of this.available) this.current.set(name, 0)
  }

  update(vrm: VRM, delta: number, speaking = false): void {
    for (const name of this.available) {
      let target = 0
      let priority = -1
      for (const source of this.claims.values()) {
        const claim = source.get(name)
        if (claim && claim.priority >= priority) {
          target = claim.value
          priority = claim.priority
        }
      }
      const override = this.mouthOverrides.get(name)
      // A full smile can replace the authored vowel morphs on VRM 1.0 avatars.
      if (speaking && override === 'blend') target = Math.min(target, 0.25)
      const rate = this.claims.get('lip-sync')?.has(name) ? 55 : 18
      const next = speaking && override === 'block' ? 0
        : THREE.MathUtils.damp(this.current.get(name) ?? 0, target, rate, delta)
      this.current.set(name, next)
      vrm.expressionManager?.setValue(name, THREE.MathUtils.clamp(next, 0, 1))
    }
  }
}

export class GazeController {
  private pointer = new THREE.Vector2()
  private idleOffset = new THREE.Vector2()
  private smoothed = new THREE.Vector2()
  private applied = new THREE.Vector2()
  private mode: AvatarControl['gaze'] = 'user'
  private testElapsed = -1
  private headMotionSuppressed = false

  describe(vrm: VRM): string {
    if (!vrm.humanoid?.getNormalizedBoneNode('head')) return 'UNAVAILABLE: head missing'
    return vrm.lookAt ? 'VRMLookAt eyes + head fallback' : 'fallback:head bone (VRMLookAt unavailable)'
  }

  setPointer(x: number, y: number): void {
    this.pointer.set(THREE.MathUtils.clamp(x, -0.8, 0.8), THREE.MathUtils.clamp(y, -0.65, 0.65))
  }
  setIdleOffset(x: number, y: number): void {
    this.idleOffset.set(
      THREE.MathUtils.clamp(x, -0.44, 0.44),
      THREE.MathUtils.clamp(y, -0.4, 0.4),
    )
  }
  setMode(mode: AvatarControl['gaze']): void { this.mode = mode }
  setHeadMotionSuppressed(suppressed: boolean): void { this.headMotionSuppressed = suppressed }
  startTest(): void { this.testElapsed = 0 }

  reset(vrm: VRM): void {
    const head = bone(vrm, ['head'])
    if (head) {
      head.rotation.x -= this.applied.y
      head.rotation.y -= this.applied.x
    }
    this.pointer.set(0, 0)
    this.idleOffset.set(0, 0)
    this.smoothed.set(0, 0)
    this.applied.set(0, 0)
    this.mode = 'user'
    this.headMotionSuppressed = false
    this.testElapsed = -1
  }

  update(vrm: VRM, delta: number, lookTarget: THREE.Object3D): void {
    const head = bone(vrm, ['head'])
    if (!head) return
    head.rotation.x -= this.applied.y
    head.rotation.y -= this.applied.x

    let desired = this.pointer
    if (this.testElapsed >= 0) {
      this.testElapsed += delta
      const sequence = [
        new THREE.Vector2(-0.65, 0), new THREE.Vector2(0.65, 0),
        new THREE.Vector2(0, 0.5), new THREE.Vector2(0, -0.4), new THREE.Vector2(0, 0),
      ]
      desired = sequence[Math.min(sequence.length - 1, Math.floor(this.testElapsed / 0.7))]
      if (this.testElapsed >= sequence.length * 0.7) this.testElapsed = -1
    } else if (this.mode === 'thinking') desired = new THREE.Vector2(-0.4, 0.32)
    else if (this.mode === 'away') desired = new THREE.Vector2(0.55, 0)
    else if (this.pointer.lengthSq() < 0.0025) desired = this.idleOffset

    this.smoothed.x = THREE.MathUtils.damp(this.smoothed.x, desired.x, 5.5, delta)
    this.smoothed.y = THREE.MathUtils.damp(this.smoothed.y, desired.y, 5.5, delta)
    this.applied.set(
      this.headMotionSuppressed ? 0 : this.smoothed.x * 0.16,
      this.headMotionSuppressed ? 0 : -this.smoothed.y * 0.11,
    )
    head.rotation.x += this.applied.y
    head.rotation.y += this.applied.x

    const headPosition = head.getWorldPosition(new THREE.Vector3())
    lookTarget.position.set(
      headPosition.x + this.smoothed.x * 0.65,
      headPosition.y + this.smoothed.y * 0.42,
      headPosition.z + 2.2,
    )
  }
}

export class ExpressionController {
  set(control: AvatarControl, arbiter: ExpressionArbiter): string {
    arbiter.clearSource('emotion')
    const selected = arbiter.resolve(EMOTION_EXPRESSIONS[control.emotion])
    if (selected) {
      arbiter.set('emotion', selected, control.intensity, 40)
      return selected
    }
    return control.emotion === 'neutral' ? 'neutral' : `UNAVAILABLE:${control.emotion}`
  }

  test(emotion: 'happy' | 'sad' | 'surprised', arbiter: ExpressionArbiter): string {
    arbiter.clearSource('developer-expression')
    const selected = arbiter.resolve(EMOTION_EXPRESSIONS[emotion])
    if (!selected) return `UNAVAILABLE: ${emotion}; supported=${arbiter.names().join(',') || 'none'}`
    arbiter.set('developer-expression', selected, 0.85, 80)
    return `expression:${selected}`
  }

  reset(arbiter: ExpressionArbiter): void {
    arbiter.clearSource('emotion')
    arbiter.clearSource('developer-expression')
  }
}

export class LipSyncController {
  private shapes: { vowel: VisemeName; expression: string }[] = []

  attach(arbiter: ExpressionArbiter): void {
    this.shapes = []
    for (const vowel of Object.keys(VOWEL_ALIASES) as VisemeName[]) {
      const expression = arbiter.resolve(VOWEL_ALIASES[vowel])
      if (expression) this.shapes.push({ vowel, expression })
    }
  }

  describe(): string {
    return this.shapes.length ? this.shapes.map((shape) => shape.expression).join('/')
      : 'UNAVAILABLE: no vowel expression'
  }

  setManual(value: number, arbiter: ExpressionArbiter): string {
    const mouth = this.shapes[0]?.expression
    arbiter.clearSource('manual-mouth')
    if (!mouth) return this.describe()
    if (value > 0) arbiter.set('manual-mouth', mouth, value, 90)
    return `mouth:${mouth}`
  }

  update(speech: SpeechMouth, arbiter: ExpressionArbiter): number {
    if (!this.shapes.length) return 0
    const weights = speech.vowels
    const fallback = !weights || this.shapes.length === 1
    const provided = this.shapes.reduce((sum, shape) => sum + (weights?.[shape.vowel] ?? 0), 0)
    const missing = weights ? Math.max(0, Object.values(weights).reduce((a, b) => a + b, 0) - provided) : 0
    let opening = 0
    for (const [i, shape] of this.shapes.entries()) {
      const value = fallback ? (i === 0 ? speech.level : 0)
        : weights[shape.vowel] + (i === 0 ? missing : 0)
      arbiter.set('lip-sync', shape.expression, value, 70)
      opening += value
    }
    return Math.min(opening, 1)
  }

  reset(arbiter: ExpressionArbiter): void {
    arbiter.clearSource('lip-sync')
    arbiter.clearSource('manual-mouth')
  }
}
