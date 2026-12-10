import * as THREE from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { ExpressionArbiter } from './controllers'

type Range = Readonly<{ min: number; max: number }>
type MotionChannel = 'gaze' | 'headShoulder' | 'hand' | 'weight' | 'posture'

interface MotionConfig {
  durationSeconds: Range
  cooldownSeconds: Range
  recoveryFraction: number
}

interface MotionEvent {
  channel: MotionChannel
  startedAt: number
  duration: number
  targets: Record<string, number>
}

interface BlinkEvent {
  startedAt: number
  double: boolean
  gap: number
}

interface IdleRig {
  chest?: THREE.Object3D
  spine?: THREE.Object3D
  hips?: THREE.Object3D
  head?: THREE.Object3D
  leftShoulder?: THREE.Object3D
  rightShoulder?: THREE.Object3D
  leftHand?: THREE.Object3D
  rightHand?: THREE.Object3D
}

export interface LivingIdleEventRecord {
  channel: MotionChannel | 'blink'
  startedAt: number
  duration: number
  targets: Record<string, number | boolean>
}

export interface LivingIdleDiagnostics {
  seed: number
  elapsed: number
  prngDecisions: number
  enabled: boolean
  breathingEnabled: boolean
  disposed: boolean
  capabilities: Record<string, boolean>
  nextEvents: Record<string, number>
  activeValues: Record<string, number>
  events: LivingIdleEventRecord[]
}

const degrees = THREE.MathUtils.degToRad

export const LIVING_IDLE_MAX_COMBINED_BONE_RADIANS = degrees(3)

export const LIVING_IDLE_CONFIG = {
  breathing: {
    cycleSeconds: { min: 4.4, max: 5.8 },
    cooldownSeconds: { min: 0, max: 0 },
    chestPitchRadians: { min: degrees(0.45), max: degrees(0.7) },
    shoulderRollRadians: { min: degrees(0.12), max: degrees(0.22) },
    neutralRecoverySeconds: 0.8,
  },
  controller: { neutralRecoverySeconds: 0.8 },
  blink: {
    cooldownSeconds: { min: 2.5, max: 7 },
    attackSeconds: 0.075,
    holdSeconds: 0.045,
    releaseSeconds: 0.13,
    doubleProbability: 0.13,
    doubleGapSeconds: { min: 0.12, max: 0.28 },
    amplitude: { min: 0, max: 1 },
    neutralRecoverySeconds: 0.13,
  },
  gaze: {
    durationSeconds: { min: 2.4, max: 4.8 },
    cooldownSeconds: { min: 4, max: 12 },
    recoveryFraction: 0.24,
    yawRadians: { min: degrees(1.2), max: degrees(4) },
    pitchRadians: { min: degrees(0.7), max: degrees(2.5) },
  },
  headShoulder: {
    durationSeconds: { min: 3.5, max: 7 },
    cooldownSeconds: { min: 7, max: 18 },
    recoveryFraction: 0.28,
    headRollRadians: { min: degrees(0.5), max: degrees(2) },
    shoulderRollRadians: { min: degrees(0.25), max: degrees(0.8) },
  },
  hand: {
    durationSeconds: { min: 7, max: 14 },
    cooldownSeconds: { min: 15, max: 40 },
    recoveryFraction: 0.3,
    rotationRadians: { min: degrees(0.35), max: degrees(1.1) },
  },
  weight: {
    durationSeconds: { min: 7, max: 13 },
    cooldownSeconds: { min: 12, max: 35 },
    recoveryFraction: 0.3,
    hipsRollRadians: { min: degrees(0.25), max: degrees(0.75) },
    spineYawRadians: { min: degrees(0.2), max: degrees(0.65) },
  },
  posture: {
    durationSeconds: { min: 14, max: 26 },
    cooldownSeconds: { min: 30, max: 90 },
    recoveryFraction: 0.32,
    spinePitchRadians: { min: degrees(0.35), max: degrees(1.15) },
    chestYawRadians: { min: degrees(0.25), max: degrees(0.85) },
    shoulderPitchRadians: { min: degrees(0.2), max: degrees(0.6) },
  },
} as const

