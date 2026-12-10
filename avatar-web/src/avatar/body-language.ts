import * as THREE from 'three'
import { VRMHumanBoneList, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm'
import {
  applyArmContact, applyHandPresentation, calibrateContactRig,
  type AppliedQuaternionDelta, type ArmContactRequest, type ArmSide,
  type ContactDiagnostic, type ContactRigMetrics, type ContactTargetName,
  type HandPresentation,
} from './contact-pose.ts'

export const BODY_GESTURE_NAMES = [
  'greeting', 'nod', 'head_shake', 'explain', 'emphasize', 'thinking',
] as const

export type BodyGestureName = typeof BODY_GESTURE_NAMES[number]
export type BodyLanguageState =
  | 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING'
  | 'INTERRUPTED' | 'RECOVERING' | 'SLEEP'
export type StandingPosture =
  | 'soft_neutral' | 'contrapposto_left' | 'contrapposto_right'
  | 'hands_clasped_front' | 'wrist_hold_front_left' | 'wrist_hold_front_right'
  | 'hands_behind_back' | 'hand_on_hip_left' | 'hand_on_hip_right'
  | 'hands_on_hips' | 'attentive_forward'
export type BodyFidget =
  | 'head_scratch_left' | 'head_scratch_right'
  | 'chin_touch_left' | 'chin_touch_right'
  | 'sleeve_or_wrist_adjust_left' | 'sleeve_or_wrist_adjust_right'
  | 'shoulder_neck_release'
export type HandShape =
  | 'relaxed_curve' | 'light_cup' | 'wrist_hold' | 'palm_on_hip'
  | 'scratch' | 'open_explain' | 'soft_fist'
export type PoseReviewEntry = StandingPosture | BodyFidget | BodyGestureName

export const STANDING_POSE_NAMES: readonly StandingPosture[] = [
  'soft_neutral', 'contrapposto_left', 'contrapposto_right',
  'hands_clasped_front', 'wrist_hold_front_left', 'wrist_hold_front_right',
  'hands_behind_back', 'hand_on_hip_left', 'hand_on_hip_right',
  'hands_on_hips', 'attentive_forward',
] as const

export const CONTACT_FIDGET_NAMES: readonly BodyFidget[] = [
  'head_scratch_left', 'head_scratch_right', 'chin_touch_left', 'chin_touch_right',
  'sleeve_or_wrist_adjust_left', 'sleeve_or_wrist_adjust_right', 'shoulder_neck_release',
] as const

export const HAND_SHAPE_NAMES: readonly HandShape[] = [
  'relaxed_curve', 'light_cup', 'wrist_hold', 'palm_on_hip',
  'scratch', 'open_explain', 'soft_fist',
] as const

export const POSE_REVIEW_SEQUENCE: readonly PoseReviewEntry[] = [
  ...STANDING_POSE_NAMES,
  ...CONTACT_FIDGET_NAMES,
  ...BODY_GESTURE_NAMES,
] as const

export interface BodyLifecycle {
  sessionId?: string
  turnId?: string
  generationId?: string
}

export interface BodyGestureRequest extends BodyLifecycle {
  name: BodyGestureName
  intensity: number
  speed: number
  source: 'state' | 'semantic' | 'diagnostic'
  timestampMs: number
}

export interface BodyGestureSpec {
  priority: number
  durationSeconds: number
  blendInSeconds: number
  blendOutSeconds: number
  interruptibleAfterSeconds: number
  cooldownSeconds: number
  exclusiveGroup: 'full-body'
  ownedChannels: readonly BodyChannel[]
  allowedStates: readonly BodyLanguageState[]
  fallback: string
}

type BodyChannel = 'head' | 'torso' | 'shoulders' | 'arms' | 'hands' | 'legs' | 'gaze'
type BoneKey =
  | 'hips' | 'spine' | 'chest' | 'upperChest' | 'neck' | 'head'
  | 'leftShoulder' | 'rightShoulder'
  | 'leftUpperArm' | 'rightUpperArm' | 'leftLowerArm' | 'rightLowerArm'
  | 'leftHand' | 'rightHand'
  | 'leftUpperLeg' | 'rightUpperLeg' | 'leftLowerLeg' | 'rightLowerLeg'
  | 'leftFoot' | 'rightFoot'
  | FingerBoneKey

type FingerName = 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Little'
type FingerSegment = 'Proximal' | 'Intermediate' | 'Distal' | 'Metacarpal'
type FingerBoneKey = `${'left' | 'right'}${FingerName}${FingerSegment}`

type Range = Readonly<{ min: number; max: number }>

interface OffsetValue {
  rotation: THREE.Vector3
  position: THREE.Vector3
}

interface ActiveGesture {
  request: BodyGestureRequest
  spec: BodyGestureSpec
  startedAt: number
  duration: number
  side: -1 | 1
}

interface QueuedGesture {
  request: BodyGestureRequest
  expiresAt: number
}

interface FidgetEvent {
  name: BodyFidget
  startedAt: number
  duration: number
  side: -1 | 1
}

interface PendingContact extends ArmContactRequest {
  label: string
}

interface PendingHandPresentation {
  side: ArmSide
  presentation: HandPresentation
  blend: number
}

interface ReviewState {
  enabled: boolean
  index: number
  replayStartedAt?: number
}

export type PoseReviewAxis = 'x' | 'y' | 'z'

export interface PoseBoneSnapshot {
  name: string
  adjustable: boolean
  localPosition: [number, number, number]
  localRotationDegrees: [number, number, number]
  worldPosition: [number, number, number]
  worldRotationDegrees: [number, number, number]
  adjustmentDegrees: [number, number, number]
  adjustmentLimitDegrees: number | null
}

export interface PoseReviewDiagnostics {
  enabled: boolean
  entry: PoseReviewEntry | null
  index: number
  total: number
  variant: 'left' | 'right' | 'bilateral' | 'none'
  phase: string
  contacts: ContactDiagnostic[]
  bones: PoseBoneSnapshot[]
  adjustmentCount: number
}

export type PoseReviewAdjustmentDraft = Record<string, [number, number, number]>

export interface BodyLanguageDiagnostics {
  seed: number
  elapsed: number
  prngDecisions: number
  state: BodyLanguageState
  posture: StandingPosture
  postureHistory: StandingPosture[]
  fidgetHistory: BodyFidget[]
  activeGesture: BodyGestureName | null
  activeSource: BodyGestureRequest['source'] | null
  activePriority: number | null
  activeLifecycle: BodyLifecycle
  queueDepth: number
  rejectedRequests: number
  staleRequests: number
  enabled: boolean
  disposed: boolean
  capabilities: Record<string, boolean>
  nextEvents: Record<string, number>
  maximumAppliedRotation: number
  maximumAppliedPosition: number
  review: PoseReviewDiagnostics
  contacts: ContactDiagnostic[]
  metrics?: ContactRigMetrics
}

const degrees = THREE.MathUtils.degToRad

export const BODY_LANGUAGE_CONFIG = {
  posture: {
    transitionSeconds: { min: 1.2, max: 2.8 },
    intervalSeconds: { min: 20, max: 55 },
    dwellSeconds: { min: 15, max: 40 },
    pelvisShiftHeightFraction: 0.009,
  },
  sway: {
    intervalSeconds: { min: 4.5, max: 9.5 },
    hipsRollRadians: degrees(0.65),
    spineRollRadians: degrees(0.42),
    response: 1.25,
  },
  fidget: {
    intervalSeconds: { min: 18, max: 42 },
    durationSeconds: { min: 2.4, max: 4.8 },
  },
  listeningNod: { delaySeconds: { min: 8, max: 16 }, cooldownSeconds: 18 },
  thinkingDelaySeconds: 0.65,
  speaking: { explainMinimumCharacters: 28, emphasizeMinimumCharacters: 80 },
  queueLimit: 2,
  queueLifetimeSeconds: 4,
  releaseSeconds: 0.48,
} as const

export const POSE_SCHEDULING: Readonly<Record<StandingPosture, { weight: number; cooldownSeconds: number }>> = {
  soft_neutral: { weight: 4.5, cooldownSeconds: 10 },
  contrapposto_left: { weight: 3.2, cooldownSeconds: 24 },
  contrapposto_right: { weight: 3.2, cooldownSeconds: 24 },
  hands_clasped_front: { weight: 1.5, cooldownSeconds: 45 },
  wrist_hold_front_left: { weight: 1.1, cooldownSeconds: 55 },
  wrist_hold_front_right: { weight: 1.1, cooldownSeconds: 55 },
  hands_behind_back: { weight: 0.8, cooldownSeconds: 70 },
  hand_on_hip_left: { weight: 0.8, cooldownSeconds: 65 },
  hand_on_hip_right: { weight: 0.8, cooldownSeconds: 65 },
  hands_on_hips: { weight: 0.25, cooldownSeconds: 110 },
  attentive_forward: { weight: 0, cooldownSeconds: 0 },
}

export const FIDGET_COOLDOWNS: Readonly<Record<BodyFidget, number>> = {
  head_scratch_left: 95,
  head_scratch_right: 95,
  chin_touch_left: 70,
  chin_touch_right: 70,
  sleeve_or_wrist_adjust_left: 55,
  sleeve_or_wrist_adjust_right: 55,
  shoulder_neck_release: 38,
}

export const BODY_GESTURE_REGISTRY: Readonly<Record<BodyGestureName, BodyGestureSpec>> = {
  greeting: {
    priority: 80, durationSeconds: 1.8, blendInSeconds: 0.28, blendOutSeconds: 0.35,
    interruptibleAfterSeconds: 0.22, cooldownSeconds: 25, exclusiveGroup: 'full-body',
    ownedChannels: ['torso', 'shoulders', 'arms', 'hands'],
    allowedStates: ['IDLE', 'LISTENING'],
    fallback: 'head and torso greeting when an arm chain is unavailable',
  },
  nod: {
    priority: 65, durationSeconds: 1.25, blendInSeconds: 0.18, blendOutSeconds: 0.28,
    interruptibleAfterSeconds: 0.12, cooldownSeconds: 8, exclusiveGroup: 'full-body',
    ownedChannels: ['head', 'torso'], allowedStates: ['IDLE', 'LISTENING', 'SPEAKING'],
    fallback: 'small chest response when the head is unavailable',
  },
  head_shake: {
    priority: 75, durationSeconds: 1.4, blendInSeconds: 0.2, blendOutSeconds: 0.3,
    interruptibleAfterSeconds: 0.14, cooldownSeconds: 10, exclusiveGroup: 'full-body',
    ownedChannels: ['head', 'torso', 'gaze'],
    allowedStates: ['LISTENING', 'THINKING', 'SPEAKING'],
    fallback: 'restrained upper-torso response when the head is unavailable',
  },
  explain: {
    priority: 70, durationSeconds: 2.7, blendInSeconds: 0.4, blendOutSeconds: 0.48,
    interruptibleAfterSeconds: 0.25, cooldownSeconds: 7, exclusiveGroup: 'full-body',
    ownedChannels: ['torso', 'shoulders', 'arms', 'hands'], allowedStates: ['SPEAKING'],
    fallback: 'upper-torso opening when hands or arms are unavailable',
  },
  emphasize: {
    priority: 85, durationSeconds: 1.05, blendInSeconds: 0.16, blendOutSeconds: 0.26,
    interruptibleAfterSeconds: 0.12, cooldownSeconds: 9, exclusiveGroup: 'full-body',
    ownedChannels: ['torso', 'shoulders', 'arms', 'hands'], allowedStates: ['SPEAKING'],
    fallback: 'brief torso accent when an arm chain is unavailable',
  },
  thinking: {
    priority: 60, durationSeconds: 5, blendInSeconds: 0.5, blendOutSeconds: 0.35,
    interruptibleAfterSeconds: 0, cooldownSeconds: 5, exclusiveGroup: 'full-body',
    ownedChannels: ['head', 'torso', 'shoulders', 'arms', 'hands', 'gaze'],
    allowedStates: ['IDLE', 'LISTENING', 'THINKING'],
    fallback: 'head, gaze, and upper-body pose; no unsafe hand-to-chin reach',
  },
}

const MAX_ROTATION: Record<BoneKey, number> = {
  hips: degrees(4), spine: degrees(7), chest: degrees(8), upperChest: degrees(8),
  neck: degrees(8), head: degrees(13), leftShoulder: degrees(10), rightShoulder: degrees(10),
  leftUpperArm: degrees(34), rightUpperArm: degrees(34),
  leftLowerArm: degrees(38), rightLowerArm: degrees(38),
  leftHand: degrees(20), rightHand: degrees(20),
  leftUpperLeg: degrees(5), rightUpperLeg: degrees(5),
  leftLowerLeg: degrees(5), rightLowerLeg: degrees(5),
  leftFoot: degrees(4), rightFoot: degrees(4),
  leftThumbMetacarpal: degrees(28), rightThumbMetacarpal: degrees(28),
  leftThumbProximal: degrees(55), rightThumbProximal: degrees(55),
  leftThumbIntermediate: degrees(55), rightThumbIntermediate: degrees(55),
  leftThumbDistal: degrees(55), rightThumbDistal: degrees(55),
  leftIndexMetacarpal: degrees(20), rightIndexMetacarpal: degrees(20),
  leftIndexProximal: degrees(65), rightIndexProximal: degrees(65),
  leftIndexIntermediate: degrees(75), rightIndexIntermediate: degrees(75),
  leftIndexDistal: degrees(60), rightIndexDistal: degrees(60),
  leftMiddleMetacarpal: degrees(20), rightMiddleMetacarpal: degrees(20),
  leftMiddleProximal: degrees(65), rightMiddleProximal: degrees(65),
  leftMiddleIntermediate: degrees(75), rightMiddleIntermediate: degrees(75),
  leftMiddleDistal: degrees(60), rightMiddleDistal: degrees(60),
  leftRingMetacarpal: degrees(20), rightRingMetacarpal: degrees(20),
  leftRingProximal: degrees(65), rightRingProximal: degrees(65),
  leftRingIntermediate: degrees(75), rightRingIntermediate: degrees(75),
  leftRingDistal: degrees(60), rightRingDistal: degrees(60),
  leftLittleMetacarpal: degrees(20), rightLittleMetacarpal: degrees(20),
  leftLittleProximal: degrees(65), rightLittleProximal: degrees(65),
  leftLittleIntermediate: degrees(75), rightLittleIntermediate: degrees(75),
  leftLittleDistal: degrees(60), rightLittleDistal: degrees(60),
}

class SeededRandom {
  private state: number
  readonly seed: number
  decisions = 0
  constructor(seed: number) { this.seed = seed; this.state = seed >>> 0 }
  reset(): void { this.state = this.seed >>> 0; this.decisions = 0 }
  next(): number {
    this.decisions += 1
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let value = this.state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function range(random: SeededRandom, bounds: Range): number {
  return bounds.min + (bounds.max - bounds.min) * random.next()
}

function weightedChoice<T>(random: SeededRandom, choices: readonly { value: T; weight: number }[]): T | undefined {
  const total = choices.reduce((sum, item) => sum + Math.max(0, item.weight), 0)
  if (total <= 0) return undefined
  let selected = random.next() * total
  for (const item of choices) {
    selected -= Math.max(0, item.weight)
    if (selected <= 0) return item.value
  }
  return choices[choices.length - 1]?.value
}

function smoothstep(value: number): number {
  const bounded = THREE.MathUtils.clamp(value, 0, 1)
  return bounded * bounded * (3 - 2 * bounded)
}

function envelope(progress: number, blendIn: number, blendOut: number, duration: number): number {
  if (progress <= 0 || progress >= 1) return 0
  const elapsed = progress * duration
  if (elapsed < blendIn) return smoothstep(elapsed / Math.max(0.001, blendIn))
  if (duration - elapsed < blendOut) {
    return smoothstep((duration - elapsed) / Math.max(0.001, blendOut))
  }
  return 1
}

function lifecycleMatches(current: BodyLifecycle, request: BodyLifecycle): boolean {
  for (const key of ['sessionId', 'turnId', 'generationId'] as const) {
    if (request[key] !== undefined && current[key] !== undefined && request[key] !== current[key]) return false
  }
  return true
}

function normalizedBone(vrm: VRM, name: BoneKey): THREE.Object3D | undefined {
  return vrm.humanoid?.getNormalizedBoneNode(name as VRMHumanBoneName) ?? undefined
}

function createOffset(): OffsetValue {
  return { rotation: new THREE.Vector3(), position: new THREE.Vector3() }
}

function channelOf(key: BoneKey): BodyChannel {
  return key === 'head' || key === 'neck' ? 'head'
    : key === 'hips' || key === 'spine' || key === 'chest' || key === 'upperChest' ? 'torso'
      : key.includes('Shoulder') ? 'shoulders'
        : key.includes('UpperArm') || key.includes('LowerArm') ? 'arms'
          : key.includes('Hand') || /Thumb|Index|Middle|Ring|Little/.test(key) ? 'hands'
            : key.includes('Leg') || key.includes('Foot') ? 'legs' : 'torso'
}

export function createBodyLanguageSeed(): number {
  const values = new Uint32Array(1)
  globalThis.crypto.getRandomValues(values)
  return values[0] ?? 0
}

export class EmbodiedBodyLanguageController {
  readonly seed: number
  private readonly random: SeededRandom
  private vrm?: VRM
  private rig = new Map<BoneKey, THREE.Object3D>()
  private applied = new Map<THREE.Object3D, OffsetValue>()
  private appliedQuaternions = new Map<THREE.Object3D, THREE.Quaternion>()
  private releaseQuaternions = new Map<THREE.Object3D, THREE.Quaternion>()
  private pendingContacts: PendingContact[] = []
  private pendingHandPresentations: PendingHandPresentation[] = []
  private contactDiagnostics: ContactDiagnostic[] = []
  private metrics?: ContactRigMetrics
  private enabled = true
  private enabledMix = 1
  private disposed = false
  private epoch?: number
  private now = 0
  private previousNow = 0
  private state: BodyLanguageState = 'IDLE'
  private lifecycle: BodyLifecycle = {}
  private active?: ActiveGesture
  private queue: QueuedGesture[] = []
  private releasePose = new Map<BoneKey, OffsetValue>()
  private releaseStartedAt = 0
  private cooldowns = new Map<BodyGestureName, number>()
  private currentPosture: StandingPosture = 'soft_neutral'
  private previousPosture: StandingPosture = 'soft_neutral'
  private postureTransitionStarted = 0
  private postureTransitionDuration = 1
  private nextPostureAt = 0
  private postureHistory: StandingPosture[] = ['soft_neutral']
  private postureCooldowns = new Map<StandingPosture, number>()
  private swayTarget = 0
  private swayValue = 0
  private nextSwayAt = 0
  private activeFidget?: FidgetEvent
  private nextFidgetAt = 0
  private lastFidget?: BodyFidget
  private fidgetHistory: BodyFidget[] = []
  private fidgetCooldowns = new Map<BodyFidget, number>()
  private modelHeight = 1.6
  private rejectedRequests = 0
  private staleRequests = 0
  private maximumAppliedRotation = 0
  private maximumAppliedPosition = 0
  private greetedSessions = new Set<string>()
  private thinkingStartedFor = new Set<string>()
  private explainStartedFor = new Set<string>()
  private emphasizeStartedFor = new Set<string>()
  private speechCharacters = new Map<string, number>()
  private stateEnteredAt = 0
  private thinkingDueAt = Number.POSITIVE_INFINITY
  private listeningNodDueAt = Number.POSITIVE_INFINITY
  private emphasizeDueAt = Number.POSITIVE_INFINITY
  private playbackActive = false
  private review: ReviewState = { enabled: false, index: 0 }
  private reviewPhase = 'dwell'
  private reviewAdjustments = new Map<PoseReviewEntry, Map<BoneKey, THREE.Vector3>>()
  // Accepted per-pose bone corrections that drive normal (non-review) motion.
  private authoredAdjustments = new Map<PoseReviewEntry, Map<BoneKey, THREE.Vector3>>()
  // Per-frame blend of authored corrections weighted by each contributing pose.
  private authoredPlan = new Map<BoneKey, THREE.Vector3>()

  constructor(seed: number) {
    this.seed = seed >>> 0
    this.random = new SeededRandom(this.seed)
    this.resetSchedule()
  }

  attach(vrm: VRM): void {
    if (this.disposed) return
    if (this.vrm) this.detach()
    this.vrm = vrm
    this.rig.clear()
    for (const key of Object.keys(MAX_ROTATION) as BoneKey[]) {
      const node = normalizedBone(vrm, key)
      if (node) this.rig.set(key, node)
    }
    this.modelHeight = this.measureHeight(vrm)
    this.metrics = calibrateContactRig(vrm)
    this.reset()
  }

  detach(): void {
    this.removeAppliedOffsets()
    this.vrm = undefined
    this.rig.clear()
    this.applied.clear()
    this.appliedQuaternions.clear()
    this.releaseQuaternions.clear()
    this.pendingContacts = []
    this.pendingHandPresentations = []
    this.contactDiagnostics = []
    this.metrics = undefined
    this.active = undefined
    this.queue = []
    this.releasePose.clear()
    this.reviewAdjustments.clear()
  }

  dispose(): void {
    this.detach()
    this.disposed = true
  }

  reset(): void {
    this.removeAppliedOffsets()
    this.random.reset()
    this.epoch = undefined
    this.now = 0
    this.previousNow = 0
    this.state = 'IDLE'
    this.lifecycle = {}
    this.active = undefined
    this.queue = []
    this.releasePose.clear()
    this.releaseQuaternions.clear()
    this.cooldowns.clear()
    this.currentPosture = 'soft_neutral'
    this.previousPosture = 'soft_neutral'
    this.postureTransitionStarted = 0
    this.postureTransitionDuration = 1
    this.postureHistory = ['soft_neutral']
    this.postureCooldowns.clear()
    this.swayTarget = 0
    this.swayValue = 0
    this.activeFidget = undefined
    this.lastFidget = undefined
    this.fidgetHistory = []
    this.fidgetCooldowns.clear()
    this.rejectedRequests = 0
    this.staleRequests = 0
    this.maximumAppliedRotation = 0
    this.maximumAppliedPosition = 0
    this.playbackActive = false
    this.enabledMix = this.enabled ? 1 : 0
    this.thinkingDueAt = Number.POSITIVE_INFINITY
    this.listeningNodDueAt = Number.POSITIVE_INFINITY
    this.emphasizeDueAt = Number.POSITIVE_INFINITY
    this.pendingContacts = []
    this.pendingHandPresentations = []
    this.contactDiagnostics = []
    this.reviewAdjustments.clear()
    this.resetSchedule()
  }

  beginFrame(vrm: VRM): void {
    if (this.disposed || vrm !== this.vrm) return
    this.removeAppliedOffsets()
  }

  update(vrm: VRM, elapsed: number): void {
    if (this.disposed || vrm !== this.vrm) return
    if (this.epoch === undefined) this.epoch = elapsed
    const nextNow = Math.max(this.now, elapsed - this.epoch)
    const delta = Math.min(0.25, Math.max(0, nextNow - this.previousNow))
    this.now = nextNow
    this.previousNow = nextNow

    this.enabledMix = this.recoverMix(this.enabledMix, this.enabled ? 1 : 0, delta, 0.45)
    if (this.enabled && !this.review.enabled) this.advanceSchedules(delta)
    else this.swayValue = THREE.MathUtils.damp(this.swayValue, 0, 5, delta)
    const pose = new Map<BoneKey, OffsetValue>()
    this.pendingContacts = []
    this.pendingHandPresentations = []
    this.contactDiagnostics = []
    this.authoredPlan.clear()
    if (this.review.enabled) this.addReviewPose(pose)
    else {
      this.addStandingPosture(pose)
      this.addSway(pose)
      this.addFidget(pose)
      this.addRelease(pose)
      if (this.active) this.suppressOwnedChannels(pose, this.active.spec.ownedChannels)
      this.addGesture(pose)
    }
    // Review is an isolated diagnostic preview. It remains inspectable even
    // while the unaccepted repertoire is disabled for normal Free Run.
    this.applyPose(pose, this.review.enabled ? 1 : this.enabledMix)
    this.applyHandPresentations()
    this.applyReleaseQuaternions()
    this.applyContacts()
    this.applyReviewAdjustments()
    this.applyAuthoredAdjustments()
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      this.cancel('disabled')
    } else {
      this.previousNow = this.now
      this.nextPostureAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.posture.intervalSeconds)
      this.nextFidgetAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.fidget.intervalSeconds)
    }
  }

  setState(state: BodyLanguageState, lifecycle: BodyLifecycle = {}): void {
    if (this.disposed) return
    const previous = this.state
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    if (state === previous) return
    this.state = state
    this.stateEnteredAt = this.now
    if (previous === 'THINKING' && state !== 'THINKING') {
      this.cancelNamed('thinking')
      this.thinkingDueAt = Number.POSITIVE_INFINITY
    }
    if (state === 'THINKING') this.thinkingDueAt = this.now + BODY_LANGUAGE_CONFIG.thinkingDelaySeconds
    if (state === 'LISTENING') {
      this.listeningNodDueAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.listeningNod.delaySeconds)
    } else this.listeningNodDueAt = Number.POSITIVE_INFINITY
    if (state === 'INTERRUPTED' || state === 'RECOVERING' || state === 'SLEEP') this.cancel(state)
    this.dropInvalidQueue()
  }

  updateLifecycle(lifecycle: BodyLifecycle): void {
    if (this.disposed) return
    const changed = !lifecycleMatches(this.lifecycle, lifecycle)
    this.lifecycle = { ...this.lifecycle, ...lifecycle }
    if (changed) {
      if (this.active && !lifecycleMatches(this.lifecycle, this.active.request)) this.cancel('lifecycle-replaced')
      this.dropInvalidQueue()
    }
  }

  activateConversation(lifecycle: BodyLifecycle): boolean {
    this.updateLifecycle(lifecycle)
    const key = lifecycle.sessionId ?? 'local-session'
    if (this.greetedSessions.has(key)) return false
    this.greetedSessions.add(key)
    return this.requestGesture({
      name: 'greeting', intensity: 0.72, speed: 1, source: 'state',
      timestampMs: performance.now(), ...lifecycle,
    })
  }

  setSpokenTextLength(turnId: string, characters: number): void {
    if (!turnId || !Number.isFinite(characters)) return
    this.speechCharacters.set(turnId, Math.max(0, Math.floor(characters)))
    if (this.speechCharacters.size > 16) this.speechCharacters.delete(this.speechCharacters.keys().next().value!)
  }

  playbackStarted(turnId: string, lifecycle: BodyLifecycle = {}): void {
    this.updateLifecycle({ ...lifecycle, turnId })
    this.playbackActive = true
    this.setState('SPEAKING', { ...lifecycle, turnId })
    const characters = this.speechCharacters.get(turnId) ?? 0
    if (characters >= BODY_LANGUAGE_CONFIG.speaking.explainMinimumCharacters && !this.explainStartedFor.has(turnId)) {
      this.explainStartedFor.add(turnId)
      this.requestGesture({
        name: 'explain', intensity: 0.65, speed: 1, source: 'state',
        timestampMs: performance.now(), ...this.lifecycle,
      })
    }
    this.emphasizeDueAt = characters >= BODY_LANGUAGE_CONFIG.speaking.emphasizeMinimumCharacters
      ? this.now + 4.5 + this.random.next() * 2.5 : Number.POSITIVE_INFINITY
  }

  playbackEnded(turnId?: string): void {
    if (turnId && this.lifecycle.turnId && turnId !== this.lifecycle.turnId) return
    this.playbackActive = false
    this.emphasizeDueAt = Number.POSITIVE_INFINITY
    if (this.active?.request.name === 'explain' || this.active?.request.name === 'emphasize') {
      this.cancel('playback-ended')
    }
    this.setState('LISTENING', this.lifecycle)
  }

  cancel(_reason: string): void {
    if (this.active) this.captureReleasePose()
    this.active = undefined
    this.queue = []
    this.activeFidget = undefined
    this.playbackActive = false
    this.emphasizeDueAt = Number.POSITIVE_INFINITY
  }

  requestGesture(input: BodyGestureRequest): boolean {
    if (this.review.enabled && input.source !== 'diagnostic') {
      this.rejectedRequests += 1
      return false
    }
    if (this.disposed || !this.enabled || !BODY_GESTURE_NAMES.includes(input.name)) {
      this.rejectedRequests += 1
      return false
    }
    if (!Number.isFinite(input.intensity) || !Number.isFinite(input.speed)) {
      this.rejectedRequests += 1
      return false
    }
    const request: BodyGestureRequest = {
      ...input,
      intensity: THREE.MathUtils.clamp(input.intensity, 0.2, 1),
      speed: THREE.MathUtils.clamp(input.speed, 0.6, 1.5),
    }
    const spec = BODY_GESTURE_REGISTRY[request.name]
    if (!lifecycleMatches(this.lifecycle, request)) {
      this.staleRequests += 1
      return false
    }
    if (!spec.allowedStates.includes(this.state)) {
      this.rejectedRequests += 1
      return false
    }
    if ((this.cooldowns.get(request.name) ?? 0) > this.now) {
      this.rejectedRequests += 1
      return false
    }
    if (this.active?.request.name === request.name || this.queue.some((item) => item.request.name === request.name)) {
      this.rejectedRequests += 1
      return false
    }
    if (!this.active) {
      this.startGesture(request)
      return true
    }
    const currentAge = this.now - this.active.startedAt
    if (
      spec.priority > this.active.spec.priority
      && currentAge >= this.active.spec.interruptibleAfterSeconds
    ) {
      this.captureReleasePose()
      this.startGesture(request)
      return true
    }
    if (this.queue.length >= BODY_LANGUAGE_CONFIG.queueLimit) {
      this.rejectedRequests += 1
      return false
    }
    this.queue.push({ request, expiresAt: this.now + BODY_LANGUAGE_CONFIG.queueLifetimeSeconds })
    return true
  }

  ownsHead(): boolean {
    return Boolean(this.active?.spec.ownedChannels.includes('head'))
  }

  configureReview(enabled: boolean, requested?: string): void {
    const index = requested ? POSE_REVIEW_SEQUENCE.indexOf(requested as PoseReviewEntry) : 0
    this.review = { enabled, index: index >= 0 ? index : 0 }
    this.cancel('pose-review')
    this.activeFidget = undefined
    this.previousPosture = this.reviewEntryIsPosture() ?? 'soft_neutral'
    this.currentPosture = this.previousPosture
    if (!enabled) this.reviewAdjustments.clear()
  }

  reviewSelect(requested: string): boolean {
    const index = POSE_REVIEW_SEQUENCE.indexOf(requested as PoseReviewEntry)
    if (index < 0) return false
    this.review = { enabled: true, index }
    this.cancel('pose-review-select')
    this.activeFidget = undefined
    this.previousPosture = this.reviewEntryIsPosture() ?? 'soft_neutral'
    this.currentPosture = this.previousPosture
    return true
  }

  reviewSetBoneAdjustment(name: string, axis: PoseReviewAxis, valueDegrees: number): boolean {
    const entry = this.currentReviewEntry()
    if (!entry || !Number.isFinite(valueDegrees) || !(name in MAX_ROTATION)) return false
    const key = name as BoneKey
    if (!this.rig.has(key)) return false
    const limit = THREE.MathUtils.radToDeg(MAX_ROTATION[key])
    const values = this.reviewAdjustments.get(entry) ?? new Map<BoneKey, THREE.Vector3>()
    const adjustment = values.get(key)?.clone() ?? new THREE.Vector3()
    const radians = degrees(THREE.MathUtils.clamp(valueDegrees, -limit, limit))
    if (axis === 'x') adjustment.x = radians
    else if (axis === 'y') adjustment.y = radians
    else adjustment.z = radians
    if (adjustment.lengthSq() < 1e-12) values.delete(key)
    else values.set(key, adjustment)
    if (values.size) this.reviewAdjustments.set(entry, values)
    else this.reviewAdjustments.delete(entry)
    return true
  }

  reviewResetAdjustments(name?: string): void {
    const entry = this.currentReviewEntry()
    if (!entry) return
    if (!name) this.reviewAdjustments.delete(entry)
    else {
      const values = this.reviewAdjustments.get(entry)
      values?.delete(name as BoneKey)
      if (values && values.size === 0) this.reviewAdjustments.delete(entry)
    }
  }

  reviewLoadAdjustments(draft: PoseReviewAdjustmentDraft): number {
    const entry = this.currentReviewEntry()
    if (!entry) return 0
    const values = this.sanitizeAdjustmentDraft(draft)
    if (values.size) this.reviewAdjustments.set(entry, values)
    else this.reviewAdjustments.delete(entry)
    return values.size
  }

  // Accept a saved draft as the correction that drives live motion for a pose.
  // Unlike review adjustments this is not gated on review mode: it overlays the
  // matching posture, fidget, or gesture whenever that entry is contributing.
  setAuthoredAdjustments(entry: string, draft: PoseReviewAdjustmentDraft): number {
    if (!POSE_REVIEW_SEQUENCE.includes(entry as PoseReviewEntry)) return 0
    const key = entry as PoseReviewEntry
    const values = this.sanitizeAdjustmentDraft(draft)
    if (values.size) this.authoredAdjustments.set(key, values)
    else this.authoredAdjustments.delete(key)
    return values.size
  }

  clearAuthoredAdjustments(entry?: string): void {
    if (entry === undefined) { this.authoredAdjustments.clear(); return }
    this.authoredAdjustments.delete(entry as PoseReviewEntry)
  }

  authoredAdjustmentSummary(): Record<string, number> {
    const summary: Record<string, number> = {}
    for (const [entry, values] of this.authoredAdjustments) summary[entry] = values.size
    return summary
  }

  private sanitizeAdjustmentDraft(draft: PoseReviewAdjustmentDraft): Map<BoneKey, THREE.Vector3> {
    const values = new Map<BoneKey, THREE.Vector3>()
    for (const [name, axes] of Object.entries(draft)) {
      if (!(name in MAX_ROTATION) || !this.rig.has(name as BoneKey) || !Array.isArray(axes) || axes.length !== 3) continue
      if (!axes.every(Number.isFinite)) continue
      const key = name as BoneKey
      const limit = THREE.MathUtils.radToDeg(MAX_ROTATION[key])
      const adjustment = new THREE.Vector3(
        degrees(THREE.MathUtils.clamp(axes[0], -limit, limit)),
        degrees(THREE.MathUtils.clamp(axes[1], -limit, limit)),
        degrees(THREE.MathUtils.clamp(axes[2], -limit, limit)),
      )
      if (adjustment.lengthSq() >= 1e-12) values.set(key, adjustment)
    }
    return values
  }

  reviewNext(): void {
    if (!this.review.enabled) return
    this.review.index = (this.review.index + 1) % POSE_REVIEW_SEQUENCE.length
    this.review.replayStartedAt = undefined
    this.cancel('pose-review-next')
  }

  reviewPrevious(): void {
    if (!this.review.enabled) return
    this.review.index = (this.review.index - 1 + POSE_REVIEW_SEQUENCE.length) % POSE_REVIEW_SEQUENCE.length
    this.review.replayStartedAt = undefined
    this.cancel('pose-review-previous')
  }

  reviewReplay(): void {
    if (!this.review.enabled) return
    this.review.replayStartedAt = this.now
  }

  reviewEvidence(): PoseReviewDiagnostics {
    const entry = this.review.enabled ? POSE_REVIEW_SEQUENCE[this.review.index] ?? null : null
    const variant = entry?.endsWith('_left') ? 'left'
      : entry?.endsWith('_right') ? 'right'
        : entry && (entry.includes('hands_') || entry === 'explain') ? 'bilateral' : 'none'
    const contacts = this.contactDiagnostics.map((item) => {
      const hand = this.rig.get(`${item.side}Hand` as BoneKey)
      if (!hand) return { ...item }
      const reached = hand.getWorldPosition(new THREE.Vector3())
      const error = reached.distanceTo(new THREE.Vector3(...item.targetWorld))
      return {
        ...item,
        reachedWorld: reached.toArray(),
        error,
        normalizedError: error / this.modelHeight,
      }
    })
    return {
      enabled: this.review.enabled,
      entry,
      index: this.review.index,
      total: POSE_REVIEW_SEQUENCE.length,
      variant,
      phase: this.reviewPhase,
      contacts,
      bones: this.reviewBoneSnapshots(),
      adjustmentCount: entry ? this.reviewAdjustments.get(entry)?.size ?? 0 : 0,
    }
  }

  diagnostics(): BodyLanguageDiagnostics {
    return {
      seed: this.seed,
      elapsed: this.now,
      prngDecisions: this.random.decisions,
      state: this.state,
      posture: this.currentPosture,
      postureHistory: [...this.postureHistory],
      fidgetHistory: [...this.fidgetHistory],
      activeGesture: this.active?.request.name ?? null,
      activeSource: this.active?.request.source ?? null,
      activePriority: this.active?.spec.priority ?? null,
      activeLifecycle: this.active ? {
        sessionId: this.active.request.sessionId,
        turnId: this.active.request.turnId,
        generationId: this.active.request.generationId,
      } : {},
      queueDepth: this.queue.length,
      rejectedRequests: this.rejectedRequests,
      staleRequests: this.staleRequests,
      enabled: this.enabled,
      disposed: this.disposed,
      capabilities: this.capabilities(),
      nextEvents: {
        posture: this.nextPostureAt,
        sway: this.nextSwayAt,
        fidget: this.nextFidgetAt,
        thinking: this.thinkingDueAt,
        listeningNod: this.listeningNodDueAt,
        emphasize: this.emphasizeDueAt,
      },
      maximumAppliedRotation: this.maximumAppliedRotation,
      maximumAppliedPosition: this.maximumAppliedPosition,
      review: this.reviewEvidence(),
      contacts: this.contactDiagnostics.map((item) => ({ ...item })),
      metrics: this.metrics ? {
        ...this.metrics,
        armLength: { ...this.metrics.armLength },
      } : undefined,
    }
  }

  describe(): string {
    const available = Object.entries(this.capabilities()).filter(([, value]) => value).map(([key]) => key)
    return `seed:${this.seed}; postures:${STANDING_POSE_NAMES.length}; contact-fidgets:${CONTACT_FIDGET_NAMES.length}; gestures:${BODY_GESTURE_NAMES.join(',')}; capabilities:${available.join(',')}`
  }

  private resetSchedule(): void {
    this.nextPostureAt = range(this.random, BODY_LANGUAGE_CONFIG.posture.intervalSeconds)
    this.nextSwayAt = range(this.random, BODY_LANGUAGE_CONFIG.sway.intervalSeconds)
    this.nextFidgetAt = range(this.random, BODY_LANGUAGE_CONFIG.fidget.intervalSeconds)
  }

  private advanceSchedules(delta: number): void {
    if (this.now >= this.nextPostureAt) {
      const choices = STANDING_POSE_NAMES
        .filter((name) => name !== 'attentive_forward' && name !== this.currentPosture)
        .filter((name) => (this.postureCooldowns.get(name) ?? 0) <= this.now)
        .map((name) => ({ value: name, weight: POSE_SCHEDULING[name].weight }))
      const next = weightedChoice(this.random, choices) ?? 'soft_neutral'
      this.previousPosture = this.currentPosture
      this.currentPosture = next
      this.postureCooldowns.set(next, this.now + POSE_SCHEDULING[next].cooldownSeconds)
      this.postureTransitionStarted = this.now
      this.postureTransitionDuration = range(this.random, BODY_LANGUAGE_CONFIG.posture.transitionSeconds)
      this.postureHistory.push(next)
      this.nextPostureAt = this.now
        + Math.max(this.postureTransitionDuration, range(this.random, BODY_LANGUAGE_CONFIG.posture.dwellSeconds))
        + range(this.random, BODY_LANGUAGE_CONFIG.posture.intervalSeconds)
    }
    if (this.now >= this.nextSwayAt) {
      this.swayTarget = (this.random.next() * 2 - 1) * BODY_LANGUAGE_CONFIG.sway.hipsRollRadians
      this.nextSwayAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.sway.intervalSeconds)
    }
    this.swayValue = THREE.MathUtils.damp(
      this.swayValue, this.active ? 0 : this.swayTarget, BODY_LANGUAGE_CONFIG.sway.response, delta,
    )
    if (this.activeFidget && this.now >= this.activeFidget.startedAt + this.activeFidget.duration) {
      this.activeFidget = undefined
      this.nextFidgetAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.fidget.intervalSeconds)
    }
    if (!this.activeFidget && !this.active && this.now >= this.nextFidgetAt && this.state !== 'THINKING') {
      const choices = CONTACT_FIDGET_NAMES
        .filter((name) => name !== this.lastFidget)
        .filter((name) => (this.fidgetCooldowns.get(name) ?? 0) <= this.now)
        .map((name) => ({ value: name, weight: name === 'shoulder_neck_release' ? 3 : 1 }))
      const next = weightedChoice(this.random, choices) ?? 'shoulder_neck_release'
      if (this.fidgetAvailable(next)) {
        this.activeFidget = {
          name: next, startedAt: this.now,
          duration: range(this.random, BODY_LANGUAGE_CONFIG.fidget.durationSeconds),
          side: this.random.next() < 0.5 ? -1 : 1,
        }
        this.lastFidget = next
        this.fidgetHistory.push(next)
        this.fidgetCooldowns.set(next, this.now + FIDGET_COOLDOWNS[next])
      } else {
        this.lastFidget = next
        this.nextFidgetAt = this.now + range(this.random, BODY_LANGUAGE_CONFIG.fidget.intervalSeconds)
      }
    }
    this.advanceStateDriven()
    this.advanceGesture()
  }

  private advanceStateDriven(): void {
    const key = this.lifecycle.turnId ?? `${this.lifecycle.sessionId ?? 'local'}:${this.stateEnteredAt}`
    if (this.state === 'THINKING' && this.now >= this.thinkingDueAt && !this.thinkingStartedFor.has(key)) {
      this.thinkingStartedFor.add(key)
      this.requestGesture({
        name: 'thinking', intensity: 0.62, speed: 0.9, source: 'state',
        timestampMs: performance.now(), ...this.lifecycle,
      })
    }
    if (this.state === 'LISTENING' && this.now >= this.listeningNodDueAt) {
      this.requestGesture({
        name: 'nod', intensity: 0.48, speed: 0.9, source: 'state',
        timestampMs: performance.now(), ...this.lifecycle,
      })
      this.listeningNodDueAt = this.now + BODY_LANGUAGE_CONFIG.listeningNod.cooldownSeconds
        + range(this.random, BODY_LANGUAGE_CONFIG.listeningNod.delaySeconds)
    }
    if (
      this.state === 'SPEAKING' && this.playbackActive && this.now >= this.emphasizeDueAt
      && this.lifecycle.turnId && !this.emphasizeStartedFor.has(this.lifecycle.turnId)
    ) {
      this.emphasizeStartedFor.add(this.lifecycle.turnId)
      this.requestGesture({
        name: 'emphasize', intensity: 0.62, speed: 1.05, source: 'state',
        timestampMs: performance.now(), ...this.lifecycle,
      })
      this.emphasizeDueAt = Number.POSITIVE_INFINITY
    }
  }

  private advanceGesture(): void {
    if (this.active && this.now >= this.active.startedAt + this.active.duration) {
      this.cooldowns.set(this.active.request.name, this.now + this.active.spec.cooldownSeconds)
      this.active = undefined
    }
    if (!this.active) {
      this.dropInvalidQueue()
      const next = this.queue.shift()
      if (next) this.startGesture(next.request)
    }
  }

  private startGesture(request: BodyGestureRequest): void {
    const spec = BODY_GESTURE_REGISTRY[request.name]
    this.activeFidget = undefined
    this.active = {
      request, spec, startedAt: this.now,
      duration: spec.durationSeconds / request.speed,
      side: this.random.next() < 0.5 ? -1 : 1,
    }
  }

  private dropInvalidQueue(): void {
    this.queue = this.queue.filter((item) => {
      const valid = item.expiresAt >= this.now
        && lifecycleMatches(this.lifecycle, item.request)
        && BODY_GESTURE_REGISTRY[item.request.name].allowedStates.includes(this.state)
      if (!valid) this.staleRequests += 1
      return valid
    }).slice(0, BODY_LANGUAGE_CONFIG.queueLimit)
  }

  private cancelNamed(name: BodyGestureName): void {
    this.queue = this.queue.filter((item) => item.request.name !== name)
    if (this.active?.request.name === name) {
      this.captureReleasePose()
      this.active = undefined
    }
  }

  private captureReleasePose(): void {
    this.releasePose.clear()
    if (this.active) this.buildGesturePose(this.releasePose, this.active, this.gestureEnvelope(this.active))
    this.releaseQuaternions.clear()
    for (const [node, delta] of this.appliedQuaternions) this.releaseQuaternions.set(node, delta.clone())
    this.releaseStartedAt = this.now
  }

  private addStandingPosture(pose: Map<BoneKey, OffsetValue>): void {
    const raw = THREE.MathUtils.clamp(
      (this.now - this.postureTransitionStarted) / this.postureTransitionDuration, 0, 1,
    )
    const oldMix = 1 - smoothstep(raw / 0.34)
    const newMix = smoothstep((raw - 0.08) / 0.82)
    this.addPosture(pose, this.previousPosture, oldMix, oldMix * (1 - smoothstep(raw / 0.25)))
    this.accumulateAuthored(this.previousPosture, oldMix)
    this.addPosture(pose, this.currentPosture, newMix, smoothstep((raw - 0.3) / 0.58))
    this.accumulateAuthored(this.currentPosture, newMix)
    if (this.state === 'LISTENING') {
      this.addPosture(pose, 'attentive_forward', 1, 0)
      this.accumulateAuthored('attentive_forward', 1)
    }
  }

  private addPosture(
    pose: Map<BoneKey, OffsetValue>, posture: StandingPosture, mix: number, contactMix = mix,
  ): void {
    if (mix <= 0) return
    this.addSoftNeutral(pose, mix)
    if (posture === 'soft_neutral') return
    if (posture === 'attentive_forward') {
      this.addAttentive(pose, mix)
      return
    }
    if (posture === 'contrapposto_left' || posture === 'contrapposto_right') {
      this.addContrapposto(pose, posture === 'contrapposto_left' ? -1 : 1, mix)
      return
    }

    const left = posture.endsWith('_left')
    const right = posture.endsWith('_right')
    const attitude = left ? -1 : right ? 1 : 0
    if (attitude) this.addContrapposto(pose, attitude, mix * 0.68)
    else {
      this.add(pose, 'hips', [0, degrees(0.8) * mix, degrees(0.55) * mix])
      this.add(pose, 'chest', [degrees(-0.7) * mix, degrees(-0.9) * mix, degrees(-0.7) * mix])
    }

    if (posture === 'hands_clasped_front') {
      this.addFrontArmPreparation(pose, 'left', mix, 0.9)
      this.addFrontArmPreparation(pose, 'right', mix, 0.9)
      this.addHandShape(pose, 'left', 'light_cup', mix)
      this.addHandShape(pose, 'right', 'light_cup', mix * 0.9)
      this.queueContact('left-clasp', 'left', 'clasp', contactMix)
      this.queueContact('right-clasp', 'right', 'clasp', contactMix)
    } else if (posture === 'wrist_hold_front_left' || posture === 'wrist_hold_front_right') {
      const holder: ArmSide = posture.endsWith('_left') ? 'left' : 'right'
      const held: ArmSide = holder === 'left' ? 'right' : 'left'
      this.addFrontArmPreparation(pose, holder, mix, 1)
      this.addFrontArmPreparation(pose, held, mix, 0.62)
      this.addHandShape(pose, holder, 'wrist_hold', mix)
      this.addHandShape(pose, held, 'relaxed_curve', mix)
      this.queueContact(`${held}-held-wrist`, held, 'clasp', contactMix * 0.82)
      this.queueContact(`${holder}-wrist-hold`, holder, 'opposite_wrist', contactMix, held)
    } else if (posture === 'hands_behind_back') {
      this.addBehindArmPreparation(pose, 'left', mix)
      this.addBehindArmPreparation(pose, 'right', mix)
      this.addHandShape(pose, 'left', 'light_cup', mix)
      this.addHandShape(pose, 'right', 'wrist_hold', mix)
      this.queueContact('left-lumbar', 'left', 'lumbar', contactMix)
      this.queueContact('right-lumbar', 'right', 'lumbar', contactMix)
      this.add(pose, 'chest', [degrees(-1.7) * mix, 0, 0])
    } else if (posture === 'hand_on_hip_left' || posture === 'hand_on_hip_right') {
      const side: ArmSide = posture.endsWith('_left') ? 'left' : 'right'
      this.addHipArmPreparation(pose, side, mix)
      this.addHandShape(pose, side, 'palm_on_hip', mix)
      this.queueContact(`${side}-waist`, side, 'waist', contactMix)
    } else if (posture === 'hands_on_hips') {
      for (const side of ['left', 'right'] as const) {
        this.addHipArmPreparation(pose, side, mix)
        this.addHandShape(pose, side, 'palm_on_hip', mix)
        this.queueContact(`${side}-waist`, side, 'waist', contactMix)
      }
      this.add(pose, 'chest', [degrees(-1.4) * mix, 0, 0])
    }
  }

  private addSoftNeutral(pose: Map<BoneKey, OffsetValue>, mix: number): void {
    this.add(pose, 'hips', [0, degrees(-0.35) * mix, degrees(0.3) * mix])
    this.add(pose, 'spine', [degrees(0.25) * mix, degrees(0.35) * mix, degrees(-0.35) * mix])
    this.add(pose, 'chest', [degrees(-0.55) * mix, degrees(-0.25) * mix, degrees(0.42) * mix])
    this.add(pose, 'head', [0, degrees(0.55) * mix, degrees(-0.5) * mix])
    this.add(pose, 'leftShoulder', [degrees(-1.1) * mix, degrees(-0.5) * mix, degrees(-0.7) * mix])
    this.add(pose, 'rightShoulder', [degrees(-0.8) * mix, degrees(0.35) * mix, degrees(0.45) * mix])
    this.add(pose, 'leftUpperArm', [degrees(1.7) * mix, degrees(-1.6) * mix, degrees(-1.2) * mix])
    this.add(pose, 'rightUpperArm', [degrees(1.1) * mix, degrees(1.1) * mix, degrees(0.7) * mix])
    this.add(pose, 'leftLowerArm', [degrees(-2.2) * mix, degrees(-1.4) * mix, degrees(2.1) * mix])
    this.add(pose, 'rightLowerArm', [degrees(-1.5) * mix, degrees(1.0) * mix, degrees(-1.4) * mix])
    this.add(pose, 'leftHand', [degrees(-1.5) * mix, degrees(-2.3) * mix, degrees(1.1) * mix])
    this.add(pose, 'rightHand', [degrees(-0.8) * mix, degrees(1.8) * mix, degrees(-0.8) * mix])
    this.addHandShape(pose, 'left', 'relaxed_curve', mix)
    this.addHandShape(pose, 'right', 'relaxed_curve', mix * 0.92)
    this.queueHandPresentation('left', 'inward_relaxed', mix)
    this.queueHandPresentation('right', 'inward_relaxed', mix)
  }

  private addContrapposto(pose: Map<BoneKey, OffsetValue>, side: -1 | 1, mix: number): void {
    const shift = this.modelHeight * BODY_LANGUAGE_CONFIG.posture.pelvisShiftHeightFraction * side * mix
    const support = side < 0 ? 'left' : 'right'
    const free = support === 'left' ? 'right' : 'left'
    this.add(pose, 'hips', [degrees(-0.45) * mix, degrees(1.2) * side * mix, degrees(2.6) * side * mix], [shift, 0, 0])
    this.add(pose, 'spine', [degrees(0.4) * mix, degrees(-0.7) * side * mix, degrees(-1.8) * side * mix])
    this.add(pose, 'chest', [degrees(-0.5) * mix, degrees(-1.1) * side * mix, degrees(-1.3) * side * mix])
    this.add(pose, 'upperChest', [degrees(-0.4) * mix, degrees(0.5) * side * mix, degrees(-0.9) * side * mix])
    this.add(pose, 'head', [0, degrees(-1.1) * side * mix, degrees(1.35) * side * mix])
    this.add(pose, `${support}UpperLeg` as BoneKey, [degrees(-0.8) * mix, degrees(0.7) * side * mix, degrees(-1.5) * side * mix])
    this.add(pose, `${free}UpperLeg` as BoneKey, [degrees(2.6) * mix, degrees(-2.2) * side * mix, degrees(-0.65) * side * mix])
    this.add(pose, `${free}LowerLeg` as BoneKey, [degrees(3.2) * mix, 0, degrees(0.5) * side * mix])
    this.add(pose, `${free}Foot` as BoneKey, [degrees(-2.1) * mix, degrees(2.4) * side * mix, degrees(0.6) * side * mix])
    this.add(pose, 'leftShoulder', [0, degrees(0.45) * side * mix, degrees(1.25) * side * mix])
    this.add(pose, 'rightShoulder', [0, degrees(0.45) * side * mix, degrees(1.25) * side * mix])
  }

  private addAttentive(pose: Map<BoneKey, OffsetValue>, mix: number): void {
    this.add(pose, 'hips', [degrees(-1.1) * mix, 0, degrees(0.35) * mix], [0, 0, this.modelHeight * 0.0025 * mix])
    this.add(pose, 'spine', [degrees(-1.35) * mix, 0, degrees(-0.25) * mix])
    this.add(pose, 'chest', [degrees(-1.05) * mix, 0, degrees(-0.25) * mix])
    this.add(pose, 'head', [degrees(0.65) * mix, 0, degrees(0.2) * mix])
    this.add(pose, 'leftUpperLeg', [degrees(0.5) * mix, 0, 0])
    this.add(pose, 'rightUpperLeg', [degrees(0.35) * mix, 0, 0])
    this.add(pose, 'leftLowerLeg', [degrees(0.7) * mix, 0, 0])
    this.add(pose, 'rightLowerLeg', [degrees(0.55) * mix, 0, 0])
    this.add(pose, 'leftShoulder', [degrees(-0.8) * mix, 0, degrees(-0.25) * mix])
    this.add(pose, 'rightShoulder', [degrees(-0.8) * mix, 0, degrees(0.25) * mix])
  }

  private addSway(pose: Map<BoneKey, OffsetValue>): void {
    const suppression = this.active ? 0.1 : this.state === 'LISTENING' ? 0.55 : 1
    const sway = this.swayValue * suppression
    this.add(pose, 'hips', [0, 0, sway])
    this.add(pose, 'spine', [0, -sway * 0.22, -sway * 0.64])
    this.add(pose, 'chest', [0, sway * 0.16, -sway * 0.18])
  }

  private addFidget(pose: Map<BoneKey, OffsetValue>): void {
    const event = this.activeFidget
    if (!event || this.active) return
    const progress = (this.now - event.startedAt) / event.duration
    this.addFidgetAt(pose, event.name, progress)
    this.accumulateAuthored(event.name, this.motionPhase(progress).main)
  }

  private addRelease(pose: Map<BoneKey, OffsetValue>): void {
    if (!this.releasePose.size) return
    const mix = 1 - smoothstep((this.now - this.releaseStartedAt) / BODY_LANGUAGE_CONFIG.releaseSeconds)
    if (mix <= 0) { this.releasePose.clear(); return }
    for (const [key, value] of this.releasePose) {
      this.add(pose, key, value.rotation.toArray().map((item) => item * mix) as [number, number, number], value.position.toArray().map((item) => item * mix) as [number, number, number])
    }
  }

  private addGesture(pose: Map<BoneKey, OffsetValue>): void {
    if (!this.active) return
    const mix = this.gestureEnvelope(this.active)
    this.buildGesturePose(pose, this.active, mix)
    this.accumulateAuthored(this.active.request.name, mix)
  }

  private gestureEnvelope(active: ActiveGesture): number {
    const progress = (this.now - active.startedAt) / active.duration
    return envelope(
      progress,
      active.spec.blendInSeconds / active.request.speed,
      active.spec.blendOutSeconds / active.request.speed,
      active.duration,
    ) * active.request.intensity
  }

  private buildGesturePose(pose: Map<BoneKey, OffsetValue>, active: ActiveGesture, mix: number): void {
    if (mix <= 0) return
    const progress = THREE.MathUtils.clamp((this.now - active.startedAt) / active.duration, 0, 1)
    const phase = this.motionPhase(progress)
    const side = active.side
    const arm: ArmSide = side < 0 ? 'left' : 'right'
    const other: ArmSide = side < 0 ? 'right' : 'left'
    if (active.request.name === 'greeting') {
      const waveWindow = smoothstep((progress - 0.3) / 0.16) * (1 - smoothstep((progress - 0.78) / 0.12))
      const wave = Math.sin((progress - 0.3) * Math.PI * 4.3) * waveWindow * mix
      this.add(pose, `${arm}Shoulder` as BoneKey, [degrees(-5) * mix, degrees(2) * side * mix, degrees(-5) * side * mix])
      this.add(pose, `${arm}UpperArm` as BoneKey, [degrees(-23) * phase.main * mix, degrees(8) * side * mix, degrees(-29) * side * mix])
      this.add(pose, `${arm}LowerArm` as BoneKey, [degrees(-34) * phase.main * mix, degrees(10) * side * mix, degrees(23) * side * mix])
      this.add(pose, `${arm}Hand` as BoneKey, [degrees(-5) * mix, degrees(9) * side * wave, degrees(16) * side * wave])
      this.addHandShape(pose, arm, 'open_explain', mix)
      this.queueHandPresentation(arm, 'front_greeting', mix)
      this.add(pose, `${other}UpperArm` as BoneKey, [degrees(1.5) * mix, 0, degrees(1.5) * side * mix])
      this.add(pose, 'chest', [degrees(-1) * mix, degrees(3.2) * -side * mix, degrees(0.8) * side * mix])
      this.add(pose, 'head', [0, degrees(3.2) * -side * mix, degrees(1.5) * side * mix])
    } else if (active.request.name === 'nod') {
      const beat = Math.sin(progress * Math.PI * 2) * mix
      this.add(pose, 'head', [degrees(8) * beat, 0, 0])
      this.add(pose, 'neck', [degrees(2.2) * beat, 0, 0])
      this.add(pose, 'chest', [degrees(1.4) * beat, 0, degrees(0.35) * beat])
      this.add(pose, 'leftShoulder', [degrees(0.55) * beat, 0, 0])
      this.add(pose, 'rightShoulder', [degrees(0.45) * beat, 0, 0])
    } else if (active.request.name === 'head_shake') {
      const beat = Math.sin(progress * Math.PI * 3) * mix
      this.add(pose, 'head', [0, degrees(9) * beat, 0])
      this.add(pose, 'neck', [0, degrees(2.4) * beat, 0])
      this.add(pose, 'chest', [0, degrees(-1.5) * beat, degrees(0.3) * beat])
      this.add(pose, 'leftShoulder', [0, degrees(-0.45) * beat, 0])
      this.add(pose, 'rightShoulder', [0, degrees(-0.45) * beat, 0])
    } else if (active.request.name === 'explain') {
      const present = (0.82 + Math.sin(progress * Math.PI * 2) * 0.08) * phase.main * mix
      this.add(pose, `${arm}Shoulder` as BoneKey, [degrees(-4) * mix, 0, degrees(-3) * side * mix])
      this.add(pose, `${arm}UpperArm` as BoneKey, [degrees(-18) * present, degrees(7) * side * present, degrees(-24) * side * present])
      this.add(pose, `${arm}LowerArm` as BoneKey, [degrees(-23) * present, degrees(11) * side * present, degrees(14) * side * present])
      this.add(pose, `${arm}Hand` as BoneKey, [degrees(-8) * present, degrees(9) * side * present, degrees(9) * side * present])
      this.addHandShape(pose, arm, 'open_explain', mix)
      this.queueHandPresentation(arm, 'open_explain', mix)
      const bilateral = active.side > 0 ? 0.58 : 0.32
      this.add(pose, `${other}UpperArm` as BoneKey, [degrees(-10) * mix * bilateral, degrees(-4) * side * mix, degrees(13) * side * mix * bilateral])
      this.add(pose, `${other}LowerArm` as BoneKey, [degrees(-13) * mix * bilateral, 0, degrees(-7) * side * mix * bilateral])
      this.addHandShape(pose, other, 'open_explain', mix * bilateral)
      this.queueHandPresentation(other, 'open_explain', mix * bilateral)
      this.add(pose, 'chest', [degrees(-1.8) * mix, degrees(3.8) * -side * mix, degrees(1.1) * side * mix])
      this.add(pose, 'hips', [0, degrees(-1.3) * -side * mix, degrees(-0.5) * side * mix])
    } else if (active.request.name === 'emphasize') {
      const beat = Math.sin(Math.PI * smoothstep(progress)) * mix
      this.add(pose, `${arm}UpperArm` as BoneKey, [degrees(-20) * beat, degrees(3) * side * beat, degrees(-18) * side * beat])
      this.add(pose, `${arm}LowerArm` as BoneKey, [degrees(-25) * beat, degrees(6) * side * beat, degrees(12) * side * beat])
      this.add(pose, `${arm}Hand` as BoneKey, [degrees(-7) * beat, 0, degrees(8) * side * beat])
      this.addHandShape(pose, arm, 'soft_fist', beat * 0.65)
      this.queueHandPresentation(arm, 'downward_beat', beat)
      this.add(pose, 'chest', [degrees(-2.8) * beat, degrees(0.8) * -side * beat, degrees(1.4) * side * beat])
      this.add(pose, 'hips', [degrees(0.6) * beat, 0, degrees(-0.45) * side * beat])
    } else {
      this.add(pose, 'head', [degrees(-2.5) * mix, degrees(-3.4) * mix, degrees(5.5) * side * mix])
      this.add(pose, 'neck', [0, degrees(-1.3) * mix, degrees(1.8) * side * mix])
      this.add(pose, 'chest', [degrees(1.8) * mix, degrees(1.2) * side * mix, degrees(1.1) * side * mix])
      this.add(pose, 'spine', [degrees(0.8) * mix, 0, degrees(0.7) * side * mix])
      this.add(pose, `${arm}Shoulder` as BoneKey, [degrees(1.8) * mix, 0, degrees(1.3) * side * mix])
      this.addFrontArmPreparation(pose, arm, mix, 0.9)
      this.addHandShape(pose, arm, 'light_cup', mix)
      this.queueContact(`${arm}-thinking-chin`, arm, 'chin', phase.contact * mix)
    }
  }

  private motionPhase(progress: number): { preparation: number; main: number; contact: number; name: string } {
    const value = THREE.MathUtils.clamp(progress, 0, 1)
    const preparation = value < 0.14 ? smoothstep(value / 0.14) : 1
    const mainIn = smoothstep((value - 0.1) / 0.42)
    const release = 1 - smoothstep((value - 0.8) / 0.17)
    const contact = smoothstep((value - 0.42) / 0.18) * (1 - smoothstep((value - 0.76) / 0.1))
    const name = value < 0.14 ? 'preparation'
      : value < 0.55 ? 'main'
        : value < 0.7 ? 'settle'
          : value < 0.8 ? 'dwell' : value < 0.95 ? 'release' : 'recovery'
    return { preparation, main: mainIn * release, contact, name }
  }

  private addFrontArmPreparation(
    pose: Map<BoneKey, OffsetValue>, side: ArmSide, mix: number, height: number,
  ): void {
    const sign = side === 'left' ? -1 : 1
    this.add(pose, `${side}Shoulder` as BoneKey, [degrees(-3.5) * mix, degrees(1.5) * sign * mix, degrees(-3) * sign * mix])
    this.add(pose, `${side}UpperArm` as BoneKey, [degrees(-15) * height * mix, degrees(8) * sign * mix, degrees(-18) * sign * mix])
    this.add(pose, `${side}LowerArm` as BoneKey, [degrees(-22) * height * mix, degrees(9) * sign * mix, degrees(14) * sign * mix])
    this.add(pose, `${side}Hand` as BoneKey, [degrees(-4) * mix, degrees(5) * sign * mix, degrees(4) * sign * mix])
  }

  private addBehindArmPreparation(pose: Map<BoneKey, OffsetValue>, side: ArmSide, mix: number): void {
    const sign = side === 'left' ? -1 : 1
    this.add(pose, `${side}Shoulder` as BoneKey, [degrees(3.5) * mix, 0, degrees(2.5) * sign * mix])
    this.add(pose, `${side}UpperArm` as BoneKey, [degrees(13) * mix, degrees(-9) * sign * mix, degrees(-15) * sign * mix])
    this.add(pose, `${side}LowerArm` as BoneKey, [degrees(-18) * mix, degrees(-12) * sign * mix, degrees(15) * sign * mix])
    this.add(pose, `${side}Hand` as BoneKey, [degrees(5) * mix, degrees(-8) * sign * mix, degrees(3) * sign * mix])
  }

  private addHipArmPreparation(pose: Map<BoneKey, OffsetValue>, side: ArmSide, mix: number): void {
    const sign = side === 'left' ? -1 : 1
    this.add(pose, `${side}Shoulder` as BoneKey, [degrees(1.5) * mix, 0, degrees(-3) * sign * mix])
    this.add(pose, `${side}UpperArm` as BoneKey, [degrees(7) * mix, degrees(-10) * sign * mix, degrees(-25) * sign * mix])
    this.add(pose, `${side}LowerArm` as BoneKey, [degrees(-28) * mix, degrees(-8) * sign * mix, degrees(19) * sign * mix])
    this.add(pose, `${side}Hand` as BoneKey, [degrees(3) * mix, degrees(-10) * sign * mix, degrees(9) * sign * mix])
  }

  private addHandShape(
    pose: Map<BoneKey, OffsetValue>, side: ArmSide, shape: HandShape, intensity: number,
  ): void {
    const amount = THREE.MathUtils.clamp(intensity, 0, 1)
    if (amount <= 0) return
    // VRM normalized hands are mirrored: positive Z closes the left fingers
    // toward the palm, while negative Z closes the right fingers.
    const curlSign = side === 'left' ? 1 : -1
    const spreadSign = side === 'left' ? -1 : 1
    const curls: Record<HandShape, [number, number, number, number]> = {
      relaxed_curve: [18, 24, 15, 11],
      light_cup: [28, 36, 24, 18],
      wrist_hold: [38, 48, 34, 24],
      palm_on_hip: [20, 28, 18, 14],
      scratch: [30, 42, 30, 20],
      open_explain: [7, 11, 8, 5],
      soft_fist: [48, 62, 48, 34],
    }
    const [proximal, intermediate, distal, thumb] = curls[shape]
    for (const finger of ['Index', 'Middle', 'Ring', 'Little'] as const) {
      const spread = shape === 'open_explain'
        ? (finger === 'Index' ? -2.4 : finger === 'Little' ? 2.8 : finger === 'Ring' ? 1.2 : 0)
        : 0
      this.add(pose, `${side}${finger}Proximal` as FingerBoneKey, [0, degrees(spread) * spreadSign * amount, degrees(proximal) * curlSign * amount])
      this.add(pose, `${side}${finger}Intermediate` as FingerBoneKey, [0, 0, degrees(intermediate) * curlSign * amount])
      this.add(pose, `${side}${finger}Distal` as FingerBoneKey, [0, 0, degrees(distal) * curlSign * amount])
    }
    this.add(pose, `${side}ThumbMetacarpal` as FingerBoneKey, [degrees(thumb * 0.35) * amount, degrees(thumb * 0.25) * spreadSign * amount, degrees(thumb * 0.35) * curlSign * amount])
    this.add(pose, `${side}ThumbProximal` as FingerBoneKey, [0, degrees(thumb * 0.25) * spreadSign * amount, degrees(thumb) * curlSign * amount])
    this.add(pose, `${side}ThumbDistal` as FingerBoneKey, [0, 0, degrees(thumb * 0.7) * curlSign * amount])
  }

  private queueHandPresentation(side: ArmSide, presentation: HandPresentation, blend: number): void {
    const bounded = THREE.MathUtils.clamp(blend, 0, 1)
    if (bounded > 0.001) this.pendingHandPresentations.push({ side, presentation, blend: bounded })
  }

  private queueContact(
    label: string,
    side: ArmSide,
    target: ContactTargetName,
    blend: number,
    heldSide?: ArmSide,
    arc = 0,
  ): void {
    const bounded = THREE.MathUtils.clamp(blend, 0, 1)
    if (bounded <= 0.001) return
    this.pendingContacts.push({ label, side, target, blend: bounded, heldSide, arc })
  }

  private addFidgetAt(pose: Map<BoneKey, OffsetValue>, name: BodyFidget, progress: number): void {
    const phase = this.motionPhase(progress)
    const side: ArmSide = name.endsWith('_left') ? 'left' : name.endsWith('_right') ? 'right' : 'left'
    const sign = side === 'left' ? -1 : 1
    this.reviewPhase = phase.name
    if (name.startsWith('head_scratch')) {
      this.addFrontArmPreparation(pose, side, phase.main, 1.15)
      this.addHandShape(pose, side, 'scratch', phase.main)
      const scratch = Math.sin(progress * Math.PI * 4) * phase.contact * 0.38
      this.queueContact(`${side}-temple`, side, 'temple', phase.contact, undefined, scratch)
      this.add(pose, 'head', [0, degrees(-2.2) * sign * phase.main, degrees(2.4) * sign * phase.main])
      this.add(pose, 'chest', [0, degrees(1.4) * sign * phase.main, degrees(-0.6) * sign * phase.main])
    } else if (name.startsWith('chin_touch')) {
      this.addFrontArmPreparation(pose, side, phase.main, 0.95)
      this.addHandShape(pose, side, 'light_cup', phase.main)
      this.queueContact(`${side}-chin`, side, 'chin', phase.contact)
      this.add(pose, 'head', [degrees(-2) * phase.main, degrees(-2.8) * sign * phase.main, degrees(4.3) * sign * phase.main])
      this.add(pose, 'chest', [degrees(1.2) * phase.main, degrees(1.3) * sign * phase.main, degrees(0.8) * sign * phase.main])
    } else if (name.startsWith('sleeve_or_wrist_adjust')) {
      const held: ArmSide = side === 'left' ? 'right' : 'left'
      this.addFrontArmPreparation(pose, side, phase.main, 0.9)
      this.addFrontArmPreparation(pose, held, phase.main, 0.55)
      this.addHandShape(pose, side, 'wrist_hold', phase.main)
      this.addHandShape(pose, held, 'relaxed_curve', phase.main)
      this.queueContact(`${held}-adjust-anchor`, held, 'clasp', phase.contact * 0.78)
      this.queueContact(`${side}-adjust-${held}`, side, 'opposite_wrist', phase.contact, held)
    } else {
      const pulse = Math.sin(Math.PI * THREE.MathUtils.clamp(progress, 0, 1))
      this.add(pose, 'leftShoulder', [degrees(-2.8) * pulse, degrees(-0.6) * pulse, degrees(-1.5) * pulse])
      this.add(pose, 'neck', [degrees(1.2) * pulse, degrees(1.1) * pulse, degrees(2.1) * pulse])
      this.add(pose, 'head', [degrees(-0.6) * pulse, degrees(-0.7) * pulse, degrees(-2.5) * pulse])
      this.add(pose, 'chest', [degrees(0.7) * pulse, 0, degrees(0.8) * pulse])
    }
  }

  private addReviewPose(pose: Map<BoneKey, OffsetValue>): void {
    const entry = POSE_REVIEW_SEQUENCE[this.review.index] ?? 'soft_neutral'
    if (this.review.replayStartedAt !== undefined && this.now - this.review.replayStartedAt >= 3.2) {
      this.review.replayStartedAt = undefined
    }
    const replayProgress = this.review.replayStartedAt === undefined
      ? 0.64 : THREE.MathUtils.clamp((this.now - this.review.replayStartedAt) / 3.2, 0, 1)
    if (STANDING_POSE_NAMES.includes(entry as StandingPosture)) {
      this.reviewPhase = 'dwell'
      this.addPosture(pose, entry as StandingPosture, 1, 1)
      return
    }
    if (CONTACT_FIDGET_NAMES.includes(entry as BodyFidget)) {
      this.addSoftNeutral(pose, 1)
      this.addFidgetAt(pose, entry as BodyFidget, replayProgress)
      return
    }
    const gesture = entry as BodyGestureName
    const spec = BODY_GESTURE_REGISTRY[gesture]
    const previewProgress = this.review.replayStartedAt === undefined ? 0.56 : replayProgress
    this.reviewPhase = this.motionPhase(previewProgress).name
    this.addSoftNeutral(pose, 1)
    this.buildGesturePose(pose, {
      request: {
        name: gesture,
        intensity: 0.78,
        speed: 1,
        source: 'diagnostic',
        timestampMs: 0,
      },
      spec,
      startedAt: this.now - previewProgress * spec.durationSeconds,
      duration: spec.durationSeconds,
      side: this.review.index % 2 === 0 ? -1 : 1,
    }, 0.78)
  }

  private suppressOwnedChannels(pose: Map<BoneKey, OffsetValue>, channels: readonly BodyChannel[]): void {
    const owns = new Set(channels)
    for (const key of [...pose.keys()]) if (owns.has(channelOf(key))) pose.delete(key)
    // An owning gesture also supersedes standing/fidget authored corrections on
    // the channels it controls, so its own authored overlay wins cleanly.
    for (const key of [...this.authoredPlan.keys()]) if (owns.has(channelOf(key))) this.authoredPlan.delete(key)
    if (owns.has('arms') || owns.has('hands')) this.pendingContacts = []
    if (owns.has('hands')) this.pendingHandPresentations = []
  }

  private accumulateAuthored(entry: PoseReviewEntry, weight: number): void {
    if (this.review.enabled || weight <= 1e-4) return
    const values = this.authoredAdjustments.get(entry)
    if (!values) return
    for (const [key, rotation] of values) {
      const plan = this.authoredPlan.get(key) ?? new THREE.Vector3()
      plan.addScaledVector(rotation, weight)
      this.authoredPlan.set(key, plan)
    }
  }

  private applyAuthoredAdjustments(): void {
    if (this.review.enabled || !this.authoredPlan.size || this.enabledMix <= 0) return
    const deltas: AppliedQuaternionDelta[] = []
    for (const [key, rotation] of this.authoredPlan) {
      const node = this.rig.get(key)
      if (!node) continue
      const limit = MAX_ROTATION[key]
      const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(
        THREE.MathUtils.clamp(rotation.x * this.enabledMix, -limit, limit),
        THREE.MathUtils.clamp(rotation.y * this.enabledMix, -limit, limit),
        THREE.MathUtils.clamp(rotation.z * this.enabledMix, -limit, limit),
        'XYZ',
      ))
      node.quaternion.multiply(delta).normalize()
      node.updateMatrixWorld(true)
      deltas.push({ node, delta })
    }
    this.recordQuaternionDeltas(deltas)
  }

  private reviewEntryIsPosture(): StandingPosture | undefined {
    const entry = POSE_REVIEW_SEQUENCE[this.review.index]
    return STANDING_POSE_NAMES.includes(entry as StandingPosture) ? entry as StandingPosture : undefined
  }

  private currentReviewEntry(): PoseReviewEntry | undefined {
    return this.review.enabled ? POSE_REVIEW_SEQUENCE[this.review.index] : undefined
  }

  private currentReviewAdjustments(): Map<BoneKey, THREE.Vector3> | undefined {
    const entry = this.currentReviewEntry()
    return entry ? this.reviewAdjustments.get(entry) : undefined
  }

  private reviewBoneSnapshots(): PoseBoneSnapshot[] {
    if (!this.vrm || !this.review.enabled) return []
    this.vrm.scene.updateMatrixWorld(true)
    const adjustments = this.currentReviewAdjustments()
    const tuple = (value: THREE.Vector3): [number, number, number] => [value.x, value.y, value.z]
    const degreesTuple = (value: THREE.Euler | THREE.Vector3): [number, number, number] => [
      THREE.MathUtils.radToDeg(value.x),
      THREE.MathUtils.radToDeg(value.y),
      THREE.MathUtils.radToDeg(value.z),
    ]
    const snapshots: PoseBoneSnapshot[] = []
    for (const name of VRMHumanBoneList) {
      const node = this.vrm.humanoid?.getNormalizedBoneNode(name)
      if (!node) continue
      const adjustable = name in MAX_ROTATION
      const key = name as BoneKey
      const worldRotation = new THREE.Euler().setFromQuaternion(
        node.getWorldQuaternion(new THREE.Quaternion()), 'XYZ',
      )
      snapshots.push({
        name,
        adjustable,
        localPosition: tuple(node.position),
        localRotationDegrees: degreesTuple(node.rotation),
        worldPosition: tuple(node.getWorldPosition(new THREE.Vector3())),
        worldRotationDegrees: degreesTuple(worldRotation),
        adjustmentDegrees: degreesTuple(adjustments?.get(key) ?? new THREE.Vector3()),
        adjustmentLimitDegrees: adjustable ? THREE.MathUtils.radToDeg(MAX_ROTATION[key]) : null,
      })
    }
    return snapshots
  }

  private applyContacts(): void {
    if (!this.vrm || !this.metrics) return
    this.vrm.scene.updateMatrixWorld(true)
    for (const contact of this.pendingContacts) {
      const { diagnostic, deltas } = applyArmContact(this.vrm, this.metrics, contact)
      this.contactDiagnostics.push(diagnostic)
      this.recordQuaternionDeltas(deltas)
    }
  }

  private applyReviewAdjustments(): void {
    const adjustments = this.currentReviewAdjustments()
    if (!adjustments?.size) return
    const deltas: AppliedQuaternionDelta[] = []
    for (const [key, rotation] of adjustments) {
      const node = this.rig.get(key)
      if (!node) continue
      const delta = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(rotation.x, rotation.y, rotation.z, 'XYZ'),
      )
      node.quaternion.multiply(delta).normalize()
      node.updateMatrixWorld(true)
      deltas.push({ node, delta })
    }
    this.recordQuaternionDeltas(deltas)
  }

  private applyHandPresentations(): void {
    if (!this.vrm) return
    this.vrm.scene.updateMatrixWorld(true)
    const strongest = new Map<ArmSide, PendingHandPresentation>()
    for (const presentation of this.pendingHandPresentations) {
      const current = strongest.get(presentation.side)
      if (!current || presentation.blend >= current.blend) strongest.set(presentation.side, presentation)
    }
    for (const { side, presentation, blend } of strongest.values()) {
      const delta = applyHandPresentation(this.vrm, side, presentation, blend)
      if (delta) this.recordQuaternionDeltas([delta])
    }
  }

  private recordQuaternionDeltas(deltas: AppliedQuaternionDelta[]): void {
    for (const { node, delta } of deltas) {
      const applied = this.appliedQuaternions.get(node)
      if (applied) applied.multiply(delta).normalize()
      else this.appliedQuaternions.set(node, delta.clone())
    }
  }

  private applyReleaseQuaternions(): void {
    if (!this.releaseQuaternions.size) return
    const mix = 1 - smoothstep((this.now - this.releaseStartedAt) / BODY_LANGUAGE_CONFIG.releaseSeconds)
    if (mix <= 0) {
      this.releaseQuaternions.clear()
      return
    }
    const identity = new THREE.Quaternion()
    const applied: AppliedQuaternionDelta[] = []
    for (const [node, delta] of this.releaseQuaternions) {
      const blended = identity.clone().slerp(delta, mix)
      node.quaternion.multiply(blended)
      node.updateMatrixWorld(true)
      applied.push({ node, delta: blended })
    }
    this.recordQuaternionDeltas(applied)
  }

  private add(
    pose: Map<BoneKey, OffsetValue>, key: BoneKey,
    rotation: [number, number, number], position: [number, number, number] = [0, 0, 0],
  ): void {
    const value = pose.get(key) ?? createOffset()
    value.rotation.x += rotation[0]
    value.rotation.y += rotation[1]
    value.rotation.z += rotation[2]
    value.position.x += position[0]
    value.position.y += position[1]
    value.position.z += position[2]
    pose.set(key, value)
  }

  private applyPose(pose: Map<BoneKey, OffsetValue>, mix: number): void {
    for (const [key, value] of pose) {
      const node = this.rig.get(key)
      if (!node) continue
      const limit = MAX_ROTATION[key]
      value.rotation.set(
        THREE.MathUtils.clamp(value.rotation.x * mix, -limit, limit),
        THREE.MathUtils.clamp(value.rotation.y * mix, -limit, limit),
        THREE.MathUtils.clamp(value.rotation.z * mix, -limit, limit),
      )
      const positionLimit = key === 'hips' ? this.modelHeight * 0.012 : 0
      if (positionLimit === 0) value.position.set(0, 0, 0)
      else value.position.multiplyScalar(mix).clampScalar(-positionLimit, positionLimit)
      node.rotation.x += value.rotation.x
      node.rotation.y += value.rotation.y
      node.rotation.z += value.rotation.z
      node.position.add(value.position)
      const applied = this.applied.get(node) ?? createOffset()
      applied.rotation.add(value.rotation)
      applied.position.add(value.position)
      this.applied.set(node, applied)
      this.maximumAppliedRotation = Math.max(
        this.maximumAppliedRotation, Math.abs(value.rotation.x),
        Math.abs(value.rotation.y), Math.abs(value.rotation.z),
      )
      this.maximumAppliedPosition = Math.max(
        this.maximumAppliedPosition, Math.abs(value.position.x),
        Math.abs(value.position.y), Math.abs(value.position.z),
      )
    }
  }

  private removeAppliedOffsets(): void {
    for (const [node, delta] of this.appliedQuaternions) {
      node.quaternion.multiply(delta.clone().invert()).normalize()
    }
    this.appliedQuaternions.clear()
    for (const [node, value] of this.applied) {
      node.rotation.x -= value.rotation.x
      node.rotation.y -= value.rotation.y
      node.rotation.z -= value.rotation.z
      node.position.sub(value.position)
      value.rotation.set(0, 0, 0)
      value.position.set(0, 0, 0)
    }
  }

  private recoverMix(current: number, target: number, delta: number, duration: number): number {
    if (duration <= 0) return target
    const step = delta / duration
    if (current < target) return Math.min(target, current + step)
    return Math.max(target, current - step)
  }

  private fidgetAvailable(name: BodyFidget): boolean {
    if (name === 'shoulder_neck_release') {
      return this.rig.has('leftShoulder') || this.rig.has('rightShoulder')
    }
    const side: ArmSide = name.endsWith('_left') ? 'left' : 'right'
    return this.rig.has(`${side}UpperArm` as BoneKey)
      && this.rig.has(`${side}LowerArm` as BoneKey)
      && this.rig.has(`${side}Hand` as BoneKey)
  }

  private capabilities(): Record<string, boolean> {
    return {
      torso: this.rig.has('hips') || this.rig.has('spine') || this.rig.has('chest'),
      head: this.rig.has('head') || this.rig.has('neck'),
      shoulders: this.rig.has('leftShoulder') || this.rig.has('rightShoulder'),
      arms: this.rig.has('leftUpperArm') || this.rig.has('rightUpperArm'),
      hands: this.rig.has('leftHand') || this.rig.has('rightHand'),
      legs: this.rig.has('leftUpperLeg') || this.rig.has('rightUpperLeg'),
      feet: this.rig.has('leftFoot') || this.rig.has('rightFoot'),
      gaze: Boolean(this.vrm?.lookAt),
    }
  }

  private measureHeight(vrm: VRM): number {
    vrm.scene.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(vrm.scene)
    if (bounds.isEmpty()) return 1.6
    return THREE.MathUtils.clamp(bounds.getSize(new THREE.Vector3()).y, 0.8, 2.4)
  }
}