const MOTION_CONFIG: Record<MotionChannel, MotionConfig> = {
  gaze: LIVING_IDLE_CONFIG.gaze,
  headShoulder: LIVING_IDLE_CONFIG.headShoulder,
  hand: LIVING_IDLE_CONFIG.hand,
  weight: LIVING_IDLE_CONFIG.weight,
  posture: LIVING_IDLE_CONFIG.posture,
}

const MOTION_CHANNELS = Object.keys(MOTION_CONFIG) as MotionChannel[]
const BLINK_SOURCE = 'living-idle-blink'

class SeededRandom {
  private state: number
  readonly seed: number
  decisions = 0

  constructor(seed: number) {
    this.seed = seed
    this.state = seed >>> 0
  }

  reset(): void {
    this.state = this.seed >>> 0
    this.decisions = 0
  }

  next(): number {
    this.decisions += 1
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let value = this.state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function normalizedBone(vrm: VRM, name: VRMHumanBoneName): THREE.Object3D | undefined {
  return vrm.humanoid?.getNormalizedBoneNode(name) ?? undefined
}

function boundedRange(random: SeededRandom, range: Range): number {
  return range.min + (range.max - range.min) * random.next()
}

function signedMagnitude(random: SeededRandom, range: Range): number {
  const magnitude = boundedRange(random, range)
  return random.next() < 0.5 ? -magnitude : magnitude
}

function smoothstep(value: number): number {
  const bounded = THREE.MathUtils.clamp(value, 0, 1)
  return bounded * bounded * (3 - 2 * bounded)
}

function motionEnvelope(now: number, event: MotionEvent, recoveryFraction: number): number {
  const progress = (now - event.startedAt) / event.duration
  if (progress <= 0 || progress >= 1) return 0
  const attackFraction = Math.min(0.25, recoveryFraction)
  if (progress < attackFraction) return smoothstep(progress / attackFraction)
  if (progress > 1 - recoveryFraction) {
    return smoothstep((1 - progress) / recoveryFraction)
  }
  return 1
}

export function createLivingIdleSeed(): number {
  const values = new Uint32Array(1)
  globalThis.crypto.getRandomValues(values)
  return values[0] ?? 0
}

export class AutonomousLivingIdleController {
  readonly seed: number
  private readonly random: SeededRandom
  private vrm?: VRM
  private rig: IdleRig = {}
  private blinkNames: string[] = []
  private applied = new Map<THREE.Object3D, THREE.Vector3>()
  private activeEvents = new Map<MotionChannel, MotionEvent>()
  private nextEvents: Record<MotionChannel, number> = {
    gaze: 0, headShoulder: 0, hand: 0, weight: 0, posture: 0,
  }
  private history: LivingIdleEventRecord[] = []
  private epoch?: number
  private now = 0
  private previousNow = 0
  private breathCycle = 5
  private breathChestAmplitude = 0
  private breathShoulderAmplitude = 0
  private breathingMix = 1
  private idleMix = 1
  private bodyMotionMix = 1
  private blink?: BlinkEvent
  private nextBlinkAt = 0
  private blinkValue = 0
  private gazeOffset = new THREE.Vector2()
  private enabled = true
  private breathingEnabled = true
  private bodyMotionSuppressed = false
  private terminallyDisposed = false

  constructor(seed: number) {
    this.seed = seed
    this.random = new SeededRandom(seed)
    this.resetSchedule()
  }

  attach(vrm: VRM, arbiter: ExpressionArbiter): void {
    if (this.terminallyDisposed) return
    if (this.vrm) this.detach(arbiter)
    this.vrm = vrm
    this.rig = {
      chest: normalizedBone(vrm, 'upperChest') ?? normalizedBone(vrm, 'chest')
        ?? normalizedBone(vrm, 'spine'),
      spine: normalizedBone(vrm, 'spine') ?? normalizedBone(vrm, 'chest'),
      hips: normalizedBone(vrm, 'hips'),
      head: normalizedBone(vrm, 'head'),
      leftShoulder: normalizedBone(vrm, 'leftShoulder'),
      rightShoulder: normalizedBone(vrm, 'rightShoulder'),
      leftHand: normalizedBone(vrm, 'leftHand'),
      rightHand: normalizedBone(vrm, 'rightHand'),
    }
    this.blinkNames = arbiter.supports('blink') ? ['blink']
      : arbiter.supports('blinkLeft') && arbiter.supports('blinkRight')
        ? ['blinkLeft', 'blinkRight'] : []
    this.reset(arbiter)
  }

  detach(arbiter: ExpressionArbiter): void {
    this.removeAppliedOffsets()
    arbiter.clearSource(BLINK_SOURCE)
    this.vrm = undefined
    this.rig = {}
    this.blinkNames = []
    this.gazeOffset.set(0, 0)
    this.applied.clear()
    this.activeEvents.clear()
  }

  dispose(arbiter: ExpressionArbiter): void {
    this.detach(arbiter)
    this.terminallyDisposed = true
  }

  reset(arbiter: ExpressionArbiter): void {
    this.removeAppliedOffsets()
    arbiter.clearSource(BLINK_SOURCE)
    this.random.reset()
    this.epoch = undefined
    this.now = 0
    this.previousNow = 0
    this.breathingMix = this.breathingEnabled ? 1 : 0
    this.idleMix = this.enabled ? 1 : 0
    this.bodyMotionMix = this.bodyMotionSuppressed ? 0 : 1
    this.history = []
    this.blink = undefined
    this.blinkValue = 0
    this.gazeOffset.set(0, 0)
    this.activeEvents.clear()
    this.resetSchedule()
  }

  beginFrame(vrm: VRM): void {
    if (this.terminallyDisposed || vrm !== this.vrm) return
    this.removeAppliedOffsets()
  }

  update(vrm: VRM, elapsed: number, arbiter: ExpressionArbiter): void {
    if (this.terminallyDisposed || vrm !== this.vrm) return
    if (this.epoch === undefined) this.epoch = elapsed
    const nextNow = Math.max(this.now, elapsed - this.epoch)
    const frameDelta = Math.min(0.25, Math.max(0, nextNow - this.previousNow))
    this.now = nextNow
    this.previousNow = nextNow
    this.breathingMix = this.recoverMix(
      this.breathingMix, this.breathingEnabled ? 1 : 0, frameDelta,
      LIVING_IDLE_CONFIG.breathing.neutralRecoverySeconds,
    )
    this.idleMix = this.recoverMix(
      this.idleMix, this.enabled ? 1 : 0, frameDelta,
      LIVING_IDLE_CONFIG.controller.neutralRecoverySeconds,
    )
    this.bodyMotionMix = this.recoverMix(
      this.bodyMotionMix, this.bodyMotionSuppressed ? 0 : 1, frameDelta, 0.35,
    )
    this.updateBlink(arbiter)
    if (this.breathingMix > 0) this.applyBreathing()
    this.applyScheduledMotion()
  }

  setBreathingEnabled(enabled: boolean): void {
    this.breathingEnabled = enabled
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) {
      this.activeEvents.clear()
      this.scheduleMotionFrom(this.now)
    }
  }

  setBodyMotionSuppressed(suppressed: boolean): void {
    this.bodyMotionSuppressed = suppressed
  }

  triggerBlink(doubleBlink = false): void {
    if (this.terminallyDisposed || !this.vrm || !this.blinkNames.length) return
    const gap = doubleBlink
      ? boundedRange(this.random, LIVING_IDLE_CONFIG.blink.doubleGapSeconds) : 0
    this.startBlink(doubleBlink, gap)
  }

  copyGazeOffset(target: THREE.Vector2): void {
    target.copy(this.gazeOffset)
  }

  describeBlink(): string {
    if (this.blinkNames.length === 1) return `preset:${this.blinkNames[0]}`
    if (this.blinkNames.length === 2) return 'fallback:blinkLeft+blinkRight'
    return 'UNAVAILABLE: blink/blinkLeft/blinkRight missing'
  }

  describeBreathing(): string {
    return this.rig.chest ? 'bounded additive chest/shoulders'
      : 'UNAVAILABLE: chest/upperChest/spine missing'
  }

  describe(): string {
    const available = Object.entries(this.capabilities())
      .filter(([, value]) => value).map(([name]) => name)
    return `seed:${this.seed >>> 0}; channels:${available.join(',') || 'none'}`
  }

  diagnostics(): LivingIdleDiagnostics {
    const activeValues: Record<string, number> = {
      blink: this.blinkValue,
      gazeYaw: this.gazeOffset.x,
      gazePitch: this.gazeOffset.y,
      breathingMix: this.breathingMix,
      idleMix: this.idleMix,
      bodyMotionMix: this.bodyMotionMix,
    }
    for (const [node, offset] of this.applied) {
      activeValues[`bone:${node.name || node.uuid}:x`] = offset.x
      activeValues[`bone:${node.name || node.uuid}:y`] = offset.y
      activeValues[`bone:${node.name || node.uuid}:z`] = offset.z
    }
    return {
      seed: this.seed >>> 0,
      elapsed: this.now,
      prngDecisions: this.random.decisions,
      enabled: this.enabled,
      breathingEnabled: this.breathingEnabled,
      disposed: this.terminallyDisposed,
      capabilities: this.capabilities(),
      nextEvents: { ...this.nextEvents, blink: this.nextBlinkAt },
      activeValues,
      events: this.history.map((event) => ({
        ...event, targets: { ...event.targets },
      })),
    }
  }

  private capabilities(): Record<string, boolean> {
    return {
      breathing: Boolean(this.rig.chest),
      blink: Boolean(this.blinkNames.length),
      gaze: Boolean(this.rig.head),
      head: Boolean(this.rig.head),
      shoulders: Boolean(this.rig.leftShoulder || this.rig.rightShoulder),
      hands: Boolean(this.rig.leftHand || this.rig.rightHand),
      weight: Boolean(this.rig.hips || this.rig.spine),
      posture: Boolean(this.rig.spine || this.rig.chest),
    }
  }

  private resetSchedule(): void {
    this.breathCycle = boundedRange(this.random, LIVING_IDLE_CONFIG.breathing.cycleSeconds)
    this.breathChestAmplitude = boundedRange(
      this.random, LIVING_IDLE_CONFIG.breathing.chestPitchRadians,
    )
    this.breathShoulderAmplitude = boundedRange(
      this.random, LIVING_IDLE_CONFIG.breathing.shoulderRollRadians,
    )
    this.nextBlinkAt = boundedRange(this.random, LIVING_IDLE_CONFIG.blink.cooldownSeconds)
    this.scheduleMotionFrom(0)
  }

  private scheduleMotionFrom(now: number): void {
    for (const channel of MOTION_CHANNELS) {
      this.nextEvents[channel] = now + boundedRange(
        this.random, MOTION_CONFIG[channel].cooldownSeconds,
      )
    }
  }

  private applyBreathing(): void {
    const phase = this.now / this.breathCycle * Math.PI * 2
    const breath = Math.sin(phase) * this.breathingMix
    this.addOffset(this.rig.chest, breath * this.breathChestAmplitude, 0, 0)
    const shoulder = breath * this.breathShoulderAmplitude
    this.addOffset(this.rig.leftShoulder, 0, 0, shoulder)
    this.addOffset(this.rig.rightShoulder, 0, 0, -shoulder)
  }

  private applyScheduledMotion(): void {
    const gaze = this.advanceMotion('gaze', this.enabled)
    this.gazeOffset.set(
      (gaze?.targets.yaw ?? 0) / 0.16 * (gaze?.envelope ?? 0) * this.idleMix,
      (gaze?.targets.pitch ?? 0) / 0.11 * (gaze?.envelope ?? 0) * this.idleMix,
    )

    const head = this.advanceMotion('headShoulder', this.enabled)
    if (head) {
      const roll = head.targets.headRoll * head.envelope * this.idleMix * this.bodyMotionMix
      const shoulder = head.targets.shoulderRoll * head.envelope * this.idleMix * this.bodyMotionMix
      this.addOffset(this.rig.head, 0, 0, roll)
      this.addOffset(this.rig.leftShoulder, 0, 0, shoulder)
      this.addOffset(this.rig.rightShoulder, 0, 0, -shoulder)
    }

    const hand = this.advanceMotion('hand', this.enabled)
    if (hand) {
      const rotation = hand.targets.rotation * hand.envelope * this.idleMix * this.bodyMotionMix
      this.addOffset(this.rig.leftHand, 0, rotation * 0.35, rotation)
      this.addOffset(this.rig.rightHand, 0, -rotation * 0.35, -rotation)
    }

    const weight = this.advanceMotion('weight', this.enabled)
    if (weight) {
      this.addOffset(
        this.rig.hips, 0, 0,
        weight.targets.hipsRoll * weight.envelope * this.idleMix * this.bodyMotionMix,
      )
      this.addOffset(
        this.rig.spine, 0,
        weight.targets.spineYaw * weight.envelope * this.idleMix * this.bodyMotionMix, 0,
      )
    }

    const posture = this.advanceMotion('posture', this.enabled)
    if (posture) {
      this.addOffset(
        this.rig.spine,
        posture.targets.spinePitch * posture.envelope * this.idleMix * this.bodyMotionMix, 0, 0,
      )
      this.addOffset(
        this.rig.chest, 0,
        posture.targets.chestYaw * posture.envelope * this.idleMix * this.bodyMotionMix, 0,
      )
      const shoulder = posture.targets.shoulderPitch * posture.envelope
        * this.idleMix * this.bodyMotionMix
      this.addOffset(this.rig.leftShoulder, shoulder, 0, 0)
      this.addOffset(this.rig.rightShoulder, shoulder, 0, 0)
    }
  }

  private advanceMotion(
    channel: MotionChannel,
    allowStart: boolean,
  ): (MotionEvent & { envelope: number }) | undefined {
    const config = MOTION_CONFIG[channel]
    let event = this.activeEvents.get(channel)
    if (event && this.now >= event.startedAt + event.duration) {
      this.activeEvents.delete(channel)
      this.nextEvents[channel] = this.now + boundedRange(this.random, config.cooldownSeconds)
      event = undefined
    }
    if (
      !event && allowStart && this.now >= this.nextEvents[channel]
      && this.channelAvailable(channel)
    ) {
      event = this.createMotionEvent(channel, config)
      this.activeEvents.set(channel, event)
      this.record({
        channel,
        startedAt: event.startedAt,
        duration: event.duration,
        targets: { ...event.targets },
      })
    }
    if (!event) return undefined
    return {
      ...event,
      envelope: motionEnvelope(this.now, event, config.recoveryFraction),
    }
  }

  private channelAvailable(channel: MotionChannel): boolean {
    if (channel === 'gaze' || channel === 'headShoulder') return Boolean(this.rig.head)
    if (channel === 'hand') return Boolean(this.rig.leftHand || this.rig.rightHand)
    if (channel === 'weight') return Boolean(this.rig.hips || this.rig.spine)
    return Boolean(this.rig.spine || this.rig.chest)
  }

  private createMotionEvent(channel: MotionChannel, config: MotionConfig): MotionEvent {
    const targets: Record<string, number> = {}
    if (channel === 'gaze') {
      targets.yaw = signedMagnitude(this.random, LIVING_IDLE_CONFIG.gaze.yawRadians)
      targets.pitch = signedMagnitude(this.random, LIVING_IDLE_CONFIG.gaze.pitchRadians)
    } else if (channel === 'headShoulder') {
      targets.headRoll = signedMagnitude(
        this.random, LIVING_IDLE_CONFIG.headShoulder.headRollRadians,
      )
      targets.shoulderRoll = signedMagnitude(
        this.random, LIVING_IDLE_CONFIG.headShoulder.shoulderRollRadians,
      )
    } else if (channel === 'hand') {
      targets.rotation = signedMagnitude(this.random, LIVING_IDLE_CONFIG.hand.rotationRadians)
    } else if (channel === 'weight') {
      targets.hipsRoll = signedMagnitude(this.random, LIVING_IDLE_CONFIG.weight.hipsRollRadians)
      targets.spineYaw = -Math.sign(targets.hipsRoll) * boundedRange(
        this.random, LIVING_IDLE_CONFIG.weight.spineYawRadians,
      )
    } else {
      targets.spinePitch = signedMagnitude(
        this.random, LIVING_IDLE_CONFIG.posture.spinePitchRadians,
      )
      targets.chestYaw = signedMagnitude(
        this.random, LIVING_IDLE_CONFIG.posture.chestYawRadians,
      )
      targets.shoulderPitch = signedMagnitude(
        this.random, LIVING_IDLE_CONFIG.posture.shoulderPitchRadians,
      )
    }
    return {
      channel,
      startedAt: this.now,
      duration: boundedRange(this.random, config.durationSeconds),
      targets,
    }
  }

  private updateBlink(arbiter: ExpressionArbiter): void {
    if (!this.blinkNames.length) {
      arbiter.clearSource(BLINK_SOURCE)
      this.blinkValue = 0
      return
    }
    if (!this.blink && this.now >= this.nextBlinkAt) {
      const doubleBlink = this.random.next() < LIVING_IDLE_CONFIG.blink.doubleProbability
      const gap = doubleBlink
        ? boundedRange(this.random, LIVING_IDLE_CONFIG.blink.doubleGapSeconds) : 0
      this.startBlink(doubleBlink, gap)
    }
    if (!this.blink) return
    const singleDuration = this.singleBlinkDuration()
    const total = singleDuration * (this.blink.double ? 2 : 1) + this.blink.gap
    const elapsed = this.now - this.blink.startedAt
    if (elapsed >= total) {
      this.blink = undefined
      this.blinkValue = 0
      arbiter.clearSource(BLINK_SOURCE)
      this.nextBlinkAt = this.now + boundedRange(
        this.random, LIVING_IDLE_CONFIG.blink.cooldownSeconds,
      )
      return
    }
    const local = this.blink.double && elapsed > singleDuration + this.blink.gap
      ? elapsed - singleDuration - this.blink.gap : elapsed
    this.blinkValue = local > singleDuration ? 0 : this.singleBlinkValue(local)
    for (const name of this.blinkNames) {
      arbiter.set(BLINK_SOURCE, name, this.blinkValue, 100)
    }
  }

  private startBlink(doubleBlink: boolean, gap: number): void {
    this.blink = { startedAt: this.now, double: doubleBlink, gap }
    this.record({
      channel: 'blink',
      startedAt: this.now,
      duration: this.singleBlinkDuration() * (doubleBlink ? 2 : 1) + gap,
      targets: { double: doubleBlink, gap },
    })
  }

  private singleBlinkDuration(): number {
    const config = LIVING_IDLE_CONFIG.blink
    return config.attackSeconds + config.holdSeconds + config.releaseSeconds
  }

  private singleBlinkValue(elapsed: number): number {
    const config = LIVING_IDLE_CONFIG.blink
    if (elapsed < config.attackSeconds) return smoothstep(elapsed / config.attackSeconds)
    if (elapsed < config.attackSeconds + config.holdSeconds) return 1
    const releaseElapsed = elapsed - config.attackSeconds - config.holdSeconds
    return 1 - smoothstep(releaseElapsed / config.releaseSeconds)
  }

  private addOffset(node: THREE.Object3D | undefined, x: number, y: number, z: number): void {
    if (!node) return
    let applied = this.applied.get(node)
    if (!applied) {
      applied = new THREE.Vector3()
      this.applied.set(node, applied)
    }
    node.rotation.x += x
    node.rotation.y += y
    node.rotation.z += z
    applied.x += x
    applied.y += y
    applied.z += z
  }

  private recoverMix(current: number, target: number, delta: number, duration: number): number {
    if (duration <= 0) return target
    const step = delta / duration
    if (current < target) return Math.min(target, current + step)
    return Math.max(target, current - step)
  }

  private removeAppliedOffsets(): void {
    for (const [node, applied] of this.applied) {
      node.rotation.x -= applied.x
      node.rotation.y -= applied.y
      node.rotation.z -= applied.z
      applied.set(0, 0, 0)
    }
  }

  private record(event: LivingIdleEventRecord): void {
    this.history.push(event)
    if (this.history.length > 96) this.history.shift()
  }
}
